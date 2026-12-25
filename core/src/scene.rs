//! What a viewer needs to draw a model: triangles (with the face or component
//! each belongs to, for picking), edges (with ids, for picking lines), face
//! outlines, the outliner tree, tags, guides and saved views. Shared by the
//! desktop app and the browser bridge.

use crate::geom;
use crate::components::Only;
use crate::editing::{Editing, Opened};
use crate::model::Model;
use serde_json::{json, Value};

/// The most triangles a scene is built for (#296). A model that expands past it is open, but is not drawn: building
/// and sending a scene costs about 100 bytes of JSON and a few microseconds per triangle, so a model of 8 million
/// expanded edges and faces (a local build with the size limit raised) asked for gigabytes and left the window
/// not responding. Opening and importing refuse a model whose triangles pass `nesting::MAX_EXPANDED`, so everything
/// that opens is drawn.
pub const MAX_SCENE_TRIANGLES: usize = crate::nesting::MAX_EXPANDED;

pub(crate) const DEFAULT_COLOR: [f32; 3] = [0.95, 0.94, 0.91];
const BACK_COLOR: [f32; 3] = [0.65, 0.68, 0.82];

/// One big flat list of numbers in the scene. `F32`'s second number is the rounding step (0: none): the JSON form
/// rounds to it so big imports stay a few MB of text, and the binary form rounds the same way before storing the
/// float, so the viewport gets the very same numbers by either road.
pub enum Arr {
    F32(Vec<f32>, f64),
    F64(Vec<f64>),
    U32(Vec<u32>),
    I32(Vec<i32>),
    U16(Vec<u16>),
    U8(Vec<u8>),
}

/// One face of the scene's `faces` list (what the viewport picks and measures).
pub struct FaceRow {
    id: u32,
    normal: [f64; 3],
    outer: Vec<[f64; 3]>,
    group: Option<u32>,
    area: f64,
    material: Option<String>,
    hidden: bool,
}

/// One edge of the scene's `edgeList`.
pub struct EdgeRow {
    id: u32,
    a: [f64; 3],
    b: [f64; 3],
    va: u32,
    vb: u32,
    group: Option<u32>,
    curve: Option<u32>,
    soft: bool,
    seam: bool,
    /// the edge's own line weight and style (null for nearly every edge)
    draft: Value,
}

/// The big arrays of a scene, by the name they have in the scene object (`positions`, `triFace`, ...), and the faces and
/// edges of the model, kept apart from the small rest so the binary road never builds them as JSON (#332).
#[derive(Default)]
pub struct Bulk {
    pub arrays: Vec<(&'static str, Arr)>,
    pub faces: Vec<FaceRow>,
    pub edges: Vec<EdgeRow>,
    /// where the chunks of the scene sit, when a delta can follow it (see `delta`)
    pub layout: Option<Layout>,
    /// components drawn as instances (#33), only in the scene the viewport gets as bytes
    pub instanced: Vec<IGroup>,
}

fn rounded(x: f32, step: f64) -> f64 {
    let v = (x as f64 / step).round() * step;
    (v * 1e6).round() / 1e6
}

impl Bulk {
    /// Put every array into `out` as a JSON list (what `build` always did).
    pub fn into_json(self, out: &mut Value) {
        out["faces"] = Value::Array(
            self.faces
                .into_iter()
                .map(|f| json!({"id": f.id, "normal": f.normal, "outer": f.outer, "group": f.group, "area": f.area, "material": f.material, "hidden": f.hidden}))
                .collect(),
        );
        out["edgeList"] = Value::Array(
            self.edges
                .into_iter()
                .map(|e| json!({"seam": e.seam, "draft": e.draft, "id": e.id, "a": e.a, "b": e.b, "va": e.va, "vb": e.vb, "soft": e.soft, "group": e.group, "curve": e.curve}))
                .collect(),
        );
        for (name, a) in self.arrays {
            out[name] = match a {
                Arr::F32(v, step) if step > 0.0 => json!(v.iter().map(|x| rounded(*x, step)).collect::<Vec<f64>>()),
                Arr::F32(v, _) => json!(v),
                Arr::F64(v) => json!(v),
                Arr::U32(v) => json!(v),
                Arr::I32(v) => json!(v),
                Arr::U16(v) => json!(v),
                Arr::U8(v) => json!(v),
            };
        }
    }

    /// The scene as bytes for the viewport: `SCN1`, the length of the header (u32, little-endian), the header (JSON:
    /// `{"scene": everything but the big arrays, "arrays": [{"name", "type", "offset", "length"}]}`), then the arrays
    /// as little-endian numbers, each starting on a multiple of 8 bytes. An offset counts from the first such
    /// multiple of 8 after the header; `length` counts numbers, not bytes. Types: f32, f64, u32, i32, u16, u8.
    ///
    /// The faces and edges of the model (`faces`, `edgeList`) come as columns, one array each, named `faces:id`,
    /// `faces:normal` (3 numbers a face), `faces:start` (where each face's corners begin in `faces:outer`, one more than
    /// there are faces), `faces:outer` (3 numbers a corner), `faces:group` (-1: none), `faces:area`, `faces:material`
    /// (an index into the header's `materials`, -1: none) and `faces:hidden`; `edges:id`, `edges:ab` (6 numbers an
    /// edge), `edges:v` (2), `edges:group` and `edges:curve` (-1: none) and `edges:flags` (1: soft, 2: seam). The
    /// header's `drafts` lists `[edge index, draft]` for the few edges that have their own pen. The page makes the
    /// same lists of objects from them as the JSON holds.
    ///
    /// Components drawn as instances (#33, `plan_instancing`) come as groups: the header's `instanced` lists
    /// `{def, count, tris, edges, soft}` for group `k`, and its arrays are named `ig{k}.positions` (triangles in the component's
    /// own coordinates, 9 numbers each), `.colors`, `.backColors` (3 a triangle), `.pbr` (2), `.edges` and `.softEdges` (6 a
    /// segment), `.ids` (each placement's id) and `.mats` (its transform, 16 numbers, column-major). The lists named
    /// `positions`, `triFace`, `edges` ... then leave those placements out.
    pub fn encode(mut self, scene: Value) -> Vec<u8> {
        let (faces, edges) = (std::mem::take(&mut self.faces), std::mem::take(&mut self.edges));
        let mut materials: Vec<String> = Vec::new();
        let mut material_at: std::collections::HashMap<String, i32> = Default::default();
        let mut drafts = Vec::new();
        let none = |g: Option<u32>| g.map_or(-1, |g| g as i32);
        let n = faces.len();
        let (mut id, mut normal, mut start, mut outer) = (Vec::with_capacity(n), Vec::with_capacity(n * 3), Vec::with_capacity(n + 1), Vec::<f64>::new());
        let (mut group, mut area, mut material, mut hidden) = (Vec::with_capacity(n), Vec::with_capacity(n), Vec::with_capacity(n), Vec::with_capacity(n));
        start.push(0u32);
        for f in &faces {
            id.push(f.id);
            normal.extend(f.normal);
            for p in &f.outer {
                outer.extend(p);
            }
            start.push((outer.len() / 3) as u32);
            group.push(none(f.group));
            area.push(f.area);
            material.push(match &f.material {
                None => -1,
                Some(m) => *material_at.entry(m.clone()).or_insert_with(|| {
                    materials.push(m.clone());
                    materials.len() as i32 - 1
                }),
            });
            hidden.push(f.hidden as u8);
        }
        let mut arrays: Vec<(String, Arr)> = self.arrays.into_iter().map(|(n, a)| (n.to_string(), a)).collect();
        for (k, g) in std::mem::take(&mut self.instanced).into_iter().enumerate() {
            arrays.extend(g.arrays(k));
        }
        let arrays_rows = |a: [(&str, Arr); 8]| a.map(|(n, x)| (n.to_string(), x));
        arrays.extend(arrays_rows([
            ("faces:id", Arr::U32(id)),
            ("faces:normal", Arr::F64(normal)),
            ("faces:start", Arr::U32(start)),
            ("faces:outer", Arr::F64(outer)),
            ("faces:group", Arr::I32(group)),
            ("faces:area", Arr::F64(area)),
            ("faces:material", Arr::I32(material)),
            ("faces:hidden", Arr::U8(hidden)),
        ]));
        let n = edges.len();
        let (mut id, mut ab, mut v, mut group, mut curve, mut flags) = (Vec::with_capacity(n), Vec::with_capacity(n * 6), Vec::with_capacity(n * 2), Vec::with_capacity(n), Vec::with_capacity(n), Vec::with_capacity(n));
        for (i, e) in edges.iter().enumerate() {
            id.push(e.id);
            ab.extend(e.a);
            ab.extend(e.b);
            v.extend([e.va, e.vb]);
            group.push(none(e.group));
            curve.push(none(e.curve));
            flags.push(e.soft as u8 | (e.seam as u8) << 1);
            if !e.draft.is_null() {
                drafts.push(json!([i, e.draft]));
            }
        }
        arrays.extend(
            [
                ("edges:id", Arr::U32(id)),
                ("edges:ab", Arr::F64(ab)),
                ("edges:v", Arr::U32(v)),
                ("edges:group", Arr::I32(group)),
                ("edges:curve", Arr::I32(curve)),
                ("edges:flags", Arr::U8(flags)),
            ]
            .map(|(n, x)| (n.to_string(), x)),
        );
        let mut data: Vec<u8> = Vec::new();
        let mut table = Vec::new();
        for (name, a) in arrays {
            while data.len() % 8 != 0 {
                data.push(0);
            }
            let offset = data.len();
            let (kind, length) = match a {
                Arr::F32(v, step) => {
                    data.reserve(v.len() * 4);
                    for x in &v {
                        let x = if step > 0.0 { rounded(*x, step) as f32 } else { *x };
                        data.extend_from_slice(&x.to_le_bytes());
                    }
                    ("f32", v.len())
                }
                Arr::F64(v) => {
                    data.reserve(v.len() * 8);
                    for x in &v {
                        data.extend_from_slice(&x.to_le_bytes());
                    }
                    ("f64", v.len())
                }
                Arr::U32(v) => {
                    data.reserve(v.len() * 4);
                    for x in &v {
                        data.extend_from_slice(&x.to_le_bytes());
                    }
                    ("u32", v.len())
                }
                Arr::I32(v) => {
                    data.reserve(v.len() * 4);
                    for x in &v {
                        data.extend_from_slice(&x.to_le_bytes());
                    }
                    ("i32", v.len())
                }
                Arr::U16(v) => {
                    data.reserve(v.len() * 2);
                    for x in &v {
                        data.extend_from_slice(&x.to_le_bytes());
                    }
                    ("u16", v.len())
                }
                Arr::U8(v) => {
                    data.extend_from_slice(&v);
                    ("u8", v.len())
                }
            };
            table.push(json!({"name": name, "type": kind, "offset": offset, "length": length}));
        }
        // (written out by hand: `json!` would copy the whole scene)
        let header = format!("{{\"scene\":{scene},\"arrays\":{},\"materials\":{},\"drafts\":{}}}", Value::Array(table), json!(materials), Value::Array(drafts)).into_bytes();
        let start = (8 + header.len()).div_ceil(8) * 8;
        let mut out = Vec::with_capacity(start + data.len());
        out.extend_from_slice(b"SCN1");
        out.extend_from_slice(&(header.len() as u32).to_le_bytes());
        out.extend_from_slice(&header);
        out.resize(start, 0);
        out.extend_from_slice(&data);
        out
    }
}


/// How many ids of the model's own faces or edges make one chunk of a scene (#34).
pub const BLOCK: u32 = 2048;

/// One chunk of a scene: the triangles of a block of the model's own faces, the edges of a block of its own edges, or
/// everything one placement draws (its triangles and its edges). Order in a scene: the model's own, then placements.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug, PartialOrd, Ord)]
pub enum Key {
    Faces(u32),
    Edges(u32),
    Inst(u32),
}

/// Where each chunk's triangles, edges and soft edges sit in a scene's lists, in the order they are in.
#[derive(Clone, Default, Debug, PartialEq)]
pub struct Layout {
    pub tris: Vec<(Key, usize)>,
    /// chunk, edges, soft edges
    pub edges: Vec<(Key, usize, usize)>,
}

/// The triangle lists of a scene (or of one chunk of it).
#[derive(Default)]
struct Tris {
    positions: Vec<f32>,
    colors: Vec<f32>,
    back_colors: Vec<f32>,
    tri_face: Vec<u32>,
    // image materials: texture coordinates per vertex, a texture index per triangle
    uvs: Vec<f32>,
    // vertex colours (a tint per corner), only when something is painted
    vcolors: Vec<f32>,
    any_vcol: bool,
    tri_tex: Vec<i32>,
    // faces with their own texture coordinates (an unwrap): 1 per triangle; the viewport's checker uses them
    tri_uv: Vec<u8>,
    any_own_uv: bool,
    // roughness and metalness per triangle, for the physically based style
    pbr: Vec<f32>,
    // how solid each triangle looks (`Material::solidity`), only when something is see-through
    solid: Vec<f32>,
    any_clear: bool,
    textures: Vec<Value>,
    tex_index: std::collections::HashMap<String, i32>,
    runs: Vec<(Key, usize)>,
}

impl Tris {
    /// nothing a delta can't carry: no pictures, vertex colours, unwrapped or see-through faces
    fn plain(&self) -> bool {
        self.textures.is_empty() && !self.any_vcol && !self.any_own_uv && !self.any_clear && !self.tri_tex.iter().any(|t| *t >= 0)
    }
}

/// The line lists of a scene (or of one chunk of it).
#[derive(Default)]
struct Segs {
    edges: Vec<f32>,
    edge_ids: Vec<u32>,
    soft_edges: Vec<f32>,
    // line weights and styles (tag and edge): one entry per segment in `edges`, 0 for the default line; the table
    // lists each distinct pen once. Weights are paper millimetres; the viewer turns them into pixels.
    edge_style: Vec<u16>,
    style_table: Vec<crate::draft::ir::Pen>,
    runs: Vec<(Key, usize, usize)>,
}

type Figures = std::collections::BTreeMap<u32, (glam::DVec3, f64)>;
type FigTris = std::collections::BTreeMap<u32, (Vec<f32>, Vec<f32>, Vec<f32>)>;

/// One chunk of world faces, turned into triangles on its own (see `add_faces`): the same arrays as `Tris`, with the
/// textures named in the chunk's own order, then merged in chunk order.
#[derive(Default)]
struct FaceChunk {
    t: Tris,
    names: Vec<String>,
    figs: FigTris,
    /// per face with triangles: its chunk key and how many
    runs: Vec<(Key, usize)>,
}

fn faces_chunk(root: &Model, faces: &[crate::components::WFace], figs: &Figures) -> FaceChunk {
    let mut c = FaceChunk::default();
    let mut index: std::collections::HashMap<&str, i32> = Default::default();
    for f in faces {
        if let Some((pivot, _)) = figs.get(&f.owner) {
            let e = c.figs.entry(f.owner).or_default();
            let color = f.color.unwrap_or(DEFAULT_COLOR);
            for t in geom::triangulate(&f.outer, &f.holes, f.normal) {
                e.1.extend(color);
                for p in t {
                    let q = p - *pivot;
                    e.0.extend([q.x as f32, q.y as f32, q.z as f32]);
                }
            }
            continue;
        }
        let a = &mut c.t;
        let n0 = a.tri_face.len();
        let tex = f.material.as_ref().and_then(|name| root.find_material(name).and_then(|m| m.texture.as_ref()).map(|t| (name.as_str(), t)));
        let ti = match &tex {
            Some((name, _)) => *index.entry(name).or_insert_with(|| {
                c.names.push(name.to_string());
                c.names.len() as i32 - 1
            }),
            None => -1,
        };
        let a = &mut c.t;
        // tile axes: along the face, or along the projection direction
        let map = tex.as_ref().map(|(_, t)| crate::texmap::FaceMap::of(t, f));
        let color = f.color.unwrap_or(DEFAULT_COLOR);
        let (rough, metal) = f.material.as_ref().and_then(|n| root.find_material(n).map(|m| m.pbr(n))).unwrap_or((0.7, 0.0));
        let solid = f.material.as_ref().and_then(|n| root.find_material(n)).map_or(1.0, |m| m.solidity(f.material.as_deref().unwrap_or("")));
        a.any_clear |= solid < 1.0;
        // painted faces show paint on both sides; bare backs are blue
        let back = f.back_color.or(f.color).map(|c| [c[0] * 0.85, c[1] * 0.85, c[2] * 0.85]).unwrap_or(BACK_COLOR);
        let vc = crate::vertex_paint::CornerColors::of(f);
        a.any_vcol |= vc.any();
        let own = crate::texmap::Lightmap::own(f);
        a.any_own_uv |= own.any();
        for t in geom::triangulate(&f.outer, &f.holes, f.normal) {
            // one color per triangle (the app spreads it to the corners)
            a.colors.extend(color);
            a.back_colors.extend(back);
            a.pbr.extend([rough, metal]);
            a.solid.push(solid);
            for p in t {
                a.positions.extend([p.x as f32, p.y as f32, p.z as f32]);
                if own.any() && map.is_none() {
                    a.uvs.extend(own.at(p));
                } else {
                    let uv = map.as_ref().map(|mp| mp.uv(p)).unwrap_or([p.x, p.y]);
                    a.uvs.extend([uv[0] as f32, uv[1] as f32]);
                }
                a.vcolors.extend(vc.tint(p));
            }
            a.tri_face.push(f.owner);
            a.tri_tex.push(ti);
            a.tri_uv.push(own.any() as u8);
        }
        let key = if f.face.is_some() { Key::Faces(f.owner / BLOCK) } else { Key::Inst(f.owner) };
        let n = a.tri_face.len() - n0;
        if n > 0 {
            c.runs.push((key, n));
        }
    }
    c
}

/// Faces per chunk of triangulation work: fixed, so the chunks (and so the result) never depend on the thread count.
const FACE_CHUNK: usize = 512;

/// Turn world faces into triangles (what `build_parts` always did), noting which chunk each run of triangles is. The
/// faces are triangulated in chunks, on every core, and merged here in order: the arrays, the texture numbers and the
/// runs come out exactly as when one thread did it all.
fn add_faces(root: &Model, faces: Vec<crate::components::WFace>, figs: &Figures, fig_tris: &mut FigTris, a: &mut Tris) {
    for c in crate::par::map_chunks(&faces, FACE_CHUNK, |_, fs| faces_chunk(root, fs, figs)) {
        let FaceChunk { t, names, figs: cf, runs } = c;
        for (owner, (p, col, ed)) in cf {
            let e = fig_tris.entry(owner).or_default();
            e.0.extend(p);
            e.1.extend(col);
            e.2.extend(ed);
        }
        // the chunk's texture numbers become the scene's, in order of first use
        let global: Vec<i32> = names
            .into_iter()
            .map(|name| {
                let Tris { tex_index, textures, .. } = &mut *a;
                *tex_index.entry(name.clone()).or_insert_with(|| {
                    textures.push(json!(name));
                    textures.len() as i32 - 1
                })
            })
            .collect();
        a.positions.extend(t.positions);
        a.colors.extend(t.colors);
        a.back_colors.extend(t.back_colors);
        a.tri_face.extend(t.tri_face);
        a.uvs.extend(t.uvs);
        a.vcolors.extend(t.vcolors);
        a.any_vcol |= t.any_vcol;
        a.tri_tex.extend(t.tri_tex.into_iter().map(|i| if i < 0 { -1 } else { global[i as usize] }));
        a.tri_uv.extend(t.tri_uv);
        a.any_own_uv |= t.any_own_uv;
        a.pbr.extend(t.pbr);
        a.solid.extend(t.solid);
        a.any_clear |= t.any_clear;
        for (key, n) in runs {
            match a.runs.last_mut() {
                Some(r) if r.0 == key => r.1 += n,
                _ => a.runs.push((key, n)),
            }
        }
    }
}

/// Turn world edges into line segments, noting which chunk each run of them is.
fn add_edges(root: &Model, edges: Vec<crate::components::WEdge>, figs: &Figures, fig_tris: &mut FigTris, a: &mut Segs) {
    let pens = crate::draft::ir::Pens::new(false);
    let base = pens.ink(pens.medium);
    for e in edges {
        if let Some((pivot, _)) = figs.get(&e.owner) {
            if !e.soft {
                let (p, q) = (e.a - *pivot, e.b - *pivot);
                fig_tris.entry(e.owner).or_default().2.extend([p.x as f32, p.y as f32, p.z as f32, q.x as f32, q.y as f32, q.z as f32]);
            }
            continue;
        }
        let seg = [e.a.x as f32, e.a.y as f32, e.a.z as f32, e.b.x as f32, e.b.y as f32, e.b.z as f32];
        let key = if e.path.is_empty() { Key::Edges(e.owner / BLOCK) } else { Key::Inst(e.owner) };
        let (hard, soft) = if e.soft { (0, 1) } else { (1, 0) };
        match a.runs.last_mut() {
            Some(r) if r.0 == key => (r.1 += hard, r.2 += soft),
            _ => (a.runs.push((key, hard, soft)), ()),
        };
        if e.soft {
            a.soft_edges.extend(seg);
        } else {
            a.edges.extend(seg);
            a.edge_ids.push(e.owner);
            let at = if e.tag.is_some() || e.draft.is_some() {
                let pen = pens.for_tag(&root.drafting, e.tag.as_deref(), e.draft.as_deref(), base.clone(), false);
                if pen == base {
                    0
                } else {
                    // a model with very many distinct pens draws the rest with the default
                    match a.style_table.iter().position(|p| *p == pen) {
                        Some(i) => i + 1,
                        None if a.style_table.len() < 200 => {
                            a.style_table.push(pen);
                            a.style_table.len()
                        }
                        None => 0,
                    }
                }
            } else {
                0
            };
            a.edge_style.push(at as u16);
        }
    }
}

fn face_row(m: &Model, id: u32, f: &crate::model::Face, t: glam::DMat4, mirrored: bool) -> FaceRow {
    let outer = m.placed_loop(&f.outer, t, mirrored);
    FaceRow {
        id,
        normal: geom::newell(&outer).to_array(),
        outer: outer.iter().map(|p| p.to_array()).collect(),
        group: f.group,
        area: m.face_area(id),
        material: f.material.clone(),
        hidden: f.hidden,
    }
}

fn edge_row(m: &Model, id: u32, e: &crate::model::Edge, t: glam::DMat4) -> EdgeRow {
    EdgeRow {
        id,
        a: t.transform_point3(m.p(e.a)).to_array(),
        b: t.transform_point3(m.p(e.b)).to_array(),
        va: e.a,
        vb: e.b,
        group: e.group,
        curve: e.curve,
        soft: e.soft,
        seam: e.seam,
        draft: json!(e.draft),
    }
}

/// Names an HDRI picture for the window, which asks for its data (`hdri_info`) only when the name changes: its size and a
/// sample of its text (a few hundred bytes spread through it), not a pass over megabytes on every scene.
pub(crate) fn hdri_id(data: &str) -> String {
    const SAMPLES: usize = 256;
    let step = (data.len() / SAMPLES).max(1);
    let sum = data.as_bytes().iter().step_by(step).fold(0u64, |h, b| h.wrapping_mul(0x100_0000_01b3).wrapping_add(*b as u64 + 1));
    format!("{}-{sum:x}", data.len())
}

/// What a page that only looks at the model needs of a scene, as bytes (`Bulk::encode`): the triangles, lines, pictures,
/// repeated components and scale figures, and nothing that picks, edits or says where the file came from (no face
/// and edge lists, saved views, location, file name or notices).
pub fn viewer_bytes(root: &Model) -> Vec<u8> {
    const KEEP: [&str; 5] = ["instanced", "textures", "figures", "units", "materials"];
    const DROP_ARRAYS: [&str; 8] = ["seams", "ghostEdges", "editPositions", "editTriFace", "insidePositions", "insideTriOwner", "insideEdges", "insideEdgeIds"];
    let (head, mut bulk) = build_parts_binary(root, None);
    bulk.faces.clear();
    bulk.edges.clear();
    bulk.layout = None;
    bulk.arrays.retain(|(name, _)| !DROP_ARRAYS.contains(name));
    let mut small = serde_json::Map::new();
    for k in KEEP {
        if let Some(v) = head.get(k) {
            small.insert(k.into(), v.clone());
        }
    }
    // a picture nothing draws is not carried along
    let used: Vec<&str> = head["textures"].as_array().map(|t| t.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    if let Some(Value::Array(mats)) = small.get_mut("materials") {
        mats.retain(|m| m["texture"].is_null() || m["name"].as_str().is_some_and(|n| used.contains(&n)));
    }
    bulk.encode(Value::Object(small))
}

/// `at`: what is being edited, as a path of placements or a definition. Its geometry is then listed
/// in `faces` (editable), placed at that placement's transform.
pub fn build<'a>(root: &Model, at: impl Into<Editing<'a>>) -> Value {
    let (mut out, bulk) = build_parts(root, at);
    bulk.into_json(&mut out);
    out
}

/// The scene without its big arrays, and the arrays (see `Bulk`): every placement expanded to triangles, the same
/// as the JSON scene.
pub fn build_parts<'a>(root: &Model, at: impl Into<Editing<'a>>) -> (Value, Bulk) {
    build_parts_with(root, at, false)
}

/// The scene for the viewport as bytes: a component placed many times is sent once with its placements (`instancing`).
pub fn build_parts_binary<'a>(root: &Model, at: impl Into<Editing<'a>>) -> (Value, Bulk) {
    build_parts_with(root, at, instancing_on())
}

/// `instancing`: send a component that is placed `MIN_INSTANCES` times or more as its geometry once and a transform for
/// each placement (see `plan_instancing`), leaving those placements out of the lists of triangles and lines.
pub fn build_parts_with<'a>(root: &Model, at: impl Into<Editing<'a>>, instancing: bool) -> (Value, Bulk) {
    let at = at.into();
    let opened = at.open(root);
    let ctx = opened.component;
    // too heavy to draw: the model stays open and its own list entries are still sent, but none of its expanded geometry
    let too_heavy = root.expanded_triangles().ok().filter(|&n| n > MAX_SCENE_TRIANGLES);
    // face-me figures are drawn on their own (the viewer turns them to the camera)
    let figs: Figures = root.face_me_placements().into_iter().map(|(id, p, a)| (id, (p, a))).collect();
    let mut fig_tris: FigTris = Default::default();
    // (not while a component is open: it is drawn and edited in place)
    let plan = if instancing && ctx.is_none() && too_heavy.is_none() { plan_instancing(root) } else { None };
    let (except, groups) = plan.unwrap_or_default();
    let mut tris = Tris::default();
    let mut segs = Segs::default();
    if too_heavy.is_none() && !groups.is_empty() {
        add_faces(root, root.world_faces_of(Only::Except(&except)), &figs, &mut fig_tris, &mut tris);
        add_edges(root, root.world_edges_of(Only::Except(&except)), &figs, &mut fig_tris, &mut segs);
    } else {
        add_faces(root, if too_heavy.is_some() { Vec::new() } else { root.world_faces() }, &figs, &mut fig_tris, &mut tris);
        add_edges(root, if too_heavy.is_some() { Vec::new() } else { root.world_edges() }, &figs, &mut fig_tris, &mut segs);
    }

    // editable faces: top level, or the definition being edited (in world space)
    let (m, t) = match ctx.and_then(|d| root.definitions.get(&d)) {
        Some(def) => (&*def.model, opened.transform),
        None => (root, glam::DMat4::IDENTITY),
    };
    let mirrored = t.determinant() < 0.0;
    // the rows of the face and edge lists are worked out on every core, in the order of the ids (#31)
    let face_refs: Vec<(&u32, &crate::model::Face)> = m.faces.iter().collect();
    let faces: Vec<FaceRow> = crate::par::map(&face_refs, 1024, |&(&id, f)| face_row(m, id, f, t, mirrored));
    // when editing a component, its own faces are pickable one by one
    let (mut edit_pos, mut edit_tri) = (Vec::<f32>::new(), Vec::<u32>::new());
    if ctx.is_some() {
        for (&id, f) in &m.faces {
            let tp = |vertices: &[u32]| m.placed_loop(vertices, t, mirrored);
            let outer = tp(&f.outer);
            let holes: Vec<_> = f.holes.iter().map(|h| tp(h)).collect();
            for tri in geom::triangulate(&outer, &holes, geom::newell(&outer)) {
                for p in tri {
                    edit_pos.extend([p.x as f32, p.y as f32, p.z as f32]);
                }
                edit_tri.push(id);
            }
        }
    }
    let inside = if ctx.is_some() && too_heavy.is_none() { Inside::pick_lists(root, m, t) } else { Inside::default() };
    let edge_refs: Vec<(&u32, &crate::model::Edge)> = m.edges.iter().collect();
    let edge_list: Vec<EdgeRow> = crate::par::map(&edge_refs, 4096, |&(&id, e)| edge_row(m, id, e, t));
    let mut out = rest_of_scene(root, at, &opened, m, &tris.textures, &fig_tris, &figs, &segs.style_table, too_heavy);
    if !groups.is_empty() {
        out["instanced"] = json!(groups.iter().map(|g| json!({"def": g.def, "count": g.ids.len(), "tris": g.tris.tri_face.len(), "edges": g.segs.edges.len() / 6, "soft": g.segs.soft_edges.len() / 6})).collect::<Vec<_>>());
    }
    // The arrays are rounded when they are written (see `Arr`): 0.01 mm positions, 1/1000 colors; texture
    // coordinates only when something is textured.
    let textured = tris.tri_tex.iter().any(|t| *t >= 0) || tris.any_own_uv;
    // marked UV seams, as line segments in world space (the viewport draws them red)
    let seams: Vec<f32> = m.edges.values().filter(|e| e.seam).flat_map(|e| {
        let (a, b) = (t.transform_point3(m.p(e.a)), t.transform_point3(m.p(e.b)));
        [a.x as f32, a.y as f32, a.z as f32, b.x as f32, b.y as f32, b.z as f32]
    }).collect();
    let ghost = if too_heavy.is_some() { Vec::new() } else { ghost_edges(root) };
    // a scene a delta can follow (see `delta`): nothing that comes from the whole model rather than from its chunks
    let layout = (groups.is_empty() && too_heavy.is_none() && ctx.is_none() && fig_tris.is_empty() && tris.plain() && !tris.any_own_uv && segs.style_table.is_empty() && seams.is_empty() && ghost.is_empty() && delta_model_ok(root))
        .then(|| Layout { tris: std::mem::take(&mut tris.runs), edges: std::mem::take(&mut segs.runs) });
    let Tris { positions, colors, back_colors, tri_face, uvs, vcolors, any_vcol, tri_tex, tri_uv, any_own_uv, pbr, solid, any_clear, .. } = tris;
    let Segs { edges, edge_ids, soft_edges, edge_style, style_table, .. } = segs;
    let arrays = vec![
        ("positions", Arr::F32(positions, 1e-5)),
        ("colors", Arr::F32(colors, 1e-3)),
        ("backColors", Arr::F32(back_colors, 1e-3)),
        ("pbr", Arr::F32(pbr, 1e-2)),
        ("uvs", Arr::F32(if textured { uvs } else { Vec::new() }, 1e-4)),
        ("triTex", Arr::I32(tri_tex)),
        ("triFace", Arr::U32(tri_face)),
        ("triUv", Arr::U8(if any_own_uv { tri_uv } else { Vec::new() })),
        ("seams", Arr::F32(seams, 0.0)),
        ("edges", Arr::F32(edges, 1e-5)),
        ("edgeIds", Arr::U32(edge_ids)),
        ("edgeStyle", Arr::U16(if style_table.is_empty() { Vec::new() } else { edge_style })),
        ("softEdges", Arr::F32(soft_edges, 0.0)),
        ("ghostEdges", Arr::F32(ghost, 1e-5)),
        ("solid", Arr::F32(if any_clear { solid } else { Vec::new() }, 1e-2)),
        ("vcolors", Arr::F32(if any_vcol { vcolors } else { Vec::new() }, 1e-3)),
        ("editPositions", Arr::F32(edit_pos, 0.0)),
        ("editTriFace", Arr::U32(edit_tri)),
        ("insidePositions", Arr::F32(inside.positions, 1e-5)),
        ("insideTriOwner", Arr::U32(inside.tri_owner)),
        ("insideEdges", Arr::F32(inside.edges, 1e-5)),
        ("insideEdgeIds", Arr::U32(inside.edge_ids)),
    ];
    (out, Bulk { arrays, faces, edges: edge_list, layout, instanced: groups })
}

#[derive(Default)]
struct Inside {
    positions: Vec<f32>,
    tri_owner: Vec<u32>,
    edges: Vec<f32>,
    edge_ids: Vec<u32>,
}

impl Inside {
    fn pick_lists(root: &Model, open: &Model, t: glam::DMat4) -> Self {
        let mut lists = Inside::default();

        for f in open.faces_placed_in(root, t) {
            for triangle in geom::triangulate(&f.outer, &f.holes, f.normal) {
                lists.positions.extend(triangle.iter().flat_map(|p| [p.x as f32, p.y as f32, p.z as f32]));
                lists.tri_owner.push(f.owner);
            }
        }

        for e in open.edges_placed_in(root, t).iter().filter(|e| !e.soft) {
            lists.edges.extend([e.a.x, e.a.y, e.a.z, e.b.x, e.b.y, e.b.z].map(|v| v as f32));
            lists.edge_ids.push(e.owner);
        }

        lists
    }
}

// ---- instancing (#33) ---------------------------------------------------------------------------------------------

/// The fewest placements of one component that are sent as instances: fewer are cheaper as plain triangles.
pub const MIN_INSTANCES: usize = 8;

/// And the fewest triangles the copies add up to: a small component placed a few dozen times (a window), or a model of a few
/// tens of thousands of triangles, stays in the lists, where an edit can still be sent as a delta (#34) and nothing needs the
/// instanced drawing.
pub const MIN_INSTANCED_TRIANGLES: usize = 30_000;

/// Whether the viewport's scene sends repeated components as instances. On; `SKETCHCRAFT_NO_INSTANCING` turns it off in a
/// native build (the benchmark's "before"). The browser engine always has it on.
pub fn instancing_on() -> bool {
    #[cfg(not(target_arch = "wasm32"))]
    {
        std::env::var_os("SKETCHCRAFT_NO_INSTANCING").is_none()
    }
    #[cfg(target_arch = "wasm32")]
    {
        true
    }
}

/// One component drawn as instances: what one copy draws (in the component's own coordinates, nested placements
/// expanded), and where each placement puts it.
pub struct IGroup {
    pub def: u32,
    tris: Tris,
    segs: Segs,
    /// the placement of each copy (its id: what picking and selection name it by)
    ids: Vec<u32>,
    /// its transform, column-major, 16 numbers a placement
    mats: Vec<f32>,
}

impl IGroup {
    /// The arrays of group `k`: `ig{k}.positions`, `.colors`, `.backColors`, `.pbr` (per triangle, as the scene's own),
    /// `.edges`, `.softEdges` (6 numbers a segment), `.ids` and `.mats`.
    fn arrays(self, k: usize) -> Vec<(String, Arr)> {
        let n = |what: &str| format!("ig{k}.{what}");
        vec![
            (n("positions"), Arr::F32(self.tris.positions, 1e-5)),
            (n("colors"), Arr::F32(self.tris.colors, 1e-3)),
            (n("backColors"), Arr::F32(self.tris.back_colors, 1e-3)),
            (n("pbr"), Arr::F32(self.tris.pbr, 1e-2)),
            (n("edges"), Arr::F32(self.segs.edges, 1e-5)),
            (n("softEdges"), Arr::F32(self.segs.soft_edges, 0.0)),
            (n("ids"), Arr::U32(self.ids)),
            (n("mats"), Arr::F32(self.mats, 0.0)),
        ]
    }
}

/// Which top-level placements are drawn as instances, and the groups they make (None: none are). A placement is when
/// its component is placed at least `MIN_INSTANCES` times (and the copies add up to `MIN_INSTANCED_TRIANGLES`) by placements that draw the same way: shown, not mirrored,
/// no Dynamic Component attributes, not face-me, and (when tags have line styles) untagged. A component is when what
/// it draws is plain: no pictures, painted vertices or unwrapped faces, no line weights of its own, and it has
/// triangles. Anything else stays in the flat lists, so the scene holds it as it always did. With anything hidden
/// nothing is (View > Hidden Geometry draws the hidden things' lines from the whole expanded model).
fn plan_instancing(root: &Model) -> Option<(std::collections::HashSet<u32>, Vec<IGroup>)> {
    use std::collections::{BTreeMap, HashSet};
    if any_hidden(root) {
        return None;
    }
    let mut by_def: BTreeMap<u32, Vec<(u32, glam::DMat4)>> = BTreeMap::new();
    for (id, inst) in &root.instances {
        let Some(def) = root.definitions.get(&inst.def) else { continue };
        if def.face_me || !def.attrs.is_empty() || !inst.attrs.is_empty() {
            continue;
        }
        if !root.tag_visible(&inst.tag) || !root.group_visible(inst.parent) || (inst.tag.is_some() && !root.drafting.tag_styles.is_empty()) {
            continue;
        }
        let t = inst.transform;
        // a mirrored copy turns its faces inside out (the viewport can't flip them per copy)
        if !t.to_cols_array().iter().all(|x| x.is_finite()) || t.determinant() <= 1e-12 {
            continue;
        }
        by_def.entry(inst.def).or_default().push((*id, t));
    }
    let (figs, mut fig_tris): (Figures, FigTris) = Default::default();
    let (mut except, mut groups) = (HashSet::new(), Vec::new());
    for (d, list) in by_def {
        if list.len() < MIN_INSTANCES {
            continue;
        }
        let def = &root.definitions[&d];
        let mut tris = Tris::default();
        add_faces(root, Model::definition_faces(root, def), &figs, &mut fig_tris, &mut tris);
        if tris.tri_face.is_empty() || tris.tri_face.len() * list.len() < MIN_INSTANCED_TRIANGLES || !tris.plain() {
            continue;
        }
        let mut segs = Segs::default();
        add_edges(root, Model::definition_edges(root, def), &figs, &mut fig_tris, &mut segs);
        if !segs.style_table.is_empty() {
            continue;
        }
        let mut mats = Vec::with_capacity(list.len() * 16);
        for (_, t) in &list {
            mats.extend(t.to_cols_array().map(|x| x as f32));
        }
        let ids: Vec<u32> = list.iter().map(|(i, _)| *i).collect();
        except.extend(ids.iter().copied());
        groups.push(IGroup { def: d, tris, segs, ids, mats });
    }
    (!groups.is_empty()).then_some((except, groups))
}

fn group_rows(m: &Model) -> Vec<Value> {
    // faces per group in one pass (a count per group would scan every face for every group)
    let mut face_counts: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
    for f in m.faces.values() {
        if let Some(g) = f.group {
            *face_counts.entry(g).or_default() += 1;
        }
    }

    m.groups
        .iter()
        .map(|(id, g)| json!({"id": id, "name": g.name, "tag": g.tag, "hidden": g.hidden, "parent": g.parent, "locked": g.locked, "faces": face_counts.get(id).copied().unwrap_or(0), "ownAxes": g.axes.is_some()}))
        .collect()
}

fn instance_rows(root: &Model, m: &Model, t: glam::DMat4) -> Vec<Value> {
    m.instances
        .iter()
        .map(|(id, i)| json!({"id": id, "name": i.name, "component": i.def, "tag": i.tag, "hidden": i.hidden, "parent": i.parent, "transform": (t * i.transform).to_cols_array(), "attrs": i.attrs, "faceMe": root.definitions.get(&i.def).is_some_and(|d| d.face_me), "ownAxes": root.definitions.get(&i.def).is_some_and(|d| d.model.axes.is_some())}))
        .collect()
}

fn path_rows(root: &Model, at: Editing, depth: usize) -> Vec<Value> {
    let Editing::Path(path) = at else { return Vec::new() };
    let mut model = root;
    let mut rows = Vec::new();

    for id in path.iter().take(depth) {
        let Some(instance) = model.instances.get(id) else { break };
        let Some(definition) = root.definitions.get(&instance.def) else { break };
        let name = if instance.name.is_empty() { &definition.name } else { &instance.name };
        rows.push(json!({"id": id, "name": name}));
        model = &definition.model;
    }

    rows
}

/// Everything in a scene but its triangles, lines, faces and edges: the model's groups, placements, components, tags,
/// guides and the rest of the small things.
#[allow(clippy::too_many_arguments)]
fn rest_of_scene(root: &Model, at: Editing, opened: &Opened, m: &Model, textures: &[Value], fig_tris: &FigTris, figs: &Figures, style_table: &[crate::draft::ir::Pen], too_heavy: Option<usize>) -> Value {
    let ctx = opened.component;
    let t = if ctx.is_some() { opened.transform } else { glam::DMat4::IDENTITY };
    let groups = group_rows(root);
    let instances = instance_rows(root, root, glam::DMat4::IDENTITY);
    // placements per component, in the model and inside other components, counted in one pass each
    let mut placed_top: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
    for i in root.instances.values() {
        *placed_top.entry(i.def).or_default() += 1;
    }
    let mut placed_inside: std::collections::HashMap<u32, usize> = std::collections::HashMap::new();
    for o in root.definitions.values() {
        for i in o.model.instances.values() {
            *placed_inside.entry(i.def).or_default() += 1;
        }
    }
    let components: Vec<Value> = root
        .definitions
        .iter()
        .map(|(id, d)| {
            // placed in the model, and placed inside other components (parts)
            let top = placed_top.get(id).copied().unwrap_or(0);
            let inside = placed_inside.get(id).copied().unwrap_or(0);
            json!({"id": id, "name": d.name, "placed": top, "inside": inside, "source": d.source, "cuts": d.cuts})
        })
        .collect();
    // point clouds: what they are and where; the points come by cloud_data
    let clouds: Vec<Value> = root
        .clouds
        .iter()
        .map(|(id, c)| {
            let (lo, hi) = c.bounds().unwrap_or_default();
            json!({"id": id, "name": c.name, "count": c.len(), "colored": !c.colors.is_empty(), "hidden": c.hidden, "version": c.version, "lo": lo.to_array(), "hi": hi.to_array()})
        })
        .collect();
    let model_axes = json!(root.axes);
    let mut out = json!({
        "sections": root.sections,
        "activeSection": root.active_sections.first(),
        "activeSections": root.active_sections,
        "axes": axes_shown(root, opened),
        "clouds": clouds,
        "textures": textures,
        "materials": root.materials.iter().map(|(name, m)| json!({
            "name": name,
            "color": m.color,
            "texture": m.texture.as_ref().map(|t| json!({"data": t.data, "width": t.width, "height": t.height, "project": t.project})),
            "opacity": m.opacity,
            "solidity": m.solidity(name),
            "roughness": m.roughness,
            "metalness": m.metalness,
            "glass": m.glass,
            "emission": m.emission,
            "maps": m.maps.as_ref().map(|k| json!({"roughness": k.roughness, "metalness": k.metalness, "normal": k.normal, "normalStrength": k.normal_strength})),
        })).collect::<Vec<_>>(),
        // face-me figures: triangles and edges around their own point, and the
        // way they face now (radians, of their -y axis); turn them to the camera
        "figures": fig_tris.iter().map(|(id, (pos, col, edges))| {
            let (p, a) = figs[id];
            json!({"id": id, "pivot": p.to_array(), "facing": a, "positions": pos, "colors": col, "edges": edges})
        }).collect::<Vec<_>>(),
        "groups": groups,
        "instances": instances,
        "components": components,
        "loose": root.faces.values().filter(|f| f.group.is_none()).count(),
        "activeGroup": root.active_group,
        "editing": ctx,
        "editTransform": t.to_cols_array(),
        "tags": root.tags,
        "tagColors": root.tag_colors,
        "lockedTags": root.locked_tags,
        // the model's guides, and while a component is open, its own (made
        // inside it, kept in its coordinates) placed where it is
        "guides": root.guides.iter().map(|g| json!({"id": g.id, "p": g.p.to_array(), "dir": g.dir.map(|d| d.to_array())}))
            .chain((!std::ptr::eq(m, root)).then_some(&m.guides).into_iter().flatten().map(|g| json!({
                "id": g.id,
                "p": t.transform_point3(g.p).to_array(),
                "dir": g.dir.map(|d| t.transform_vector3(d).normalize_or_zero()).filter(|d| *d != glam::DVec3::ZERO).map(|d| d.to_array()),
            })))
            .collect::<Vec<_>>(),
        "views": root.views,
        "timeline": root.timeline,
        "anim": (!root.anim.is_empty()).then(|| root.anim.for_window()),
        "classes": root.classes,
        "location": root.location,
        "environment": root.environment,
        "hdri": root.hdri.as_ref().map(|h| json!({"id": hdri_id(&h.data), "rotation": h.rotation, "strength": h.strength})),
        "photoPoints": root.photo_points,
        "cages": root.cages.iter().filter(|(g, _)| root.groups.contains_key(g)).map(|(g, c)| (g.to_string(), c.for_window())).collect::<std::collections::BTreeMap<_, _>>(),
        "photoEdges": root.photo_edges,
        "annotations": root.annotations,
        "units": root.units,
    });
    // (set apart from the big literal above: json! stops expanding past a recursion limit)
    out["modelAxes"] = model_axes;
    out["inside"] = match ctx {
        Some(_) => json!({"groups": group_rows(m), "instances": instance_rows(root, m, t), "activeGroup": m.active_group}),
        None => Value::Null,
    };
    out["editPath"] = json!(path_rows(root, at, opened.components.len()));
    if let Some(n) = too_heavy {
        out["tooHeavy"] = json!({"triangles": n, "limit": MAX_SCENE_TRIANGLES});
        out["notice"] = json!(root.too_heavy_to_draw_text(n, MAX_SCENE_TRIANGLES));
    }
    out["tagStyles"] = json!(root.drafting.tag_styles);
    out["edgeStyles"] = json!(style_table.iter().map(|p| json!({"w": p.w, "dash": p.dash, "color": p.rgb})).collect::<Vec<_>>());
    out
}

/// Segments of everything that is hidden (and nothing else), for the viewer's View > Hidden Geometry: the edges of
/// the model with every hidden flag cleared, less the ones that already draw. Empty when nothing is hidden.
/// Anything hidden (a face, an edge, a group or a placement).
fn any_hidden(root: &Model) -> bool {
    root.faces.values().any(|f| f.hidden) || root.edges.values().any(|e| e.hidden) || root.groups.values().any(|g| g.hidden) || root.instances.values().any(|i| i.hidden)
}

fn ghost_edges(root: &Model) -> Vec<f32> {
    if !any_hidden(root) {
        return Vec::new();
    }
    let key = |a: glam::DVec3, b: glam::DVec3| {
        let k = |p: glam::DVec3| [(p.x as f32).to_bits(), (p.y as f32).to_bits(), (p.z as f32).to_bits()];
        let (ka, kb) = (k(a), k(b));
        if ka <= kb { (ka, kb) } else { (kb, ka) }
    };
    let shown: std::collections::HashSet<_> = root.world_edges().iter().filter(|e| !e.soft).map(|e| key(e.a, e.b)).collect();
    let mut all = root.clone();
    all.unhide_all();
    let mut out = Vec::new();
    for e in all.world_edges() {
        if e.soft || shown.contains(&key(e.a, e.b)) {
            continue;
        }
        out.extend([e.a.x as f32, e.a.y as f32, e.a.z as f32, e.b.x as f32, e.b.y as f32, e.b.z as f32]);
    }
    out
}

/// The drawing axes the person draws on now, in world space (#266): inside a component, its own (or its frame);
/// inside a group, the nearest one with its own; else the model's. Null: the world's.
fn axes_shown(root: &Model, opened: &Opened) -> Option<[[f64; 3]; 3]> {
    let Some(def) = opened.component.and_then(|d| root.definitions.get(&d)) else { return root.axes_here() };
    // where the component is drawn while it is open (the same placement `build` draws it at)
    let t = opened.transform;
    let local = def.model.axes_here().unwrap_or([[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]);
    crate::model::axes_through(t, local).or(root.axes)
}

/// What a scene says about where the person is working, and nothing of the drawing (see `Live::scene_binary_since`): the
/// open group, the drawing axes. The page takes these onto the scene it holds.
pub fn context_head(root: &Model) -> Value {
    json!({
        "activeGroup": root.active_group,
        "editing": Value::Null,
        "editTransform": glam::DMat4::IDENTITY.to_cols_array(),
        "axes": axes_shown(root, &Editing::Component(None).open(root)),
    })
}

// ---- incremental scenes (#34) ----------------------------------------------------------------------------------

/// What a scene was made from and how its lists are laid out: the next scene can be sent as what changed since.
pub struct SceneCache {
    /// which scene this is (the page says which one it holds when it asks for the next)
    pub seq: u64,
    pub model: Model,
    pub layout: Layout,
}

/// A model a delta can follow: nothing that comes from the whole model rather than from its chunks (Dynamic Component
/// attributes read their neighbours, face-me figures are drawn on their own, hidden things have ghost lines, marked
/// seams have their own list).
pub fn delta_model_ok(root: &Model) -> bool {
    root.definitions.values().all(|d| d.attrs.is_empty() && !d.face_me && d.model.instances.values().all(|i| i.attrs.is_empty()))
        && root.instances.values().all(|i| i.attrs.is_empty())
        && !any_hidden(root)
        && !root.edges.values().any(|e| e.seam)
}

/// Visit what differs between two maps by id: in `a` only, in `b` only, or in both with a different value.
fn diff_maps<V: PartialEq>(a: &std::collections::BTreeMap<u32, V>, b: &std::collections::BTreeMap<u32, V>, mut f: impl FnMut(u32, Option<&V>, Option<&V>)) {
    let (mut x, mut y) = (a.iter().peekable(), b.iter().peekable());
    loop {
        match (x.peek().copied(), y.peek().copied()) {
            (None, None) => break,
            (Some((i, v)), None) => {
                f(*i, Some(v), None);
                x.next();
            }
            (None, Some((j, w))) => {
                f(*j, None, Some(w));
                y.next();
            }
            (Some((i, v)), Some((j, w))) => {
                if i < j {
                    f(*i, Some(v), None);
                    x.next();
                } else if j < i {
                    f(*j, None, Some(w));
                    y.next();
                } else {
                    if v != w {
                        f(*i, Some(v), Some(w));
                    }
                    x.next();
                    y.next();
                }
            }
        }
    }
}

fn same_definition(a: &crate::model::Definition, b: &crate::model::Definition) -> bool {
    // (the model is shared between copies of the model until it is edited: a different one is a changed one)
    std::sync::Arc::ptr_eq(&a.model, &b.model) && a.name == b.name && a.attrs == b.attrs && a.source == b.source && a.cuts == b.cuts && a.face_me == b.face_me
}

/// What a change of groups and tags does to what is drawn (#559): the groups that were shown and are hidden now or the
/// other way round (a tag turned off or on, a group hidden, moved into another), and the tags whose visibility changed.
/// A placement or a component that uses one of those tags is drawn again. None when the change is more than that (a
/// tag a group is in changes how its lines are styled, when lines are styled by tag).
fn shown_changes(old: &Model, now: &Model) -> Option<(std::collections::HashSet<u32>, std::collections::HashSet<String>)> {
    use std::collections::HashSet;
    if old.groups == now.groups && old.tags == now.tags {
        return Some((HashSet::new(), HashSet::new()));
    }
    let tags: HashSet<String> = old.tags.keys().chain(now.tags.keys()).filter(|t| old.tag_visible(&Some((*t).clone())) != now.tag_visible(&Some((*t).clone()))).cloned().collect();
    let mut groups: HashSet<u32> = HashSet::new();
    for (id, g) in &now.groups {
        let Some(o) = old.groups.get(id) else { continue };
        if o.tag != g.tag && !now.drafting.tag_styles.is_empty() {
            return None;
        }
        if old.group_visible(Some(*id)) != now.group_visible(Some(*id)) {
            groups.insert(*id);
        }
    }
    Some((groups, tags))
}

/// Does a component draw something in one of `tags` (a group or a placement in it, at any depth)?
fn uses_tags(root: &Model, def: &crate::model::Definition, tags: &std::collections::HashSet<String>) -> bool {
    let tagged = |t: &Option<String>| t.as_ref().is_some_and(|t| tags.contains(t));
    def.model.groups.values().any(|g| tagged(&g.tag)) || def.model.instances.values().any(|i| tagged(&i.tag)) || def.model.instances.values().any(|i| root.definitions.get(&i.def).is_some_and(|d| uses_tags(root, d, tags)))
}

/// The most chunks one delta redraws; past it the scene is sent whole.
const MAX_DIRTY_CHUNKS: usize = 1024;

/// Put a chunk's new size in the list of triangles: in place when it is the same size, else the old place is taken out and
/// the chunk goes at the end. Every change is a `[at, remove, insert]` for the page to do in the order given.
fn place(list: &mut Vec<(Key, usize)>, key: Key, n: usize, ops: &mut Vec<[usize; 3]>) {
    if let Some(i) = list.iter().position(|(k, _)| *k == key) {
        let old = list[i].1;
        let at: usize = list[..i].iter().map(|x| x.1).sum();
        if old == n {
            ops.push([at, n, n]);
            return;
        }
        ops.push([at, old, 0]);
        list.remove(i);
    }
    if n > 0 {
        ops.push([list.iter().map(|x| x.1).sum(), 0, n]);
        list.push((key, n));
    }
}

/// The same for edges and soft edges, which are two lists with one chunk each.
fn place_edges(list: &mut Vec<(Key, usize, usize)>, key: Key, (h, s): (usize, usize), hard: &mut Vec<[usize; 3]>, soft: &mut Vec<[usize; 3]>) {
    if let Some(i) = list.iter().position(|(k, _, _)| *k == key) {
        let (oh, os) = (list[i].1, list[i].2);
        let at_h: usize = list[..i].iter().map(|x| x.1).sum();
        let at_s: usize = list[..i].iter().map(|x| x.2).sum();
        if (oh, os) == (h, s) {
            if h > 0 {
                hard.push([at_h, h, h]);
            }
            if s > 0 {
                soft.push([at_s, s, s]);
            }
            return;
        }
        if oh > 0 {
            hard.push([at_h, oh, 0]);
        }
        if os > 0 {
            soft.push([at_s, os, 0]);
        }
        list.remove(i);
    }
    if h > 0 || s > 0 {
        if h > 0 {
            hard.push([list.iter().map(|x| x.1).sum(), 0, h]);
        }
        if s > 0 {
            soft.push([list.iter().map(|x| x.2).sum(), 0, s]);
        }
        list.push((key, h, s));
    }
}

fn append(dst: &mut Tris, src: Tris) {
    dst.positions.extend(src.positions);
    dst.colors.extend(src.colors);
    dst.back_colors.extend(src.back_colors);
    dst.pbr.extend(src.pbr);
    dst.tri_face.extend(src.tri_face);
    dst.tri_tex.extend(src.tri_tex);
}

/// What changed between the model `cache` was made from and `now`, as a scene delta: the small rest of the scene whole
/// (with a `delta` entry: what to take out of and put into the page's lists), the new data for the chunks that changed,
/// and the faces and edges that changed. None when the scene must be sent whole: something changed that is not in a
/// chunk (tags, materials, groups, drafting), the model is not one a delta can follow, or too much changed.
///
/// A chunk is a block of `BLOCK` ids of the model's own faces (its triangles) or edges, or one placement. What is in
/// each is worked out as in a whole scene (the same code), only for the chunks that differ.
pub fn delta(cache: &SceneCache, now: &Model) -> Option<(Value, Bulk, Layout)> {
    use std::collections::{BTreeSet, HashSet};
    let old = &cache.model;
    if !delta_model_ok(now) || old.materials != now.materials || old.drafting != now.drafting {
        return None;
    }
    let (shown, shown_tags) = shown_changes(old, now)?;
    if now.expanded_triangles().ok().is_none_or(|n| n > MAX_SCENE_TRIANGLES) || now.over_corner_budget() {
        return None;
    }
    // a scene with instanced components is sent whole (its placements are not chunks of the lists)
    if instancing_on() && plan_instancing(now).is_some() {
        return None;
    }
    let mut moved: HashSet<u32> = HashSet::new();
    // (a point that only went into another group, or out of one, has not moved)
    diff_maps(&old.vertices, &now.vertices, |i, o, n| {
        if o.zip(n).is_none_or(|(o, n)| o.p != n.p) {
            moved.insert(i);
        }
    });
    // faces
    let (mut face_remove, mut face_add, mut face_blocks): (BTreeSet<u32>, BTreeSet<u32>, BTreeSet<u32>) = Default::default();
    let mut pairs: HashSet<(u32, u32)> = HashSet::new();
    diff_maps(&old.faces, &now.faces, |id, o, n| {
        if o.is_some() {
            face_remove.insert(id);
        }
        if n.is_some() {
            face_add.insert(id);
        }
        face_blocks.insert(id / BLOCK);
        // a face that came, went or changed can change which edges show
        for f in o.into_iter().chain(n) {
            for l in f.loops() {
                pairs.extend(crate::model::pairs(l).map(|(a, b)| (a.min(b), a.max(b))));
            }
        }
    });
    if !moved.is_empty() || !shown.is_empty() {
        for (&id, f) in &now.faces {
            if f.loops().any(|l| l.iter().any(|v| moved.contains(v))) {
                face_remove.insert(id);
                face_add.insert(id);
                face_blocks.insert(id / BLOCK);
            } else if f.group.is_some_and(|g| shown.contains(&g)) {
                // shown or hidden now: its triangles come or go (its row in the list of faces is the same)
                face_blocks.insert(id / BLOCK);
                for l in f.loops() {
                    pairs.extend(crate::model::pairs(l).map(|(a, b)| (a.min(b), a.max(b))));
                }
            }
        }
    }
    // edges
    let (mut edge_remove, mut edge_add, mut edge_blocks): (BTreeSet<u32>, BTreeSet<u32>, BTreeSet<u32>) = Default::default();
    diff_maps(&old.edges, &now.edges, |id, o, n| {
        if o.is_some() {
            edge_remove.insert(id);
        }
        if n.is_some() {
            edge_add.insert(id);
        }
        edge_blocks.insert(id / BLOCK);
    });
    if !moved.is_empty() || !pairs.is_empty() || !shown.is_empty() {
        for (&id, e) in &now.edges {
            if e.group.is_some_and(|g| shown.contains(&g)) {
                edge_blocks.insert(id / BLOCK);
            } else if !moved.is_empty() && (moved.contains(&e.a) || moved.contains(&e.b)) {
                edge_remove.insert(id);
                edge_add.insert(id);
                edge_blocks.insert(id / BLOCK);
            } else if pairs.contains(&(e.a.min(e.b), e.a.max(e.b))) {
                // the same line, but what a face beside it does may show it or hide it: redrawn, nothing to resend
                edge_blocks.insert(id / BLOCK);
            }
        }
    }
    // placements, and the ones that hold a component that changed
    let mut insts: BTreeSet<u32> = BTreeSet::new();
    diff_maps(&old.instances, &now.instances, |id, _, _| {
        insts.insert(id);
    });
    let mut changed: HashSet<u32> = HashSet::new();
    for (id, d) in &now.definitions {
        if !old.definitions.get(id).is_some_and(|o| same_definition(o, d)) || (!shown_tags.is_empty() && uses_tags(now, d, &shown_tags)) {
            changed.insert(*id);
        }
    }
    // placements that are shown or hidden now: their own tag, or the group they are in
    for (id, i) in &now.instances {
        if i.tag.as_ref().is_some_and(|t| shown_tags.contains(t)) || i.parent.is_some_and(|g| shown.contains(&g)) {
            insts.insert(*id);
        }
    }
    for id in old.definitions.keys() {
        if !now.definitions.contains_key(id) {
            changed.insert(*id);
        }
    }
    if !changed.is_empty() {
        // a component that holds a changed one has changed too
        loop {
            let before = changed.len();
            for (id, d) in &now.definitions {
                if !changed.contains(id) && d.model.instances.values().any(|i| changed.contains(&i.def)) {
                    changed.insert(*id);
                }
            }
            if changed.len() == before {
                break;
            }
        }
        for (id, i) in old.instances.iter().chain(now.instances.iter()) {
            if changed.contains(&i.def) {
                insts.insert(*id);
            }
        }
    }
    if face_blocks.len() + edge_blocks.len() + insts.len() > MAX_DIRTY_CHUNKS {
        return None;
    }
    // the chunks, redrawn
    let used = (!edge_blocks.is_empty()).then(|| now.edge_use());
    let mut lay = cache.layout.clone();
    let (mut tri_ops, mut edge_ops, mut soft_ops) = (Vec::new(), Vec::new(), Vec::new());
    let (mut tris, mut segs) = (Tris::default(), Segs::default());
    let (figs, mut fig_tris): (Figures, FigTris) = Default::default();
    for key in face_blocks.iter().map(|b| Key::Faces(*b)).chain(insts.iter().map(|i| Key::Inst(*i))) {
        let only = match key {
            Key::Faces(b) => Only::Faces(b.checked_mul(BLOCK)?, b.checked_add(1)?.checked_mul(BLOCK)?),
            Key::Inst(i) => Only::Inst(i),
            Key::Edges(_) => unreachable!(),
        };
        let mut acc = Tris::default();
        add_faces(now, now.world_faces_of(only), &figs, &mut fig_tris, &mut acc);
        if !acc.plain() {
            return None;
        }
        place(&mut lay.tris, key, acc.tri_face.len(), &mut tri_ops);
        append(&mut tris, acc);
    }
    for key in edge_blocks.iter().map(|b| Key::Edges(*b)).chain(insts.iter().map(|i| Key::Inst(*i))) {
        let only = match key {
            Key::Edges(b) => Only::Edges(b.checked_mul(BLOCK)?, b.checked_add(1)?.checked_mul(BLOCK)?, used.as_ref()?),
            Key::Inst(i) => Only::Inst(i),
            Key::Faces(_) => unreachable!(),
        };
        let mut acc = Segs::default();
        add_edges(now, now.world_edges_of(only), &figs, &mut fig_tris, &mut acc);
        if !acc.style_table.is_empty() {
            return None;
        }
        place_edges(&mut lay.edges, key, (acc.edges.len() / 6, acc.soft_edges.len() / 6), &mut edge_ops, &mut soft_ops);
        segs.edges.extend(acc.edges);
        segs.edge_ids.extend(acc.edge_ids);
        segs.soft_edges.extend(acc.soft_edges);
    }
    let faces: Vec<FaceRow> = face_add.iter().filter_map(|id| now.faces.get(id).map(|f| face_row(now, *id, f, glam::DMat4::IDENTITY, false))).collect();
    let edges: Vec<EdgeRow> = edge_add.iter().filter_map(|id| now.edges.get(id).map(|e| edge_row(now, *id, e, glam::DMat4::IDENTITY))).collect();
    let root_open = Editing::Component(None);
    let mut scene = rest_of_scene(now, root_open, &root_open.open(now), now, &[], &fig_tris, &figs, &[], None);
    scene["delta"] = json!({"tris": tri_ops, "edges": edge_ops, "soft": soft_ops, "removeFaces": face_remove, "removeEdges": edge_remove});
    let arrays = vec![
        ("positions", Arr::F32(tris.positions, 1e-5)),
        ("colors", Arr::F32(tris.colors, 1e-3)),
        ("backColors", Arr::F32(tris.back_colors, 1e-3)),
        ("pbr", Arr::F32(tris.pbr, 1e-2)),
        ("triTex", Arr::I32(tris.tri_tex)),
        ("triFace", Arr::U32(tris.tri_face)),
        ("edges", Arr::F32(segs.edges, 1e-5)),
        ("edgeIds", Arr::U32(segs.edge_ids)),
        ("softEdges", Arr::F32(segs.soft_edges, 0.0)),
    ];
    Some((scene, Bulk { arrays, faces, edges, layout: None, instanced: Vec::new() }, lay))
}

#[cfg(test)]
mod instancing_tests {
    use super::*;
    use glam::{DMat4, DVec3};

    fn f32s<'a>(b: &'a Bulk, name: &str) -> &'a [f32] {
        match b.arrays.iter().find(|(n, _)| *n == name) {
            Some((_, Arr::F32(v, _))) => v,
            _ => panic!("no f32 array {name}"),
        }
    }
    fn u32s<'a>(b: &'a Bulk, name: &str) -> &'a [u32] {
        match b.arrays.iter().find(|(n, _)| *n == name) {
            Some((_, Arr::U32(v))) => v,
            _ => panic!("no u32 array {name}"),
        }
    }
    /// the triangles (9 numbers) or segments (6) of each owner, in the order they come in
    fn by_owner<const N: usize>(list: &[f32], owner: &[u32]) -> std::collections::BTreeMap<u32, Vec<[f32; N]>> {
        let mut m: std::collections::BTreeMap<u32, Vec<[f32; N]>> = Default::default();
        for (i, o) in owner.iter().enumerate() {
            m.entry(*o).or_default().push(std::array::from_fn(|k| list[i * N + k]));
        }
        m
    }
    /// the same things for the same owners in the same order, to a tenth of a millimetre or so (the copies are placed by a
    /// 32-bit transform of 32-bit corners; the flat lists place 64-bit corners and round once)
    fn same<const N: usize>(a: &std::collections::BTreeMap<u32, Vec<[f32; N]>>, b: &std::collections::BTreeMap<u32, Vec<[f32; N]>>) {
        assert_eq!(a.keys().collect::<Vec<_>>(), b.keys().collect::<Vec<_>>(), "the same owners");
        for (o, x) in a {
            let y = &b[o];
            assert_eq!(x.len(), y.len(), "owner {o}");
            for (i, (p, q)) in x.iter().zip(y).enumerate() {
                for k in 0..N {
                    assert!((p[k] - q[k]).abs() < 1e-3, "owner {o} item {i} number {k}: {} against {}", p[k], q[k]);
                }
            }
        }
    }
    /// what the viewport's page does with a scene's instanced groups: each copy's triangles and lines placed by its transform
    fn expand(b: &Bulk) -> (Vec<f32>, Vec<u32>, Vec<f32>, Vec<u32>, Vec<f32>) {
        let (mut pos, mut own, mut edges, mut eown, mut soft) = (Vec::new(), Vec::new(), Vec::new(), Vec::new(), Vec::new());
        for g in &b.instanced {
            for (k, id) in g.ids.iter().enumerate() {
                let m = DMat4::from_cols_array(&std::array::from_fn(|i| g.mats[k * 16 + i] as f64));
                let put = |src: &[f32], dst: &mut Vec<f32>| {
                    for p in src.chunks(3) {
                        let w = m.transform_point3(DVec3::new(p[0] as f64, p[1] as f64, p[2] as f64));
                        dst.extend([w.x as f32, w.y as f32, w.z as f32]);
                    }
                };
                put(&g.tris.positions, &mut pos);
                own.extend(std::iter::repeat(*id).take(g.tris.tri_face.len()));
                put(&g.segs.edges, &mut edges);
                eown.extend(std::iter::repeat(*id).take(g.segs.edges.len() / 6));
                put(&g.segs.soft_edges, &mut soft);
            }
        }
        (pos, own, edges, eown, soft)
    }

    #[test]
    fn instanced_scene_expands_to_the_flat_scenes_triangles_and_lines() {
        let model = crate::bigfix::site(3, 300);
        let (flat_scene, flat) = build_parts_with(&model, None, false);
        let (scene, inst) = build_parts_with(&model, None, true);
        assert!(flat_scene.get("instanced").is_none(), "the JSON scene is unchanged");
        assert_eq!(inst.instanced.len(), 1);
        assert_eq!(inst.instanced[0].ids.len(), 300);
        assert_eq!(scene["instanced"][0]["count"], 300);
        // only the ground is left in the flat lists
        assert_eq!(u32s(&inst, "triFace").len(), 2);
        let (mut pos, mut own, mut edges, mut eown, soft) = expand(&inst);
        pos.extend_from_slice(f32s(&inst, "positions"));
        own.extend_from_slice(u32s(&inst, "triFace"));
        edges.extend_from_slice(f32s(&inst, "edges"));
        eown.extend_from_slice(u32s(&inst, "edgeIds"));
        same(&by_owner::<9>(&pos, &own), &by_owner::<9>(f32s(&flat, "positions"), u32s(&flat, "triFace")));
        same(&by_owner::<6>(&edges, &eown), &by_owner::<6>(f32s(&flat, "edges"), u32s(&flat, "edgeIds")));
        assert_eq!(soft.len() + f32s(&inst, "softEdges").len(), f32s(&flat, "softEdges").len());
        // the model's own faces and edges (what is picked and measured) are the same either way
        assert_eq!(flat.faces.len(), inst.faces.len());
        assert_eq!(flat.edges.len(), inst.edges.len());
        // much less is sent
        assert!(inst.instanced[0].tris.tri_face.len() > 50);
        assert!(f32s(&inst, "positions").len() * 20 < f32s(&flat, "positions").len());
    }

    #[test]
    fn what_instancing_cannot_draw_stays_flat() {
        // a few copies, or copies that add up to little: not worth it
        let m = crate::bigfix::site(3, MIN_INSTANCES - 1);
        assert!(build_parts_with(&m, None, true).1.instanced.is_empty());
        let m = crate::bigfix::site(3, 30);
        assert!(build_parts_with(&m, None, true).1.instanced.is_empty(), "30 trees are 3,300 triangles");
        // a mirrored copy and a copy with Dynamic Component attributes
        let mut m = crate::bigfix::site(3, 300);
        let ids: Vec<u32> = m.instances.keys().copied().collect();
        m.instances.get_mut(&ids[0]).unwrap().transform = DMat4::from_scale(DVec3::new(-1.0, 1.0, 1.0));
        m.instances.get_mut(&ids[1]).unwrap().attrs.insert("lenx".into(), "2".into());
        let (_, b) = build_parts_with(&m, None, true);
        assert_eq!(b.instanced[0].ids.len(), 298, "the mirrored and the dynamic copy stay flat");
        assert!(!b.instanced[0].ids.contains(&ids[0]) && !b.instanced[0].ids.contains(&ids[1]));
        let (_, flat) = build_parts_with(&m, None, false);
        let (mut pos, mut own, ..) = expand(&b);
        pos.extend_from_slice(f32s(&b, "positions"));
        own.extend_from_slice(u32s(&b, "triFace"));
        same(&by_owner::<9>(&pos, &own), &by_owner::<9>(f32s(&flat, "positions"), u32s(&flat, "triFace")));
        m.instances.get_mut(&ids[2]).unwrap().hidden = true;
        assert!(build_parts_with(&m, None, true).1.instanced.is_empty(), "anything hidden: the flat scene");
        // a component open for editing is drawn in place
        let m = crate::bigfix::site(3, 300);
        let def = *m.definitions.keys().next().unwrap();
        assert!(build_parts_with(&m, Some(def), true).1.instanced.is_empty());
    }

    #[test]
    fn instanced_scene_is_sent_as_bytes_and_is_never_a_delta() {
        let model = crate::bigfix::site(3, 300);
        let (scene, bulk) = build_parts_with(&model, None, true);
        assert!(bulk.layout.is_none(), "a delta can not follow an instanced scene");
        let bytes = bulk.encode(scene);
        let hlen = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
        let head: Value = serde_json::from_slice(&bytes[8..8 + hlen]).unwrap();
        let names: Vec<&str> = head["arrays"].as_array().unwrap().iter().filter_map(|a| a["name"].as_str()).collect();
        for n in ["ig0.positions", "ig0.colors", "ig0.backColors", "ig0.pbr", "ig0.edges", "ig0.softEdges", "ig0.ids", "ig0.mats"] {
            assert!(names.contains(&n), "{n} in {names:?}");
        }
        assert_eq!(head["scene"]["instanced"][0]["count"], 300);
        // a delta never follows an instanced model either
        let cache = SceneCache { seq: 1, model: model.clone(), layout: Layout::default() };
        assert!(delta(&cache, &model).is_none());
    }
}
