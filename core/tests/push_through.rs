//! A shape drawn on a wall and pushed all the way to the far side opens a hole through the solid, as in other
//! push/pull modelers: the bottom of the recess and the far face it lands on both go (reported on Reddit: "it doesn't
//! push through to the other side cleanly, I still get a face on one side of the cutout").

use serde_json::{json, Value};
use sketchcraft::Engine;

fn ok(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

/// A 4 x 3 x 2.5 box; returns the engine.
fn boxed() -> Engine {
    let mut e = Engine::new();
    let f = ok(&mut e, json!({"cmd": "rect", "from": [0, 0, 0], "to": [4, 3, 0]}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": f, "distance": 2.5}));
    e
}

/// Faces lying on the plane y = `y` whose area covers point (x, z).
fn faces_covering(e: &Engine, y: f64, x: f64, z: f64) -> Vec<u32> {
    let p = glam::DVec3::new(x, y, z);
    e.model
        .faces
        .iter()
        .filter(|(_, f)| e.model.pts(&f.outer).iter().all(|q| (q.y - y).abs() < 1e-6))
        .filter(|(&id, _)| e.model.contains(id, p))
        .map(|(&id, _)| id)
        .collect()
}

/// Every edge is used by exactly two faces: the solid is closed.
fn closed(e: &Engine) -> bool {
    let mut uses = std::collections::HashMap::<(u32, u32), usize>::new();
    for f in e.model.faces.values() {
        for l in f.loops() {
            for i in 0..l.len() {
                let (a, b) = (l[i], l[(i + 1) % l.len()]);
                *uses.entry((a.min(b), a.max(b))).or_default() += 1;
            }
        }
    }
    uses.values().all(|&n| n == 2)
}

#[test]
fn a_window_pushed_to_the_far_wall_opens_a_hole() {
    let mut e = boxed();
    let w = ok(&mut e, json!({"cmd": "rect", "from": [1, 0, 0.5], "to": [3, 0, 2]}))["face"].clone();
    let r = ok(&mut e, json!({"cmd": "pushpull", "face": w, "distance": -3}));
    assert!(faces_covering(&e, 0.0, 2.0, 1.2).is_empty(), "front is open");
    assert!(faces_covering(&e, 3.0, 2.0, 1.2).is_empty(), "back is open too");
    assert_eq!(faces_covering(&e, 3.0, 0.5, 1.2).len(), 1, "the rest of the back wall stays");
    let id = r["face"].as_u64().unwrap() as u32;
    assert!(e.model.faces.contains_key(&id), "the reply names a face that exists");
    assert!(closed(&e), "the solid with its tunnel is closed");
}

#[test]
fn a_door_from_the_bottom_edge_pushed_through_splits_the_far_wall() {
    let mut e = boxed();
    let d = ok(&mut e, json!({"cmd": "rect", "from": [1, 0, 0], "to": [2, 0, 2]}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": d, "distance": -3}));
    assert!(faces_covering(&e, 3.0, 1.5, 1.0).is_empty(), "back is open where the door is");
    assert_eq!(faces_covering(&e, 3.0, 3.0, 1.0).len(), 1, "the rest of the back wall stays");
    assert_eq!(faces_covering(&e, 3.0, 1.5, 2.3).len(), 1, "above the door stays");
}

#[test]
fn a_recess_short_of_the_far_wall_leaves_it_alone() {
    let mut e = boxed();
    let w = ok(&mut e, json!({"cmd": "rect", "from": [1, 0, 0.5], "to": [3, 0, 2]}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": w, "distance": -1}));
    assert_eq!(faces_covering(&e, 3.0, 2.0, 1.2).len(), 1, "back wall whole");
    assert_eq!(faces_covering(&e, 1.0, 2.0, 1.2).len(), 1, "the recess has a bottom");
    assert!(closed(&e));
}

#[test]
fn undo_brings_the_far_wall_back() {
    let mut e = boxed();
    let w = ok(&mut e, json!({"cmd": "rect", "from": [1, 0, 0.5], "to": [3, 0, 2]}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": w, "distance": -3}));
    ok(&mut e, json!({"cmd": "undo"}));
    assert_eq!(faces_covering(&e, 3.0, 2.0, 1.2).len(), 1);
}

#[test]
fn a_push_past_the_far_wall_stops_there_and_opens_it() {
    for d in [-5.0, -3.0004, -2.9996] {
        let mut e = boxed();
        let w = ok(&mut e, json!({"cmd": "rect", "from": [1, 0, 0.5], "to": [3, 0, 2]}))["face"].clone();
        ok(&mut e, json!({"cmd": "pushpull", "face": w, "distance": d}));
        assert!(faces_covering(&e, 3.0, 2.0, 1.2).is_empty(), "{d}: back is open");
        assert!(e.model.vertices.values().all(|v| v.p.y <= 3.0 + 1e-9), "{d}: nothing sticks out the back");
        assert!(closed(&e), "{d}: closed");
    }
}

/// a window 0.5 m in from the edge of the front of the box, pushed in by 1 m
fn pocket(e: &mut Engine) -> Value {
    let front = faces_covering(e, 0.0, 2.0, 1.25)[0];
    let inner = ok(e, json!({"cmd": "offset", "face": front, "distance": 0.5}))["face"].clone();
    let b = ok(e, json!({"cmd": "pushpull", "face": inner, "distance": -1.0}))["face"].clone();
    assert_eq!(faces_covering(e, 1.0, 2.0, 1.25).len(), 1);
    b
}

#[test]
fn a_window_pushed_in_two_goes_opens_too() {
    // on a phone: box, Offset, then Push/Pull as far as the finger goes, and again
    for second in [-1.9995, -2.0, -2.5, -9.0] {
        let mut e = boxed();
        let b = pocket(&mut e);
        let r = ok(&mut e, json!({"cmd": "pushpull", "face": b, "distance": second}));
        assert!(e.model.faces.contains_key(&(r["face"].as_u64().unwrap() as u32)), "{r}");
        for y in [0.0, 1.0, 3.0, 3.5, 10.0] {
            assert!(faces_covering(&e, y, 2.0, 1.25).is_empty(), "{second}: a face is left at {y}");
        }
        assert_eq!(e.model.faces.len(), 10, "{second}");
        assert!(closed(&e), "{second}");
        // one Undo gives the pocket back
        ok(&mut e, json!({"cmd": "undo"}));
        assert_eq!((e.model.faces.len(), faces_covering(&e, 1.0, 2.0, 1.25).len()), (11, 1));
    }
}

#[test]
fn a_pocket_pushed_part_way_or_pulled_back_is_still_a_pocket() {
    for (by, at) in [(-1.0, 2.0), (-1.9, 2.9), (0.5, 0.5)] {
        let mut e = boxed();
        let b = pocket(&mut e);
        ok(&mut e, json!({"cmd": "pushpull", "face": b, "distance": by}));
        assert_eq!((faces_covering(&e, at, 2.0, 1.25).len(), e.model.faces.len()), (1, 11), "{by}");
        assert!(closed(&e));
    }
}

#[test]
fn a_door_pushed_in_two_goes_opens_too() {
    let mut e = boxed();
    let front = faces_covering(&e, 0.0, 2.0, 1.25)[0];
    ok(&mut e, json!({"cmd": "line", "points": [[1, 0, 0], [1, 0, 2], [2, 0, 2], [2, 0, 0]]}));
    let door = faces_covering(&e, 0.0, 1.5, 1.0).into_iter().find(|f| *f != front || !e.model.contains(*f, glam::DVec3::new(3.0, 0.0, 1.0))).unwrap();
    let b = ok(&mut e, json!({"cmd": "pushpull", "face": door, "distance": -1.0}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": b, "distance": -5.0}));
    assert!(faces_covering(&e, 3.0, 1.5, 1.0).is_empty() && faces_covering(&e, 6.0, 1.5, 1.0).is_empty());
    assert!(closed(&e));
}

#[test]
fn the_top_of_a_box_or_a_step_still_slides() {
    let mut e = boxed();
    let top = e.model.faces.iter().find(|(&id, _)| e.model.contains(id, glam::DVec3::new(2.0, 1.5, 2.5))).map(|(&id, _)| id).unwrap();
    ok(&mut e, json!({"cmd": "pushpull", "face": top, "distance": -1.0}));
    assert_eq!(e.model.faces.len(), 6);
    assert!(closed(&e));
}

#[test]
fn a_step_pushed_down_to_the_floor_leaves_no_gap() {
    let mut e = boxed();
    ok(&mut e, json!({"cmd": "line", "points": [[2, 0, 2.5], [2, 3, 2.5]]}));
    let half = faces_at_top(&e, 1.0);
    let step = ok(&mut e, json!({"cmd": "pushpull", "face": half, "distance": -1.0}))["face"].clone();
    e.exec_json(&json!({"cmd": "pushpull", "face": step, "distance": -4.0}).to_string());
    assert!(closed(&e));
}

fn faces_at_top(e: &Engine, x: f64) -> u32 {
    let p = glam::DVec3::new(x, 1.5, 2.5);
    e.model.faces.keys().copied().find(|&id| e.model.contains(id, p)).unwrap()
}
