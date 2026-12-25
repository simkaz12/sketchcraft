//! OBJ import. The file becomes one component (named after the file) placed
//! once; each `o`/`g` object is a group inside it. Built in bulk (see
//! `mesh`), so 200,000-triangle downloads load in seconds and later drawing
//! never has to look through them. Colors come from the `.mtl` file when it
//! sits next to the OBJ. Most OBJ files are Y-up (Blender's default export);
//! `up: "y"` turns them to SketchCraft's Z-up.

use crate::mesh::Mesh;
use crate::model::{Definition, Id, Instance, Material, Model};
use anyhow::{bail, Result};
use glam::{DMat4, DVec3};
use std::collections::HashMap;
use std::path::Path;

const DEFAULT: &str = "obj:Imported";

pub struct ImportResult {
    pub instance: Id,
    pub component: Id,
    pub groups: usize,
    pub faces: usize,
    pub skipped: usize,
}

/// `newmtl` name -> diffuse color, from an .mtl file's text.
pub fn parse_mtl(text: &str) -> HashMap<String, [f32; 3]> {
    let mut out = HashMap::new();
    let mut cur: Option<String> = None;
    for line in text.lines() {
        crate::deadline::poll();
        let mut it = line.split_whitespace();
        match it.next() {
            Some("newmtl") => cur = Some(it.collect::<Vec<_>>().join(" ")),
            Some("Kd") => {
                let c: Vec<f32> = it.take(3).filter_map(|x| x.parse().ok()).collect();
                if let (Some(n), 3) = (&cur, c.len()) {
                    out.insert(n.clone(), [c[0].clamp(0.0, 1.0), c[1].clamp(0.0, 1.0), c[2].clamp(0.0, 1.0)]);
                }
            }
            _ => {}
        }
    }
    out
}

pub fn import_obj(m: &mut Model, text: &str, dir: Option<&Path>, name: &str, y_up: bool, scale: f64, at: DVec3) -> Result<ImportResult> {
    let mut verts: Vec<DVec3> = Vec::new();
    let mut colors: HashMap<String, [f32; 3]> = HashMap::new();
    // objects in file order: (name, faces as (points, material))
    let mut objects: Vec<(String, Vec<(Vec<u32>, Option<String>)>)> = Vec::new();
    let mut material: Option<String> = None;
    let mut skipped = 0;
    // The numbers of the vertex and face lines are read in chunks on every core (a big OBJ is mostly these); what they
    // mean (negative face numbers count back from the vertices so far, objects, materials) is worked out below, in file order (#31).
    enum Num {
        V(Option<[f64; 3]>),
        F(Vec<i64>),
        Other,
    }
    // read in blocks of lines, so the numbers waiting for the in-order pass are a block's worth, not the whole file's
    const BLOCK: usize = 100_000;
    let mut all_lines = text.lines();
    // each material file is read once, however many lines name it
    let mut libs: std::collections::HashSet<String> = Default::default();
    let mut libs_left = crate::safety::MAX_MTL_BYTES;
    loop {
    let lines: Vec<&str> = all_lines.by_ref().take(BLOCK).collect();
    if lines.is_empty() {
        break;
    }
    let nums: Vec<Num> = crate::par::map(&lines, 4096, |line| {
        let mut it = line.split_whitespace();
        match it.next() {
            Some("v") => {
                let c: Vec<f64> = it.take(3).filter_map(|x| x.parse().ok()).collect();
                Num::V((c.len() >= 3).then(|| [c[0], c[1], c[2]]))
            }
            // a face of more corners than the program works with is refused below; the line is not read past that
            Some("f") => Num::F(it.filter_map(|t| t.split('/').next()?.parse::<i64>().ok()).take(crate::model::MAX_FACE_CORNERS + 1).collect()),
            _ => Num::Other,
        }
    });
    for (line, num) in lines.iter().zip(nums) {
        crate::deadline::poll();
        let mut it = line.split_whitespace();
        match it.next() {
            Some("v") => {
                let Num::V(Some(c)) = num else { bail!("bad vertex line: {line}") };
                let p = if y_up { DVec3::new(c[0], -c[2], c[1]) } else { DVec3::new(c[0], c[1], c[2]) };
                verts.push(p * scale);
            }
            Some("o") | Some("g") => {
                let n = it.collect::<Vec<_>>().join(" ");
                // `g` right after `o` (or repeated names) adds nothing
                if objects.last().map_or(false, |(_, f)| f.is_empty()) {
                    objects.pop();
                }
                objects.push((if n.is_empty() { "Part".into() } else { n }, Vec::new()));
            }
            Some("mtllib") => {
                let file = it.collect::<Vec<_>>().join(" ");
                // the material file sits beside the OBJ: a bare file name, never a path out of its folder
                let plain = !file.is_empty() && std::path::Path::new(&file).file_name().is_some_and(|n| n == std::ffi::OsStr::new(&file)) && !file.contains(['/', '\\', ':']);
                if let Some(t) = dir.filter(|_| plain && libs.insert(file.clone())).and_then(|d| crate::safety::read_regular_string(&d.join(&file), libs_left).ok()) {
                    libs_left = libs_left.saturating_sub(t.len() as u64);
                    colors.extend(parse_mtl(&t));
                }
            }
            Some("usemtl") => material = Some(it.collect::<Vec<_>>().join(" ")),
            Some("f") => {
                let n = verts.len() as i64;
                let Num::F(raw) = num else { continue };
                if raw.len() > crate::model::MAX_FACE_CORNERS {
                    bail!("a face in this OBJ file has more than {} corners, and SketchCraft works with faces of up to that many: split it into smaller faces in the program that made it, so it was not imported", crate::model::MAX_FACE_CORNERS);
                }
                let idx: Vec<u32> = raw
                    .into_iter()
                    .map(|i| if i < 0 { n + i } else { i - 1 })
                    .filter(|&i| i >= 0 && i < n)
                    .map(|i| i as u32)
                    .collect();
                if idx.len() < 3 {
                    skipped += 1;
                    continue;
                }
                if objects.is_empty() {
                    objects.push(("Part".into(), Vec::new()));
                }
                objects.last_mut().unwrap().1.push((idx, material.clone()));
            }
            _ => {}
        }
    }
    }
    objects.retain(|(_, f)| !f.is_empty());
    if objects.is_empty() {
        bail!("no faces in this OBJ file");
    }

    let mut def = Model::default();
    let mut faces = 0;
    for (oname, list) in &objects {
        crate::deadline::poll();
        let g = def.begin_group(oname.clone());
        let mut mesh = Mesh::new(&mut def, Some(g));
        for (idx, mat) in list {
            let pts: Vec<DVec3> = idx.iter().map(|&i| verts[i as usize]).collect();
            // unpainted faces get a neutral paint: imported meshes often have
            // their backs facing out, which would show as blue
            let key = Some(mat.as_ref().filter(|k| colors.contains_key(*k)).map(|k| format!("obj:{k}")).unwrap_or_else(|| DEFAULT.to_string()));
            mesh.face(&pts, &[], key);
            mesh.check_size()?;
        }
        let (f, s) = mesh.finish();
        faces += f;
        skipped += s;
        def.active_group = None;
    }
    colors.insert(DEFAULT[4..].to_string(), [0.9, 0.9, 0.88]);
    for (k, c) in &colors {
        let key = format!("obj:{k}");
        let mat = Material { color: *c, texture: None, opacity: 1.0, ..Default::default() };
        def.materials.insert(key.clone(), mat.clone());
        m.materials.entry(key).or_insert(mat);
    }
    let component = m.new_id();
    m.definitions.insert(component, Definition { name: name.to_string(), model: std::sync::Arc::new(def), attrs: Default::default(), source: None, cuts: false, face_me: false, cut: None });
    let instance = m.new_id();
    m.instances.insert(instance, Instance { parent: None, def: component, name: name.to_string(), transform: DMat4::from_translation(at), tag: None, hidden: false, attrs: Default::default() });
    Ok(ImportResult { instance, component, groups: objects.len(), faces, skipped })
}
