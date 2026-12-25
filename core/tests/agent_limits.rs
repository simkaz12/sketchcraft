//! What an agent asked from the AI panel may change: only what is pinned, no deleting without a yes, and every answer can
//! be taken back on its own.

use serde_json::{json, Value};
use sketchcraft::agentscope::{ids, undo_recorded, Limits};
use sketchcraft::live::Live;
use sketchcraft::mcp::{handle_limited_call, Limited};
use sketchcraft::policy::{Caller, Workspace};
use std::path::PathBuf;

struct Room {
    live: Live,
    dir: PathBuf,
}

impl Drop for Room {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.dir).ok();
    }
}

fn ok(live: &mut Live, v: Value) -> Value {
    let r = live.exec(&v);
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

/// A box in a group of its own.
fn block(live: &mut Live, name: &str, x: f64) -> u64 {
    let g = ok(live, json!({"cmd": "begin_group", "name": name}))["group"].as_u64().unwrap();
    let f = ok(live, json!({"cmd": "rect", "from": [x, 0, 0], "to": [x + 1.0, 1, 0]}))["face"].clone();
    ok(live, json!({"cmd": "pushpull", "face": f, "distance": 1}));
    ok(live, json!({"cmd": "end_group"}));
    g
}

fn room(name: &str) -> (Room, u64, u64) {
    let dir = std::env::temp_dir().join(format!("sc-limits-{name}-{}", std::process::id()));
    std::fs::remove_dir_all(&dir).ok();
    std::fs::create_dir_all(&dir).unwrap();
    let mut live = Live::open(dir.join("live.sketchcraft"));
    let car = block(&mut live, "Car", 0.0);
    let drive = block(&mut live, "Drive", 5.0);
    live.hold_calls();
    (Room { live, dir }, car, drive)
}

fn limits(live: &Live, only: &[u64], ask: bool, record: Option<PathBuf>) -> Limited {
    Limited::new(Limits { only: only.iter().map(|i| *i as _).collect(), ask_deletes: ask, record, ..Default::default() }, &live.engine.model)
}

/// (refused, the reply's text)
fn run(r: &mut Room, l: &Limited, cmds: Value) -> (bool, String) {
    let who = Caller::Mcp(Workspace::at(&r.dir));
    let v = handle_limited_call(&mut r.live, &who, &json!({"name": "sketchcraft_run", "arguments": {"commands": cmds}}), l);
    (v["isError"] == true, v["content"][0]["text"].as_str().unwrap().to_string())
}

fn things(text: &str) -> Vec<(String, String)> {
    let v: Value = serde_json::from_str(text.lines().next().unwrap()).unwrap_or_else(|_| panic!("no refusal line in {text}"));
    v["things"].as_array().unwrap().iter().map(|t| (t["kind"].as_str().unwrap().into(), t["name"].as_str().unwrap().into())).collect()
}

fn same(a: &str, b: &str) -> (String, String) {
    (a.into(), b.into())
}

fn model(r: &Room) -> Value {
    let mut v = serde_json::to_value(&r.live.engine.model).unwrap();
    v.as_object_mut().unwrap().remove("next_id");
    v
}

#[test]
fn a_pinned_object_can_be_changed_and_added_to() {
    let (mut r, car, _) = room("inside");
    let l = limits(&r.live, &[car], true, None);
    let (bad, text) = run(&mut r, &l, json!([
        {"cmd": "scale", "ids": [car], "center": [0, 0, 0], "factor": [2, 1, 1]},
        {"cmd": "material", "name": "Dark green", "color": [0.1, 0.3, 0.2]},
        {"cmd": "paint", "ids": [car], "material": "Dark green"},
        {"cmd": "edit", "id": car},
        {"cmd": "begin_group", "name": "Crate"},
        {"cmd": "rect", "from": [0.2, 0.2, 1], "to": [0.6, 0.6, 1], "as": "c"},
        {"cmd": "end_group"},
        {"cmd": "close"}
    ]));
    assert!(!bad, "{text}");
    assert!(r.live.engine.model.groups.values().any(|g| g.name == "Crate" && g.parent == Some(car as _)));
}

#[test]
fn anything_else_is_put_back_and_named() {
    let (mut r, car, drive) = room("outside");
    ok(&mut r.live, json!({"cmd": "material", "name": "Brick", "color": [0.6, 0.2, 0.2]}));
    let l = limits(&r.live, &[car], true, None);
    let was = model(&r);
    let tries: [(Value, Vec<(String, String)>); 6] = [
        (json!([{"cmd": "scale", "ids": [car], "center": [0, 0, 0], "factor": 2}, {"cmd": "move", "ids": [drive], "by": [1, 0, 0]}]), vec![same("object", "Drive")]),
        (json!([{"cmd": "delete", "ids": [drive]}]), vec![same("object", "Drive")]),
        (json!([{"cmd": "rect", "from": [9, 9, 0], "to": [10, 10, 0]}]), vec![same("loose", "")]),
        (json!([{"cmd": "begin_group", "name": "Shed"}, {"cmd": "rect", "from": [9, 9, 0], "to": [10, 10, 0]}, {"cmd": "end_group"}]), vec![same("object", "Shed")]),
        (json!([{"cmd": "material", "name": "Brick", "color": [0, 0, 1]}]), vec![same("material", "Brick")]),
        (json!([{"cmd": "units", "units": "ft"}]), vec![same("setting", "units")]),
    ];
    for (cmds, want) in tries {
        let (bad, text) = run(&mut r, &l, cmds.clone());
        assert!(bad, "{cmds} was let through: {text}");
        assert_eq!(things(&text), want, "{cmds}");
        assert_eq!(model(&r), was, "{cmds} left something behind");
    }
    // the file never held any of it
    let file = Live::open(r.dir.join("live.sketchcraft"));
    assert_eq!(file.engine.model.groups.len(), 2);
}

#[test]
fn copies_of_a_component_do_not_change_with_the_pinned_one() {
    let (mut r, car, _) = room("copies");
    let first = ok(&mut r.live, json!({"cmd": "make_component", "ids": [car], "name": "Chair"}));
    let inst = first["instance"].as_u64().unwrap();
    ok(&mut r.live, json!({"cmd": "place", "component": first["component"], "at": [0, 5, 0]}));
    let l = limits(&r.live, &[inst], true, None);
    let grow = json!([{"cmd": "edit", "id": inst}, {"cmd": "rect", "from": [0.1, 0.1, 2], "to": [0.5, 0.5, 2]}, {"cmd": "close"}]);
    let (bad, text) = run(&mut r, &l, grow.clone());
    assert!(bad && things(&text) == vec![same("copies", "Chair")], "{text}");
    let (bad, text) = run(&mut r, &l, json!([{"cmd": "make_unique", "id": inst}]));
    assert!(!bad, "{text}");
    let (bad, text) = run(&mut r, &l, grow);
    assert!(!bad, "{text}");
}

#[test]
fn deleting_what_was_there_needs_a_yes_and_its_own_work_does_not() {
    let (mut r, _, drive) = room("deletes");
    let l = limits(&r.live, &[], true, None);
    let (bad, text) = run(&mut r, &l, json!([{"cmd": "delete", "ids": [drive]}]));
    assert!(bad && things(&text) == vec![same("object", "Drive")], "{text}");
    assert!(text.lines().next().unwrap().contains("\"delete\""));
    let (bad, text) = run(&mut r, &l, json!([{"cmd": "new"}]));
    assert!(bad && things(&text).len() >= 2, "{text}");
    // moving, grouping and what it made itself are its own business
    let (bad, text) = run(&mut r, &l, json!([{"cmd": "begin_group", "name": "Birch"}, {"cmd": "rect", "from": [9, 9, 0], "to": [10, 10, 0]}, {"cmd": "end_group"}, {"cmd": "group", "ids": [drive], "name": "Yard"}]));
    assert!(!bad, "{text}");
    let birch = *r.live.engine.model.groups.iter().find(|(_, g)| g.name == "Birch").unwrap().0;
    let (bad, text) = run(&mut r, &l, json!([{"cmd": "delete", "ids": [birch]}]));
    assert!(!bad, "{text}");
    // pinned is not a yes to deleting it, inside another group too (it has to be opened first there)
    let l = limits(&r.live, &[drive], true, None);
    let yard = *r.live.engine.model.groups.iter().find(|(_, g)| g.name == "Yard").unwrap().0;
    let inside = json!([{"cmd": "edit", "id": yard}, {"cmd": "delete", "ids": [drive]}, {"cmd": "close"}]);
    let (bad, text) = run(&mut r, &l, inside.clone());
    assert!(bad && things(&text).len() == 1 && text.lines().next().unwrap().contains("\"delete\""), "{text}");
    assert!(r.live.engine.model.groups.contains_key(&(drive as _)));
    // with the yes
    let l = limits(&r.live, &[], false, None);
    let (bad, text) = run(&mut r, &l, inside);
    assert!(!bad && !r.live.engine.model.groups.contains_key(&(drive as _)), "{text}");
}

#[test]
fn an_answer_is_taken_back_and_the_persons_work_since_stays() {
    let (mut r, car, drive) = room("undo");
    let was = model(&r);
    let record = r.dir.join("record.jsonl");
    std::fs::write(&record, "").unwrap();
    let l = limits(&r.live, &[car], true, Some(record.clone()));
    for f in [2, 3] {
        let (bad, text) = run(&mut r, &l, json!([{"cmd": "scale", "ids": [car], "center": [0, 0, 0], "factor": f}, {"cmd": "rename", "id": car, "name": format!("Car {f}")}]));
        assert!(!bad, "{text}");
    }
    let lines = std::fs::read_to_string(&record).unwrap();
    assert_eq!(lines.lines().count(), 2);
    let (m, kept) = undo_recorded(&r.live.engine.model, &lines).unwrap();
    assert!(kept.is_empty(), "{kept:?}");
    let mut now = serde_json::to_value(&m).unwrap();
    now.as_object_mut().unwrap().remove("next_id");
    assert_eq!(now["groups"], was["groups"]);
    for (id, v) in was["vertices"].as_object().unwrap() {
        for k in 0..3 {
            let at = |v: &Value| v[k].as_f64().or_else(|| v["p"][k].as_f64()).or_else(|| v["pos"][k].as_f64());
            assert!((at(v).unwrap() - at(&now["vertices"][id]).unwrap()).abs() < 1e-9, "point {id}");
        }
    }
    // the person moved the drive and renamed the car meanwhile: the drive stays moved, and the name is theirs
    ok(&mut r.live, json!({"cmd": "rename", "id": drive, "name": "Path"}));
    ok(&mut r.live, json!({"cmd": "rename", "id": car, "name": "Mine"}));
    let (m, kept) = undo_recorded(&r.live.engine.model, &lines).unwrap();
    assert_eq!(m.groups[&(drive as _)].name, "Path");
    assert_eq!(m.groups[&(car as _)].name, "Mine");
    assert!(!kept.is_empty());
}

#[test]
fn a_bad_pin_is_never_no_pin() {
    assert_eq!(ids("12, 15"), Some(vec![12, 15]));
    for s in ["", "12,", "car", "12;15", "-3"] {
        assert_eq!(ids(s), None, "{s:?}");
    }
}

/// Every one of these is refused, names `whose`, and changes nothing.
fn refused(r: &mut Room, l: &Limited, whose: &str, cmds: Value) {
    let was = model(r);
    let (bad, text) = run(r, l, cmds.clone());
    assert!(bad && text.contains("\"sketchcraft_refused\":\"delete\""), "{cmds} -> {text}");
    assert!(things(&text).iter().any(|t| t.1 == whose), "{cmds} -> {text}");
    assert_eq!(model(r), was, "{cmds} left something behind");
}

fn done(r: &mut Room, l: &Limited, cmds: Value) {
    let (bad, text) = run(r, l, cmds.clone());
    assert!(!bad, "{cmds} -> {text}");
}

fn a_face(r: &Room, g: u64) -> u64 {
    *r.live.engine.model.faces.iter().find(|(_, f)| f.group == Some(g as _)).unwrap().0 as u64
}

#[test]
fn an_object_used_up_or_emptied_piece_by_piece_needs_a_yes_too() {
    let (mut r, car, drive) = room("pieces");
    ok(&mut r.live, json!({"cmd": "move", "ids": [drive], "by": [-4.5, 0, 0]}));
    ok(&mut r.live, json!({"cmd": "sheet_add", "name": "Plans"}));
    let sheet = *r.live.engine.model.sheets.keys().next().unwrap();
    let face = a_face(&r, drive);
    let l = limits(&r.live, &[], true, None);
    refused(&mut r, &l, "Drive", json!([{"cmd": "solid", "ids": [car, drive], "op": "union"}]));
    refused(&mut r, &l, "Drive", json!([{"cmd": "delete", "ids": [face]}]));
    refused(&mut r, &l, "Drive", json!([{"cmd": "edit", "id": drive}, {"cmd": "delete", "ids": [face]}, {"cmd": "close"}]));
    refused(&mut r, &l, "Drive", json!([{"cmd": "ungroup", "id": drive}, {"cmd": "delete", "ids": [face]}]));
    refused(&mut r, &l, "Plans", json!([{"cmd": "sheet_delete", "sheet": sheet}]));
    // reshaping is not deleting, and neither is clearing away its own work in the same call
    done(&mut r, &l, json!([{"cmd": "rect", "from": [9, 9, 0], "to": [10, 10, 0]}]));
    let own = *r.live.engine.model.faces.iter().find(|(_, f)| f.group.is_none()).unwrap().0;
    done(&mut r, &l, json!([{"cmd": "pushpull", "face": face, "distance": 0.5}, {"cmd": "delete", "ids": [own]}]));
}

#[test]
fn another_form_of_an_object_is_still_the_persons() {
    let (mut r, car, drive) = room("forms");
    let l = limits(&r.live, &[], true, None);
    // (the component gets the next id, and its placement the one after)
    let placed = r.live.engine.model.next_id + 2;
    refused(&mut r, &l, "Drive", json!([{"cmd": "make_component", "ids": [drive], "name": "Slab"}, {"cmd": "delete", "ids": [placed]}]));
    // over two calls
    done(&mut r, &l, json!([{"cmd": "make_component", "ids": [drive], "name": "Slab"}]));
    let slab = *r.live.engine.model.instances.keys().next().unwrap();
    refused(&mut r, &l, "Slab", json!([{"cmd": "delete", "ids": [slab]}]));
    let def = r.live.engine.model.instances[&slab].def;
    let face = *r.live.engine.model.definitions[&def].model.faces.keys().next().unwrap();
    refused(&mut r, &l, "Slab", json!([{"cmd": "edit", "id": slab}, {"cmd": "delete", "ids": [face]}, {"cmd": "close"}]));
    done(&mut r, &l, json!([{"cmd": "group", "ids": [car], "name": "Yard"}]));
    let yard = *r.live.engine.model.groups.iter().find(|(_, g)| g.name == "Yard").unwrap().0;
    refused(&mut r, &l, "Yard", json!([{"cmd": "delete", "ids": [yard]}]));
}

#[test]
fn a_yes_is_for_what_was_named_only() {
    let (mut r, car, drive) = room("yes");
    let l = Limited::new(Limits { ask_deletes: true, may_delete: vec![drive as _], ..Default::default() }, &r.live.engine.model);
    refused(&mut r, &l, "Car", json!([{"cmd": "delete", "ids": [car]}]));
    done(&mut r, &l, json!([{"cmd": "delete", "ids": [drive]}]));
}

/// The keys a refusal gave, for a yes.
fn keys_of(r: &mut Room, l: &Limited, cmds: Value) -> Vec<String> {
    let (bad, text) = run(r, l, cmds);
    assert!(bad, "{text}");
    let v: Value = serde_json::from_str(text.lines().next().unwrap()).unwrap();
    v["things"].as_array().unwrap().iter().filter_map(|t| t["key"].as_str().map(String::from)).collect()
}

#[test]
fn what_has_no_id_of_its_own_needs_a_yes_and_gets_one_by_name() {
    let (mut r, _, _) = room("extras");
    ok(&mut r.live, json!({"cmd": "section_plane", "origin": [0, 0, 0.5], "normal": [0, 0, 1]}));
    for n in ["Street", "Yard, back"] {
        ok(&mut r.live, json!({"cmd": "save_view", "name": n, "eye": [9, 9, 9], "target": [0, 0, 0]}));
    }
    let plane = r.live.engine.model.sections[0].id;
    let l = limits(&r.live, &[], true, None);
    let (bad, _) = run(&mut r, &l, json!([{"cmd": "section_edit", "id": plane, "delete": true}]));
    assert!(bad && r.live.engine.model.sections.len() == 1);
    let gone = json!([{"cmd": "delete_view", "name": "Yard, back"}]);
    let keys = keys_of(&mut r, &l, gone.clone());
    assert_eq!(keys.len(), 1);
    assert_eq!(sketchcraft::agentscope::keys(&keys.join(",")), Some(keys.clone()));
    let l = Limited::new(Limits { ask_deletes: true, may_delete_also: keys, ..Default::default() }, &r.live.engine.model);
    done(&mut r, &l, gone);
    let (bad, _) = run(&mut r, &l, json!([{"cmd": "delete_view", "name": "Street"}]));
    assert!(bad, "a yes to one scene is not a yes to the next");
    for s in ["", "--only", "a b", "Loose", "loose,"] {
        assert_eq!(sketchcraft::agentscope::keys(s), None, "{s:?}");
    }
}

#[test]
fn a_yes_for_one_copy_leaves_the_others_as_they_are() {
    let (mut r, car, _) = room("copy");
    let first = ok(&mut r.live, json!({"cmd": "make_component", "ids": [car], "name": "Chair"}));
    let second = ok(&mut r.live, json!({"cmd": "place", "component": first["component"], "at": [0, 5, 0]}))["instance"].as_u64().unwrap();
    let def = r.live.engine.model.instances[&(second as _)].def;
    let faces: Vec<_> = r.live.engine.model.definitions[&def].model.faces.keys().copied().collect();
    let l = Limited::new(Limits { ask_deletes: true, may_delete: vec![first["instance"].as_u64().unwrap() as _], ..Default::default() }, &r.live.engine.model);
    refused(&mut r, &l, "Chair", json!([{"cmd": "edit", "id": second}, {"cmd": "delete", "ids": faces}, {"cmd": "close", "all": true}]));
    done(&mut r, &l, json!([{"cmd": "delete", "ids": [first["instance"]]}]));
}

#[test]
fn the_agent_can_take_its_own_changes_of_form_back() {
    let (mut r, car, drive) = room("back");
    let slab = ok(&mut r.live, json!({"cmd": "make_component", "ids": [drive], "name": "Slab"}))["instance"].as_u64().unwrap();
    let def = r.live.engine.model.instances[&(slab as _)].def;
    let l = limits(&r.live, &[], true, None);
    done(&mut r, &l, json!([{"cmd": "make_component", "ids": [car], "name": "Car"}]));
    done(&mut r, &l, json!([{"cmd": "undo"}]));
    done(&mut r, &l, json!([{"cmd": "explode", "id": slab}]));
    done(&mut r, &l, json!([{"cmd": "undo"}]));
    // back in its first form, it is as safe as before
    let faces: Vec<_> = r.live.engine.model.definitions[&def].model.faces.keys().copied().collect();
    refused(&mut r, &l, "Slab", json!([{"cmd": "edit", "id": slab}, {"cmd": "delete", "ids": faces}, {"cmd": "close"}]));
    refused(&mut r, &l, "Car", json!([{"cmd": "delete", "ids": [car]}]));
    // all that was in it is in the model itself now, so the empty component may go; what came out of it may not
    done(&mut r, &l, json!([{"cmd": "explode", "id": slab}]));
    done(&mut r, &l, json!([{"cmd": "purge"}]));
    let out: Vec<_> = r.live.engine.model.faces.iter().filter(|(_, f)| f.group != Some(car as _)).map(|(id, _)| *id).collect();
    let (bad, text) = run(&mut r, &l, json!([{"cmd": "delete", "ids": out}]));
    assert!(bad, "{text}");
}

#[test]
fn taking_a_door_out_asks_about_the_door_and_not_the_wall() {
    let (mut r, _, drive) = room("door");
    ok(&mut r.live, json!({"cmd": "scale", "ids": [drive], "center": [5, 0, 0], "factor": [4, 0.2, 3]}));
    let face = r.live.engine.model.faces.iter().find(|(id, f)| f.group == Some(drive as _) && r.live.engine.model.normal(**id).y < -0.9).map(|(id, _)| *id).unwrap();
    let door = ok(&mut r.live, json!({"cmd": "opening", "kind": "window", "host": face, "at": [7, 0, 1.5], "width": 1, "height": 1}));
    let door = door["instance"].as_u64().or_else(|| door["ids"][0].as_u64()).unwrap_or_else(|| panic!("{door}"));
    let l = limits(&r.live, &[], true, None);
    let gone = json!([{"cmd": "delete", "ids": [door]}]);
    let (bad, text) = run(&mut r, &l, gone.clone());
    let v: Value = serde_json::from_str(text.lines().next().unwrap()).unwrap();
    assert!(bad && v["things"].as_array().unwrap().len() == 1 && v["things"][0]["id"] == door, "{text}");
    let l = Limited::new(Limits { ask_deletes: true, may_delete: vec![door as _], ..Default::default() }, &r.live.engine.model);
    done(&mut r, &l, gone);
    let wall = a_face(&r, drive);
    refused(&mut r, &l, "Drive", json!([{"cmd": "delete", "ids": [wall]}]));
}

#[test]
fn a_yes_to_a_loose_face_is_not_one_to_the_next() {
    let (mut r, _, _) = room("loose");
    let [a, b] = [20.0, 30.0].map(|x| ok(&mut r.live, json!({"cmd": "rect", "from": [x, 0, 0], "to": [x + 1.0, 1, 0]}))["face"].clone());
    let l = limits(&r.live, &[], true, None);
    // a new group round it doesn't make it the agent's
    refused(&mut r, &l, "", json!([{"cmd": "group", "ids": [a], "name": "Mine"}, {"cmd": "undo"}, {"cmd": "delete", "ids": [a]}]));
    let keys = keys_of(&mut r, &l, json!([{"cmd": "delete", "ids": [a]}]));
    let l = Limited::new(Limits { ask_deletes: true, may_delete_also: keys, ..Default::default() }, &r.live.engine.model);
    refused(&mut r, &l, "", json!([{"cmd": "delete", "ids": [b]}]));
    done(&mut r, &l, json!([{"cmd": "delete", "ids": [a]}]));
    done(&mut r, &l, json!([{"cmd": "group", "ids": [b], "name": "Mine"}]));
    let mine = *r.live.engine.model.groups.iter().find(|(_, g)| g.name == "Mine").unwrap().0;
    refused(&mut r, &l, "Mine", json!([{"cmd": "delete", "ids": [mine]}]));
}
