use serde_json::{json, Value};
use sketchcraft::Engine;
use std::path::PathBuf;

fn ok(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("sc-shared-{name}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn square(e: &mut Engine, x: f64) -> Value {
    ok(e, json!({"cmd": "rect", "from": [x, 0, 0], "to": [x + 1.0, 1, 0]}))["face"].clone()
}

fn save(e: &mut Engine, dir: &std::path::Path, name: &str) -> String {
    let path = dir.join(format!("{name}.sketchcraft")).to_str().unwrap().to_string();
    ok(e, json!({"cmd": "save", "path": path}));
    path
}

fn insert(e: &mut Engine, path: &str, x: f64) -> (u32, u32) {
    let r = ok(e, json!({"cmd": "insert_file", "path": path, "at": [x, 0, 0]}));
    (r["instance"].as_u64().unwrap() as u32, r["component"].as_u64().unwrap() as u32)
}

fn part_file(dir: &std::path::Path, name: &str) -> String {
    let mut e = Engine::new();
    square(&mut e, 0.0);
    save(&mut e, dir, name)
}

fn furniture_file(dir: &std::path::Path, name: &str, part: &str, x: f64) -> String {
    let mut e = Engine::new();
    insert(&mut e, part, 0.0);
    square(&mut e, x);
    save(&mut e, dir, name)
}

fn edited_furniture_file(dir: &std::path::Path, name: &str, part: &str) -> String {
    let mut e = Engine::new();
    let (part_inst, _) = insert(&mut e, part, 0.0);
    ok(&mut e, json!({"cmd": "edit", "id": part_inst}));
    square(&mut e, 2.0);
    ok(&mut e, json!({"cmd": "close"}));
    square(&mut e, 4.0);
    save(&mut e, dir, name)
}

fn import(e: &mut Engine, path: &str, x: f64) -> u32 {
    let r = ok(e, json!({"cmd": "import_sketchcraft", "path": path, "at": [x, 0, 0]}));
    r["component"].as_u64().unwrap() as u32
}

fn faces_of(e: &Engine, def: u32) -> usize {
    e.model.definitions[&def].model.faces.len()
}

fn named(e: &Engine, name: &str) -> Vec<u32> {
    e.model.definitions.iter().filter(|(_, d)| d.name == name).map(|(&id, _)| id).collect()
}

fn parts_of(e: &Engine, def: u32) -> Vec<u32> {
    e.model.definitions[&def].model.instances.values().map(|i| i.def).collect()
}

#[test]
fn two_files_with_the_same_leg_share_one_definition_and_an_edited_leg_stays_shared() {
    let dir = scratch("two");
    let leg = part_file(&dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);
    let ret = furniture_file(&dir, "return", &leg, 5.0);

    let mut e = Engine::new();
    let (_, desk_def) = insert(&mut e, &desk, 0.0);
    let (_, return_def) = insert(&mut e, &ret, 10.0);

    let legs = named(&e, "leg");
    assert_eq!(legs.len(), 1, "one leg definition, not one per file");
    assert_eq!(parts_of(&e, desk_def), legs);
    assert_eq!(parts_of(&e, return_def), legs);

    let (leg_inst, leg_def) = insert(&mut e, &leg, 20.0);
    assert_eq!(leg_def, legs[0], "inserting the leg itself reuses the nested one");
    ok(&mut e, json!({"cmd": "edit", "id": leg_inst}));
    square(&mut e, 2.0);
    ok(&mut e, json!({"cmd": "close"}));
    assert_eq!(e.model.definitions[&leg_def].model.faces.len(), 2);
    assert_eq!(parts_of(&e, desk_def), [leg_def]);
    assert_eq!(parts_of(&e, return_def), [leg_def]);
}

#[test]
fn an_edited_leg_is_reused_by_a_later_insert_but_not_by_a_file_that_carries_the_original() {
    let dir = scratch("edited");
    let leg = part_file(&dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);
    let ret = furniture_file(&dir, "return", &leg, 5.0);

    let mut e = Engine::new();
    let (leg_inst, leg_def) = insert(&mut e, &leg, 0.0);
    ok(&mut e, json!({"cmd": "edit", "id": leg_inst}));
    square(&mut e, 2.0);
    ok(&mut e, json!({"cmd": "close"}));

    let (_, desk_def) = insert(&mut e, &desk, 10.0);
    let return_def = import(&mut e, &ret, 20.0);
    let (_, again) = insert(&mut e, &leg, 30.0);

    assert_eq!(again, leg_def);
    assert_eq!(faces_of(&e, leg_def), 2, "the edit is kept");
    let original = parts_of(&e, desk_def);
    assert_ne!(original, [leg_def]);
    assert_eq!(parts_of(&e, return_def), original);
    assert_eq!(faces_of(&e, original[0]), 1);
    assert_eq!(named(&e, "leg").len(), 2);
}

#[test]
fn a_desk_with_an_edited_leg_keeps_it_beside_the_unedited_leg() {
    let dir = scratch("desk-edited");
    let leg = part_file(&dir, "leg");
    let desk = edited_furniture_file(&dir, "desk", &leg);

    let mut e = Engine::new();
    let (_, leg_def) = insert(&mut e, &leg, 0.0);
    let desk_def = import(&mut e, &desk, 10.0);

    assert_eq!(named(&e, "leg").len(), 2);
    assert_eq!(faces_of(&e, leg_def), 1);
    let own = parts_of(&e, desk_def);
    assert_ne!(own, [leg_def]);
    assert_eq!(faces_of(&e, own[0]), 2);
}

#[test]
fn a_desk_with_the_original_leg_leaves_the_edited_leg_alone() {
    let dir = scratch("model-edited");
    let leg = part_file(&dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);

    let mut e = Engine::new();
    let (leg_inst, leg_def) = insert(&mut e, &leg, 0.0);
    ok(&mut e, json!({"cmd": "edit", "id": leg_inst}));
    square(&mut e, 2.0);
    ok(&mut e, json!({"cmd": "close"}));
    let desk_def = import(&mut e, &desk, 10.0);

    assert_eq!(named(&e, "leg").len(), 2);
    assert_eq!(faces_of(&e, leg_def), 2);
    let own = parts_of(&e, desk_def);
    assert_ne!(own, [leg_def]);
    assert_eq!(faces_of(&e, own[0]), 1);
}

#[test]
fn a_desk_imported_twice_shares_its_edited_leg() {
    let dir = scratch("twice");
    let leg = part_file(&dir, "leg");
    let desk = edited_furniture_file(&dir, "desk", &leg);

    let mut e = Engine::new();
    let first = import(&mut e, &desk, 0.0);
    let second = import(&mut e, &desk, 10.0);

    assert_eq!(named(&e, "leg").len(), 1);
    assert_eq!(parts_of(&e, first), parts_of(&e, second));
}

#[test]
fn a_leg_with_a_recoloured_material_of_its_own_is_not_shared() {
    let dir = scratch("recoloured");
    let oak = |e: &mut Engine, color: [f64; 3]| {
        ok(e, json!({"cmd": "material", "name": "Oak", "color": color}));
    };
    let mut e = Engine::new();
    let face = square(&mut e, 0.0);
    oak(&mut e, [0.6, 0.4, 0.2]);
    ok(&mut e, json!({"cmd": "paint", "ids": [face], "material": "Oak"}));
    let leg = save(&mut e, &dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);

    let mut e = Engine::new();
    let (leg_inst, _) = insert(&mut e, &leg, 0.0);
    ok(&mut e, json!({"cmd": "edit", "id": leg_inst}));
    oak(&mut e, [0.1, 0.2, 0.9]);
    ok(&mut e, json!({"cmd": "close"}));
    square(&mut e, 4.0);
    let recoloured = save(&mut e, &dir, "recoloured");

    let mut e = Engine::new();
    let (_, leg_def) = insert(&mut e, &leg, 0.0);
    let old = e.model.definitions[&leg_def].model.materials["Oak"].color;
    let same_def = import(&mut e, &desk, 10.0);
    assert_eq!(parts_of(&e, same_def), [leg_def]);

    let own_def = import(&mut e, &recoloured, 20.0);
    assert_eq!(named(&e, "leg").len(), 2);
    let own = parts_of(&e, own_def)[0];
    assert_ne!(own, leg_def);
    let new = e.model.definitions[&own].model.materials["Oak"].color;
    assert_ne!(new, old);
    assert_eq!(e.model.definitions[&leg_def].model.materials["Oak"].color, old);
}

#[test]
fn a_leg_with_an_edited_component_inside_is_not_shared() {
    let dir = scratch("inside");
    let mut e = Engine::new();
    let face = square(&mut e, 0.0);
    ok(&mut e, json!({"cmd": "make_component", "ids": [face], "name": "foot"}));
    let leg = save(&mut e, &dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);
    let mut e = Engine::new();
    insert(&mut e, &leg, 0.0);
    let foot = named(&e, "foot")[0];
    let model = std::sync::Arc::make_mut(&mut e.model.definitions.get_mut(&foot).unwrap().model);
    model.vertices.values_mut().for_each(|v| v.p.x *= 2.0);
    let widened = save(&mut e, &dir, "widened");

    let mut e = Engine::new();
    insert(&mut e, &desk, 0.0);
    insert(&mut e, &widened, 10.0);

    assert_eq!(named(&e, "leg").len(), 2);
    assert_eq!(named(&e, "foot").len(), 2);
}

#[test]
fn a_reused_part_does_not_bring_copies_of_what_is_inside_it() {
    let dir = scratch("deep");
    let mut e = Engine::new();
    let face = square(&mut e, 0.0);
    ok(&mut e, json!({"cmd": "make_component", "ids": [face], "name": "foot"}));
    let leg = save(&mut e, &dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);
    let ret = furniture_file(&dir, "return", &leg, 5.0);

    let mut e = Engine::new();
    insert(&mut e, &desk, 0.0);
    insert(&mut e, &ret, 10.0);
    let legs = named(&e, "leg");
    assert_eq!(legs.len(), 1);
    assert_eq!(named(&e, "foot"), parts_of(&e, legs[0]));
    assert_eq!(sketchcraft::library::purge(&mut e.model), 0, "nothing was left unplaced");
}

#[test]
fn nested_parts_keep_their_source_through_save_and_load() {
    let dir = scratch("roundtrip");
    let leg = part_file(&dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);
    let ret = furniture_file(&dir, "return", &leg, 5.0);
    let key = sketchcraft::library::source_key(&leg).unwrap();

    let mut e = Engine::new();
    insert(&mut e, &desk, 0.0);
    let model = save(&mut e, &dir, "room");
    let text = std::fs::read_to_string(&model).unwrap();
    let (loaded, _) = sketchcraft::library::parse_model(&text, "room").unwrap();
    assert!(loaded.definitions.values().any(|d| d.source.as_deref() == Some(key.as_str())));

    let mut e = Engine::new();
    ok(&mut e, json!({"cmd": "import_sketchcraft", "path": model, "at": [0, 0, 0]}));
    insert(&mut e, &ret, 10.0);
    assert_eq!(named(&e, "leg").len(), 1);
}

#[test]
fn parts_without_a_source_or_with_other_behaviour_stay_separate() {
    let dir = scratch("separate");
    let file = |name: &str, x: f64| {
        let mut e = Engine::new();
        let face = square(&mut e, 0.0);
        ok(&mut e, json!({"cmd": "make_component", "ids": [face], "name": "peg"}));
        square(&mut e, x);
        save(&mut e, &dir, name)
    };
    let mut e = Engine::new();
    insert(&mut e, &file("a", 3.0), 0.0);
    insert(&mut e, &file("b", 5.0), 10.0);
    assert_eq!(named(&e, "peg").len(), 2);

    let leg = part_file(&dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);
    for flag in ["cuts", "face_me"] {
        let mut e = Engine::new();
        let (_, leg_def) = insert(&mut e, &leg, 0.0);
        let def = e.model.definitions.get_mut(&leg_def).unwrap();
        def.cuts = flag == "cuts";
        def.face_me = flag == "face_me";
        insert(&mut e, &desk, 10.0);
        assert_eq!(named(&e, "leg").len(), 2, "{flag} differs");
    }
}

#[test]
fn a_part_made_unique_is_not_merged_back_into_the_original() {
    let dir = scratch("unique");
    let leg = part_file(&dir, "leg");
    let mut e = Engine::new();
    insert(&mut e, &leg, 0.0);
    let (second, _) = insert(&mut e, &leg, 3.0);
    let unique = ok(&mut e, json!({"cmd": "make_unique", "id": second}))["component"].as_u64().unwrap() as u32;
    assert_eq!(e.model.definitions[&unique].source, None);
    ok(&mut e, json!({"cmd": "edit", "id": second}));
    square(&mut e, 2.0);
    ok(&mut e, json!({"cmd": "close"}));
    let desk = save(&mut e, &dir, "desk");

    let mut e = Engine::new();
    let (_, desk_def) = insert(&mut e, &desk, 0.0);
    let mut faces: Vec<usize> = parts_of(&e, desk_def).iter().map(|d| e.model.definitions[d].model.faces.len()).collect();
    faces.sort();
    assert_eq!(faces, [1, 2]);
}

#[test]
fn two_definitions_from_one_source_in_one_file_become_one() {
    let dir = scratch("within");
    let leg = part_file(&dir, "leg");
    let mut e = Engine::new();
    let (_, leg_def) = insert(&mut e, &leg, 0.0);
    let copy = e.model.definitions[&leg_def].clone();
    let id = e.model.next_id + 1;
    e.model.next_id = id;
    e.model.definitions.insert(id, copy);
    e.model.place(id, [3.0, 0.0, 0.0].into(), 0.0, None).unwrap();
    let desk = save(&mut e, &dir, "desk");

    let mut e = Engine::new();
    let (_, desk_def) = insert(&mut e, &desk, 0.0);
    let legs = named(&e, "leg");
    assert_eq!(legs.len(), 1);
    assert_eq!(parts_of(&e, desk_def), [legs[0], legs[0]]);
}

#[test]
fn built_in_parts_are_shared_only_when_their_geometry_is_the_same() {
    let dir = scratch("builtin");
    let file = |name: &str, edit: bool| {
        let mut e = Engine::new();
        let door = e.model.opening_definition("door", 0.9, 2.1).unwrap();
        let inst = e.model.place(door, [0.0, 0.0, 0.0].into(), 0.0, None).unwrap();
        if edit {
            ok(&mut e, json!({"cmd": "edit", "id": inst}));
            square(&mut e, 4.0);
            ok(&mut e, json!({"cmd": "close"}));
        }
        save(&mut e, &dir, name)
    };
    let plain = file("plain", false);
    let other = file("other", false);
    let edited = file("edited", true);

    let mut e = Engine::new();
    insert(&mut e, &plain, 0.0);
    insert(&mut e, &other, 10.0);
    assert_eq!(named(&e, "Door").len(), 1);
    insert(&mut e, &edited, 20.0);
    assert_eq!(named(&e, "Door").len(), 2);
}

#[test]
fn a_part_holding_another_from_the_same_source_is_not_merged_into_itself() {
    let dir = scratch("loop");
    let leg = part_file(&dir, "leg");
    let mut e = Engine::new();
    let (_, leg_def) = insert(&mut e, &leg, 0.0);
    let inner = e.model.definitions[&leg_def].clone();
    let id = e.model.next_id + 1;
    e.model.next_id = id;
    e.model.definitions.insert(id, inner);
    let instance = e.model.place(id, [3.0, 0.0, 0.0].into(), 0.0, None).unwrap();
    let placed = e.model.instances.remove(&instance).unwrap();
    std::sync::Arc::make_mut(&mut e.model.definitions.get_mut(&leg_def).unwrap().model).instances.insert(instance, placed);
    let desk = save(&mut e, &dir, "desk");

    let mut e = Engine::new();
    insert(&mut e, &desk, 0.0);
    ok(&mut e, json!({"cmd": "thumbnail", "path": desk}));

    assert_eq!(named(&e, "leg").len(), 2);
    assert!(e.model.check_nesting(sketchcraft::nesting::MAX_EXPANDED).is_ok());
}

#[test]
fn make_unique_on_a_leg_a_desk_also_holds_leaves_the_desk_alone() {
    let dir = scratch("unique-nested");
    let leg = part_file(&dir, "leg");
    let desk = furniture_file(&dir, "desk", &leg, 3.0);

    let mut e = Engine::new();
    let (leg_inst, leg_def) = insert(&mut e, &leg, 0.0);
    let (_, desk_def) = insert(&mut e, &desk, 10.0);
    let unique = ok(&mut e, json!({"cmd": "make_unique", "id": leg_inst}))["component"].as_u64().unwrap() as u32;
    assert_ne!(unique, leg_def);
    ok(&mut e, json!({"cmd": "edit", "id": leg_inst}));
    square(&mut e, 2.0);
    ok(&mut e, json!({"cmd": "close"}));

    assert_eq!(parts_of(&e, desk_def), [leg_def]);
    assert_eq!(e.model.definitions[&leg_def].model.faces.len(), 1);
    assert_eq!(e.model.definitions[&unique].model.faces.len(), 2);
}

#[test]
fn built_in_parts_holding_components_are_not_shared_by_child_id() {
    let dir = scratch("child-ids");
    let file = |name: &str, faces: usize| {
        let mut e = Engine::new();
        let door = e.model.opening_definition("door", 0.9, 2.1).unwrap();
        e.model.place(door, [0.0, 0.0, 0.0].into(), 0.0, None).unwrap();
        let ids: Vec<Value> = (0..faces).map(|i| square(&mut e, 3.0 + 2.0 * i as f64)).collect();
        e.model.next_id = 1000;
        let made = ok(&mut e, json!({"cmd": "make_component", "ids": ids, "name": "handle"}));
        let handle = made["instance"].as_u64().unwrap() as u32;
        let mut placed = e.model.instances.remove(&handle).unwrap();
        placed.transform = Default::default();
        std::sync::Arc::make_mut(&mut e.model.definitions.get_mut(&door).unwrap().model).instances.insert(handle, placed);
        save(&mut e, &dir, name)
    };
    let big = file("big", 3);
    let small = file("small", 1);

    let mut e = Engine::new();
    e.model.next_id = 999;
    let (_, big_def) = insert(&mut e, &big, 0.0);
    let (_, small_def) = insert(&mut e, &small, 10.0);
    let handle_faces = |def: u32| {
        let door = parts_of(&e, def)[0];
        e.model.definitions[&parts_of(&e, door)[0]].model.faces.len()
    };
    assert_eq!([handle_faces(big_def), handle_faces(small_def)], [3, 1]);
}

#[test]
fn every_part_without_a_source_comes_in_as_its_own_definition() {
    let dir = scratch("many");
    let mut e = Engine::new();
    let face = square(&mut e, 0.0);
    ok(&mut e, json!({"cmd": "make_component", "ids": [face], "name": "peg"}));
    let peg = e.model.definitions[&named(&e, "peg")[0]].clone();
    for i in 1..500 {
        let id = e.model.next_id + 1;
        e.model.next_id = id;
        e.model.definitions.insert(id, peg.clone());
        e.model.place(id, [2.0 * i as f64, 0.0, 0.0].into(), 0.0, None).unwrap();
    }
    let file = save(&mut e, &dir, "pegs");

    let mut e = Engine::new();
    ok(&mut e, json!({"cmd": "import_sketchcraft", "path": file, "at": [0, 0, 0]}));
    assert_eq!(named(&e, "peg").len(), 500);
    assert_eq!(e.model.definitions.len(), 501);
}
