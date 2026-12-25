//! SketchUp 2021+ files, built here from records (#555): tags and their visibility, a placement's own paint going
//! down to the faces inside left at the default, hidden placements, and material pictures named from the archive's
//! root ("materials/<folder>/<file>") as well as inside the material's own folder ("./<file>").
use glam::DVec3;
use sketchcraft::model::Model;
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
fn header(n: u16, material: u16, tag: u16, flags: u8) -> Vec<u8> {
    let mut parts = vec![id(n)];
    if material != 0 {
        parts.push(rec(0x7d1, &material.to_le_bytes()));
    }
    if tag != 0 {
        parts.push(rec(0x7d2, &tag.to_le_bytes()));
    }
    parts.push(rec(0x7d3, &[flags]));
    rec(0x7d0, &cat(&parts))
}
fn f64s(v: &[f64]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}
fn material(n: u16, name: &str) -> Vec<u8> {
    rec(0x32c8, &cat(&[id(n), rec(0x32cc, name.as_bytes())]))
}
fn tag(n: u16, name: &str, hidden: bool) -> Vec<u8> {
    rec(0x3c8c, &cat(&[id(n), rec(0x3c8d, name.as_bytes()), rec(0x3c8e, &[hidden as u8])]))
}
/// A definition holding one square face left at the default material.
fn square_def(guid: &str, base: u16) -> Vec<u8> {
    let pts = [[0.0, 0.0], [10.0, 0.0], [10.0, 10.0], [0.0, 10.0]];
    let verts: Vec<Vec<u8>> = pts.iter().enumerate().map(|(i, p)| rec(0x9c4, &cat(&[id(base + i as u16), rec(0x9c5, &f64s(&[p[0], p[1], 0.0]))]))).collect();
    let edges: Vec<Vec<u8>> = (0..4u16).map(|i| rec(0xbb8, &cat(&[header(base + 10 + i, 0, 0, 6), rec(0xbb9, &(base + i).to_le_bytes()), rec(0xbba, &(base + (i + 1) % 4).to_le_bytes())]))).collect();
    let uses: Vec<Vec<u8>> = (0..4u16).map(|i| rec(0xfa0, &cat(&[rec(0xfa1, &(base + 10 + i).to_le_bytes()), rec(0xfa2, &[0])]))).collect();
    let face = rec(0xdac, &cat(&[header(base + 20, 0, 0, 6), rec(0xdae, &rec(0x1194, &rec(0x1195, &cat(&uses))))]));
    let ents = rec(0x1388, &cat(&[header(base + 30, 0, 0, 6), rec(0x1389, &cat(&verts)), rec(0x138a, &cat(&edges)), rec(0x138b, &face)]));
    rec(0x157c, &cat(&[rec(0x157e, guid.as_bytes()), ents]))
}
fn placement(n: u16, guid: &str, x: f64, material: u16, tag: u16, flags: u8) -> Vec<u8> {
    let m = f64s(&[1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, x, 0.0, 0.0, 1.0]);
    rec(0x1d4c, &rec(0x1964, &cat(&[header(n, material, tag, flags), rec(0x1965, guid.as_bytes()), rec(0x1966, &m)])))
}

fn camera(eye: &[f64; 3], target: &[f64; 3], fov: f64) -> Vec<u8> {
    rec(0x34bc, &cat(&[rec(0x34bd, &f64s(eye)), rec(0x34be, &f64s(target)), rec(0x34bf, &f64s(&[0.0, 0.0, 1.0])), rec(0x34c2, &[1]), rec(0x34c4, &f64s(&[fov]))]))
}
/// A list of ids as a scene keeps them: each a length byte, then the id's bytes.
fn id_list(ids: &[u16]) -> Vec<u8> {
    ids.iter().flat_map(|h| [2u8, h.to_le_bytes()[0], h.to_le_bytes()[1]]).collect()
}
/// A scene (page): its name, camera, the ids of the tags it hides and of the placements it hides.
fn scene(name: &str, eye: [f64; 3], fov: f64, hidden_tags: &[u16], hidden_placements: &[u16]) -> Vec<u8> {
    rec(0x7148, &cat(&[rec(0x7149, &[0xff, 1, 0, 0]), rec(0x714a, &camera(&eye, &[0.0, 0.0, 0.0], fov)), rec(0x714b, &id_list(hidden_placements)), rec(0x7150, &id_list(hidden_tags)), rec(0x7153, name.as_bytes())]))
}

/// A section plane (a, b, c, d in inches) with its id and name.
fn section(id: u16, plane: [f64; 4], name: &str) -> Vec<u8> {
    rec(0x445c, &cat(&[rec(0x7d0, &rec(0x5dc, &rec(0x5de, &id.to_le_bytes()))), rec(0x445d, &f64s(&plane)), rec(0x445e, name.as_bytes())]))
}
/// A scene that cuts with these planes; `flags`: what it remembers (64: its section planes).
fn cut_scene(name: &str, flags: u16, cuts: &[u16]) -> Vec<u8> {
    rec(0x7148, &cat(&[rec(0x7149, &[flags.to_le_bytes()[0], flags.to_le_bytes()[1], 0, 0]), rec(0x714a, &camera(&[9.0, 9.0, 9.0], &[0.0, 0.0, 0.0], 35.0)), rec(0x7151, &id_list(cuts)), rec(0x7153, name.as_bytes())]))
}

fn png() -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    image::RgbImage::from_pixel(4, 4, image::Rgb([200, 30, 30])).write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

fn material_xml(name: &str, path: &str) -> String {
    format!("<mat:material name=\"{name}\" colorRed=\"10\" colorGreen=\"20\" colorBlue=\"30\" hasTexture=\"1\"><mat:texture><mat:images><mat:image id=\"1\" path=\"{path}\" /></mat:images></mat:texture></mat:material>")
}

fn file() -> Vec<u8> {
    let real = std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/skp_corpus/v21-components.skp")).unwrap();
    let at = sketchcraft::skp_vff::zip_start(&real).unwrap();
    let mut out = real[..at].to_vec();
    let top = rec(
        0x1f4,
        &cat(&[
            rec(0x1f7, &cat(&[material(101, "Fabric"), material(102, "Oak"), material(103, "Cloth")])),
            rec(0x1f8, &rec(0x3a98, &rec(0x3a99, &cat(&[tag(1, "Layer0", false), tag(2, "Walls", false), tag(3, "Hidden things", true)])))),
            rec(0x1fa, &camera(&[100.0, 200.0, 60.0], &[0.0, 0.0, 0.0], 35.0)),
            rec(0x207, &rec(0x6d60, &rec(0x6d61, &cat(&[scene("First", [10.0, 20.0, 30.0], 40.0, &[3], &[51]), scene("Second", [1.0, 2.0, 3.0], 50.0, &[], &[52, 53])])))),
            rec(0x1f9, &rec(0x1770, &rec(0x1771, &cat(&[square_def("{A}", 100), square_def("{B}", 200)])))),
            rec(
                0x1f6,
                &rec(
                    0x1388,
                    &rec(
                        0x138d,
                        &cat(&[
                            // painted Fabric, on Walls
                            placement(50, "{A}", 0.0, 101, 2, 6),
                            // unpainted, on the default tag
                            placement(51, "{A}", 20.0, 0, 0, 6),
                            // hidden itself
                            placement(52, "{B}", 40.0, 102, 0, 7),
                            // on a tag SketchUp hides
                            placement(53, "{B}", 60.0, 0, 3, 6),
                        ]),
                    ),
                ),
            ),
        ]),
    );
    let o = zip::write::SimpleFileOptions::default();
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    zip.start_file("model.dat", o).unwrap();
    zip.write_all(&top).unwrap();
    // "./file" in the material's own folder, and "materials/<folder>/file" from the root (sharing another's folder)
    for (name, path) in [("Fabric", "./pic.png"), ("Oak", "materials/Shared/pic.png"), ("Cloth", "materials/Missing/none.png")] {
        zip.start_file(format!("materials/{name}/material.xml"), o).unwrap();
        zip.write_all(material_xml(name, path).as_bytes()).unwrap();
    }
    zip.start_file("materials/Fabric/pic.png", o).unwrap();
    zip.write_all(&png()).unwrap();
    zip.start_file("materials/Shared/pic.png", o).unwrap();
    zip.write_all(&png()).unwrap();
    out.extend(zip.finish().unwrap().into_inner());
    out
}

#[test]
fn tags_paint_hidden_and_pictures() {
    let mut m = Model::default();
    let s = sketchcraft::skp::import(&mut m, &file(), DVec3::ZERO, "t").unwrap();
    // tags: the default one isn't a tag; the others come in with SketchUp's visibility
    assert_eq!(m.tags.get("Walls"), Some(&true), "{:?}", m.tags);
    assert_eq!(m.tags.get("Hidden things"), Some(&false));
    assert!(!m.tags.contains_key("Layer0"));
    assert!(s.report.skipped.iter().all(|k| k.what != "tags"), "{:?}", s.report.skipped);
    let all: Vec<_> = m.groups.values().map(|g| (g.tag.clone(), g.hidden)).chain(m.instances.values().map(|i| (i.tag.clone(), i.hidden))).collect();
    assert_eq!(all.iter().filter(|(t, _)| t.as_deref() == Some("Walls")).count(), 1, "{all:?}");
    assert_eq!(all.iter().filter(|(t, _)| t.as_deref() == Some("Hidden things")).count(), 1, "{all:?}");
    assert_eq!(all.iter().filter(|(_, h)| *h).count(), 1, "one placement is hidden: {all:?}");
    // the placement's own paint goes onto the face inside it
    let painted: Vec<String> = m.definitions.values().flat_map(|d| d.model.faces.values().filter_map(|f| f.material.clone()).collect::<Vec<_>>()).collect();
    assert!(painted.iter().any(|n| n == "skp:Fabric"), "{painted:?}");
    assert!(painted.iter().any(|n| n == "skp:Oak"), "{painted:?}");
    // two pictures found ("./pic.png" and the archive-rooted one); the third names a picture that isn't there
    assert_eq!(s.report.textured_materials, 3);
    assert_eq!(s.report.textures, 2);
}

#[test]
fn scenes_come_in_as_saved_views_with_their_cameras_and_tags() {
    let mut m = Model::default();
    let s = sketchcraft::skp::import(&mut m, &file(), DVec3::ZERO, "t").unwrap();
    assert_eq!(s.scenes, 2);
    let names: Vec<&str> = m.views.iter().map(|v| v.name.as_str()).collect();
    assert_eq!(names, ["First", "Second"]);
    let v = &m.views[0];
    assert!((v.fov - 40.0).abs() < 1e-9);
    assert!((v.eye[0] - 10.0 * 0.0254).abs() < 1e-9 && (v.eye[2] - 30.0 * 0.0254).abs() < 1e-9, "{:?}", v.eye);
    // the first scene hides the tag with id 3
    let t = v.tags.as_ref().expect("a scene that lists its hidden tags remembers tag visibility");
    assert_eq!(t.get("Hidden things"), Some(&false));
    assert_eq!(t.get("Walls"), Some(&true));
    assert_eq!(m.views[1].tags.as_ref().unwrap().get("Hidden things"), Some(&true));
    // the model's own view comes across too
    let c = s.camera.expect("the model's camera");
    assert!((c.0[0] - 100.0 * 0.0254).abs() < 1e-9 && (c.2 - 35.0).abs() < 1e-9);
    // a scene name already in the model gets a number
    let again = sketchcraft::skp::import(&mut m, &file(), DVec3::ZERO, "t").unwrap();
    assert_eq!(again.scenes, 2);
    assert!(m.views.iter().any(|v| v.name == "First (2)"));
}

/// A scene keeps what it hides (SketchUp's page properties, #600): the placements it names come in as the groups and
/// components they became, and picking the scene hides those and shows the rest.
#[test]
fn scenes_come_in_with_the_placements_they_hide() {
    let mut m = Model::default();
    let s = sketchcraft::skp::import(&mut m, &file(), DVec3::ZERO, "t").unwrap();
    // the placements by where they stand (50, 51, 52, 53 are 0, 20, 40 and 60 inches along x)
    let at = |x: f64| -> u32 {
        let near = |t: glam::DMat4| (t.w_axis.x - x * 0.0254).abs() < 1e-6;
        m.instances.iter().find(|(_, i)| near(i.transform)).map(|(k, _)| *k).unwrap_or_else(|| panic!("nothing placed at {x}"))
    };
    let (p51, p52, p53) = (at(20.0), at(40.0), at(60.0));
    assert_eq!(m.views[0].hidden, Some(vec![p51]));
    assert_eq!(m.views[1].hidden.as_ref().map(|h| h.iter().copied().collect::<std::collections::BTreeSet<_>>()), Some([p52, p53].into()));
    // the report says which scenes hid something it couldn't carry (here: none; every hidden id is a placement)
    assert!(s.report.skipped.iter().all(|k| k.what != "scene hidden parts"), "{:?}", s.report.skipped);
    let first = m.views[0].clone();
    m.apply_view(&first);
    // the file hides placement 52 itself; the first scene doesn't, and hides 51 instead
    assert!(m.instances[&p51].hidden && !m.instances[&p52].hidden && !m.instances[&p53].hidden);
    let second = m.views[1].clone();
    m.apply_view(&second);
    assert!(!m.instances[&p51].hidden && m.instances[&p52].hidden && m.instances[&p53].hidden);
}

/// A scene turns on the section plane it was saved with, and one saved uncut turns the cut off (#830).
#[test]
fn scenes_cut_with_the_section_plane_they_were_saved_with() {
    let real = std::fs::read(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/skp_corpus/v21-components.skp")).unwrap();
    let mut data = real[..sketchcraft::skp_vff::zip_start(&real).unwrap()].to_vec();
    let scenes = cat(&[cut_scene("Plan", 0x3ff, &[701]), cut_scene("Garage", 0x3ff, &[702]), cut_scene("Uncut", 0x3ff, &[]), cut_scene("Part", 0x3ff, &[999]), cut_scene("Both", 0x3ff, &[999, 701]), cut_scene("Not remembered", 0x3bf, &[701])]);
    let top = rec(
        0x1f4,
        &cat(&[
            rec(0x207, &rec(0x6d60, &rec(0x6d61, &scenes))),
            rec(0x1f9, &rec(0x1770, &rec(0x1771, &square_def("{A}", 100)))),
            rec(0x1f6, &rec(0x1388, &cat(&[rec(0x138d, &placement(50, "{A}", 0.0, 0, 0, 6)), rec(0x1393, &cat(&[section(701, [0.0, 0.0, -1.0, 48.0], "Main floor"), section(702, [2.0, 0.0, 0.0, -20.0], "")]))]))),
        ]),
    );
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    zip.start_file("model.dat", zip::write::SimpleFileOptions::default()).unwrap();
    zip.write_all(&top).unwrap();
    data.extend(zip.finish().unwrap().into_inner());

    let mut m = Model::default();
    let s = sketchcraft::skp::import(&mut m, &data, DVec3::new(1.0, 2.0, 3.0), "t").unwrap();
    // the planes keep their names; one without gets a number
    assert_eq!(m.sections.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), ["Main floor", "Section 2"]);
    assert!((m.sections[0].origin[2] - (3.0 + 48.0 * 0.0254)).abs() < 1e-9);
    assert_eq!(s.scenes, 6);
    let mut on = |name: &str| -> Vec<String> {
        let v = m.views.iter().find(|v| v.name == name).unwrap().clone();
        m.apply_view(&v);
        assert_eq!(m.sections.len(), 2, "{name}: showing a scene adds no plane");
        m.sections.iter().filter(|s| m.active_sections.contains(&s.id)).map(|s| s.name.clone()).collect()
    };
    assert_eq!(on("Plan"), ["Main floor"]);
    assert_eq!(on("Garage"), ["Section 2"]);
    assert!(on("Uncut").is_empty());
    // a plane that isn't the model's own (it is inside a component) must not cut the whole model, and the report says so
    on("Plan");
    assert!(on("Part").is_empty());
    assert_eq!(on("Both"), ["Main floor"]);
    assert!(on("Not remembered").is_empty());
    assert!(s.report.skipped.iter().any(|k| k.what == "scene section cuts" && k.count == Some(2)), "{:?}", s.report.skipped);
}
