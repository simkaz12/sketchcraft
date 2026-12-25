//! The Blueprint trace download (#530): it installs from a zip of its folder in core/plugins (with its sample plan), needs
//! the commands that come with 0.3.17, is not one of the two plugins that come with the app, and runs only commands a plugin
//! may send.
use serde_json::{json, Value};
use sketchcraft::Engine;
use std::io::Write;

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

fn b64(bytes: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/// A zip of core/plugins/<folder>, the way the website makes it: every file at the top.
fn zip_of_folder(folder: &str) -> Vec<u8> {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("plugins").join(folder);
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default();
        for e in std::fs::read_dir(&dir).unwrap().flatten() {
            z.start_file(e.file_name().to_string_lossy(), opts).unwrap();
            z.write_all(&std::fs::read(e.path()).unwrap()).unwrap();
        }
        z.finish().unwrap();
    }
    buf.into_inner()
}

#[test]
fn blueprint_trace_installs_from_its_folder_with_its_sample_and_needs_the_new_commands() {
    let home = std::env::temp_dir().join(format!("sc-plugin-blueprint-{}", std::process::id()));
    std::fs::remove_dir_all(&home).ok();
    std::fs::create_dir_all(&home).unwrap();
    std::env::set_var("SKETCHCRAFT_DOC", home.join("live.sketchcraft"));
    // it uses `trace_plan`, which comes with 0.3.17: an older app refuses it
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.16");
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("blueprint-trace"))}));
    assert_eq!(r["ok"], false);
    assert_eq!(r["error"], "Blueprint trace needs SketchCraft 0.3.17 or later (you have 0.3.16)");
    std::env::set_var("SKETCHCRAFT_APP_VERSION", "0.3.17");
    let r = run(&mut e, json!({"cmd":"install_plugin","data": b64(&zip_of_folder("blueprint-trace"))}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["name"], "Blueprint trace");
    let list = run(&mut e, json!({"cmd":"plugins"}));
    assert_eq!(list["problems"], json!([]), "{list}");
    let p = list["plugins"].as_array().unwrap().iter().find(|p| p["name"] == "Blueprint trace").expect("listed");
    assert_eq!(p["builtin"], false);
    let cmds: Vec<&str> = p["commands"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(cmds, vec!["blueprint-trace"]);
    assert_eq!(p["commands"][0]["tool"], true);
    // it is a download: only Cut list and Map region come with the app
    let built: Vec<&str> = list["plugins"].as_array().unwrap().iter().filter(|p| p["builtin"] == true).map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(built, vec!["cutlist", "mapregion"]);
    // the sample plan came with it, and the engine hands it to the plugin's file form
    let id = p["id"].as_str().unwrap();
    let s = run(&mut e, json!({"cmd":"plugin_sample","id": id, "name": "sample-plan.png"}));
    assert_eq!(s["ok"], true, "{s}");
    // ...and it is the picture the tracer reads: the traced plan is the sample house
    // (the gap below the stairs is a way through, not a fifth window)
    let t = run(&mut e, json!({"cmd":"trace_plan","data": s["data"], "scale": 80}));
    assert_eq!(t["ok"], true, "{t}");
    assert_eq!((t["walls"].as_array().unwrap().len(), t["doors"].as_array().unwrap().len(), t["windows"].as_array().unwrap().len(), t["stairs"].as_array().unwrap().len()), (8, 4, 4, 1));
    let ways: Vec<f64> = t["passages"].as_array().unwrap().iter().map(|o| o["x"].as_f64().unwrap()).collect();
    assert!(ways.len() == 1 && (ways[0] - 200.0).abs() < 5.0, "{t}");
    // a plugin may run the commands it needs
    for c in ["trace_plan", "floorplan_build", "check", "begin_group", "end_group", "polygon", "texture", "paint", "opacity", "tag", "lock", "delete"] {
        assert!(sketchcraft::policy::permits(&sketchcraft::policy::Caller::Plugin, c), "{c}");
    }
    std::fs::remove_dir_all(&home).ok();
}
