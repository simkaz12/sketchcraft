use glam::DVec3;
use serde_json::{json, Value};
use sketchcraft::Engine;

fn ok(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

fn block(e: &mut Engine, from: [f64; 3], to: [f64; 3], height: f64) -> Vec<u32> {
    let before: Vec<u32> = e.model.faces.keys().copied().collect();
    let face = ok(e, json!({"cmd": "rect", "from": from, "to": to}))["face"].as_u64().unwrap();
    ok(e, json!({"cmd": "pushpull", "face": face, "distance": height, "toward": [0, 0, 1]}));
    e.model.faces.keys().copied().filter(|f| !before.contains(f)).collect()
}

fn leg(e: &mut Engine) -> u64 {
    let faces = block(e, [0.0, 0.0, 0.0], [0.1, 0.2, 0.0], 0.9);
    ok(e, json!({"cmd": "make_component", "ids": faces, "name": "Leg"}))["instance"].as_u64().unwrap()
}

fn size(e: &mut Engine, id: u64) -> DVec3 {
    let s = ok(e, json!({"cmd": "options", "id": id}))["size"].clone();
    DVec3::new(s[0].as_f64().unwrap(), s[1].as_f64().unwrap(), s[2].as_f64().unwrap())
}

fn close(a: DVec3, b: DVec3) {
    assert!((a - b).length() < 1e-6, "{a} is not {b}");
}

fn world(e: &Engine) -> DVec3 {
    let (lo, hi) = e.model.world_bounds().unwrap();
    hi - lo
}

fn scales(t: glam::DMat4) -> DVec3 {
    DVec3::new(t.x_axis.truncate().length(), t.y_axis.truncate().length(), t.z_axis.truncate().length())
}

fn square(t: glam::DMat4) {
    let (x, y, z) = (t.x_axis.truncate().normalize(), t.y_axis.truncate().normalize(), t.z_axis.truncate().normalize());
    assert!(x.dot(y).abs() < 1e-9 && y.dot(z).abs() < 1e-9 && x.dot(z).abs() < 1e-9, "sheared: {t:?}");
}

#[test]
fn typing_a_length_on_a_scaled_placement_unscales_that_axis_only_and_undoes_in_one_step() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "scale", "ids": [id], "center": [0, 0, 0], "factor": [1.5, 1.0, 1.32]}));
    ok(&mut e, json!({"cmd": "rotate", "ids": [id], "center": [0.5, 0, 0], "angle": 30}));
    let before = e.model.instances[&(id as u32)].transform;

    ok(&mut e, json!({"cmd": "set_attrs", "id": id, "attrs": {"lenz": "0.9", "lenx": "=0.1+0.2"}}));
    let after = e.model.instances[&(id as u32)].transform;
    close(scales(after), DVec3::new(1.5, 1.0, 1.0));
    close(size(&mut e, id), DVec3::new(0.45, 0.2, 0.9));
    assert_eq!(after.w_axis, before.w_axis);
    assert!(after.x_axis.abs_diff_eq(before.x_axis, 1e-12), "the turn stays");

    ok(&mut e, json!({"cmd": "undo"}));
    assert!(e.model.instances[&(id as u32)].transform.abs_diff_eq(before, 1e-12));
    assert!(e.model.instances[&(id as u32)].attrs.is_empty());
}

#[test]
fn a_saved_length_and_scale_draw_as_they_were_until_the_length_is_typed_again() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "set_attrs", "id": id, "attrs": {"lenz": "0.7"}}));
    ok(&mut e, json!({"cmd": "scale", "ids": [id], "center": [0, 0, 0], "factor": [1, 1, 2]}));

    let path = std::env::temp_dir().join(format!("component-sizes-{}.sketchcraft", std::process::id()));
    ok(&mut e, json!({"cmd": "save", "path": path}));
    let mut loaded = Engine::new();
    ok(&mut loaded, json!({"cmd": "open", "path": path}));
    std::fs::remove_file(&path).ok();
    close(world(&loaded), DVec3::new(0.1, 0.2, 1.4));

    ok(&mut loaded, json!({"cmd": "set_attrs", "id": id, "attrs": {"lenz": "0.7"}}));
    close(world(&loaded), DVec3::new(0.1, 0.2, 0.7));
}

#[test]
fn a_turned_and_scaled_placement_resizes_along_its_own_axes() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "scale", "ids": [id], "center": [0, 0, 0], "factor": [1, 1, 1.32]}));
    ok(&mut e, json!({"cmd": "rotate", "ids": [id], "center": [0, 0, 0], "angle": 30}));
    close(size(&mut e, id), DVec3::new(0.1, 0.2, 1.188));
    let before = e.model.instances[&(id as u32)].transform;

    ok(&mut e, json!({"cmd": "scale", "ids": [id], "factor": [2, 1, 1], "local": true}));
    let after = e.model.instances[&(id as u32)].transform;
    close(size(&mut e, id), DVec3::new(0.2, 0.2, 1.188));
    square(after);
    assert!((after.w_axis - before.w_axis).length() < 1e-9, "the corner stays");

    ok(&mut e, json!({"cmd": "undo"}));
    assert!(e.model.instances[&(id as u32)].transform.abs_diff_eq(before, 1e-12));
}

#[test]
fn a_turned_placement_with_a_typed_length_resizes_from_its_drawn_corner() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "rotate", "ids": [id], "center": [0, 0, 0], "angle": 30}));
    ok(&mut e, json!({"cmd": "set_attrs", "id": id, "attrs": {"lenz": "1.2"}}));
    let low = e.model.world_bounds().unwrap().0;

    ok(&mut e, json!({"cmd": "scale", "ids": [id], "factor": [1, 1, 0.5], "local": true}));
    close(size(&mut e, id), DVec3::new(0.1, 0.2, 0.6));
    close(e.model.world_bounds().unwrap().0, low);
    square(e.model.instances[&(id as u32)].transform);
}

fn open_table(e: &mut Engine) -> u64 {
    let leg = leg(e);
    ok(e, json!({"cmd": "rotate", "ids": [leg], "center": [0, 0, 0], "angle": 30}));
    let mut parts: Vec<u64> = block(e, [-0.5, -0.5, 0.9], [0.5, 0.5, 0.9], 0.05).into_iter().map(u64::from).collect();
    parts.push(leg);
    let group = ok(e, json!({"cmd": "group", "ids": parts}))["group"].as_u64().unwrap();
    let table = ok(e, json!({"cmd": "make_component", "ids": [group], "name": "Table"}))["instance"].as_u64().unwrap();
    ok(e, json!({"cmd": "set_attrs", "id": table, "attrs": {"width": "0.4"}}));
    ok(e, json!({"cmd": "edit", "id": table}));
    table
}

fn child(e: &Engine, table: u64) -> (u64, glam::DMat4) {
    let def = e.model.instances[&(table as u32)].def;
    let (&id, inst) = e.model.definitions[&def].model.instances.iter().next().unwrap();
    (u64::from(id), inst.transform)
}

#[test]
fn a_turned_leg_inside_an_opened_table_shows_its_own_size_and_stays_square() {
    let mut e = Engine::new();
    let table = open_table(&mut e);
    let (id, _) = child(&e, table);
    close(size(&mut e, id), DVec3::new(0.1, 0.2, 0.9));

    ok(&mut e, json!({"cmd": "scale", "ids": [id], "factor": [3, 1, 1], "local": true}));
    close(size(&mut e, id), DVec3::new(0.3, 0.2, 0.9));
    square(child(&e, table).1);
}

#[test]
fn a_child_sized_by_its_parent_measures_right_inside_the_opened_parent() {
    let mut e = Engine::new();
    let table = open_table(&mut e);
    let (id, _) = child(&e, table);
    ok(&mut e, json!({"cmd": "set_attrs", "id": id, "attrs": {"lenx": "=parent!width"}}));
    close(size(&mut e, id), DVec3::new(0.4, 0.2, 0.9));
}

#[test]
fn a_length_that_depends_on_the_parent_through_other_attributes_is_accepted() {
    let cases = [
        vec![json!({"width": "=parent!width", "lenx": "width/2"})],
        vec![json!({"width": "=parent!width"}), json!({"lenx": "width/2"})],
        vec![json!({"lenx": "PARENT!WIDTH/2"})],
    ];

    for calls in cases {
        let mut e = Engine::new();
        let table = open_table(&mut e);
        let (id, _) = child(&e, table);

        for attrs in calls {
            ok(&mut e, json!({"cmd": "set_attrs", "id": id, "attrs": attrs}));
        }
        close(size(&mut e, id), DVec3::new(0.2, 0.2, 0.9));
    }
}

#[test]
fn a_definition_default_may_name_an_attribute_that_only_placements_set() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    let def = e.model.instances[&(id as u32)].def;

    ok(&mut e, json!({"cmd": "set_attrs", "id": def, "attrs": {"lenx": "width/2"}}));
    ok(&mut e, json!({"cmd": "set_attrs", "id": id, "attrs": {"width": "0.6"}}));
    close(size(&mut e, id), DVec3::new(0.3, 0.2, 0.9));
}

#[test]
fn a_closed_parent_is_measured_with_the_sizes_its_formulas_give_its_children() {
    let mut e = Engine::new();
    let leg = leg(&mut e);
    let mut parts: Vec<u64> = block(&mut e, [0.0, 0.0, 0.0], [0.05, 0.05, 0.0], 0.01).into_iter().map(u64::from).collect();
    parts.push(leg);
    let group = ok(&mut e, json!({"cmd": "group", "ids": parts}))["group"].as_u64().unwrap();
    let parent = ok(&mut e, json!({"cmd": "make_component", "ids": [group], "name": "Parent"}))["instance"].as_u64().unwrap();
    ok(&mut e, json!({"cmd": "set_attrs", "id": parent, "attrs": {"width": "0.4"}}));
    ok(&mut e, json!({"cmd": "edit", "id": parent}));
    let (inner, _) = child(&e, parent);
    ok(&mut e, json!({"cmd": "set_attrs", "id": inner, "attrs": {"lenx": "=parent!width"}}));
    ok(&mut e, json!({"cmd": "close"}));
    close(size(&mut e, parent), DVec3::new(0.4, 0.2, 0.9));

    ok(&mut e, json!({"cmd": "scale", "ids": [parent], "factor": [0.5, 1, 1], "local": true}));
    close(size(&mut e, parent), DVec3::new(0.2, 0.2, 0.9));
    close(world(&e), DVec3::new(0.2, 0.2, 0.9));
}

#[test]
fn a_placement_turned_by_attribute_keeps_its_drawn_low_corner() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "edit", "id": id}));
    let def = e.model.instances[&(id as u32)].def;
    let faces: Vec<u32> = e.model.definitions[&def].model.faces.keys().copied().collect();
    ok(&mut e, json!({"cmd": "move", "ids": faces, "by": [1, 0, 0]}));
    ok(&mut e, json!({"cmd": "close"}));
    ok(&mut e, json!({"cmd": "set_attrs", "id": id, "attrs": {"rotz": "90"}}));
    let (lo, hi) = e.model.world_bounds().unwrap();
    close(DVec3::new(lo.y, hi.y, 0.0), DVec3::new(1.0, 1.1, 0.0));

    ok(&mut e, json!({"cmd": "scale", "ids": [id], "factor": [2, 1, 1], "local": true}));
    let (low, high) = e.model.world_bounds().unwrap();
    close(DVec3::new(low.y, high.y, 0.0), DVec3::new(1.0, 1.2, 0.0));
    close(low, lo);
}

#[test]
fn a_length_the_formulas_cannot_read_is_refused_and_changes_nothing() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "scale", "ids": [id], "center": [0, 0, 0], "factor": [2, 1, 1]}));

    for typed in ["3e-1", "3E-1", "450mm", "0,6", "abc"] {
        let r = e.exec_json(&json!({"cmd": "set_attrs", "id": id, "attrs": {"lenx": typed}}).to_string());
        assert_eq!(r["ok"], false, "{typed} -> {r}");
        assert!(e.model.instances[&(id as u32)].attrs.is_empty(), "{typed} was stored");
        close(scales(e.model.instances[&(id as u32)].transform), DVec3::new(2.0, 1.0, 1.0));
        close(world(&e), DVec3::new(0.2, 0.2, 0.9));
    }
}

#[test]
fn an_even_local_scale_of_a_turned_and_scaled_placement_keeps_its_proportions_and_stays_square() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "scale", "ids": [id], "center": [0, 0, 0], "factor": [1, 1, 1.32]}));
    ok(&mut e, json!({"cmd": "rotate", "ids": [id], "center": [0, 0, 0], "angle": 30}));

    let f = 1.5 / 1.188;
    ok(&mut e, json!({"cmd": "scale", "ids": [id], "factor": [f, f, f], "local": true}));
    close(size(&mut e, id), DVec3::new(0.1 * f, 0.2 * f, 1.5));
    square(e.model.instances[&(id as u32)].transform);
}

fn unit(e: &mut Engine, from: [f64; 3], to: [f64; 3], height: f64) -> u64 {
    let faces = block(e, from, to, height);
    ok(e, json!({"cmd": "make_component", "ids": faces, "name": "Part"}))["instance"].as_u64().unwrap()
}

fn opened(e: &mut Engine, part: u64, rest: Vec<u32>) -> u64 {
    let mut ids: Vec<u64> = rest.into_iter().map(u64::from).collect();
    ids.push(part);
    let group = ok(e, json!({"cmd": "group", "ids": ids}))["group"].as_u64().unwrap();
    let whole = ok(e, json!({"cmd": "make_component", "ids": [group], "name": "Whole"}))["instance"].as_u64().unwrap();
    ok(e, json!({"cmd": "edit", "id": whole}));
    child(e, whole).0
}

fn placed(e: &Engine, id: u64) -> glam::DMat4 {
    let id = id as u32;
    let found = e.model.instances.get(&id).or_else(|| e.model.definitions.values().find_map(|d| d.model.instances.get(&id)));
    found.unwrap().transform
}

fn resize_holding(e: &mut Engine, id: u64, factor: [f64; 3], held: [f64; 3]) {
    let held = DVec3::from(held);
    let before = placed(e, id);
    ok(e, json!({"cmd": "scale", "ids": [id], "factor": factor, "local": true, "keep_contact": true}));
    let after = placed(e, id);
    close(after.transform_point3(held), before.transform_point3(held));
}

#[test]
fn a_leg_in_a_table_stays_under_the_tabletop_and_on_its_centre() {
    for turn in [0.0, 30.0] {
        let mut e = Engine::new();
        let leg = leg(&mut e);
        ok(&mut e, json!({"cmd": "rotate", "ids": [leg], "center": [0, 0, 0], "angle": turn}));
        let top = block(&mut e, [-0.5, -0.5, 0.9], [0.5, 0.5, 0.9], 0.05);
        let leg = opened(&mut e, leg, top);

        for factor in [[1.0, 1.0, 1.2], [1.0, 1.0, 0.7], [1.5, 1.0, 1.0], [1.0, 0.5, 1.0], [1.3, 1.3, 1.3]] {
            resize_holding(&mut e, leg, factor, [0.05, 0.1, 0.9]);
        }
    }
}

#[test]
fn a_handle_keeps_its_back_on_the_front() {
    let mut e = Engine::new();
    let handle = unit(&mut e, [0.2, -0.03, 0.4], [0.4, 0.0, 0.4], 0.02);
    let front = block(&mut e, [0.0, 0.0, 0.0], [0.6, 0.02, 0.0], 0.8);
    let handle = opened(&mut e, handle, front);

    resize_holding(&mut e, handle, [1.5, 2.0, 1.0], [0.1, 0.03, 0.0]);
    resize_holding(&mut e, handle, [1.0, 0.5, 1.0], [0.1, 0.03, 0.0]);
}

#[test]
fn a_shelf_between_two_sides_keeps_its_middle() {
    let mut e = Engine::new();
    let shelf = unit(&mut e, [0.0, 0.0, 0.5], [0.6, 0.3, 0.5], 0.02);
    let mut sides = block(&mut e, [-0.02, 0.0, 0.0], [0.0, 0.3, 0.0], 1.0);
    sides.extend(block(&mut e, [0.6, 0.0, 0.0], [0.62, 0.3, 0.0], 1.0));
    let shelf = opened(&mut e, shelf, sides);

    resize_holding(&mut e, shelf, [0.5, 1.0, 1.0], [0.3, 0.15, 0.0]);
}

#[test]
fn a_chair_in_a_group_with_nothing_touching_keeps_its_bottom_and_middle() {
    let mut e = Engine::new();
    let chair = leg(&mut e);
    let mut ids: Vec<u64> = block(&mut e, [2.0, 2.0, 0.0], [3.0, 3.0, 0.0], 0.1).into_iter().map(u64::from).collect();
    ids.push(chair);
    ok(&mut e, json!({"cmd": "group", "ids": ids}));

    resize_holding(&mut e, chair, [2.0, 0.5, 1.5], [0.05, 0.1, 0.0]);
}

#[test]
fn a_part_that_is_a_group_stays_under_what_it_holds_up() {
    let mut e = Engine::new();
    let legs: Vec<u64> = block(&mut e, [0.2, 0.2, 0.0], [0.3, 0.3, 0.0], 0.9).into_iter().map(u64::from).collect();
    let leg = ok(&mut e, json!({"cmd": "group", "ids": legs}))["group"].as_u64().unwrap();
    let mut ids: Vec<u64> = block(&mut e, [0.0, 0.0, 0.9], [1.0, 1.0, 0.9], 0.05).into_iter().map(u64::from).collect();
    ids.push(leg);
    ok(&mut e, json!({"cmd": "group", "ids": ids}));

    ok(&mut e, json!({"cmd": "scale", "ids": [leg], "center": [0.2, 0.2, 0.0], "factor": [2, 1, 0.5], "keep_contact": true}));
    let points: Vec<DVec3> = e.model.faces.values().filter(|f| f.group == Some(leg as u32)).flat_map(|f| f.outer.iter().map(|&v| e.model.vertices[&v].p)).collect();
    let low = points.iter().copied().reduce(DVec3::min).unwrap();
    let high = points.iter().copied().reduce(DVec3::max).unwrap();
    close(low, DVec3::new(0.15, 0.2, 0.45));
    close(high, DVec3::new(0.35, 0.3, 0.9));
}

#[test]
fn a_part_outside_any_group_or_component_still_keeps_its_low_corner() {
    let mut e = Engine::new();
    let leg = leg(&mut e);
    block(&mut e, [-0.5, -0.5, 0.9], [0.5, 0.5, 0.9], 0.05);

    resize_holding(&mut e, leg, [2.0, 2.0, 0.5], [0.0, 0.0, 0.0]);
}

#[test]
fn a_leg_meets_the_face_above_it_though_the_neighbour_reaches_lower_elsewhere() {
    let mut e = Engine::new();
    let leg = leg(&mut e);
    let mut top = block(&mut e, [-0.5, -0.5, 0.9], [0.5, 0.5, 0.9], 0.05);
    top.extend(block(&mut e, [0.4, -0.5, 0.7], [0.5, 0.5, 0.7], 0.2));
    let ids: Vec<u64> = top.into_iter().map(u64::from).collect();
    let top = ok(&mut e, json!({"cmd": "group", "ids": ids}))["group"].as_u64().unwrap();
    let group = ok(&mut e, json!({"cmd": "group", "ids": [top, leg]}))["group"].as_u64().unwrap();
    assert!(group != top);

    resize_holding(&mut e, leg, [1.0, 1.0, 0.7], [0.05, 0.1, 0.9]);
}

#[test]
fn a_leg_between_a_foot_pad_and_a_flanged_tabletop_stays_under_the_top() {
    let mut e = Engine::new();
    let leg = leg(&mut e);
    let flange = block(&mut e, [-0.01, -0.01, 0.9], [0.11, 0.21, 0.9], 0.008);
    let flange = ok(&mut e, json!({"cmd": "make_component", "ids": flange, "name": "Flange"}))["instance"].as_u64().unwrap();
    let mut rest = block(&mut e, [-0.5, -0.5, 0.908], [0.5, 0.5, 0.908], 0.018);
    let pad = block(&mut e, [0.03, 0.08, -0.2], [0.07, 0.12, -0.2], 0.2);
    let pad = ok(&mut e, json!({"cmd": "make_component", "ids": pad, "name": "Pad"}))["instance"].as_u64().unwrap();
    rest.extend([flange as u32, pad as u32]);
    let leg = opened(&mut e, leg, rest);

    resize_holding(&mut e, leg, [1.0, 1.0, 0.9], [0.05, 0.1, 0.9]);
}

#[test]
fn a_leg_between_a_larger_base_and_a_smaller_cap_stays_on_the_base() {
    let mut e = Engine::new();
    let leg = leg(&mut e);
    let cap = block(&mut e, [0.0, 0.0, 0.9], [0.1, 0.2, 0.9], 0.01);
    let cap = ok(&mut e, json!({"cmd": "make_component", "ids": cap, "name": "Cap"}))["instance"].as_u64().unwrap();
    let mut rest = block(&mut e, [-0.5, -0.5, -0.05], [0.5, 0.5, -0.05], 0.05);
    rest.push(cap as u32);
    let leg = opened(&mut e, leg, rest);

    resize_holding(&mut e, leg, [1.0, 1.0, 0.9], [0.05, 0.1, 0.0]);
}

fn gap_under_a_top_in_a_scaled_parent(parent: f64, gap: f64, held: [f64; 3]) {
    let mut e = Engine::new();
    let leg = leg(&mut e);
    let top = block(&mut e, [-0.5, -0.5, 0.9 + gap], [0.5, 0.5, 0.9 + gap], 0.05);
    let leg = opened(&mut e, leg, top);
    ok(&mut e, json!({"cmd": "close"}));
    let whole = u64::from(*e.model.instances.keys().next().unwrap());
    ok(&mut e, json!({"cmd": "scale", "ids": [whole], "center": [0, 0, 0], "factor": parent}));
    ok(&mut e, json!({"cmd": "edit", "id": whole}));

    resize_holding(&mut e, leg, [1.0, 1.0, 0.9], held);
}

#[test]
fn a_gap_that_a_scaled_up_parent_shows_as_millimetres_is_not_contact() {
    gap_under_a_top_in_a_scaled_parent(10.0, 0.0004, [0.05, 0.1, 0.0]);
}

#[test]
fn a_gap_that_a_scaled_down_parent_hides_is_contact() {
    gap_under_a_top_in_a_scaled_parent(0.1, 0.002, [0.05, 0.1, 0.9]);
}

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

fn error(e: &mut Engine, v: Value) -> String {
    let r = run(e, v.clone());
    assert_eq!(r["ok"], false, "{v} -> {r}");
    r["error"].as_str().unwrap().to_string()
}

fn resize(e: &mut Engine, id: u64, axis: Value, size: f64, local: bool) -> Value {
    ok(e, json!({"cmd": "scale", "ids": [id], "to": {"axis": axis, "size": size}, "local": local}))
}

#[test]
fn a_target_size_is_reached_when_the_size_changed_underneath() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "rotate", "ids": [id], "center": [0, 0, 0], "angle": 30}));
    close(size(&mut e, id), DVec3::new(0.1, 0.2, 0.9));
    ok(&mut e, json!({"cmd": "scale", "ids": [id], "factor": [2, 1, 1], "local": true}));

    resize(&mut e, id, json!(0), 0.3, true);
    close(size(&mut e, id), DVec3::new(0.3, 0.2, 0.9));
    square(e.model.instances[&(id as u32)].transform);

    resize(&mut e, id, json!("longest"), 0.45, true);
    close(size(&mut e, id), DVec3::new(0.15, 0.1, 0.45));
}

#[test]
fn a_target_position_is_reached_when_the_part_moved_underneath() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    ok(&mut e, json!({"cmd": "move", "ids": [id], "by": [3, 4, 5]}));

    ok(&mut e, json!({"cmd": "move", "ids": [id], "to": {"axis": 1, "value": 1.5}}));
    close(e.model.world_bounds().unwrap().0, DVec3::new(3.0, 1.5, 5.0));
}

#[test]
fn a_group_and_a_multi_selection_reach_a_target_from_their_current_bounds() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    let faces: Vec<u64> = block(&mut e, [1.0, 0.0, 0.0], [1.5, 0.5, 0.0], 0.5).into_iter().map(u64::from).collect();
    let group = ok(&mut e, json!({"cmd": "group", "ids": faces}))["group"].as_u64().unwrap();

    ok(&mut e, json!({"cmd": "scale", "ids": [group], "to": {"axis": 2, "size": 2.0}}));
    close(world(&e), DVec3::new(1.5, 0.5, 2.0));

    ok(&mut e, json!({"cmd": "scale", "ids": [id, group], "to": {"axis": "longest", "size": 3.0}}));
    close(world(&e), DVec3::new(3.0, 1.0, 4.0) * 0.75);
    close(e.model.world_bounds().unwrap().0, DVec3::ZERO);

    ok(&mut e, json!({"cmd": "move", "ids": [id, group], "to": {"axis": 0, "value": -2.0}}));
    close(e.model.world_bounds().unwrap().0, DVec3::new(-2.0, 0.0, 0.0));
}

#[test]
fn a_target_that_is_already_true_changes_nothing_and_takes_no_undo_step() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    let depth = e.undo_depth();

    for cmd in [
        json!({"cmd": "scale", "ids": [id], "to": {"axis": 2, "size": 0.9}, "local": true}),
        json!({"cmd": "scale", "ids": [id], "to": {"axis": "longest", "size": 0.9}, "local": true}),
        json!({"cmd": "scale", "ids": [id], "to": {"axis": 0, "size": 0.1}}),
        json!({"cmd": "move", "ids": [id], "to": {"axis": 0, "value": 0.0}}),
    ] {
        let r = ok(&mut e, cmd.clone());
        assert_eq!(r["unchanged"], true, "{cmd} -> {r}");
        assert_eq!(e.undo_depth(), depth, "{cmd}");
    }
}

fn x_range(e: &Engine, face: u64) -> (f64, f64) {
    let outer = &e.model.faces[&(face as u32)].outer;
    let xs = outer.iter().map(|&v| e.model.p(v).x);
    xs.fold((f64::MAX, f64::MIN), |(lo, hi), x| (lo.min(x), hi.max(x)))
}

fn face_beside_a_hidden_group(e: &mut Engine) -> (u64, u64) {
    let face = ok(e, json!({"cmd": "rect", "from": [0, 0, 0], "to": [1, 1, 0]}))["face"].as_u64().unwrap();
    let faces = block(e, [10.0, 0.0, 0.0], [11.0, 1.0, 0.0], 1.0);
    let group = ok(e, json!({"cmd": "group", "ids": faces}))["group"].as_u64().unwrap();
    ok(e, json!({"cmd": "hide", "ids": [group]}));
    (face, group)
}

#[test]
fn a_target_size_ignores_hidden_geometry_in_the_selection() {
    let mut e = Engine::new();
    let (face, group) = face_beside_a_hidden_group(&mut e);

    ok(&mut e, json!({"cmd": "scale", "ids": [face, group], "to": {"axis": 0, "size": 2.0}}));
    assert_eq!(x_range(&e, face), (0.0, 2.0));
}

#[test]
fn a_target_position_ignores_hidden_geometry_in_the_selection() {
    let mut e = Engine::new();
    let (face, group) = face_beside_a_hidden_group(&mut e);
    ok(&mut e, json!({"cmd": "move", "ids": [face], "by": [3, 0, 0]}));

    ok(&mut e, json!({"cmd": "move", "ids": [face, group], "to": {"axis": 0, "value": 5.0}}));
    assert_eq!(x_range(&e, face), (5.0, 6.0));

    let said = error(&mut e, json!({"cmd": "move", "ids": [group], "to": {"axis": 0, "value": 0.0}}));
    assert!(said.contains("nothing there to measure"), "{said}");
}

#[test]
fn a_selection_without_faces_is_measured_by_its_visible_edges() {
    let mut e = Engine::new();
    ok(&mut e, json!({"cmd": "line", "points": [[2, 0, 0], [3, 0, 0]]}));
    let edge = u64::from(*e.model.edges.keys().next().unwrap());

    ok(&mut e, json!({"cmd": "move", "ids": [edge], "to": {"axis": 0, "value": 5.0}}));
    close(e.model.world_bounds().unwrap().0, DVec3::new(5.0, 0.0, 0.0));

    ok(&mut e, json!({"cmd": "hide", "ids": [edge]}));
    let said = error(&mut e, json!({"cmd": "move", "ids": [edge], "to": {"axis": 0, "value": 0.0}}));
    assert!(said.contains("nothing there to measure"), "{said}");
}

fn square_face(e: &mut Engine) -> u64 {
    ok(e, json!({"cmd": "rect", "from": [0, 0, 0], "to": [1, 1, 0]}))["face"].as_u64().unwrap()
}

fn line(e: &mut Engine, from: f64, to: f64, y: f64) -> u64 {
    let before: Vec<u32> = e.model.edges.keys().copied().collect();
    ok(e, json!({"cmd": "line", "points": [[from, y, 0], [to, y, 0]]}));
    u64::from(*e.model.edges.keys().find(|id| !before.contains(id)).unwrap())
}

fn lines_group(e: &mut Engine, from: f64, to: f64) -> (u64, u64) {
    let face = ok(e, json!({"cmd": "rect", "from": [from, 3, 0], "to": [to, 4, 0]}))["face"].as_u64().unwrap();
    let group = ok(e, json!({"cmd": "group", "ids": [face]}))["group"].as_u64().unwrap();
    ok(e, json!({"cmd": "delete", "ids": [face]}));

    let vertex = e.model.vertices.iter().find(|(_, v)| v.group == Some(group as u32) && v.p.x == from);
    (group, u64::from(*vertex.expect("the group keeps its lines").0))
}

fn start(e: &Engine, edge: u64) -> u64 {
    u64::from(e.model.edges[&(edge as u32)].a)
}

fn group_range(e: &Engine, group: u64) -> (f64, f64) {
    let inside = e.model.vertices.values().filter(|v| v.group == Some(group as u32));
    inside.fold((f64::MAX, f64::MIN), |(lo, hi), v| (lo.min(v.p.x), hi.max(v.p.x)))
}

fn edge_range(e: &Engine, edge: u64) -> (f64, f64) {
    let edge = &e.model.edges[&(edge as u32)];
    let (a, b) = (e.model.p(edge.a).x, e.model.p(edge.b).x);
    (a.min(b), a.max(b))
}

fn move_to_five(e: &mut Engine, ids: Value) {
    ok(e, json!({"cmd": "move", "ids": ids, "to": {"axis": 0, "value": 5.0}}));
}

#[test]
fn a_named_free_line_counts_beside_a_face() {
    let mut e = Engine::new();
    let face = square_face(&mut e);
    let edge = line(&mut e, 10.0, 11.0, 3.0);

    ok(&mut e, json!({"cmd": "scale", "ids": [face, edge], "to": {"axis": 0, "size": 22.0}}));
    assert_eq!(x_range(&e, face), (0.0, 2.0));
    assert_eq!(edge_range(&e, edge), (20.0, 22.0));
}

#[test]
fn a_named_vertex_does_not_stop_a_named_edge_from_counting() {
    let mut e = Engine::new();
    let edge = line(&mut e, 0.0, 1.0, 0.0);
    let (_, vertex) = lines_group(&mut e, 10.0, 11.0);

    move_to_five(&mut e, json!([edge, vertex]));
    assert_eq!(edge_range(&e, edge), (5.0, 6.0));
}

#[test]
fn a_named_vertex_counts_beside_a_face() {
    let mut e = Engine::new();
    let face = square_face(&mut e);
    let other = line(&mut e, -3.0, -2.0, 3.0);

    let vertex = start(&e, other);
    move_to_five(&mut e, json!([face, vertex]));
    assert_eq!(x_range(&e, face), (8.0, 9.0));
}

#[test]
fn the_lines_of_a_group_do_not_count_beside_a_face() {
    let mut e = Engine::new();
    let face = square_face(&mut e);
    let (group, _) = lines_group(&mut e, -3.0, -2.0);

    move_to_five(&mut e, json!([face, group]));
    assert_eq!(x_range(&e, face), (5.0, 6.0));
}

#[test]
fn the_lines_of_a_group_and_a_named_vertex_both_count() {
    let mut e = Engine::new();
    let (group, _) = lines_group(&mut e, 10.0, 11.0);
    let loose = line(&mut e, 2.0, 3.0, 0.0);

    let vertex = start(&e, loose);
    ok(&mut e, json!({"cmd": "scale", "ids": [group, vertex], "to": {"axis": 0, "size": 18.0}}));
    assert_eq!(group_range(&e, group), (18.0, 20.0));
}

#[test]
fn a_named_hidden_line_does_not_count_beside_a_face() {
    let mut e = Engine::new();
    let face = square_face(&mut e);
    let edge = line(&mut e, -3.0, -2.0, 3.0);
    ok(&mut e, json!({"cmd": "hide", "ids": [edge]}));

    move_to_five(&mut e, json!([face, edge]));
    assert_eq!(x_range(&e, face), (5.0, 6.0));
}

fn unchanged_request_keeps_redo(e: &mut Engine, change: Value, current: Value) {
    ok(e, change);
    ok(e, json!({"cmd": "undo"}));

    let r = ok(e, current.clone());
    assert_eq!(r["unchanged"], true, "{current} -> {r}");
    ok(e, json!({"cmd": "redo"}));
}

#[test]
fn a_resize_to_the_current_size_keeps_the_redo_step() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    let to = |size: f64| json!({"cmd": "scale", "ids": [id], "to": {"axis": 2, "size": size}, "local": true});

    unchanged_request_keeps_redo(&mut e, to(1.2), to(0.9));
    close(size(&mut e, id), DVec3::new(0.1, 0.2, 1.2));
}

#[test]
fn a_move_to_the_current_position_keeps_the_redo_step() {
    let mut e = Engine::new();
    let id = leg(&mut e);
    let to = |value: f64| json!({"cmd": "move", "ids": [id], "to": {"axis": 0, "value": value}});

    unchanged_request_keeps_redo(&mut e, to(2.0), to(0.0));
    close(e.model.world_bounds().unwrap().0, DVec3::new(2.0, 0.0, 0.0));
}

#[test]
fn a_flat_side_says_why_it_cannot_be_given_a_size() {
    let mut e = Engine::new();
    let face = ok(&mut e, json!({"cmd": "rect", "from": [0, 0, 0], "to": [1, 2, 0]}))["face"].as_u64().unwrap();
    let group = ok(&mut e, json!({"cmd": "group", "ids": [face]}))["group"].as_u64().unwrap();
    let depth = e.undo_depth();

    for ids in [json!([group]), json!([face])] {
        let said = error(&mut e, json!({"cmd": "scale", "ids": ids, "to": {"axis": 2, "size": 0.5}}));
        assert!(said.contains("flat along Z"), "{said}");
    }
    let flat = ok(&mut e, json!({"cmd": "make_component", "ids": [group], "name": "Flat"}))["instance"].as_u64().unwrap();
    let said = error(&mut e, json!({"cmd": "scale", "ids": [flat], "to": {"axis": 2, "size": 0.5}, "local": true}));
    assert!(said.contains("flat along Z"), "{said}");
    assert_eq!(e.undo_depth(), depth + 1);
}

#[test]
fn a_scale_or_move_needs_exactly_one_way_of_saying_how_far() {
    let mut e = Engine::new();
    let id = leg(&mut e);

    for cmd in [
        json!({"cmd": "scale", "ids": [id], "center": [0, 0, 0]}),
        json!({"cmd": "scale", "ids": [id], "center": [0, 0, 0], "factor": 2, "to": {"axis": 0, "size": 1}}),
        json!({"cmd": "scale", "ids": [id], "to": {"axis": 3, "size": 1}}),
        json!({"cmd": "scale", "ids": [id], "to": {"axis": 0, "size": 0}}),
        json!({"cmd": "move", "ids": [id]}),
        json!({"cmd": "move", "ids": [id], "by": [1, 0, 0], "to": {"axis": 0, "value": 1}}),
    ] {
        error(&mut e, cmd);
    }
    close(world(&e), DVec3::new(0.1, 0.2, 0.9));
}

#[test]
fn a_target_inside_a_turned_and_scaled_opened_component_is_what_the_screen_shows() {
    let mut e = Engine::new();
    let faces = block(&mut e, [0.0, 0.0, 0.0], [1.0, 0.5, 0.0], 0.2);
    let inner: Vec<u64> = faces.into_iter().map(u64::from).collect();
    let group = ok(&mut e, json!({"cmd": "group", "ids": inner}))["group"].as_u64().unwrap();
    let whole = ok(&mut e, json!({"cmd": "make_component", "ids": [group], "name": "Whole"}))["instance"].as_u64().unwrap();
    ok(&mut e, json!({"cmd": "scale", "ids": [whole], "center": [0, 0, 0], "factor": 2}));
    ok(&mut e, json!({"cmd": "rotate", "ids": [whole], "center": [0, 0, 0], "angle": 90}));
    ok(&mut e, json!({"cmd": "edit", "id": whole}));
    let def = e.model.instances[&(whole as u32)].def;
    let faces: Vec<u32> = e.model.definitions[&def].model.faces.keys().copied().collect();
    let group = ok(&mut e, json!({"cmd": "group", "ids": faces}))["group"].as_u64().unwrap();
    close(world(&e), DVec3::new(1.0, 2.0, 0.4));

    ok(&mut e, json!({"cmd": "scale", "ids": [group], "to": {"axis": 0, "size": 3.0}}));
    close(world(&e), DVec3::new(3.0, 2.0, 0.4));
    close(e.model.world_bounds().unwrap().0, DVec3::new(-1.0, 0.0, 0.0));

    ok(&mut e, json!({"cmd": "move", "ids": [group], "to": {"axis": 1, "value": 5.0}}));
    close(e.model.world_bounds().unwrap().0, DVec3::new(-1.0, 5.0, 0.0));
}

#[test]
fn a_group_leg_under_a_top_keeps_contact_with_a_target_size_in_a_turned_opened_component() {
    let mut e = Engine::new();
    let top: Vec<u64> = block(&mut e, [-0.5, -0.5, 0.0], [0.5, 0.5, 0.0], 0.05).into_iter().map(u64::from).collect();
    let whole = ok(&mut e, json!({"cmd": "make_component", "ids": top, "name": "Whole"}))["instance"].as_u64().unwrap();
    ok(&mut e, json!({"cmd": "rotate", "ids": [whole], "center": [0, 0, 0], "angle": 30}));
    ok(&mut e, json!({"cmd": "edit", "id": whole}));
    let leg = ok(&mut e, json!({"cmd": "begin_group", "name": "Leg"}))["group"].as_u64().unwrap();
    block(&mut e, [0.5, 0.5, -0.9], [0.6, 0.6, -0.9], 0.9);
    ok(&mut e, json!({"cmd": "end_group"}));

    ok(&mut e, json!({"cmd": "scale", "ids": [leg], "to": {"axis": 2, "size": 0.6}, "keep_contact": true}));
    let def = e.model.instances[&(whole as u32)].def;
    let m = &e.model.definitions[&def].model;
    let heights: Vec<f64> = m.faces.values().filter(|f| f.group == Some(leg as u32)).flat_map(|f| f.outer.iter().map(|v| m.vertices[v].p.z)).collect();
    let (low, high) = heights.iter().fold((f64::MAX, f64::MIN), |(a, b), &z| (a.min(z), b.max(z)));
    close(DVec3::new(low, high, 0.0), DVec3::new(-0.6, 0.0, 0.0));
}
