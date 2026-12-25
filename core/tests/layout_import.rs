//! SketchUp LayOut import (#784): what a page keeps on its sheet, and what an import leaves alone.
use base64::Engine as _;
use serde_json::{json, Value};
use sketchcraft::commands::Engine;
use sketchcraft::draft::ir::Prim;
use std::io::{Cursor, Write};

const NS: &str = r#"xmlns:ld="a" xmlns:l="b" xmlns:r="c" xmlns:e="d""#;
/// A LayOut package of `pages` pages alike, each holding `ents` (with the ids `ids`), as base64.
fn pkg(ents: &str, ids: &[&str], pages: usize, img: Option<&[u8]>) -> String {
    let refs: String = (0..pages).map(|i| format!(r#"<ld:pageRef r:id="p{i}" name="Page {i}" showMasterLayers="1"/>"#)).collect();
    let doc = format!(r#"<ld:layoutDocument {NS}><ld:pageInfo width="11" height="8.5"/><ld:layerManager><ld:layerDefinition id="id1" name="Default" visible="1" shared="0"/></ld:layerManager><ld:pageManager>{refs}</ld:pageManager></ld:layoutDocument>"#);
    let mut r: String = (0..pages).map(|i| format!(r#"<r:pageFileReference r:id="p{i}" internalTarget="pages/p{i}.xml"/>"#)).collect();
    if img.is_some() { r += r#"<r:imageFileReference r:id="im" internalTarget="ref/i.png"/>"#; }
    let r = format!("<references {NS}>{r}</references>");
    let er: String = ids.iter().map(|i| format!(r#"<e:entity l:ref="{i}"/>"#)).collect();
    let page = format!(r#"<page {NS}><layerEntityManager><entityList>{ents}</entityList><layerInstanceManager><ld:layerInstance><ld:layerDefinition l:ref="id1"/><ld:entityList>{er}</ld:entityList></ld:layerInstance></layerInstanceManager></layerEntityManager></page>"#);
    let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let o = zip::write::SimpleFileOptions::default();
    let mut put = |n: String, b: &[u8]| { z.start_file(n, o).unwrap(); z.write_all(b).unwrap(); };
    put("document.xml".into(), doc.as_bytes());
    put("references.xml".into(), r.as_bytes());
    for i in 0..pages { put(format!("pages/p{i}.xml"), page.as_bytes()); }
    if let Some(b) = img { put("ref/i.png".into(), b); }
    base64::engine::general_purpose::STANDARD.encode(z.finish().unwrap().into_inner())
}
fn rect(id: &str, color: u32, x: f64, y: f64, w: f64) -> String {
    format!(r#"<e:rectangle id="{id}"><e:graphicEntity shouldStroke="1" shouldFill="1" fillColor="{color}"/><e:rectangleBase x="{x}" y="{y}" width="{w}" height="{w}"/></e:rectangle>"#)
}
fn text(id: &str, rtf: &str, y: f64) -> String {
    format!(r#"<e:rtfText id="{id}"><e:rectangleBase x="1" y="{y}" width="4" height="0.5"/><e:rtfTextRep>{rtf}</e:rtfTextRep></e:rtfText>"#)
}

fn import(e: &mut Engine, data: &str, more: Value) -> Value {
    let mut c = json!({"cmd": "import_layout", "data": data});
    c.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    e.exec_json(&c.to_string())
}

fn labels(rtf: &str) -> Vec<String> {
    let mut e = Engine::new();
    let r = import(&mut e, &pkg(&text("t", rtf, 1.0), &["t"], 1, None), json!({}));
    assert_eq!(r["ok"], true, "{r}");
    e.model.annotations.iter().filter_map(|a| if let sketchcraft::model::Annotation::Text { text, .. } = a { Some(text.clone()) } else { None }).collect()
}

/// A 2 x 2 picture: red over blue on the left, green over white on the right.
fn picture() -> Vec<u8> {
    let im = image::RgbImage::from_vec(2, 2, vec![255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]).unwrap();
    let mut b = Vec::new();
    im.write_to(&mut Cursor::new(&mut b), image::ImageFormat::Png).unwrap();
    b
}

fn image_at(id: &str, x: f64, turn: &str) -> String {
    format!(r#"<e:image id="{id}">{turn}<e:imageFileReference r:id="im"/><e:rectangleBase x="{x}" y="1" width="2" height="2"/></e:image>"#)
}

fn flat(items: &[Prim], out: &mut Vec<Prim>) {
    for p in items {
        match p {
            Prim::Group(g) => {
                if g.opacity < 1.0 {
                    out.push(p.clone());
                }
                flat(&g.children, out)
            }
            p => out.push(p.clone()),
        }
    }
}

fn drawn(e: &Engine) -> Vec<Prim> {
    let sheet = *e.model.sheets.keys().next().unwrap();
    let mut out = Vec::new();
    flat(&e.sheet_page(sheet).unwrap().items, &mut out);
    out
}

#[test]
fn a_page_shows_its_fills_and_pictures_and_no_frame_of_ours() {
    let mut e = Engine::new();
    let ents = format!("{}{}{}", rect("a", 0xff88bbff, 4.0, 1.0, 2.0), text("t", r"{\rtf1 Ground floor}", 5.0), image_at("i", 1.0, ""));
    let r = import(&mut e, &pkg(&ents, &["a", "t", "i"], 1, Some(&picture())), json!({"replace": true}));
    assert_eq!(r["ok"], true, "{r}");
    let items = drawn(&e);
    assert!(items.iter().any(|p| matches!(p, Prim::Path(p) if p.fill.is_some_and(|f| f.rgb == [0x88, 0xbb, 0xff]))), "the box keeps its blue");
    let im = items.iter().find_map(|p| if let Prim::Image(i) = p { Some(i) } else { None }).expect("the picture is on the sheet");
    for (got, want) in im.rect.iter().zip([25.4, 25.4, 50.8, 50.8]) {
        assert!((got - want).abs() < 0.01, "{:?}", im.rect);
    }
    assert_eq!(im.rgb.get_pixel(0, 0).0, [255, 0, 0], "the right way up");
    assert_eq!(im.rgb.get_pixel(0, 1).0, [0, 0, 255]);
    // only the page's own words: no title block, caption or scale bar
    let words: Vec<&str> = items.iter().filter_map(|p| if let Prim::Text(t) = p { Some(t.text.as_str()) } else { None }).collect();
    assert_eq!(words, ["Ground floor"]);
}

#[test]
fn a_turned_picture_lies_turned_on_the_sheet() {
    let mut e = Engine::new();
    // half a turn about the middle of its box
    let turn = r#"<e:affineTransform m11="-1" m12="0" m21="0" m22="-1" tx="4" ty="4"/>"#;
    import(&mut e, &pkg(&image_at("i", 1.0, turn), &["i"], 1, Some(&picture())), json!({"replace": true}));
    let im = drawn(&e).into_iter().find_map(|p| if let Prim::Image(i) = p { Some(i) } else { None }).unwrap();
    let (w, h) = im.rgb.dimensions();
    assert_eq!(im.rgb.get_pixel(w - 2, h - 2).0, [255, 0, 0]);
    assert_eq!(im.rgb.get_pixel(1, h - 2).0, [0, 255, 0]);
    assert_eq!(im.rgb.get_pixel(w - 2, 1).0, [0, 0, 255]);
}

#[test]
fn a_picture_turned_a_little_is_see_through_past_its_corners() {
    let mut e = Engine::new();
    // 30 degrees
    let turn = r#"<e:affineTransform m11="0.8660254" m12="0.5" m21="-0.5" m22="0.8660254" tx="3" ty="0"/>"#;
    import(&mut e, &pkg(&image_at("i", 1.0, turn), &["i"], 1, Some(&picture())), json!({"replace": true}));
    let im = drawn(&e).into_iter().find_map(|p| if let Prim::Image(i) = p { Some(i) } else { None }).unwrap();
    let (w, h) = im.rgb.dimensions();
    let alpha = im.alpha.expect("the box is bigger than the picture");
    assert_eq!((alpha[0], alpha[((h / 2) * w + w / 2) as usize]), (0, 255));
}

#[test]
fn many_big_turned_pictures_stay_within_the_pages_pixels() {
    let mut e = Engine::new();
    let ids: Vec<String> = (0..60).map(|i| format!("i{i}")).collect();
    // each fills most of the page and leans differently, so none can share pixels
    let ents: String = ids.iter().enumerate().map(|(k, id)| {
        let (s, c) = (0.1 + k as f64 * 0.01).sin_cos();
        format!(r#"<e:image id="{id}"><e:affineTransform m11="{c}" m12="{s}" m21="{}" m22="{c}" tx="2" ty="0"/><e:imageFileReference r:id="im"/><e:rectangleBase x="0" y="0" width="7" height="7"/></e:image>"#, -s)
    }).collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let r = import(&mut e, &pkg(&ents, &refs, 1, Some(&picture())), json!({"replace": true}));
    assert_eq!(r["ok"], true, "{r}");
    let sizes: Vec<u64> = drawn(&e).iter().filter_map(|p| if let Prim::Image(i) = p { Some(i.rgb.width() as u64 * i.rgb.height() as u64) } else { None }).collect();
    let px: u64 = sizes.iter().sum();
    // the budget, and one pixel for each piece drawn after it is spent
    assert!(px > 1_000_000 && px <= 64_000_000 + sizes.len() as u64, "{px} in {} {r}", sizes.len());
}

#[test]
fn a_picture_on_a_coloured_box_keeps_both() {
    let mut e = Engine::new();
    // a box, a picture inside it, and a smaller box over the picture's corner
    let ents = format!("{}{}{}", rect("a", 0xff88bbff, 0.5, 0.5, 5.0), image_at("i", 1.0, ""), rect("b", 0xffffcc00, 2.5, 2.5, 1.0));
    let r = import(&mut e, &pkg(&ents, &["a", "i", "b"], 1, Some(&picture())), json!({"replace": true}));
    assert_eq!(r["ok"], true, "{r}");
    let mut order: Vec<&str> = drawn(&e).iter().filter_map(|p| match p {
        Prim::Image(i) => {
            // the whole picture's size, its red still at the top left, though the box over it cut its face
            assert!((i.rect[2] - 50.8).abs() < 0.01 && (i.rect[3] - 50.8).abs() < 0.01, "{:?}", i.rect);
            assert_eq!(i.rgb.get_pixel(i.rgb.width() / 8, i.rgb.height() / 8).0, [255, 0, 0]);
            Some("picture")
        }
        Prim::Path(p) => p.fill.as_ref().and_then(|f| match f.rgb { [0x88, 0xbb, 0xff] => Some("box"), [0xff, 0xcc, 0] => Some("over"), _ => None }),
        _ => None,
    }).collect();
    order.dedup();
    assert_eq!(order, ["box", "picture", "over"], "{r}");
    // no piece is left without its colour, and only the boxes' own sides show as lines
    assert!(e.model.faces.values().all(|f| f.material.is_some()), "a white hole where two shapes cross");
    let shown: f64 = e.model.edges.values().filter(|x| !x.soft).map(|x| e.model.vertices[&x.a].p.distance(e.model.vertices[&x.b].p) / 0.0254).sum();
    assert!((shown - 4.0 * (5.0 + 1.0)).abs() < 1e-3, "{shown} inches of line");
}

#[test]
fn a_fill_painted_another_colour_is_drawn_in_it() {
    let mut e = Engine::new();
    import(&mut e, &pkg(&rect("a", 0xff88bbff, 4.0, 1.0, 2.0), &["a"], 1, None), json!({"replace": true}));
    let fills = |e: &Engine| -> Vec<[u8; 3]> { drawn(e).iter().filter_map(|p| if let Prim::Path(p) = p { p.fill.as_ref().map(|f| f.rgb) } else { None }).collect() };
    assert!(fills(&e).contains(&[0x88, 0xbb, 0xff]));
    let face = *e.model.faces.keys().next().unwrap();
    let r = e.exec_json(&json!({"cmd": "paint", "ids": [face], "color": [0.0, 170.0 / 255.0, 0.0]}).to_string());
    assert_eq!(r["ok"], true, "{r}");
    assert!(fills(&e).contains(&[0, 0xaa, 0]), "the sheet is drawn again, not taken from before: {:?}", fills(&e));
}

#[test]
fn a_see_through_fill_leaves_the_models_own_colours_alone() {
    let mut e = Engine::new();
    import(&mut e, &pkg(&rect("a", 0xffff0000, 1.0, 1.0, 1.0), &["a"], 1, None), json!({}));
    import(&mut e, &pkg(&rect("a", 0x33ff0000, 1.0, 1.0, 1.0), &["a"], 1, None), json!({"at": [5, 0, 0]}));
    assert_eq!(e.model.materials["#ff0000"].opacity, 1.0);
    let worn: std::collections::BTreeSet<&str> = e.model.faces.values().filter_map(|f| f.material.as_deref()).collect();
    assert_eq!(worn.into_iter().collect::<Vec<_>>(), ["#ff0000", "#ff0000 20%"]);
    assert!((e.model.materials["#ff0000 20%"].opacity - 0.2).abs() < 1e-3);
    // and the second file's page comes after the first one's
    let mut orders: Vec<i32> = e.model.sheets.values().map(|s| s.order).collect();
    orders.sort();
    assert_eq!(orders, [0, 1]);
}

#[test]
fn rtf_text_keeps_every_character() {
    for (rtf, want) in [
        (r"{\rtf1\ansi it\u8217\'92s}", "it’s"),
        (r"{\rtf1\ansi it\u8217?s}", "it’s"),
        (r"{\rtf1\ansi 5\uc0\u8960 pipe}", "5⌀pipe"),
        (r"{\rtf1\ansi 5\uc0\u8960  pipe}", "5⌀ pipe"),
        (r"{\rtf1\ansi {\uc0 a}\u8217?b}", "a’b"),
        (r"{\rtf1\ansi \u-21504? wall}", "가 wall"),
        (r"{\rtf1\ansi \u-10179?\u-8704?}", "\u{1f600}"),
        (r"{\rtf1\ansi caf\'e9}", "café"),
        ("{\\rtf1\\ansi one \r\ntwo}", "one two"),
    ] {
        assert_eq!(labels(rtf), [want], "{rtf}");
    }
    assert_eq!(labels("{\\rtf1\\ansi one\\\ntwo\\par three}"), ["one", "two", "three"]);
}

#[test]
fn a_picture_placed_many_times_is_kept_once() {
    let mut e = Engine::new();
    let ids: Vec<String> = (0..50).map(|i| format!("i{i}")).collect();
    let ents: String = ids.iter().enumerate().map(|(k, id)| image_at(id, k as f64 * 3.0, "")).collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let r = import(&mut e, &pkg(&ents, &refs, 1, Some(&picture())), json!({}));
    assert_eq!(r["images"], 50, "{r}");
    assert_eq!(e.model.materials.values().filter(|m| m.texture.is_some()).count(), 1);
}

#[test]
fn a_page_of_thousands_of_fills_reads_quickly() {
    let n = 4000;
    let ids: Vec<String> = (0..n).map(|i| format!("i{i}")).collect();
    let ents: String = ids.iter().enumerate().map(|(k, i)| rect(i, 0xff336699, (k % 200) as f64 * 0.05, (k / 200) as f64 * 0.05, 0.03)).collect();
    let refs: Vec<&str> = ids.iter().map(String::as_str).collect();
    let data = pkg(&ents, &refs, 1, None);
    let mut e = Engine::new();
    let t = std::time::Instant::now();
    let r = import(&mut e, &data, json!({"replace": true}));
    println!("{n} fills in {:?}", t.elapsed());
    assert_eq!(r["faces"], n, "{r}");
    assert_eq!(e.model.edges.len(), n * 4);
    // it was over a minute when each fill read the whole model again; a loaded CI machine has plenty of room here
    assert!(t.elapsed().as_secs() < 20, "{:?}", t.elapsed());
}

#[test]
fn what_cannot_be_read_is_named() {
    let vp = r#"<e:sketchUpModel id="m"><e:rectangleBase x="1" y="1" width="5" height="5"/></e:sketchUpModel>"#;
    let mut e = Engine::new();
    let r = import(&mut e, &pkg(vp, &["m"], 1, None), json!({"replace": true}));
    assert_eq!(r["ok"], false);
    assert!(r["error"].as_str().unwrap().contains("1 sketchUpModel"), "{r}");
    let r = import(&mut e, &pkg(&format!("{vp}{}", text("t", r"{\rtf1 Title}", 7.0)), &["m", "t"], 1, None), json!({"replace": true}));
    assert_eq!((&r["ok"], &r["skipped"], &r["unsupported"]), (&json!(true), &json!(1), &json!({"sketchUpModel": 1})));
}
