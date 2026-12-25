//! SketchCraft app backend (desktop and Android). Holds the engine and gives the UI three calls:
//!
//!   exec(cmd)  run one engine command (the UI never edits geometry itself)
//!   scene()    triangles, edges and layers for the 3D view
//!   sync()     pick up changes another client (Claude over MCP) saved
//!
//! The model lives in ~/Documents/SketchCraft/live.sketchcraft (or $SKETCHCRAFT_DOC); on a phone, in the
//! app's own data folder.
//! The app saves there after every change and reloads when someone else
//! writes it, so you and an AI agent can work on the same model at once.

#[cfg(desktop)]
use sketchcraft::community_send;
use sketchcraft::live::Live;

mod photocraft;
#[cfg(desktop)]
mod rendercraft;
mod texturecraft;
use serde_json::Value;
use std::sync::Mutex;
use tauri::Manager;

#[cfg(desktop)]
mod agents;
// Android's save-to-a-chosen-document commands; desktop carries none of it (tests still run on what is shared)
#[cfg(any(mobile, test))]
mod export_uri;
#[cfg(desktop)]
mod handoff;
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
mod navlib;
#[cfg(desktop)]
mod recents;
#[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
mod spacemouse;
// Linux without a GPU: WebKit's software paths (#619); its tests run everywhere
#[cfg(any(target_os = "linux", test))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod nogpu;

struct App(Mutex<Live>);

/// Keeps the hand-off listener's endpoint file until the app exits.
#[cfg(desktop)]
struct HandoffGuard(handoff::Listener);

/// The app is about to exit or relaunch (the updater calls this before it spawns the new process): stop handing off, so
/// the new process never hands its file to the instance that is leaving.
#[tauri::command]
fn handoff_close(app: tauri::AppHandle) {
    #[cfg(desktop)]
    if let Some(g) = app.try_state::<HandoffGuard>() {
        g.0.close();
    }
    let _ = app;
}

/// .sketchcraft, .layout and .skp files the system asked this app to open (a double-click in Explorer or Finder, "Open with", a second
/// launch) that the page has not taken yet. The page opens them with File > Open's own path (#377).
#[derive(Default)]
struct OpenQueue(Mutex<Vec<String>>);

/// The first argument that names an existing file SketchCraft can open; the program name (the first argument), flags
/// and anything else are skipped.
fn open_arg<I: IntoIterator<Item = String>>(args: I) -> Option<std::path::PathBuf> {
    args.into_iter().skip(1).filter(|a| !a.starts_with('-')).map(std::path::PathBuf::from).find(|p| is_openable_file(p))
}

fn is_openable_file(p: &std::path::Path) -> bool {
    p.extension().is_some_and(|e| ["sketchcraft", "layout", "skp"].iter().any(|k| e.eq_ignore_ascii_case(k))) && p.is_file()
}

/// Queue a file for the page and tell it to look (it also looks once when it starts, so an early file isn't lost).
fn queue_open(app: &tauri::AppHandle, path: &std::path::Path) {
    use tauri::Emitter;
    // an absolute path: a second launch's working folder is not this process's
    let path = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
    app.state::<OpenQueue>().0.lock().unwrap_or_else(|p| p.into_inner()).push(path.to_string_lossy().into_owned());
    let _ = app.emit("open-file", ());
}

/// The next file waiting to be opened, if any.
#[tauri::command]
fn take_open_file(state: tauri::State<OpenQueue>) -> Option<String> {
    let mut q = state.0.lock().unwrap_or_else(|p| p.into_inner());
    if q.is_empty() { None } else { Some(q.remove(0)) }
}

/// The engine, even if an earlier call panicked while holding it (a bug in one
/// command shouldn't lock you out of the rest of the app).
fn engine<'a>(state: &'a tauri::State<'_, App>) -> std::sync::MutexGuard<'a, Live> {
    state.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Run `f`, turning a panic into an error reply instead of a crash.
/// Set once the quit flush has been tried, so the four events a quit sends do it only once.
static QUIT_FLUSHED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// True for the first caller only.
fn first_quit_event(flag: &std::sync::atomic::AtomicBool) -> bool {
    !flag.swap(true, std::sync::atomic::Ordering::SeqCst)
}

/// Run `f` on what the lock holds, waiting for a command still running at most `total` (never forever, and only once
/// per quit, so the window is never held longer than that). False if it stayed busy.
fn flush_when_free<T>(lock: &Mutex<T>, total: std::time::Duration, f: impl Fn(&mut T)) -> bool {
    let start = std::time::Instant::now();
    loop {
        match lock.try_lock() {
            Ok(mut v) => {
                guarded(|| f(&mut v), |_| ());
                return true;
            }
            Err(std::sync::TryLockError::Poisoned(p)) => {
                guarded(|| f(&mut p.into_inner()), |_| ());
                return true;
            }
            Err(std::sync::TryLockError::WouldBlock) => {
                if start.elapsed() >= total {
                    return false;
                }
                std::thread::sleep(std::time::Duration::from_millis(50));
            }
        }
    }
}

fn guarded<T>(f: impl FnOnce() -> T, fallback: impl FnOnce(String) -> T) -> T {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(v) => v,
        Err(e) => {
            let msg = e.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| e.downcast_ref::<String>().cloned()).unwrap_or_else(|| "unknown".into());
            eprintln!("sketchcraft: a command panicked: {msg}");
            fallback(msg)
        }
    }
}

/// `source` is "plugin" for commands that plugin code asked for (JavaScript or
/// SketchUp Ruby): those run under the plugin allowlist in `sketchcraft::policy`
/// (modeling only: no files, programs, network or plugin management).
#[tauri::command(async)]
fn exec(state: tauri::State<App>, cmd: Value, source: Option<String>, plugin: Option<String>) -> Value {
    let caller = if source.as_deref() == Some("plugin") { sketchcraft::policy::Caller::Plugin } else { sketchcraft::policy::Caller::Ui };
    // the web reads (the warehouse, the plugin library) never touch the model: they run without the engine, so a slow
    // download doesn't hold up an edit, or an Insert waiting for its own file (core: `exec_detached`)
    if let Some(reply) = guarded(|| sketchcraft::exec_detached(&caller, &cmd), |_| None) {
        return reply;
    }
    let mut live = engine(&state);
    guarded(|| live.exec_as_from(&caller, &cmd, plugin.as_deref()), |msg| serde_json::json!({"ok": false, "error": format!("SketchCraft hit a bug running that ({msg}). Undo if anything looks wrong.")}))
}

/// The AI panel: which agents are on this computer (agents.rs).
#[cfg(desktop)]
#[tauri::command(async)]
fn agent_list() -> Value {
    agents::list()
}

/// The AI panel: run the agent on a request, telling the page what happens as it goes. Answers with the turn's number.
#[cfg(desktop)]
#[tauri::command]
async fn agent_ask(app: tauri::AppHandle, ask: agents::Ask, on: tauri::ipc::Channel<Value>) -> Result<u64, String> {
    // it waits for the program (minutes): on a thread meant for that, holding no lock on the engine
    tauri::async_runtime::spawn_blocking(move || {
        let (model, doc) = {
            let state = app.state::<App>();
            let mut live = engine(&state);
            // the agent reads the file: a big model's last change may still be waiting to be written
            live.flush_deferred();
            (live.engine.model.clone(), live.doc.clone())
        };
        let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
        app.state::<agents::Agents>().ask(&ask, &model, &doc, &data, |e| drop(on.send(e)))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(desktop)]
#[tauri::command(async)]
fn agent_stop(agents: tauri::State<agents::Agents>, run: u64) {
    agents.stop(run);
}

/// The AI panel's "Undo this": take one answer's changes back, and leave what the person did since.
#[cfg(desktop)]
#[tauri::command(async)]
fn agent_undo(state: tauri::State<App>, agents: tauri::State<agents::Agents>, turn: u64) -> Value {
    let record = match agents.record(turn) {
        Ok(r) => r,
        Err(e) => return serde_json::json!({"ok": false, "error": e}),
    };
    let mut live = engine(&state);
    let r = guarded(|| live.undo_answer(&record), |msg| serde_json::json!({"ok": false, "error": msg}));
    if r["ok"] == true {
        agents.forget(turn);
    }
    r
}

#[tauri::command(async)]
fn scene(state: tauri::State<App>) -> Value {
    let live = engine(&state);
    guarded(|| live.scene(), |_| serde_json::json!({"ok": false}))
}

/// The scene for the viewport as bytes (arrives in the page as an ArrayBuffer): the big arrays as binary numbers
/// instead of JSON text, which is much faster to build, send and read (#332). `scene` above stays for the JSON.
#[tauri::command(async)]
fn scene_bin(state: tauri::State<App>, since: Option<u64>) -> tauri::ipc::Response {
    let live = engine(&state);
    tauri::ipc::Response::new(guarded(|| live.scene_binary_since(since), |_| sketchcraft::scene::Bulk::default().encode(serde_json::json!({"ok": false}))))
}

#[tauri::command(async)]
fn sync(state: tauri::State<App>) -> bool {
    let mut live = engine(&state);
    guarded(|| live.sync(), |_| false)
}

/// Running from the portable ZIP (a PORTABLE.txt beside the program)? Then
/// updates are a new ZIP to download, not an installer.
#[tauri::command]
fn portable() -> bool {
    std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("PORTABLE.txt").is_file())).unwrap_or(false)
}

/// Open the guide in the browser. The address is fixed, never from the page.
#[tauri::command]
fn open_guide() -> bool {
    open_url("https://github.com/jasonsutter87/sketchcraft/blob/main/docs/guide/README.md")
}

fn open_url(url: &str) -> bool {
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let r = std::process::Command::new("explorer").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(url).spawn();
    r.is_ok()
}

/// The few pages the About and Help menus link to. The address is chosen here by name, never taken from the page.
fn link_url(which: &str) -> Option<&'static str> {
    Some(match which {
        "website" => "https://trysketchcraft.com/",
        "repo" => "https://github.com/jasonsutter87/sketchcraft",
        "license" => "https://github.com/jasonsutter87/sketchcraft/blob/main/LICENSE",
        "changelog" => "https://github.com/jasonsutter87/sketchcraft/blob/main/CHANGELOG.md",
        "issues" => "https://github.com/jasonsutter87/sketchcraft/issues",
        "plugins" => "https://trysketchcraft.com/plugins/",
        "texturecraft" => texturecraft::RELEASES,
        "claude-code" => "https://claude.com/claude-code",
        "agents" => "https://github.com/jasonsutter87/sketchcraft/blob/main/docs/dev/ai-recipes.md",
        _ => return None,
    })
}

/// Open one of those pages in the browser (Help > Report a bug, About's links).
#[tauri::command]
fn open_link(which: &str) -> bool {
    link_url(which).is_some_and(open_url)
}

/// 3D mouse: the page's "use a 3D mouse" setting (starts watching for one, or lets go of it). The device's moves
/// come back as `spacemouse` events and its plugging in or out as `spacemouse-status`.
#[tauri::command]
fn spacemouse_enable(app: tauri::AppHandle, on: bool) {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    spacemouse::enable(&app, on);
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    let _ = (app, on);
}

/// 3D mouse: is one connected now, and through what.
#[tauri::command]
fn spacemouse_status() -> Value {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    return serde_json::to_value(spacemouse::status()).unwrap_or_default();
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    serde_json::json!({"connected": false, "name": "", "via": ""})
}

/// 3D mouse through 3Dconnexion's driver: what the view shows now.
#[tauri::command]
fn navlib_state(snapshot: Value) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    return navlib::set_state(snapshot);
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = snapshot;
        Ok(())
    }
}

/// 3D mouse through 3Dconnexion's driver: the commands its keys can be given.
#[tauri::command]
fn navlib_commands(commands: Value) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    return navlib::set_commands(commands);
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = commands;
        Ok(())
    }
}

/// Open the download page in the browser (for installs the updater can't
/// replace, like a .deb or .rpm). The address is fixed, never from the page.
#[tauri::command]
fn open_releases() -> bool {
    const URL: &str = "https://github.com/jasonsutter87/sketchcraft/releases/latest";
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(URL).spawn();
    #[cfg(target_os = "windows")]
    let r = std::process::Command::new("explorer").arg(URL).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let r = std::process::Command::new("xdg-open").arg(URL).spawn();
    r.is_ok()
}

/// Where this project's releases are downloaded from.
#[cfg(desktop)]
const RELEASE_BASE: &str = "https://github.com/jasonsutter87/sketchcraft/releases/download/";

/// An update's files must come from the release it says it is: its download
/// address sits under that version's own tag. (The signature proves who made
/// a file, not which version it is, so a manifest claiming a new version
/// can't point at an older signed build.)
#[cfg(desktop)]
fn release_url_ok(version: &str, url: &str) -> bool {
    url.starts_with(&format!("{RELEASE_BASE}v{version}/"))
}

/// Every download in the release is from its own release's address.
#[cfg(desktop)]
fn release_files_ok(release: &tauri_plugin_updater::RemoteRelease) -> bool {
    use tauri_plugin_updater::RemoteReleaseInner::{Dynamic, Static};
    let version = release.version.to_string();
    match &release.data {
        Dynamic(p) => release_url_ok(&version, p.url.as_str()),
        Static { platforms } => !platforms.is_empty() && platforms.values().all(|p| release_url_ok(&version, p.url.as_str())),
    }
}


/// Where the PhotoCraft files live: a `Textures` folder beside the model.
fn textures_dir(state: &tauri::State<App>) -> std::path::PathBuf {
    let doc = engine(state).doc.clone();
    doc.parent().map(|d| d.join("Textures")).unwrap_or_else(|| std::path::PathBuf::from("Textures"))
}

/// The picture SketchCraft last wrote to, or read from, a material's `.ora` (to tell whether it still matches).
fn last_hash_path(ora: &std::path::Path) -> std::path::PathBuf {
    ora.with_extension("ora.sketchcraft")
}

/// Open a material's picture in PhotoCraft: `texture` is its data: URL, `guide` the UV layout drawn at the same size.
/// The `.ora` from last time is reopened while the material still has the picture that came back from it (so its
/// PhotoCraft layers are kept); otherwise it's written fresh, the old one kept as `.ora.bak`.
#[tauri::command(async)]
fn photocraft_open(state: tauri::State<App>, material: String, texture: String, guide: Option<String>) -> Result<Value, String> {
    let ora = photocraft::ora_path(&textures_dir(&state), &material);
    let tex = photocraft::decode_data_url(&texture)?;
    let current = photocraft::hash_of(&tex);
    let stored = photocraft::read_hash_file(&last_hash_path(&ora))?;
    let reuse = ora.is_file() && photocraft::stored_hash_matches(stored.as_deref(), &tex);
    if reuse && stored.as_deref().is_some_and(|h| !photocraft::is_tagged(h)) {
        // a hash file from before the tagged format: keep the layers and upgrade the file (once)
        photocraft::write_file_safely(&last_hash_path(&ora), current.as_bytes())?;
    }
    if !reuse {
        photocraft::ensure_dir(&textures_dir(&state))?;
        if ora.is_file() {
            photocraft::keep_backup(&ora)?;
        }
        let guide = guide.map(|g| photocraft::decode_data_url(&g)).transpose()?;
        photocraft::write_ora(&ora, &tex, guide.as_deref())?;
        photocraft::write_file_safely(&last_hash_path(&ora), current.as_bytes())?;
    }
    #[cfg(desktop)]
    photocraft::launch(&ora)?;
    #[cfg(mobile)]
    return Err("PhotoCraft runs on computers".into());
    #[allow(unreachable_code)]
    Ok(serde_json::json!({"path": ora.display().to_string(), "modified": photocraft::modified(&ora), "reused": reuse}))
}

/// Has the material's `.ora` been saved since `since` (ms)? Then its picture, flattened without the UV guide, as a
/// PNG data: URL. `psd`: PhotoCraft saved a PSD beside it instead (the document holds something OpenRaster can't).
#[tauri::command(async)]
fn photocraft_poll(state: tauri::State<App>, material: String, since: u64) -> Result<Value, String> {
    use base64::Engine as _;
    let ora = photocraft::ora_path(&textures_dir(&state), &material);
    let m = photocraft::modified(&ora);
    let psd = photocraft::modified(&ora.with_extension("psd"));
    if m <= since {
        return Ok(serde_json::json!({"modified": m, "psd": psd > since && psd > m}));
    }
    let png = photocraft::read_ora(&ora)?;
    photocraft::write_file_safely(&last_hash_path(&ora), photocraft::hash_of(&png).as_bytes())?;
    let data = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(&png));
    Ok(serde_json::json!({"modified": m, "data": data}))
}

/// Show the model in RenderCraft (src/rendercraft.rs): a copy of it as it is now, seen from `view` ({name, eye, target,
/// fov}) first. "opened", or "updated" when its window was open already. Errors with `rendercraft-missing` when it isn't
/// here and `rendercraft-old` when it can't follow a model.
#[cfg(desktop)]
#[tauri::command(async)]
fn rendercraft_open(app: tauri::AppHandle, state: tauri::State<App>, open: tauri::State<rendercraft::Open>, view: Option<sketchcraft::model::View>) -> Result<&'static str, String> {
    let found = rendercraft::find().ok_or(rendercraft::MISSING)?;
    let data = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    let (bytes, copy) = {
        let mut live = engine(&state);
        let copy = rendercraft::copy_path(&data, &live.doc);
        // (put back before anything can go wrong: the view is for the copy only)
        let views = live.engine.model.views.clone();
        live.engine.model.views.splice(0..0, view);
        let bytes = sketchcraft::format::to_vec(&live.engine.model);
        live.engine.model.views = views;
        (bytes.map_err(|e| e.to_string())?, copy)
    };
    rendercraft::write_copy(&copy, &bytes)?;
    Ok(match open.show(&found, &copy)? {
        rendercraft::Did::Opened => "opened",
        rendercraft::Did::Updated => "updated",
    })
}

/// Download RenderCraft's latest release, check it and put it in place. The page asks the person first.
#[cfg(desktop)]
#[tauri::command(async)]
fn rendercraft_install() -> Result<(), String> {
    rendercraft::install().map(|_| ())
}

/// Sharing a model (#298, core `community_send`): may this version do it, and who is signed in to GitHub.
#[cfg(desktop)]
#[tauri::command]
fn community_status(hub: tauri::State<community_send::Hub>) -> Value {
    serde_json::json!({"ready": hub.ready(), "login": hub.login()})
}

/// Start signing in: the code to type on GitHub.
#[cfg(desktop)]
#[tauri::command(async)]
fn community_signin(hub: tauri::State<community_send::Hub>) -> Result<Value, String> {
    hub.begin().map(|c| serde_json::json!({"code": c.code, "every": c.every, "lasts": c.lasts}))
}

/// Has the code been typed? `{login}`, or `{slower}` (seconds more between looks).
#[cfg(desktop)]
#[tauri::command(async)]
fn community_signin_check(hub: tauri::State<community_send::Hub>) -> Result<Value, String> {
    hub.check().map(|c| match c {
        community_send::SignIn::In(login) => serde_json::json!({"login": login}),
        community_send::SignIn::Waiting(slower) => serde_json::json!({"slower": slower}),
    })
}

#[cfg(desktop)]
#[tauri::command]
fn community_signout(hub: tauri::State<community_send::Hub>) {
    hub.sign_out();
}

/// GitHub's page for the code, or the pull request that was just opened. Neither address comes from the page.
#[cfg(desktop)]
#[tauri::command]
fn community_open(hub: tauri::State<community_send::Hub>, sent: bool) -> bool {
    if sent { hub.sent().is_some_and(|u| open_url(&u)) } else { open_url(community_send::DEVICE_PAGE) }
}

/// Pack the model here and open the pull request. `seen`: the fingerprint of what the person looked at; when the model
/// has changed since, nothing is sent (`changed`).
#[cfg(desktop)]
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
fn community_submit(state: tauri::State<App>, hub: tauri::State<community_send::Hub>, ids: Vec<u32>, title: String, description: String, by: String, consent: String, seen: String) -> Result<(), String> {
    // (the engine is let go before the sending, which takes a while)
    let packed = guarded(|| sketchcraft::community::submission(&engine(&state).engine.model, &ids, &title, &description, &by, &consent).map_err(|e| e.to_string()), |_| Err("it couldn't be packed".into()))?;
    if packed["sha256"] != seen {
        return Err("changed".into());
    }
    hub.send(&packed).map(|_| ())
}

/// Is TextureCraft installed (or named by `SKETCHCRAFT_TEXTURECRAFT`)? The menu item is enabled only when it is.
#[tauri::command]
fn texturecraft_status() -> bool {
    cfg!(desktop) && texturecraft::find().is_some()
}

/// The folder `Textures/<name>` beside the model, made if needed, and the GLB path to write the selection to. The page
/// then runs `export_glb` to that path and calls `texturecraft_open`. `name` is cleaned to letters, digits, `-` and `_`.
#[tauri::command(async)]
fn texturecraft_prepare(state: tauri::State<App>, name: String) -> Result<Value, String> {
    if !cfg!(desktop) {
        return Err("Painting in TextureCraft works on a computer".into());
    }
    let dir = texturecraft::prepare(&textures_dir(&state), &name)?;
    let glb = texturecraft::fresh_glb(&dir, &name)?;
    Ok(serde_json::json!({"dir": dir.display().to_string(), "glb": glb.display().to_string()}))
}

/// Start TextureCraft on the object's folder: its saved `.tcraft` project when there is one (layers kept), else the GLB
/// just written. Returns `since`, the time (ms) after which an export counts as new. Errors with `texturecraft-missing`
/// when TextureCraft isn't installed.
#[tauri::command(async)]
fn texturecraft_open(state: tauri::State<App>, name: String) -> Result<Value, String> {
    #[cfg(mobile)]
    {
        let _ = (&state, &name);
        return Err("Painting in TextureCraft works on a computer".into());
    }
    #[cfg(desktop)]
    {
        let found = texturecraft::find().ok_or("texturecraft-missing")?;
        let dir = texturecraft::object_dir(&textures_dir(&state), &name);
        photocraft::refuse_link(&dir)?;
        let glb = texturecraft::glb_path(&dir, &name);
        let glb_ok = std::fs::symlink_metadata(&glb).is_ok_and(|m| m.file_type().is_file());
        let project = texturecraft::project_in(&dir);
        let file = match (&project, glb_ok) {
            (Some(p), _) => p.clone(),
            (None, true) => glb,
            (None, false) => return Err("the model wasn't written; try again".into()),
        };
        let since = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
        texturecraft::launch(&found, &file)?;
        Ok(serde_json::json!({"since": since, "project": project.is_some(), "dir": dir.display().to_string()}))
    }
}

/// Has TextureCraft exported textures for `material` into the object's folder since `since` (ms)? Then the base
/// colour as a `data:` URL, the mean roughness and metallic, and the normal map's file name (kept in the folder).
#[tauri::command(async)]
fn texturecraft_poll(state: tauri::State<App>, name: String, material: String, since: u64) -> Result<Value, String> {
    let dir = texturecraft::object_dir(&textures_dir(&state), &name);
    match texturecraft::read_export(&dir, &material, since)? {
        None => Ok(serde_json::json!({"modified": since})),
        Some(e) => Ok(serde_json::json!({"modified": e.modified, "base": e.base, "roughness": e.roughness, "metalness": e.metalness, "normal": e.normal})),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_quit_flush_runs_once_and_never_waits_long() {
        let flag = std::sync::atomic::AtomicBool::new(false);
        assert!(first_quit_event(&flag));
        assert!(!first_quit_event(&flag));
        assert!(!first_quit_event(&flag));
        // a free lock is flushed at once; a busy one is given up on after the wait, not held for it
        let m = Mutex::new(0);
        assert!(flush_when_free(&m, std::time::Duration::from_millis(200), |v| *v += 1));
        assert_eq!(*m.lock().unwrap(), 1);
        let held = m.lock().unwrap();
        let t = std::time::Instant::now();
        assert!(!flush_when_free(&m, std::time::Duration::from_millis(200), |v| *v += 1));
        assert!(t.elapsed() < std::time::Duration::from_secs(2));
        drop(held);
    }

    #[test]
    fn links_open_only_the_named_pages() {
        for k in ["repo", "license", "changelog", "issues"] {
            assert!(link_url(k).is_some_and(|u| u.starts_with("https://github.com/jasonsutter87/sketchcraft")), "{k}");
        }
        assert_eq!(link_url("website"), Some("https://trysketchcraft.com/"));
        assert_eq!(link_url("texturecraft"), Some("https://github.com/storytold/texturecraft/releases/latest"));
        assert_eq!(link_url("https://example.com"), None);
        assert_eq!(link_url(""), None);
    }

    #[test]
    fn the_first_existing_open_argument_is_the_one_to_open() {
        let dir = std::env::temp_dir().join(format!("sc377-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (a, b, layout, skp, other) = (dir.join("a.sketchcraft"), dir.join("B.SKETCHCRAFT"), dir.join("drawing.layout"), dir.join("House.SKP"), dir.join("c.txt"));
        for f in [&a, &b, &layout, &skp, &other] {
            std::fs::write(f, "x").unwrap();
        }
        let s = |p: &std::path::Path| p.to_string_lossy().into_owned();
        let argv = |rest: Vec<String>| std::iter::once("sketchcraft.exe".to_string()).chain(rest);
        assert_eq!(open_arg(argv(vec![])), None);
        assert_eq!(open_arg(argv(vec!["--flag".into(), s(&other), s(&dir.join("missing.sketchcraft"))])), None);
        assert_eq!(open_arg(argv(vec!["--x".into(), s(&other), s(&b), s(&a)])), Some(b.clone()));
        assert_eq!(open_arg(argv(vec![s(&a), s(&b)])), Some(a.clone()));
        assert_eq!(open_arg(argv(vec![s(&layout)])), Some(layout.clone()));
        assert_eq!(open_arg(argv(vec![s(&skp)])), Some(skp.clone()));
        // the program's own name is never taken, even if it looks like a model
        assert_eq!(open_arg(vec![s(&a)]), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    #[cfg(desktop)]
    fn downloads_come_from_their_own_release() {
        assert!(release_url_ok("0.3.6", "https://github.com/jasonsutter87/sketchcraft/releases/download/v0.3.6/SketchCraft.app.tar.gz"));
        assert!(!release_url_ok("0.3.6", "https://github.com/jasonsutter87/sketchcraft/releases/download/v0.2.0/SketchCraft.app.tar.gz"));
        assert!(!release_url_ok("0.3.6", "https://evil.example/jasonsutter87/sketchcraft/releases/download/v0.3.6/x"));
        assert!(!release_url_ok("0.3.6", "https://github.com/jasonsutter87/sketchcraft/releases/download/v0.3.60/x"));
    }
}

/// Where the model lives: ~/Documents/SketchCraft/live.sketchcraft (or $SKETCHCRAFT_DOC) on a computer,
/// the app's private data folder on a phone (there is no shared Documents folder to write to).
fn doc_for(app: &tauri::App) -> std::path::PathBuf {
    #[cfg(mobile)]
    if std::env::var_os("SKETCHCRAFT_DOC").is_none() {
        if let Ok(dir) = app.path().app_data_dir() {
            let _ = std::fs::create_dir_all(&dir);
            let doc = dir.join("live.sketchcraft");
            // the Plugins, Library and Backups folders go beside it (they had been looked for in a Documents folder a phone
            // can't write to, so a plugin could not be installed)
            sketchcraft::live::set_phone_doc(doc.clone());
            return doc;
        }
    }
    let _ = app;
    sketchcraft::live::default_doc()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // `SketchCraft mcp --doc ...`: this same program as the AI panel's tools (agents.rs), on standard input and output. No
    // window, and it never hands anything to the app that is open.
    #[cfg(desktop)]
    {
        let args: Vec<String> = std::env::args().skip(1).collect();
        if args.first().is_some_and(|a| a == "mcp") {
            if let Err(why) = sketchcraft::mcp::run_args(&args[1..]) {
                eprintln!("sketchcraft mcp: {why}");
                std::process::exit(2);
            }
            return;
        }
    }
    // before any thread or the webview: no GPU, no DMA-BUF renderer (nogpu.rs)
    #[cfg(target_os = "linux")]
    nogpu::apply();
    // a second launch (double-clicking another file while SketchCraft is open) hands its file to the running one and
    // exits, instead of starting a second engine on the same live file; if that fails it starts normally (handoff.rs)
    #[cfg(desktop)]
    let endpoint = handoff::endpoint_for(handoff::endpoint_dir(), &sketchcraft::live::default_doc());
    #[cfg(desktop)]
    if let Some(dir) = &endpoint {
        let cwd = std::env::current_dir().unwrap_or_default();
        let file = open_arg(std::env::args().enumerate().map(|(i, a)| if i == 0 { a } else { handoff::resolve(&a, &cwd).to_string_lossy().into_owned() }));
        if handoff::forward(dir, file.as_deref()) {
            return;
        }
    }
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());
    // Android: writing into a document the system file picker chose goes through the fs plugin's content resolver, driven
    // from export_uri.rs only; no capability gives the page any fs permission (#418)
    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_fs::init());
    // signed self-updates from GitHub Releases (see app/src/updater.tsx), computers only: phones update
    // through their store or a new APK
    // (and only newer than this copy, from the matching release: see release_files_ok)
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().default_version_comparator(|current, release| release.version > current && release_files_ok(&release)).build());
    #[cfg(desktop)]
    let builder = builder.manage(agents::Agents::default()).manage(rendercraft::Open::default()).manage(community_send::Hub::default());
    builder
        .manage(OpenQueue::default())
        .setup(move |app| {
            // Android saves into a document the system picker chose through files staged here
            #[cfg(mobile)]
            app.manage(export_uri::Staged::default());
            // exports an earlier run staged and never delivered
            #[cfg(mobile)]
            if let Ok(cache) = app.path().app_cache_dir() {
                export_uri::sweep(&cache);
            }
            // Windows and Linux hand the double-clicked file over as an argument (macOS sends an Opened event, below)
            #[cfg(desktop)]
            if let Some(p) = open_arg(std::env::args()) {
                queue_open(app.handle(), &p);
            }
            // later launches hand their file to this one (the Drop removes the endpoint file on a normal exit)
            #[cfg(desktop)]
            if let Some(dir) = &endpoint {
                let handle = app.handle().clone();
                if let Some(l) = handoff::listen(dir, move |req| {
                    if let handoff::Request::Open(p) = req {
                        queue_open(&handle, &p);
                    }
                    if let Some(w) = handle.get_webview_window("main") {
                        let _ = w.unminimize();
                        let _ = w.set_focus();
                    }
                }) {
                    app.manage(HandoffGuard(l));
                }
            }
            // video and Blender folders an earlier run left in the temp folder (a day old or more)
            #[cfg(desktop)]
            std::thread::spawn(|| {
                sketchcraft::safety::sweep_render_leftovers();
            });
            #[cfg(desktop)]
            if let Ok(data) = app.path().app_data_dir() {
                agents::sweep(&data);
            }
            let mut live = Live::open(doc_for(app));
            // this is the person's window: it says what an agent changed while it was closed
            live.as_person_view();
            app.manage(App(Mutex::new(live)));
            // closes a plugin run nobody ended (the 150 s limit) and saves it, even when the page is silent
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(5));
                let state = handle.state::<App>();
                let mut live = engine(&state);
                guarded(|| live.housekeeping(), |_| ());
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![exec, take_open_file, handoff_close, scene, scene_bin, sync, open_releases, portable, open_guide, open_link, photocraft_open, photocraft_poll, #[cfg(desktop)] recents::recent_files, #[cfg(desktop)] rendercraft_open, #[cfg(desktop)] rendercraft_install, #[cfg(desktop)] community_status, #[cfg(desktop)] community_signin, #[cfg(desktop)] community_signin_check, #[cfg(desktop)] community_signout, #[cfg(desktop)] community_open, #[cfg(desktop)] community_submit, texturecraft_status, texturecraft_prepare, texturecraft_open, texturecraft_poll, spacemouse_enable, spacemouse_status, navlib_state, navlib_commands, #[cfg(desktop)] agent_list, #[cfg(desktop)] agent_ask, #[cfg(desktop)] agent_stop, #[cfg(desktop)] agent_undo, #[cfg(mobile)] export_uri::export_stage, #[cfg(mobile)] export_uri::export_discard, #[cfg(mobile)] export_uri::export_deliver])
        .build(tauri::generate_context!())
        .expect("error while building SketchCraft")
        .run(|app, event| {
            // macOS: Finder sends the file as an event, at launch and while running
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                for p in urls.iter().filter_map(|u| u.to_file_path().ok()).filter(|p| is_openable_file(p)) {
                    queue_open(app, &p);
                }
            }
            let _ = app;
            #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
            if let tauri::RunEvent::WindowEvent { event: tauri::WindowEvent::Focused(focused), .. } = &event {
                navlib::set_focus(*focused);
            }
            // a change of a big model still waiting for its write is written before the app goes: once per quit, on
            // the first of the events a quit sends
            if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit | tauri::RunEvent::WindowEvent { event: tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Destroyed, .. })
                && first_quit_event(&QUIT_FLUSHED)
            {
                if let Some(state) = app.try_state::<App>() {
                    flush_when_free(&state.0, std::time::Duration::from_secs(3), |live| live.flush_on_exit());
                }
            }
            // a helper program (ffmpeg, Python, a DWG converter) still running goes with the app
            if let tauri::RunEvent::Exit = event {
                #[cfg(desktop)]
                if let Some(g) = app.try_state::<HandoffGuard>() {
                    g.0.close();
                }
                // the last event: write anything changed since the first quit event's flush (#580)
                if let Some(state) = app.try_state::<App>() {
                    flush_when_free(&state.0, std::time::Duration::from_secs(1), |live| live.flush_on_exit());
                }
                #[cfg(desktop)]
                if let Some(a) = app.try_state::<agents::Agents>() {
                    a.stop(u64::MAX);
                }
                sketchcraft::helper::kill_all();
            }
        });
}
