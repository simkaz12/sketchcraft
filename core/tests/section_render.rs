//! Photoreal pictures are cut where the section plane cuts the view (#942).
use serde_json::{json, Value};
use sketchcraft::Engine;

fn ok(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v}: {r}");
    r
}
/// the middle pixel of a photoreal picture straight at the front of the box
fn middle(e: &mut Engine, extra: Value) -> [u8; 3] {
    let mut cmd = json!({"cmd": "photoreal", "camera": {"eye": [0, -12, 1], "target": [0, 0, 1], "fov": 30}, "width": 64, "height": 48, "samples": 24, "ground": false, "denoise": false});
    cmd.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
    let r = ok(e, cmd);
    use base64::Engine as _;
    let png = base64::engine::general_purpose::STANDARD.decode(r["data"].as_str().unwrap().split(',').nth(1).unwrap()).unwrap();
    image::load_from_memory(&png).unwrap().to_rgb8().get_pixel(32, 24).0
}
/// (a group: as in the view, the cut of loose faces has no fill)
fn red_box() -> Engine {
    let mut e = Engine::new();
    ok(&mut e, json!({"cmd": "begin_group", "name": "Box"}));
    let f = ok(&mut e, json!({"cmd": "rect", "from": [-2, -2, 0], "to": [2, 2, 0]}))["face"].clone();
    ok(&mut e, json!({"cmd": "pushpull", "face": f, "distance": 2}));
    let ids: Vec<u64> = e.model.faces.keys().map(|k| *k as u64).collect();
    ok(&mut e, json!({"cmd": "paint", "ids": ids, "color": [0.9, 0.05, 0.05]}));
    ok(&mut e, json!({"cmd": "end_group"}));
    e
}
fn red(p: [u8; 3]) -> bool {
    p[0] as i32 > p[2] as i32 + 60
}

#[test]
fn a_photoreal_picture_shows_the_cut_and_its_fill() {
    let mut e = red_box();
    assert!(red(middle(&mut e, json!({}))));
    // cut through the middle, keeping the back: the cut surface is the dark fill, not the red paint
    let cut = middle(&mut e, json!({"clip": [0, 0, 0, 0, 1, 0]}));
    assert!(!red(cut) && cut[0] < 200, "{cut:?}");
    // the other side kept: the front as it was
    assert!(red(middle(&mut e, json!({"clip": [0, 0, 0, 0, -1, 0]}))));
    // all of it cut away: the sky. A plane with no direction cuts nothing
    assert!(!red(middle(&mut e, json!({"clip": [0, 5, 0, 0, 1, 0]}))));
    assert!(red(middle(&mut e, json!({"clip": [0, 5, 0, 0, 0, 0]}))));
}

#[test]
fn a_quick_picture_in_perspective_fills_its_cut_too() {
    // (what a perspective view on a Layout page is drawn with)
    let e = red_box();
    let mid = |e: &Engine, clip, blueprint| {
        let camera = Some(sketchcraft::render::CameraSpec { eye: [0.0, -12.0, 1.0], target: [0.0, 0.0, 1.0], fov: 30.0 });
        sketchcraft::render::render(&e.model, &sketchcraft::render::RenderOpts { width: 64, height: 48, camera, grid: false, clip, blueprint, ..Default::default() }).get_pixel(32, 24).0
    };
    let cut = Some([0.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
    assert!(red(mid(&e, None, false)));
    let dark = mid(&e, cut, false);
    assert!(!red(dark) && dark[0] < 100, "{dark:?}");
    // on a blueprint the fill is pale
    assert!(mid(&e, cut, true)[0] > mid(&e, None, true)[0]);
}

#[test]
fn a_picture_built_up_in_passes_starts_again_when_the_cut_changes() {
    let mut e = red_box();
    let one = json!({"progressive": true, "samples": 8});
    assert!(red(middle(&mut e, one.clone())));
    let mut cut = one;
    cut["clip"] = json!([0, 0, 0, 0, 1, 0]);
    assert!(!red(middle(&mut e, cut)));
}

#[test]
fn a_parallel_scene_is_placed_on_a_page_in_parallel_with_its_cut() {
    let mut e = red_box();
    let cam = json!({"cmd": "save_view", "eye": [0, -10, 1], "target": [0, 0, 1], "fov": 40, "section": [0, 0, 0, 0, 1, 0]});
    let sheet = ok(&mut e, json!({"cmd": "sheet_add"}))["sheet"].clone();
    // 7.28 m tall in a 100 mm frame: 1:72.8, so 1:100
    for (name, parallel, scale) in [("Flat", true, 100.0), ("Deep", false, 100.0), ("Set", true, 25.0)] {
        let mut c = cam.clone();
        c["name"] = json!(name);
        c["style"] = json!({"parallel": parallel});
        ok(&mut e, c);
        let mut add = json!({"cmd": "viewport_add", "sheet": sheet, "from_view": name, "rect_mm": [10, 10, 150, 100]});
        if name == "Set" {
            add["scale"] = json!(25);
        }
        let id = ok(&mut e, add)["viewport"].as_u64().unwrap() as u32;
        let v = serde_json::to_value(&e.model.sheet_items[&id]).unwrap();
        assert_eq!((&v["view"]["parallel"], &v["scale"], &v["scene"]), (&json!(parallel), &json!(scale), &json!(name)));
    }
}

#[test]
fn a_parallel_scene_comes_back_parallel_from_a_sketchup_file() {
    let mut e = red_box();
    for (name, parallel) in [("Flat", true), ("Deep", false)] {
        ok(&mut e, json!({"cmd": "save_view", "name": name, "eye": [0, -10, 1], "target": [0, 0, 1], "fov": 40, "style": {"parallel": parallel}}));
    }
    let dir = std::env::temp_dir().join(format!("sc-parallel-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("scenes.skp");
    ok(&mut e, json!({"cmd": "export_skp", "path": path}));
    let mut back = Engine::new();
    ok(&mut back, json!({"cmd": "import_skp", "path": path}));
    std::fs::remove_dir_all(&dir).ok();
    let got: Vec<_> = back.model.views.iter().map(|v| (v.name.clone(), v.style.clone().unwrap()["parallel"].clone(), (v.fov * 1e6).round() / 1e6)).collect();
    assert_eq!(got, [("Flat".to_string(), json!(true), 40.0), ("Deep".to_string(), json!(false), 40.0)]);
}

/// the area of the cut's dark fill, as the 3D view gets it
fn filled(e: &mut Engine) -> f64 {
    let r = ok(e, json!({"cmd": "section", "origin": [0, 0, 0], "normal": [0, 1, 0]}));
    let f: Vec<f64> = r["fill"].as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
    f.chunks_exact(9).map(|t| ((t[3] - t[0]) * (t[8] - t[2]) - (t[6] - t[0]) * (t[5] - t[2])).abs() / 2.0).sum()
}
fn bar(e: &mut Engine, x: [f64; 2], z: [f64; 2]) {
    let f = ok(e, json!({"cmd": "rect", "from": [x[0], -1, z[0]], "to": [x[1], 1, z[0]]}))["face"].clone();
    ok(e, json!({"cmd": "pushpull", "face": f, "distance": z[1] - z[0]}));
}

#[test]
fn a_beam_that_crosses_a_post_is_filled_and_is_no_hole_in_it() {
    // one part, two boxes that go through each other, as a frame from a SketchUp file has them (#942)
    use sketchcraft::components::WFace;
    use glam::DVec3;
    let mut faces: Vec<WFace> = vec![];
    let mut e = Engine::new();
    ok(&mut e, json!({"cmd": "begin_group", "name": "Post"}));
    bar(&mut e, [0.0, 0.2], [0.0, 2.4]);
    ok(&mut e, json!({"cmd": "end_group"}));
    ok(&mut e, json!({"cmd": "begin_group", "name": "Beam"}));
    bar(&mut e, [0.05, 9.0], [2.0, 2.3]);
    ok(&mut e, json!({"cmd": "end_group"}));
    let all = e.model.world_faces();
    let owner = all[0].cut;
    faces.extend(all.into_iter().map(|mut f| {
        f.cut = owner;
        f
    }));
    let cut = e.model.section_of(&faces, DVec3::ZERO, DVec3::Y, &e.model.drafting).unwrap();
    assert_eq!(cut.regions.len(), 2);
    assert!(cut.regions.iter().all(|r| r.holes.is_empty()));
    let caps = sketchcraft::cutaway::caps(&e.model, &faces, (DVec3::ZERO, DVec3::Y));
    let area: f64 = caps.iter().flat_map(|c| &c.tris).map(|t| (t[1] - t[0]).cross(t[2] - t[0]).length() / 2.0).sum();
    assert!((area - (0.2 * 2.4 + 8.95 * 0.3)).abs() < 1e-6, "{area}");
}

#[test]
fn a_hole_in_a_cut_stays_open() {
    let mut e = Engine::new();
    ok(&mut e, json!({"cmd": "begin_group", "name": "Tube"}));
    bar(&mut e, [0.0, 2.0], [0.0, 2.0]);
    bar(&mut e, [0.5, 1.5], [0.5, 1.5]);
    ok(&mut e, json!({"cmd": "end_group"}));
    let a = filled(&mut e);
    assert!((a - 3.0).abs() < 1e-6, "{a}");
}

#[test]
fn a_cut_outline_that_touches_or_crosses_itself_is_filled_inside_only() {
    use glam::DVec3;
    let p = |x: f64, z: f64| DVec3::new(x, 0.0, z);
    let fill = |r: &[DVec3], holes: &[Vec<DVec3>]| {
        let both = [DVec3::Y, -DVec3::Y].map(|n| {
            let t = sketchcraft::geom::fill(r, holes, n, &mut Default::default());
            assert!(t.iter().all(|t| (t[1] - t[0]).cross(t[2] - t[0]).dot(n) > 0.0));
            t.iter().map(|t| (t[1] - t[0]).cross(t[2] - t[0]).length() / 2.0).sum::<f64>()
        });
        assert!((both[0] - both[1]).abs() < 1e-9, "{both:?}");
        both[0]
    };
    // a stair stringer from the file in #942: the triangulator filled 0.62 m² of it
    let stair = [
        (15.635630, 10.197338), (15.610230, 10.197338), (15.610230, 9.679813), (15.610230, 9.590913), (15.635630, 9.590913), (17.404740, 7.821803),
        (17.386780, 7.803842), (17.368819, 7.821803), (15.680531, 9.510091), (15.617670, 9.572953), (15.635630, 9.590913),
    ]
    .map(|(x, z)| p(x, z));
    let a = fill(&stair, &[]);
    assert!(a > 0.05 && a < 0.1, "{a}");
    // a bow tie: its two wings
    let a = fill(&[p(0.0, 0.0), p(2.0, 2.0), p(2.0, 0.0), p(0.0, 2.0)], &[]);
    assert!((a - 2.0).abs() < 1e-9, "{a}");
    // an ordinary outline with a hole is as it was
    let sq = |a: f64, b: f64| vec![p(a, a), p(b, a), p(b, b), p(a, b)];
    assert!((fill(&sq(0.0, 3.0), &[sq(1.0, 2.0)]) - 8.0).abs() < 1e-9);
    // nothing to fill, or a broken point: no panic
    assert_eq!(sketchcraft::geom::fill(&[p(0.0, 0.0), p(1.0, 0.0), p(2.0, 0.0), p(1.0, 0.0)], &[], DVec3::Y, &mut Default::default()).len(), 0);
    sketchcraft::geom::fill(&[p(0.0, 0.0), p(f64::NAN, 0.0), p(2.0, 1.0), p(1.0, 0.0)], &[], DVec3::Y, &mut Default::default());
}

#[test]
fn a_face_lying_in_the_cut_does_not_show_through_its_fill() {
    // a red board whose face lies in the plane, across the cut of a red box
    let mut e = red_box();
    ok(&mut e, json!({"cmd": "begin_group", "name": "Board"}));
    let f = ok(&mut e, json!({"cmd": "polygon", "points": [[-1, 0, 0.2], [1, 0, 0.2], [1, 0, 1.8], [-1, 0, 1.8]]}))["face"].clone();
    ok(&mut e, json!({"cmd": "paint", "ids": [f], "color": [0.9, 0.05, 0.05]}));
    ok(&mut e, json!({"cmd": "end_group"}));
    let p = middle(&mut e, json!({"clip": [0, 0, 0, 0, 1, 0]}));
    assert!(!red(p), "{p:?}");
}

#[test]
fn an_outline_that_crosses_itself_thousands_of_times_is_quick_to_fill() {
    use glam::DVec3;
    let star = |n: usize, step: usize| -> Vec<DVec3> { (0..n).map(|i| (i * step % n) as f64 / n as f64 * std::f64::consts::TAU).map(|a| DVec3::new(a.cos(), a.sin(), 0.0)).collect() };
    let began = std::time::Instant::now();
    let area = |t: &[[DVec3; 3]]| t.iter().map(|[a, b, c]| (*b - *a).cross(*c - *a).length() / 2.0).sum::<f64>();
    // the five-pointed star: its points, and not its middle
    let five = sketchcraft::geom::fill(&star(5, 2), &[], DVec3::Z, &mut Default::default());
    let (long, short) = (1.0f64, (std::f64::consts::PI / 10.0).sin() / (std::f64::consts::PI * 3.0 / 10.0).sin());
    let whole = 5.0 * long * short * (std::f64::consts::PI / 5.0).sin();
    let middle = 2.5 * short * short * (std::f64::consts::TAU / 5.0).sin();
    assert!((area(&five) - (whole - middle)).abs() < 1e-6, "{} of {}", area(&five), whole - middle);
    for (n, step) in [(399, 25), (399, 199), (799, 399)] {
        let t = sketchcraft::geom::fill(&star(n, step), &[], DVec3::Z, &mut Default::default());
        assert!(t.len() < 100_000, "{n}/{step}: {} triangles", t.len());
    }
    assert!(began.elapsed().as_secs() < 20, "{:?}", began.elapsed());
}

#[test]
fn a_filled_scribble_covers_what_lies_inside_an_odd_number_of_turns() {
    use glam::DVec3;
    // the same numbers every time
    let mut seed = 12345u64;
    let mut rnd = || {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        (seed >> 33) as f64 / (1u64 << 31) as f64
    };
    let inside = |ring: &[DVec3], p: DVec3| (0..ring.len()).filter(|&i| { let (a, b) = (ring[i], ring[(i + 1) % ring.len()]); (a.y > p.y) != (b.y > p.y) && p.x < a.x + (p.y - a.y) / (b.y - a.y) * (b.x - a.x) }).count();
    for n in [5, 9, 17, 40] {
        for _ in 0..10 {
            let outer: Vec<DVec3> = (0..n).map(|_| DVec3::new(rnd(), rnd(), 0.0)).collect();
            let hole: Vec<DVec3> = (0..5).map(|_| DVec3::new(0.3 + rnd() * 0.4, 0.3 + rnd() * 0.4, 0.0)).collect();
            let tris = sketchcraft::geom::fill(&outer, &[hole.clone()], DVec3::Z, &mut Default::default());
            let wrong = (0..400).filter(|_| {
                let p = DVec3::new(rnd(), rnd(), 0.0);
                let odd = (inside(&outer, p) + inside(&hole, p)) % 2 == 1;
                odd != tris.iter().any(|t| inside(t, p) % 2 == 1)
            }).count();
            assert_eq!(wrong, 0, "{n} corners");
        }
    }
}

#[test]
fn a_thousand_scribbles_in_one_cut_share_one_limit() {
    use glam::DVec3;
    let ring = |n: usize, step: usize| -> Vec<DVec3> { (0..n).map(|i| (i * step % n) as f64 / n as f64 * std::f64::consts::TAU).map(|a| DVec3::new(a.cos(), a.sin(), 0.0)).collect() };
    let star = ring(199, 99);
    let began = std::time::Instant::now();
    let mut left = Default::default();
    let all: usize = (0..1000).map(|_| sketchcraft::geom::fill(&star, &[], DVec3::Z, &mut left).len()).sum();
    assert!(all < 1_000_000, "{all} triangles");
    // longer ones than are filled, too; a plain outline as long as that still is
    let long = ring(1999, 999);
    let mut left = Default::default();
    (0..100).for_each(|_| drop(sketchcraft::geom::fill(&long, &[], DVec3::Z, &mut left)));
    assert_eq!(sketchcraft::geom::fill(&ring(2000, 1), &[], DVec3::Z, &mut Default::default()).len(), 1998);
    assert!(began.elapsed().as_secs() < 20, "{:?}", began.elapsed());
}
