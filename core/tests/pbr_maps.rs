//! PBR sets (#44): roughness, metalness and normal maps on a material, kept in the file, handed to glTF and read by the
//! path tracer. The pictures are a CC0 ambientCG set (tests/fixtures/pbr, see its README).

use base64::Engine as _;
use serde_json::{json, Value};
use sketchcraft::Engine;

const SIDE: u32 = 48;
/// Write the renders here (as PNG) to look at them: `PBR_SAMPLE_DIR=/some/folder cargo test --test pbr_maps`.
const SAMPLE_DIR_ENV: &str = "PBR_SAMPLE_DIR";

fn run(e: &mut Engine, v: Value) -> Value {
    let r = e.exec_json(&v.to_string());
    assert_eq!(r["ok"], true, "{v} -> {r}");
    r
}

fn fixture(name: &str, mime: &str) -> String {
    let bytes = std::fs::read(format!("{}/tests/fixtures/pbr/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap();
    format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// A one-colour PNG data URL.
fn flat(rgb: [u8; 3]) -> String {
    let img = image::RgbImage::from_pixel(8, 8, image::Rgb(rgb));
    let mut png = Vec::new();
    img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
    format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
}

/// A 2 x 2 x 0.5 slab with the brick set's colour picture on it (one tile half a metre).
fn slab_with_bricks() -> Engine {
    let mut e = Engine::new();
    let g = run(&mut e, json!({"cmd":"begin_group","name":"Slab"}))["group"].as_u64().unwrap();
    let f = run(&mut e, json!({"cmd":"rect","from":[-1,-1,0],"to":[1,1,0]}))["face"].as_u64().unwrap();
    let up = e.model.normal(f as _).z > 0.0;
    run(&mut e, json!({"cmd":"pushpull","face":f,"distance": if up { 0.5 } else { -0.5 }}));
    run(&mut e, json!({"cmd":"end_group"}));
    run(&mut e, json!({"cmd":"texture","name":"Bricks","data":fixture("bricks_color.jpg", "image/jpeg"),"width":0.5,"height":0.5}));
    run(&mut e, json!({"cmd":"paint","ids":[g],"material":"Bricks"}));
    e
}

fn shoot(e: &mut Engine, eye: [f64; 3], sun: (f64, f64)) -> image::RgbImage {
    shoot_with(e, json!({"width":SIDE,"height":SIDE,"samples":24,"denoise":false,"camera":{"eye":eye,"target":[0,0,0.5],"fov":30},"sun_azimuth":sun.0,"sun_altitude":sun.1}))
}

fn shoot_with(e: &mut Engine, mut cmd: Value) -> image::RgbImage {
    cmd["cmd"] = json!("photoreal");
    let r = run(e, cmd);
    let b64 = r["data"].as_str().unwrap().strip_prefix("data:image/png;base64,").unwrap();
    image::load_from_memory(&base64::engine::general_purpose::STANDARD.decode(b64).unwrap()).unwrap().to_rgb8()
}

fn lum(p: &image::Rgb<u8>) -> f32 {
    0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32
}

fn mean_abs_diff(a: &image::RgbImage, b: &image::RgbImage) -> f32 {
    a.pixels().zip(b.pixels()).map(|(p, q)| (lum(p) - lum(q)).abs()).sum::<f32>() / (a.width() * a.height()) as f32
}

fn brightest(img: &image::RgbImage) -> f32 {
    img.pixels().map(lum).fold(0.0, f32::max)
}

fn save(name: &str, img: &image::RgbImage) {
    if let Ok(dir) = std::env::var(SAMPLE_DIR_ENV) {
        let scale = (384 / img.width()).max(1);
        let big = image::imageops::resize(img, img.width() * scale, img.height() * scale, image::imageops::FilterType::Nearest);
        big.save(std::path::Path::new(&dir).join(format!("{name}.png"))).unwrap();
    }
}

#[test]
fn maps_are_checked_kept_and_cleared() {
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness_map":fixture("bricks_roughness.jpg", "image/jpeg"),"normal_map":fixture("bricks_normal.jpg", "image/jpeg"),"normal_strength":9.0}));
    let m = e.model.materials["Bricks"].maps.clone().unwrap();
    assert!(m.roughness.is_some() && m.normal.is_some() && m.metalness.is_none());
    assert_eq!(m.normal_strength, sketchcraft::model::MAX_NORMAL_STRENGTH, "the strength is held to its range");

    // the file keeps them, and a file from before them opens unchanged
    let text = serde_json::to_string(&e.model).unwrap();
    let back: sketchcraft::model::Model = serde_json::from_str(&text).unwrap();
    assert_eq!(back.materials["Bricks"].maps, Some(m));
    let mut old = serde_json::to_value(&e.model).unwrap();
    old["materials"]["Bricks"].as_object_mut().unwrap().remove("maps");
    let old: sketchcraft::model::Model = serde_json::from_value(old).unwrap();
    assert!(old.materials["Bricks"].maps.is_none() && old.materials["Bricks"].texture.is_some());

    // an older build would drop them on save, so the file says it needs them (and one with none doesn't)
    assert!(sketchcraft::format::to_string(&e.model).unwrap().contains("\"material_maps\""));
    assert!(!sketchcraft::format::to_string(&slab_with_bricks().model).unwrap().contains("material_maps"));

    // something that isn't a picture is refused, and nothing changes
    let bad = e.exec_json(&json!({"cmd":"material","name":"Bricks","metalness_map":"data:image/png;base64,AAAA"}).to_string());
    assert_eq!(bad["ok"], false);
    assert!(e.model.materials["Bricks"].maps.as_ref().unwrap().metalness.is_none());

    // "" takes a map off; with none left the material has no maps at all
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness_map":"","normal_map":""}));
    assert!(e.model.materials["Bricks"].maps.is_none());

    // a strength alone doesn't make maps; a plain-colour material can't hold maps (there is no picture to lay them by)
    run(&mut e, json!({"cmd":"material","name":"Bricks","normal_strength":2.0}));
    assert!(e.model.materials["Bricks"].maps.is_none());
    run(&mut e, json!({"cmd":"material","name":"Plain","color":[0.5,0.5,0.5]}));
    let r = e.exec_json(&json!({"cmd":"material","name":"Plain","normal_map":fixture("bricks_normal.jpg", "image/jpeg")}).to_string());
    assert_eq!(r["ok"], false);
}

#[test]
fn a_plugin_may_set_maps_as_it_may_set_a_material() {
    let mut e = slab_with_bricks();
    let v = json!({"cmd":"material","name":"Bricks","roughness_map":fixture("bricks_roughness.jpg", "image/jpeg")});
    let r = e.exec_value_as(&sketchcraft::policy::Caller::Plugin, v);
    assert_eq!(r["ok"], true, "{r}");
    assert!(e.model.materials["Bricks"].maps.is_some());
}

#[test]
fn roughness_decides_how_sharp_the_sun_shows_in_the_surface() {
    // the camera stands where the sun's mirror image is (the slab's top is flat)
    let sun = (200.0, 40.0);
    let s = sketchcraft::pt::sun_dir(sun.0, sun.1);
    let eye = [-s.x * 12.0, -s.y * 12.0, s.z * 12.0 + 0.5];
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness":0.05}));
    let glossy = shoot(&mut e, eye, sun);
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness":0.95}));
    let matte = shoot(&mut e, eye, sun);
    // the same, from pictures: black is mirror-smooth, white is matte, and the material has no number of its own
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness":0.0}));
    let mut e2 = slab_with_bricks();
    run(&mut e2, json!({"cmd":"material","name":"Bricks","roughness_map":flat([0, 0, 0])}));
    let glossy_map = shoot(&mut e2, eye, sun);
    run(&mut e2, json!({"cmd":"material","name":"Bricks","roughness_map":flat([255, 255, 255])}));
    let matte_map = shoot(&mut e2, eye, sun);
    for (name, img) in [("roughness_low", &glossy), ("roughness_high", &matte), ("roughness_map_black", &glossy_map), ("roughness_map_white", &matte_map)] {
        save(name, img);
    }
    assert!(brightest(&glossy) > 1.4 * brightest(&matte), "the sun's highlight: {} against {}", brightest(&glossy), brightest(&matte));
    assert!(brightest(&glossy_map) > 1.4 * brightest(&matte_map), "from pictures: {} against {}", brightest(&glossy_map), brightest(&matte_map));
    assert!(brightest(&matte) > 20.0, "not black");
}

#[test]
fn a_normal_map_changes_the_shading_and_a_flat_one_does_not() {
    // low sun across the slab, so every bump throws light and shade
    let sun = (60.0, 22.0);
    let eye = [0.0, -6.0, 6.0];
    let mut e = slab_with_bricks();
    let plain = shoot(&mut e, eye, sun);
    // a normal picture that is flat everywhere ((128, 128, 255) is straight out of the surface)
    run(&mut e, json!({"cmd":"material","name":"Bricks","normal_map":flat([128, 128, 255])}));
    let flat_map = shoot(&mut e, eye, sun);
    run(&mut e, json!({"cmd":"material","name":"Bricks","normal_map":fixture("bricks_normal.jpg", "image/jpeg")}));
    let bumpy = shoot(&mut e, eye, sun);
    run(&mut e, json!({"cmd":"material","name":"Bricks","normal_strength":0.0}));
    let off = shoot(&mut e, eye, sun);
    for (name, img) in [("normal_none", &plain), ("normal_flat", &flat_map), ("normal_bricks", &bumpy)] {
        save(name, img);
    }
    let (noise, change) = (mean_abs_diff(&plain, &flat_map), mean_abs_diff(&plain, &bumpy));
    assert!(change > 1.0 && change > 10.0 * noise, "the bricks' normals change the shading ({change}) well beyond the render's own noise ({noise})");
    assert!(mean_abs_diff(&plain, &off) < 0.3 * change, "strength 0 is no bumps");
}

#[test]
fn glb_carries_the_maps() {
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness_map":fixture("bricks_roughness.jpg", "image/jpeg"),"normal_map":fixture("bricks_normal.jpg", "image/jpeg"),"normal_strength":1.5}));
    let path = std::env::temp_dir().join(format!("pbr-{}.glb", std::process::id()));
    sketchcraft::export::write_glb(&e.model, path.to_str().unwrap()).unwrap();
    let bytes = std::fs::read(&path).unwrap();
    let _ = std::fs::remove_file(&path);
    let json_len = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    let doc: Value = serde_json::from_slice(&bytes[20..20 + json_len]).unwrap();
    let mat = doc["materials"].as_array().unwrap().iter().find(|m| m["pbrMetallicRoughness"]["baseColorTexture"].is_object()).expect("the brick material");
    assert!(mat["pbrMetallicRoughness"]["metallicRoughnessTexture"].is_object(), "{mat}");
    assert_eq!(mat["pbrMetallicRoughness"]["roughnessFactor"], 1.0, "a picture alone sets the roughness");
    assert_eq!(mat["pbrMetallicRoughness"]["metallicFactor"], 0.0, "no metalness picture: its own number");
    assert_eq!(mat["normalTexture"]["scale"], 1.5);
    assert_eq!(doc["images"].as_array().unwrap().len(), 3);
}

// ----- HDRI (#44) ------------------------------------------------------------------------------------------------

fn sky_file() -> String {
    fixture("sky_256.hdr", "application/octet-stream")
}

/// A .hdr (flat scanlines) of 64 x 32: a bright patch 30 degrees above the horizon straight toward +X, a dim even sky elsewhere.
fn patch_file() -> String {
    let mut f = b"#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 32 +X 64\n".to_vec();
    for y in 0..32 {
        for x in 0..64 {
            f.extend_from_slice(&if (30..34).contains(&x) && (9..13).contains(&y) { [200, 190, 170, 134] } else { [90, 100, 120, 126] });
        }
    }
    format!("data:application/octet-stream;base64,{}", base64::engine::general_purpose::STANDARD.encode(f))
}

fn centre_lum(img: &image::RgbImage) -> f32 {
    let (w, h) = img.dimensions();
    let mut sum = 0.0;
    for y in h / 2 - 4..h / 2 + 4 {
        for x in w / 2 - 4..w / 2 + 4 {
            sum += lum(img.get_pixel(x, y));
        }
    }
    sum / 64.0
}

#[test]
fn an_hdri_is_checked_kept_and_cleared() {
    let mut e = slab_with_bricks();
    assert!(e.exec_json(&json!({"cmd":"hdri","rotation":10.0}).to_string())["ok"] == false, "nothing to turn yet");
    let r = run(&mut e, json!({"cmd":"hdri","data":sky_file(),"rotation":-90.0,"strength":99.0}));
    assert_eq!(r["hdri"]["size"], json!([256, 128]));
    let h = e.model.hdri.clone().unwrap();
    assert_eq!((h.rotation, h.strength), (270.0, sketchcraft::hdri::MAX_STRENGTH), "turned into 0..360 and held to its range");
    // turning it keeps the picture
    run(&mut e, json!({"cmd":"hdri","rotation":45.0}));
    assert_eq!(e.model.hdri.as_ref().unwrap().data, h.data);
    // the file keeps it; a file from before it opens unchanged
    let back: sketchcraft::model::Model = serde_json::from_str(&serde_json::to_string(&e.model).unwrap()).unwrap();
    assert_eq!(back.hdri, e.model.hdri);
    let mut old = serde_json::to_value(&e.model).unwrap();
    old.as_object_mut().unwrap().remove("hdri");
    assert!(serde_json::from_value::<sketchcraft::model::Model>(old).unwrap().hdri.is_none());
    // what isn't a usable HDRI is refused, and the one set stays
    for bad in ["not base64 !!", "data:image/png;base64,AAAA", &fixture("bricks_color.jpg", "image/jpeg")] {
        let r = e.exec_json(&json!({"cmd":"hdri","data":bad}).to_string());
        assert_eq!(r["ok"], false, "{bad:.30}");
    }
    assert_eq!(e.model.hdri.as_ref().unwrap().data, h.data);
    // a plugin or an agent may light a model as it may paint it
    let r = e.exec_value_as(&sketchcraft::policy::Caller::Plugin, json!({"cmd":"hdri","strength":2.0}));
    assert_eq!(r["ok"], true, "{r}");
    run(&mut e, json!({"cmd":"hdri","clear":true}));
    assert!(e.model.hdri.is_none());
}

#[test]
fn an_hdri_lights_and_shows_behind_the_model() {
    let mut e = slab_with_bricks();
    let cam = json!({"eye":[7,-6,0.9],"target":[0,0,1.1],"fov":42});
    let shot = |e: &mut Engine| shoot_with(e, json!({"width":96,"height":64,"samples":24,"denoise":false,"camera":cam,"sun_azimuth":200,"sun_altitude":40}));
    let plain = shot(&mut e);
    run(&mut e, json!({"cmd":"hdri","data":sky_file()}));
    let lit = shot(&mut e);
    run(&mut e, json!({"cmd":"hdri","strength":0.2}));
    let dim = shot(&mut e);
    save("hdri_plain_sky", &plain);
    save("hdri_kloofendal", &lit);
    save("hdri_kloofendal_dim", &dim);
    // not black; the picture's light is what lights it (a different picture than the plain sky), and strength scales it
    let mean = |i: &image::RgbImage| i.pixels().map(lum).sum::<f32>() / (i.width() * i.height()) as f32;
    assert!(mean(&lit) > 20.0, "not black: {}", mean(&lit));
    assert!(mean_abs_diff(&plain, &lit) > 2.0, "the HDRI is the light, not the plain sky");
    assert!(mean(&dim) < 0.7 * mean(&lit), "strength: {} against {}", mean(&dim), mean(&lit));
    // the camera sees the picture behind the model: the top row is sky blue in the Poly Haven picture
    let top = lit.get_pixel(48, 1);
    assert!(top[2] > top[0], "blue sky behind: {top:?}");
}

#[test]
fn turning_the_hdri_turns_the_light() {
    // a bright patch toward +X: the slab's +X side is lit with the picture as it is, and dark when it is turned half way round
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"hdri","data":patch_file()}));
    let side = |e: &mut Engine| shoot_with(e, json!({"width":48,"height":32,"samples":48,"denoise":false,"camera":{"eye":[6,0,0.25],"target":[0,0,0.25],"fov":28}}));
    let toward = side(&mut e);
    run(&mut e, json!({"cmd":"hdri","rotation":180.0}));
    let away = side(&mut e);
    save("hdri_patch_rotation_0", &toward);
    save("hdri_patch_rotation_180", &away);
    assert!(centre_lum(&toward) > 1.5 * centre_lum(&away), "lit side {} against turned away {}", centre_lum(&toward), centre_lum(&away));
}

#[test]
fn a_pbr_set_renders_under_an_hdri() {
    // the issue's test: a CC0 PBR set (colour, roughness, normal) under a CC0 HDRI
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness_map":fixture("bricks_roughness.jpg", "image/jpeg"),"normal_map":fixture("bricks_normal.jpg", "image/jpeg")}));
    run(&mut e, json!({"cmd":"hdri","data":sky_file(),"rotation":200.0}));
    let cam = json!({"eye":[3.2,-3.2,1.9],"target":[0,0,0.3],"fov":34});
    let with_set = shoot_with(&mut e, json!({"width":240,"height":150,"samples":48,"exposure":0.55,"camera":cam}));
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness_map":"","normal_map":""}));
    let without = shoot_with(&mut e, json!({"width":240,"height":150,"samples":48,"exposure":0.55,"camera":cam}));
    // the same set made metal: the roughness picture (times the number) decides how sharp the sky shows in it
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness_map":fixture("bricks_roughness.jpg", "image/jpeg"),"normal_map":fixture("bricks_normal.jpg", "image/jpeg"),"metalness":0.9}));
    let metal_rough = shoot_with(&mut e, json!({"width":240,"height":150,"samples":48,"exposure":0.55,"camera":cam}));
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness":0.25}));
    let metal_smooth = shoot_with(&mut e, json!({"width":240,"height":150,"samples":48,"exposure":0.55,"camera":cam}));
    save("pbr_set_metal_rough_under_hdri", &metal_rough);
    save("pbr_set_metal_smoother_under_hdri", &metal_smooth);
    assert!(mean_abs_diff(&metal_rough, &metal_smooth) > 0.5, "the roughness number scales the roughness picture");
    save("pbr_set_under_hdri", &with_set);
    save("pbr_colour_only_under_hdri", &without);
    assert!(brightest(&with_set) > 40.0, "not black");
    let diff = mean_abs_diff(&with_set, &without);
    assert!(diff > 0.5, "the roughness and normal pictures show: {diff}");
}

#[test]
fn the_scene_tells_the_window_about_maps_and_the_hdri_without_sending_the_hdri_each_time() {
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"material","name":"Bricks","roughness_map":fixture("bricks_roughness.jpg", "image/jpeg"),"normal_map":fixture("bricks_normal.jpg", "image/jpeg"),"normal_strength":2.0}));
    let scene = sketchcraft::scene::build(&e.model, None);
    let m = scene["materials"].as_array().unwrap().iter().find(|m| m["name"] == "Bricks").unwrap();
    assert_eq!(m["maps"]["normalStrength"], json!(2.0));
    assert!(m["maps"]["roughness"].is_string() && m["maps"]["normal"].is_string() && m["maps"]["metalness"].is_null());
    assert!(scene["hdri"].is_null(), "no HDRI, none in the scene");

    run(&mut e, json!({"cmd":"hdri","data":sky_file(),"rotation":30.0,"strength":1.5}));
    let first = sketchcraft::scene::build(&e.model, None)["hdri"].clone();
    assert_eq!((first["rotation"].as_f64(), first["strength"].as_f64()), (Some(30.0), Some(1.5)));
    assert!(first.get("data").is_none(), "the picture itself stays out of the scene");
    run(&mut e, json!({"cmd":"hdri","rotation":60.0}));
    assert_eq!(sketchcraft::scene::build(&e.model, None)["hdri"]["id"], first["id"], "turning it keeps the id: the window need not read the picture again");

    let info = run(&mut e, json!({"cmd":"hdri_info"}));
    assert_eq!(info["hdri"]["rotation"], json!(60.0));
    assert!(info["hdri"]["data"].as_str().is_some_and(|d| !d.is_empty()));
    let before = serde_json::to_string(&e.model).unwrap();
    run(&mut e, json!({"cmd":"hdri_info"}));
    assert_eq!(serde_json::to_string(&e.model).unwrap(), before, "reading it changes nothing");
}

/// Reading a material's big pictures stops at an agent's time limit.
#[test]
fn reading_pictures_keeps_to_the_time_limit() {
    let data = flat([9, 9, 9]);
    assert!(sketchcraft::texmap::decode_capped(&data).is_ok());
    let late = std::panic::catch_unwind(|| sketchcraft::deadline::scope(std::time::Duration::ZERO, || sketchcraft::texmap::decode_capped(&data).is_ok()));
    assert!(sketchcraft::deadline::is_exceeded(&*late.unwrap_err()));
}

/// A model file can hold anything where its HDRI should be; Blender is only ever given a real one.
#[cfg(unix)]
#[test]
fn blender_is_not_given_an_hdri_that_is_not_one() {
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"hdri","data":sky_file()}));
    let start = |e: &Engine| {
        let s = sketchcraft::blender::Setup {
            blender: std::path::Path::new("/usr/bin/true"), model: &e.model, eye: [3.0, 3.0, 2.0], target: [0.0; 3],
            fov: 40.0, sun: [0.0, 0.5, 1.0], width: 8, height: 8, samples: 1, extra: json!({}), animation: None,
        };
        sketchcraft::blender::start(s).err().map(|e| e.to_string())
    };
    assert_eq!(start(&e), None);
    let tiff = format!("data:image/vnd.radiance;base64,{}", base64::engine::general_purpose::STANDARD.encode(b"II*\0 not an hdri"));
    e.model.hdri.as_mut().unwrap().data = tiff.into();
    assert!(start(&e).unwrap().contains("HDRI"));
}

/// A file from outside may say its HDRI is any size, and the window makes room for what it says: such a one is dropped on opening.
#[test]
fn an_oversized_hdri_in_a_file_is_dropped_on_opening() {
    let path = std::env::temp_dir().join(format!("hdri-size-{}.sketchcraft", std::process::id()));
    for (h, w, kept) in [(14500, 14500, false), (2048, 4096, true)] {
        let mut e = slab_with_bricks();
        run(&mut e, json!({"cmd":"hdri","data":sky_file()}));
        let head = format!("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y {h} +X {w}\n");
        e.model.hdri.as_mut().unwrap().data = base64::engine::general_purpose::STANDARD.encode(head).into();
        std::fs::write(&path, sketchcraft::format::to_string(&e.model).unwrap()).unwrap();
        let mut e = Engine::new();
        run(&mut e, json!({"cmd":"open","path":path}));
        assert_eq!(e.model.hdri.is_some(), kept, "{w} x {h}");
        assert!(!e.model.faces.is_empty() || !e.model.groups.is_empty());
    }
    let _ = std::fs::remove_file(path);
}

#[test]
fn saved_views_share_the_sky_image_but_keep_their_own_lighting() {
    let mut e = slab_with_bricks();
    run(&mut e, json!({"cmd":"hdri","data":sky_file(),"rotation":90.0,"strength":4.0}));
    let hdri = sketchcraft::scene::build(&e.model, None)["hdri"].clone();
    let render = json!({"hdri":hdri,"quality":"good","settings":{"ev":-2.0}});
    run(&mut e, json!({"cmd":"save_view","name":"Moon","eye":[2,3,4],"target":[0,0,0],"fov":39,"style":{"render":render}}));
    e.model = serde_json::from_str(&serde_json::to_string(&e.model).unwrap()).unwrap();
    run(&mut e, json!({"cmd":"hdri","rotation":0.0,"strength":1.0}));
    let scene = run(&mut e, json!({"cmd":"show_view","name":"Moon"}));
    assert_eq!(scene["style"]["render"], render);
    assert_eq!(sketchcraft::scene::build(&e.model, None)["hdri"], hdri);
    e.model.views[0].style = Some(json!({"render":{"hdri":{"id":"another picture","strength":9.0}}}));
    run(&mut e, json!({"cmd":"show_view","name":"Moon"}));
    assert_eq!(e.model.hdri.unwrap().strength, 4.0);
}
