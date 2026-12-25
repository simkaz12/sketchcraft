use glam::{DMat4, DQuat, DVec3};
use serde_json::{json, Value};
use sketchcraft::drafting::Anchor;
use sketchcraft::model::{Annotation, Instance};
use sketchcraft::policy::{permits, vet, Caller, Workspace};
use sketchcraft::Engine;

fn ok(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

fn refused(e: &mut Engine, v: Value) -> String {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], false, "{v} should be refused -> {r}");
    r["error"].as_str().unwrap().to_string()
}

fn id(v: &Value) -> u32 {
    v.as_u64().unwrap() as u32
}

fn boxed(e: &mut Engine, name: &str, x: f64, size: [f64; 3]) -> (u32, u32) {
    let g = id(&ok(e, json!({"cmd": "begin_group", "name": name}))["group"]);
    let f = ok(e, json!({"cmd": "rect", "from": [x, 0, 0], "to": [x + size[0], size[1], 0]}))["face"].clone();
    ok(e, json!({"cmd": "pushpull", "face": f, "distance": size[2]}));
    ok(e, json!({"cmd": "end_group"}));
    let inst = id(&ok(e, json!({"cmd": "make_component", "ids": [g], "name": name}))["instance"]);
    (inst, e.model.instances[&inst].def)
}

fn place(e: &mut Engine, def: u32, x: f64) -> u32 {
    id(&ok(e, json!({"cmd": "place", "component": def, "at": [x, 5, 0]}))["instance"])
}

fn replace(e: &mut Engine, ids: &[u32], component: u32) -> Value {
    ok(e, json!({"cmd": "replace_component", "ids": ids, "component": component}))
}

fn instance(e: &Engine, inst: u32) -> Instance {
    e.model.instances[&inst].clone()
}

fn desks(e: &mut Engine) -> ([u32; 2], [u32; 2], u32, u32) {
    let (a, leg) = boxed(e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let b = place(e, leg, 1.0);
    let (_, peg) = boxed(e, "Peg", 8.0, [0.05, 0.05, 0.7]);
    let top = ok(e, json!({"cmd": "rect", "from": [0, 0, 0.8], "to": [1.1, 0.1, 0.8]}))["face"].clone();
    let g = ok(e, json!({"cmd": "group", "ids": [a, b, top]}))["group"].clone();
    let first = id(&ok(e, json!({"cmd": "make_component", "ids": [g], "name": "Desk"}))["instance"]);
    let desk = e.model.instances[&first].def;
    let second = place(e, desk, 3.0);
    let inside: Vec<u32> = e.model.definitions[&desk].model.instances.keys().copied().collect();
    ([first, second], [inside[0], inside[1]], leg, peg)
}

fn inner(e: &Engine, desk: u32, leg: u32) -> u32 {
    let def = e.model.instances[&desk].def;
    e.model.definitions[&def].model.instances[&leg].def
}

#[test]
fn replaces_from_the_model_keeping_place_tag_name_and_only_the_material() {
    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let b = place(&mut e, leg, 1.0);
    let (_, peg) = boxed(&mut e, "Peg", 8.0, [0.05, 0.05, 0.7]);
    ok(&mut e, json!({"cmd": "tag", "ids": [a], "tag": "Legs"}));
    ok(&mut e, json!({"cmd": "rename", "id": b, "name": "Back left"}));
    ok(&mut e, json!({"cmd": "group", "ids": [a], "name": "Frame"}));
    ok(&mut e, json!({"cmd": "set_attrs", "id": a, "attrs": {"material": "#a05a2c", "copies": "2"}}));
    ok(&mut e, json!({"cmd": "hide", "ids": [b]}));
    let before = [instance(&e, a), instance(&e, b)];

    let depth = e.undo_depth();
    let r = ok(&mut e, json!({"cmd": "replace_component", "ids": [a, b], "component": peg, "align": "origin"}));
    assert_eq!(r["replaced"], json!([a, b]));
    assert_eq!(e.undo_depth(), depth + 1);

    let after = [instance(&e, a), instance(&e, b)];
    for (was, now) in before.iter().zip(&after) {
        assert_eq!(now.def, peg);
        assert_eq!((now.transform, now.parent, &now.tag, now.hidden), (was.transform, was.parent, &was.tag, was.hidden));
    }
    assert_eq!(after[0].name, "Peg");
    assert_eq!(after[1].name, "Back left");
    assert_eq!(after[0].attrs.keys().collect::<Vec<_>>(), ["material"]);
    assert!(e.model.definitions.contains_key(&leg), "the old component stays until Purge");

    ok(&mut e, json!({"cmd": "undo"}));
    assert_eq!([instance(&e, a), instance(&e, b)], before);
}

#[test]
fn replaces_with_a_built_in_asset() {
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let r = ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "asset": "bench"}));
    assert_eq!(instance(&e, a).def, id(&r["component"]));
    assert_eq!(e.model.definitions[&id(&r["component"])].source.as_deref().map(|s| s.contains("bench")), Some(true));

    let again = ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "asset": "bench"}));
    assert_eq!(again["unchanged"], true);
}

#[test]
fn replaces_with_a_library_file() {
    let dir = std::env::temp_dir().join(format!("sc-replace-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("Post.sketchcraft");
    let mut part = Engine::new();
    let f = ok(&mut part, json!({"cmd": "rect", "from": [0, 0, 0], "to": [0.2, 0.2, 0]}))["face"].clone();
    ok(&mut part, json!({"cmd": "pushpull", "face": f, "distance": 1}));
    ok(&mut part, json!({"cmd": "save", "path": file}));

    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let b = place(&mut e, leg, 1.0);
    let depth = e.undo_depth();
    let r = ok(&mut e, json!({"cmd": "replace_component_file", "ids": [a, b], "path": file}));
    let post = id(&r["component"]);
    assert_eq!(e.model.definitions[&post].name, "Post");
    assert_eq!((instance(&e, a).def, instance(&e, b).def), (post, post));
    assert_eq!(e.undo_depth(), depth + 1);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn refuses_what_it_should_and_changes_nothing() {
    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let b = place(&mut e, leg, 1.0);
    let (_, peg) = boxed(&mut e, "Peg", 8.0, [0.05, 0.05, 0.7]);
    let face = id(&ok(&mut e, json!({"cmd": "rect", "from": [20, 0, 0], "to": [21, 1, 0]}))["face"]);

    assert!(refused(&mut e, json!({"cmd": "replace_component", "ids": [a, face], "component": peg})).contains("no component placement"));
    assert!(refused(&mut e, json!({"cmd": "replace_component", "ids": [a], "component": peg, "asset": "bench"})).contains("exactly one"));
    assert!(refused(&mut e, json!({"cmd": "replace_component", "ids": [a]})).contains("exactly one"));
    assert!(refused(&mut e, json!({"cmd": "replace_component", "ids": [a], "component": 999999})).contains("no component"));

    ok(&mut e, json!({"cmd": "tag", "ids": [b], "tag": "Fixed"}));
    ok(&mut e, json!({"cmd": "tag_lock", "tag": "Fixed", "locked": true}));
    assert!(refused(&mut e, json!({"cmd": "replace_component", "ids": [a, b], "component": peg})).contains("locked tag"));
    assert!(refused(&mut e, json!({"cmd": "make_unique", "ids": [a, b]})).contains("locked tag"));
    assert_eq!((instance(&e, a).def, instance(&e, b).def), (leg, leg));
}

#[test]
fn refuses_to_put_a_component_inside_itself() {
    let mut e = Engine::new();
    let (desks, legs, leg, peg) = desks(&mut e);
    let desk = instance(&e, desks[0]).def;
    let outer = {
        let top = ok(&mut e, json!({"cmd": "rect", "from": [0, 9, 0], "to": [1, 10, 0]}))["face"].clone();
        let g = ok(&mut e, json!({"cmd": "group", "ids": [desks[1], top]}))["group"].clone();
        let i = id(&ok(&mut e, json!({"cmd": "make_component", "ids": [g], "name": "Office"}))["instance"]);
        instance(&e, i).def
    };

    ok(&mut e, json!({"cmd": "edit", "id": desks[0]}));
    for target in [desk, outer] {
        assert!(refused(&mut e, json!({"cmd": "replace_component", "ids": [legs[0]], "component": target})).contains("inside it"));
    }
    ok(&mut e, json!({"cmd": "close"}));
    assert_eq!(inner(&e, desks[0], legs[0]), leg);
    assert_ne!(leg, peg);
}

#[test]
fn replaces_while_a_component_is_open() {
    let mut e = Engine::new();
    let (desks, legs, leg, peg) = desks(&mut e);
    ok(&mut e, json!({"cmd": "edit", "id": desks[0]}));
    let depth = e.undo_depth();
    replace(&mut e, &[legs[0]], peg);
    assert_eq!(e.undo_depth(), depth + 1);
    let r = ok(&mut e, json!({"cmd": "replace_component", "ids": [legs[1]], "asset": "bench"}));
    ok(&mut e, json!({"cmd": "close"}));
    for desk in desks {
        assert_eq!(inner(&e, desk, legs[0]), peg);
        assert_eq!(inner(&e, desk, legs[1]), id(&r["component"]));
    }
    assert!(e.model.definitions.contains_key(&leg));
}

#[test]
fn makes_unique_while_a_component_is_open() {
    let mut e = Engine::new();
    let (desks, legs, leg, _) = desks(&mut e);
    ok(&mut e, json!({"cmd": "edit", "id": desks[0]}));
    let r = ok(&mut e, json!({"cmd": "make_unique", "id": legs[0]}));
    ok(&mut e, json!({"cmd": "close"}));
    let copy = id(&r["component"]);
    assert_ne!(copy, leg);
    assert_eq!(e.model.definitions[&copy].name, "Leg #2");
    for desk in desks {
        assert_eq!((inner(&e, desk, legs[0]), inner(&e, desk, legs[1])), (copy, leg));
    }
}

#[test]
fn counts_placements_inside_other_components() {
    let mut e = Engine::new();
    let (_, _, leg, _) = desks(&mut e);
    let loose = place(&mut e, leg, 5.0);
    ok(&mut e, json!({"cmd": "make_unique", "ids": [loose]}));
    assert_ne!(instance(&e, loose).def, leg);
}

#[test]
fn makes_unique_over_several_and_mixed_components() {
    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let b = place(&mut e, leg, 1.0);
    let c = place(&mut e, leg, 2.0);
    let (p, peg) = boxed(&mut e, "Peg", 8.0, [0.05, 0.05, 0.7]);
    let q = place(&mut e, peg, 9.0);

    e.model.definitions.get_mut(&leg).unwrap().source = Some("leg.sketchcraft#0".into());
    let depth = e.undo_depth();
    let r = ok(&mut e, json!({"cmd": "make_unique", "ids": [a, b, p, q]}));
    assert_eq!(e.undo_depth(), depth + 1);
    let new = instance(&e, a).def;
    assert_ne!(new, leg);
    assert_eq!(instance(&e, b).def, new);
    assert_eq!(instance(&e, c).def, leg);
    assert_eq!((instance(&e, p).def, instance(&e, q).def), (peg, peg), "every placement was named");
    assert_eq!(r["components"], json!([new, peg]));
    assert_eq!(e.model.definitions[&new].name, "Leg #2");
    assert_eq!(e.model.definitions[&new].source, None, "a later Library insert must not reuse the copy");

    let depth = e.undo_depth();
    assert_eq!(ok(&mut e, json!({"cmd": "make_unique", "ids": [p, q]}))["unchanged"], true);
    assert_eq!(e.undo_depth(), depth);
}

#[test]
fn attached_dimensions_come_loose_where_they_are() {
    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let (_, peg) = boxed(&mut e, "Peg", 8.0, [0.05, 0.05, 0.7]);
    let top = DVec3::new(0.0, 0.0, 0.7);
    let anchor = e.model.anchors_at(top, 1e-6).into_iter().next().unwrap();
    assert_eq!(anchor.path, [a]);
    ok(&mut e, json!({"cmd": "dimension", "from": [0, 0, 0.7], "to": [3, 0, 0.7], "offset": [0, -0.5, 0]}));
    if let Some(Annotation::Dimension { anchors, .. }) = e.model.annotations.last_mut() {
        anchors[0] = Some(anchor);
    }
    let sheet = ok(&mut e, json!({"cmd": "sheet_add", "name": "Plan", "paper": "a3"}))["sheet"].clone();
    let dim = id(&ok(&mut e, json!({"cmd": "sheet_dim", "sheet": sheet, "anchors": [{"point": [0, 0, 0.7]}, {"point": [8, 0, 0]}], "mode": "aligned"}))["dimension"]);

    replace(&mut e, &[a], peg);

    let Some(Annotation::Dimension { a: end, anchors, .. }) = e.model.annotations.last() else { panic!("no dimension") };
    assert!(anchors[0].is_none());
    assert!(end.distance(top) < 1e-9);
    let item = serde_json::to_value(&*e.model.sheet_items[&dim]).unwrap();
    assert_eq!(item["anchors"][0]["at"]["vertex"], 0);
    assert_eq!(item["anchors"][0]["last"], json!([0.0, 0.0, 0.7]));
    assert_ne!(leg, peg);
}

fn wall(e: &mut Engine) -> (u32, u32) {
    let g = id(&ok(e, json!({"cmd": "wall", "points": [[0, 0, 0], [6, 0, 0]], "thickness": 0.2, "height": 2.7}))["group"]);
    let front = *e.model.faces.iter().find(|(&k, f)| f.group == Some(g) && e.model.normal(k).y < -0.99 && f.outer.len() == 4).unwrap().0;
    (g, front)
}

fn wall_at(e: &Engine, g: u32, x: f64, z: f64) -> bool {
    let p = DVec3::new(x, -0.1, z);
    e.model.faces.iter().any(|(&k, f)| f.group == Some(g) && e.model.contains(k, p))
}

fn door(e: &mut Engine, host: u32, x: f64, width: f64) -> (u32, u32) {
    let r = ok(e, json!({"cmd": "opening", "kind": "door", "host": host, "at": [x, -0.1, 1.0], "width": width, "height": 2.1}));
    let inst = id(&r["instance"]);
    (inst, e.model.instances[&inst].def)
}

#[test]
fn a_door_replaced_by_another_door_recuts_the_wall() {
    let mut e = Engine::new();
    let (g, front) = wall(&mut e);
    let (first, narrow) = door(&mut e, front, 1.5, 0.8);
    let front = *e.model.faces.iter().find(|(&k, f)| f.group == Some(g) && e.model.normal(k).y < -0.99).unwrap().0;
    let (_, wide) = door(&mut e, front, 4.5, 1.2);
    assert!(wall_at(&e, g, 2.1, 1.0));

    replace(&mut e, &[first], wide);
    assert!(!wall_at(&e, g, 2.1, 1.0), "the hole is as wide as the new door");
    assert!(!wall_at(&e, g, 1.3, 1.0));

    replace(&mut e, &[first], narrow);
    assert!(wall_at(&e, g, 2.1, 1.0), "the rest of the old hole is filled");
    assert!(!wall_at(&e, g, 1.3, 1.0));
}

#[test]
fn a_door_replaced_by_a_plain_component_and_back_fills_and_cuts() {
    let mut e = Engine::new();
    let (g, front) = wall(&mut e);
    let (first, narrow) = door(&mut e, front, 1.5, 0.8);
    let (_, peg) = boxed(&mut e, "Peg", 8.0, [0.05, 0.05, 0.7]);

    replace(&mut e, &[first], peg);
    assert!(wall_at(&e, g, 1.5, 1.0));
    replace(&mut e, &[first], narrow);
    assert!(!wall_at(&e, g, 1.5, 1.0));
}

#[test]
fn the_model_command_is_for_plugins_and_the_file_one_only_for_agents() {
    let agent = Caller::Mcp(Workspace::at(std::env::temp_dir()));
    for c in [Caller::Plugin, agent.clone()] {
        assert!(permits(&c, "replace_component"));
    }
    assert!(permits(&agent, "replace_component_file"));
    assert!(!permits(&Caller::Plugin, "replace_component_file"));
    assert!(vet(&agent, &mut json!({"cmd": "replace_component_file", "ids": [1], "path": "/etc/passwd"})).is_err());
}

#[test]
fn a_desk_is_made_from_components_alone() {
    let mut e = Engine::new();
    let (first, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let mut legs = vec![first];
    for x in [1.0, 2.0, 3.0] {
        legs.push(place(&mut e, leg, x));
    }
    let (top, _) = boxed(&mut e, "Top", 8.0, [1.2, 0.6, 0.03]);
    ok(&mut e, json!({"cmd": "tag", "ids": [top], "tag": "Tops"}));
    ok(&mut e, json!({"cmd": "rename", "id": legs[1], "name": "Back left"}));
    assert!(e.model.faces.is_empty());
    let mut ids = legs.clone();
    ids.push(top);
    let was: Vec<Instance> = ids.iter().map(|&i| instance(&e, i)).collect();

    let depth = e.undo_depth();
    let r = ok(&mut e, json!({"cmd": "make_component", "ids": ids, "name": "Desk"}));
    assert_eq!(e.undo_depth(), depth + 1);

    let desk = instance(&e, id(&r["instance"]));
    let origin = desk.transform.w_axis.truncate();
    assert_eq!(origin, DVec3::ZERO);
    assert_eq!(e.model.instances.len(), 1);
    let parts: Vec<Instance> = e.model.definitions[&desk.def].model.instances.values().cloned().collect();
    assert_eq!(parts.len(), 5);
    for old in &was {
        let same = |p: &&Instance| p.def == old.def && (p.transform.w_axis.truncate() + origin).distance(old.transform.w_axis.truncate()) < 1e-9;
        let part = parts.iter().find(same).unwrap();
        assert_eq!((&part.name, &part.tag), (&old.name, &old.tag));
    }

    ok(&mut e, json!({"cmd": "undo"}));
    assert_eq!(e.model.instances.len(), 5);
}

#[test]
fn a_group_of_only_components_becomes_one_while_a_component_is_open() {
    let mut e = Engine::new();
    let (desks, legs, leg, _) = desks(&mut e);
    let desk = instance(&e, desks[0]).def;
    ok(&mut e, json!({"cmd": "edit", "id": desks[0]}));
    let r = ok(&mut e, json!({"cmd": "make_component", "ids": [legs[0], legs[1]], "name": "Pair"}));
    ok(&mut e, json!({"cmd": "close"}));

    let pair = id(&r["component"]);
    let inside = &e.model.definitions[&desk].model;
    assert_eq!(inside.instances.len(), 1);
    let placed = &inside.instances[&id(&r["instance"])];
    assert_eq!(placed.def, pair);
    assert!(inside.definitions.is_empty(), "the new definition is the root's");
    assert!(e.model.definitions[&pair].model.instances.values().all(|i| i.def == leg));
    assert_eq!(e.model.definitions[&pair].model.instances.len(), 2);
}

#[test]
fn deform_counts_a_part_held_by_another_component_as_shared() {
    let mut e = Engine::new();
    let (_, _, leg, _) = desks(&mut e);
    let loose = place(&mut e, leg, 5.0);
    ok(&mut e, json!({"cmd": "deform", "ids": [loose], "kind": "taper", "factor": 0.5, "axis": "z"}));
    assert_ne!(instance(&e, loose).def, leg);
}

fn drawn(e: &Engine) -> Vec<[i64; 3]> {
    let mut points: Vec<[i64; 3]> = e.model.world_faces().iter().flat_map(|f| f.outer.iter().map(|p| p.to_array().map(|v| (v * 1e6).round() as i64))).collect();
    points.sort_unstable();
    points
}

fn set(e: &mut Engine, inst: u32, attrs: Value) {
    ok(e, json!({"cmd": "set_attrs", "id": inst, "attrs": attrs}));
}

fn makes_a_component_at_the_frame_origin(grouped: bool, attrs: Value) {
    let mut e = Engine::new();
    let (leg, _) = boxed(&mut e, "Leg", 0.0, [1.0, 0.1, 0.7]);
    let (top, _) = boxed(&mut e, "Top", 20.0, [1.0, 1.0, 0.03]);
    set(&mut e, leg, attrs.clone());
    let face = ok(&mut e, json!({"cmd": "rect", "from": [0, 3, 0], "to": [1, 4, 0]}))["face"].clone();
    let before = drawn(&e);

    let mut ids = vec![json!(leg), json!(top), face];
    if grouped {
        ids = vec![ok(&mut e, json!({"cmd": "group", "ids": ids}))["group"].clone()];
    }
    let r = ok(&mut e, json!({"cmd": "make_component", "ids": ids, "name": "Desk"}));

    assert_eq!(drawn(&e), before, "grouped {grouped}, {attrs}");
    let origin = instance(&e, id(&r["instance"])).transform.w_axis.truncate();
    assert_eq!(origin, DVec3::ZERO, "grouped {grouped}, {attrs}");
    let desk = instance(&e, id(&r["instance"])).def;
    let parts = &e.model.definitions[&desk].model.instances;
    let written: Vec<_> = parts.values().filter(|p| !p.attrs.is_empty()).map(|p| json!(p.attrs)).collect();
    assert_eq!(written, [attrs], "grouped {grouped}");
}

#[test]
fn parts_with_attributes_stay_where_they_are_drawn_and_written() {
    for grouped in [false, true] {
        for attrs in [
            json!({"x": "-10"}),
            json!({"y": "-7"}),
            json!({"z": "-3"}),
            json!({"x": "=2-12", "rotz": "90"}),
            json!({"x": "-10", "y": "=x/2"}),
            json!({"x": "-10", "copies": "2", "lenx": "0.5"}),
            json!({"x": "-10", "y": "=x/2", "_x_label": "X", "material": "pi"}),
        ] {
            makes_a_component_at_the_frame_origin(grouped, attrs);
        }
    }
}

#[test]
fn replace_and_make_unique_keep_a_part_where_its_attributes_draw_it() {
    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let b = place(&mut e, leg, 1.0);
    let (spare, peg) = boxed(&mut e, "Peg", 8.0, [0.1, 0.1, 0.7]);
    ok(&mut e, json!({"cmd": "delete", "ids": [spare]}));
    set(&mut e, a, json!({"x": "-10", "y": "2", "rotz": "90"}));
    let before = drawn(&e);

    ok(&mut e, json!({"cmd": "make_unique", "ids": [a]}));
    assert_eq!(drawn(&e), before);

    replace(&mut e, &[a, b], peg);
    assert_eq!(drawn(&e), before);
    assert!(instance(&e, a).attrs.is_empty());
}

#[test]
fn a_child_placed_by_its_parents_attribute_stays_where_it_is_drawn() {
    for grouped in [false, true] {
        for outer_x in [Some("-10"), None] {
            let mut e = Engine::new();
            let (leg, _) = boxed(&mut e, "Leg", 0.0, [1.0, 0.1, 0.7]);
            let face = ok(&mut e, json!({"cmd": "rect", "from": [0, 3, 0], "to": [1, 4, 0]}))["face"].clone();
            let g = ok(&mut e, json!({"cmd": "group", "ids": [leg, face]}))["group"].clone();
            let outer = id(&ok(&mut e, json!({"cmd": "make_component", "ids": [g], "name": "Outer"}))["instance"]);
            let inside = instance(&e, outer).def;
            let child = *e.model.definitions[&inside].model.instances.keys().next().unwrap();
            ok(&mut e, json!({"cmd": "edit", "id": outer}));
            set(&mut e, child, json!({"x": "=parent!x"}));
            ok(&mut e, json!({"cmd": "close"}));
            if let Some(x) = outer_x {
                set(&mut e, outer, json!({"x": x}));
            }
            let before = drawn(&e);

            let mut ids = vec![json!(outer)];
            if grouped {
                ids = vec![ok(&mut e, json!({"cmd": "group", "ids": ids}))["group"].clone()];
            }
            let r = ok(&mut e, json!({"cmd": "make_component", "ids": ids, "name": "Wrap"}));

            assert_eq!(drawn(&e), before, "grouped {grouped}, {outer_x:?}");
            assert_eq!(instance(&e, id(&r["instance"])).transform.w_axis.truncate(), DVec3::ZERO);
        }
    }
}

#[test]
fn a_part_reading_its_parent_is_not_wrapped_while_a_component_is_open() {
    for grouped in [false, true] {
        let mut e = Engine::new();
        let (leg, _) = boxed(&mut e, "Leg", 0.0, [1.0, 0.1, 0.7]);
        let face = ok(&mut e, json!({"cmd": "rect", "from": [0, 3, 0], "to": [1, 4, 0]}))["face"].clone();
        let g = ok(&mut e, json!({"cmd": "group", "ids": [leg, face]}))["group"].clone();
        let outer = id(&ok(&mut e, json!({"cmd": "make_component", "ids": [g], "name": "Outer"}))["instance"]);
        let inside = instance(&e, outer).def;
        let child = *e.model.definitions[&inside].model.instances.keys().next().unwrap();
        set(&mut e, outer, json!({"x": "-10"}));
        ok(&mut e, json!({"cmd": "edit", "id": outer}));
        set(&mut e, child, json!({"x": "=parent!x"}));
        let mut ids = vec![json!(child)];
        if grouped {
            ids = vec![ok(&mut e, json!({"cmd": "group", "ids": ids}))["group"].clone()];
        }
        ok(&mut e, json!({"cmd": "close"}));
        let before = drawn(&e);
        ok(&mut e, json!({"cmd": "edit", "id": outer}));
        let depth = e.undo_depth();

        let why = refused(&mut e, json!({"cmd": "make_component", "ids": ids, "name": "Wrap"}));

        assert!(why.contains("parent!"), "grouped {grouped}: {why}");
        assert_eq!(e.undo_depth(), depth);
        ok(&mut e, json!({"cmd": "close"}));
        assert_eq!(drawn(&e), before, "grouped {grouped}");
    }
}

struct Parts(std::path::PathBuf);

impl Drop for Parts {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.0).ok();
    }
}

impl Parts {
    fn new(test: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("sc-align-{test}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        Parts(dir)
    }

    fn top_centre_leg(&self) -> std::path::PathBuf {
        let file = self.0.join("Top leg.sketchcraft");
        let mut part = Engine::new();
        let f = ok(&mut part, json!({"cmd": "rect", "from": [-0.015, -0.015, -0.72], "to": [0.015, 0.015, -0.72]}))["face"].clone();
        ok(&mut part, json!({"cmd": "pushpull", "face": f, "distance": 0.72, "toward": [0, 0, 1]}));
        ok(&mut part, json!({"cmd": "save", "path": file}));
        file
    }
}

fn span(e: &Engine, inst: u32) -> (DVec3, DVec3) {
    let faces = e.model.world_faces();
    let points = faces.iter().filter(|f| f.owner == inst).flat_map(|f| f.outer.iter().copied());
    points.fold((DVec3::MAX, DVec3::MIN), |(lo, hi), p| (lo.min(p), hi.max(p)))
}

fn assert_span(found: (DVec3, DVec3), lo: [f64; 3], hi: [f64; 3]) {
    let near = found.0.distance(DVec3::from_array(lo)) < 1e-9 && found.1.distance(DVec3::from_array(hi)) < 1e-9;
    assert!(near, "drawn {found:?}, expected {lo:?}..{hi:?}");
}

fn grouped(e: &mut Engine, ids: &[u32]) {
    ok(e, json!({"cmd": "group", "ids": ids}));
}

fn wrapped(e: &mut Engine, inst: u32) -> (u32, u32) {
    let outer = id(&ok(e, json!({"cmd": "make_component", "ids": [inst], "name": "Holder"}))["instance"]);
    let def = instance(e, outer).def;
    (outer, *e.model.definitions[&def].model.instances.keys().next().unwrap())
}

fn replace_file_inside(e: &mut Engine, outer: u32, inner: u32, file: &std::path::Path) {
    ok(e, json!({"cmd": "edit", "id": outer}));
    replace_file(e, &[inner], file);
    ok(e, json!({"cmd": "close"}));
}

fn replace_file(e: &mut Engine, ids: &[u32], file: &std::path::Path) -> u32 {
    id(&ok(e, json!({"cmd": "replace_component_file", "ids": ids, "path": file}))["component"])
}

#[test]
fn a_corner_origin_leg_swapped_for_a_top_centre_one_stays_under_the_top() {
    let parts = Parts::new("corner");
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Leg", 1.0, [0.05, 0.05, 0.7]);
    assert_span(span(&e, a), [1.0, 0.0, 0.0], [1.05, 0.05, 0.7]);
    let (outer, inner) = wrapped(&mut e, a);

    replace_file_inside(&mut e, outer, inner, &parts.top_centre_leg());

    assert_span(span(&e, outer), [1.01, 0.01, -0.02], [1.04, 0.04, 0.7]);
}

#[test]
fn a_top_centre_leg_swapped_for_a_corner_origin_one_stays_under_the_top() {
    let parts = Parts::new("centre");
    let mut e = Engine::new();
    let file = parts.top_centre_leg();
    let a = id(&ok(&mut e, json!({"cmd": "insert_file", "path": file, "at": [1, 2, 0.7]}))["instance"]);
    let (_, corner) = boxed(&mut e, "Leg", 8.0, [0.05, 0.05, 0.7]);
    assert_span(span(&e, a), [0.985, 1.985, -0.02], [1.015, 2.015, 0.7]);
    let (outer, inner) = wrapped(&mut e, a);

    ok(&mut e, json!({"cmd": "edit", "id": outer}));
    replace(&mut e, &[inner], corner);
    ok(&mut e, json!({"cmd": "close"}));

    assert_span(span(&e, outer), [0.975, 1.975, 0.0], [1.025, 2.025, 0.7]);
}

#[test]
fn a_turned_and_stretched_placement_keeps_its_turn_and_scale_about_the_top_centre() {
    let parts = Parts::new("turned");
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Leg", 0.0, [0.05, 0.05, 0.7]);
    let turn = DQuat::from_euler(glam::EulerRot::ZYX, 0.6, 0.2, 0.1);
    let was = DMat4::from_scale_rotation_translation(DVec3::new(2.0, 3.0, 0.5), turn, DVec3::new(4.0, 5.0, 6.0));
    e.model.instances.get_mut(&a).unwrap().transform = was;
    let anchor = was.transform_point3(DVec3::new(0.025, 0.025, 0.7));
    let (outer, inner) = wrapped(&mut e, a);

    replace_file_inside(&mut e, outer, inner, &parts.top_centre_leg());

    let holder = instance(&e, outer);
    let now = holder.transform * e.model.definitions[&holder.def].model.instances[&inner].transform;
    assert_eq!((now.x_axis, now.y_axis, now.z_axis), (was.x_axis, was.y_axis, was.z_axis));
    assert!(now.transform_point3(DVec3::ZERO).distance(anchor) < 1e-9);
}

#[test]
fn align_origin_puts_origin_on_origin() {
    let parts = Parts::new("origin");
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Leg", 1.0, [0.05, 0.05, 0.7]);
    let was = instance(&e, a).transform;

    ok(&mut e, json!({"cmd": "replace_component_file", "ids": [a], "path": parts.top_centre_leg(), "align": "origin"}));

    assert_eq!(instance(&e, a).transform, was);
    assert_span(span(&e, a), [0.985, -0.015, -0.72], [1.015, 0.015, 0.0]);
    assert!(refused(&mut e, json!({"cmd": "replace_component", "ids": [a], "asset": "bench", "align": "middle"})).contains("middle"));
}

#[test]
fn several_parts_each_follow_their_own_rule_in_one_undo_step() {
    let parts = Parts::new("several");
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Leg", 0.0, [0.05, 0.05, 0.7]);
    let (b, _) = boxed(&mut e, "Block", 1.0, [0.2, 0.4, 0.5]);
    let outer = id(&ok(&mut e, json!({"cmd": "make_component", "ids": [a, b], "name": "Set"}))["instance"]);
    let set = instance(&e, outer).def;
    let inside: Vec<u32> = e.model.definitions[&set].model.instances.keys().copied().collect();
    ok(&mut e, json!({"cmd": "edit", "id": outer}));
    grouped(&mut e, &[inside[1]]);
    let before = e.model.definitions[&set].model.instances.clone();
    let depth = e.undo_depth();

    replace_file(&mut e, &inside, &parts.top_centre_leg());

    assert_eq!(e.undo_depth(), depth + 1);
    let now = &e.model.definitions[&set].model.instances;
    let origin = |k: u32| now[&k].transform.transform_point3(DVec3::ZERO);
    assert!(origin(inside[0]).distance(DVec3::new(0.025, 0.025, 0.7)) < 1e-9, "{}", origin(inside[0]));
    assert!(origin(inside[1]).distance(DVec3::new(1.1, 0.2, 0.72)) < 1e-9, "{}", origin(inside[1]));

    ok(&mut e, json!({"cmd": "undo"}));
    assert_eq!(e.model.definitions[&set].model.instances, before);
}

#[test]
fn a_part_inside_an_open_component_is_lined_up_the_same_way() {
    let parts = Parts::new("nested");
    let mut e = Engine::new();
    let (desks, legs, _, _) = desks(&mut e);
    let desk = instance(&e, desks[0]).def;
    ok(&mut e, json!({"cmd": "edit", "id": desks[0]}));
    let was = e.model.definitions[&desk].model.instances[&legs[0]].transform.transform_point3(DVec3::new(0.05, 0.05, 0.7));

    replace_file(&mut e, &[legs[0]], &parts.top_centre_leg());

    ok(&mut e, json!({"cmd": "close"}));
    let now = e.model.definitions[&desk].model.instances[&legs[0]].transform.transform_point3(DVec3::ZERO);
    assert!(now.distance(was) < 1e-9, "{now} {was}");
}

#[test]
fn the_top_centre_is_taken_from_the_part_as_its_attributes_draw_it() {
    let parts = Parts::new("attrs");
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Leg", 0.0, [0.05, 0.05, 0.7]);
    set(&mut e, a, json!({"x": "3", "lenz": "1.4"}));
    let (outer, inner) = wrapped(&mut e, a);
    assert_span(span(&e, outer), [3.0, 0.0, 0.0], [3.05, 0.05, 1.4]);

    replace_file_inside(&mut e, outer, inner, &parts.top_centre_leg());

    assert_span(span(&e, outer), [3.01, 0.01, 0.68], [3.04, 0.04, 1.4]);
}

#[test]
fn a_part_placed_inside_by_a_formula_counts_where_the_formula_puts_it() {
    let parts = Parts::new("formula");
    let mut e = Engine::new();
    let (leg, _) = boxed(&mut e, "Leg", 0.0, [0.05, 0.05, 0.7]);
    let (spare, _) = boxed(&mut e, "Foot", 0.0, [0.05, 0.05, 0.1]);
    let g = ok(&mut e, json!({"cmd": "group", "ids": [leg, spare]}))["group"].clone();
    let a = id(&ok(&mut e, json!({"cmd": "make_component", "ids": [g], "name": "Stand"}))["instance"]);
    let stand = instance(&e, a).def;
    let inside = *e.model.definitions[&stand].model.instances.iter().find(|(_, i)| i.name == "Leg").unwrap().0;
    ok(&mut e, json!({"cmd": "edit", "id": a}));
    set(&mut e, inside, json!({"z": "=parent!drop"}));
    ok(&mut e, json!({"cmd": "close"}));
    set(&mut e, a, json!({"drop": "0.5"}));
    assert_span(span(&e, a), [0.0, 0.0, 0.0], [0.05, 0.05, 1.2]);

    ok(&mut e, json!({"cmd": "replace_component_file", "ids": [a], "path": parts.top_centre_leg(), "align": "top"}));

    assert_span(span(&e, a), [0.01, 0.01, 0.48], [0.04, 0.04, 1.2]);
}

#[test]
fn a_component_with_nothing_drawn_goes_origin_to_origin() {
    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 1.0, [0.05, 0.05, 0.7]);
    let (_, empty) = boxed(&mut e, "Empty", 8.0, [0.05, 0.05, 0.7]);
    e.model.definitions.get_mut(&empty).unwrap().model = Default::default();
    let was = instance(&e, a).transform;

    replace(&mut e, &[a], empty);
    assert_eq!(instance(&e, a).transform, was);

    replace(&mut e, &[a], leg);
    assert_eq!(instance(&e, a).transform, was);
}

fn opening(e: &mut Engine, host: u32, kind: &str, x: f64, width: f64, height: f64, sill: f64) -> (u32, u32) {
    let r = ok(e, json!({"cmd": "opening", "kind": kind, "host": host, "at": [x, -0.1, 1.0], "width": width, "height": height, "sill": sill}));
    let inst = id(&r["instance"]);
    (inst, e.model.instances[&inst].def)
}

fn front_of(e: &Engine, g: u32) -> u32 {
    *e.model.faces.iter().find(|(&k, f)| f.group == Some(g) && e.model.normal(k).y < -0.99).unwrap().0
}

fn a_wall_with_a_door_and_a_window(e: &mut Engine) -> (u32, (u32, u32), (u32, u32)) {
    let (g, front) = wall(e);
    let door = opening(e, front, "door", 1.5, 0.9, 2.1, 0.0);
    let front = front_of(e, g);
    let window = opening(e, front, "window", 4.5, 1.2, 1.2, 0.9);
    (g, door, window)
}

#[test]
fn a_window_swapped_for_a_door_stands_on_the_floor_with_the_same_head_and_cuts() {
    let mut e = Engine::new();
    let (g, (_, door), (window, _)) = a_wall_with_a_door_and_a_window(&mut e);
    let was = span(&e, window);
    assert!(wall_at(&e, g, 4.5, 0.4));

    replace(&mut e, &[window], door);

    let now = span(&e, window);
    assert!(now.0.z.abs() < 1e-6, "{now:?}");
    assert!((now.1.z - was.1.z).abs() < 1e-6, "{now:?} {was:?}");
    assert_eq!(instance(&e, window).transform.w_axis.y, -0.1);
    assert!(!wall_at(&e, g, 4.5, 0.4));
}

#[test]
fn a_door_swapped_for_a_window_keeps_its_head_height_and_cuts() {
    let mut e = Engine::new();
    let (g, (door, _), (_, window)) = a_wall_with_a_door_and_a_window(&mut e);
    let was = span(&e, door);

    replace(&mut e, &[door], window);

    let now = span(&e, door);
    assert!((now.1.z - was.1.z).abs() < 1e-6, "{now:?} {was:?}");
    assert!(now.0.z > 0.5, "{now:?}");
    assert_eq!(instance(&e, door).transform.w_axis.y, -0.1);
    assert!(wall_at(&e, g, 1.5, 0.4));
    assert!(!wall_at(&e, g, 1.5, 1.5));
}

#[test]
fn a_plain_part_on_a_wall_swapped_for_a_door_cuts_it() {
    let mut e = Engine::new();
    let (g, _) = wall(&mut e);
    let (a, _) = boxed(&mut e, "Slab", 8.0, [1.0, 0.2, 2.1]);
    e.model.instances.get_mut(&a).unwrap().transform = DMat4::from_translation(DVec3::new(2.0, -0.1, 0.0));

    ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "asset": "door"}));

    assert_eq!(instance(&e, a).transform.w_axis.y, -0.1);
    assert!(!wall_at(&e, g, 2.5, 1.0));
}

fn stands_on_the_floor(from: &str, to: &str) {
    let mut e = Engine::new();
    let a = id(&ok(&mut e, json!({"cmd": "insert", "asset": from, "at": [2, 3, 0]}))["instance"]);
    let was = span(&e, a);
    assert!(was.0.z.abs() < 1e-9, "{from} {was:?}");

    ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "asset": to}));

    let now = span(&e, a);
    assert!(now.0.z.abs() < 1e-9, "{from} to {to}: {now:?}");
    let middle = |s: (DVec3, DVec3)| (s.0 + s.1).truncate() / 2.0;
    assert!(middle(now).distance(middle(was)) < 1e-9, "{from} to {to}: {now:?} {was:?}");
}

#[test]
fn root_figures_and_appliances_stay_on_the_floor() {
    stands_on_the_floor("person", "child");
    stands_on_the_floor("child", "cyclist");
    stands_on_the_floor("fridge", "range");
    stands_on_the_floor("range", "pantry");
}

fn wrapper(e: &mut Engine, formula: Value, attrs: &[(&str, &str)]) -> u32 {
    let (cap, _) = boxed(e, "Cap", 0.0, [0.05, 0.05, 0.2]);
    let g = ok(e, json!({"cmd": "group", "ids": [cap]}))["group"].clone();
    let outer = id(&ok(e, json!({"cmd": "make_component", "ids": [g], "name": "Wrap"}))["instance"]);
    let def = instance(e, outer).def;
    let inside = *e.model.definitions[&def].model.instances.keys().next().unwrap();
    ok(e, json!({"cmd": "edit", "id": outer}));
    set(e, inside, formula);
    ok(e, json!({"cmd": "close"}));
    let own = &mut e.model.definitions.get_mut(&def).unwrap().attrs;
    own.extend(attrs.iter().map(|(k, v)| (k.to_string(), v.to_string())));
    ok(e, json!({"cmd": "delete", "ids": [outer]}));
    def
}

#[test]
fn a_new_part_reading_where_its_parent_is_goes_origin_to_origin() {
    for align in ["auto", "top", "bottom"] {
        for (formula, attrs) in [
            (json!({"z": "=parent!z"}), vec![("foo", "1")]),
            (json!({"z": "=parent!lift"}), vec![("lift", "=z")]),
            (json!({"rotz": "=parent!rotz"}), vec![("foo", "1")]),
        ] {
            let mut e = Engine::new();
            let wrap = wrapper(&mut e, formula.clone(), &attrs);
            let (a, _) = boxed(&mut e, "Leg", 1.0, [0.05, 0.05, 0.7]);
            let was = instance(&e, a).transform;

            ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "component": wrap, "align": align}));

            assert_eq!(instance(&e, a).transform, was, "{align} {formula}");
            assert_span(span(&e, a), [1.0, 0.0, 0.0], [1.05, 0.05, 0.2]);
        }
    }
}

#[test]
fn an_explicit_align_overrides_what_auto_would_pick() {
    for (align, container, lo, hi) in [
        ("top", "root", [0.01, 0.01, -0.02], [0.04, 0.04, 0.7]),
        ("top", "group", [0.01, 0.01, -0.02], [0.04, 0.04, 0.7]),
        ("bottom", "component", [0.01, 0.01, 0.0], [0.04, 0.04, 0.72]),
        ("origin", "component", [-0.015, -0.015, -0.72], [0.015, 0.015, 0.0]),
    ] {
        let parts = Parts::new(&format!("override-{align}-{container}"));
        let mut e = Engine::new();
        let (a, _) = boxed(&mut e, "Leg", 0.0, [0.05, 0.05, 0.7]);
        let mut shown = a;
        let mut part = a;
        match container {
            "group" => grouped(&mut e, &[a]),
            "component" => {
                (shown, part) = wrapped(&mut e, a);
                ok(&mut e, json!({"cmd": "edit", "id": shown}));
            }
            _ => {}
        }

        ok(&mut e, json!({"cmd": "replace_component_file", "ids": [part], "path": parts.top_centre_leg(), "align": align}));
        ok(&mut e, json!({"cmd": "close"}));

        assert_span(span(&e, shown), lo, hi);
    }
}

fn a_chair_in_a_group_stays_on_the_floor(opened: bool) {
    let mut e = Engine::new();
    let (chair, _) = boxed(&mut e, "Chair", 0.0, [0.5, 0.5, 0.8]);
    let (_, taller) = boxed(&mut e, "Office chair", 8.0, [0.5, 0.5, 1.35]);
    let group = ok(&mut e, json!({"cmd": "group", "ids": [chair]}))["group"].clone();
    if opened {
        ok(&mut e, json!({"cmd": "edit", "id": group}));
    }

    replace(&mut e, &[chair], taller);

    assert_span(span(&e, chair), [0.0, 0.0, 0.0], [0.5, 0.5, 1.35]);
}

#[test]
fn a_chair_in_a_group_at_the_root_keeps_its_bottom() {
    a_chair_in_a_group_stays_on_the_floor(false);
}

#[test]
fn a_chair_in_an_opened_group_keeps_its_bottom() {
    a_chair_in_a_group_stays_on_the_floor(true);
}

#[test]
fn a_leg_inside_a_component_placement_keeps_its_top() {
    let mut e = Engine::new();
    let (leg, _) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let (_, longer) = boxed(&mut e, "Long leg", 8.0, [0.1, 0.1, 0.9]);
    let (table, inner) = wrapped(&mut e, leg);
    ok(&mut e, json!({"cmd": "edit", "id": table}));

    replace(&mut e, &[inner], longer);
    ok(&mut e, json!({"cmd": "close"}));

    assert_span(span(&e, table), [0.0, 0.0, -0.2], [0.1, 0.1, 0.7]);
}

#[test]
fn a_part_in_a_group_inside_a_component_keeps_its_bottom() {
    let mut e = Engine::new();
    let (leg, _) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let (_, longer) = boxed(&mut e, "Long leg", 8.0, [0.1, 0.1, 0.9]);
    let (table, inner) = wrapped(&mut e, leg);
    ok(&mut e, json!({"cmd": "edit", "id": table}));
    grouped(&mut e, &[inner]);

    replace(&mut e, &[inner], longer);
    ok(&mut e, json!({"cmd": "close"}));

    assert_span(span(&e, table), [0.0, 0.0, 0.0], [0.1, 0.1, 0.9]);
}

#[test]
fn an_explicit_align_overrides_the_wall_rule() {
    for align in ["top", "bottom", "origin"] {
        let mut e = Engine::new();
        let (_, (_, door), (window, _)) = a_wall_with_a_door_and_a_window(&mut e);
        let was = span(&e, window);
        let origin = instance(&e, window).transform;

        ok(&mut e, json!({"cmd": "replace_component", "ids": [window], "component": door, "align": align}));

        let now = span(&e, window);
        match align {
            "top" => assert!((now.1.z - was.1.z).abs() < 1e-9 && ((now.0.y + now.1.y) - (was.0.y + was.1.y)).abs() < 1e-9),
            "bottom" => assert!((now.0.z - was.0.z).abs() < 1e-9, "{now:?} {was:?}"),
            _ => assert_eq!(instance(&e, window).transform, origin),
        }
    }
}

fn a_low_window_becomes_a_door(foot: f64) {
    let mut e = Engine::new();
    let g = id(&ok(&mut e, json!({"cmd": "wall", "points": [[0, 0, foot], [6, 0, foot]], "thickness": 0.2, "height": 2.7}))["group"]);
    let window = id(&ok(&mut e, json!({"cmd": "insert", "asset": "window", "at": [3, -0.1, foot + 0.3]}))["instance"]);
    assert!((span(&e, window).0.z - (foot + 0.3)).abs() < 1e-6, "{:?}", span(&e, window));

    ok(&mut e, json!({"cmd": "replace_component", "ids": [window], "asset": "door"}));

    let now = span(&e, window);
    assert!((now.0.z - foot).abs() < 1e-6, "{now:?}");
    assert!((now.1.z - (foot + 2.1)).abs() < 1e-6, "{now:?}");
    assert_eq!(instance(&e, window).transform.w_axis.y, -0.1);
    assert!(!wall_at(&e, g, 3.6, foot + 0.1));
    assert!(!wall_at(&e, g, 3.6, foot + 1.9));
    assert!(wall_at(&e, g, 3.6, foot + 2.4));
}

#[test]
fn a_door_from_a_low_window_stands_on_the_wall_foot_and_cuts() {
    a_low_window_becomes_a_door(0.0);
    a_low_window_becomes_a_door(1.0);
}

fn flip(e: &mut Engine, inst: u32) {
    ok(e, json!({"cmd": "flip", "ids": [inst], "axis": "z"}));
    assert!(instance(e, inst).transform.z_axis.z < 0.0);
}

#[test]
fn a_flipped_appliance_at_the_root_stays_on_the_floor() {
    let mut e = Engine::new();
    let a = id(&ok(&mut e, json!({"cmd": "insert", "asset": "fridge", "at": [2, 3, 0]}))["instance"]);
    flip(&mut e, a);
    let was = span(&e, a);
    assert!(was.0.z.abs() < 1e-6 && was.1.z > 1.7, "{was:?}");

    ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "asset": "range"}));

    let now = span(&e, a);
    assert!(now.0.z.abs() < 1e-6, "{now:?}");
}

#[test]
fn a_flipped_leg_inside_a_component_stays_under_the_top() {
    let parts = Parts::new("flipped-nested");
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Leg", 1.0, [0.05, 0.05, 0.7]);
    flip(&mut e, a);
    assert_span(span(&e, a), [1.0, 0.0, 0.0], [1.05, 0.05, 0.7]);
    let (outer, inner) = wrapped(&mut e, a);

    replace_file_inside(&mut e, outer, inner, &parts.top_centre_leg());

    assert_span(span(&e, outer), [1.01, 0.01, -0.02], [1.04, 0.04, 0.7]);
}

#[test]
fn explicit_top_and_bottom_mean_the_drawn_top_and_bottom_of_a_flipped_part() {
    for (align, lo, hi) in [("top", [1.01, 0.01, -0.02], [1.04, 0.04, 0.7]), ("bottom", [1.01, 0.01, 0.0], [1.04, 0.04, 0.72])] {
        let parts = Parts::new(&format!("flipped-{align}"));
        let mut e = Engine::new();
        let (a, _) = boxed(&mut e, "Leg", 1.0, [0.05, 0.05, 0.7]);
        flip(&mut e, a);

        ok(&mut e, json!({"cmd": "replace_component_file", "ids": [a], "path": parts.top_centre_leg(), "align": align}));

        assert_span(span(&e, a), lo, hi);
    }
}

#[test]
fn a_part_a_hair_past_lying_down_picks_the_same_face_on_both_sides() {
    let mut e = Engine::new();
    let (a, _) = boxed(&mut e, "Tall", 0.0, [0.1, 0.1, 2.0]);
    let (_, short) = boxed(&mut e, "Short", 8.0, [0.1, 0.1, 0.5]);
    e.model.instances.get_mut(&a).unwrap().transform = DMat4::from_rotation_y(90.00000004297184_f64.to_radians());

    ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "component": short, "align": "bottom"}));

    let now = span(&e, a);
    assert!(now.0.x.abs() < 1e-6 && (now.1.x - 0.5).abs() < 1e-6, "{now:?}");
}

fn swapped_for_a_part_that_turns_itself(flipped: bool, key: &str, degrees: &str) {
    for (align, bottom) in [("auto", 0.0), ("bottom", 0.0), ("top", 1.5)] {
        let mut e = Engine::new();
        let (a, _) = boxed(&mut e, "Tall", 0.0, [0.1, 0.1, 2.0]);
        let (_, short) = boxed(&mut e, "Short", 8.0, [0.1, 0.1, 0.5]);
        e.model.definitions.get_mut(&short).unwrap().attrs.insert(key.to_string(), degrees.to_string());
        if flipped {
            flip(&mut e, a);
        }
        assert!(span(&e, a).0.z.abs() < 1e-6);

        ok(&mut e, json!({"cmd": "replace_component", "ids": [a], "component": short, "align": align}));

        let now = span(&e, a);
        assert!((now.0.z - bottom).abs() < 1e-6 && (now.1.z - bottom - 0.5).abs() < 1e-6, "{align}: {now:?}");
    }
}

#[test]
fn a_new_part_that_turns_itself_over_is_anchored_as_it_is_drawn() {
    swapped_for_a_part_that_turns_itself(false, "rotx", "180");
}

#[test]
fn a_new_part_that_turns_itself_upright_from_a_flipped_one_is_anchored_as_it_is_drawn() {
    swapped_for_a_part_that_turns_itself(true, "rotz", "0");
}

fn cube(e: &mut Engine, name: &str, x: f64) -> (u32, u32) {
    boxed(e, name, x, [1.0, 1.0, 1.0])
}

fn copying_cube(e: &mut Engine) -> u32 {
    let (spare, def) = cube(e, "Row", 8.0);
    ok(e, json!({"cmd": "delete", "ids": [spare]}));
    let attrs = &mut e.model.definitions.get_mut(&def).unwrap().attrs;
    attrs.insert("copies".into(), "1".into());
    attrs.insert("spacing".into(), "2".into());
    def
}

#[test]
fn a_new_part_with_copies_is_lined_up_by_everything_it_draws() {
    let mut e = Engine::new();
    let (a, _) = cube(&mut e, "Cube", 0.0);
    let row = copying_cube(&mut e);

    replace(&mut e, &[a], row);

    assert_span(span(&e, a), [-1.0, 0.0, 0.0], [2.0, 1.0, 1.0]);
}

#[test]
fn an_old_part_with_copies_is_lined_up_by_everything_it_drew() {
    let mut e = Engine::new();
    let (a, _) = cube(&mut e, "Cube", 0.0);
    let (_, other) = cube(&mut e, "Other", 8.0);
    set(&mut e, a, json!({"copies": "1", "spacing": "2"}));
    assert_span(span(&e, a), [0.0, 0.0, 0.0], [3.0, 1.0, 1.0]);

    replace(&mut e, &[a], other);

    assert_span(span(&e, a), [1.0, 0.0, 0.0], [2.0, 1.0, 1.0]);
}

#[test]
fn a_part_with_copies_swapped_for_one_with_copies_stays_put() {
    let mut e = Engine::new();
    let (a, _) = cube(&mut e, "Cube", 0.0);
    let row = copying_cube(&mut e);
    set(&mut e, a, json!({"copies": "1", "spacing": "2"}));

    replace(&mut e, &[a], row);

    assert_span(span(&e, a), [0.0, 0.0, 0.0], [3.0, 1.0, 1.0]);
}

#[test]
fn copies_of_a_turned_and_stretched_part_are_taken_along_its_own_red_axis() {
    let mut e = Engine::new();
    let (a, _) = cube(&mut e, "Cube", 0.0);
    let (_, other) = cube(&mut e, "Other", 8.0);
    let row = copying_cube(&mut e);
    let turn = DQuat::from_rotation_z(std::f64::consts::FRAC_PI_2);
    e.model.instances.get_mut(&a).unwrap().transform = DMat4::from_scale_rotation_translation(DVec3::new(2.0, 1.0, 1.0), turn, DVec3::ZERO);
    set(&mut e, a, json!({"copies": "1", "spacing": "2"}));
    assert_span(span(&e, a), [-1.0, 0.0, 0.0], [0.0, 4.0, 1.0]);

    replace(&mut e, &[a], other);
    assert_span(span(&e, a), [-1.0, 1.0, 0.0], [0.0, 3.0, 1.0]);

    replace(&mut e, &[a], row);
    assert_span(span(&e, a), [-1.0, 0.0, 0.0], [0.0, 4.0, 1.0]);
}

fn drawers(e: &mut Engine) -> (u32, u32, u32, u32) {
    let (handle, short) = boxed(e, "Handle", 0.0, [0.1, 0.1, 0.1]);
    let (drawer, inner_handle) = wrapped(e, handle);
    let (desk, inner_drawer) = wrapped(e, drawer);
    e.model.instances.get_mut(&desk).unwrap().transform = DMat4::from_translation(DVec3::new(0.0, 0.0, 1.0));
    assert_eq!(e.model.definitions.len(), 3, "{short}");
    (desk, inner_drawer, inner_handle, short)
}

fn def_in(e: &Engine, component: u32, inst: u32) -> u32 {
    e.model.definitions[&component].model.instances[&inst].def
}

#[test]
fn a_handle_two_components_deep_keeps_its_top() {
    let mut e = Engine::new();
    let (desk, drawer, handle, _) = drawers(&mut e);
    let (_, long) = boxed(&mut e, "Long handle", 8.0, [0.1, 0.1, 0.3]);
    let desk_def = instance(&e, desk).def;
    let second = place(&mut e, desk_def, 3.0);
    let was = [span(&e, desk), span(&e, second)];

    ok(&mut e, json!({"cmd": "edit", "id": desk}));
    ok(&mut e, json!({"cmd": "edit", "id": drawer}));
    replace(&mut e, &[handle], long);
    ok(&mut e, json!({"cmd": "close", "all": true}));

    for (was, shown) in was.into_iter().zip([desk, second]) {
        let now = span(&e, shown);
        assert!((now.1.z - was.1.z).abs() < 1e-9, "{now:?} {was:?}");
        assert!((now.0.z - (was.0.z - 0.2)).abs() < 1e-9, "{now:?} {was:?}");
    }
}

fn make_unique_in_an_opened_component(levels: usize) {
    let mut e = Engine::new();
    let (desk, drawer, handle, short) = drawers(&mut e);
    let desk_def = instance(&e, desk).def;
    let drawer_def = def_in(&e, desk_def, drawer);
    let path = [desk, drawer];
    let (open, part, shared) = match levels {
        1 => (desk_def, drawer, drawer_def),
        _ => (drawer_def, handle, short),
    };
    place(&mut e, shared, 5.0);

    for id in &path[..levels] {
        ok(&mut e, json!({"cmd": "edit", "id": id}));
    }
    let r = ok(&mut e, json!({"cmd": "make_unique", "id": part}));
    ok(&mut e, json!({"cmd": "close", "all": true}));

    let copy = id(&r["component"]);
    assert_ne!(copy, shared, "{r}");
    assert_eq!(def_in(&e, open, part), copy);
    let outside = e.model.instances.values().filter(|i| i.def == shared).count();
    assert_eq!(outside, 1);
}

#[test]
fn make_unique_one_component_deep_counts_placements_in_the_whole_model() {
    make_unique_in_an_opened_component(1);
}

#[test]
fn make_unique_two_components_deep_counts_placements_in_the_whole_model() {
    make_unique_in_an_opened_component(2);
}

#[test]
fn a_door_from_a_low_window_inside_an_opened_component_stands_on_the_wall_foot_and_cuts() {
    let mut e = Engine::new();
    let g = id(&ok(&mut e, json!({"cmd": "wall", "points": [[0, 0, 0], [6, 0, 0]], "thickness": 0.2, "height": 2.7}))["group"]);
    let window = id(&ok(&mut e, json!({"cmd": "insert", "asset": "window", "at": [3, -0.1, 0.3]}))["instance"]);
    let made = ok(&mut e, json!({"cmd": "make_component", "ids": [g, window], "name": "Facade"}));
    let facade = id(&made["instance"]);
    let def = instance(&e, facade).def;
    let origin = instance(&e, facade).transform.w_axis.truncate();
    let inner = *e.model.definitions[&def].model.instances.keys().next().unwrap();

    ok(&mut e, json!({"cmd": "edit", "id": facade}));
    ok(&mut e, json!({"cmd": "replace_component", "ids": [inner], "asset": "door"}));
    ok(&mut e, json!({"cmd": "close"}));

    let model = &e.model.definitions[&def].model;
    let placed = &model.instances[&inner];
    let height = placed.transform.w_axis.z + origin.z;
    let open_at = |z: f64| {
        let p = DVec3::new(3.6, -0.1, z) - origin;
        !model.faces.keys().any(|&k| model.contains(k, p))
    };
    assert!(height.abs() < 1e-6, "{height}");
    assert!(open_at(0.1));
    assert!(open_at(1.9));
    assert!(!open_at(2.4));
}

#[test]
fn a_taller_door_inside_an_opened_component_stays_on_the_wall_foot() {
    let mut e = Engine::new();
    let (g, front) = wall(&mut e);
    let (short, _) = opening(&mut e, front, "door", 3.0, 0.9, 1.6, 0.0);
    let facade = id(&ok(&mut e, json!({"cmd": "make_component", "ids": [g, short], "name": "Facade"}))["instance"]);
    let def = instance(&e, facade).def;
    let inner = *e.model.definitions[&def].model.instances.keys().next().unwrap();

    ok(&mut e, json!({"cmd": "edit", "id": facade}));
    ok(&mut e, json!({"cmd": "replace_component", "ids": [inner], "asset": "door"}));
    ok(&mut e, json!({"cmd": "close"}));

    let placed = e.model.definitions[&def].model.instances[&inner].transform;
    let world = instance(&e, facade).transform * placed;
    assert!(world.w_axis.z.abs() < 1e-6, "{:?}", world.w_axis);
}

#[test]
fn replacing_stops_at_an_agents_time_limit_and_is_put_back() {
    let mut e = Engine::new();
    let (a, leg) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let b = place(&mut e, leg, 1.0);
    let (_, peg) = boxed(&mut e, "Peg", 8.0, [0.05, 0.05, 0.7]);
    let dir = std::env::temp_dir().join(format!("sc-replace-limit-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("Post.sketchcraft");
    let mut part = Engine::new();
    ok(&mut part, json!({"cmd": "rect", "from": [0, 0, 0], "to": [0.2, 0.2, 0]}));
    ok(&mut part, json!({"cmd": "save", "path": file}));
    let definitions = e.model.definitions.len();

    e.model.deadline = Some(std::time::Instant::now());
    let by_id = json!({"cmd": "replace_component", "ids": [a, b], "component": peg});
    let by_file = json!({"cmd": "replace_component_file", "ids": [a, b], "path": file});
    let agent = Caller::Mcp(Workspace::anywhere());
    for (caller, command) in [(agent.clone(), &by_id), (Caller::Plugin, &by_id), (agent, &by_file)] {
        let r = e.exec_json_as(&caller, &command.to_string());
        assert_eq!(r["ok"], false, "{command} -> {r}");
        assert!(r["error"].as_str().unwrap().contains("too long"), "{r}");
        assert_eq!((instance(&e, a).def, instance(&e, b).def), (leg, leg), "put back");
        assert_eq!(e.model.definitions.len(), definitions, "put back");
    }

    e.model.deadline = None;
    ok(&mut e, by_id);
    assert_eq!((instance(&e, a).def, instance(&e, b).def), (peg, peg));
    std::fs::remove_dir_all(&dir).ok();
}

fn attached_dimension(e: &mut Engine, from: DVec3, to: [f64; 3]) -> u32 {
    let anchor = e.model.anchors_at(from, 1e-6).into_iter().next().unwrap();
    assert!(!anchor.path.is_empty());
    ok(e, json!({"cmd": "dimension", "from": from.to_array(), "to": to, "offset": [0, -0.5, 0]}));
    if let Some(Annotation::Dimension { anchors, .. }) = e.model.annotations.last_mut() {
        anchors[0] = Some(anchor);
    }
    let sheet = ok(e, json!({"cmd": "sheet_add", "name": "Plan", "paper": "a3"}))["sheet"].clone();
    let points = json!([{"point": from.to_array()}, {"point": to}]);
    id(&ok(e, json!({"cmd": "sheet_dim", "sheet": sheet, "anchors": points, "mode": "aligned"}))["dimension"])
}

fn assert_still_measures(e: &Engine, sheet_dim: u32, path: &[u32], from: DVec3) {
    let Some(Annotation::Dimension { anchors, .. }) = e.model.annotations.last() else { panic!("no dimension") };
    let anchor = anchors[0].as_ref().expect("still attached");
    assert_eq!(anchor.path, path);
    assert_eq!(e.model.resolve_anchor(anchor), Some(from));

    let item = serde_json::to_value(&*e.model.sheet_items[&sheet_dim]).unwrap();
    let on_sheet: Anchor = serde_json::from_value(item["anchors"][0].clone()).unwrap();
    assert_eq!(on_sheet.path, path);
    assert_eq!(e.model.resolve_anchor(&on_sheet), Some(from));
}

#[test]
fn a_dimension_on_a_placement_still_measures_it_after_make_component() {
    let mut e = Engine::new();
    let (leg, _) = boxed(&mut e, "Leg", 0.0, [0.1, 0.1, 0.7]);
    let top = DVec3::new(0.0, 0.0, 0.7);
    let dim = attached_dimension(&mut e, top, [0.1, 0.0, 0.7]);

    let (holder, inner) = wrapped(&mut e, leg);

    assert_still_measures(&e, dim, &[holder, inner], top);
    ok(&mut e, json!({"cmd": "move", "ids": [holder], "by": [0, 0, 1]}));
    let Some(Annotation::Dimension { a, .. }) = e.model.annotations.last() else { panic!("no dimension") };
    assert!(a.distance(top + DVec3::Z) < 1e-9, "{a:?}");
}

#[test]
fn a_dimension_follows_a_placement_wrapped_two_components_deep() {
    let mut e = Engine::new();
    let (desk, drawer, handle, _) = drawers(&mut e);
    let top = DVec3::new(0.0, 0.0, 1.1);
    let dim = attached_dimension(&mut e, top, [0.1, 0.0, 1.1]);

    ok(&mut e, json!({"cmd": "edit", "id": desk}));
    ok(&mut e, json!({"cmd": "edit", "id": drawer}));
    let knob = id(&ok(&mut e, json!({"cmd": "make_component", "ids": [handle], "name": "Knob"}))["instance"]);
    ok(&mut e, json!({"cmd": "close", "all": true}));

    let desk_def = instance(&e, desk).def;
    let drawer_def = def_in(&e, desk_def, drawer);
    let knob_def = def_in(&e, drawer_def, knob);
    let moved = *e.model.definitions[&knob_def].model.instances.keys().next().unwrap();
    assert_still_measures(&e, dim, &[desk, drawer, knob, moved], top);
}
