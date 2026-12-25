//! Pictures of the model and where it stands: renders, thumbnails, the sun and the environment.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;

/// The user's sky multiplier also controls an embedded HDRI. Only dim the procedural
/// sky at twilight. A lamp or an HDRI can light the model at any time of day.
fn daylight(altitude: f64, hdri: bool, sun: &mut f32, sky: &mut f32) {
    *sun *= altitude.clamp(0.0, 1.0) as f32;
    if !hdri && altitude < 0.0 {
        // Fade to a faint sky over the twelve degrees after sunset.
        *sky *= (altitude.max(-12.0) as f32 * 0.5).exp2();
    }
}

impl Engine {
    pub(super) fn run_rendering(&mut self, cmd: Command) -> Result<Value> {
        match cmd {
            Command::BlenderInfo { blender } => {
                return Ok(match crate::blender::find(blender.as_deref()) {
                    Some(p) => match crate::blender::version(&p) {
                        Ok(v) => json!({"found": true, "path": p, "version": v}),
                        Err(e) => json!({"found": false, "path": p, "error": e.to_string()}),
                    },
                    None => json!({"found": false, "error": crate::blender::not_found_message(blender.as_deref()), "get": "https://www.blender.org/download/"}),
                });
            }
            Command::RenderBlender { blender, samples, mut sun_azimuth, mut sun_altitude, date, time, utc_offset, mut sun_strength, mut sky_strength, exposure, warmth, haze, denoise, ground, ground_color, background, video, start, end, fps, fixed_camera, opts } => {
                let Some(path) = crate::blender::find(blender.as_deref()) else {
                    bail!("{}", crate::blender::not_found_message(blender.as_deref()));
                };
                let laid = self.display_override();
                let model: &Model = laid.as_ref().unwrap_or(&self.model);
                if date.is_some() || time.is_some() {
                    let s = sun_at(model, date.as_deref(), time.as_deref(), utc_offset)?;
                    daylight(s.altitude, model.hdri.is_some(), &mut sun_strength, &mut sky_strength);
                    sun_azimuth = Some(s.scene_azimuth);
                    sun_altitude = s.altitude;
                }
                let mut camera = crate::pt::camera(model, &opts);
                // a video through the keyed camera: the one picture's camera is where it starts (the light is set from it)
                let keyed = video.is_some() && !fixed_camera && model.anim.camera.has_keys();
                if keyed {
                    camera = crate::anim::camera_at(model, model.anim.range().0).unwrap_or(camera);
                }
                let az = sun_azimuth.unwrap_or_else(|| {
                    // the photoreal render's three-quarter light: over the camera's right shoulder
                    let back = glam::DVec3::from(camera.eye) - glam::DVec3::from(camera.target);
                    back.x.atan2(back.y).to_degrees() + 45.0
                });
                let sun = crate::pt::sun_dir(az, sun_altitude);
                let mut extra = json!({
                    "sun_strength": sun_strength.clamp(0.0, 100.0), "sky_strength": sky_strength.clamp(0.0, 10.0),
                    "exposure": exposure.clamp(0.01, 64.0), "denoise": denoise, "ground": ground,
                    // NaN (from a bad number) falls to the default rather than through the clamp
                    "warmth": if warmth.is_finite() { warmth.clamp(-1.0, 1.0) } else { 0.0 },
                    "haze": if haze.is_finite() { haze.clamp(0.0, 1.0) } else { 0.0 },
                });
                if let Some(c) = ground_color.as_deref() {
                    extra["ground_color"] = json!(hex_rgb(c)?);
                }
                if let Some(c) = background.as_deref() {
                    extra["background"] = json!(hex_rgb(c)?);
                }
                // a section cut: the plane, and (in a still) its filled cut surfaces
                if let Some((o, d)) = crate::cutaway::plane(opts.clip) {
                    extra["cut"] = json!({"origin": o.to_array(), "keep": d.to_array()});
                    if video.is_none() {
                        extra["caps"] = json!(crate::cutaway::caps(model, &model.world_faces(), (o, d)).iter().map(|c| json!({"color": c.color, "tris": c.tris.iter().map(|t| t.map(|p| p.to_array())).collect::<Vec<_>>()})).collect::<Vec<_>>());
                    }
                }
                // a video: the frames of the animation's range (or the ones asked for) at the asked rate
                let animation = match &video {
                    Some(v) => {
                        if !model.anim.has_keys() {
                            bail!("{}", crate::anim::NOTHING_KEYED);
                        }
                        if !v.to_ascii_lowercase().ends_with(".mp4") {
                            bail!("a video goes to an .mp4");
                        }
                        let fps = fps.unwrap_or(model.anim.fps).clamp(1.0, 60.0);
                        let (rs, re) = model.anim.range();
                        let first = (rs * fps).round() as usize;
                        let (a, b) = (start.unwrap_or(first), end.unwrap_or(((re * fps).round() as usize).max(first.saturating_add(1))));
                        crate::animrender::frame_count(a, b)?;
                        if b > u32::MAX as usize {
                            bail!("those frame numbers are too large");
                        }
                        let cameras = if keyed { (a..=b).filter_map(|k| crate::anim::camera_at(model, k as f64 / fps)).collect() } else { Vec::new() };
                        Some(crate::blender::Animation { start: a as u32, end: b as u32, fps, shift: rs * fps, path: std::path::PathBuf::from(v), cameras })
                    }
                    None => None,
                };
                // a video's size is even (H.264 wants it)
                let even = |n: u32| n.clamp(16, 8192) & !1;
                let (width, height) = if animation.is_some() { (even(opts.width), even(opts.height)) } else { (opts.width.clamp(16, 8192), opts.height.clamp(16, 8192)) };
                // a new render replaces the last (stopping it if it's still going)
                self.blender_job = None;
                let job = crate::blender::start(crate::blender::Setup {
                    blender: &path,
                    model,
                    eye: camera.eye,
                    target: camera.target,
                    fov: camera.fov,
                    sun: sun.to_array(),
                    width,
                    height,
                    samples: samples.clamp(1, 16384),
                    extra,
                    animation,
                })?;
                self.blender_job = Some(job);
                return Ok(json!({"started": true, "blender": path, "samples": samples.clamp(1, 16384)}));
            }
            Command::BlenderStatus { have } => {
                let Some(job) = self.blender_job.as_mut() else { return Ok(json!({"running": false})) };
                let ended = job.poll().cloned();
                let p = job.progress.lock().map(|p| p.clone()).unwrap_or_default();
                let mut r = json!({"running": ended.is_none(), "sample": p.sample, "samples": p.samples, "stage": p.stage, "seconds": job.started.elapsed().as_secs_f64()});
                if let Some((_, to)) = &job.video {
                    r["frame"] = json!(p.frame);
                    r["frames"] = json!(p.frames);
                    if let Some(img) = job.preview(have as u32) {
                        r["preview"] = json!(img);
                    }
                    r["video_path"] = json!(to);
                }
                match ended {
                    Some(Ok(())) if job.video.is_some() => {
                        r["video"] = json!(job.video.as_ref().map(|v| &v.1));
                        if job.blend.is_file() {
                            r["blend"] = json!(job.blend);
                        }
                    }
                    Some(Ok(())) => {
                        r["image"] = json!(job.image()?);
                        if job.blend.is_file() {
                            r["blend"] = json!(job.blend);
                        }
                    }
                    Some(Err(e)) => r["error"] = json!(e),
                    None => {}
                }
                return Ok(r);
            }
            Command::BlenderStop => {
                if let Some(job) = self.blender_job.as_mut() {
                    job.stop();
                }
                return Ok(json!({}));
            }
            Command::AnimRender { path, start, end, fps, samples, bounces, mut sun_azimuth, mut sun_altitude, date, time, utc_offset, mut sun_strength, denoise, exposure, mut sky_strength, background, ground, ground_color, warmth, fixed_camera, opts } => {
                let model = self.model.clone();
                if !model.anim.has_keys() {
                    bail!("{}", crate::anim::NOTHING_KEYED);
                }
                if date.is_some() || time.is_some() {
                    let s = sun_at(&model, date.as_deref(), time.as_deref(), utc_offset)?;
                    daylight(s.altitude, model.hdri.is_some(), &mut sun_strength, &mut sky_strength);
                    sun_azimuth = Some(s.scene_azimuth);
                    sun_altitude = s.altitude;
                }
                let fps = fps.unwrap_or(model.anim.fps).clamp(1.0, 60.0);
                let (rs, re) = model.anim.range();
                let first = (rs * fps).round() as usize;
                // the keyed camera; else one for every frame: the one asked for, or the one that frames the model at rest
                let at_start = if fixed_camera { None } else { crate::anim::camera_at(&model, rs) };
                let camera = at_start.unwrap_or_else(|| crate::pt::camera(&model, &opts));
                let az = sun_azimuth.unwrap_or_else(|| {
                    let back = glam::DVec3::from(camera.eye) - glam::DVec3::from(camera.target);
                    back.x.atan2(back.y).to_degrees() + 45.0
                });
                let po = crate::pt::PtOpts {
                    width: opts.width,
                    height: opts.height,
                    samples: samples.clamp(1, 4096),
                    bounces: bounces.clamp(1, 16),
                    camera,
                    sun: crate::pt::sun_dir(az, sun_altitude),
                    sun_strength,
                    denoise,
                    exposure: exposure.clamp(0.01, 64.0),
                    sky_strength: sky_strength.clamp(0.0, 10.0),
                    background: background.as_deref().map(hex_rgb).transpose()?,
                    ground,
                    ground_color: ground_color.as_deref().map(hex_rgb).transpose()?,
                    warmth: warmth.clamp(-1.0, 1.0),
                    clip: opts.clip,
                }
                .limited();
                // H.264 wants an even size
                let po = crate::pt::PtOpts { width: po.width & !1, height: po.height & !1, ..po };
                let (a, b) = (start.unwrap_or(first), end.unwrap_or(((re * fps).round() as usize).max(first.saturating_add(1))));
                let total = crate::animrender::frame_count(a, b)?;
                // a new render replaces the last (stopping it if it's still going)
                self.video_job = None;
                self.video_job = Some(crate::animrender::start(crate::animrender::Params { model, path: path.clone(), start: a, end: b, fps, opts: po.clone(), fixed_camera })?);
                return Ok(json!({"started": true, "path": path, "frames": total, "fps": fps, "width": po.width, "height": po.height}));
            }
            Command::AnimRenderStatus { have } => {
                let Some(job) = self.video_job.as_ref() else { return Ok(json!({"running": false})) };
                let s = job.snapshot();
                let mut r = json!({"running": !s.finished, "done": s.done, "total": s.total, "stage": s.stage, "seconds": job.started.elapsed().as_secs_f64(), "path": job.path});
                if let Some((n, png)) = &s.preview {
                    if *n > have {
                        use base64::Engine as _;
                        r["preview"] = json!(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png)));
                        r["preview_frame"] = json!(n);
                    }
                }
                if let Some(p) = &s.saved {
                    r["saved"] = json!(p);
                    r["seconds_of_video"] = json!(s.seconds_of_video);
                }
                if s.stopped {
                    r["stopped"] = json!(true);
                }
                if let Some(e) = &s.error {
                    r["error"] = json!(e);
                    r["ffmpeg_missing"] = json!(s.ffmpeg_missing);
                }
                return Ok(r);
            }
            Command::AnimRenderStop => {
                if let Some(job) = self.video_job.as_ref() {
                    job.stop();
                }
                return Ok(json!({}));
            }
            Command::AnimRenderFrames { folder } => {
                let Some(job) = self.video_job.as_ref() else { bail!("there is no video render") };
                return Ok(json!({"folder": folder, "frames": job.save_frames(&folder)?}));
            }
            other => return self.run_rendering_model(other),
        }
    }

    fn run_rendering_model(&mut self, cmd: Command) -> Result<Value> {
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::Photoreal { out, samples, bounces, mut sun_azimuth, mut sun_altitude, mut sun_strength, denoise, exposure, mut sky_strength, background, ground, ground_color, warmth, date, time, utc_offset, progressive, last_pass, opts } => {
                // laid out, the photoreal picture shows what the view shows (an owned copy: `self.pt` changes below)
                let laid = self.display_override();
                let model: &Model = laid.as_ref().unwrap_or(&self.model);
                let mut sun_note = None;
                if date.is_some() || time.is_some() {
                    let s = sun_at(model, date.as_deref(), time.as_deref(), utc_offset)?;
                    daylight(s.altitude, model.hdri.is_some(), &mut sun_strength, &mut sky_strength);
                    sun_azimuth = Some(s.scene_azimuth);
                    sun_altitude = s.altitude;
                    sun_note = Some(serde_json::to_value(&s)?);
                }
                let camera = crate::pt::camera(model, &opts);
                // flat figures turn to face this camera
                let turned = model.facing(glam::DVec3::from(camera.eye));
                let model = turned.as_ref().unwrap_or(model);
                let po = crate::pt::PtOpts {
                    width: opts.width,
                    height: opts.height,
                    samples: samples.clamp(1, 4096),
                    bounces: bounces.clamp(1, 16),
                    camera: camera.clone(),
                    sun: crate::pt::sun_dir(
                        sun_azimuth.unwrap_or_else(|| {
                            // three-quarter light: over the camera's right shoulder, so the face you see is lit and shadows fall beside it
                            let (e, t) = (glam::DVec3::from(camera.eye), glam::DVec3::from(camera.target));
                            let back = e - t;
                            let az = back.x.atan2(back.y).to_degrees();
                            az + 45.0
                        }),
                        sun_altitude,
                    ),
                    sun_strength,
                    denoise,
                    exposure: exposure.clamp(0.01, 64.0),
                    sky_strength: sky_strength.clamp(0.0, 10.0),
                    background: background.as_deref().map(hex_rgb).transpose()?,
                    ground,
                    ground_color: ground_color.as_deref().map(hex_rgb).transpose()?,
                    warmth: warmth.clamp(-1.0, 1.0),
                    clip: opts.clip,
                }
                .limited();
                let t0 = crate::clock::Instant::now();
                let mut spp = po.samples;
                let mut device = None;
                let img = if progressive {
                    // same picture as last time? keep adding to it
                    // switching to or from the laid-out parts changes the picture, though not the model
                    let key = format!("{}{}|{:?}|{:?}|{}|{}|{}|{}|{}", self.revision, self.laid_out.as_ref().map(|r| format!("L{:?}{:?}", r.ids, r.gap)).unwrap_or_default() + &format!("A{:?}", self.anim_at), po.camera.eye, po.camera.target, po.camera.fov, po.width, po.height, po.sun, po.bounces) + &format!("|{:?}|{}|{}|{}|{:?}|{}|{:?}|{}", po.clip, po.sun_strength, po.exposure, po.sky_strength, po.background, po.ground, po.ground_color, po.warmth);
                    let (p, img) = crate::pt::progressive(self.pt.take(), key, model, &po, last_pass);
                    spp = p.spp;
                    device = Some(p.last_device);
                    self.pt = Some(p);
                    img
                } else {
                    crate::pt::render(model, &po)
                };
                let secs = t0.elapsed().as_secs_f64();
                let data = if let Some(path) = &out {
                    if let Some(dir) = std::path::Path::new(path).parent() {
                        std::fs::create_dir_all(dir).ok();
                    }
                    crate::safety::save_image(&img, path)?;
                    None
                } else {
                    use base64::Engine as _;
                    let mut buf = std::io::Cursor::new(Vec::new());
                    img.write_to(&mut buf, image::ImageFormat::Png)?;
                    Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(buf.into_inner())))
                };
                json!({"out": out, "data": data, "seconds": secs, "spp": spp, "pass_device": device, "sun": sun_note, "camera": {"eye": camera.eye, "target": camera.target, "fov": camera.fov}})
            }
            Command::Render { out, opts } => {
                // laid out, a render shows what the view shows
                let shown = self.shown_model();
                let whole: &Model = &shown;
                let cam = render::camera_for(whole, &opts);
                if let Some(path) = &out {
                    if let Some(dir) = std::path::Path::new(path).parent() {
                        std::fs::create_dir_all(dir).ok();
                    }
                    // flat figures turn to face this camera
                    let turned = whole.facing(glam::DVec3::from(cam.eye));
                    let fixed = render::RenderOpts { camera: Some(cam.clone()), ..opts.clone() };
                    crate::safety::save_image(&render::render(turned.as_ref().unwrap_or(whole), &fixed), path)?;
                }
                json!({"out": out, "camera": {"eye": cam.eye, "target": cam.target, "fov": cam.fov}})
            }
            Command::Environment { .. } => bail!("environment runs through Engine::exec"),
            Command::Sun { date, time, utc_offset } => serde_json::to_value(sun_at(&self.model, date.as_deref(), time.as_deref(), utc_offset)?)?,
            Command::MapTile { z, x, y } => {
                use base64::Engine as _;
                let png = crate::geo::map_tile(z, x, y)?;
                json!({"data": format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))})
            }
            Command::AddLocation { lat, lon, north, size, cells, imagery } => {
                let p = crate::geo::add_location(m, lat, lon, north, size, cells, imagery, &crate::geo::fetch)?;
                json!({"group": p.group, "elevation": p.elevation, "zoom": p.zoom})
            }
            Command::SetLocation { lat, lon, north } => {
                crate::geo::set_location(m, lat, lon, north)?;
                json!({"lat": lat, "lon": lon, "north": crate::geo::norm_north(north)})
            }
            Command::Thumbnail { component, asset, path, size } => {
                use base64::Engine as _;
                let px = size.clamp(32, 512);
                let png = if let Some(c) = component {
                    crate::library::thumbnail_of(&self.model, c, px)?
                } else if let Some(a) = asset {
                    let mut scratch = Model::default();
                    let id = crate::assets::definition(&mut scratch, &a)?;
                    crate::library::thumbnail_of(&scratch, id, px)?
                } else if let Some(p) = path {
                    crate::library::thumbnail_of_file(&p, px)?
                } else {
                    bail!("thumbnail needs a component, asset or path");
                };
                json!({"data": format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))})
            }
            Command::SaveImage { path, data } => {
                use base64::Engine as _;
                let b64 = data.strip_prefix("data:image/png;base64,").ok_or_else(|| anyhow::anyhow!("expected a PNG data URL"))?;
                let bytes = base64::engine::general_purpose::STANDARD.decode(b64)?;
                // only a real picture is written: decode it (this also bounds its size)
                let img = crate::safety::decode_image(&bytes, Some(image::ImageFormat::Png)).map_err(|e| anyhow::anyhow!("that isn't a PNG image the program can save: {e}"))?;
                let _ = img;
                if let Some(dir) = std::path::Path::new(&path).parent() {
                    std::fs::create_dir_all(dir).ok();
                }
                crate::safety::write_atomic(std::path::Path::new(&path), &bytes)?;
                json!({"path": path})
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::daylight;

    #[test]
    fn twilight_fades_only_the_procedural_sky() {
        let at = |altitude, hdri| {
            let (mut sun, mut sky) = (2.0, 1.0);
            daylight(altitude, hdri, &mut sun, &mut sky);
            (sun, sky)
        };
        assert_eq!(at(30.0, false), (2.0, 1.0));
        assert_eq!(at(0.0, false), (0.0, 1.0));
        assert_eq!(at(-6.0, false), (0.0, 0.125));
        assert_eq!(at(-30.0, false), (0.0, 1.0 / 64.0));
        assert_eq!(at(-30.0, true), (0.0, 1.0));
    }
}
