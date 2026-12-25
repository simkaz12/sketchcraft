//! Guides, dimensions, text, units, saved views, photo matching and the read-only reports.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;

/// What an agent or a plugin may save as scenes (#229's "show only" lists are copied into every undo step).
const MAX_SCENES_UNTRUSTED: usize = 500;
const MAX_SCENE_IDS_UNTRUSTED: usize = 20_000;

/// A group in `info`: its id and name, and what is out of the ordinary about it (the group around it, its tag, hidden, locked).
fn group_info(id: Id, g: &crate::model::Group) -> Value {
    let mut o = json!({"id": id, "name": g.name});
    if let Some(p) = g.parent {
        o["parent"] = json!(p);
    }
    if let Some(t) = &g.tag {
        o["tag"] = json!(t);
    }
    for (k, on) in [("hidden", g.hidden), ("locked", g.locked)] {
        if on {
            o[k] = json!(true);
        }
    }
    o
}

impl Engine {
    fn component_options(&self, id: Id) -> Result<Value> {
        let open = self.ctx.and_then(|d| self.model.definitions.get(&d));
        let active = open.map_or(&self.model, |d| &*d.model);
        let i = active.instances.get(&id).ok_or_else(|| anyhow::anyhow!("{id} is not a component placement"))?;

        let def = self.model.definitions.get(&i.def);
        let size = Model::placed_box(&self.model, &self.open_path, id).map(|placed| Model::own_size(placed).to_array());
        Ok(json!({"options": crate::dynamic::options(i, def), "size": size}))
    }

    pub(super) fn run_annotate(&mut self, cmd: Command) -> Result<Value> {
        // the laid-out view is the session's, not the model's (and always of the whole model, never inside `edit`)
        if let Command::LayOutParts { on, ids, gap } = cmd {
            if !on {
                self.laid_out = None;
                self.laid_out_by_other = false;
                return Ok(json!({"laid_out": false}));
            }
            if self.ctx.is_some() {
                bail!("close the component you are editing first, then lay out the parts");
            }
            let view = crate::parts_layout::laid_out_view(&self.model, &ids, gap)?;
            // the person's own view stays theirs when a plugin or an agent asks for it again
            let persons = self.laid_out.is_some() && !self.laid_out_by_other;
            self.laid_out = Some(crate::commands::LayOutRequest { ids, gap });
            self.laid_out_by_other = self.untrusted && !persons;
            let mut v = crate::parts_layout::summary(&view);
            v["laid_out"] = json!(true);
            return Ok(v);
        }
        // the plugin's notebook and the report are about the whole model, never the component open for editing
        if let Command::Quantities { ids } = &cmd {
            if self.ctx.is_some() {
                bail!("close the component you are editing first, then measure the model");
            }
            return crate::quantities::report(&self.model, ids);
        }
        if let Command::PluginData { plugin, value } = cmd {
            let ok = !plugin.is_empty() && plugin.len() <= 40 && plugin.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
            if !ok {
                bail!("a plugin's id is lowercase letters, digits and dashes, up to 40 ({plugin:?})");
            }
            let store = &mut self.model.plugin_data;
            return Ok(match value {
                None => json!({"value": store.get(&plugin)}),
                Some(v) if v.is_empty() => {
                    store.remove(&plugin);
                    json!({"value": null})
                }
                Some(v) => {
                    if v.len() > 64 * 1024 {
                        bail!("a plugin may keep at most 64 KB in the model");
                    }
                    if !store.contains_key(&plugin) && store.len() >= 50 {
                        bail!("the model already keeps data for 50 plugins");
                    }
                    store.insert(plugin, v.clone());
                    json!({"value": v})
                }
            });
        }
        if let Command::Options { id } = cmd {
            return self.component_options(id);
        }

        let ctx = self.ctx;
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::Guide { point, direction } => {
                let id = m.new_id();
                m.guides.push(crate::model::Guide { id, p: v3(point), dir: direction.map(|d| v3(d).normalize()) });
                json!({"guide": id})
            }
            Command::Dimension { from, to, offset, plane, gap, over } => {
                let id = m.new_id();
                let (a, b) = (v3(from), v3(to));
                let mut off = v3(offset);
                let mut n = None;
                if let Some(p) = plane {
                    // the dimension lies in that plane: its offset is turned into the plane, keeping how far it is
                    let nn = clean_normal(v3(p))?;
                    if let Some(d) = in_plane_dir(a, b, nn, off) {
                        off = d * off.length();
                    }
                    n = Some(nn);
                }
                let (gap, over) = (clean_len(gap, "gap")?, clean_len(over, "over")?);
                m.annotations.push(crate::model::Annotation::Dimension { id, a, b, offset: off, anchors: Box::new([None, None]), plane: n, gap, over });
                json!({"dimension": id, "length": round(a.distance(b))})
            }
            Command::DimensionEdit { id, offset, plane, normal, gap, over, reset_ext } => {
                let Some(i) = m.annotations.iter().position(|x| x.id() == id && matches!(x, crate::model::Annotation::Dimension { .. })) else {
                    bail!("no dimension {id}");
                };
                let crate::model::Annotation::Dimension { a, b, offset: cur, plane: cur_plane, gap: cur_gap, over: cur_over, .. } = &mut m.annotations[i] else { unreachable!() };
                let mut new_plane = *cur_plane;
                if let Some(n) = normal {
                    new_plane = Some(clean_normal(v3(n))?);
                } else if let Some(p) = &plane {
                    new_plane = match p.as_str() {
                        "x" => Some(DVec3::X),
                        "y" => Some(DVec3::Y),
                        "z" => Some(DVec3::Z),
                        "auto" | "none" => None,
                        other => bail!("plane must be x, y, z or auto (or give a normal), not \"{other}\""),
                    };
                }
                if let Some(v) = offset {
                    if !v.is_finite() || v.abs() > 1e6 {
                        bail!("offset must be a distance in metres");
                    }
                }
                // direction: the plane's, else the one it has now, else the one facing up
                let dist = cur.length();
                let dir = new_plane.and_then(|n| in_plane_dir(*a, *b, n, *cur));
                if new_plane != *cur_plane || offset.is_some() {
                    let d = dir.or_else(|| cur.try_normalize()).unwrap_or_else(|| up_across(*a, *b));
                    *cur = d * offset.unwrap_or(dist);
                }
                *cur_plane = new_plane;
                if reset_ext {
                    *cur_gap = None;
                    *cur_over = None;
                }
                if gap.is_some() {
                    *cur_gap = clean_len(gap, "gap")?;
                }
                if over.is_some() {
                    *cur_over = clean_len(over, "over")?;
                }
                json!({"dimension": id, "offset": round(cur.length()), "plane": cur_plane.map(|n| [round(n.x), round(n.y), round(n.z)])})
            }
            Command::Text { at, text, leader } => {
                let id = m.new_id();
                m.annotations.push(crate::model::Annotation::Text { id, at: v3(at), text, leader: leader.map(v3) });
                json!({"text": id})
            }
            Command::Units { units } => {
                if !["m", "cm", "mm", "ft", "in"].contains(&units.as_str()) {
                    bail!("units must be m, cm, mm, ft or in");
                }
                self.model.units = units.clone();
                json!({"units": units})
            }
            Command::ClearGuides => {
                m.guides.clear();
                json!({})
            }
            Command::ShowView { name } => {
                let v = m.views.iter().find(|v| v.name == name).cloned().ok_or_else(|| anyhow::anyhow!("no view {name}"))?;
                m.apply_view(&v);
                // Scenes share one image. Never apply an old scene's dials to a replacement HDRI.
                if let (Some(h), Some(saved)) = (&mut m.hdri, v.style.as_ref().and_then(|s| s.pointer("/render/hdri"))) {
                    if saved["id"].as_str() == Some(crate::scene::hdri_id(&h.data).as_str()) {
                        if let Some(angle) = saved["rotation"].as_f64() {
                            h.rotation = angle.rem_euclid(360.0) as f32;
                        }
                        if let Some(strength) = saved["strength"].as_f64() {
                            h.strength = (strength as f32).clamp(0.0, crate::hdri::MAX_STRENGTH);
                        }
                    }
                }
                serde_json::to_value(&v)?
            }
            Command::SceneState { sun_date, sun_time, active_tag, set_tag } => {
                if sun_date.is_some() || sun_time.is_some() {
                    let w = crate::model::SunWhen { date: sun_date.unwrap_or_else(|| "2026-06-21".into()), time: sun_time.unwrap_or_else(|| "15:00".into()) };
                    crate::commands::check_sun_when(&w)?;
                    m.sun_when = Some(w);
                } else if !set_tag {
                    m.sun_when = None;
                }
                if set_tag {
                    if let Some(t) = &active_tag {
                        if t.is_empty() || t.len() > 200 {
                            bail!("a tag name is 1 to 200 characters");
                        }
                    }
                    m.active_tag = active_tag;
                }
                json!({"sun": m.sun_when, "active_tag": m.active_tag})
            }
            Command::ShadowFlags { ids, cast, receive } => {
                m.check_unlocked(&ids)?;
                for id in &ids {
                    if !(m.faces.contains_key(id) || m.edges.contains_key(id) || m.groups.contains_key(id) || m.instances.contains_key(id)) {
                        bail!("no entity {id}");
                    }
                }
                for id in &ids {
                    let mut f = m.shadow_flags(*id);
                    f.cast = cast.unwrap_or(f.cast);
                    f.receive = receive.unwrap_or(f.receive);
                    if f.cast && f.receive {
                        m.shadows.remove(id);
                    } else {
                        m.shadows.insert(*id, f);
                    }
                }
                json!({"shadows": ids.iter().map(|i| (i.to_string(), m.shadow_flags(*i))).collect::<std::collections::BTreeMap<_, _>>()})
            }
            Command::SaveView { name, eye, target, fov, photo, style, section, camera_only, only, axes, sun_date, sun_time, active_tag } => {
                // an agent or a plugin keeps to a few hundred scenes and lists of what a scene shows that fit a
                // model; every scene is copied into each undo step
                if self.untrusted {
                    let new = !m.views.iter().any(|v| v.name == name);
                    if new && m.views.len() >= MAX_SCENES_UNTRUSTED {
                        bail!("this model has {} scenes; an agent or a plugin can add up to {MAX_SCENES_UNTRUSTED}", m.views.len());
                    }
                    if only.as_ref().is_some_and(|o| o.len() > MAX_SCENE_IDS_UNTRUSTED) {
                        bail!("a scene can show up to {MAX_SCENE_IDS_UNTRUSTED} things when an agent or a plugin saves it; name groups instead of every face");
                    }
                }
                let only = match only {
                    None => None,
                    Some(_) if camera_only => bail!("a scene can't be camera only and show only some things"),
                    Some(ids) => {
                        let mut ids: Vec<Id> = ids.into_iter().filter(|id| m.faces.contains_key(id) || m.edges.contains_key(id) || m.groups.contains_key(id) || m.instances.contains_key(id)).collect();
                        ids.sort_unstable();
                        ids.dedup();
                        if ids.is_empty() {
                            bail!("nothing to show: name the groups, components, faces or edges the scene shows");
                        }
                        Some(ids)
                    }
                };
                if let Some(p) = photo.as_deref() {
                    crate::safety::check_picture(p).map_err(|e| anyhow::anyhow!("photo: {e}"))?;
                }
                // re-saving a matched photo's scene keeps its photo
                let photo = photo.or_else(|| m.views.iter().find(|v| v.name == name).and_then(|v| v.photo.clone()));
                m.views.retain(|v| v.name != name);
                let (tags, hidden) = if camera_only {
                    (None, None)
                } else {
                    let hidden: Vec<Id> = m.groups.iter().filter(|(_, g)| g.hidden).map(|(k, _)| *k).chain(m.instances.iter().filter(|(_, i)| i.hidden).map(|(k, _)| *k)).chain(m.faces.iter().filter(|(_, f)| f.hidden).map(|(k, _)| *k)).chain(m.edges.iter().filter(|(_, e)| e.hidden).map(|(k, _)| *k)).collect();
                    (Some(m.tags.clone()), Some(hidden))
                };
                // a scene remembers the cut it was saved with: the caller's `section`, or — failing that — whatever
                // section plane is active now, so saving a scene while cut brings the cut back when the scene is shown
                let section = if camera_only {
                    None
                } else {
                    section.or_else(|| {
                        m.active_sections.iter().find_map(|id| m.sections.iter().find(|s| s.id == *id)).map(|s| {
                            let (o, n) = (s.origin, s.normal);
                            [o[0], o[1], o[2], n[0], n[1], n[2]]
                        })
                    })
                };
                let style = if camera_only { None } else { style };
                // the custom axes it was saved with: the caller's, or the model's own if it has moved them
                let axes = if camera_only { None } else { axes.or(m.axes) };
                // the same check `set_axes` makes (finite, two different directions); a good frame is kept exactly as
                // given, so the scene brings back the very axes it saw (normalising again would move them by a bit)
                if let Some([o, x, y]) = axes {
                    crate::model::axes_frame(o, x, y)?;
                }
                if active_tag.as_ref().is_some_and(|t| t.is_empty() || t.len() > crate::model::MAX_TAG_NAME) {
                    bail!("a tag name is 1 to {} characters", crate::model::MAX_TAG_NAME);
                }
                // the shadow date and time and the active tag it was saved with: the caller's, or the model's own
                let sun = match (sun_date, sun_time) {
                    (None, None) => m.sun_when.clone(),
                    (d, t) => {
                        let w = crate::model::SunWhen { date: d.unwrap_or_else(|| "2026-06-21".into()), time: t.unwrap_or_else(|| "15:00".into()) };
                        crate::commands::check_sun_when(&w)?;
                        Some(w)
                    }
                };
                let (sun, active_tag) = if camera_only { (None, None) } else { (sun, active_tag.or_else(|| m.active_tag.clone())) };
                m.views.push(crate::model::View { name, eye, target, fov, photo, style, tags, hidden, section, only, axes, sun, active_tag });
                json!({})
            }
            Command::MatchPhoto { name, width, height, red, green, blue, origin, distance, photo, known, measure } => {
                // the picture is looked at before any work is done on it
                if let Some(p) = &photo {
                    crate::safety::check_picture(p).map_err(|e| anyhow::anyhow!("photo: {e}"))?;
                }
                if measure.len() > 100 {
                    bail!("at most 100 sizes on one photo");
                }
                let why = |w: viewmath::photo::Wrong| anyhow::anyhow!(w.says());
                let cam = viewmath::photo::solve(width, height, red, green, blue, origin).map_err(why)?;
                let distance = match &known {
                    None => distance.max(0.01),
                    Some(k) if !(k.length.is_finite() && k.length > 0.0) => bail!("the known size has to be a length over 0"),
                    Some(k) => cam.distance_for(k.line, k.face.into(), k.length).map_err(why)?,
                };
                let mut sizes = Vec::new();
                for (i, l) in measure.iter().enumerate() {
                    let Some(ends) = cam.ends(l.line, l.face.into(), distance) else { bail!("size {} isn't on the face it is said to be on", i + 1) };
                    sizes.push((ends, viewmath::photo::Face::from(l.face)));
                }
                // with the dot on a top corner, what was measured would hang under the ground: stand it on it
                let low = sizes.iter().flat_map(|((a, b), _)| [a.z, b.z]).fold(0.0, f64::min);
                let up = DVec3::Z * (0.0 - low);
                let (eye, target) = (cam.eye(distance) + up, cam.target(distance) + up);
                let mut measured = Vec::new();
                for ((a, b), face) in sizes {
                    let (a, b) = (a + up, b + up);
                    for p in [a, b] {
                        if !m.guides.iter().any(|g| g.dir.is_none() && g.p.distance(p) < 1e-3) {
                            let id = m.new_id();
                            m.guides.push(crate::model::Guide { id, p, dir: None });
                        }
                    }
                    let id = m.new_id();
                    m.annotations.push(crate::model::Annotation::Dimension { id, a, b, offset: DVec3::ZERO, anchors: Box::new([None, None]), plane: Some(face.normal()), gap: None, over: None });
                    measured.push(json!({"dimension": id, "length": round(a.distance(b)), "from": a.to_array().map(round), "to": b.to_array().map(round)}));
                }
                m.views.retain(|v| v.name != name);
                m.views.push(crate::model::View { name: name.clone(), eye: eye.to_array(), target: target.to_array(), fov: cam.fov, photo, style: None, tags: None, hidden: None, section: None, only: None, axes: None, sun: None, active_tag: None });
                json!({"view": name, "eye": eye.to_array(), "target": target.to_array(), "fov": cam.fov, "distance": round(distance), "measured": measured, "raised": round(up.z)})
            }
            Command::DeleteView { name } => {
                m.views.retain(|v| v.name != name);
                json!({})
            }
            Command::Parts { ids } => json!({"parts": crate::plugins::parts(m, &ids), "units": m.units}),
            Command::PartsLayout { ids, gap } => crate::parts_layout::reply(m, &ids, gap)?,
            Command::LayOutParts { .. } => unreachable!("handled above"),
            Command::Info => {
                let b = m.world_bounds().map(|(lo, hi)| json!({"min": lo.to_array(), "max": hi.to_array()}));
                json!({
                    "vertices": m.vertices.len(),
                    "edges": m.edges.len(),
                    "faces": m.faces.len(),
                    "groups": m.groups.iter().map(|(id, g)| group_info(*id, g)).collect::<Vec<_>>(),
                    "materials": m.materials.keys().collect::<Vec<_>>(),
                    "active_group": m.active_group,
                    "editing": ctx,
                    "instances": m.instances.iter().map(|(id, i)| json!({"id": id, "name": i.name, "component": i.def})).collect::<Vec<_>>(),
                    "tags": &m.tags,
                    "views": m.views.iter().map(|v| &v.name).collect::<Vec<_>>(),
                    "bounds": b,
                    "read_only": self.read_only.as_ref().map(|r| r.reasons.clone()),
                    // where the model is on Earth (Model › Add location): lat, lon, elevation, or null
                    "location": m.location,
                })
            }
            Command::ProjectPhoto { view, ids, size } => {
                let faces = m.faces_of(&ids)?;
                let r = crate::photoproject::project(m, &view, &faces, size)?;
                json!({"faces": r.faces, "away": r.away})
            }
            Command::PhotoSolve { points, edges, fixed, scale, place, build, square } => {
                let mut sol = crate::photomodel::solve(m, &points, fixed.as_deref(), scale.map(|s| (s.a, s.b, s.length)))?;
                let squared = if square { crate::photomodel::square(&mut sol.points, &edges, 4.0) } else { 0 };
                // each photo's camera slides to its solved distance (same direction, same lens)
                for v in m.views.iter_mut() {
                    if let Some(d) = sol.distances.get(&v.name) {
                        let eye = DVec3::from(v.eye);
                        let moved = eye.normalize_or_zero() * *d;
                        v.target = (DVec3::from(v.target) + (moved - eye)).to_array();
                        v.eye = moved.to_array();
                    }
                }
                m.photo_points = points;
                m.photo_edges = edges.clone();
                if place {
                    let old = std::mem::take(&mut m.photo_guides);
                    m.guides.retain(|g| !old.contains(&g.id));
                    for p in sol.points.iter().flatten() {
                        let id = m.new_id();
                        m.guides.push(crate::model::Guide { id, p: DVec3::from(*p), dir: None });
                        m.photo_guides.push(id);
                    }
                }
                let mut built = 0;
                if build {
                    for [a, b] in &edges {
                        if let (Some(Some(p)), Some(Some(q))) = (sol.points.get(*a), sol.points.get(*b)) {
                            m.draw_line(DVec3::from(*p), DVec3::from(*q))?;
                            built += 1;
                        }
                    }
                }
                let mut v = serde_json::to_value(&sol)?;
                v["built"] = json!(built);
                v["squared"] = json!(squared);
                v
            }
            Command::Finish { ids, label, roughness, metalness, glass, emission, opacity } => {
                let faces = m.faces_of(&ids)?;
                if let Some(to) = opacity {
                    if !to.is_finite() {
                        bail!("opacity is a number from 0.05 to 1");
                    }
                    return Ok(json!({"faces": faces.len(), "materials": m.set_opacity(&faces, to)}));
                }
                let label: String = label.trim().chars().take(40).collect();
                if label.is_empty() {
                    bail!("name the finish");
                }
                let mut made = std::collections::BTreeSet::new();
                for fid in &faces {
                    let base = m.faces.get(fid).and_then(|f| f.material.clone());
                    // the base without an earlier finish's suffix
                    let root = base.as_deref().map(|b| b.rsplit_once(" (").filter(|(_, s)| s.ends_with(')')).map(|(r, _)| r.to_string()).unwrap_or_else(|| b.to_string()));
                    let name = format!("{} ({label})", root.as_deref().unwrap_or("Default"));
                    if !m.materials.contains_key(&name) {
                        let mut mat = root.as_deref().and_then(|r| m.materials.get(r)).or_else(|| base.as_deref().and_then(|b| m.materials.get(b))).cloned().unwrap_or_default();
                        mat.roughness = roughness.map(|x| x.clamp(0.0, 1.0));
                        mat.metalness = metalness.map(|x| x.clamp(0.0, 1.0));
                        mat.glass = glass;
                        mat.emission = emission.map(|x| x.clamp(0.0, 100.0));
                        m.materials.insert(name.clone(), mat);
                    }
                    if let Some(f) = m.faces.get_mut(fid) {
                        f.material = Some(name.clone());
                    }
                    made.insert(name);
                }
                json!({"faces": faces.len(), "materials": made})
            }
            Command::Report { path } => {
                let rows = crate::dynamic::report(m);
                if let Some(p) = &path {
                    crate::safety::write_output(p, crate::dynamic::report_csv(&rows))?;
                }
                json!({"rows": rows, "path": path})
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}

/// A plane normal that can be used: finite, not zero, unit length.
fn clean_normal(n: DVec3) -> Result<DVec3> {
    if !n.is_finite() || n.length() < 1e-9 {
        bail!("the plane's normal must be a direction");
    }
    Ok(n.normalize())
}

/// An optional extension-line length: metres, not negative, not absurd.
fn clean_len(v: Option<f64>, what: &str) -> Result<Option<f64>> {
    match v {
        Some(x) if !x.is_finite() || !(0.0..=1e4).contains(&x) => bail!("{what} must be a length in metres, 0 or more"),
        other => Ok(other),
    }
}

/// Which way a dimension drawn in the plane with normal `n` is pulled out from the measured line `a`-`b`: the
/// in-plane direction across the line, on the same side as `current` (or `n`'s own turn when there is none). None when
/// the line runs along the normal (no plane holds the dimension then) or no plane was given.
pub(crate) fn in_plane_dir(a: DVec3, b: DVec3, n: DVec3, current: DVec3) -> Option<DVec3> {
    let u = (b - a).try_normalize()?;
    // a plane the line leaves (an axis plane, say) is tilted to contain it
    let n = (n - u * n.dot(u)).try_normalize()?;
    let d = n.cross(u).try_normalize()?;
    Some(if current.dot(d) < 0.0 { -d } else { d })
}

/// A direction across the line `a`-`b`, as near to straight up as it can be (sideways for a vertical line).
fn up_across(a: DVec3, b: DVec3) -> DVec3 {
    let u = (b - a).try_normalize().unwrap_or(DVec3::X);
    let d = (DVec3::Z - u * DVec3::Z.dot(u)).try_normalize().unwrap_or_else(|| (DVec3::X - u * DVec3::X.dot(u)).normalize_or_zero());
    d
}
