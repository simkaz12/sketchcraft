//! Blueprint trace (#530): `trace_plan` over the feasibility prototype's plan set (25 plans drawn in
//! three styles) and scored the way the prototype's scorer does:
//!   walls    a sampled point of one set's centrelines is covered if within 10 cm of the other's (length-weighted, both ways)
//!   openings matched by centre within 20 cm, same orientation; "door" is door or passage, "window" is window
//!   stairs   matched by centre within 50 cm
//! The images are in core/tests/data/blueprint (made once by the prototype's renderer: `solid` thick black walls, `hollow`
//! double-line walls, `scan` a rotated, blurred, noisy JPEG). The tracer is told the scale only, as the person's two clicks
//! and a typed length would tell it. Run `cargo test --release --test plan_trace -- --nocapture` for the numbers.
use base64::Engine as _;
use serde_json::{json, Value};
use sketchcraft::policy::{permits, vet, Caller};
use sketchcraft::Engine;
use std::path::PathBuf;

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/data/blueprint")
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn run(e: &mut Engine, v: Value) -> Value {
    e.exec_json(&v.to_string())
}

type P = (f64, f64);

#[derive(Default, Clone)]
struct Tally {
    wall_rec: (f64, f64),
    wall_prec: (f64, f64),
    wall_err: Vec<f64>,
    door: (usize, usize, usize),
    door_err: Vec<f64>,
    window: (usize, usize, usize),
    window_err: Vec<f64>,
    stairs: (usize, usize, usize),
    plans: usize,
}

fn f(v: &Value, k: &str) -> f64 {
    v[k].as_f64().unwrap_or_else(|| panic!("{k} in {v}"))
}

fn sample(a: P, b: P) -> Vec<P> {
    let n = (((b.0 - a.0).hypot(b.1 - a.1) / 0.05) as usize + 1).max(2);
    (0..n).map(|i| (a.0 + (b.0 - a.0) * i as f64 / (n - 1) as f64, a.1 + (b.1 - a.1) * i as f64 / (n - 1) as f64)).collect()
}

fn dist(p: P, s: &(P, P)) -> f64 {
    let (a, b) = *s;
    let d = (b.0 - a.0, b.1 - a.1);
    let l2 = d.0 * d.0 + d.1 * d.1;
    let t = if l2 > 0.0 { (((p.0 - a.0) * d.0 + (p.1 - a.1) * d.1) / l2).clamp(0.0, 1.0) } else { 0.0 };
    (p.0 - (a.0 + t * d.0)).hypot(p.1 - (a.1 + t * d.1))
}

/// (covered length, total length, distances of the covered samples) of `of` against `against`
fn coverage(of: &[(P, P)], against: &[(P, P)]) -> (f64, f64, Vec<f64>) {
    let (mut cov, mut tot, mut errs) = (0.0, 0.0, vec![]);
    for s in of {
        let pts = sample(s.0, s.1);
        let len = (s.1 .0 - s.0 .0).hypot(s.1 .1 - s.0 .1);
        let ds: Vec<f64> = pts.iter().map(|p| against.iter().map(|a| dist(*p, a)).fold(1e9, f64::min)).collect();
        cov += len * ds.iter().filter(|d| **d <= 0.10).count() as f64 / ds.len() as f64;
        tot += len;
        errs.extend(ds.iter().filter(|d| **d <= 0.10));
    }
    (cov, tot, errs)
}

/// greedy nearest matching by centre distance (same orientation); the matched distances
fn matching(truth: &[(P, bool)], found: &[(P, bool)]) -> Vec<f64> {
    let mut pairs = vec![];
    for (i, t) in truth.iter().enumerate() {
        for (j, o) in found.iter().enumerate() {
            let d = (t.0 .0 - o.0 .0).hypot(t.0 .1 - o.0 .1);
            if t.1 == o.1 && d <= 0.20 {
                pairs.push((d, i, j));
            }
        }
    }
    pairs.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let (mut ui, mut uj, mut out) = (vec![false; truth.len()], vec![false; found.len()], vec![]);
    for (d, i, j) in pairs {
        if !ui[i] && !uj[j] {
            ui[i] = true;
            uj[j] = true;
            out.push(d);
        }
    }
    out
}

/// Trace one image the way the plugin does (ready the picture, then trace it) and score it against the truth.
fn score(e: &mut Engine, label: &str, path: &std::path::Path, bytes: &[u8], truth: &Value, s: f64, ox: f64, oy: f64, t: &mut Tally) {
    let ready = run(e, json!({"cmd": "trace_plan", "data": b64(bytes)}));
    assert_eq!(ready["ok"], true, "{ready}");
    let image = ready["image"].as_str().unwrap().to_string();
    // a picture over 2400 px is shrunk: the person's clicks are on what is shown, so scale and origin follow it
    let (ow, _) = image::image_dimensions(path).unwrap();
    let k = ready["width"].as_f64().unwrap() / ow as f64;
    let (s, ox, oy) = (s * k, ox * k, oy * k);
    assert!(image.starts_with("data:image/png;base64,"));
    let r = run(e, json!({"cmd": "trace_plan", "data": image, "scale": s, "deskew": false}));
    assert_eq!(r["ok"], true, "{r}");
    if let Some(d) = std::env::var("PLAN_DRAW").ok().filter(|_| std::env::var("PLAN_ONLY").is_ok_and(|o| o.split(',').any(|o| o == label))) {
        // what was found, over the picture: walls red, doors blue, passages pink, windows cyan, stairs green
        let (_, b) = image.split_once(',').unwrap();
        let mut im = image::load_from_memory(&base64::engine::general_purpose::STANDARD.decode(b).unwrap()).unwrap().to_rgb8();
        let mut fill = |x0: f64, y0: f64, x1: f64, y1: f64, c: [u8; 3]| {
            for y in y0.max(0.0) as u32..(y1.max(0.0) as u32).min(im.height()) {
                for x in x0.max(0.0) as u32..(x1.max(0.0) as u32).min(im.width()) {
                    let p = im.get_pixel_mut(x, y);
                    p.0 = [0, 1, 2].map(|i| (p.0[i] / 2).saturating_add(c[i] / 2));
                }
            }
        };
        for w in r["walls"].as_array().unwrap() {
            let t = f(w, "thickness") / 2.0;
            let (h, v) = if w["y0"] == w["y1"] { (0.0, t) } else { (t, 0.0) };
            fill(f(w, "x0").min(f(w, "x1")) - h, f(w, "y0").min(f(w, "y1")) - v, f(w, "x0").max(f(w, "x1")) + h, f(w, "y0").max(f(w, "y1")) + v, [255, 0, 0]);
        }
        for (k, c) in [("doors", [0, 0, 255]), ("passages", [255, 0, 255]), ("windows", [0, 255, 255])] {
            for o in r[k].as_array().unwrap() {
                let (a, b) = (f(o, "width") / 2.0, 0.15 * s);
                let (a, b) = if o["horizontal"] == true { (a, b) } else { (b, a) };
                fill(f(o, "x") - a, f(o, "y") - b, f(o, "x") + a, f(o, "y") + b, c);
            }
        }
        for t in r["stairs"].as_array().unwrap() {
            fill(f(t, "x"), f(t, "y"), f(t, "x") + f(t, "width"), f(t, "y") + f(t, "depth"), [0, 255, 0]);
        }
        im.save(format!("{d}/{}.png", label.replace(' ', "_"))).unwrap();
    }
    // pixels (y down) to the truth's metres (y up)
    let to_m = |x: f64, y: f64| -> P { ((x - ox) / s, (oy - y) / s) };
    let found_w: Vec<(P, P)> = r["walls"].as_array().unwrap().iter().map(|w| (to_m(f(w, "x0"), f(w, "y0")), to_m(f(w, "x1"), f(w, "y1")))).collect();
    let truth_w: Vec<(P, P)> = truth["walls"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| {
            let (lo, hi, c) = (f(w, "lo"), f(w, "hi"), f(w, "c"));
            if w["h"] == true { ((lo, c), (hi, c)) } else { ((c, lo), (c, hi)) }
        })
        .collect();
    let (rn, rd, _) = coverage(&truth_w, &found_w);
    let (pn, pd, errs) = coverage(&found_w, &truth_w);
    if std::env::var("PLAN_DEBUG").is_ok() && (rn < rd * 0.98 || pn < pd * 0.98) {
        eprintln!("{label}: wall R {:.2} P {:.2}", rn / rd, pn / pd);
    }
    t.wall_rec = (t.wall_rec.0 + rn, t.wall_rec.1 + rd);
    t.wall_prec = (t.wall_prec.0 + pn, t.wall_prec.1 + pd);
    t.wall_err.extend(errs);
    let items = |keys: &[&str]| -> Vec<(P, bool)> {
        let mut v = vec![];
        for k in keys {
            for o in r[*k].as_array().unwrap() {
                v.push((to_m(f(o, "x"), f(o, "y")), o["horizontal"] == true));
            }
        }
        v
    };
    let truth_o = |kinds: &[&str]| -> Vec<(P, bool)> {
        truth["openings"].as_array().unwrap().iter().filter(|o| kinds.contains(&o["kind"].as_str().unwrap())).map(|o| ((f(o, "x"), f(o, "y")), o["horiz"] == true)).collect()
    };
    for (kinds, keys, tally, errs) in [(&["door", "opening"][..], &["doors", "passages"][..], &mut t.door, &mut t.door_err), (&["window"][..], &["windows"][..], &mut t.window, &mut t.window_err)] {
        let (tr, fo) = (truth_o(kinds), items(keys));
        let m = matching(&tr, &fo);
        if std::env::var("PLAN_DEBUG").is_ok() && (m.len() < tr.len() || m.len() < fo.len()) {
            eprintln!("{label}: {} true {} found {} matched {}", keys[0], tr.len(), fo.len(), m.len());
        }
        *tally = (tally.0 + tr.len(), tally.1 + fo.len(), tally.2 + m.len());
        errs.extend(m);
    }
    // stairs, by centre
    let truth_s: Vec<P> = truth["stairs"].as_array().unwrap().iter().map(|s| {
        let r = &s["rect"];
        (r[0].as_f64().unwrap() + r[2].as_f64().unwrap() / 2.0, r[1].as_f64().unwrap() + r[3].as_f64().unwrap() / 2.0)
    }).collect();
    let found_s: Vec<P> = r["stairs"].as_array().unwrap().iter().map(|s| to_m(f(s, "x") + f(s, "width") / 2.0, f(s, "y") + f(s, "depth") / 2.0)).collect();
    let mut used = vec![false; found_s.len()];
    let mut hit = 0;
    for c in &truth_s {
        let best = found_s.iter().enumerate().filter(|(j, _)| !used[*j]).map(|(j, p)| (j, (p.0 - c.0).hypot(p.1 - c.1))).filter(|(_, d)| *d <= 0.5).min_by(|a, b| a.1.partial_cmp(&b.1).unwrap());
        if let Some((j, _)) = best {
            used[j] = true;
            hit += 1;
        }
    }
    t.stairs = (t.stairs.0 + truth_s.len(), t.stairs.1 + found_s.len(), t.stairs.2 + hit);
    t.plans += 1;
}

fn pct(n: usize, d: usize) -> f64 {
    if d == 0 { 1.0 } else { n as f64 / d as f64 }
}

fn report(style: &str, t: &Tally) -> [f64; 8] {
    let avg = |v: &[f64]| if v.is_empty() { 0.0 } else { 100.0 * v.iter().sum::<f64>() / v.len() as f64 };
    let r = [
        t.wall_prec.0 / t.wall_prec.1,
        t.wall_rec.0 / t.wall_rec.1,
        pct(t.door.2, t.door.1),
        pct(t.door.2, t.door.0),
        pct(t.window.2, t.window.1),
        pct(t.window.2, t.window.0),
        pct(t.stairs.2, t.stairs.1),
        pct(t.stairs.2, t.stairs.0),
    ];
    println!(
        "{style:<7} {:>2} plans  wall P {:>3.0}% R {:>3.0}% err {:.1} cm | door P {:>3.0}% R {:>3.0}% err {:.1} cm | window P {:>3.0}% R {:>3.0}% err {:.1} cm | stairs P {:>3.0}% R {:>3.0}%",
        t.plans, 100.0 * r[0], 100.0 * r[1], avg(&t.wall_err), 100.0 * r[2], 100.0 * r[3], avg(&t.door_err), 100.0 * r[4], 100.0 * r[5], avg(&t.window_err), 100.0 * r[6], 100.0 * r[7]
    );
    r
}

#[test]
fn the_prototypes_plans_trace_at_about_the_prototypes_scores() {
    let index: Value = serde_json::from_slice(&std::fs::read(dir().join("plans.json")).unwrap()).unwrap();
    let mut e = Engine::new();
    let mut by_style: std::collections::BTreeMap<String, Tally> = Default::default();
    for (pid, plan) in index.as_object().unwrap() {
        for (style, im) in plan["images"].as_object().unwrap() {
            let bytes = std::fs::read(dir().join(im["file"].as_str().unwrap())).unwrap();
            score(&mut e, &format!("{pid} {style}"), &dir().join(im["file"].as_str().unwrap()), &bytes, &plan["truth"], f(im, "S"), f(im, "ox"), f(im, "oy"), by_style.entry(style.clone()).or_default());
        }
    }
    println!("trace_plan over the prototype's plans (prototype, same images, in the comments):");
    let solid = report("solid", &by_style["solid"]);
    let hollow = report("hollow", &by_style["hollow"]);
    let scan = report("scan", &by_style["scan"]);
    assert_eq!(by_style["solid"].plans, 25);
    at_least("solid", solid, SOLID_MIN);
    at_least("hollow", hollow, HOLLOW_MIN);
    at_least("scan", scan, SCAN_MIN);
}

/// A worse scan of a clean plan than any the tracer was made with: tilted another way, blurred, faded, unevenly lit, noisy
/// and saved as a poor JPEG.
fn scanned(path: &std::path::Path, k: usize) -> Vec<u8> {
    let src = image::open(path).unwrap().to_luma8();
    let (w, h) = (src.width() as f64, src.height() as f64);
    let deg: f64 = [0.7, -2.3, 2.9, -0.5, 3.6][k % 5];
    let (s, c) = deg.to_radians().sin_cos();
    let (cx, cy) = (w / 2.0 - 0.5, h / 2.0 - 0.5);
    let mut seed = 0x9e37_79b9_7f4a_7c15u64 ^ (k as u64 + 1).wrapping_mul(0xd134_2543_de82_ef95);
    let mut rnd = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 40) as f64 / (1u64 << 24) as f64
    };
    let turned = image::GrayImage::from_fn(src.width(), src.height(), |x, y| {
        let (dx, dy) = (x as f64 - cx, y as f64 - cy);
        let (sx, sy) = (dx * c + dy * s + cx, -dx * s + dy * c + cy);
        if sx < 0.0 || sy < 0.0 || sx > w - 1.0 || sy > h - 1.0 {
            return image::Luma([255]);
        }
        let (x0, y0) = (sx as u32, sy as u32);
        let (fx, fy) = (sx - x0 as f64, sy - y0 as f64);
        let p = |x: u32, y: u32| src.get_pixel(x.min(src.width() - 1), y.min(src.height() - 1))[0] as f64;
        let v = p(x0, y0) * (1.0 - fx) * (1.0 - fy) + p(x0 + 1, y0) * fx * (1.0 - fy) + p(x0, y0 + 1) * (1.0 - fx) * fy + p(x0 + 1, y0 + 1) * fx * fy;
        image::Luma([v as u8])
    });
    let mut out = image::imageops::blur(&turned, 1.0 + 0.1 * (k % 4) as f32);
    for (x, y, p) in out.enumerate_pixels_mut() {
        let light = 226.0 - 22.0 * (x as f64 / w) - 10.0 * (y as f64 / h);
        let noise = (rnd() + rnd() + rnd() - 1.5) * 18.0;
        p[0] = (light - (255.0 - p[0] as f64) * 0.72 + noise).clamp(0.0, 255.0) as u8;
    }
    let mut jpg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpg, 50).encode_image(&out).unwrap();
    jpg
}

#[test]
fn thick_outside_walls_and_thin_partitions_are_both_walls() {
    // double lines at 80 px a metre: outside walls 0.35 m thick, one partition 0.1 m
    let mut im = image::GrayImage::from_pixel(1000, 760, image::Luma([255]));
    let mut frame = |x0: u32, y0: u32, x1: u32, y1: u32| {
        for (a, b, c, d) in [(x0, y0, x1, y0 + 2), (x0, y1 - 2, x1, y1), (x0, y0, x0 + 2, y1), (x1 - 2, y0, x1, y1)] {
            for y in b..d {
                for x in a..c {
                    im.put_pixel(x, y, image::Luma([0]));
                }
            }
        }
    };
    frame(100, 100, 900, 660);
    frame(128, 128, 480, 632);
    frame(488, 128, 872, 632);
    let mut png = Vec::new();
    im.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
    let r = run(&mut Engine::new(), json!({"cmd": "trace_plan", "data": b64(&png), "scale": 80, "deskew": false}));
    let walls = r["walls"].as_array().unwrap();
    assert_eq!(walls.len(), 5, "{r}");
    let thin: Vec<f64> = walls.iter().map(|w| f(w, "thickness")).filter(|t| *t < 14.0).collect();
    assert_eq!(thin.len(), 1, "{r}");
}

#[test]
fn scans_it_was_not_made_with_trace_well_too() {
    let index: Value = serde_json::from_slice(&std::fs::read(dir().join("plans.json")).unwrap()).unwrap();
    let mut by_style: std::collections::BTreeMap<&str, Tally> = Default::default();
    let mut e = Engine::new();
    for (k, (pid, plan)) in index.as_object().unwrap().iter().enumerate() {
        for style in ["solid", "hollow"] {
            let im = &plan["images"][style];
            let path = dir().join(im["file"].as_str().unwrap());
            let jpg = scanned(&path, k);
            // levelling turns it back about the same centre, so the plan is where the clean one was
            score(&mut e, &format!("{pid} rescanned {style}"), &path, &jpg, &plan["truth"], f(im, "S"), f(im, "ox"), f(im, "oy"), by_style.entry(style).or_default());
        }
    }
    println!("trace_plan over scans it was not made with:");
    let solid = report("solid", &by_style["solid"]);
    let hollow = report("hollow", &by_style["hollow"]);
    at_least("rescanned solid", solid, RESCAN_SOLID_MIN);
    at_least("rescanned hollow", hollow, RESCAN_HOLLOW_MIN);
}

// Scored (wall P, wall R, door P, door R, window P, window R, stairs P, stairs R), in percent. The first port (0.3.17, about
// what the prototype's Python scored on these files), then now:
//   solid        100 100 100  92  92  98 100 100   |   100 100 100  99 100  98 100 100
//   hollow        97  98  92  94  94 100 100 100   |    99  99  97  93  97 100 100 100
//   scan          94  99  74  89  87  99 100  36   |    99 100 100  99  97  99 100 100
// and on the harder scans made here from the clean plans:
//   solid                                          |   100 100 100  99 100  99 100 100
//   hollow                                         |    98  99  95  97  97 100  82  82
// The floors below sit a few points under the scores, so only a real loss trips them.
const SOLID_MIN: [f64; 8] = [0.97, 0.97, 0.97, 0.95, 0.96, 0.94, 0.95, 0.95];
const HOLLOW_MIN: [f64; 8] = [0.95, 0.95, 0.93, 0.90, 0.93, 0.95, 0.95, 0.95];
const SCAN_MIN: [f64; 8] = [0.95, 0.96, 0.95, 0.95, 0.93, 0.95, 0.95, 0.95];
const RESCAN_SOLID_MIN: [f64; 8] = [0.96, 0.96, 0.95, 0.94, 0.95, 0.94, 0.90, 0.90];
const RESCAN_HOLLOW_MIN: [f64; 8] = [0.94, 0.95, 0.90, 0.92, 0.92, 0.95, 0.75, 0.75];

// [wall P, wall R, door P, door R, window P, window R, stairs P, stairs R]
fn at_least(name: &str, got: [f64; 8], want: [f64; 8]) {
    for (i, (g, w)) in got.iter().zip(want).enumerate() {
        assert!(*g >= w, "{name}: score {i} is {g:.3}, wanted at least {w}");
    }
}

#[test]
fn trace_plan_is_open_to_plugins_and_agents_and_keeps_its_limits() {
    let agent = Caller::Mcp(sketchcraft::policy::Workspace::anywhere());
    for who in [&Caller::Plugin, &agent, &Caller::Ui] {
        assert!(permits(who, "trace_plan"));
    }
    // the picture travels as data (16 MB at most for a plugin), never as a path
    let mut big = json!({"cmd": "trace_plan", "data": "A".repeat(17 << 20)});
    assert!(vet(&Caller::Plugin, &mut big).is_err());
    let mut ok = json!({"cmd": "trace_plan", "data": "AAAA", "scale": 80});
    assert!(vet(&Caller::Plugin, &mut ok).is_ok());
    let mut path = json!({"cmd": "trace_plan", "data": "AAAA", "path": "/etc/passwd"});
    assert!(vet(&Caller::Plugin, &mut path).is_err());
}

#[test]
fn bad_pictures_and_scales_are_refused_with_a_reason() {
    let mut e = Engine::new();
    let png = std::fs::read(dir().join("00_solid.png")).unwrap();
    for (data, scale, want) in [
        (b64(b"not a picture at all"), None, "picture"),
        (b64(&png[..200]), None, "read"),
        ("!!!not base64".to_string(), None, "base64"),
        (b64(&png), Some(0.5), "scale"),
        (b64(&png), Some(1.0e7), "scale"),
    ] {
        let mut c = json!({"cmd": "trace_plan", "data": data});
        if let Some(s) = scale {
            c["scale"] = json!(s);
        }
        let r = run(&mut e, c);
        assert_eq!(r["ok"], false, "{r}");
        assert!(r["error"].as_str().unwrap_or("").contains(want), "{r}");
    }
    // a picture over the size limit is refused before it is decoded (a 7000 x 7000 PNG header is enough to know)
    let big = {
        let mut out = Vec::new();
        use image::ImageEncoder;
        image::codecs::png::PngEncoder::new_with_quality(&mut out, image::codecs::png::CompressionType::Fast, image::codecs::png::FilterType::NoFilter)
            .write_image(&vec![255u8; 7000 * 7000], 7000, 7000, image::ExtendedColorType::L8)
            .unwrap();
        out
    };
    let r = run(&mut e, json!({"cmd": "trace_plan", "data": b64(&big)}));
    assert_eq!(r["ok"], false, "{r}");
    assert!(r["error"].as_str().unwrap().contains("million pixels"), "{r}");
}

#[test]
fn a_bigger_picture_is_shrunk_and_a_blank_one_traces_to_nothing() {
    let mut e = Engine::new();
    let blank = {
        let mut out = Vec::new();
        use image::ImageEncoder;
        image::codecs::png::PngEncoder::new(&mut out).write_image(&vec![255u8; 3000 * 2000], 3000, 2000, image::ExtendedColorType::L8).unwrap();
        out
    };
    let r = run(&mut e, json!({"cmd": "trace_plan", "data": b64(&blank)}));
    assert_eq!((r["width"].as_u64(), r["height"].as_u64(), r["shrunk"].as_bool()), (Some(2400), Some(1600), Some(true)), "{r}");
    let r = run(&mut e, json!({"cmd": "trace_plan", "data": b64(&blank), "scale": 80}));
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["walls"], json!([]));
    assert_eq!(r["stairs"], json!([]));
}
