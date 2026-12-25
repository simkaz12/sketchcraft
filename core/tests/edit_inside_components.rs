use serde_json::{json, Value};
use sketchcraft::Engine;

fn ok(e: &mut Engine, cmd: Value) -> Value {
    let r = e.exec_json(&cmd.to_string());
    assert_eq!(r["ok"], true, "{cmd}: {r}");
    r
}

fn refused(e: &mut Engine, cmd: Value) -> String {
    let r = e.exec_json(&cmd.to_string());
    assert_eq!(r["ok"], false, "{cmd}: {r}");
    r["error"].as_str().unwrap().to_string()
}

fn id(v: &Value) -> u32 {
    v.as_u64().unwrap() as u32
}

struct Desks {
    e: Engine,
    desk: u32,
    leg: u32,
    first: u32,
    second: u32,
    legs: [u32; 2],
}

fn square(e: &mut Engine, x: f64, y: f64, side: f64) -> Value {
    ok(e, json!({"cmd": "rect", "from": [x, y, 0], "to": [x + side, y + side, 0]}))["face"].clone()
}

fn desks() -> Desks {
    let mut e = Engine::new();
    let foot = square(&mut e, 0.0, 0.0, 1.0);
    let made = ok(&mut e, json!({"cmd": "make_component", "ids": [foot], "name": "Leg"}));
    let (leg, first_leg) = (id(&made["component"]), id(&made["instance"]));
    let second_leg = id(&ok(&mut e, json!({"cmd": "place", "component": leg, "at": [4, 0, 0]}))["instance"]);

    let top = square(&mut e, 0.0, 3.0, 2.0);
    let group = ok(&mut e, json!({"cmd": "group", "ids": [top, first_leg, second_leg], "name": "Desk"}))["group"].clone();
    let made = ok(&mut e, json!({"cmd": "make_component", "ids": [group], "name": "Desk"}));
    let (desk, first) = (id(&made["component"]), id(&made["instance"]));
    let second = id(&ok(&mut e, json!({"cmd": "place", "component": desk, "at": [20, 0, 0]}))["instance"]);

    let mut placed: Vec<(f64, u32)> = e.model.definitions[&desk].model.instances.iter().map(|(&k, i)| (i.transform.w_axis.x, k)).collect();
    placed.sort_by(|a, b| a.0.total_cmp(&b.0));

    Desks { legs: [placed[0].1, placed[1].1], e, desk, leg, first, second }
}

fn scene(e: &Engine) -> Value {
    sketchcraft::scene::build(&e.model, &e.open_path)
}

fn min_x(e: &Engine) -> f64 {
    e.model.world_faces().iter().flat_map(|f| f.outer.iter().map(|p| p.x)).fold(f64::MAX, f64::min)
}

fn shift_x(transform: &Value) -> f64 {
    transform[12].as_f64().unwrap()
}

#[test]
fn the_copy_that_was_opened_is_the_one_drawn() {
    let mut d = desks();
    let at_first = d.e.model.instances[&d.first].transform.w_axis.x;
    let at_second = d.e.model.instances[&d.second].transform.w_axis.x;
    assert_ne!(at_first, at_second);

    ok(&mut d.e, json!({"cmd": "edit", "id": d.second}));

    assert_eq!(shift_x(&scene(&d.e)["editTransform"]), at_second);
}

#[test]
fn a_leg_inside_a_desk_opens_and_an_edit_changes_every_desk() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.second}));
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[1]}));
    assert_eq!(d.e.ctx, Some(d.leg));

    let s = scene(&d.e);
    let desk_at = d.e.model.instances[&d.second].transform.w_axis.x;
    let leg_at = d.e.model.definitions[&d.desk].model.instances[&d.legs[1]].transform.w_axis.x;
    assert_eq!(shift_x(&s["editTransform"]), desk_at + leg_at);
    assert_eq!(s["editPath"].as_array().unwrap().len(), 2);

    let before = d.e.model.world_faces().len();
    ok(&mut d.e, json!({"cmd": "rect", "from": [0, 0, 1], "to": [1, 1, 1]}));
    assert_eq!(d.e.model.world_faces().len(), before + 4, "two legs in each of two desks");

    ok(&mut d.e, json!({"cmd": "close"}));
    assert_eq!(d.e.ctx, Some(d.desk));
    ok(&mut d.e, json!({"cmd": "close"}));
    assert_eq!(d.e.ctx, None);
}

#[test]
fn close_all_leaves_every_component_at_once() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));

    ok(&mut d.e, json!({"cmd": "close", "all": true}));

    assert_eq!(d.e.ctx, None);
    assert!(d.e.open_path.is_empty());
}

#[test]
fn only_what_is_placed_in_the_open_component_can_be_opened() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));

    let why = refused(&mut d.e, json!({"cmd": "edit", "id": d.second}));

    assert!(why.contains("not a group or component placement"), "{why}");
    assert_eq!(d.e.open_path, vec![d.first]);
}

#[test]
fn a_group_inside_an_open_component_opens_and_close_steps_out_of_it_first() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    let group = ok(&mut d.e, json!({"cmd": "group", "ids": [d.legs[0]]}))["group"].clone();

    ok(&mut d.e, json!({"cmd": "edit", "id": group}));
    assert_eq!(scene(&d.e)["inside"]["activeGroup"], group);
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));
    ok(&mut d.e, json!({"cmd": "close"}));
    assert_eq!(scene(&d.e)["inside"]["activeGroup"], group);

    ok(&mut d.e, json!({"cmd": "close"}));
    assert_eq!(d.e.ctx, Some(d.desk));
    assert_eq!(scene(&d.e)["inside"]["activeGroup"], Value::Null);
}

#[test]
fn the_scene_lists_the_parts_where_they_are_and_keeps_their_ids_apart() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.second}));
    let s = scene(&d.e);
    let desk_at = d.e.model.instances[&d.second].transform.w_axis.x;

    let parts = s["inside"]["instances"].as_array().unwrap();
    assert_eq!(parts.iter().map(|i| id(&i["id"])).collect::<Vec<_>>().len(), 2);
    assert_eq!(shift_x(&parts[0]["transform"]), desk_at + d.e.model.definitions[&d.desk].model.instances[&id(&parts[0]["id"])].transform.w_axis.x);

    let owners: std::collections::BTreeSet<u32> = s["insideTriOwner"].as_array().unwrap().iter().map(id).collect();
    assert_eq!(owners, d.legs.iter().copied().collect());

    let own_faces: std::collections::BTreeSet<u32> = s["editTriFace"].as_array().unwrap().iter().map(id).collect();
    let listed: std::collections::BTreeSet<u32> = s["faces"].as_array().unwrap().iter().map(|f| id(&f["id"])).collect();
    assert_eq!(own_faces, listed);

    let roots: Vec<u32> = s["instances"].as_array().unwrap().iter().map(|i| id(&i["id"])).collect();
    assert_eq!(roots, vec![d.first, d.second]);
}

#[test]
fn hide_move_delete_and_explode_work_on_a_part() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    let [a, b] = d.legs;

    ok(&mut d.e, json!({"cmd": "hide", "ids": [a]}));
    ok(&mut d.e, json!({"cmd": "move", "ids": [b], "by": [0, 0, 2]}));
    let parts = &d.e.model.definitions[&d.desk].model.instances;
    assert!(parts[&a].hidden);
    assert_eq!(parts[&b].transform.w_axis.z, 2.0);

    ok(&mut d.e, json!({"cmd": "delete", "ids": [a]}));
    let group = id(&ok(&mut d.e, json!({"cmd": "explode", "id": b}))["group"]);
    let desk = &d.e.model.definitions[&d.desk].model;
    assert!(desk.instances.is_empty());
    assert!(desk.faces.values().any(|f| f.group == Some(group)));
    assert!(desk.definitions.is_empty());
}

#[test]
fn explode_keeps_the_parts_placed_inside() {
    let mut d = desks();
    let before = d.e.model.world_faces().len();

    let group = id(&ok(&mut d.e, json!({"cmd": "explode", "id": d.second}))["group"]);

    let parts: Vec<_> = d.e.model.instances.values().filter(|i| i.parent == Some(group)).collect();
    assert_eq!(parts.len(), 2);
    assert!(parts.iter().all(|i| i.def == d.leg && i.name == "Leg"));
    assert_eq!(d.e.model.world_faces().len(), before);
}

#[test]
fn explode_in_an_open_component_keeps_the_parts_of_a_part() {
    let mut d = desks();
    let shelf = square(&mut d.e, 40.0, 0.0, 6.0);
    let case = ok(&mut d.e, json!({"cmd": "group", "ids": [shelf, d.first], "name": "Case"}))["group"].clone();
    let case = id(&ok(&mut d.e, json!({"cmd": "make_component", "ids": [case], "name": "Case"}))["instance"]);
    ok(&mut d.e, json!({"cmd": "edit", "id": case}));
    let desk = scene(&d.e)["inside"]["instances"][0]["id"].clone();
    let before = d.e.model.world_faces().len();

    let group = ok(&mut d.e, json!({"cmd": "explode", "id": desk}))["group"].clone();

    let parts = scene(&d.e)["inside"]["instances"].as_array().unwrap().clone();
    assert_eq!(parts.len(), 2);
    assert!(parts.iter().all(|i| i["parent"] == group));
    assert_eq!(d.e.model.world_faces().len(), before);
}

#[test]
fn a_component_placed_while_one_is_open_goes_inside_it() {
    let mut d = desks();
    let knob = square(&mut d.e, 50.0, 0.0, 0.5);
    let knob = ok(&mut d.e, json!({"cmd": "make_component", "ids": [knob], "name": "Knob"}))["component"].clone();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.second}));
    let roots = d.e.model.instances.len();

    let placed = id(&ok(&mut d.e, json!({"cmd": "place", "component": knob, "at": [30, 1, 0]}))["instance"]);

    let desk_at = d.e.model.instances[&d.second].transform.w_axis.x;
    assert_eq!(d.e.model.instances.len(), roots);
    assert_eq!(d.e.model.definitions[&d.desk].model.instances[&placed].transform.w_axis.x, 30.0 - desk_at);
    let shown = scene(&d.e)["inside"]["instances"].as_array().unwrap().clone();
    assert!(shown.iter().any(|i| id(&i["id"]) == placed && shift_x(&i["transform"]) == 30.0));

    let why = refused(&mut d.e, json!({"cmd": "place", "component": d.desk, "at": [0, 0, 0]}));
    assert!(why.contains("inside itself"), "{why}");
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));
    let why = refused(&mut d.e, json!({"cmd": "place", "component": d.desk, "at": [0, 0, 0]}));
    assert!(why.contains("inside itself"), "{why}");
}

#[test]
fn a_library_file_inserted_while_a_component_is_open_goes_inside_it() {
    let dir = std::env::temp_dir().join(format!("sc-inside-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut part = Engine::new();
    square(&mut part, 0.0, 0.0, 1.0);
    let file = dir.join("peg.sketchcraft");
    ok(&mut part, json!({"cmd": "save", "path": file}));
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    let desk_at = d.e.model.instances[&d.first].transform.w_axis.x;

    let r = ok(&mut d.e, json!({"cmd": "insert_file", "path": file, "at": [8, 0, 0]}));

    let (instance, component) = (id(&r["instance"]), id(&r["component"]));
    assert!(d.e.model.definitions.contains_key(&component));
    assert_eq!(d.e.model.definitions[&d.desk].model.instances[&instance].transform.w_axis.x, 8.0 - desk_at);
    ok(&mut d.e, json!({"cmd": "close"}));
    ok(&mut d.e, json!({"cmd": "info"}));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_vertex_paint_reaches_a_part_of_the_open_component() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));

    ok(&mut d.e, json!({"cmd": "vertex_paint", "entity": d.legs[0], "color": [1.0, 0.0, 0.0], "points": [[0, 0, 0]], "radius": 50}));
    let colors = ok(&mut d.e, json!({"cmd": "vertex_colors", "faces": [d.legs[0]]}));

    assert_eq!(colors["colors"].as_object().unwrap().len(), 1);
    assert!(d.e.model.definitions[&d.leg].model.faces.values().any(|f| f.vcol.is_some()));
}

#[test]
fn components_are_listed_while_one_is_open() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));

    let listed = ok(&mut d.e, json!({"cmd": "components"}));

    assert_eq!(listed["components"].as_array().unwrap().len(), 2);
}

#[test]
fn undo_and_redo_keep_the_open_path_while_it_still_leads_somewhere() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.second}));
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));
    let faces = d.e.model.world_faces().len();
    ok(&mut d.e, json!({"cmd": "rect", "from": [0, 0, 1], "to": [1, 1, 1]}));

    ok(&mut d.e, json!({"cmd": "undo"}));
    assert_eq!(d.e.open_path, vec![d.second, d.legs[0]]);
    assert_eq!(d.e.model.world_faces().len(), faces);
    ok(&mut d.e, json!({"cmd": "redo"}));
    assert_eq!(d.e.open_path, vec![d.second, d.legs[0]]);
    ok(&mut d.e, json!({"cmd": "undo"}));

    ok(&mut d.e, json!({"cmd": "undo"}));
    assert_eq!(d.e.open_path, Vec::<u32>::new(), "the second desk's placement is undone");
    assert_eq!(d.e.ctx, None);
}

#[test]
fn saving_while_nested_writes_each_definition_once() {
    let dir = std::env::temp_dir().join(format!("sc-nested-save-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));
    let file = dir.join("desk.sketchcraft");

    ok(&mut d.e, json!({"cmd": "save", "path": file}));
    assert_eq!(d.e.open_path, vec![d.first, d.legs[0]]);

    let mut read = Engine::new();
    ok(&mut read, json!({"cmd": "open", "path": file}));
    assert_eq!(read.model.definitions.len(), 2);
    assert!(read.model.definitions.values().all(|x| x.model.definitions.is_empty()));
    std::fs::remove_dir_all(&dir).ok();
}

fn faces_in_file(path: &std::path::Path) -> (usize, usize) {
    let mut read = Engine::new();
    ok(&mut read, json!({"cmd": "open", "path": path}));
    let parts = read.model.definitions.values().map(|d| d.model.faces.len()).sum();
    (read.model.faces.len(), parts)
}

fn scratch(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("sc-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn saving_the_open_component_to_the_library_keeps_its_geometry() {
    let dir = scratch("library-open");
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));

    let saved = ok(&mut d.e, json!({"cmd": "save_to_library", "component": d.desk, "dir": dir}));

    assert_eq!(faces_in_file(std::path::Path::new(saved["path"].as_str().unwrap())), (1, 1));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn saving_a_component_to_the_library_while_a_part_of_it_is_open_keeps_the_part() {
    let dir = scratch("library-part");
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));

    let saved = ok(&mut d.e, json!({"cmd": "save_to_library", "component": d.desk, "dir": dir}));

    assert_eq!(faces_in_file(std::path::Path::new(saved["path"].as_str().unwrap())), (1, 1));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_thumbnail_of_the_open_component_shows_it() {
    let mut d = desks();
    let shot = json!({"cmd": "thumbnail", "component": d.desk, "size": 64});
    let closed = ok(&mut d.e, shot.clone());
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));

    let open = ok(&mut d.e, shot);

    assert_eq!(open, closed);
}

fn open_model(e: &Engine) -> &std::sync::Arc<sketchcraft::model::Model> {
    &e.model.definitions[&e.ctx.unwrap()].model
}

#[test]
fn reading_while_a_component_is_open_copies_nothing() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    square(&mut d.e, 30.0, 0.0, 1.0);

    for read in ["info", "entities", "components"] {
        let held = std::sync::Arc::as_ptr(open_model(&d.e));

        ok(&mut d.e, json!({"cmd": read}));

        assert_eq!(std::sync::Arc::as_ptr(open_model(&d.e)), held, "{read}");
    }
}

#[test]
fn the_open_component_is_counted_once_against_the_limits() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    let whole = d.e.model.entity_count();
    let own = d.e.model.definitions[&d.desk].model.entity_count();
    let parts = d.e.model.definitions[&d.leg].model.entity_count();

    let lent = sketchcraft::editing::lend(&mut d.e.model, d.desk).unwrap();
    let counted = d.e.model.definitions[&d.desk].model.entity_count();
    sketchcraft::editing::give_back(&mut d.e.model, lent);

    assert_eq!(counted, own + parts);
    assert_eq!(d.e.model.entity_count(), whole);
}

#[test]
fn restoring_a_model_closes_every_open_component() {
    let mut d = desks();
    let backup = d.e.model.clone();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));

    d.e.replace_model(backup).unwrap();
    let info = ok(&mut d.e, json!({"cmd": "info"}));

    assert_eq!(info["editing"], Value::Null);
    assert_eq!(d.e.ctx, None);
    assert!(d.e.open_path.is_empty());
}

#[test]
fn new_and_open_close_every_open_component() {
    let dir = scratch("replaced");
    let file = dir.join("desk.sketchcraft");
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "save", "path": file}));
    for replace in [json!({"cmd": "new"}), json!({"cmd": "open", "path": file})] {
        ok(&mut d.e, json!({"cmd": "open", "path": file}));
        ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
        ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));

        ok(&mut d.e, replace);

        assert_eq!(d.e.ctx, None);
        assert!(d.e.open_path.is_empty());
    }
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn inserting_the_asset_that_is_open_is_refused_as_itself() {
    let mut e = Engine::new();
    let made = ok(&mut e, json!({"cmd": "insert", "asset": "bench", "at": [0, 0, 0]}));
    ok(&mut e, json!({"cmd": "edit", "id": made["instance"]}));

    let why = refused(&mut e, json!({"cmd": "insert", "asset": "bench", "at": [5, 0, 0]}));

    assert!(why.contains("inside itself"), "{why}");
    assert_eq!(e.model.definitions.len(), 1);
}

fn renumber_component(e: &mut Engine, from: u32, to: u32) {
    assert!(!e.model.definitions.contains_key(&to), "{to} is taken");
    let definition = e.model.definitions.remove(&from).unwrap();
    e.model.definitions.insert(to, definition);
    for instance in e.model.instances.values_mut().filter(|i| i.def == from) {
        instance.def = to;
    }
    e.model.next_id = e.model.next_id.max(to);
}

fn component(e: &mut Engine, face: Value, name: &str) -> (u32, u32) {
    let made = ok(e, json!({"cmd": "make_component", "ids": [face], "name": name}));
    (id(&made["component"]), id(&made["instance"]))
}

#[test]
fn simplifying_a_face_leaves_the_component_with_the_same_number_alone() {
    let mut e = Engine::new();
    let side = square(&mut e, 0.0, 0.0, 4.0);
    let (crate_def, crate_at) = component(&mut e, side, "Crate");
    let disc = ok(&mut e, json!({"cmd": "circle", "center": [20, 0, 0], "radius": 2, "segments": 48}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": disc, "distance": 3}));
    let all: Vec<u32> = e.model.faces.keys().copied().collect();
    let globe = id(&ok(&mut e, json!({"cmd": "make_component", "ids": all, "name": "Globe"}))["component"]);
    let face = *e.model.definitions[&crate_def].model.faces.keys().next().unwrap();
    renumber_component(&mut e, globe, face);
    let before = e.model.definitions[&face].model.faces.len();
    ok(&mut e, json!({"cmd": "edit", "id": crate_at}));

    let report = ok(&mut e, json!({"cmd": "decimate", "ids": [face], "ratio": 0.2}));

    assert_eq!(report["definitions"].as_array().map_or(0, Vec::len), 0, "{report}");
    assert_eq!(e.model.definitions[&face].model.faces.len(), before);
}

#[test]
fn simplifying_an_edge_is_refused_even_when_a_component_has_the_same_number() {
    let mut e = Engine::new();
    let side = square(&mut e, 0.0, 0.0, 4.0);
    let (crate_def, crate_at) = component(&mut e, side, "Crate");
    let disc = ok(&mut e, json!({"cmd": "circle", "center": [20, 0, 0], "radius": 2, "segments": 48}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": disc, "distance": 3}));
    let all: Vec<u32> = e.model.faces.keys().copied().collect();
    let globe = id(&ok(&mut e, json!({"cmd": "make_component", "ids": all, "name": "Globe"}))["component"]);
    let inner = &e.model.definitions[&crate_def].model;
    let edge = *inner.edges.keys().find(|k| !inner.faces.contains_key(k) && !e.model.definitions.contains_key(k)).unwrap();
    renumber_component(&mut e, globe, edge);
    let before = e.model.definitions[&edge].model.faces.len();
    ok(&mut e, json!({"cmd": "edit", "id": crate_at}));

    let why = refused(&mut e, json!({"cmd": "decimate", "ids": [edge], "ratio": 0.2}));

    assert!(why.contains("is not a group, component, placed component or face"), "{why}");
    assert_eq!(e.model.definitions[&edge].model.faces.len(), before);
}

#[test]
fn simplifying_the_open_component_or_one_that_holds_it_is_refused() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    let why = refused(&mut d.e, json!({"cmd": "decimate", "ids": [d.desk], "ratio": 0.5}));
    assert!(why.contains("close the component first"), "{why}");

    ok(&mut d.e, json!({"cmd": "edit", "id": d.legs[0]}));
    for component in [d.leg, d.desk] {
        for dry_run in [false, true] {
            let why = refused(&mut d.e, json!({"cmd": "decimate", "ids": [component], "ratio": 0.5, "dry_run": dry_run}));
            assert!(why.contains("close the component first"), "{why}");
        }
    }
}

fn painted(model: &sketchcraft::model::Model) -> usize {
    model.faces.values().filter(|f| f.material.as_deref() == Some("red")).count()
}

fn red_everywhere() -> (Engine, u32, u32) {
    let mut e = Engine::new();
    let faces = [square(&mut e, 0.0, 0.0, 1.0), square(&mut e, 5.0, 0.0, 1.0), square(&mut e, 10.0, 0.0, 1.0)];
    ok(&mut e, json!({"cmd": "material", "name": "red", "color": [1.0, 0.0, 0.0]}));
    ok(&mut e, json!({"cmd": "paint", "ids": faces, "material": "red"}));
    let (x, _) = component(&mut e, faces[1].clone(), "X");
    let (c, c_at) = component(&mut e, faces[2].clone(), "C");
    ok(&mut e, json!({"cmd": "edit", "id": c_at}));
    (e, x, c)
}

#[test]
fn deleting_a_material_while_a_component_is_open_changes_only_that_component() {
    let (mut e, x, c) = red_everywhere();

    ok(&mut e, json!({"cmd": "delete_material", "name": "red"}));

    assert_eq!(painted(&e.model.definitions[&c].model), 0);
    assert_eq!(painted(&e.model.definitions[&x].model), 1);
    assert_eq!(painted(&e.model), 1);
    assert!(e.model.materials.contains_key("red"));
}

#[test]
fn purging_materials_while_a_component_is_open_looks_only_at_that_component() {
    let (mut e, x, c) = red_everywhere();
    let own: Vec<u32> = e.model.definitions[&c].model.faces.keys().copied().collect();
    ok(&mut e, json!({"cmd": "paint", "ids": own, "color": [0.0, 0.0, 1.0]}));

    ok(&mut e, json!({"cmd": "purge_materials"}));

    assert!(!e.model.definitions[&c].model.materials.contains_key("red"));
    assert_eq!(painted(&e.model.definitions[&x].model), 1);
    assert!(e.model.materials.contains_key("red"));
}

#[test]
fn a_group_in_an_open_component_wins_over_the_component_with_the_same_number() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    let group = id(&ok(&mut d.e, json!({"cmd": "group", "ids": [d.legs[0]], "name": "Pair"}))["group"]);
    ok(&mut d.e, json!({"cmd": "close"}));
    let peg = square(&mut d.e, 60.0, 0.0, 1.0);
    let (other, _) = component(&mut d.e, peg, "Other");
    renumber_component(&mut d.e, other, group);
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    ok(&mut d.e, json!({"cmd": "lock", "ids": [group], "locked": true}));

    let why = refused(&mut d.e, json!({"cmd": "rename", "id": group, "name": "Mine"}));
    assert!(why.contains("locked"), "{why}");
    ok(&mut d.e, json!({"cmd": "lock", "ids": [group], "locked": false}));
    ok(&mut d.e, json!({"cmd": "rename", "id": group, "name": "Mine"}));
    refused(&mut d.e, json!({"cmd": "set_attrs", "id": group, "attrs": {"a": "1"}}));
    refused(&mut d.e, json!({"cmd": "component_face_me", "id": group, "on": true}));
    refused(&mut d.e, json!({"cmd": "component_cuts", "id": group, "cuts": true}));

    assert_eq!(d.e.model.definitions[&d.desk].model.groups[&group].name, "Mine");
    let other = &d.e.model.definitions[&group];
    assert_eq!(other.name, "Other");
    assert!(other.attrs.is_empty() && !other.face_me && !other.cuts);
}

#[test]
fn deform_in_an_open_component_leaves_placements_outside_it_alone() {
    for nested_outside in [false, true] {
        let mut d = desks();
        ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
        ok(&mut d.e, json!({"cmd": "delete", "ids": [d.legs[1]]}));
        ok(&mut d.e, json!({"cmd": "close"}));
        let stray = id(&ok(&mut d.e, json!({"cmd": "place", "component": d.leg, "at": [40, 0, 0]}))["instance"]);
        if nested_outside {
            let shelf = square(&mut d.e, 60.0, 0.0, 6.0);
            let group = ok(&mut d.e, json!({"cmd": "group", "ids": [shelf, stray]}))["group"].clone();
            ok(&mut d.e, json!({"cmd": "make_component", "ids": [group], "name": "Case"}));
        }
        let before = d.e.model.definitions[&d.leg].model.clone();

        ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
        ok(&mut d.e, json!({"cmd": "deform", "ids": [d.legs[0]], "kind": "taper", "axis": "x", "factor": 0.5}));

        let own = d.e.model.definitions[&d.desk].model.instances[&d.legs[0]].def;
        assert_ne!(own, d.leg, "nested outside: {nested_outside}");
        assert_eq!(json!(d.e.model.definitions[&d.leg].model.vertices), json!(before.vertices));
        assert_ne!(json!(d.e.model.definitions[&own].model.vertices), json!(before.vertices));
    }
}

#[test]
fn deform_in_an_open_component_copies_nothing_for_a_part_placed_once() {
    let mut d = desks();
    ok(&mut d.e, json!({"cmd": "edit", "id": d.first}));
    ok(&mut d.e, json!({"cmd": "delete", "ids": [d.legs[1]]}));
    let definitions = ok(&mut d.e, json!({"cmd": "components"}))["components"].as_array().unwrap().len();

    ok(&mut d.e, json!({"cmd": "deform", "ids": [d.legs[0]], "kind": "taper", "axis": "x", "factor": 0.5}));

    assert_eq!(d.e.model.definitions[&d.desk].model.instances[&d.legs[0]].def, d.leg);
    assert_eq!(d.e.model.definitions.len(), definitions);
}

#[test]
fn a_copy_scaled_to_nothing_says_why_it_does_not_open() {
    let mut e = Engine::new();
    let f = ok(&mut e, json!({"cmd": "rect", "from": [0, 0, 0], "to": [1, 1, 0]}))["face"].clone();
    let i = ok(&mut e, json!({"cmd": "make_component", "ids": [f], "name": "Flat"}))["instance"].as_u64().unwrap();
    e.model.instances.get_mut(&(i as _)).unwrap().transform = glam::DMat4::from_scale(glam::DVec3::ZERO);
    let r = e.exec_json(&json!({"cmd": "edit", "id": i}).to_string());
    assert!(r["ok"] == false && r["error"].as_str().unwrap().contains("scaled to nothing"), "{r}");
}

fn solid(e: &mut Engine, from: [f64; 3], to: [f64; 2], height: f64) -> Vec<u32> {
    let before: Vec<u32> = e.model.faces.keys().copied().collect();
    let face = ok(e, json!({"cmd": "rect", "from": from, "to": [to[0], to[1], from[2]]}))["face"].clone();
    ok(e, json!({"cmd": "pushpull", "face": face, "distance": height, "toward": [0, 0, 1]}));
    e.model.faces.keys().copied().filter(|f| !before.contains(f)).collect()
}

fn bounds_below(e: &Engine, z: f64) -> ([f64; 3], [f64; 3]) {
    let faces = e.model.world_faces();
    let below = faces.iter().filter(|f| f.outer.iter().any(|p| p.z < z - 1e-6));
    let points = below.flat_map(|f| f.outer.iter().copied());
    let (low, high) = points.fold(([f64::MAX; 3], [f64::MIN; 3]), |(low, high), p| {
        let p = p.to_array();
        (std::array::from_fn(|k| low[k].min(p[k])), std::array::from_fn(|k| high[k].max(p[k])))
    });
    (low, high)
}

#[test]
fn sizes_and_positions_two_components_deep_go_through_both_placements() {
    let mut e = Engine::new();
    let post = solid(&mut e, [0.0, 0.0, 0.0], [0.1, 0.2], 1.0);
    let leg = ok(&mut e, json!({"cmd": "make_component", "ids": post, "name": "Leg"}))["instance"].clone();
    let slab = solid(&mut e, [-0.5, -0.5, 1.0], [1.0, 1.0], 0.1);
    let slab = ok(&mut e, json!({"cmd": "group", "ids": slab, "name": "Slab"}))["group"].clone();
    let both = ok(&mut e, json!({"cmd": "group", "ids": [leg, slab], "name": "Frame"}))["group"].clone();
    let frame = ok(&mut e, json!({"cmd": "make_component", "ids": [both], "name": "Frame"}))["instance"].clone();
    let plate = ok(&mut e, json!({"cmd": "rect", "from": [-0.5, -0.5, 2], "to": [0.5, 0.5, 2]}))["face"].clone();
    let holder = ok(&mut e, json!({"cmd": "group", "ids": [plate, frame], "name": "Desk"}))["group"].clone();
    let desk = ok(&mut e, json!({"cmd": "make_component", "ids": [holder], "name": "Desk"}))["instance"].clone();
    ok(&mut e, json!({"cmd": "rotate", "ids": [desk], "center": [0, 0, 0], "angle": 90}));
    ok(&mut e, json!({"cmd": "move", "ids": [desk], "by": [10, 0, 2]}));

    ok(&mut e, json!({"cmd": "edit", "id": desk}));
    let desk_parts = &e.model.definitions[&e.ctx.unwrap()].model;
    let frame = *desk_parts.instances.keys().next().unwrap();
    ok(&mut e, json!({"cmd": "move", "ids": [frame], "by": [3, 0, 0]}));
    ok(&mut e, json!({"cmd": "edit", "id": frame}));
    assert_eq!(e.open_path.len(), 2);
    let leg = *e.model.definitions[&e.ctx.unwrap()].model.instances.keys().next().unwrap();
    let (before_low, before_high) = bounds_below(&e, 3.0);

    ok(&mut e, json!({"cmd": "scale", "ids": [leg], "to": {"axis": 2, "size": 0.5}, "keep_contact": true}));
    let (low, high) = bounds_below(&e, 3.0);
    assert!((high[2] - 3.0).abs() < 1e-9 && (low[2] - 2.5).abs() < 1e-9, "{low:?} {high:?}");
    assert!((low[0] - before_low[0]).abs() < 1e-9 && (high[1] - before_high[1]).abs() < 1e-9, "{low:?} {high:?}");
    let size = ok(&mut e, json!({"cmd": "options", "id": leg}))["size"].clone();
    assert!((size[2].as_f64().unwrap() - 0.5).abs() < 1e-9, "{size}");

    ok(&mut e, json!({"cmd": "move", "ids": [leg], "to": {"axis": 0, "value": 20.0}}));
    let (moved_low, _) = bounds_below(&e, 3.0);
    assert!((moved_low[0] - 20.0).abs() < 1e-9, "{moved_low:?}");
    assert!((moved_low[1] - low[1]).abs() < 1e-9 && (moved_low[2] - low[2]).abs() < 1e-9, "{moved_low:?}");

    let again = ok(&mut e, json!({"cmd": "move", "ids": [leg], "to": {"axis": 0, "value": 20.0}}));
    assert_eq!(again["unchanged"], true, "{again}");
}

