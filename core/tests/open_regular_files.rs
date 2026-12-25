//! Opening or importing a path that is not an ordinary file (a device, a pipe, a folder) is refused with a plain message
//! at once, never read without end or waited on; a link to an ordinary file still works.
#![cfg(unix)]
use std::ffi::CString;
use std::path::{Path, PathBuf};

fn scratch(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("sc-regular-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn fifo(p: &Path) {
    let c = CString::new(p.to_str().unwrap()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
}

/// Every command that takes a path, with a file name each can accept.
fn commands(p: &str) -> Vec<(&'static str, serde_json::Value)> {
    vec![
        ("open", serde_json::json!({"cmd": "open", "path": p})),
        ("import_skp", serde_json::json!({"cmd": "import_skp", "path": p})),
        ("import_sketchcraft", serde_json::json!({"cmd": "import_sketchcraft", "path": p})),
        ("import_obj", serde_json::json!({"cmd": "import_obj", "path": p})),
        ("import_gltf", serde_json::json!({"cmd": "import_gltf", "path": p})),
        ("import_fbx", serde_json::json!({"cmd": "import_fbx", "path": p})),
        ("import_dxf", serde_json::json!({"cmd": "import_dxf", "path": p})),
        ("import_cloud", serde_json::json!({"cmd": "import_cloud", "path": p})),
        ("import_layout", serde_json::json!({"cmd": "import_layout", "path": p})),
    ]
}

#[test]
fn a_device_or_a_pipe_or_a_folder_is_refused_not_read() {
    let d = scratch("refuse");
    let zero = d.join("zero.skp");
    std::os::unix::fs::symlink("/dev/zero", &zero).unwrap();
    let pipe = d.join("pipe.skp");
    fifo(&pipe);
    let folder = d.join("folder.skp");
    std::fs::create_dir(&folder).unwrap();
    // a watchdog: a read that never ends or a wait on a pipe would hang the test
    let (tx, rx) = std::sync::mpsc::channel();
    let paths: Vec<String> = [&zero, &pipe, &folder].iter().map(|p| p.to_str().unwrap().to_string()).collect();
    std::thread::spawn(move || {
        let mut out = Vec::new();
        for p in paths {
            for (name, cmd) in commands(&p) {
                let mut e = sketchcraft::Engine::new();
                let r = e.exec_json(&cmd.to_string());
                out.push((name, p.clone(), r));
            }
        }
        tx.send(out).ok();
    });
    let out = rx.recv_timeout(std::time::Duration::from_secs(30)).expect("a command read or waited on something that isn't a file");
    for (name, p, r) in out {
        assert_eq!(r["ok"], false, "{name} {p}: {r}");
        let msg = r["error"].to_string();
        assert!(msg.contains("a folder, not a file") || msg.contains("not an ordinary file"), "{name} {p}: {msg}");
    }
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_link_to_an_ordinary_file_still_opens_and_a_file_past_the_limit_is_refused() {
    let d = scratch("link");
    let real = d.join("real.sketchcraft");
    let mut e = sketchcraft::Engine::new();
    assert_eq!(e.exec_json(&serde_json::json!({"cmd": "save", "path": real.to_str().unwrap()}).to_string())["ok"], true);
    let link = d.join("link.sketchcraft");
    std::os::unix::fs::symlink(&real, &link).unwrap();
    let mut e2 = sketchcraft::Engine::new();
    let r = e2.exec_json(&serde_json::json!({"cmd": "open", "path": link.to_str().unwrap()}).to_string());
    assert_eq!(r["ok"], true, "{r}");
    // the helper reads at most the limit however big the file is
    let big = d.join("big.bin");
    std::fs::write(&big, vec![0u8; 5 << 20]).unwrap();
    assert!(sketchcraft::safety::read_regular(&big, 1 << 20).is_err());
    assert_eq!(sketchcraft::safety::read_regular(&big, 5 << 20).unwrap().len(), 5 << 20);
    // drawings, scans and FBX files have no limit of ours: they are read whole
    assert_eq!(sketchcraft::safety::read_regular_whole(&big).unwrap().len(), 5 << 20);
    let _ = std::fs::remove_dir_all(&d);
}

/// An OBJ's material file bigger than usual keeps its colours, and one named a million times is read once.
#[test]
fn a_big_material_file_keeps_its_colours_and_is_read_once() {
    let d = scratch("mtl");
    let mut mtl = "# a long list of other materials\n".repeat(200_000);
    assert!(mtl.len() > 5 << 20);
    mtl.push_str("newmtl red\nKd 1 0 0\n");
    std::fs::write(d.join("m.mtl"), mtl).unwrap();
    let mut obj = "mtllib m.mtl\n".repeat(20_000);
    obj.push_str("v 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl red\nf 1 2 3\n");
    std::fs::write(d.join("m.obj"), obj).unwrap();
    let started = std::time::Instant::now();
    let mut e = sketchcraft::Engine::new();
    let r = e.exec_json(&serde_json::json!({"cmd": "import_obj", "path": d.join("m.obj").to_str().unwrap()}).to_string());
    assert_eq!(r["ok"], true, "{r}");
    let saved = serde_json::to_string(&e.model).unwrap();
    assert!(saved.contains("red"), "the material came with it");
    assert!(started.elapsed().as_secs() < 30, "read again for every line that names it");
    let _ = std::fs::remove_dir_all(&d);
}

/// ... but not without end: the files an OBJ names share one limit, so many big ones can't fill the memory.
#[test]
fn many_big_material_files_share_one_limit() {
    let d = scratch("mtls");
    let filler = "# a long list of other materials\n".repeat(220_000); // about 7 MB
    let mut obj = String::new();
    for i in 0..5 {
        std::fs::write(d.join(format!("m{i}.mtl")), format!("{filler}newmtl colour{i}\nKd 1 0 0\n")).unwrap();
        obj.push_str(&format!("mtllib m{i}.mtl\n"));
    }
    obj.push_str("v 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl colour0\nf 1 2 3\nusemtl colour4\nf 1 3 2\n");
    std::fs::write(d.join("m.obj"), obj).unwrap();
    let mut e = sketchcraft::Engine::new();
    let r = e.exec_json(&serde_json::json!({"cmd": "import_obj", "path": d.join("m.obj").to_str().unwrap()}).to_string());
    assert_eq!(r["ok"], true, "{r}");
    let saved = serde_json::to_string(&e.model).unwrap();
    assert!(saved.contains("colour1") && !saved.contains("colour4"), "the first two are read, the last is past the limit");
    let _ = std::fs::remove_dir_all(&d);
}

/// A drawing, a scan or an FBX file over the limits other formats have is read, not refused for its size.
#[test]
fn a_big_drawing_scan_or_fbx_is_not_refused_for_its_size() {
    let d = scratch("big");
    for (cmd, file) in [("import_dxf", "big.dxf"), ("import_cloud", "big.xyz"), ("import_fbx", "big.fbx")] {
        let p = d.join(file);
        // a sparse file just over 256 MB (and no real content)
        std::fs::File::create(&p).unwrap().set_len((256 << 20) + 1).unwrap();
        let r = sketchcraft::Engine::new().exec_json(&serde_json::json!({"cmd": cmd, "path": p.to_str().unwrap()}).to_string());
        assert!(!r["error"].to_string().contains("MB"), "{cmd}: {r}");
        std::fs::remove_file(&p).unwrap();
    }
    let _ = std::fs::remove_dir_all(&d);
}
