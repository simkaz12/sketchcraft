//! `check`: measured facts about a model (rooms, solids, floating parts, overlaps, sizes, counts). Read-only.
use serde_json::{json, Value};
use sketchcraft::policy::Caller;
use sketchcraft::Engine;

fn run(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

/// A solid box in its own group: min corner, size.
fn boxed(e: &mut Engine, name: &str, at: [f64; 3], size: [f64; 3]) -> Value {
    run(e, json!({"cmd": "begin_group", "name": name}));
    run(e, json!({"cmd": "rect", "from": at, "to": [at[0] + size[0], at[1] + size[1], at[2]], "as": "f"}));
    run(e, json!({"cmd": "pushpull", "face": "@f", "distance": size[2], "toward": [0, 0, 1]}));
    run(e, json!({"cmd": "end_group"}))
}

fn check(e: &mut Engine) -> Value {
    run(e, json!({"cmd": "check"}))
}

fn near(a: &Value, b: f64) -> bool {
    (a.as_f64().unwrap() - b).abs() < 0.01
}

fn room<'a>(c: &'a Value, name: &str) -> &'a Value {
    c["rooms"]["list"].as_array().unwrap().iter().find(|r| r["name"] == name).unwrap_or_else(|| panic!("no room {name} in {}", c["rooms"]))
}

/// Three rooms in a row, A has the front door, A-B a doorway, C walled off from both.
fn three_rooms(extra: Vec<Value>) -> Value {
    let mut openings = vec![
        json!({"kind": "door", "between": ["A", "outside"], "side": "south"}),
        json!({"kind": "door", "between": ["A", "B"]}),
        json!({"kind": "window", "between": ["C", "outside"], "side": "south"}),
    ];
    openings.extend(extra);
    json!({"cmd": "floorplan_build", "floors": [{"rooms": [
        {"name": "A", "rect": [0, 0, 4, 3]}, {"name": "B", "rect": [4, 0, 4, 3]}, {"name": "C", "rect": [8, 0, 3, 3]}], "openings": openings}]})
}

#[test]
fn a_room_nobody_can_walk_into_is_unreachable() {
    let mut e = Engine::new();
    run(&mut e, three_rooms(vec![]));
    let c = check(&mut e);
    assert_eq!(c["rooms"]["count"], 3);
    assert!(near(&room(&c, "A")["area_m2"], 12.0), "{}", room(&c, "A"));
    assert!(near(&room(&c, "C")["area_m2"], 9.0));
    for n in ["A", "B", "C"] {
        assert_eq!(room(&c, n)["enclosed"], true, "{n}: {}", room(&c, n));
    }
    assert_eq!(room(&c, "A")["exterior_door"], true);
    assert_eq!(room(&c, "B")["exterior_door"], false);
    assert_eq!(room(&c, "A")["connects_to"], json!(["B", "outside"]));
    // the window on C is not a way in
    assert_eq!(room(&c, "C")["exterior_door"], false);
    assert_eq!(c["rooms"]["unreachable"], json!(["C"]));
    assert_eq!(c["rooms"]["all_reachable"], false);
    assert_eq!(c["clean"], false);
    assert!(c["problems"].as_array().unwrap().iter().any(|p| p.as_str().unwrap().contains("cannot be reached")));

    // cut a doorway between B and C: everything is reachable
    let mut e = Engine::new();
    run(&mut e, three_rooms(vec![json!({"kind": "opening", "between": ["B", "C"]})]));
    let c = check(&mut e);
    assert_eq!(c["rooms"]["unreachable"], json!([]));
    assert_eq!(c["rooms"]["all_reachable"], true);
    assert_eq!(c["rooms"]["levels"], 1);
}

#[test]
fn a_room_with_a_wall_left_out_is_not_enclosed() {
    let mut e = Engine::new();
    run(&mut e, json!({"cmd": "floorplan_build", "floors": [{"rooms": [{"name": "Hall", "rect": [0, 0, 4, 3]}],
        "openings": [{"kind": "open", "between": ["Hall", "outside"], "side": "south"}]}]}));
    let c = check(&mut e);
    assert_eq!(room(&c, "Hall")["enclosed"], false, "{}", room(&c, "Hall"));
    assert_eq!(c["rooms"]["all_enclosed"], false);
}

#[test]
fn stairs_join_the_floors() {
    let mut e = Engine::new();
    run(&mut e, json!({"cmd": "floorplan_build", "floors": [
        {"rooms": [{"name": "Hall", "rect": [0, 0, 3, 5]}, {"name": "Den", "rect": [3, 0, 4, 5]}],
         "openings": [{"kind": "door", "between": ["Hall", "outside"], "side": "south"}, {"kind": "door", "between": ["Hall", "Den"]}],
         "stairs": [{"room": "Hall"}]},
        {"rooms": [{"name": "Hall", "rect": [0, 0, 3, 5], "floor": false}, {"name": "Loft", "rect": [3, 0, 4, 5]}],
         "openings": [{"kind": "opening", "between": ["Hall", "Loft"]}]}]}));
    let c = check(&mut e);
    assert_eq!(c["rooms"]["levels"], 2, "{}", c["rooms"]);
    assert_eq!(c["counts"]["stairs"], 1);
    assert!(c["stairs"][0]["rise_m"].as_f64().unwrap() > 2.0, "{}", c["stairs"]);
    assert_eq!(room(&c, "Loft")["level"], 1);
}

#[test]
fn an_open_box_is_open_and_a_closed_box_is_closed() {
    let mut e = Engine::new();
    boxed(&mut e, "Closed", [0.0, 0.0, 0.0], [1.0, 1.0, 1.0]);
    let c = check(&mut e);
    assert_eq!(c["solids"]["all_closed"], true);
    assert_eq!(c["solids"]["checked"], 1);

    // an open-top box: take the top face away
    run(&mut e, json!({"cmd": "begin_group", "name": "Tray"}));
    run(&mut e, json!({"cmd": "rect", "from": [3, 0, 0], "to": [4, 1, 0], "as": "f"}));
    run(&mut e, json!({"cmd": "pushpull", "face": "@f", "distance": 1, "toward": [0, 0, 1], "as": "t"}));
    let top = run(&mut e, json!({"cmd": "faces"}))["faces"].as_array().unwrap().iter().find(|f| f["normal"][2].as_f64().unwrap() > 0.9 && f["center"][0].as_f64().unwrap() > 3.0).unwrap()["id"].clone();
    run(&mut e, json!({"cmd": "delete", "ids": [top]}));
    run(&mut e, json!({"cmd": "end_group"}));
    let c = check(&mut e);
    assert_eq!(c["solids"]["all_closed"], false);
    assert_eq!(c["solids"]["open"], 1);
    assert_eq!(c["solids"]["open_parts"][0]["name"], "Tray");
    assert!(c["solids"]["open_parts"][0]["open_edges"].as_u64().unwrap() >= 4);
    // scoped to the closed group alone: all closed
    let g = c["groups"].as_array().unwrap().iter().find(|g| g["name"] == "Closed").unwrap()["id"].clone();
    let s = run(&mut e, json!({"cmd": "check", "group": g}));
    assert_eq!(s["solids"]["all_closed"], true);
    assert_eq!(s["scope"]["name"], "Closed");
}

#[test]
fn a_part_resting_on_nothing_floats() {
    let mut e = Engine::new();
    boxed(&mut e, "Base", [0.0, 0.0, 0.0], [2.0, 2.0, 1.0]);
    boxed(&mut e, "Sits", [0.5, 0.5, 1.0], [1.0, 1.0, 0.5]); // on top of Base
    boxed(&mut e, "Hovers", [5.0, 5.0, 1.5], [1.0, 1.0, 0.5]); // nothing under it
    boxed(&mut e, "Chain", [0.5, 0.5, 1.5], [0.5, 0.5, 0.5]); // on Sits, which is on Base: fine
    let c = check(&mut e);
    let names: Vec<&str> = c["floating"]["parts"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Hovers"], "{}", c["floating"]);
    assert_eq!(c["floating"]["count"], 1);
    // a gap above the tolerance makes it float; within it, it rests
    boxed(&mut e, "Gap", [8.0, 0.0, 0.05], [1.0, 1.0, 1.0]);
    assert_eq!(check(&mut e)["floating"]["count"], 2);
    let near = run(&mut e, json!({"cmd": "check", "tolerance": 0.1}));
    assert_eq!(near["floating"]["count"], 1);
}

#[test]
fn two_parts_inside_each_other_overlap() {
    let mut e = Engine::new();
    boxed(&mut e, "One", [0.0, 0.0, 0.0], [2.0, 2.0, 2.0]);
    boxed(&mut e, "Two", [1.0, 1.0, 0.0], [2.0, 2.0, 2.0]);
    boxed(&mut e, "Beside", [2.0, 0.0, 0.0], [1.0, 1.0, 2.0]); // touches One on a face, and Two inside x 2..3? it overlaps Two
    boxed(&mut e, "Far", [10.0, 0.0, 0.0], [1.0, 1.0, 1.0]);
    let c = check(&mut e);
    let pairs: Vec<(String, String)> = c["overlaps"]["pairs"].as_array().unwrap().iter().map(|p| (p["a"]["name"].as_str().unwrap().into(), p["b"]["name"].as_str().unwrap().into())).collect();
    assert!(pairs.contains(&("One".into(), "Two".into())), "{pairs:?}");
    assert!(!pairs.iter().any(|(a, b)| a == "Far" || b == "Far"));
    assert!(!pairs.contains(&("One".into(), "Beside".into())), "touching faces are not an overlap: {pairs:?}");
    // a box fully inside another is an overlap too
    let mut e = Engine::new();
    boxed(&mut e, "Big", [0.0, 0.0, 0.0], [4.0, 4.0, 4.0]);
    boxed(&mut e, "Small", [1.0, 1.0, 1.0], [1.0, 1.0, 1.0]);
    assert_eq!(check(&mut e)["overlaps"]["count"], 1);
    // two bars that cross like a plus have no corner inside the other, but they overlap
    let mut e = Engine::new();
    boxed(&mut e, "Bar X", [0.0, 1.0, 0.0], [3.0, 1.0, 1.0]);
    boxed(&mut e, "Bar Y", [1.0, 0.0, 0.0], [1.0, 3.0, 1.0]);
    assert_eq!(check(&mut e)["overlaps"]["count"], 1);
}

#[test]
fn sizes_and_counts() {
    let mut e = Engine::new();
    boxed(&mut e, "Post", [0.0, 0.0, 0.0], [0.1, 0.1, 1.0]);
    boxed(&mut e, "Post", [2.0, 0.0, 0.0], [0.1, 0.1, 1.0]);
    boxed(&mut e, "Post", [4.0, 0.0, 0.0], [0.1, 0.1, 1.0]);
    let c = check(&mut e);
    assert_eq!(c["counts"]["by_group_name"]["Post"], 3);
    assert!(near(&c["bounds"]["size"][0], 4.1) && near(&c["bounds"]["size"][2], 1.0), "{}", c["bounds"]);
    assert_eq!(c["parts"]["count"], 3);
    // a placed door is counted, and is neither floating nor an overlap
    let mut e = Engine::new();
    run(&mut e, json!({"cmd": "begin_group", "name": "Shed"}));
    run(&mut e, json!({"cmd": "wall", "points": [[0, 0, 0], [3, 0, 0], [3, 2, 0], [0, 2, 0]], "closed": true, "thickness": 0.1, "height": 2.4}));
    run(&mut e, json!({"cmd": "end_group"}));
    let walls = run(&mut e, json!({"cmd": "faces"}))["faces"].as_array().unwrap().iter().find(|f| f["normal"][1].as_f64().unwrap().abs() > 0.99 && f["center"][1].as_f64().unwrap() < 0.01 && f["area"].as_f64().unwrap() > 5.0).unwrap()["id"].clone();
    run(&mut e, json!({"cmd": "opening", "kind": "door", "host": walls, "at": [1.5, 0.0, 0.0], "width": 0.9, "height": 2.0}));
    let c = check(&mut e);
    assert_eq!(c["counts"]["doors"], 1, "{c}");
    assert_eq!(c["floating"]["count"], 0, "{}", c["floating"]);
    assert_eq!(c["overlaps"]["count"], 0, "{}", c["overlaps"]);
}

#[test]
fn it_changes_nothing_and_agents_may_run_it() {
    let mut e = Engine::new();
    run(&mut e, three_rooms(vec![]));
    let before = run(&mut e, json!({"cmd": "info"}));
    let undo_before = e.undo_depth();
    let a = check(&mut e);
    let b = check(&mut e);
    assert_eq!(a, b, "same model, same answer");
    assert_eq!(e.undo_depth(), undo_before);
    assert_eq!(run(&mut e, json!({"cmd": "info"})), before);
    assert!(sketchcraft::policy::permits(&Caller::Plugin, "check"));
    // an empty model has nothing to report and says so
    let c = check(&mut Engine::new());
    assert_eq!(c["rooms"]["count"], 0);
    assert!(c["bounds"].is_null());
    assert_eq!(c["clean"], true);
    // not a group
    let r = e.exec_json(&json!({"cmd": "check", "group": 99999}).to_string());
    assert_ne!(r["ok"], true);
}

fn box_id(e: &mut Engine, name: &str, at: [f64; 3], size: [f64; 3]) -> Value {
    boxed(e, name, at, size);
    let r = run(e, json!({"cmd": "entities", "kinds": ["groups"]}));
    r["groups"].as_array().unwrap().iter().find(|g| g["name"] == name).unwrap_or_else(|| panic!("no group {name} in {r}"))["id"].clone()
}

fn wrapped(e: &mut Engine, inner: Value, name: &str) -> Value {
    run(e, json!({"cmd": "rect", "from": [0, 0, 0.7], "to": [0.2, 0.2, 0.7], "as": "plate"}));
    let group = run(e, json!({"cmd": "group", "ids": ["@plate", inner], "name": "wrapper"}))["group"].clone();
    run(e, json!({"cmd": "make_component", "ids": [group], "name": name}))["instance"].clone()
}

fn desk(e: &mut Engine, levels: usize) {
    let leg = box_id(e, "leg", [0.0, 0.0, 0.0], [0.05, 0.05, 0.7]);
    let mut inner = run(e, json!({"cmd": "make_component", "ids": [leg], "name": "Leg"}))["instance"].clone();
    for n in 1..levels {
        inner = wrapped(e, inner, &format!("Legs {n}"));
    }
    let top = box_id(e, "top", [0.0, 0.0, 0.7], [1.0, 0.6, 0.05]);
    let group = run(e, json!({"cmd": "group", "ids": [top, inner], "name": "desk"}))["group"].clone();
    run(e, json!({"cmd": "make_component", "ids": [group], "name": "Desk"}));
}

fn assert_stands(c: &Value, height: f64) {
    assert!(near(&c["bounds"]["min"][2], 0.0), "{c}");
    assert!(near(&c["bounds"]["max"][2], height), "{c}");
    assert_eq!(c["floating"]["count"], 0, "{c}");
}

#[test]
fn check_counts_the_geometry_of_nested_components() {
    for levels in [1, 3] {
        let mut e = Engine::new();
        desk(&mut e, levels);
        let c = check(&mut e);
        assert_stands(&c, 0.75);
        assert!(near(&c["parts"]["list"][0]["min"][2], 0.0), "{c}");
    }
}

#[test]
fn check_composes_the_transforms_of_nested_placements() {
    let mut e = Engine::new();
    desk(&mut e, 2);
    let id = check(&mut e)["parts"]["list"][0]["id"].clone();
    run(&mut e, json!({"cmd": "rotate", "ids": [id], "center": [0, 0, 0], "angle": 90}));
    run(&mut e, json!({"cmd": "move", "ids": [id], "by": [5, 0, 0]}));
    let c = check(&mut e);
    assert_stands(&c, 0.75);
    assert!(near(&c["bounds"]["min"][0], 4.4), "{c}");
    assert!(near(&c["bounds"]["max"][0], 5.0), "{c}");
    assert!(near(&c["bounds"]["max"][1], 1.0), "{c}");
}

#[test]
fn check_inside_an_open_component_sees_the_components_placed_in_it() {
    let mut e = Engine::new();
    desk(&mut e, 2);
    let id = check(&mut e)["parts"]["list"][0]["id"].clone();
    run(&mut e, json!({"cmd": "edit", "id": id}));
    let c = check(&mut e);
    assert!(near(&c["bounds"]["min"][2], 0.0), "{c}");
    assert!(near(&c["bounds"]["max"][2], 0.75), "{c}");
    assert_eq!(c["parts"]["count"], 2, "{c}");
    assert_eq!(c["counts"]["components"], 1, "{c}");
}
