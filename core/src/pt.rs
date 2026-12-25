//! Photoreal renderer: a path tracer, on the graphics card (pt/gpu.rs) or the processor (here).
//!
//! - triangles from the model (components included) in a BVH (binned SAH)
//! - materials: paint (diffuse + a GGX specular coat), metal, thin glass,
//!   lights; picked from material names, colors and textures from the model
//! - light: a soft sun (next-event estimation) and an analytic sky, over a
//!   ground plane at the model's foot
//! - paths with Russian roulette; all cores; then a learned denoiser
//!   guided by albedo and normals (denoise/), and ACES tone mapping
//!
//! Everything is f32 inside; geometry comes in meters.

use crate::model::Model;
use crate::render::{self, CameraSpec, RenderOpts};
use glam::{DVec3, Vec3};
use image::{Rgb, RgbImage};
use std::collections::HashMap;

/// The same tracer on the graphics card, where there is one.
#[cfg(not(any(target_arch = "wasm32", target_os = "android")))]
mod gpu;

// ----- materials ------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Paint,
    Metal,
    Glass,
    Light,
}

#[derive(Clone, Debug)]
struct Mat {
    kind: Kind,
    color: Vec3,
    rough: f32,
    /// 0 dielectric .. 1 metal (a scalar from the material, or 1 for a metal by name)
    metal: f32,
    /// texture: index into `textures`, and its planar mapping
    tex: Option<(usize, Vec3, Vec3, Vec3, f32, f32)>,
    /// the PBR set's pictures, laid the way `tex` is
    maps: Option<MatMaps>,
}

/// A material's roughness, metalness and normal pictures (indices into `textures`). A roughness or metalness picture
/// multiplies the material's scalar (full when it has none).
#[derive(Clone, Copy, Debug)]
struct MatMaps {
    rough: Option<usize>,
    metal: Option<usize>,
    normal: Option<usize>,
    strength: f32,
}

/// What a point of a surface is made of.
struct Surf {
    kind: Kind,
    albedo: Vec3,
    rough: f32,
    metal: f32,
    /// the normal the light sees: the face's, bent by a normal map
    normal: Vec3,
}

struct Texture {
    w: usize,
    h: usize,
    px: Vec<Vec3>, // linear
}

impl Texture {
    fn sample(&self, u: f32, v: f32) -> Vec3 {
        let (fu, fv) = (u - u.floor(), v - v.floor());
        let x = ((fu * self.w as f32) as usize).min(self.w - 1);
        let y = (((1.0 - fv) * self.h as f32) as usize).min(self.h - 1);
        self.px[y * self.w + x]
    }
}

impl Texture {
    /// Pixels of a decoded picture: colours are sRGB (made linear); roughness, metalness and normal maps are data, kept as they are.
    fn of(img: &image::RgbImage, srgb: bool) -> Texture {
        let f = |v: u8| if srgb { srgb_to_linear(v as f32 / 255.0) } else { v as f32 / 255.0 };
        let px = img.pixels().map(|p| Vec3::new(f(p[0]), f(p[1]), f(p[2]))).collect();
        Texture { w: img.width() as usize, h: img.height() as usize, px }
    }
}

pub(crate) fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

/// How a material reads in a render: (clear glass, glow strength 0 = none). Asked for on the material, else guessed
/// from its name, as the path tracer does. Exports use it to say so (glTF transmission and emission).
pub(crate) fn looks(m: &crate::model::Model, name: &str) -> (bool, f32) {
    match m.find_material(name) {
        Some(x) if x.glass == Some(true) => (true, 0.0),
        Some(x) if x.emission.is_some_and(|e| e > 0.0) => (false, x.emission.unwrap_or(0.0)),
        Some(x) if see_through(x) => (true, 0.0),
        Some(x) if x.metalness.is_some() || x.glass == Some(false) => (false, 0.0),
        _ => match kind_of(name) {
            Kind::Glass => (true, 0.0),
            Kind::Light => (false, 5.0),
            _ => (false, 0.0),
        },
    }
}

/// A plain colour made see-through renders as glass of that colour.
fn see_through(m: &crate::model::Material) -> bool {
    m.texture.is_none() && m.opacity < 0.95 && m.glass != Some(false)
}

fn kind_of(name: &str) -> Kind {
    let n = name.to_ascii_lowercase();
    let has = |w: &[&str]| w.iter().any(|x| n.contains(x));
    if has(&["glass", "window", "glazing", "windshield"]) {
        Kind::Glass
    } else if has(&["metal", "steel", "chrome", "alumin", "iron", "copper", "brass"]) {
        Kind::Metal
    } else if has(&["light", "lamp", "glow", "emissive", "neon"]) {
        Kind::Light
    } else {
        Kind::Paint
    }
}

// ----- geometry ---------------------------------------------------------------------

#[derive(Clone, Copy)]
pub(crate) struct Tri {
    pub(crate) a: Vec3,
    pub(crate) e1: Vec3,
    pub(crate) e2: Vec3,
    pub(crate) n: Vec3,
    pub(crate) mat: u32,
    /// the shading normal at each corner (the face's own where its edges are hard), blended across the face
    pub(crate) ns: [Vec3; 3],
    /// the vertex-colour tint at each corner (white where the face is not painted)
    pub(crate) tint: [Vec3; 3],
}

impl Tri {
    /// A triangle shaded flat and untinted.
    pub(crate) fn flat(a: Vec3, e1: Vec3, e2: Vec3, n: Vec3, mat: u32) -> Tri {
        Tri { a, e1, e2, n, mat, ns: [n; 3], tint: [Vec3::ONE; 3] }
    }

    /// The weights of corners b and c (u, v) of the point `p` on the triangle's plane; a's is 1 - u - v.
    #[inline]
    pub(crate) fn bary(&self, p: Vec3) -> (f32, f32) {
        let w = p - self.a;
        let (d11, d12, d22) = (self.e1.dot(self.e1), self.e1.dot(self.e2), self.e2.dot(self.e2));
        let (dw1, dw2) = (w.dot(self.e1), w.dot(self.e2));
        let den = (d11 * d22 - d12 * d12).max(1e-30);
        (((d22 * dw1 - d12 * dw2) / den).clamp(0.0, 1.0), ((d11 * dw2 - d12 * dw1) / den).clamp(0.0, 1.0))
    }

    /// The corners' shading normal and tint at `p`, with the normal on the same side of the face as the geometric
    /// normal `n` the ray sees (`n` is `self.n` or its opposite).
    #[inline]
    pub(crate) fn shading_at(&self, p: Vec3, n: Vec3) -> (Vec3, Vec3) {
        let (u, v) = self.bary(p);
        let w = 1.0 - u - v;
        let mut s = (self.ns[0] * w + self.ns[1] * u + self.ns[2] * v).normalize_or_zero();
        if n.dot(self.n) < 0.0 {
            s = -s;
        }
        // a blend that points away from the face (a steep soft join seen at a graze) is not trusted
        if s == Vec3::ZERO || s.dot(n) <= 0.05 {
            s = n;
        }
        (s, self.tint[0] * w + self.tint[1] * u + self.tint[2] * v)
    }
}

/// Smooth the corner normals the way the viewport does (`smoothNormals`): corners at the same place (0.1 mm) share an
/// area-weighted average of the faces that meet them at under 35 degrees; sharper corners keep their face's own.
fn smooth_normals(tris: &mut [Tri]) {
    const COS: f32 = 0.819_152_04; // cos 35 degrees
    let key = |p: Vec3| [(p.x * 1e4).round() as i64, (p.y * 1e4).round() as i64, (p.z * 1e4).round() as i64];
    let mut at: HashMap<[i64; 3], Vec<(u32, u8)>> = HashMap::new();
    for (i, t) in tris.iter().enumerate() {
        if i % 4096 == 0 {
            crate::deadline::poll();
        }
        for (c, p) in [t.a, t.a + t.e1, t.a + t.e2].into_iter().enumerate() {
            at.entry(key(p)).or_default().push((i as u32, c as u8));
        }
    }
    let area: Vec<Vec3> = tris.iter().map(|t| t.e1.cross(t.e2)).collect();
    for group in at.into_values() {
        if group.len() < 2 {
            continue;
        }
        // the distinct directions meeting here, each with the summed (area-weighted) face normals pointing that way
        let mut kinds: Vec<(Vec3, Vec3)> = Vec::new();
        let mut of = Vec::with_capacity(group.len());
        for &(t, _) in &group {
            let u = tris[t as usize].n;
            let j = match kinds.iter().position(|(d, _)| (*d - u).abs().max_element() < 1e-4) {
                Some(j) => j,
                None => {
                    kinds.push((u, Vec3::ZERO));
                    kinds.len() - 1
                }
            };
            kinds[j].1 += area[t as usize];
            of.push(j);
        }
        if kinds.len() == 1 {
            continue;
        }
        let blended: Vec<Vec3> = kinds
            .iter()
            .map(|(d, own)| {
                let sum: Vec3 = kinds.iter().filter(|(e, _)| e.dot(*d) > COS).map(|(_, s)| *s).sum();
                let s = if sum.length_squared() < 1e-30 { *own } else { sum };
                s.normalize_or_zero()
            })
            .collect();
        for (&(t, c), j) in group.iter().zip(of) {
            if blended[j] != Vec3::ZERO {
                tris[t as usize].ns[c as usize] = blended[j];
            }
        }
    }
}

#[derive(Clone, Copy)]
struct Aabb {
    lo: Vec3,
    hi: Vec3,
}

impl Aabb {
    fn empty() -> Self {
        Aabb { lo: Vec3::splat(f32::MAX), hi: Vec3::splat(f32::MIN) }
    }
    fn grow(&mut self, p: Vec3) {
        self.lo = self.lo.min(p);
        self.hi = self.hi.max(p);
    }
    fn join(&mut self, b: &Aabb) {
        self.lo = self.lo.min(b.lo);
        self.hi = self.hi.max(b.hi);
    }
    fn area(&self) -> f32 {
        let d = (self.hi - self.lo).max(Vec3::ZERO);
        2.0 * (d.x * d.y + d.y * d.z + d.z * d.x)
    }
    /// Entry distance of a ray, if it hits before `tmax`.
    #[inline]
    fn hit(&self, o: Vec3, inv: Vec3, tmax: f32, pad: f32) -> Option<f32> {
        let t0 = (self.lo - pad - o) * inv;
        let t1 = (self.hi + pad - o) * inv;
        let tn = t0.min(t1).max_element();
        let tf = t0.max(t1).min_element();
        (tf >= tn.max(0.0) && tn < tmax).then_some(tn)
    }
}

struct Node {
    b: Aabb,
    /// leaf: first triangle and count; inner: left child index (right = left + 1), count 0
    start: u32,
    count: u32,
}

#[inline]
fn nonzero(v: f32) -> f32 {
    if v.abs() < 1e-6 {
        if v.is_sign_negative() { -1e-6 } else { 1e-6 }
    } else {
        v
    }
}

pub(crate) struct Bvh {
    nodes: Vec<Node>,
    tris: Vec<Tri>,
}

impl Bvh {
    pub(crate) fn build(mut tris: Vec<Tri>) -> Bvh {
        let n = tris.len();
        let bounds = |t: &Tri| {
            let mut b = Aabb::empty();
            b.grow(t.a);
            b.grow(t.a + t.e1);
            b.grow(t.a + t.e2);
            b
        };
        let mut boxes: Vec<Aabb> = tris.iter().map(bounds).collect();
        let mut cent: Vec<Vec3> = boxes.iter().map(|b| (b.lo + b.hi) * 0.5).collect();
        let mut nodes = vec![Node { b: Aabb::empty(), start: 0, count: n as u32 }];
        let mut stack = vec![0usize];
        while let Some(ni) = stack.pop() {
            let (s, c) = (nodes[ni].start as usize, nodes[ni].count as usize);
            let mut b = Aabb::empty();
            let mut cb = Aabb::empty();
            for i in s..s + c {
                b.join(&boxes[i]);
                cb.grow(cent[i]);
            }
            nodes[ni].b = b;
            if c <= 4 {
                continue;
            }
            // binned SAH on the widest centroid axis
            let ext = cb.hi - cb.lo;
            let axis = if ext.x >= ext.y && ext.x >= ext.z { 0 } else if ext.y >= ext.z { 1 } else { 2 };
            if ext[axis] < 1e-7 {
                continue;
            }
            const BINS: usize = 12;
            let mut bb = [Aabb::empty(); BINS];
            let mut bc = [0usize; BINS];
            let bin = |p: Vec3| (((p[axis] - cb.lo[axis]) / ext[axis] * BINS as f32) as usize).min(BINS - 1);
            for i in s..s + c {
                let k = bin(cent[i]);
                bb[k].join(&boxes[i]);
                bc[k] += 1;
            }
            let (mut best, mut best_cost) = (0, f32::MAX);
            for split in 1..BINS {
                let (mut l, mut r) = (Aabb::empty(), Aabb::empty());
                let (mut lc, mut rc) = (0, 0);
                for k in 0..split {
                    if bc[k] > 0 {
                        l.join(&bb[k]);
                        lc += bc[k];
                    }
                }
                for k in split..BINS {
                    if bc[k] > 0 {
                        r.join(&bb[k]);
                        rc += bc[k];
                    }
                }
                if lc == 0 || rc == 0 {
                    continue;
                }
                let cost = l.area() * lc as f32 + r.area() * rc as f32;
                if cost < best_cost {
                    best_cost = cost;
                    best = split;
                }
            }
            if best == 0 || best_cost >= b.area() * c as f32 {
                continue; // splitting doesn't pay: leaf
            }
            // partition in place
            let (mut i, mut j) = (s, s + c);
            while i < j {
                if bin(cent[i]) < best {
                    i += 1;
                } else {
                    j -= 1;
                    tris.swap(i, j);
                    boxes.swap(i, j);
                    cent.swap(i, j);
                }
            }
            let left = nodes.len();
            nodes.push(Node { b: Aabb::empty(), start: s as u32, count: (i - s) as u32 });
            nodes.push(Node { b: Aabb::empty(), start: i as u32, count: (s + c - i) as u32 });
            nodes[ni].start = left as u32;
            nodes[ni].count = 0;
            stack.push(left);
            stack.push(left + 1);
        }
        Bvh { nodes, tris }
    }

    /// Nearest hit: (t, triangle index, u, v).
    fn hit(&self, o: Vec3, d: Vec3, tmax: f32) -> Option<(f32, usize)> {
        self.hit_from(o, d, 1e-4, tmax, false)
    }

    /// Is anything between `tmin` and `tmax` along the ray? (Stops at the first thing found.)
    pub(crate) fn blocked(&self, o: Vec3, d: Vec3, tmin: f32, tmax: f32) -> bool {
        self.hit_from(o, d, tmin, tmax, true).is_some()
    }

    fn hit_from(&self, o: Vec3, d: Vec3, tmin: f32, tmax: f32, any: bool) -> Option<(f32, usize)> {
        // a ray that only grazes a triangle's edge counts as a hit when asked "is anything in the
        // way" (a drawing's edge that runs along another thing's silhouette is behind it)
        let tol = if any { 1e-5 } else { 0.0 };
        let pad = if any { 1e-4 } else { 0.0 };
        if self.tris.is_empty() {
            return None;
        }
        // an axis-aligned ray that starts exactly on a box face would divide 0 by 0 in the slab test
        // and miss; tilting it by a millionth keeps the maths finite
        let d = if any { Vec3::new(nonzero(d.x), nonzero(d.y), nonzero(d.z)) } else { d };
        let inv = Vec3::ONE / d;
        let mut best: Option<(f32, usize)> = None;
        let mut tbest = tmax;
        let mut stack = [0u32; 64];
        let mut sp = 1usize;
        while sp > 0 {
            sp -= 1;
            let node = &self.nodes[stack[sp] as usize];
            if node.b.hit(o, inv, tbest, pad).is_none() {
                continue;
            }
            if node.count > 0 {
                for i in node.start..node.start + node.count {
                    let t = &self.tris[i as usize];
                    // Moller-Trumbore
                    let p = d.cross(t.e2);
                    let det = t.e1.dot(p);
                    if det.abs() < 1e-12 {
                        continue;
                    }
                    let inv_det = 1.0 / det;
                    let s = o - t.a;
                    let u = s.dot(p) * inv_det;
                    if !(-tol..=1.0 + tol).contains(&u) {
                        continue;
                    }
                    let q = s.cross(t.e1);
                    let v = d.dot(q) * inv_det;
                    if v < -tol || u + v > 1.0 + tol {
                        continue;
                    }
                    let tt = t.e2.dot(q) * inv_det;
                    if tt > tmin && tt < tbest {
                        tbest = tt;
                        best = Some((tt, i as usize));
                        if any {
                            return best;
                        }
                    }
                }
            } else {
                let (l, r) = (node.start, node.start + 1);
                // nearer child last, so it's popped first
                let dl = self.nodes[l as usize].b.hit(o, inv, tbest, pad);
                let dr = self.nodes[r as usize].b.hit(o, inv, tbest, pad);
                match (dl, dr) {
                    (Some(a), Some(b)) => {
                        if sp + 2 > stack.len() {
                            continue;
                        }
                        if a < b {
                            stack[sp] = r;
                            stack[sp + 1] = l;
                        } else {
                            stack[sp] = l;
                            stack[sp + 1] = r;
                        }
                        sp += 2;
                    }
                    (Some(_), None) => {
                        stack[sp] = l;
                        sp += 1;
                    }
                    (None, Some(_)) => {
                        stack[sp] = r;
                        sp += 1;
                    }
                    _ => {}
                }
            }
        }
        best
    }
}

// ----- the scene ---------------------------------------------------------------------

#[derive(Clone)]
pub struct PtOpts {
    pub width: u32,
    pub height: u32,
    pub samples: u32,
    pub bounces: u32,
    pub camera: CameraSpec,
    /// direction toward the sun (unit), and how bright
    pub sun: DVec3,
    pub sun_strength: f32,
    pub denoise: bool,
    pub exposure: f32,
    /// how bright the sky's light is (1 = normal)
    pub sky_strength: f32,
    /// a plain backdrop color (sRGB 0..1) where the camera sees sky; the sky
    /// still lights the model
    pub background: Option<[f32; 3]>,
    /// the ground plane under the model (off: the model floats)
    pub ground: bool,
    /// the ground's color (sRGB 0..1)
    pub ground_color: Option<[f32; 3]>,
    /// the sun's color: -1 cool (overcast blue) .. 0 daylight .. 1 warm (golden hour)
    pub warmth: f32,
    /// a section cut, as `RenderOpts::clip`: only the direction's side is drawn, with its cut surfaces filled
    pub clip: Option<[f64; 6]>,
}

impl Default for PtOpts {
    fn default() -> Self {
        PtOpts {
            width: 960,
            height: 600,
            samples: 32,
            bounces: 6,
            camera: CameraSpec { eye: [10.0, -10.0, 8.0], target: [0.0, 0.0, 0.0], fov: 40.0 },
            sun: DVec3::new(0.4, -0.6, 0.7),
            sun_strength: 2.4,
            denoise: true,
            exposure: 1.0,
            sky_strength: 1.0,
            background: None,
            ground: true,
            ground_color: None,
            warmth: 0.0,
            clip: None,
        }
    }
}

fn linear(c: [f32; 3]) -> Vec3 {
    Vec3::new(c[0].clamp(0.0, 1.0).powf(2.2), c[1].clamp(0.0, 1.0).powf(2.2), c[2].clamp(0.0, 1.0).powf(2.2))
}

struct Scene {
    /// a studio: dark surroundings, no sun; its lights do the work
    studio: bool,
    bvh: Bvh,
    mats: Vec<Mat>,
    textures: Vec<Texture>,
    ground_z: f32,
    sun: Vec3,
    sun_strength: f32,
    sun_color: Vec3,
    sky_strength: f32,
    ground: bool,
    ground_color: Vec3,
    /// the model's HDRI, when it has one
    env: Option<crate::hdri::EnvMap>,
    /// the scene in the graphics card's memory, once it was sent (None: it doesn't fit)
    #[cfg(not(any(target_arch = "wasm32", target_os = "android")))]
    on_card: std::sync::OnceLock<Option<gpu::Uploaded>>,
}

const DEFAULT: [f32; 3] = [0.95, 0.94, 0.91];
const SUN_COLOR: Vec3 = Vec3::new(1.0, 0.94, 0.86);
/// cosine of the sun's half-angle (a bit bigger than the real sun: softer shadows)
const SUN_COS: f32 = 0.99995;

fn build_scene(m: &Model, o: &PtOpts) -> Scene {
    let mut mats: Vec<Mat> = Vec::new();
    let mut textures: Vec<Texture> = Vec::new();
    let mut by_key: HashMap<String, u32> = HashMap::new();
    let mut tex_by_name: HashMap<String, usize> = HashMap::new();
    let mut tris = Vec::new();
    let mut zmin = f32::MAX;
    let faces = m.world_faces();
    let cut = crate::cutaway::plane(o.clip);
    let caps = cut.map(|c| crate::cutaway::caps(m, &faces, c)).unwrap_or_default();
    for f in faces {
        crate::deadline::poll();
        let name = f.material.clone().unwrap_or_default();
        let color = f.color.unwrap_or(DEFAULT);
        // an image laid on the face maps along the face: one entry per direction
        let along_face = m.find_material(&name).and_then(|mm| mm.texture.as_ref()).map_or(false, |t| t.project.is_none());
        let n = f.normal.normalize_or_zero();
        let key = if along_face { format!("{name}|{color:?}|{:.3},{:.3},{:.3}", n.x, n.y, n.z) } else { format!("{name}|{color:?}") };
        let mat = *by_key.entry(key).or_insert_with(|| {
            // asked for on the material, else guessed from its name
            let mm = m.find_material(&name);
            let kind = match mm {
                Some(x) if x.glass == Some(true) => Kind::Glass,
                Some(x) if x.emission.is_some_and(|e| e > 0.0) => Kind::Light,
                Some(x) if see_through(x) => Kind::Glass,
                Some(x) if x.metalness.is_some() => {
                    if x.metalness.unwrap_or(0.0) >= 0.5 { Kind::Metal } else { Kind::Paint }
                }
                _ => kind_of(&name),
            };
            let lin = Vec3::new(srgb_to_linear(color[0]), srgb_to_linear(color[1]), srgb_to_linear(color[2]));
            // a texture, if the material has an image, and the PBR set's pictures laid the same way
            let mut load = |key: String, data: &str, srgb: bool| -> Option<usize> {
                if let Some(i) = tex_by_name.get(&key) {
                    return Some(*i);
                }
                // the tracer keeps three floats a pixel: never more than `MAX_RENDER_SIDE` on a side
                let img = match crate::texmap::decode_capped(data) {
                    Ok(i) => i,
                    Err(e) => {
                        crate::safety::note_skipped(&name, &format!("{e}; it is drawn in its plain color"));
                        return None;
                    }
                };
                textures.push(Texture::of(&img, srgb));
                tex_by_name.insert(key, textures.len() - 1);
                Some(textures.len() - 1)
            };
            let tex = mm.and_then(|mm| mm.texture.as_ref()).and_then(|t| {
                let idx = load(name.clone(), &t.data, true)?;
                // planar mapping as the viewport does it
                let (tu, tv, origin) = match t.project {
                    Some(dir) => {
                        let (u, v) = crate::geom::basis(-DVec3::from(dir).normalize());
                        (u, v, t.origin.map(DVec3::from).unwrap_or_default())
                    }
                    None => {
                        let (u, v) = crate::geom::basis(f.normal.normalize());
                        (u, v, DVec3::ZERO)
                    }
                };
                Some((idx, tu.as_vec3(), tv.as_vec3(), origin.as_vec3(), t.width.max(1e-6) as f32, t.height.max(1e-6) as f32))
            });
            // the maps only mean something where the material's picture gives them their place
            let maps = mm.and_then(|mm| mm.maps.as_ref()).filter(|_| tex.is_some()).map(|k| MatMaps {
                rough: k.roughness.as_deref().and_then(|d| load(format!("{name}#rough"), d, false)),
                metal: k.metalness.as_deref().and_then(|d| load(format!("{name}#metal"), d, false)),
                normal: k.normal.as_deref().and_then(|d| load(format!("{name}#normal"), d, false)),
                strength: k.normal_strength,
            });
            let rough = mm.and_then(|x| x.roughness).unwrap_or(match kind {
                Kind::Metal => 0.3,
                _ if maps.is_some_and(|k| k.rough.is_some()) => 1.0,
                _ => 0.6,
            });
            let metal = mm.and_then(|x| x.metalness).unwrap_or(if kind == Kind::Metal { 1.0 } else if maps.is_some_and(|k| k.metal.is_some()) { 1.0 } else { 0.0 });
            mats.push(Mat { kind, color: lin, rough, metal, tex, maps });
            (mats.len() - 1) as u32
        });
        let vc = crate::vertex_paint::CornerColors::of(&f);
        for t in crate::geom::triangulate(&f.outer, &f.holes, f.normal) {
            let (a, b, c) = (t[0].as_vec3(), t[1].as_vec3(), t[2].as_vec3());
            zmin = zmin.min(a.z).min(b.z).min(c.z);
            let n = (b - a).cross(c - a).normalize_or_zero();
            if n == Vec3::ZERO {
                continue;
            }
            let mut tri = Tri::flat(a, b - a, c - a, n, mat);
            if vc.any() {
                tri.tint = [vc.tint(t[0]), vc.tint(t[1]), vc.tint(t[2])].map(Vec3::from);
            }
            match cut {
                None => tris.push(tri),
                Some((o, d)) => {
                    let part = crate::render::clip_plane(&t, o, d);
                    if part.len() == 3 && part[..] == t[..] {
                        tris.push(tri);
                        continue;
                    }
                    let tint = |p: Vec3| {
                        let (u, v) = tri.bary(p);
                        tri.tint[0] * (1.0 - u - v) + tri.tint[1] * u + tri.tint[2] * v
                    };
                    for k in 1..part.len().saturating_sub(1) {
                        let (a, b, c) = (part[0].as_vec3(), part[k].as_vec3(), part[k + 1].as_vec3());
                        // (a sliver the cut leaves has no area to hit)
                        if (b - a).cross(c - a).length_squared() > 0.0 {
                            tris.push(Tri { tint: [tint(a), tint(b), tint(c)], ..Tri::flat(a, b - a, c - a, n, mat) });
                        }
                    }
                }
            }
        }
    }
    smooth_normals(&mut tris);
    for cap in caps {
        mats.push(Mat { kind: Kind::Paint, color: Vec3::from(cap.color.map(srgb_to_linear)), rough: 1.0, metal: 0.0, tex: None, maps: None });
        let mat = (mats.len() - 1) as u32;
        for t in cap.tris {
            let (a, b, c) = (t[0].as_vec3(), t[1].as_vec3(), t[2].as_vec3());
            let n = (b - a).cross(c - a).normalize_or_zero();
            if n != Vec3::ZERO {
                tris.push(Tri::flat(a, b - a, c - a, n, mat));
            }
        }
    }
    Scene {
        studio: m.environment.as_deref() == Some("studio"),
        bvh: Bvh::build(tris),
        mats,
        textures,
        ground_z: if zmin.is_finite() { zmin } else { 0.0 },
        sun: o.sun.as_vec3().normalize(),
        sun_strength: o.sun_strength,
        sun_color: {
            let w = o.warmth.clamp(-1.0, 1.0);
            if w >= 0.0 { SUN_COLOR.lerp(Vec3::new(1.0, 0.72, 0.45), w) } else { SUN_COLOR.lerp(Vec3::new(0.80, 0.88, 1.0), -w) }
        },
        sky_strength: o.sky_strength.max(0.0),
        ground: o.ground,
        ground_color: o.ground_color.map(linear).unwrap_or(Vec3::new(0.30, 0.30, 0.27)),
        env: m.hdri.as_ref().and_then(|h| {
            // a picture that can't be read is left out, and the render says so
            let hdr = crate::hdri::decode_data(&h.data).and_then(|b| crate::hdri::parse(&b));
            hdr.map_err(|e| crate::safety::note_skipped("HDRI", &format!("{e}; the plain sky is used"))).ok().map(|x| crate::hdri::EnvMap::new(x, h.rotation, h.strength))
        }),
        #[cfg(not(any(target_arch = "wasm32", target_os = "android")))]
        on_card: Default::default(),
    }
}

// ----- sampling ----------------------------------------------------------------------

struct Rng(u64);

impl Rng {
    fn new(seed: u64) -> Rng {
        // splitmix64: seeds that differ by one bit give unrelated numbers. Without it pixels side by side drew nearly the
        // same ones, and the grain was streaks, which a denoiser takes for texture.
        let mut z = seed.wrapping_add(0x9E37_79B9_7F4A_7C15);
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        Rng((z ^ (z >> 31)).max(1))
    }
    #[inline]
    fn f(&mut self) -> f32 {
        // xorshift64*
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        ((self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 40) as f32) / (1u64 << 24) as f32
    }
}

/// Orthonormal frame around n.
fn frame(n: Vec3) -> (Vec3, Vec3) {
    let s = if n.z >= 0.0 { 1.0 } else { -1.0 };
    let a = -1.0 / (s + n.z);
    let b = n.x * n.y * a;
    (Vec3::new(1.0 + s * n.x * n.x * a, s * b, -s * n.x), Vec3::new(b, s + n.y * n.y * a, -n.y))
}

fn cosine_dir(n: Vec3, r: &mut Rng) -> Vec3 {
    let (u1, u2) = (r.f(), r.f());
    let rr = u1.sqrt();
    let phi = std::f32::consts::TAU * u2;
    let (t, b) = frame(n);
    (t * (rr * phi.cos()) + b * (rr * phi.sin()) + n * (1.0 - u1).max(0.0).sqrt()).normalize()
}

fn ggx_d(nh: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = nh * nh * (a2 - 1.0) + 1.0;
    a2 / (std::f32::consts::PI * d * d).max(1e-12)
}

fn smith_g1(nv: f32, a: f32) -> f32 {
    let a2 = a * a;
    2.0 * nv / (nv + (a2 + (1.0 - a2) * nv * nv).sqrt()).max(1e-12)
}

fn schlick(f0: Vec3, c: f32) -> Vec3 {
    f0 + (Vec3::ONE - f0) * (1.0 - c).clamp(0.0, 1.0).powi(5)
}

/// The surface's response to light from `wi` seen from `wo` (both away from it; `ns` its normal): the BRDF, and the chance
/// (per steradian) that sampling the bounce picks `wi` (the specular lobe `p_spec` of the time, else cosine).
fn bsdf(ns: Vec3, wo: Vec3, wi: Vec3, a: f32, f0: Vec3, diffuse: Vec3, p_spec: f32) -> (Vec3, f32) {
    let ci = ns.dot(wi);
    if ci <= 0.0 {
        return (Vec3::ZERO, 0.0);
    }
    let nwo = ns.dot(wo).max(1e-4);
    let h = (wi + wo).normalize();
    let nh = ns.dot(h).max(0.0);
    let hw = h.dot(wo).max(1e-6);
    let fr = schlick(f0, hw);
    let dist = ggx_d(nh, a);
    let spec = fr * (dist * smith_g1(nwo, a) * smith_g1(ci, a) / (4.0 * nwo * ci).max(1e-6));
    let kd = (Vec3::ONE - fr) * diffuse / std::f32::consts::PI;
    (kd + spec, p_spec * dist * nh / (4.0 * hw) + (1.0 - p_spec) * ci / std::f32::consts::PI)
}

/// How much of a light sample is kept when it could also have been found by sampling the bounce (the power heuristic).
fn mis_weight(this: f32, other: f32) -> f32 {
    let (a, b) = (this * this, other * other);
    if a + b <= 0.0 {
        0.0
    } else {
        a / (a + b)
    }
}

/// The sky's light from direction `d` (z up), not counting the sun disk.
fn sky(d: Vec3, sun: Vec3) -> Vec3 {
    let t = d.z.max(0.0);
    let horizon = Vec3::new(0.70, 0.78, 0.90);
    let zenith = Vec3::new(0.18, 0.34, 0.75);
    let base = horizon.lerp(zenith, t.sqrt());
    // brighter toward the sun
    let glow = d.dot(sun).max(0.0).powi(8) * 0.5;
    (base + Vec3::new(1.0, 0.9, 0.75) * glow) * 0.55
}

/// The face normal `n` bent by a tangent-space normal map sample `rgb` (0..1, OpenGL: green is up the picture). The
/// tangent runs along the picture's u axis `tu` and the bitangent along its v axis `tv`, as the planar mapping lays
/// the picture (the same tangents a UV-based importer would make from those coordinates).
fn bump(n: Vec3, tu: Vec3, tv: Vec3, rgb: Vec3, strength: f32) -> Vec3 {
    let t = (tu - n * tu.dot(n)).normalize_or_zero();
    if t == Vec3::ZERO {
        return n;
    }
    let mut b = n.cross(t);
    if b.dot(tv) < 0.0 {
        b = -b;
    }
    let c = rgb * 2.0 - Vec3::ONE;
    let local = Vec3::new(c.x * strength, c.y * strength, c.z.max(0.05));
    (t * local.x + b * local.y + n * local.z).normalize_or_zero()
}

impl Scene {
    /// What the surface is at `p` on triangle `ti`, with `n` the face's normal on the side the ray sees.
    fn material_at(&self, ti: usize, p: Vec3, n: Vec3) -> Surf {
        let tr = &self.bvh.tris[ti];
        let m = &self.mats[tr.mat as usize];
        let mut s = Surf { kind: m.kind, albedo: m.color, rough: m.rough, metal: m.metal, normal: n };
        if let Some((idx, tu, tv, origin, w, h)) = m.tex {
            let q = p - origin;
            let (u, v) = (q.dot(tu) / w, q.dot(tv) / h);
            s.albedo = self.textures[idx].sample(u, v);
            if let Some(k) = m.maps {
                if let Some(i) = k.rough {
                    s.rough *= self.textures[i].sample(u, v).y;
                }
                if let Some(i) = k.metal {
                    s.metal *= self.textures[i].sample(u, v).z;
                }
                if let Some(i) = k.normal {
                    s.normal = bump(n, tu, tv, self.textures[i].sample(u, v), k.strength);
                }
            }
        }
        s
    }

    /// Light arriving straight from the sun at `p` (glass lets it through, tinted).
    fn sun_visible(&self, p: Vec3, sun: Vec3) -> Vec3 {
        let mut o = p;
        let mut through = Vec3::ONE;
        for _ in 0..4 {
            match self.bvh.hit(o, sun, 1e30) {
                None => return through,
                Some((t, ti)) => {
                    if self.mats[self.bvh.tris[ti].mat as usize].kind != Kind::Glass {
                        return Vec3::ZERO;
                    }
                    through *= Vec3::splat(0.85).lerp(self.mats[self.bvh.tris[ti].mat as usize].color, 0.3);
                    o = o + sun * (t + 1e-3);
                }
            }
        }
        through
    }

    /// One path: returns radiance, the first hit's albedo and normal, and
    /// whether the camera ray saw the sky (missed everything).
    fn trace(&self, mut o: Vec3, mut d: Vec3, bounces: u32, r: &mut Rng) -> (Vec3, Vec3, Vec3, bool) {
        let mut l = Vec3::ZERO;
        let mut beta = Vec3::ONE;
        let (mut first_albedo, mut first_n) = (Vec3::ZERO, Vec3::ZERO);
        let mut specular = true; // camera and mirror-like bounces see the sun disk
        // the chance (per steradian) the last bounce was sampled with, when it was a bounce off a surface (the HDRI's own
        // sampling is weighed against it); none for the camera ray and after glass
        let mut bounce_pdf: Option<f32> = None;
        let sun = self.sun;
        let sun_e = self.sun_color * self.sun_strength;
        let mut missed = false;
        for depth in 0..bounces.max(1) {
            // the model, or the ground plane under it
            let hit = self.bvh.hit(o, d, 1e30);
            let tg = if d.z < -1e-6 && !self.studio && self.ground { (self.ground_z - o.z) / d.z } else { f32::MAX };
            let (t, n, shade_n, kind, albedo, rough, metal_amt) = match hit {
                Some((t, ti)) if t < tg => {
                    let tr = &self.bvh.tris[ti];
                    let p = o + d * t;
                    let mut n = tr.n;
                    if self.mats[tr.mat as usize].kind != Kind::Glass && n.dot(d) > 0.0 {
                        n = -n; // shade the side we see
                    }
                    // the soft-edged normal and the vertex tint at the hit; rays still start from the face's own `n`
                    let (sn, tint) = tr.shading_at(p, n);
                    let mut s = self.material_at(ti, p, sn);
                    s.albedo *= tint;
                    (t, n, s.normal, s.kind, s.albedo, s.rough, s.metal)
                }
                _ if tg > 1e-4 && tg < f32::MAX => (tg, Vec3::Z, Vec3::Z, Kind::Paint, self.ground_color, 0.9, 0.0),
                _ if self.studio && self.env.is_none() => {
                    // a dim, neutral room around the set
                    l += beta * Vec3::splat(0.035);
                    missed = depth == 0;
                    break;
                }
                _ => {
                    missed = depth == 0;
                    let s = match &self.env {
                        // the HDRI is the light (and the sun is in it): after a bounce its own sampling shares the work
                        Some(env) => match bounce_pdf {
                            Some(p) => env.eval(d) * self.sky_strength * mis_weight(p, env.pdf(d)),
                            None => env.eval_smooth(d) * self.sky_strength,
                        },
                        None => {
                            let mut s = sky(d, sun) * self.sky_strength;
                            if specular && d.dot(sun) > SUN_COS {
                                s += sun_e * 2000.0;
                            }
                            s
                        }
                    };
                    l += beta * s;
                    break;
                }
            };
            let p = o + d * t;
            if depth == 0 {
                first_albedo = albedo;
                first_n = shade_n;
            }
            match kind {
                Kind::Light => {
                    l += beta * albedo * 6.0;
                    break;
                }
                Kind::Glass => {
                    // thin glass (two surfaces): reflect by Fresnel, else pass
                    // straight through, tinted and dimmed like real glazing
                    let c = n.dot(-d).abs();
                    let f = (schlick(Vec3::splat(0.04), c).x * 2.0).clamp(0.12, 1.0);
                    if r.f() < f {
                        let nn = if n.dot(d) > 0.0 { -n } else { n };
                        d = d - nn * 2.0 * d.dot(nn);
                    } else {
                        beta *= Vec3::splat(0.55).lerp(albedo * 0.7, 0.35);
                    }
                    o = p + d * 1e-3;
                    specular = true;
                    bounce_pdf = None;
                    continue;
                }
                _ => {}
            }
            // shading uses the normal map's bent normal `ns`; rays are placed by the face's own normal `n`
            let ns = shade_n;
            let metal = metal_amt;
            let a = (rough * rough).max(0.02);
            let f0 = Vec3::splat(0.04).lerp(albedo, metal);
            let diffuse = albedo * (1.0 - metal);
            let wo = -d;
            let p_spec = 0.25 + 0.75 * metal;
            // direct sun (none in a studio, and none with an HDRI: the picture is the light)
            let cs = if self.studio || self.env.is_some() { 0.0 } else { ns.dot(sun) };
            if cs > 0.0 && n.dot(sun) > 0.0 {
                // jitter within the sun disk for soft shadows
                let (tu, tv) = frame(sun);
                let rad = (1.0 - SUN_COS * SUN_COS).sqrt();
                let jit = (sun + tu * (r.f() - 0.5) * 2.0 * rad + tv * (r.f() - 0.5) * 2.0 * rad).normalize();
                let vis = self.sun_visible(p + n * 1e-3, jit);
                if vis != Vec3::ZERO {
                    l += beta * vis * sun_e * bsdf(ns, wo, sun, a, f0, diffuse, p_spec).0 * cs;
                }
            }
            // direct light from the HDRI: a direction chosen where the picture is bright, weighed against the bounce's own
            if let Some(env) = &self.env {
                let (wi, le, pe) = env.sample(r.f(), r.f());
                let ci = ns.dot(wi);
                if pe > 1e-8 && ci > 0.0 && n.dot(wi) > 0.0 {
                    let vis = self.sun_visible(p + n * 1e-3, wi);
                    if vis != Vec3::ZERO {
                        let (f, pb) = bsdf(ns, wo, wi, a, f0, diffuse, p_spec);
                        l += beta * vis * le * self.sky_strength * f * (ci * mis_weight(pe, pb) / pe);
                    }
                }
            }
            // next direction: diffuse or specular lobe. One coin, reused for the `specular` flag below, so the
            // two can't disagree: a second independent draw double-counts the sun on the next bounce and
            // throws fireflies (#846/#43).
            let took_spec = r.f() < p_spec;
            let wi = if took_spec {
                // sample a GGX microfacet normal
                let (u1, u2) = (r.f(), r.f());
                let th = (a * (u1 / (1.0 - u1).max(1e-6)).sqrt()).atan();
                let ph = std::f32::consts::TAU * u2;
                let (tu, tv) = frame(ns);
                let h = (tu * (th.sin() * ph.cos()) + tv * (th.sin() * ph.sin()) + ns * th.cos()).normalize();
                d - h * 2.0 * d.dot(h)
            } else {
                cosine_dir(ns, r)
            };
            let ci = ns.dot(wi);
            if ci <= 0.0 || n.dot(wi) <= 0.0 {
                break;
            }
            let (f, pdf) = bsdf(ns, wo, wi, a, f0, diffuse, p_spec);
            if pdf < 1e-8 {
                break;
            }
            beta *= f * ci / pdf;
            bounce_pdf = Some(pdf);
            specular = rough < 0.15 && took_spec;
            // Russian roulette
            if depth >= 3 {
                let q = beta.max_element().min(0.95);
                if r.f() > q {
                    break;
                }
                beta /= q;
            }
            o = p + n * 1e-3;
            d = wi;
        }
        (l, first_albedo, first_n, missed)
    }
}

// ----- image ------------------------------------------------------------------------------

fn aces(x: Vec3) -> Vec3 {
    let (a, b, c, d, e) = (2.51, 0.03, 2.43, 0.59, 0.14);
    ((x * (x * a + b)) / (x * (x * c + d) + e)).clamp(Vec3::ZERO, Vec3::ONE)
}

fn to_srgb(c: f32) -> u8 {
    let s = if c <= 0.003_130_8 { c * 12.92 } else { 1.055 * c.powf(1.0 / 2.4) - 0.055 };
    (s.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

/// The most work one render may ask for: pixels x samples x bounces.
const BUDGET: u64 = 4_000_000_000;

impl PtOpts {
    /// The same options held to what one call may cost (about a minute and a half at
    /// most): size, samples and bounces are capped, and samples come down
    /// further if the three together are still too much.
    pub fn limited(&self) -> PtOpts {
        let mut o = self.clone();
        o.width = o.width.clamp(16, 4096);
        o.height = o.height.clamp(16, 4096);
        o.bounces = o.bounces.clamp(1, 12);
        o.samples = o.samples.clamp(1, 2048);
        let per_sample = (o.width as u64 * o.height as u64 * o.bounces as u64).max(1);
        o.samples = o.samples.min((BUDGET / per_sample).max(1) as u32);
        o
    }
}

/// Render a photoreal image of the model.
pub fn render(m: &Model, o: &PtOpts) -> RgbImage {
    let limited = o.limited();
    let o = &limited;
    let scene = build_scene(m, o);
    let (w, h) = (o.width.max(16) as usize, o.height.max(16) as usize);
    let ((c, a, n, sky), _) = pass(&scene, o, w, h, 0, o.samples.max(1));
    finish(&c, &a, &n, &sky, o.samples.max(1), w, h, o)
}

/// A render in progress: the scene, and every sample so far summed per
/// pixel. Each `progressive` call adds more and returns the picture so far.
pub struct Progress {
    /// what it's a render of (camera, size, light, model revision)
    pub key: String,
    scene: Scene,
    w: usize,
    h: usize,
    color: Vec<Vec3>,
    albedo: Vec<Vec3>,
    normal: Vec<Vec3>,
    /// samples that saw the sky, per pixel (for a plain background)
    sky: Vec<f32>,
    /// samples per pixel so far
    pub spp: u32,
    /// The device that actually traced the most recent pass, including a fallback during GPU startup.
    pub(crate) last_device: &'static str,
    passes: u32,
    cleaning: Cleaning,
}

/// When a picture that sharpens in passes is worth cleaning: the denoiser costs a part of a second on a computer, and many
/// in a browser tab, which has one core. In between, the last cleaned picture stays up.
#[derive(Default)]
struct Cleaning {
    /// what the last cleaning took (s), and the tracing since
    took: Option<f64>,
    traced: f64,
    last: Option<RgbImage>,
}

/// What cleaning takes per pixel before it has been timed (s).
const CLEAN_SECS_PER_PIXEL: f64 = if cfg!(target_arch = "wasm32") { 2e-5 } else { 1e-6 };
/// A first cleaning this short (s) is done right away.
const CLEAN_AT_ONCE: f64 = 1.5;
/// Cleaning may take this share of the time, not more (until the last pass).
const CLEAN_SHARE: f64 = 0.33;

impl Cleaning {
    fn due(&self, pixels: usize) -> bool {
        let cost = self.took.unwrap_or(pixels as f64 * CLEAN_SECS_PER_PIXEL);
        (self.last.is_none() && cost <= CLEAN_AT_ONCE) || cost <= self.traced * CLEAN_SHARE
    }
}

/// Add `o.samples` samples per pixel to `prev` (when it's of the same
/// thing, `key`), or start over. Returns the progress and the picture so
/// far. The `last` pass is always cleaned (with `o.denoise`), the others
/// when it is worth the wait (`Cleaning`).
pub fn progressive(prev: Option<Progress>, key: String, m: &Model, o: &PtOpts, last: bool) -> (Progress, RgbImage) {
    let limited = o.limited();
    let o = &limited;
    let (w, h) = (o.width.max(16) as usize, o.height.max(16) as usize);
    let mut p = match prev {
        Some(p) if p.key == key && p.w == w && p.h == h => p,
        _ => Progress { key, scene: build_scene(m, o), w, h, color: vec![Vec3::ZERO; w * h], albedo: vec![Vec3::ZERO; w * h], normal: vec![Vec3::ZERO; w * h], sky: vec![0.0; w * h], spp: 0, last_device: "CPU", passes: 0, cleaning: Cleaning::default() },
    };
    let add = o.samples.max(1);
    let t0 = crate::clock::Instant::now();
    let ((c, a, n, sk), device) = pass(&p.scene, o, w, h, p.passes + 1, add);
    p.last_device = device;
    p.cleaning.traced += t0.elapsed().as_secs_f64();
    for i in 0..w * h {
        p.color[i] += c[i];
        p.albedo[i] += a[i];
        p.normal[i] += n[i];
        p.sky[i] += sk[i];
    }
    p.spp += add;
    p.passes += 1;
    let clean = o.denoise && (last || p.cleaning.due(w * h));
    if let (true, false, Some(img)) = (o.denoise, clean, &p.cleaning.last) {
        let img = img.clone();
        return (p, img);
    }
    let t0 = crate::clock::Instant::now();
    let img = finish(&p.color, &p.albedo, &p.normal, &p.sky, p.spp, w, h, &PtOpts { denoise: clean, ..o.clone() });
    if clean {
        p.cleaning = Cleaning { took: Some(t0.elapsed().as_secs_f64()), traced: 0.0, last: Some(img.clone()) };
    }
    (p, img)
}

/// Per pixel, summed over its samples: light, albedo, normal, and how many saw the sky.
type Sums = (Vec<Vec3>, Vec<Vec3>, Vec<Vec3>, Vec<f32>);

/// The camera, ready to send rays from.
struct View {
    eye: Vec3,
    fwd: Vec3,
    right: Vec3,
    up: Vec3,
    /// of half the angle it sees, up and down
    tan: f32,
    aspect: f32,
}

impl View {
    fn of(o: &PtOpts, w: usize, h: usize) -> View {
        let eye = DVec3::from(o.camera.eye).as_vec3();
        let fwd = (DVec3::from(o.camera.target).as_vec3() - eye).normalize();
        let up0 = if fwd.cross(Vec3::Z).length() < 1e-3 { Vec3::Y } else { Vec3::Z };
        let right = fwd.cross(up0).normalize();
        View { eye, fwd, right, up: right.cross(fwd), tan: (o.camera.fov.to_radians() as f32 * 0.5).tan(), aspect: w as f32 / h as f32 }
    }
}

/// Sums of `spp` samples per pixel, on the graphics card or else on all cores.
/// `seed` makes each pass's samples different from the last.
fn pass(scene: &Scene, o: &PtOpts, w: usize, h: usize, seed: u32, spp: u32) -> (Sums, &'static str) {
    let view = View::of(o, w, h);
    #[cfg(not(any(target_arch = "wasm32", target_os = "android")))]
    if let Some(sums) = gpu::pass(scene, &view, o, w, h, seed, spp) {
        crate::deadline::poll_now();
        return (sums, "GPU");
    }
    let sums = pass_on_processor(scene, &view, o, w, h, seed, spp);
    crate::deadline::poll_now();
    (sums, "CPU")
}

fn pass_on_processor(scene: &Scene, view: &View, o: &PtOpts, w: usize, h: usize, seed: u32, spp: u32) -> Sums {
    let View { eye, fwd, right, up, tan, aspect } = *view;
    let mut color = vec![Vec3::ZERO; w * h];
    let mut albedo = vec![Vec3::ZERO; w * h];
    let mut normal = vec![Vec3::ZERO; w * h];
    let mut skyc = vec![0.0f32; w * h];
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(16);
    let rows: Vec<usize> = (0..h).collect();
    let chunk = h.div_ceil(threads * 4);
    crate::par::scope(|s| {
        let mut parts: Vec<(&mut [Vec3], &mut [Vec3], &mut [Vec3], &mut [f32], &[usize])> = Vec::new();
        let (mut c, mut a, mut n, mut sk, mut rr) = (&mut color[..], &mut albedo[..], &mut normal[..], &mut skyc[..], &rows[..]);
        while !rr.is_empty() {
            let k = chunk.min(rr.len());
            let (c1, c2) = c.split_at_mut(k * w);
            let (a1, a2) = a.split_at_mut(k * w);
            let (n1, n2) = n.split_at_mut(k * w);
            let (s1, s2) = sk.split_at_mut(k * w);
            let (r1, r2) = rr.split_at(k);
            parts.push((c1, a1, n1, s1, r1));
            c = c2;
            a = a2;
            n = n2;
            sk = s2;
            rr = r2;
        }
        // hand chunks out round-robin to the threads
        let mut buckets: Vec<Vec<(&mut [Vec3], &mut [Vec3], &mut [Vec3], &mut [f32], &[usize])>> = (0..threads).map(|_| Vec::new()).collect();
        for (i, p) in parts.into_iter().enumerate() {
            buckets[i % threads].push(p);
        }
        let lim = crate::deadline::current();
        for bucket in buckets {
            s.spawn(move || {
                crate::deadline::adopt(lim);
                for (cs, als, ns, sks, ys) in bucket {
                    for (row, &y) in ys.iter().enumerate() {
                        if crate::deadline::over() {
                            return;
                        }
                        for x in 0..w {
                            let mut r = Rng::new(((seed as u64) << 32) | (y * w + x) as u64);
                            let (mut acc, mut aa, mut an, mut miss) = (Vec3::ZERO, Vec3::ZERO, Vec3::ZERO, 0.0f32);
                            for _ in 0..spp {
                                let px = (x as f32 + r.f()) / w as f32 * 2.0 - 1.0;
                                let py = 1.0 - (y as f32 + r.f()) / h as f32 * 2.0;
                                let d = (fwd + right * (px * tan * aspect) + up * (py * tan)).normalize();
                                let (l, alb, nn, m) = scene.trace(eye, d, o.bounces, &mut r);
                                if m {
                                    miss += 1.0;
                                }
                                // keep fireflies in check
                                let lum = l.max_element();
                                acc += if lum > 40.0 { l * (40.0 / lum) } else { l };
                                aa += alb;
                                an += nn;
                            }
                            let i = row * w + x;
                            cs[i] = acc;
                            als[i] = aa;
                            ns[i] = an;
                            sks[i] = miss;
                        }
                    }
                }
            });
        }
    });
    (color, albedo, normal, skyc)
}

/// Averages, denoise, tone map.
fn finish(color: &[Vec3], albedo: &[Vec3], normal: &[Vec3], sky: &[f32], spp: u32, w: usize, h: usize, o: &PtOpts) -> RgbImage {
    let k = 1.0 / spp.max(1) as f32;
    let color: Vec<Vec3> = color.iter().map(|c| *c * k).collect();
    let albedo: Vec<Vec3> = albedo.iter().map(|c| *c * k).collect();
    let normal: Vec<Vec3> = normal.iter().map(|c| c.normalize_or_zero()).collect();
    let final_color = if o.denoise { crate::denoise::clean(&color, &albedo, &normal, w, h) } else { color };
    let mut img = RgbImage::new(w as u32, h as u32);
    for (i, p) in img.pixels_mut().enumerate() {
        let c = aces(final_color[i] * o.exposure);
        let mut px = [to_srgb(c.x), to_srgb(c.y), to_srgb(c.z)];
        // a plain backdrop where the camera saw sky (soft at the model's edges)
        if let Some(bg) = o.background {
            let t = (sky[i] * k).clamp(0.0, 1.0);
            for j in 0..3 {
                px[j] = (px[j] as f32 * (1.0 - t) + bg[j].clamp(0.0, 1.0) * 255.0 * t).round() as u8;
            }
        }
        *p = Rgb(px);
    }
    img
}

/// The camera for a render request, as the regular renderer picks it.
pub fn camera(m: &Model, opts: &RenderOpts) -> CameraSpec {
    render::camera_for(m, opts)
}

/// Where the sun is (compass azimuth from north, clockwise; altitude above
/// the horizon; degrees) at a place and local clock time. NOAA's solar
/// position equations: good to a fraction of a degree for 1900-2100.
/// `utc_offset` is the local clock's hours ahead of UTC (-7 for US Pacific
/// summer time).
pub fn solar_position(lat: f64, lon: f64, year: i32, month: u32, day: u32, hour: f64, utc_offset: f64) -> (f64, f64) {
    // day of the year
    let leap = (year % 4 == 0 && year % 100 != 0) || year % 400 == 0;
    let before = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334][(month.clamp(1, 12) - 1) as usize] + if leap && month > 2 { 1 } else { 0 };
    let n = (before + day) as f64;
    let days_in_year = if leap { 366.0 } else { 365.0 };
    let g = 2.0 * std::f64::consts::PI / days_in_year * (n - 1.0 + (hour - 12.0) / 24.0);
    // equation of time (minutes) and declination (radians)
    let eqt = 229.18 * (0.000075 + 0.001868 * g.cos() - 0.032077 * g.sin() - 0.014615 * (2.0 * g).cos() - 0.040849 * (2.0 * g).sin());
    let decl = 0.006918 - 0.399912 * g.cos() + 0.070257 * g.sin() - 0.006758 * (2.0 * g).cos() + 0.000907 * (2.0 * g).sin() - 0.002697 * (3.0 * g).cos() + 0.00148 * (3.0 * g).sin();
    // true solar time (minutes) and hour angle
    let tst = hour * 60.0 + eqt + 4.0 * lon - 60.0 * utc_offset;
    let ha = (tst / 4.0 - 180.0).to_radians();
    let phi = lat.to_radians();
    let cos_zen = (phi.sin() * decl.sin() + phi.cos() * decl.cos() * ha.cos()).clamp(-1.0, 1.0);
    let zen = cos_zen.acos();
    let altitude = 90.0 - zen.to_degrees();
    // azimuth, clockwise from north
    let az = (decl.sin() - phi.sin() * cos_zen) / (phi.cos() * zen.sin()).max(1e-9);
    let mut azimuth = az.clamp(-1.0, 1.0).acos().to_degrees();
    if ha > 0.0 {
        azimuth = 360.0 - azimuth;
    }
    (azimuth, altitude)
}

/// Sun direction from compass azimuth (degrees from north, clockwise) and altitude.
pub fn sun_dir(azimuth: f64, altitude: f64) -> DVec3 {
    let (az, al) = (azimuth.to_radians(), altitude.to_radians());
    // +Y is north, +X east
    DVec3::new(az.sin() * al.cos(), az.cos() * al.cos(), al.sin()).normalize()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::render::CameraSpec;

    #[test]
    fn a_pass_is_cleaned_when_it_is_worth_the_wait() {
        let due = |took, traced, last: bool| Cleaning { took, traced, last: last.then(|| RgbImage::new(1, 1)) }.due(960 * 600);
        assert!(due(None, 0.1, false), "a small first picture, at once");
        assert!(!due(Some(20.0), 5.0, false), "not where it takes far longer than the pass");
        assert!(!due(Some(1.0), 1.0, true) && due(Some(1.0), 4.0, true), "then a third of the time at most");
    }

    /// Pixels side by side must not draw alike: their grain was streaks, which no denoiser can tell from texture (#42).
    #[test]
    fn pixels_side_by_side_draw_unrelated_numbers() {
        for draw in 0..6 {
            for apart in [1u64, 8, 640, 1 << 32] {
                let at = |seed: u64| {
                    let mut r = Rng::new(seed);
                    (0..draw).for_each(|_| _ = r.f());
                    r.f() as f64 - 0.5
                };
                let n = 4000;
                let corr = (0..n).map(|i| at(i) * at(i + apart)).sum::<f64>() / n as f64 * 12.0;
                assert!(corr.abs() < 0.08, "draw {draw}, pixels {apart} apart: {corr}");
            }
        }
    }

    fn run(e: &mut crate::Engine, v: serde_json::Value) -> serde_json::Value {
        let r = e.exec_json(&v.to_string());
        assert_eq!(r["ok"], true, "{v} -> {r}");
        r
    }

    fn top_view(w: u32, h: u32, eye: [f64; 3], target: [f64; 3]) -> PtOpts {
        PtOpts { width: w, height: h, samples: 1, bounces: 2, ground: false, camera: CameraSpec { eye, target, fov: 50.0 }, ..Default::default() }
    }

    /// A 12-sided cylinder, standing on the floor.
    fn cylinder() -> crate::Engine {
        let mut e = crate::Engine::new();
        let f = run(&mut e, serde_json::json!({"cmd": "circle", "center": [0, 0, 0], "radius": 1, "segments": 12}))["face"].as_u64().unwrap();
        run(&mut e, serde_json::json!({"cmd": "pushpull", "face": f, "distance": 2}));
        e
    }

    /// Soft edges (#45): the sides of a many-sided cylinder meet at 30 degrees, so each corner takes the blend of its two
    /// sides; the caps meet them at 90 and keep their own; the blend runs across a face.
    #[test]
    fn corners_between_gentle_faces_share_a_normal_and_sharp_ones_do_not() {
        let e = cylinder();
        let o = top_view(8, 8, [4.0, -4.0, 3.0], [0.0, 0.0, 1.0]);
        let s = build_scene(&e.model, &o);
        let (mut sides, mut caps) = (0, 0);
        for t in &s.bvh.tris {
            if t.n.z.abs() > 0.99 {
                caps += 1;
                assert!(t.ns.iter().all(|n| (*n - t.n).length() < 1e-4), "a cap stays flat");
            } else {
                sides += 1;
                assert!(t.ns.iter().all(|n| n.z.abs() < 1e-3 && n.dot(t.n) > 0.8 && n.dot(t.n) < 0.9999), "a side leans toward its neighbours: {:?} vs {:?}", t.ns, t.n);
                // across the face the shading normal turns: it is not one vector
                let (m, _) = t.shading_at(t.a + t.e1 * 0.5 + t.e2 * 0.25, t.n);
                assert!((m - t.n).length() > 0.0 || (t.ns[0] - t.ns[1]).length() > 0.1);
                let (p, _) = t.shading_at(t.a, t.n);
                let (q, _) = t.shading_at(t.a + t.e1, t.n);
                assert!((p - q).length() > 0.1 || (t.ns[0] - t.ns[1]).length() < 0.1);
            }
        }
        assert!(sides >= 24 && caps >= 2, "{sides} {caps}");
    }

    /// The normal a camera sees across a smoothed cylinder takes many values (it turns along a facet); flat it takes one
    /// per facet.
    #[test]
    fn a_smoothed_cylinder_shades_smoothly() {
        let e = cylinder();
        let (w, h) = (160usize, 64usize);
        let o = top_view(w as u32, h as u32, [0.0, -6.0, 1.0], [0.0, 0.0, 1.0]);
        let smooth = build_scene(&e.model, &o);
        let mut flat = build_scene(&e.model, &o);
        for t in flat.bvh.tris.iter_mut() {
            t.ns = [t.n; 3];
        }
        let v = View::of(&o, w, h);
        let row = |s: &Scene| {
            let (_, _, n, sky) = pass_on_processor(s, &v, &o, w, h, 1, 1);
            (0..w).filter(|x| sky[(h / 2) * w + x] < 0.5).map(|x| n[(h / 2) * w + x]).collect::<Vec<_>>()
        };
        let (a, b) = (row(&smooth), row(&flat));
        assert!(a.len() > 20 && a.len() == b.len(), "{} {}", a.len(), b.len());
        let kinds = |r: &[Vec3]| {
            let mut k: Vec<[i32; 2]> = r.iter().map(|n| [(n.x * 100.0).round() as i32, (n.y * 100.0).round() as i32]).collect();
            k.sort_unstable();
            k.dedup();
            k.len()
        };
        assert!(kinds(&b) <= 8, "flat: one normal a facet ({})", kinds(&b));
        assert!(kinds(&a) > kinds(&b) * 3, "smooth {} flat {}", kinds(&a), kinds(&b));
        // the picture differs measurably, and no step is as big as a flat one's 30 degrees
        let diff: f32 = a.iter().zip(&b).map(|(x, y)| (*x - *y).length()).sum::<f32>() / a.len() as f32;
        assert!(diff > 0.02, "{diff}");
        let step = |r: &[Vec3]| r.windows(2).map(|p| (p[0] - p[1]).length()).fold(0.0f32, f32::max);
        assert!(step(&a) < step(&b) * 0.75, "smooth {} flat {}", step(&a), step(&b));
    }

    /// A flat model's corner normals all equal the face normal, and nothing is tinted: nothing changes for it.
    #[test]
    fn a_plain_box_is_shaded_as_before() {
        let mut e = crate::Engine::new();
        let f = run(&mut e, serde_json::json!({"cmd": "rect", "from": [0, 0, 0], "to": [2, 2, 0]}))["face"].as_u64().unwrap();
        run(&mut e, serde_json::json!({"cmd": "pushpull", "face": f, "distance": 2}));
        let s = build_scene(&e.model, &top_view(4, 4, [5.0, -5.0, 4.0], [1.0, 1.0, 1.0]));
        for t in &s.bvh.tris {
            assert!(t.ns.iter().all(|n| (*n - t.n).length() < 1e-5));
            assert!(t.tint.iter().all(|c| *c == Vec3::ONE));
        }
    }

    /// Vertex colours (#45): the corner painted red tints the face red there, fading to the plain colour across it.
    #[test]
    fn a_vertex_coloured_face_shows_the_interpolated_colour() {
        let mut e = crate::Engine::new();
        let f = run(&mut e, serde_json::json!({"cmd": "rect", "from": [0, 0, 0], "to": [2, 2, 0]}))["face"].as_u64().unwrap();
        run(&mut e, serde_json::json!({"cmd": "vertex_paint", "faces": [f], "color": [1, 0, 0], "points": [[0, 0, 0]], "radius": 0.5, "falloff": "hard"}));
        let (w, h) = (48usize, 48usize);
        let o = top_view(w as u32, h as u32, [1.0, 1.0, 4.0], [1.0, 1.0, 0.0]);
        let s = build_scene(&e.model, &o);
        let reds = s.bvh.tris.iter().flat_map(|t| t.tint).filter(|c| *c == Vec3::new(1.0, 0.0, 0.0)).count();
        assert!(reds >= 1, "a corner is red");
        assert!(s.bvh.tris.iter().flat_map(|t| t.tint).any(|c| c == Vec3::ONE), "the other corners stay plain");
        let (_, albedo, _, sky) = pass_on_processor(&s, &View::of(&o, w, h), &o, w, h, 1, 1);
        let redness: Vec<f32> = (0..w * h).filter(|i| sky[*i] < 0.5).map(|i| albedo[i].x - albedo[i].y).collect();
        let (hi, lo) = (redness.iter().cloned().fold(f32::MIN, f32::max), redness.iter().cloned().fold(f32::MAX, f32::min));
        assert!(hi > 0.3, "red where the corner is: {hi}");
        assert!(lo.abs() < 0.03, "plain where it is not: {lo}");
        assert!(redness.iter().filter(|r| **r > 0.1 * hi && **r < 0.9 * hi).count() > 20, "it fades across the face");
    }
}
