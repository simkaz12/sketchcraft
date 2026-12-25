//! SketchUp 2021+ files: a picture comes in at the size saved with its material (xScale and yScale, inches), placed by
//! the face's own mapping. The size used to be guessed from the mapping's scale, which is 1 for a picture used as it
//! is: a 32 inch tile came in 1 inch wide, repeated 32 times over.
//! With the reported file: SKP_TEXTURE_SIZE_FILE=/path/to/Untitled2.skp
use glam::DVec3;
use sketchcraft::model::{Material, Model};
use std::io::Write;
use std::path::PathBuf;

fn rec(tag: u16, body: &[u8]) -> Vec<u8> {
    let mut v = tag.to_le_bytes().to_vec();
    v.extend((body.len() as u32).to_le_bytes());
    v.extend(body);
    v
}
fn cat(parts: &[Vec<u8>]) -> Vec<u8> {
    parts.concat()
}
fn id(n: u16) -> Vec<u8> {
    rec(0x5dc, &rec(0x5de, &n.to_le_bytes()))
}
fn f64s(v: &[f64]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

/// A file with one 32 x 16 inch level face, its corner at (100, 50), painted with a picture 4 x 4 pixels.
/// `front`: the face's mapping; `size`: what the material's <mat:texture> says about the tile.
fn file(front: Option<[f64; 9]>, size: &str) -> Vec<u8> {
    let pts = [[100.0, 50.0], [132.0, 50.0], [132.0, 66.0], [100.0, 66.0]];
    let verts: Vec<Vec<u8>> = (0..4).map(|i| rec(0x9c4, &cat(&[id(10 + i as u16), rec(0x9c5, &f64s(&[pts[i][0], pts[i][1], 0.0]))]))).collect();
    let edges: Vec<Vec<u8>> =
        (0..4u16).map(|i| rec(0xbb8, &cat(&[rec(0x7d0, &id(20 + i)), rec(0xbb9, &(10 + i).to_le_bytes()), rec(0xbba, &(10 + (i + 1) % 4).to_le_bytes())]))).collect();
    let uses: Vec<Vec<u8>> = (0..4u16).map(|i| rec(0xfa0, &cat(&[rec(0xfa1, &(20 + i).to_le_bytes()), rec(0xfa2, &[0])]))).collect();
    // the back's mapping is always there too, and is not the front's
    let side = |tag: u16, m: &[f64; 9]| rec(tag, &rec(0x2713, &rec(0x2715, &f64s(m))));
    let back = [7.0, 0.0, 0.0, 0.0, 7.0, 0.0, 0.0, 0.0, 1.0];
    let mapping = front.map_or(vec![], |m| rec(0x5dd, &rec(0x36b1, &rec(0x36b2, &rec(0x2710, &cat(&[side(0x2711, &m), side(0x2712, &back)]))))));
    let header = rec(0x7d0, &cat(&[rec(0x5dc, &cat(&[rec(0x5de, &30u16.to_le_bytes()), mapping])), rec(0x7d1, &101u16.to_le_bytes())]));
    let face = rec(0xdac, &cat(&[header, rec(0xdae, &rec(0x1194, &rec(0x1195, &cat(&uses))))]));
    let top = rec(
        0x1f4,
        &cat(&[
            rec(0x1f7, &rec(0x32c8, &cat(&[id(101), rec(0x32cc, b"Tile")]))),
            rec(0x1f6, &rec(0x1388, &cat(&[rec(0x1389, &cat(&verts)), rec(0x138a, &cat(&edges)), rec(0x138b, &face)]))),
        ]),
    );
    let real = std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/skp_corpus/v21-components.skp")).unwrap();
    let mut out = real[..sketchcraft::skp_vff::zip_start(&real).unwrap()].to_vec();
    let mut png = std::io::Cursor::new(Vec::new());
    image::RgbImage::from_pixel(4, 4, image::Rgb([200, 30, 30])).write_to(&mut png, image::ImageFormat::Png).unwrap();
    // the metalness block after the picture has a scale of its own, which is not the tile's
    let xml = format!(
        "<mat:material name=\"Tile\" colorRed=\"255\" colorGreen=\"255\" colorBlue=\"255\" hasTexture=\"1\"><mat:texture textureFilename=\"pic.png\" {size}><mat:images><mat:image id=\"1\" path=\"./pic.png\"/></mat:images></mat:texture><mat:pbrMR xScale=\"3\" yScale=\"3\"/></mat:material>"
    );
    let o = zip::write::SimpleFileOptions::default();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, data) in [("model.dat", &top[..]), ("materials/Tile/material.xml", xml.as_bytes()), ("materials/Tile/pic.png", png.get_ref())] {
        zip.start_file(name, o).unwrap();
        zip.write_all(data).unwrap();
    }
    out.extend(zip.finish().unwrap().into_inner());
    out
}

fn import(d: &[u8]) -> Model {
    let mut m = Model::default();
    sketchcraft::skp::import(&mut m, d, DVec3::ZERO, "t").expect("reads");
    m
}

fn material<'a>(m: &'a Model, name: &str) -> &'a Material {
    let key = format!("skp:{name}");
    m.materials.get(&key).or_else(|| m.definitions.values().find_map(|d| d.model.materials.get(&key))).expect("the material comes across")
}

/// The picture's size in inches.
fn size(m: &Model, name: &str) -> (f64, f64) {
    let t = material(m, name).texture.as_ref().expect("with its picture");
    (t.width / 0.0254, t.height / 0.0254)
}

/// How much of the picture the painted faces show: the least and greatest u and v, in tiles.
fn span(m: &Model, name: &str) -> [f64; 4] {
    let key = format!("skp:{name}");
    let mut s = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
    for model in std::iter::once(m).chain(m.definitions.values().map(|d| &*d.model)) {
        for f in model.faces.values().filter(|f| f.material.as_deref() == Some(&key)) {
            for uv in &f.uv.as_ref().expect("the face keeps its picture's place").outer {
                let (u, v) = (uv[0] as f64, uv[1] as f64);
                s = [s[0].min(u), s[1].min(v), s[2].max(u), s[3].max(v)];
            }
        }
    }
    s
}

fn near(a: &[f64], b: &[f64]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-4)
}

#[test]
fn a_picture_is_as_big_as_its_material_says_and_sits_where_the_face_puts_it() {
    // moved to the face's corner, not scaled: one whole tile on the face
    let m = import(&file(Some([1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 100.0, 50.0, 1.0]), "xScale=\"32\" yScale=\"16\""));
    let (w, h) = size(&m, "Tile");
    assert!(near(&[w, h], &[32.0, 16.0]), "{w} x {h}");
    let s = span(&m, "Tile");
    assert!(near(&s, &[0.0, 0.0, 1.0, 1.0]), "{s:?}");
}

#[test]
fn a_picture_stretched_on_one_face_leaves_the_materials_size_alone() {
    let m = import(&file(Some([2.0, 0.0, 0.0, 0.0, 2.0, 0.0, 100.0, 50.0, 1.0]), "xScale=\"32\" yScale=\"16\""));
    let (w, h) = size(&m, "Tile");
    assert!(near(&[w, h], &[32.0, 16.0]), "{w} x {h}");
    let s = span(&m, "Tile");
    assert!(near(&s, &[0.0, 0.0, 0.5, 0.5]), "{s:?}");
}

#[test]
fn a_face_with_no_mapping_uses_the_saved_size_from_the_origin() {
    let m = import(&file(None, "xScale=\"32\" yScale=\"16\""));
    let s = span(&m, "Tile");
    assert!(near(&s, &[100.0 / 32.0, 50.0 / 16.0, 132.0 / 32.0, 66.0 / 16.0]), "{s:?}");
}

#[test]
fn a_size_that_makes_no_sense_falls_back_to_a_metre() {
    for bad in ["", "xScale=\"0\" yScale=\"0\"", "xScale=\"NaN\" yScale=\"NaN\"", "xScale=\"-5\" yScale=\"inf\"", "xScale=\"1e300\" yScale=\"x\""] {
        let m = import(&file(Some([f64::NAN; 9]), bad));
        let t = material(&m, "Tile").texture.as_ref().unwrap();
        assert!(near(&[t.width, t.height], &[1.0, 1.0]), "{bad}: {} x {}", t.width, t.height);
        assert!(span(&m, "Tile").iter().all(|v| v.is_finite()), "{bad}");
    }
}

#[test]
fn the_reported_file_shows_the_whole_cutout_once() {
    let Some(path) = std::env::var_os("SKP_TEXTURE_SIZE_FILE") else { return };
    let m = import(&std::fs::read(path).expect("SKP_TEXTURE_SIZE_FILE names a file"));
    let (w, h) = size(&m, "ScreenShot_2026-08-05_145257_321");
    assert!((w - 32.202).abs() < 1e-3 && (h - 16.2).abs() < 1e-3, "{w} x {h}");
    let s = span(&m, "mat1");
    assert!(near(&s, &[0.0, 0.0, 1.0, 1.0]), "{s:?}");
}

#[test]
fn one_extreme_size_and_mapping_leaves_out_that_picture_not_the_whole_file() {
    use base64::Engine as _;
    // a tile a few microns wide, with a mapping squeezed far smaller: the picture's place on the face runs out of range
    let data = file(Some([1e-5, 0.0, 0.0, 0.0, 1e-5, 0.0, 0.0, 0.0, 1.0]), "xScale=\"0.00011\" yScale=\"0.00011\"");
    let mut e = sketchcraft::Engine::new();
    let r = e.exec_json(&serde_json::json!({"cmd": "import_skp", "data": base64::engine::general_purpose::STANDARD.encode(&data), "name": "odd"}).to_string());
    assert_eq!(r["ok"], true, "the file is refused: {r}");
    assert!(e.model.check_sane().is_ok());
    assert!(!e.model.faces.is_empty(), "the face came across");
    assert!(e.model.faces.values().all(|f| f.material.as_deref() == Some("skp:Tile")), "it keeps its material");
    assert!(e.model.faces.values().all(|f| f.uv.is_none()), "without the picture's place");
    assert!(r["skipped_pictures"].to_string().contains("1 face"), "the import says so: {r}");
}
