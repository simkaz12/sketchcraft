//! Modern SketchUp files (2013 and later, checked against SketchUp 26.2).
//!
//! Clean-room reader, worked out from sample files for interoperability.
//! After the usual UTF-16 "SketchUp Model" + version header comes a short
//! "VFF" marker and a ZIP archive holding:
//!
//! - `model.dat`: a tree of records, each `[tag u16][length u32][body]`. A
//!   body is either raw bytes or more records. Integers (ids, counts) are
//!   little-endian of whatever length the record gives.
//! - `materials/<name>/material.xml`: color, and the image file of textured
//!   materials.
//!
//! Inside `model.dat` (tag paths from the root record 0x1f4):
//!
//! ```text
//! 0x1f7 .. 0x32c8          material: 0x5dc/0x5de id, 0x32cc name
//! 0x1f9/0x1770/0x1771/0x157c   component definition
//!     0x157e               its GUID (text)
//!     0x1388               its entities:
//!         0x1389/0x9c4     vertex: 0x5dc/0x5de id, 0x9c5 x,y,z (f64 inches)
//!         0x138a/0xbb8     edge: 0x7d0 header (0x5dc/0x5de id, 0x7d3 flags),
//!                          0xbb9 start vertex id, 0xbba end vertex id
//!         0x138b/0xdac     face: 0x7d0 header (id; 0x7d1 material id),
//!                          0xdad plane, 0xdae/0x1194 loops (first is outer),
//!                          each 0x1195/0xfa0 edge use: 0xfa1 edge id,
//!                          0xfa2 reversed
//!         0x138d/0x1d4c/0x1964  instance: 0x1965 definition GUID,
//!                          0x1966 13 f64 (3 row-major basis rows, origin, scale)
//!         0x1390/0x1f40/0x1964  a picture, placed like an instance
//!         0x138c/0x1964    instance (SketchUp 27): 0x1965 is empty and
//!                          0x1967 names the definition by the id of its
//!                          0x1388 entities record; 0x1968 is its own GUID
//! 0x1f6/0x1388             the model's own entities (same layout; 0x1391/0x4269
//!                          and 0x1397 hold guide points and curves, not drawn)
//! ```
//!
//! Face records of textured faces carry 0x5dd/../0x2710 with the front's
//! mapping in 0x2711 and the back's in 0x2712, each a 0x2715 3x3 matrix: where
//! the picture sits on the face, in inches (`skp::TexRec`). The tile's size is
//! the material's own, `xScale` and `yScale` in its material.xml (inches).
//! Edge flag bit 0x10 marks soft edges.

use crate::geom;
use crate::skp::{Entities, SkpFace, SkpFile, SkpLine, HIDDEN_FLAG};
use anyhow::{bail, Context, Result};
use glam::{DMat4, DVec3, DVec4};
use std::collections::HashMap;
use std::io::{Cursor, Read};

#[derive(Clone, Copy)]
struct Node<'a> {
    d: &'a [u8],
    tag: u16,
}

/// The records inside a record's body, one at a time (never all at once: a body of millions of empty records would
/// otherwise make a list several times its own size, R0318-E03). None at all if the body isn't records.
struct Kids<'a> {
    d: &'a [u8],
    p: usize,
}

impl<'a> Kids<'a> {
    fn of(d: &'a [u8]) -> Self {
        // the whole body has to be records, or it is none: checked first, without keeping anything
        let mut p = 0usize;
        while p < d.len() {
            if p + 6 > d.len() {
                return Kids { d, p: d.len() };
            }
            let n = u32::from_le_bytes([d[p + 2], d[p + 3], d[p + 4], d[p + 5]]) as usize;
            if n > d.len() - p - 6 {
                return Kids { d, p: d.len() };
            }
            p += 6 + n;
        }
        Kids { d, p: 0 }
    }
}

impl<'a> Iterator for Kids<'a> {
    type Item = Node<'a>;
    fn next(&mut self) -> Option<Node<'a>> {
        let (d, p) = (self.d, self.p);
        if p >= d.len() {
            return None;
        }
        let tag = u16::from_le_bytes([d[p], d[p + 1]]);
        let n = u32::from_le_bytes([d[p + 2], d[p + 3], d[p + 4], d[p + 5]]) as usize;
        self.p = p + 6 + n;
        Some(Node { d: &d[p + 6..p + 6 + n], tag })
    }
}

impl<'a> Node<'a> {
    /// The records inside this one, or none if its body isn't records.
    fn kids(&self) -> Kids<'a> {
        Kids::of(self.d)
    }
    fn get(&self, tag: u16) -> Option<Node<'a>> {
        self.kids().find(|k| k.tag == tag)
    }
    fn all(&self, tag: u16) -> Vec<Node<'a>> {
        self.kids().filter(|k| k.tag == tag).collect()
    }
    fn at(&self, path: &[u16]) -> Option<Node<'a>> {
        path.iter().try_fold(*self, |n, t| n.get(*t))
    }
    fn num(&self) -> u64 {
        self.d.iter().take(8).rev().fold(0, |a, b| (a << 8) | *b as u64)
    }
    fn f64s(&self) -> Vec<f64> {
        self.d.chunks_exact(8).map(|c| f64::from_le_bytes(c.try_into().unwrap())).collect()
    }
    fn text(&self) -> String {
        String::from_utf8_lossy(self.d).trim_end_matches('\0').to_string()
    }
    /// Every record with `tag` anywhere below this one, in document order. Iterative and held to `MAX_DEPTH` levels (the
    /// real tree is about 10 deep), so a file of records nested a million deep can't overflow the stack.
    fn find_all(&self, tag: u16, out: &mut Vec<Node<'a>>) {
        // a record's own matches first, then each other child it can look into, first to last (one at a time: the stack
        // holds a path down the tree, at most `MAX_DEPTH` deep, never a level's worth of records)
        let mut stack: Vec<(Kids<'a>, usize)> = Vec::new();
        let visit = |n: Node<'a>, depth: usize, stack: &mut Vec<(Kids<'a>, usize)>, out: &mut Vec<Node<'a>>| {
            out.extend(n.kids().filter(|k| k.tag == tag));
            stack.push((n.kids(), depth));
        };
        visit(*self, 0, &mut stack, out);
        loop {
            let Some((kids, depth)) = stack.last_mut() else { break };
            let depth = *depth;
            let next = kids.find(|k| k.tag != tag && k.d.len() >= 6);
            match next {
                Some(k) if depth < MAX_DEPTH => visit(k, depth + 1, &mut stack, out),
                Some(_) => {}
                None => {
                    stack.pop();
                }
            }
        }
    }
}

/// The deepest records `find_all` looks into.
const MAX_DEPTH: usize = 64;
/// The most entries a SketchUp archive may hold (a real one holds a few per material).
const MAX_ENTRIES: usize = 20_000;
/// The most one entry may inflate to, and the most all the ones that are read may inflate to together.
const MAX_MODEL_DAT: u64 = 256 << 20;
/// The same two limits for a file the person picked themselves (#549): a 170 MB SketchUp file can hold a model.dat
/// over 256 MB. The file on disk is at most 768 MB (`MAX_OPEN_BYTES`).
/// In the browser (/try) the engine has 4 GB in all, so less.
#[cfg(not(target_arch = "wasm32"))]
const MAX_MODEL_DAT_PERSON: u64 = 1536 << 20;
#[cfg(not(target_arch = "wasm32"))]
const MAX_INFLATED_PERSON: u64 = 2048 << 20;
#[cfg(target_arch = "wasm32")]
const MAX_MODEL_DAT_PERSON: u64 = 768 << 20;
#[cfg(target_arch = "wasm32")]
const MAX_INFLATED_PERSON: u64 = 896 << 20;
const MAX_PICTURE: u64 = 64 << 20;
const MAX_XML: u64 = 64 << 10;
const MAX_INFLATED: u64 = 384 << 20;
/// The most pictures decoded for one file, and the most pixels they may add up to.
const MAX_PICTURES: usize = 256;
const MAX_PIXELS: u64 = 160_000_000;

fn id_of(n: &Node) -> Option<u64> {
    n.at(&[0x5dc, 0x5de]).map(|x| x.num())
}

/// A scene's list of ids: each a length byte (1 to 4) and that many bytes, little-endian. Reading stops at the first
/// entry that isn't one.
fn id_list(l: &Node) -> Vec<u32> {
    let (d, mut at, mut out) = (l.d, 0usize, Vec::new());
    while at < d.len() {
        let n = d[at] as usize;
        if n == 0 || n > 4 || at + 1 + n > d.len() {
            break;
        }
        out.push(d[at + 1..at + 1 + n].iter().rev().fold(0u32, |a, b| (a << 8) | *b as u32));
        at += 1 + n;
    }
    out
}

/// Where a modern file's archive starts, if this is one.
pub fn zip_start(d: &[u8]) -> Option<usize> {
    let head = &d[..d.len().min(256)];
    let v = head.windows(3).position(|w| w == b"VFF")?;
    head[v..].windows(4).position(|w| w == b"PK\x03\x04").map(|p| v + p)
}

#[derive(Debug, Clone)]
pub struct Texture {
    pub data: String,
    /// tile width in meters
    pub tile: f64,
    /// tile height / width
    pub aspect: f64,
}

pub fn parse(d: &[u8], version: String) -> Result<SkpFile> {
    let start = zip_start(d).context("not a SketchUp 2013+ archive")?;
    let mut zip = zip::ZipArchive::new(Cursor::new(&d[start..])).context("reading the SketchUp archive")?;
    // the archive's directory is checked before anything is inflated: not too many entries, no two with the same name,
    // none sharing bytes with another (one picture counted as many, a zip bomb's favorite trick)
    if zip.len() > MAX_ENTRIES {
        bail!("the SketchUp archive holds {} entries (the limit is {MAX_ENTRIES})", zip.len());
    }
    let mut spans: Vec<(u64, u64)> = Vec::new();
    let mut names = std::collections::HashSet::new();
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i).context("reading the SketchUp archive")?;
        let name = String::from_utf8_lossy(f.name_raw()).to_string();
        if !names.insert(name.clone()) {
            bail!("the SketchUp archive lists \"{name}\" twice");
        }
        if f.size() > 0 {
            let Some(at) = f.data_start() else { bail!("the SketchUp archive's directory can't be read") };
            spans.push((at, at.saturating_add(f.compressed_size())));
        }
    }
    spans.sort_unstable();
    if spans.windows(2).any(|w| w[1].0 < w[0].1) {
        bail!("the SketchUp archive has entries that share the same bytes, so it was not read");
    }
    let inflated = std::cell::Cell::new(0u64);
    let person = crate::skp::person_file();
    let (max_model, max_inflated) = if person { (MAX_MODEL_DAT_PERSON, MAX_INFLATED_PERSON) } else { (MAX_MODEL_DAT, MAX_INFLATED) };
    // what can't be read says why (#296: "missing, over 64 MB or can't be read" left the person guessing)
    let mut read = |name: &str, limit: u64| -> Result<Vec<u8>, String> {
        let f = zip.by_name(name).map_err(|_| "it isn't in the file".to_string())?;
        let too_big = |n: u64| format!("it is {} MB once unpacked and SketchCraft reads up to {} MB of it", (n >> 20).max(1), limit >> 20);
        if f.size() > limit {
            return Err(too_big(f.size()));
        }
        if inflated.get().saturating_add(f.size()) > max_inflated {
            return Err(format!("the model and its pictures add up to more than the {} MB that are read", max_inflated >> 20));
        }
        // stop at the limit whatever the directory claims
        // room for what the directory says (never past the limit), so reading doesn't double its way up
        let mut v = Vec::with_capacity(f.size().min(limit) as usize);
        f.take(limit + 1).read_to_end(&mut v).map_err(|_| "it is damaged in the file".to_string())?;
        if v.len() as u64 > limit {
            return Err(too_big(v.len() as u64));
        }
        inflated.set(inflated.get() + v.len() as u64);
        Ok(v)
    };
    let model = read("model.dat", max_model).map_err(|why| {
        let more = if person { "" } else { " (an agent, a plugin or the library can read less than you can by opening it yourself)" };
        anyhow::anyhow!("the model inside this SketchUp file (model.dat) couldn't be read: {why}{more}")
    })?;
    if model.len() < 6 {
        bail!("empty model.dat");
    }
    let root = Node { d: &model[..], tag: 0 };
    let top = root.get(0x1f4).context("model.dat has an unexpected layout")?;

    // materials: id -> name; color and image from the archive's material.xml
    let mut file = SkpFile { version, ..Default::default() };
    let mut textures: HashMap<u32, Texture> = HashMap::new();
    let mut recs = Vec::new();
    top.find_all(0x32c8, &mut recs);
    let mut mat_names: HashMap<u64, String> = HashMap::new();
    for r in recs {
        let (Some(id), Some(name)) = (id_of(&r), r.get(0x32cc)) else { continue };
        mat_names.insert(id, name.text());
    }

    // tags: each is a 0x3c8c record under 0x1f8/0x3a98/0x3a99, its name in 0x3c8d
    if let Some(list) = top.at(&[0x1f8, 0x3a98, 0x3a99]) {
        file.tags = list.all(0x3c8c).iter().filter_map(|t| t.get(0x3c8d).map(|n| n.text())).take(10_000).collect();
        // what drawing elements name (0x7d2 in their header) is the tag's id (0x5dc/0x5de); 0x3c8e is 1 for a tag
        // SketchUp hides. The first is the default tag ("Layer0", "Untagged"): what is on it is untagged here too.
        for (i, t) in list.all(0x3c8c).iter().enumerate().take(10_000) {
            let (Some(id), Some(name)) = (id_of(t), t.get(0x3c8d)) else { continue };
            let name = name.text();
            if i == 0 || name.is_empty() || name == "Layer0" {
                continue;
            }
            let hidden = t.get(0x3c8e).is_some_and(|h| h.num() != 0);
            file.layers.insert(id as u32, (name, hidden));
        }
    }

    // the model's own view (0x1fa/0x34bc) and the scenes (0x207/0x6d60/0x6d61, one 0x7148 each)
    file.camera = top.at(&[0x1fa, 0x34bc]).and_then(|c| camera_of(&c));
    if let Some(list) = top.at(&[0x207, 0x6d60, 0x6d61]) {
        for p in list.all(0x7148).into_iter().take(1_000) {
            let name = p.get(0x7153).map(|n| n.text()).unwrap_or_default();
            let camera = p.at(&[0x714a, 0x34bc]).and_then(|c| camera_of(&c));
            // the tags it hides (0x7150) and the placements it hides (0x714b), each a list of (length byte, id) pairs
            let hidden_tags = p.get(0x7150).map(|l| id_list(&l));
            let hidden_placements = p.get(0x714b).map(|l| id_list(&l));
            // the section planes it cuts with (0x7151), another such list: at most one from the model's own list and one from
            // each component's; empty when it cuts with none. Bit 64 of its flags (0x7149) says it remembers them (#830)
            let cuts = p.get(0x7151).filter(|_| p.get(0x7149).is_none_or(|f| f.num() & 64 != 0)).map(|l| id_list(&l));
            file.scenes.push(crate::skp::SkpScene { name, camera, hidden_tags, hidden_placements, cuts });
        }
    }

    // definitions and the model's entities
    let defs = top.at(&[0x1f9, 0x1770, 0x1771]).map(|n| n.all(0x157c)).unwrap_or_default();
    let mut keys = Keys::default();
    for (i, def) in defs.iter().enumerate() {
        if let Some(g) = def.get(0x157e) {
            let g = g.text();
            if !g.is_empty() {
                keys.guid.insert(g, i as u32 + 1);
            }
        }
        if let Some(id) = def.at(&[0x1388, 0x7d0]).and_then(|h| id_of(&h)) {
            keys.id.insert(id, i as u32 + 1);
        }
    }
    for (i, def) in defs.iter().enumerate() {
        let ents = def.get(0x1388).map(|e| entities(&e, &keys)).unwrap_or_default();
        file.definitions.insert(i as u32 + 1, (String::new(), ents));
    }
    if let Some(e) = top.at(&[0x1f6, 0x1388]) {
        file.roots.push(entities(&e, &keys));
    }

    let (mut pictures, mut pixels) = (0usize, 0u64);
    for (&id, name) in &mat_names {
        if crate::skp::out_of_time() {
            bail!("this SketchUp file took too long to read, so it was not imported");
        }
        let Ok(xml) = read(&format!("materials/{name}/material.xml"), MAX_XML) else { continue };
        let xml = String::from_utf8_lossy(&xml).to_string();
        let attr = |k: &str| -> Option<String> {
            let i = xml.find(&format!(" {k}=\""))? + k.len() + 3;
            Some(xml[i..i + xml[i..].find('"')?].to_string())
        };
        // a channel is 0..255; anything else in the file (NaN, inf, out of range) is read as the nearest it can be
        let ch = |k: &str| (attr(k).and_then(|v| v.trim().parse::<f64>().ok()).filter(|c| !c.is_nan()).unwrap_or(200.0).clamp(0.0, 255.0) / 255.0) as f32;
        let color = [ch("colorRed"), ch("colorGreen"), ch("colorBlue")];
        file.materials.insert(id as u32, (name.trim_start_matches("_LC_").to_string(), color));
        if attr("hasTexture").as_deref() == Some("1") {
            file.textured.insert(id as u32);
            // the base image: the first <mat:image path="...">, written as "./file" (inside the material's own folder) or
            // as "materials/<folder>/file" (from the archive's root; a material may share another's folder)
            let img = xml.find("<mat:image ").and_then(|i| {
                let j = xml[i..].find("path=\"")? + i + 6;
                let p = &xml[j..j + xml[j..].find('"')?];
                Some(match p.strip_prefix("./") {
                    Some(rel) => format!("materials/{name}/{rel}"),
                    None => p.to_string(),
                })
            });
            let shown = name.trim_start_matches("_LC_");
            let bytes = match img {
                Some(p) => read(&p, MAX_PICTURE).map_err(|why| format!("its picture {} can't be used: {why}", p.rsplit('/').next().unwrap_or(&p))),
                None => Err("its picture isn't named in the file".to_string()),
            };
            if let Err(why) = &bytes {
                if xml.contains("<mat:image ") {
                    crate::safety::note_skipped(shown, &format!("{why}; the material keeps its color"));
                }
            }
            let bytes = bytes.ok();
            let decoded = bytes.and_then(|b| decode_picture(&b, shown, &mut pictures, &mut pixels));
            if let Some((data, aspect)) = decoded {
                // the tile's size is saved with the material; without a usable one, a metre wide at the picture's shape
                let of_texture = xml.find("<mat:texture ").map_or("", |i| &xml[i..i + xml[i..].find('>').unwrap_or(0)]);
                let size = |k: &str| {
                    let i = of_texture.find(&format!(" {k}=\""))? + k.len() + 3;
                    let v: f64 = of_texture[i..i + of_texture[i..].find('"')?].trim().parse().ok()?;
                    (v > 1e-4 && v < 1e6).then_some(v)
                };
                let (tile, aspect) = match (size("xScale"), size("yScale")) {
                    (Some(w), Some(h)) => (w * 0.0254, h / w),
                    (Some(w), None) => (w * 0.0254, aspect),
                    _ => (1.0, aspect),
                };
                textures.insert(id as u32, Texture { data, tile, aspect });
            }
        }
    }
    if file.definitions.values().all(|(_, e)| e.faces.is_empty()) && file.roots.iter().all(|e| e.faces.is_empty()) {
        bail!("no geometry found in this SketchUp file");
    }
    file.textures = textures;
    Ok(file)
}

/// A camera record (0x34bc): the eye, the target and the up direction (inches), a perspective flag (0x34c2), how
/// tall a parallel view is (0x34c3, inches) and the field of view in degrees (0x34c4).
fn camera_of(c: &Node) -> Option<crate::skp::SkpCamera> {
    let v = |t: u16| -> Option<DVec3> {
        let f = c.get(t)?.f64s();
        (f.len() >= 3).then(|| DVec3::new(f[0], f[1], f[2]))
    };
    let (eye, target, up) = (v(0x34bd)?, v(0x34be)?, v(0x34bf)?);
    let fov = c.get(0x34c4)?.f64s().first().copied()?;
    let perspective = c.get(0x34c2).is_none_or(|p| p.num() != 0);
    // a parallel view has a height, not a field of view: the one that shows as much at the target (views keep a parallel
    // camera that way)
    let tall = c.get(0x34c3).and_then(|h| h.f64s().first().copied()).filter(|h| !perspective && h.is_finite() && *h > 0.0);
    let fov = tall.map(|h| 2.0 * (0.5 * h / eye.distance(target)).atan().to_degrees()).filter(|f| f.is_finite()).map_or(fov, |f| f.clamp(1.0, 170.0));
    let sane = |p: DVec3| p.is_finite() && p.abs().max_element() < 1e7;
    let ok = sane(eye) && sane(target) && eye.distance(target) > 1e-6 && up.is_finite() && (up.length() - 1.0).abs() < 1e-3 && (1.0..=170.0).contains(&fov);
    ok.then_some(crate::skp::SkpCamera { eye, target, up, fov, perspective })
}

/// A picture from a file, ready to keep: bounded work (a count, a pixel budget; the caller's deadline bounds the time).
/// What can't be read is said (`note_skipped`) and the material keeps its color. Gives the data URL and height / width.
pub(crate) fn decode_picture(b: &[u8], shown: &str, pictures: &mut usize, pixels: &mut u64) -> Option<(String, f64)> {
    if *pictures >= MAX_PICTURES {
        crate::safety::note_skipped(shown, "this file has more pictures than are read; the material keeps its color");
        return None;
    }
    *pictures += 1;
    let (w, h) = match crate::safety::image_dimensions(b) {
        Ok(wh) => wh,
        Err(_) => {
            crate::safety::note_skipped(shown, "its picture can't be read; the material keeps its color");
            return None;
        }
    };
    *pixels = pixels.saturating_add(w as u64 * h as u64);
    if *pixels > MAX_PIXELS {
        crate::safety::note_skipped(shown, "the pictures in this file add up to more than are read; the material keeps its color");
        return None;
    }
    shrink(b, shown)
}

/// An image as a data URL no bigger than 1024 px (JPEG unless it has alpha).
fn shrink(bytes: &[u8], name: &str) -> Option<(String, f64)> {
    use base64::Engine as _;
    let img = match crate::safety::decode_image(bytes, None) {
        Ok(i) => i,
        Err(e) => {
            // the material keeps its color; the import says which picture was left out
            crate::safety::note_skipped(name, &format!("{e}; the material keeps its color"));
            return None;
        }
    };
    let img = if img.width().max(img.height()) > 1024 { img.thumbnail(1024, 1024) } else { img };
    let mut out = Cursor::new(Vec::new());
    let mime = if img.color().has_alpha() {
        img.write_to(&mut out, image::ImageFormat::Png).ok()?;
        "png"
    } else {
        image::DynamicImage::ImageRgb8(img.to_rgb8()).write_to(&mut out, image::ImageFormat::Jpeg).ok()?;
        "jpeg"
    };
    let aspect = img.height() as f64 / img.width().max(1) as f64;
    Some((format!("data:image/{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(out.into_inner())), aspect))
}

/// How placements name their definition: by GUID text (up to SketchUp 26)
/// or by the id of the definition's entities record (SketchUp 27).
#[derive(Default)]
struct Keys {
    guid: HashMap<String, u32>,
    id: HashMap<u64, u32>,
}

impl Keys {
    fn of(&self, i: &Node) -> Option<u32> {
        let by_guid = i.get(0x1965).map(|g| g.text()).filter(|g| !g.is_empty()).and_then(|g| self.guid.get(&g).copied());
        by_guid.or_else(|| i.get(0x1967).filter(|n| !n.d.is_empty()).and_then(|n| self.id.get(&n.num()).copied()))
    }
}

fn entities(e: &Node, keys: &Keys) -> Entities {
    let mut out = Entities::default();
    let mut verts: HashMap<u64, DVec3> = HashMap::new();
    for list in e.all(0x1389) {
        for v in list.all(0x9c4) {
            let (Some(id), Some(p)) = (id_of(&v), v.get(0x9c5)) else { continue };
            let p = p.f64s();
            if p.len() >= 3 {
                verts.insert(id, DVec3::new(p[0], p[1], p[2]));
            }
        }
    }
    let mut edges: HashMap<u64, (u64, u64, u64, u32)> = HashMap::new();
    for list in e.all(0x138a) {
        for ed in list.all(0xbb8) {
            let Some(h) = ed.get(0x7d0) else { continue };
            let (Some(id), Some(a), Some(b)) = (id_of(&h), ed.get(0xbb9), ed.get(0xbba)) else { continue };
            let flags = h.get(0x7d3).map(|f| f.num()).unwrap_or(0);
            let layer = h.get(0x7d2).map_or(0, |t| t.num() as u32);
            edges.insert(id, (a.num(), b.num(), flags, layer));
        }
    }
    let mut used = std::collections::HashSet::new();
    for list in e.all(0x138b) {
        for f in list.all(0xdac) {
            let h = f.get(0x7d0);
            let material = h.and_then(|h| h.get(0x7d1)).map(|m| m.num()).unwrap_or(0);
            let layer = h.and_then(|h| h.get(0x7d2)).map(|m| m.num()).unwrap_or(0) as u32;
            let hidden = h.and_then(|h| h.get(0x7d3)).is_some_and(|f| f.num() & HIDDEN_FLAG != 0);
            let mut rings: Vec<Vec<DVec3>> = Vec::new();
            for lp in f.get(0xdae).map(|l| l.all(0x1194)).unwrap_or_default() {
                let mut ring = Vec::new();
                for u in lp.get(0x1195).map(|x| x.all(0xfa0)).unwrap_or_default() {
                    let (Some(eid), rev) = (u.get(0xfa1).map(|x| x.num()), u.get(0xfa2).map(|x| x.num()).unwrap_or(0)) else { continue };
                    let Some(&(a, b, ..)) = edges.get(&eid) else { continue };
                    used.insert(eid);
                    if let Some(p) = verts.get(if rev != 0 { &b } else { &a }) {
                        ring.push(*p);
                    }
                }
                if ring.len() >= 3 {
                    rings.push(ring);
                }
            }
            if rings.is_empty() {
                continue;
            }
            // where the picture sits on the front
            let mut placed = Vec::new();
            if let Some(h) = h {
                h.find_all(0x2711, &mut placed);
            }
            let map = placed.first().and_then(|front| front.at(&[0x2713, 0x2715])).and_then(|m| <[f64; 9]>::try_from(m.f64s()).ok());
            let map = map.filter(|m| m.iter().all(|v| v.is_finite() && v.abs() < 1e9));
            let outer = rings.remove(0);
            out.faces.push(SkpFace { normal: geom::newell(&outer).normalize_or_zero(), outer, holes: rings, material: material as u32, back: 0, map, tex: None, layer, hidden });
        }
    }
    // soft and hidden flags for the faces' edges, and loose lines
    for (id, (a, b, flags, layer)) in &edges {
        let (Some(pa), Some(pb)) = (verts.get(a), verts.get(b)) else { continue };
        let (soft, hidden) = (flags & 0x10 != 0, flags & HIDDEN_FLAG != 0);
        if soft || hidden || !used.contains(id) {
            out.lines.push(SkpLine { a: *pa, b: *pb, soft, hidden, layer: *layer });
        }
    }
    // placements: grouped in 0x138d/0x1d4c, and (SketchUp 27) listed in 0x138c
    let mut placements = Vec::new();
    for list in e.all(0x138d) {
        for g in list.all(0x1d4c) {
            placements.extend(g.all(0x1964));
        }
    }
    for list in e.all(0x138c) {
        placements.extend(list.all(0x1964));
    }
    // pictures (images) are placed the same way, one level further down
    for list in e.all(0x1390) {
        for img in list.all(0x1f40) {
            placements.extend(img.all(0x1964));
        }
    }
    {
        {
            for i in placements {
                let Some(key) = keys.of(&i) else { continue };
                let m = i.get(0x1966).map(|m| m.f64s()).unwrap_or_default();
                let t = if m.len() >= 13 {
                    let s = if m[12].abs() > 1e-12 { 1.0 / m[12] } else { 1.0 };
                    // The file stores basis rows; glam takes columns.
                    DMat4::from_cols(
                        DVec4::new(m[0], m[3], m[6], 0.0),
                        DVec4::new(m[1], m[4], m[7], 0.0),
                        DVec4::new(m[2], m[5], m[8], 0.0),
                        DVec4::new(m[9] * s, m[10] * s, m[11] * s, 1.0),
                    )
                } else {
                    DMat4::IDENTITY
                };
                out.instances.push((key, t));
                // the placement's header: its own paint (0x7d1), tag (0x7d2) and flags (bit 0: hidden in SketchUp)
                let h = i.get(0x7d0);
                out.instance_materials.push(h.and_then(|h| h.get(0x7d1)).map_or(0, |m| m.num() as u32));
                out.instance_layers.push(h.and_then(|h| h.get(0x7d2)).map_or(0, |m| m.num() as u32));
                out.instance_hidden.push(h.and_then(|h| h.get(0x7d3)).is_some_and(|f| f.num() & HIDDEN_FLAG != 0));
                out.instance_ids.push(h.and_then(|h| id_of(&h)).unwrap_or(0) as u32);
            }
        }
    }
    // section planes: 0x1393 holds one 0x445c each, with the cutting plane (a, b, c, d in inches) at 0x445d,
    // its id in the header and its name at 0x445e
    for list in e.all(0x1393) {
        for sec in list.all(0x445c) {
            if let Some(p) = sec.get(0x445d).map(|p| p.f64s()) {
                if p.len() >= 4 {
                    out.sections.push([p[0], p[1], p[2], p[3]]);
                    out.section_ids.push(sec.get(0x7d0).and_then(|h| id_of(&h)).unwrap_or(0) as u32);
                    out.section_names.push(sec.get(0x445e).map(|n| n.text()).unwrap_or_default());
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `[tag u16][length u32][body]`
    fn rec(tag: u16, body: &[u8]) -> Vec<u8> {
        let mut v = tag.to_le_bytes().to_vec();
        v.extend((body.len() as u32).to_le_bytes());
        v.extend(body);
        v
    }

    #[test]
    fn records_are_walked_one_at_a_time_with_the_same_answers() {
        // R0318-E03: a body of a million empty records, then the one asked for
        let mut d: Vec<u8> = (0..1_000_000).flat_map(|_| rec(1, &[])).collect();
        d.extend(rec(7, b"found"));
        let root = Node { d: &d, tag: 0 };
        assert_eq!(root.get(7).map(|n| n.text()), Some("found".to_string()));
        assert_eq!(root.all(1).len(), 1_000_000);
        // a body that isn't records all the way through is none
        let mut bad = rec(7, b"x");
        bad.extend([1, 0, 9]);
        assert!(Node { d: &bad, tag: 0 }.get(7).is_none());
    }

    #[test]
    fn find_all_gives_a_records_own_matches_then_each_child_s_in_order() {
        // a: [ b: [ m1 ], m2, c: [ m3 ] ]: m2 is a's own, so it comes before what is inside b and c
        let b = rec(2, &rec(9, b"m1"));
        let c = rec(3, &rec(9, b"m3"));
        let a = [b, rec(9, b"m2"), c].concat();
        let root = Node { d: &a, tag: 0 };
        let mut out = Vec::new();
        root.find_all(9, &mut out);
        assert_eq!(out.iter().map(|n| n.text()).collect::<Vec<_>>(), ["m2", "m1", "m3"]);
    }
}
