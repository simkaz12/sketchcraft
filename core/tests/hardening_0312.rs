// Hardening for 0.3.12: a turned array is one engine step (it was 2 commands a copy, each copying the whole model for
// its undo: 360 copies of 300 loose faces took 30 s), bounded, and one Undo takes it back.
//   cargo test -p sketchcraft-core --test hardening_0312
use serde_json::{json, Value};
use sketchcraft::Engine;

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

#[test]
fn a_turned_array_is_one_quick_step() {
    let mut e = Engine::new();
    // 100 loose squares, away from the centre (360 copies of each stays under what one command may add)
    let mut ids: Vec<u64> = Vec::new();
    for i in 0..100 {
        let x = 5.0 + (i % 30) as f64 * 0.3;
        let y = (i / 30) as f64 * 0.3;
        let r = run(&mut e, json!({"cmd": "rect", "from": [x, y, 0.0], "to": [x + 0.2, y + 0.2, 0.0]}));
        ids.push(r["face"].as_u64().unwrap());
    }
    let faces = e.model.faces.len();
    let started = std::time::Instant::now();
    let r = run(&mut e, json!({"cmd": "rotate", "ids": ids, "center": [0, 0, 0], "angle": 1.0, "copies": 360}));
    assert_eq!(r["ok"], true, "{r}");
    assert!(started.elapsed().as_secs() < 10, "{:?}", started.elapsed());
    assert_eq!(e.model.faces.len(), faces * 361);
    // the originals stay where they were
    assert!(ids.iter().all(|id| e.model.faces.contains_key(&(*id as u32))));
    run(&mut e, json!({"cmd": "undo"}));
    assert_eq!(e.model.faces.len(), faces, "one Undo takes the whole ring back");
}

#[test]
fn a_turned_array_is_bounded() {
    let mut e = Engine::new();
    let r = run(&mut e, json!({"cmd": "rect", "from": [1, 0, 0], "to": [2, 1, 0]}));
    let f = r["face"].clone();
    let r = run(&mut e, json!({"cmd": "rotate", "ids": [f], "center": [0, 0, 0], "angle": 1.0, "copies": 361}));
    assert_eq!(r["ok"], false, "{r}");
    assert_eq!(e.model.faces.len(), 1);
}

/// "Undo, if the model is still at revision N": the app takes back its own last step (to make an array of it) only while
/// nothing else changed the model since: an agent's or another client's work is never undone in its place.
#[test]
fn undo_if_rev_leaves_someone_elses_work_alone() {
    let dir = std::env::temp_dir().join(format!("sc-ifrev-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut l = sketchcraft::live::Live::open(dir.join("m.sketchcraft"));
    let mine = l.exec(&json!({"cmd": "rect", "from": [0, 0, 0], "to": [1, 1, 0]}));
    let rev = mine["rev"].as_u64().expect("replies carry the model's revision");
    // someone else (an agent, a plugin, another program) draws next
    let theirs = l.exec_as(&sketchcraft::policy::Caller::Plugin, &json!({"cmd": "rect", "from": [3, 0, 0], "to": [4, 1, 0]}));
    assert_eq!(theirs["ok"], true, "{theirs}");
    let r = l.exec(&json!({"cmd": "undo", "if_rev": rev}));
    assert_eq!(r["ok"], false, "{r}");
    assert_eq!(l.engine.model.faces.len(), 2, "their rectangle is still there, and so is mine");
    // with the revision as it is now, it undoes
    let now = r["rev"].as_u64().unwrap();
    let r = l.exec(&json!({"cmd": "undo", "if_rev": now}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(l.engine.model.faces.len(), 1);
    std::fs::remove_dir_all(&dir).ok();
}

/// A command that fails changes nothing, so the revision stays: an app that opened an empty model for a file that then
/// can't be read may take the empty model back, and a step that landed meanwhile still stops it.
#[test]
fn a_failed_command_does_not_move_the_revision() {
    let dir = std::env::temp_dir().join(format!("sc-failrev-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let bad = dir.join("bad.skp");
    std::fs::write(&bad, b"not a SketchUp file").unwrap();
    let mut l = sketchcraft::live::Live::open(dir.join("m.sketchcraft"));
    l.exec(&json!({"cmd": "rect", "from": [0, 0, 0], "to": [1, 1, 0]}));
    let empty = l.exec(&json!({"cmd": "new"}))["rev"].clone();
    for cmd in [json!({"cmd": "import_skp", "path": bad}), json!({"cmd": "import_obj", "path": dir.join("none.obj")}), json!({"cmd": "pushpull", "face": 999, "distance": 1})] {
        let r = l.exec(&cmd);
        assert_eq!((&r["ok"], &r["rev"]), (&json!(false), &empty), "{cmd}: {r}");
    }
    let r = l.exec(&json!({"cmd": "undo", "if_rev": empty}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(l.engine.model.faces.len(), 1, "the model that was open is back");
    // a step that lands before the import fails: the old revision no longer undoes anything
    let empty = l.exec(&json!({"cmd": "new"}))["rev"].clone();
    l.exec(&json!({"cmd": "rect", "from": [5, 0, 0], "to": [6, 1, 0]}));
    l.exec(&json!({"cmd": "import_skp", "path": bad}));
    assert_eq!(l.exec(&json!({"cmd": "undo", "if_rev": empty}))["ok"], false);
    assert_eq!(l.engine.model.faces.len(), 1);
    // a change that works still counts
    let before = l.exec(&json!({"cmd": "info"}))["rev"].as_u64().unwrap();
    assert!(l.exec(&json!({"cmd": "rect", "from": [8, 0, 0], "to": [9, 1, 0]}))["rev"].as_u64().unwrap() > before);
    std::fs::remove_dir_all(&dir).ok();
}
