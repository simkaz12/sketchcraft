//! A real time after sunset still allows lamps and an embedded environment to light the scene.
use serde_json::{json, Value};
use sketchcraft::Engine;

fn run(e: &mut Engine, cmd: Value) -> Value {
    let r = e.exec_json(&cmd.to_string());
    assert_eq!(r["ok"], true, "{cmd} -> {r}");
    r
}

#[test]
fn midnight_renders_without_direct_sun() {
    let mut e = Engine::new();
    run(&mut e, json!({"cmd":"rect","from":[-2,-2,0],"to":[2,2,0]}));
    let mut cmd = json!({"cmd":"photoreal","date":"2026-06-21","time":"00:00","utc_offset":-6,
        "samples":2,"width":32,"height":24,"sun_strength":8,"sky_strength":0,"denoise":false});
    let night = run(&mut e, cmd.clone());
    assert!(night["sun"]["altitude"].as_f64().unwrap() < 0.0);
    cmd["sun_strength"] = json!(0);
    assert_eq!(night["data"], run(&mut e, cmd)["data"]);
}

#[test]
fn a_glowing_material_stays_visible_at_midnight_without_sky_light() {
    let mut e = Engine::new();
    let face = run(&mut e, json!({"cmd":"rect","from":[-2,-2,0],"to":[2,2,0]}))["face"].clone();
    let cmd = json!({"cmd":"photoreal","date":"2026-06-21","time":"00:00","utc_offset":-6,
        "camera":{"eye":[0,-2,2],"target":[0,0,0],"fov":45},
        "width":32,"height":24,"samples":2,"sky_strength":0,"ground":false,"denoise":false});
    let dark = run(&mut e, cmd.clone());
    run(&mut e, json!({"cmd":"material","name":"Lamp","color":[1.0,0.8,0.6],"emission":6}));
    run(&mut e, json!({"cmd":"paint","ids":[face],"material":"Lamp"}));
    let lit = run(&mut e, cmd);
    assert!(lit["data"].is_string());
    assert_ne!(dark["data"], lit["data"]);
}
