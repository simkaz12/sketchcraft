//! The component library and plugins.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;

/// The commands that read the web and the kept files and never the model: the plugin library's list and pictures and
/// the warehouse's index, pictures and model files. The app runs them for the person without holding the engine, so a
/// slow download never makes an edit (or the next download) wait behind it.
fn is_detached(cmd: &Command) -> bool {
    matches!(cmd, Command::PluginLibrary | Command::PluginLibraryPicture { .. } | Command::Warehouse | Command::WarehouseGet { .. } | Command::WarehousePicture { .. })
}

fn run_detached(cmd: Command) -> Result<Value> {
    Ok(match cmd {
        Command::PluginLibrary => crate::plugcatalog::library()?,
        Command::PluginLibraryPicture { id, n } => crate::plugcatalog::picture(&id, n)?,
        Command::Warehouse => crate::warehouse::browse()?,
        Command::WarehouseGet { model, variant } => crate::warehouse::fetch(&model, &variant)?,
        Command::WarehousePicture { model, variant } => crate::warehouse::picture(&model, &variant)?,
        _ => bail!("not a command that works without the model"),
    })
}

/// The person's `cmd`, run without an engine, when it is one of the detached commands (`is_detached`); None for anything
/// else, and for a plugin or an agent (their calls always go through the engine, which refuses these: core/src/policy.rs).
/// The same checks and the same reply as the engine gives.
pub fn exec_detached(caller: &Caller, cmd: &Value) -> Option<Value> {
    if !matches!(caller, Caller::Ui) {
        return None;
    }
    let mut v = cmd.clone();
    let command = serde_json::from_value::<Command>(v.clone()).ok().filter(is_detached)?;
    if let Err(e) = crate::policy::vet(caller, &mut v) {
        return Some(json!({"ok": false, "error": e}));
    }
    let reply = std::panic::catch_unwind(|| run_detached(command)).unwrap_or_else(|_| Err(anyhow::anyhow!("SketchCraft hit a bug running that.")));
    Some(match reply {
        Ok(mut r) => {
            r["ok"] = json!(true);
            r
        }
        Err(e) => json!({"ok": false, "error": e.to_string()}),
    })
}

impl Engine {
    pub(super) fn run_library(&mut self, cmd: Command) -> Result<Value> {
        if is_detached(&cmd) {
            return run_detached(cmd);
        }
        let frame = crate::editing::PlacingFrame::of(&self.model, &self.open_path);
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::Plugins => crate::plugins::list(),
            Command::PluginEnable { id, on } => crate::plugins::enable(&id, on)?,
            Command::PluginNetwork { id, on } => crate::plugins::set_network(&id, on)?,
            Command::PluginFetch { plugin, url } => crate::plugnet::fetch(&plugin, &url)?,
            Command::InstallPlugin { path, data, name, preview, replace } => {
                let name = name.or_else(|| path.clone());
                let bytes = match (path, data) {
                    (Some(p), _) => crate::safety::read_regular(std::path::Path::new(&p), crate::plugins::MAX_ZIP as u64)?,
                    (None, Some(d)) => {
                        use base64::Engine as _;
                        base64::engine::general_purpose::STANDARD.decode(d.trim().trim_start_matches("data:application/zip;base64,"))?
                    }
                    _ => bail!("install_plugin needs a path or data"),
                };
                crate::plugins::install(&bytes, name.as_deref(), &crate::plugins::InstallOpts { preview, replace })?
            }
            Command::CommunityPreview { ids } => crate::community::preview(m, &ids)?,
            Command::CommunityPack { ids, title, description, by, consent } => crate::community::submission(m, &ids, &title, &description, &by, &consent)?,
            Command::PackPlugin { files, path } => {
                let zip = crate::plugins::pack(&files)?;
                match path {
                    Some(path) => {
                        crate::safety::write_atomic(&path, &zip)?;
                        json!({"path": path, "bytes": zip.len()})
                    }
                    None => {
                        use base64::Engine as _;
                        json!({"data": base64::engine::general_purpose::STANDARD.encode(&zip), "bytes": zip.len()})
                    }
                }
            }
            Command::PluginSample { id, name } => crate::plugins::sample(&id, &name)?,
            Command::RemovePlugin { id } => crate::plugins::remove(&id)?,
            Command::PluginLibraryInstall { id, preview, replace } => crate::plugcatalog::install(&id, preview, replace)?,
            Command::SaveText { path, text } => {
                crate::safety::write_atomic(&path, text.as_bytes())?;
                json!({"path": path})
            }
            Command::Library { dir } => {
                let d = dir.map(std::path::PathBuf::from).unwrap_or_else(crate::library::default_dir);
                std::fs::create_dir_all(&d).ok();
                json!({"dir": d.to_string_lossy(), "entries": crate::library::list(&d)})
            }
            Command::InsertFile { path, at, rotate } => {
                let (def, repair) = crate::library::definition_for_reporting(m, &path)?;
                frame.check(m, def)?;
                let instance = m.place(def, v3(at), rotate, None)?;
                frame.settle(m, instance);
                let mut v = json!({"instance": instance, "component": def});
                repair.add_to(&mut v);
                v
            }
            Command::SaveToLibrary { component, name, collection, dir } => {
                let model = crate::library::standalone(&self.model, component)?;
                let d = dir.map(std::path::PathBuf::from).unwrap_or_else(crate::library::default_dir);
                let folder = match collection.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
                    Some(c) => {
                        let c = crate::library::safe(c);
                        if crate::library::reserved(&c) {
                            bail!("{c:?} is a reserved folder name (Backups and Plugins are not library collections)");
                        }
                        d.join(c)
                    }
                    None => d.clone(),
                };
                std::fs::create_dir_all(&folder)?;
                if crate::library::is_protected(&folder, &d) {
                    bail!("that folder is the model's Backups or Plugins folder; the library never writes there");
                }
                let base = crate::library::safe(&name.unwrap_or_else(|| self.model.definitions[&component].name.clone()));
                let bytes = crate::format::to_string(&model)?;
                // a new file every time: never over an existing one (create_new also settles a race)
                let mut k = 1;
                let path = loop {
                    let path = folder.join(if k == 1 { format!("{base}.sketchcraft") } else { format!("{base} {k}.sketchcraft") });
                    match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                        Ok(mut f) => {
                            use std::io::Write;
                            f.write_all(bytes.as_bytes())?;
                            break path;
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && k < 10_000 => k += 1,
                        Err(e) => return Err(e.into()),
                    }
                };
                json!({"path": path.to_string_lossy()})
            }
            Command::LibraryAdd { paths, collection, dir } => {
                let d = dir.map(std::path::PathBuf::from).unwrap_or_else(crate::library::default_dir);
                json!({"added": crate::library::add_files(&d, &paths, collection.as_deref().unwrap_or(""), true)?})
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}
