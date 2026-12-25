//! Files in and out: save and open, the exports and the importers.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;

fn layout_result(r: crate::sketchup_layout::LayoutResult, group: Option<Id>) -> Value {
    json!({"group": group, "pages": r.pages, "page_names": r.page_names, "layers": r.layers, "faces": r.faces, "edges": r.edges, "labels": r.labels, "dimensions": r.dimensions, "images": r.images, "fills": r.fills, "skipped": r.skipped, "unsupported": r.unsupported, "units": r.units, "focus": [r.focus[0].to_array(), r.focus[1].to_array()]})
}

impl Engine {
    /// Read a LayOut package before changing the model. The browser and phone send
    /// base64; the desktop sends a path.
    fn layout_source(
        path: Option<String>,
        data: Option<String>,
        name: Option<String>,
    ) -> Result<(Vec<u8>, String)> {
        use base64::Engine as _;
        let bytes = match (data, &path) {
            (Some(b64), _) => {
                let max = crate::sketchup_layout::MAX_LAYOUT_BYTES;
                if b64.len() as u64 > max / 3 * 4 + 4 {
                    bail!("that LayOut file is more than {} MB", max >> 20);
                }
                base64::engine::general_purpose::STANDARD.decode(b64.trim())?
            }
            (None, Some(p)) => {
                let len = crate::safety::regular_len(std::path::Path::new(p))?;
                if len > crate::sketchup_layout::MAX_LAYOUT_BYTES {
                    bail!(
                        "{p} is {} MB; SketchCraft imports LayOut files up to {} MB",
                        len >> 20,
                        crate::sketchup_layout::MAX_LAYOUT_BYTES >> 20
                    );
                }
                crate::safety::read_regular(std::path::Path::new(p), crate::sketchup_layout::MAX_LAYOUT_BYTES)?
            }
            _ => bail!("import_layout needs a path or data"),
        };
        // Check the bytes themselves as well as the encoded or on-disk size:
        // the file may have grown between the metadata read and the read, and
        // a base64 estimate must never be the only limit.
        if bytes.len() as u64 > crate::sketchup_layout::MAX_LAYOUT_BYTES {
            bail!(
                "that LayOut file is more than {} MB",
                crate::sketchup_layout::MAX_LAYOUT_BYTES >> 20
            );
        }
        let label = name.unwrap_or_else(|| {
            path.as_deref()
                .and_then(|p| std::path::Path::new(p).file_stem())
                .map(|s| crate::library::nice_name(&s.to_string_lossy()))
                .unwrap_or_else(|| "SketchUp LayOut document".into())
        });
        Ok((bytes, label))
    }

    pub(super) fn run_files(&mut self, cmd: Command) -> Result<Value> {
        // Opening a LayOut document replaces the current model. Build the new
        // model first and swap it in only after the whole package has imported
        // successfully, so a bad document cannot erase what was open.
        if matches!(&cmd, Command::ImportLayout { replace: true, .. }) {
            if self.untrusted {
                bail!("only the app can open a LayOut document as the model");
            }
            let Command::ImportLayout {
                path,
                data,
                at,
                name,
                page,
                top_level: _,
                replace: _,
            } = cmd
            else {
                unreachable!()
            };
            let (bytes, label) = Self::layout_source(path, data, name)?;
            let mut opened = Model::default();
            let r = crate::sketchup_layout::import(&mut opened, &bytes, &label, page, v3(at))?;
            opened.ungroup(r.group)?;
            self.model = opened;
            self.oversize = self.model.over_limits();
            self.read_only = None;
            self.close_all();
            self.batch = None;
            self.names.clear();
            return Ok(layout_result(r, None));
        }
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::Save { path, expect, expect_missing } => {
                // never write a model with NaN or absurd numbers: it couldn't be opened again
                self.model.check_sane()?;
                let want = match (expect, expect_missing) {
                    (Some(_), true) => bail!("save takes \"expect\" or \"expect_missing\", not both"),
                    // a token that isn't a version of this build ("unknown", an older build's) matches nothing
                    (Some(t), false) => Expect::Version(t),
                    (None, true) => Expect::Missing,
                    (None, false) => Expect::Unchecked,
                };
                let bytes = crate::format::to_string(&self.model)?;
                let version = save_checked(std::path::Path::new(&path), bytes.as_bytes(), want)?;
                json!({"path": path, "stamp": version.map(|v| v.to_token())})
            }
            Command::FileStatus { path, stamp, seen } => {
                use crate::safety::{poll_version, FileVersion};
                let Some(stamp) = FileVersion::from_token(&stamp) else { return Ok(json!({"status": "unavailable"})) };
                let seen = if let Some(t) = seen {
                    let Some(v) = FileVersion::from_token(&t) else { return Ok(json!({"status": "unavailable"})) };
                    Some(v)
                } else {
                    None
                };
                match poll_version(std::path::Path::new(&path), stamp, seen) {
                    Ok(Some(v)) if v == stamp => json!({"status": "unchanged"}),
                    Ok(Some(v)) if Some(v) != seen && v.same_content(&stamp) => json!({"status": "unchanged", "stamp": v.to_token()}),
                    Ok(Some(v)) => json!({"status": "changed", "found": v.to_token()}),
                    Ok(None) => json!({"status": "missing"}),
                    Err(_) => json!({"status": "unavailable"}),
                }
            }
            Command::ModelText => {
                self.model.check_sane()?;
                json!({"data": crate::format::to_string(&self.model)?})
            }
            Command::Open { path, data } => {
                // what is opened: a file, or a model's contents handed over (a bundled example), checked the same way
                let (path, data) = match (path, data) {
                    (Some(p), None) => (p, None),
                    (None, Some(d)) => ("the model".to_string(), Some(d)),
                    _ => bail!("open needs a path or the model's data, not both"),
                };
                let from_data = data.is_some();
                // the whole file is read into memory (a model takes several times its file size once opened): look at the size first
                let len = match &data {
                    Some(d) => d.len() as u64,
                    None => crate::safety::regular_len(std::path::Path::new(&path))?,
                };
                if len > MAX_OPEN_BYTES {
                    bail!("{path} is {} MB; SketchCraft opens models up to {} MB", len >> 20, MAX_OPEN_BYTES >> 20);
                }
                // an agent opens what an agent may hold (its own model cap, with room for the file's escapes), not the person's whole 768 MB
                if self.untrusted && len > MAX_OPEN_BYTES_UNTRUSTED {
                    bail!("{path} is {} MB; an agent or a plugin can open models up to {} MB (the person can open larger ones)", len >> 20, MAX_OPEN_BYTES_UNTRUSTED >> 20);
                }
                // a file comes with the stamp of the very bytes read: saving over it later checks it is still that file
                let (text, stamp) = match data {
                    Some(d) => (d, None),
                    None => {
                        let (bytes, stamp) = crate::safety::read_versioned(std::path::Path::new(&path), if self.untrusted { MAX_OPEN_BYTES_UNTRUSTED } else { MAX_OPEN_BYTES })?;
                        let text = String::from_utf8(bytes).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "stream did not contain valid UTF-8"))?;
                        (text, stamp)
                    }
                };
                // the file's top level is looked at before the model is read: a newer file opens read-only (see `format`)
                let read_only = crate::format::check(text.as_bytes());
                let mut opened: Model = serde_json::from_str(&text).map_err(|e| anyhow::anyhow!("{path} isn't a model SketchCraft can read: {e}"))?;
                drop(text);
                opened.clamp_colours();
                if let Some(what) = opened.broken_refs(false).first() {
                    bail!("{path} isn't a consistent model ({what} refers to something that isn't there)");
                }
                // components that contain themselves, nest absurdly deep or multiply into millions of faces would take the program down when drawn
                if let Err(why) = opened.check_nesting(if self.untrusted { crate::nesting::MAX_EXPANDED_UNTRUSTED } else { crate::nesting::MAX_EXPANDED }) {
                    bail!("{path} can't be opened: {why}. Nothing was changed.");
                }
                // ids from outside: the counter must be above every id in the file, or the next drawing overwrites something
                opened.repair_ids();
                // groups that sit inside each other in a loop (a damaged or hand-edited file) would send copying round forever: each loop is broken
                let group_repair = opened.repair_group_nesting();
                opened.vet_pictures();
                opened.vet_face_data();
                opened.vet_scene_state();
                let sheets_clamped = opened.vet_sheets();
                if self.untrusted && opened.size_estimate() > crate::model::MAX_MODEL_BYTES_UNTRUSTED {
                    bail!("{path} is a model of about {} MB; an agent or a plugin can open models up to {} MB (the person can open larger ones)", opened.size_estimate() >> 20, crate::model::MAX_MODEL_BYTES_UNTRUSTED >> 20);
                }
                // too much geometry or too many bytes is not a reason to refuse the file: it opens for viewing and cutting down (see `oversize`)
                opened.check_sane_with(false)?;
                self.oversize = opened.over_limits();
                self.model = opened;
                self.read_only = read_only;
                // which group was open for editing is a matter of the program that saved it, not of the model: a program
                // that opens the file must not draw into someone else's open group (and tie its work to that group's undo)
                self.model.active_group = None;
                self.batch = None;
                self.close_all();
                self.names.clear();
                let mut v = json!({"path": if from_data { None } else { Some(&path) }, "faces": self.model.faces.len(), "read_only": self.read_only.as_ref().map(|r| r.reasons.clone()), "stamp": stamp.map(|s| s.to_token())});
                if !sheets_clamped.is_empty() {
                    v["sheets_clamped"] = json!(sheets_clamped);
                }
                group_repair.add_to(&mut v);
                v
            }
            Command::ExportGltf { path, only } => json!({"path": path, "triangles": export::write_gltf_only(&self.model, &path, &only, true)?}),
            Command::ExportGlb { path, only } => json!({"path": path, "triangles": export::write_glb_only(&self.model, &path, &only)?}),
            Command::ExportWeb { path, title, background, auto_rotate, start, style, camera, controls, assets, file_only, dry_run } => {
                let req = crate::webexport::Request { title: title.unwrap_or_default(), background, auto_rotate, start, style, camera, controls, file_only };
                let assets: Vec<(String, String)> = assets.into_iter().map(|a| (a.name, a.data)).collect();
                let page = crate::webexport::build(&self.model, &req, &assets)?;
                if !dry_run {
                    crate::webexport::write(&page, &path)?;
                }
                json!({"path": path, "bytes": page.bytes(), "files": page.files.iter().map(|(n, b)| json!({"name": n, "bytes": b.len()})).collect::<Vec<_>>(), "scenes": self.model.views.len(), "scene_pictures": page.pictures, "scenes_left_out": page.left_out, "dry_run": dry_run})
            }
            Command::ExportFbx { path, binary } => {
                let r = crate::fbx_export::write_fbx(&self.model, &path, binary.unwrap_or(true))?;
                json!({"path": path, "meshes": r.meshes, "triangles": r.triangles, "binary": binary.unwrap_or(true)})
            }
            Command::ExportStl { path, scale } => json!({"path": path, "triangles": export::write_stl(&self.model, &path, scale)?}),
            Command::Export3mf { path, units } => {
                let w = crate::threemf::write_3mf(&self.model, &path, units.as_deref().unwrap_or("millimeter"))?;
                // a model that is not solid slices badly: say so here, the print check says where
                let solid = self.model.everything_is_solid();
                json!({"path": path, "objects": w.objects, "triangles": w.triangles, "vertices": w.vertices, "unit": w.unit, "solid": solid})
            }
            Command::ImportDxf { path, text, units, at, name } => {
                let text = match (text, &path) {
                    (Some(t), _) => t,
                    (None, Some(p)) => String::from_utf8_lossy(&crate::safety::read_regular_whole(std::path::Path::new(p))?).into_owned(),
                    _ => bail!("import_dxf needs a path or text"),
                };
                let label = name.or_else(|| path.as_deref().and_then(|p| std::path::Path::new(p).file_stem()).map(|s| tidy_name(&s.to_string_lossy()))).unwrap_or_else(|| "DXF drawing".into());
                let r = crate::dxf::import(m, &text, &label, units.as_deref(), v3(at))?;
                json!({"group": r.group, "layers": r.layers, "faces": r.faces, "edges": r.edges, "units": r.units, "skipped": r.skipped, "labels": r.labels, "dimensions": r.dimensions, "focus": [r.focus[0].to_array(), r.focus[1].to_array()]})
            }
            Command::ImportDwg { path, units, at } => {
                let scratch = crate::safety::TempDir::new("sketchcraft-dwg")?;
                let tmp = scratch.path().to_path_buf();
                let dxf = crate::dwg::to_dxf(std::path::Path::new(&path), &tmp);
                let r = dxf.and_then(|d| {
                    let text = String::from_utf8_lossy(&crate::safety::read_regular_whole(&d)?).into_owned();
                    let label = std::path::Path::new(&path).file_stem().map(|s| tidy_name(&s.to_string_lossy())).unwrap_or_else(|| "DWG drawing".into());
                    crate::dxf::import(m, &text, &label, units.as_deref(), v3(at))
                });
                let r = r?;
                json!({"group": r.group, "layers": r.layers, "faces": r.faces, "edges": r.edges, "units": r.units, "skipped": r.skipped, "labels": r.labels, "dimensions": r.dimensions, "focus": [r.focus[0].to_array(), r.focus[1].to_array()]})
            }
            Command::ExportDwg { path } => {
                let scratch = crate::safety::TempDir::new("sketchcraft-dwgout")?;
                let tmp = scratch.path().to_path_buf();
                let stem = std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "model".into());
                let dxf = tmp.join(format!("{stem}.dxf"));
                let r = crate::export2::write_dxf(&self.model, dxf.to_str().unwrap()).and_then(|n| crate::dwg::from_dxf(&dxf, std::path::Path::new(&path)).map(|_| n));
                json!({"path": path, "triangles": r?})
            }
            Command::ExportIfc { path, project } => {
                let project = project.unwrap_or_else(|| std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "Project".into()));
                json!({"path": path, "elements": crate::ifc::write_ifc(&self.model, &path, &project)?})
            }
            Command::ExportDae { path } => json!({"path": path, "triangles": crate::export2::write_dae(&self.model, &path)?}),
            Command::ExportKmz { path } => json!({"path": path, "triangles": crate::export3::write_kmz(&self.model, &path)?}),
            Command::Export3ds { path } => {
                let (tris, parts, notes) = crate::export3::write_3ds(&self.model, &path)?;
                json!({"path": path, "triangles": tris, "meshes": parts, "notes": notes})
            }
            Command::ExportUsdz { path } => json!({"path": path, "triangles": crate::export3::write_usdz(&self.model, &path)?}),
            Command::SkpExportReport => {
                if self.ctx.is_some() { bail!("Close the component before exporting a SketchUp copy."); }
                json!({"report": crate::skp_export::report(&self.model)?})
            }
            Command::ExportSkp { path } => {
                if self.ctx.is_some() { bail!("Close the component before exporting a SketchUp copy."); }
                let dest = std::path::Path::new(&path);
                if !dest.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("skp")) {
                    bail!("Choose a file name ending in .skp.");
                }
                if dest.try_exists()? { bail!("Choose a new file name for the SketchUp copy. The existing file was left alone."); }
                let bytes = crate::skp_export::encode(&self.model)?;
                save_checked(dest, &bytes, Expect::Missing)?;
                json!({"path": path, "bytes": bytes.len()})
            }
            Command::ExportDxf { path } => json!({"path": path, "triangles": crate::export2::write_dxf(&self.model, &path)?}),
            Command::ExportViewDxf { path, view, camera, beyond } => {
                let spec = crate::layout::ViewportSpec { view: view.unwrap_or_else(|| "iso".into()), camera, beyond, ..Default::default() };
                let (w, h) = crate::layout::write_view_dxf(&self.model, &path, &spec)?;
                json!({"path": path, "projection": "parallel", "width_mm": w, "height_mm": h})
            }
            Command::ExportPdf { path, title, opts } => {
                let img = render::render(&self.model, &opts);
                let t = title.unwrap_or_else(|| std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default());
                crate::export2::write_pdf(&img, &format!("{t}  -  SketchCraft"), &path)?;
                json!({"path": path})
            }
            Command::ImportObj { path, text, up, scale, at, name } => {
                let text = match (text, &path) {
                    (Some(t), _) => t,
                    (None, Some(p)) => {
                        // the file is read whole, and a model takes several times its size once imported
                        let len = crate::safety::regular_len(std::path::Path::new(p))?;
                        if len > MAX_OBJ_BYTES {
                            bail!("{p} is {} MB; SketchCraft imports OBJ files up to {} MB", len >> 20, MAX_OBJ_BYTES >> 20);
                        }
                        crate::safety::read_regular_string(std::path::Path::new(p), MAX_OBJ_BYTES)?
                    }
                    _ => bail!("import_obj needs a path or text"),
                };
                let p = path.as_deref().map(std::path::Path::new);
                let label = name.or_else(|| p.and_then(|p| p.file_stem()).map(|s| tidy_name(&s.to_string_lossy()))).unwrap_or_else(|| "Imported".into());
                let r = crate::import::import_obj(m, &text, p.and_then(|p| p.parent()), &label, up.eq_ignore_ascii_case("y"), scale, v3(at))?;
                json!({"instance": r.instance, "component": r.component, "groups": r.groups, "faces": r.faces, "skipped": r.skipped})
            }
            Command::ImportStl { path, data, units, merge_coplanar, at, name } => {
                let bytes = mesh_file_bytes("import_stl", "STL", data, &path)?;
                let (_, per_metre) = crate::threemf::unit_scale(units.as_deref().unwrap_or("millimeter"), &m.units)?;
                let label = name.or_else(|| path.as_deref().and_then(|p| std::path::Path::new(p).file_stem()).map(|s| tidy_name(&s.to_string_lossy()))).unwrap_or_else(|| "STL model".into());
                let r = crate::importmesh::import_stl(m, &bytes, &label, 1.0 / per_metre, v3(at), merge_coplanar)?;
                json!({"instance": r.instance, "component": r.component, "groups": r.groups, "faces": r.faces, "skipped": r.skipped})
            }
            Command::Import3mf { path, data, merge_coplanar, at, name } => {
                let bytes = mesh_file_bytes("import_3mf", "3MF", data, &path)?;
                let label = name.or_else(|| path.as_deref().and_then(|p| std::path::Path::new(p).file_stem()).map(|s| tidy_name(&s.to_string_lossy()))).unwrap_or_else(|| "3MF model".into());
                let r = crate::importmesh::import_3mf(m, &bytes, &label, v3(at), merge_coplanar)?;
                json!({"instance": r.instance, "component": r.component, "groups": r.groups, "faces": r.faces, "skipped": r.skipped})
            }
            Command::ImportSkp { path, data, at, name, top_level } => {
                // its components would land in the open component's own table, under ids that can match the model's: close it first
                if self.ctx.is_some() {
                    bail!("close the component you're editing first: a SketchUp file's components can't be imported inside one");
                }
                use base64::Engine as _;
                let bytes = match (data, &path) {
                    (Some(b64), _) => base64::engine::general_purpose::STANDARD.decode(b64.trim())?,
                    (None, Some(p)) => {
                        // the file is read whole and a model takes several times its size once imported
                        let len = crate::safety::regular_len(std::path::Path::new(p))?;
                        if len > MAX_OPEN_BYTES {
                            bail!("{p} is {} MB; SketchCraft imports SketchUp files up to {} MB", len >> 20, MAX_OPEN_BYTES >> 20);
                        }
                        if self.untrusted && len > MAX_OPEN_BYTES_UNTRUSTED {
                            bail!("{p} is {} MB; an agent or a plugin can import SketchUp files up to {} MB (the person can import larger ones)", len >> 20, MAX_OPEN_BYTES_UNTRUSTED >> 20);
                        }
                        crate::safety::read_regular(std::path::Path::new(p), if self.untrusted { MAX_OPEN_BYTES_UNTRUSTED } else { MAX_OPEN_BYTES })?
                    }
                    _ => bail!("import_skp needs a path or data"),
                };
                let label = name.unwrap_or_else(|| {
                    path.as_deref()
                        .and_then(|p| std::path::Path::new(p).file_stem())
                        .map(|s| crate::library::nice_name(&s.to_string_lossy()))
                        .unwrap_or_else(|| "SketchUp model".into())
                });
                // the person's own pick may be a big model (#549); an agent's or a plugin's keeps the tighter limits
                let r = crate::skp::import_owned(m, bytes, v3(at), &label, !self.untrusted)?;
                // opened as the model: the wrapper goes, what was in it lands where SketchUp had it
                let group = if top_level {
                    m.ungroup(r.group)?;
                    None
                } else {
                    Some(r.group)
                };
                json!({"group": group, "version": r.version, "faces": r.faces, "components": r.components, "placed": r.placed, "dimensions": r.dimensions, "labels": r.labels, "skipped_annotations": r.skipped_annotations, "dimensions_attached": r.dimensions_attached, "dimensions_unattached": r.dimensions_unattached, "screen_texts": r.screen_texts, "skipped_labels": crate::policy::untrusted_text(&r.skipped_labels), "report": skp_report(&r), "openings_cut": r.openings_cut, "scenes": r.scenes, "camera": r.camera.map(|(eye, target, fov)| json!({"eye": eye, "target": target, "fov": fov}))})
            }
            Command::ImportLayout {
                path,
                data,
                at,
                name,
                page,
                top_level,
                replace: false,
            } => {
                // the pages make their own groups and would land in an open component's table under ids that can
                // match the model's: close it first
                if self.ctx.is_some() {
                    bail!("close the component you're editing first: a LayOut document's pages can't be imported inside one");
                }
                let (bytes, label) = Self::layout_source(path, data, name)?;
                let r = crate::sketchup_layout::import(m, &bytes, &label, page, v3(at))?;
                // opened as the model: the wrapper goes, the pages stay at the top level
                let group = if top_level {
                    m.ungroup(r.group)?;
                    None
                } else {
                    Some(r.group)
                };
                layout_result(r, group)
            }
            Command::ImportLayout { replace: true, .. } => {
                unreachable!("replacing the model is handled before the active model is borrowed")
            }
            Command::ImportSketchcraft { path, data, at, name } => {
                // its components would land in the open component's own table, under ids that can match the model's: close it first
                if self.ctx.is_some() {
                    bail!("close the component you're editing first: a model's components can't be imported inside one");
                }
                let text = match (data, &path) {
                    (Some(d), _) => {
                        if d.len() as u64 > MAX_OPEN_BYTES {
                            bail!("that model is {} MB; SketchCraft imports models up to {} MB", d.len() >> 20, MAX_OPEN_BYTES >> 20);
                        }
                        d
                    }
                    (None, Some(p)) => {
                        // read whole, and a model takes several times its size once it is in memory
                        let len = crate::safety::regular_len(std::path::Path::new(p))?;
                        if len > MAX_OPEN_BYTES {
                            bail!("{p} is {} MB; SketchCraft imports models up to {} MB", len >> 20, MAX_OPEN_BYTES >> 20);
                        }
                        crate::safety::read_regular_string(std::path::Path::new(p), MAX_OPEN_BYTES)?
                    }
                    _ => bail!("import_sketchcraft needs a path or data"),
                };
                let label = name.or_else(|| path.as_deref().and_then(|p| std::path::Path::new(p).file_stem()).map(|s| crate::library::nice_name(&s.to_string_lossy()))).unwrap_or_else(|| "Imported model".into());
                let (mut src, repair) = crate::library::parse_model(&text, &label)?;
                drop(text);
                crate::library::ready_to_place(&mut src, &label)?;
                let (faces, groups, parts, materials, tags) = (src.faces.len() + src.definitions.values().map(|d| d.model.faces.len()).sum::<usize>(), src.groups.len(), src.definitions.len(), src.materials.len(), src.tags.len());
                let instance = crate::library::import_model(m, src, &label, v3(at))?;
                let component = m.instances[&instance].def;
                let mut v = json!({"instance": instance, "component": component, "name": label, "faces": faces, "groups": groups, "components": parts, "materials": materials, "tags": tags});
                repair.add_to(&mut v);
                v
            }
            Command::ImportCloud { path, units, max_points } => {
                let scale = match units.as_deref().unwrap_or("m") {
                    "m" => 1.0,
                    "cm" => 0.01,
                    "mm" => 0.001,
                    "ft" => 0.3048,
                    "in" => 0.0254,
                    u => bail!("units must be m, cm, mm, ft or in (not {u})"),
                };
                let bytes = crate::safety::read_regular_whole(std::path::Path::new(&path)).map_err(|e| anyhow::anyhow!("can't read {path}: {e}"))?;
                let (c, shift) = crate::cloud::read(&path, &bytes, scale, max_points.clamp(1, 50_000_000))?;
                let id = m.new_id();
                let (count, colored) = (c.len(), !c.colors.is_empty());
                m.clouds.insert(id, c);
                json!({"cloud": id, "points": count, "colored": colored, "shift": shift.to_array()})
            }
            Command::CloudData { id, max } => {
                let c = m.clouds.get(&id).ok_or_else(|| anyhow::anyhow!("no cloud {id}"))?;
                let (p, col) = c.thinned(max.clamp(1, 20_000_000));
                use base64::Engine as _;
                let b = base64::engine::general_purpose::STANDARD;
                json!({"points": b.encode(crate::cloud::f32_bytes(&p)), "colors": b.encode(&col), "count": p.len() / 3, "version": c.version})
            }
            Command::Cloud { id, name, hidden, delete } => {
                if delete {
                    m.clouds.remove(&id).ok_or_else(|| anyhow::anyhow!("no cloud {id}"))?;
                    json!({"deleted": id})
                } else {
                    let c = m.clouds.get_mut(&id).ok_or_else(|| anyhow::anyhow!("no cloud {id}"))?;
                    if let Some(n) = name.filter(|n| !n.trim().is_empty()) {
                        c.name = n.trim().chars().take(80).collect();
                    }
                    if let Some(h) = hidden {
                        c.hidden = h;
                    }
                    json!({"cloud": id})
                }
            }
            Command::ImportIfc { path } => {
                let r = crate::ifcin::import(m, std::path::Path::new(&path))?;
                json!({"group": r.group, "elements": r.elements, "faces": r.faces, "storeys": r.storeys, "schema": r.schema})
            }
            Command::ImportGltf { path, data, at, name } => {
                use base64::Engine as _;
                const MAX: u64 = 256 << 20;
                let bytes = match (data, &path) {
                    (Some(b64), _) if b64.len() as u64 <= MAX / 3 * 4 + 4 => base64::engine::general_purpose::STANDARD.decode(b64.trim())?,
                    (Some(_), _) => bail!("glTF file exceeds 256 MB"),
                    (None, Some(p)) => {
                        crate::safety::read_regular(std::path::Path::new(p), MAX)?
                    }
                    _ => bail!("import_gltf needs a path or data"),
                };
                if bytes.len() as u64 > MAX { bail!("glTF file exceeds 256 MB"); }
                let label = name.or_else(|| path.as_deref().and_then(|p| std::path::Path::new(p).file_stem()).map(|s| tidy_name(&s.to_string_lossy()))).unwrap_or_else(|| "glTF model".into());
                crate::gltf::import(m, &bytes, &label, v3(at))?
            }
            Command::ImportFbx { path, data, at, name } => {
                use base64::Engine as _;
                let bytes = match (data, &path) {
                    (Some(b64), _) => base64::engine::general_purpose::STANDARD.decode(b64.trim())?,
                    (None, Some(p)) => crate::safety::read_regular_whole(std::path::Path::new(p))?,
                    _ => bail!("import_fbx needs a path or data"),
                };
                let label = name.or_else(|| path.as_deref().and_then(|p| std::path::Path::new(p).file_stem()).map(|s| tidy_name(&s.to_string_lossy()))).unwrap_or_else(|| "FBX model".into());
                let r = crate::fbx::import(m, &bytes, &label, v3(at))?;
                json!({"instance": r.instance, "component": r.component, "meshes": r.meshes, "faces": r.faces})
            }
            Command::ExportObj { path } => {
                let r = export::write_obj_report(&self.model, &path)?;
                json!({"path": path, "triangles": r.triangles, "mtl": r.mtl, "textures_dir": r.textures_dir, "images": r.images, "skipped": r.skipped})
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}

/// What a save expects to find at its path.
enum Expect {
    /// nothing asked: written whatever is there (as always: the CLI, scripts)
    Unchecked,
    /// the file must still be this version (the `stamp` token of an `open` or a `save`)
    Version(String),
    /// no file there (saving again where a file was moved or deleted)
    Missing,
}

/// Write a saved model to `path` as `want` asks, and return the version written (None: its stamp couldn't be taken).
///
/// For a protected save (`want` not `Unchecked`) the file is read whole and compared just before the new one is renamed
/// into place; when it is not what was expected nothing is written and the error is a `FileConflict` (a file that can't
/// be read is a plain error, never a match). What this can't rule out: another program (or another SketchCraft saving
/// the same file at the same moment) writing it between that last check and the rename.
fn save_checked(path: &std::path::Path, bytes: &[u8], want: Expect) -> Result<Option<crate::safety::FileVersion>> {
    use crate::safety::Written;
    let mut late = None;
    let written = crate::safety::write_atomic_guarded(path, bytes, || {
        if let Expect::Unchecked = want {
            return true;
        }
        let found = match crate::safety::file_version(path) {
            Ok(found) => found,
            Err(why) => {
                late = Some(anyhow::anyhow!("{} couldn't be read to check it is still the version you opened or last saved ({why}), so nothing was written. Try again, or save it under another name.", path.display()));
                return false;
            }
        };
        let expected = match (&want, &found) {
            (Expect::Missing, None) => true,
            (Expect::Version(t), Some(f)) => *t == f.to_token(),
            _ => false,
        };
        if !expected {
            late = Some(anyhow::Error::new(FileConflict { path: path.display().to_string(), found }));
        }
        expected
    })?;
    match written {
        Written::Done(s) => Ok(crate::safety::written_version(s, bytes)),
        Written::Refused => Err(late.unwrap_or_else(|| anyhow::anyhow!("{} was not saved", path.display()))),
    }
}

/// Saving over a file that is no longer what the saver expected: refused, the file left as it is. The reply carries
/// `conflict` ("changed" or "missing") and `found` (the version there now) beside the message.
#[derive(Debug, Clone)]
pub struct FileConflict {
    pub path: String,
    /// the version there now; None: there is no file there
    pub found: Option<crate::safety::FileVersion>,
}

impl FileConflict {
    pub fn kind(&self) -> &'static str {
        if self.found.is_some() {
            "changed"
        } else {
            "missing"
        }
    }
}

impl std::fmt::Display for FileConflict {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.found {
            Some(_) => write!(f, "{} changed on disk since it was opened or last saved here, so nothing was written", self.path),
            None => write!(f, "{} is no longer there (it was moved, renamed or deleted), so nothing was written", self.path),
        }
    }
}

impl std::error::Error for FileConflict {}

/// The import report as the reply carries it: counts of what came across, and each kind of thing left out with its
/// reason. Names and words in it are from the file, so they are marked as its text (`untrusted_text`).
fn skp_report(r: &crate::skp::ImportSummary) -> Value {
    let rep = &r.report;
    let skipped: Vec<Value> = rep.skipped.iter().map(|s| json!({"what": s.what, "count": s.count, "why": s.why, "items": crate::policy::untrusted_text(&s.items)})).collect();
    json!({
        "version": r.version,
        "imported": {
            "faces": r.faces, "lines": rep.lines, "components": r.components, "placed": r.placed,
            "materials": rep.materials, "textured_materials": rep.textured_materials, "textures": rep.textures,
            "dimensions": r.dimensions, "labels": r.labels,
        },
        "skipped": skipped,
    })
}

/// The bytes of an STL or 3MF file: base64 `data`, or the file at `path` (refused over the size an import holds).
fn mesh_file_bytes(cmd: &str, what: &str, data: Option<String>, path: &Option<String>) -> Result<Vec<u8>> {
        use base64::Engine as _;
        Ok(match (data, path) {
            (Some(b64), _) if b64.len() as u64 > MAX_OBJ_BYTES / 3 * 4 + 4 => bail!("{what} file exceeds {} MB", MAX_OBJ_BYTES >> 20),
            (Some(b64), _) => base64::engine::general_purpose::STANDARD.decode(b64.trim())?,
            (None, Some(p)) => {
                let len = crate::safety::regular_len(std::path::Path::new(p))?;
                if len > MAX_OBJ_BYTES {
                    bail!("{p} is {} MB; SketchCraft imports {what} files up to {} MB", len >> 20, MAX_OBJ_BYTES >> 20);
                }
                crate::safety::read_regular(std::path::Path::new(p), MAX_OBJ_BYTES)?
            }
            _ => bail!("{cmd} needs a path or data"),
        })
    }
