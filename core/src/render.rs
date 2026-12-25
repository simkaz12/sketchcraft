//! Headless renderer: a small CPU rasterizer (z-buffer, flat shading, crisp
//! edge lines, 2x supersampling). No GPU or window needed, so it runs the same
//! in tests, over SSH and from an AI agent. The app draws live with WebGL; this
//! is for "show me what you built" PNGs.

use crate::geom;
use crate::model::Model;

use glam::{DMat4, DVec3, DVec4};
use image::{Rgb, RgbImage};
use serde::Deserialize;

#[derive(Clone, Debug, Deserialize, serde::Serialize)]
pub struct CameraSpec {
    pub eye: [f64; 3],
    pub target: [f64; 3],
    #[serde(default = "default_fov")]
    pub fov: f64,
}

fn default_fov() -> f64 {
    45.0
}

#[derive(Clone, Debug, Deserialize)]
#[serde(default)]
pub struct RenderOpts {
    pub width: u32,
    pub height: u32,
    pub camera: Option<CameraSpec>,
    /// "iso" (default), "front", "back", "left", "right", "top"
    pub view: String,
    pub edges: bool,
    pub grid: bool,
    /// draw dimensions and text labels
    pub annotations: bool,
    /// parallel projection (architectural elevations) instead of perspective
    pub parallel: bool,
    /// parallel only: meters shown top to bottom (a drawing's scale)
    pub ortho_height: Option<f64>,
    /// plain white, no grid (drawings on a sheet)
    pub paper: bool,
    /// white lines on blueprint blue (faces drawn in the background color)
    pub blueprint: bool,
    /// a section: [origin x,y,z, direction x,y,z]; only what's on the
    /// direction's side of the plane through origin is drawn. The photoreal and Blender renders and videos take it too
    pub clip: Option<[f64; 6]>,
}

impl Default for RenderOpts {
    fn default() -> Self {
        Self { width: 1280, height: 800, camera: None, view: "iso".into(), edges: true, grid: true, annotations: true, parallel: false, ortho_height: None, paper: false, blueprint: false, clip: None }
    }
}

const SS: usize = 2;
const NEAR: f64 = 0.05;
const DEFAULT_FRONT: [f32; 3] = [0.95, 0.94, 0.91];
const BACK: [f32; 3] = [0.64, 0.68, 0.82];
const EDGE: [f32; 3] = [0.13, 0.14, 0.17];
/// The most grid lines drawn along one axis, and the model size beyond which there is no grid.
const GRID_LINES: usize = 400;
const GRID_MAX_EXTENT: f64 = 1.0e5;
const GRID: [f32; 3] = [0.80, 0.82, 0.86];
/// blueprint paper and ink
pub const BLUEPRINT: [f32; 3] = [0.11, 0.31, 0.55];
const BLUEPRINT_INK: [f32; 3] = [0.93, 0.96, 1.0];

pub fn camera_for(model: &Model, opts: &RenderOpts) -> CameraSpec {
    if let Some(c) = &opts.camera {
        return c.clone();
    }
    if let Some(v) = model.views.iter().find(|v| v.name == opts.view) {
        return CameraSpec { eye: v.eye, target: v.target, fov: v.fov };
    }
    camera_in(model.world_bounds(), &opts.view)
}

/// The standard camera for `view` around a model whose bounds are `bounds` (already worked out: finding them walks the model).
pub(crate) fn camera_in(bounds: Option<(DVec3, DVec3)>, view: &str) -> CameraSpec {
    let (lo, hi) = bounds.unwrap_or((DVec3::splat(-5.0), DVec3::splat(5.0)));
    let center = (lo + hi) * 0.5;
    let radius = ((hi - lo).length() * 0.5).max(1.0);
    let dir = match view {
        "front" => DVec3::new(0.0, -1.0, 0.12),
        "back" => DVec3::new(0.0, 1.0, 0.12),
        "left" => DVec3::new(-1.0, 0.0, 0.12),
        "right" => DVec3::new(1.0, 0.0, 0.12),
        "top" => DVec3::new(0.0, -0.001, 1.0),
        _ => DVec3::new(1.0, -1.35, 0.95),
    }
    .normalize();
    let fov: f64 = 40.0;
    let dist = radius / (fov.to_radians() * 0.5).sin() * 0.9;
    let eye = center + dir * dist;
    CameraSpec { eye: eye.to_array(), target: center.to_array(), fov }
}

struct Canvas {
    w: usize,
    h: usize,
    color: Vec<[f32; 3]>,
    depth: Vec<f64>, // 1 - NDC z, larger = nearer
    vp: DMat4,
    /// how depth maps back to eye distance, so edge tolerances are in model units
    depth_map: DepthMap,
}

/// Converts the stored depth (1 - NDC z) back to distance along the view direction.
#[derive(Clone, Copy)]
enum DepthMap {
    /// depth = k * (1/w - 1/far); footprint of one pixel = w * foot
    Persp { k: f64, inv_far: f64, foot: f64 },
    /// depth = 1 - w / reach; footprint of one pixel is constant
    Ortho { reach: f64, foot: f64 },
}

/// Edges closer than this to a face (model units) always count as lying on it.
const EDGE_MIN_TOL: f64 = 0.0007;
/// ...or this many pixel footprints, whichever is larger.
const EDGE_FOOT_TOL: f64 = 1.5;
/// Extra slack for sloped faces is capped at this many footprints (grazing angles).
const EDGE_SLOPE_CAP: f64 = 12.0;

impl DepthMap {
    fn dist(&self, depth: f64) -> f64 {
        match *self {
            DepthMap::Persp { k, inv_far, .. } => 1.0 / (depth / k + inv_far),
            DepthMap::Ortho { reach, .. } => (1.0 - depth) * reach,
        }
    }
    fn footprint(&self, dist: f64) -> f64 {
        match *self {
            DepthMap::Persp { foot, .. } => dist * foot,
            DepthMap::Ortho { foot, .. } => foot,
        }
    }
}

impl Canvas {
    fn to_screen(&self, c: DVec4) -> (f64, f64, f64) {
        let inv = 1.0 / c.w;
        let x = (c.x * inv * 0.5 + 0.5) * self.w as f64;
        let y = (1.0 - (c.y * inv * 0.5 + 0.5)) * self.h as f64;
        // depth: 1 - NDC z (bigger = nearer). Affine in screen space for both
        // perspective and parallel cameras, so it interpolates correctly.
        (x, y, 1.0 - c.z * inv)
    }

    fn triangle(&mut self, tri: [DVec3; 3], col: [f32; 3]) {
        self.triangle_g(tri, [col; 3]);
    }

    /// A triangle with a colour per corner, blended smoothly across it (vertex colours).
    fn triangle_g(&mut self, tri: [DVec3; 3], cols: [[f32; 3]; 3]) {
        // clip against the near plane in clip space, then fan
        let clip: Vec<DVec4> = tri.iter().map(|p| self.vp * p.extend(1.0)).collect();
        let poly = clip_near(&clip);
        if poly.len() < 3 {
            return;
        }
        let s: Vec<_> = poly.iter().map(|c| self.to_screen(*c)).collect();
        if cols[0] == cols[1] && cols[1] == cols[2] {
            for i in 1..s.len() - 1 {
                self.raster(s[0], s[i], s[i + 1], [cols[0]; 3]);
            }
            return;
        }
        // the clipped polygon's corners take their colour from where they sit in the original triangle
        let (e1, e2) = (tri[1] - tri[0], tri[2] - tri[0]);
        let inv = self.vp.inverse();
        let cs: Vec<[f32; 3]> = poly
            .iter()
            .map(|c| {
                let w = inv * *c;
                let q = w.truncate() / w.w - tri[0];
                let (d11, d12, d22, d1, d2) = (e1.dot(e1), e1.dot(e2), e2.dot(e2), q.dot(e1), q.dot(e2));
                let den = d11 * d22 - d12 * d12;
                let (u, v) = if den.abs() < 1e-18 { (0.0, 0.0) } else { ((d22 * d1 - d12 * d2) / den, (d11 * d2 - d12 * d1) / den) };
                let (u, v) = (u.clamp(0.0, 1.0) as f32, v.clamp(0.0, 1.0) as f32);
                let mut o = [0.0; 3];
                for k in 0..3 {
                    o[k] = cols[0][k] + (cols[1][k] - cols[0][k]) * u + (cols[2][k] - cols[0][k]) * v;
                }
                o
            })
            .collect();
        for i in 1..s.len() - 1 {
            self.raster(s[0], s[i], s[i + 1], [cs[0], cs[i], cs[i + 1]]);
        }
    }

    /// A textured triangle: the image sampled per pixel (perspective-correct),
    /// lit by `k` (the face's shading factor).
    fn triangle_tex(&mut self, tri: [DVec3; 3], orig: [DVec3; 3], map: &crate::texmap::FaceMap, img: &image::RgbImage, k: f32) {
        let clip: Vec<DVec4> = tri.iter().map(|p| self.vp * p.extend(1.0)).collect();
        let poly = clip_near(&clip);
        if poly.len() < 3 {
            return;
        }
        let inv = self.vp.inverse();
        // per corner: screen position, 1/w, and world position / w
        let vs: Vec<((f64, f64, f64), f64, DVec3)> = poly
            .iter()
            .map(|c| {
                let world = inv * *c;
                let world = world.truncate() / world.w;
                (self.to_screen(*c), 1.0 / c.w, world / c.w)
            })
            .collect();
        for i in 1..vs.len() - 1 {
            let (a, b, c) = (vs[0], vs[i], vs[i + 1]);
            let (sa, sb, sc) = (a.0, b.0, c.0);
            let area = (sb.0 - sa.0) * (sc.1 - sa.1) - (sb.1 - sa.1) * (sc.0 - sa.0);
            if area.abs() < 1e-12 {
                continue;
            }
            let x0 = sa.0.min(sb.0).min(sc.0).floor().max(0.0) as usize;
            let x1 = (sa.0.max(sb.0).max(sc.0).ceil() as isize).min(self.w as isize - 1);
            let y0 = sa.1.min(sb.1).min(sc.1).floor().max(0.0) as usize;
            let y1 = (sa.1.max(sb.1).max(sc.1).ceil() as isize).min(self.h as isize - 1);
            if x1 < 0 || y1 < 0 {
                continue;
            }
            for y in y0..=y1 as usize {
                crate::deadline::poll();
                for x in x0..=x1 as usize {
                    let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                    let w0 = ((sb.0 - px) * (sc.1 - py) - (sb.1 - py) * (sc.0 - px)) / area;
                    let w1 = ((sc.0 - px) * (sa.1 - py) - (sc.1 - py) * (sa.0 - px)) / area;
                    let w2 = 1.0 - w0 - w1;
                    if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                        continue;
                    }
                    let z = w0 * sa.2 + w1 * sb.2 + w2 * sc.2;
                    let idx = y * self.w + x;
                    if z <= self.depth[idx] {
                        continue;
                    }
                    let q = w0 * a.1 + w1 * b.1 + w2 * c.1;
                    let world = (a.2 * w0 + b.2 * w1 + c.2 * w2) / q;
                    let t = crate::texmap::sample(img, map.uv_in(orig, world));
                    self.depth[idx] = z;
                    self.color[idx] = [t[0] * k, t[1] * k, t[2] * k];
                }
            }
        }
    }

    fn raster(&mut self, a: (f64, f64, f64), b: (f64, f64, f64), c: (f64, f64, f64), cols: [[f32; 3]; 3]) {
        let area = (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0);
        if area.abs() < 1e-12 {
            return;
        }
        let x0 = a.0.min(b.0).min(c.0).floor().max(0.0) as usize;
        let x1 = (a.0.max(b.0).max(c.0).ceil() as isize).min(self.w as isize - 1);
        let y0 = a.1.min(b.1).min(c.1).floor().max(0.0) as usize;
        let y1 = (a.1.max(b.1).max(c.1).ceil() as isize).min(self.h as isize - 1);
        if x1 < 0 || y1 < 0 {
            return;
        }
        for y in y0..=y1 as usize {
            crate::deadline::poll();
            for x in x0..=x1 as usize {
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                let w0 = ((b.0 - px) * (c.1 - py) - (b.1 - py) * (c.0 - px)) / area;
                let w1 = ((c.0 - px) * (a.1 - py) - (c.1 - py) * (a.0 - px)) / area;
                let w2 = 1.0 - w0 - w1;
                if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                    continue;
                }
                let z = w0 * a.2 + w1 * b.2 + w2 * c.2;
                let i = y * self.w + x;
                if z > self.depth[i] {
                    self.depth[i] = z;
                    let (w0, w1, w2) = (w0 as f32, w1 as f32, w2 as f32);
                    self.color[i] = [0, 1, 2].map(|k| cols[0][k] * w0 + cols[1][k] * w1 + cols[2][k] * w2);
                }
            }
        }
    }

    /// Does an edge at depth `z` show at this pixel? Edges ON a face must win against it,
    /// edges a few mm behind must not. The allowance is a distance in model units (a small
    /// floor, or about a pixel's footprint at that depth), plus slack for the face's slope
    /// (read from neighbouring pixels) so grazing faces don't stipple their own edges.
    fn edge_shows(&self, z: f64, x: usize, y: usize) -> bool {
        let d = self.depth[x + y * self.w];
        if z >= d {
            return true;
        }
        let wd = self.depth_map.dist(d);
        let we = self.depth_map.dist(z);
        let foot = self.depth_map.footprint(we);
        let base = EDGE_MIN_TOL.max(EDGE_FOOT_TOL * foot);
        let gap = we - wd;
        if gap <= base {
            return true;
        }
        let cap = EDGE_SLOPE_CAP * foot;
        if gap > base + cap {
            return false;
        }
        let mut slope = 0.0f64;
        for (dx, dy) in [(-1isize, 0isize), (1, 0), (0, -1), (0, 1)] {
            let (nx, ny) = (x as isize + dx, y as isize + dy);
            if nx < 0 || ny < 0 || nx >= self.w as isize || ny >= self.h as isize {
                continue;
            }
            let dn = self.depth[nx as usize + ny as usize * self.w];
            if dn > 0.0 {
                slope = slope.max((self.depth_map.dist(dn) - wd).abs());
            }
        }
        gap <= base + slope.min(cap)
    }

    fn line(&mut self, p: DVec3, q: DVec3, col: [f32; 3], radius: f64, write_depth: bool) {
        let (mut a, mut b) = (self.vp * p.extend(1.0), self.vp * q.extend(1.0));
        if a.w < NEAR && b.w < NEAR {
            return;
        }
        if a.w < NEAR {
            a = a + (b - a) * ((NEAR - a.w) / (b.w - a.w));
        } else if b.w < NEAR {
            b = b + (a - b) * ((NEAR - b.w) / (a.w - b.w));
        }
        let (a, b) = (self.to_screen(a), self.to_screen(b));
        let steps = ((b.0 - a.0).abs().max((b.1 - a.1).abs()).ceil() as usize).clamp(1, 200_000);
        let r = radius.ceil() as isize;
        for s in 0..=steps {
            let t = s as f64 / steps as f64;
            let (x, y, z) = (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t, a.2 + (b.2 - a.2) * t);
            for dy in -r..=r {
                for dx in -r..=r {
                    if ((dx * dx + dy * dy) as f64).sqrt() > radius {
                        continue;
                    }
                    let (xi, yi) = ((x as isize).saturating_add(dx), (y as isize).saturating_add(dy));
                    if xi < 0 || yi < 0 || xi >= self.w as isize || yi >= self.h as isize {
                        continue;
                    }
                    let i = yi as usize * self.w + xi as usize;
                    if self.edge_shows(z, xi as usize, yi as usize) {
                        self.color[i] = col;
                        if write_depth {
                            self.depth[i] = self.depth[i].max(z);
                        }
                    }
                }
            }
        }
    }
}

impl Canvas {
    /// Screen position of a world point (None if behind the camera).
    fn project(&self, p: DVec3) -> Option<(f64, f64)> {
        let c = self.vp * p.extend(1.0);
        (c.w > NEAR).then(|| {
            let (x, y, _) = self.to_screen(c);
            (x, y)
        })
    }

    fn put(&mut self, x: isize, y: isize, col: [f32; 3]) {
        if x >= 0 && y >= 0 && (x as usize) < self.w && (y as usize) < self.h {
            self.color[y as usize * self.w + x as usize] = col;
        }
    }

    /// A screen-space line, drawn on top of everything.
    fn line2d(&mut self, a: (f64, f64), b: (f64, f64), col: [f32; 3], radius: f64) {
        let steps = ((b.0 - a.0).abs().max((b.1 - a.1).abs()).ceil() as usize).clamp(1, 100_000);
        let r = radius.ceil() as isize;
        for s in 0..=steps {
            let t = s as f64 / steps as f64;
            let (x, y) = (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
            for dy in -r..=r {
                for dx in -r..=r {
                    if ((dx * dx + dy * dy) as f64).sqrt() <= radius {
                        self.put(x as isize + dx, y as isize + dy, col);
                    }
                }
            }
        }
    }

    /// Text centered on (cx, cy) with a soft label box behind it.
    fn text(&mut self, cx: f64, cy: f64, s: &str, col: [f32; 3], scale: usize) {
        use font8x8::{UnicodeFonts, BASIC_FONTS};
        let w = s.chars().count() * 8 * scale;
        let h = 8 * scale;
        let (x0, y0) = ((cx - w as f64 / 2.0) as isize, (cy - h as f64 / 2.0) as isize);
        let pad = (3 * scale) as isize;
        for y in (y0 - pad)..(y0 + h as isize + pad) {
            for x in (x0 - pad)..(x0 + w as isize + pad) {
                self.put(x, y, [1.0, 1.0, 1.0]);
            }
        }
        for (i, ch) in s.chars().enumerate() {
            let Some(glyph) = BASIC_FONTS.get(ch) else { continue };
            for (row, bits) in glyph.iter().enumerate() {
                for colm in 0..8 {
                    if bits >> colm & 1 == 1 {
                        for sy in 0..scale {
                            for sx in 0..scale {
                                let x = x0 + (i * 8 * scale + colm * scale + sx) as isize;
                                let y = y0 + (row * scale + sy) as isize;
                                self.put(x, y, col);
                            }
                        }
                    }
                }
            }
        }
    }
}

const ANNO: [f32; 3] = [0.2, 0.22, 0.3];

pub fn format_length(m: f64, units: &str) -> String {
    crate::units::format(m, units)
}

fn draw_annotations(cv: &mut Canvas, model: &Model) {
    use crate::model::Annotation;
    let s = SS as f64;
    for a in &model.annotations {
        match a {
            Annotation::Dimension { a, b, offset, gap, over, .. } => {
                let (a2, b2) = (*a + *offset, *b + *offset);
                let (Some(pa), Some(pb), Some(qa), Some(qb)) = (cv.project(*a), cv.project(*b), cv.project(a2), cv.project(b2)) else { continue };
                // extension lines stop a little short of the object
                let short = |p: (f64, f64), q: (f64, f64)| {
                    let (dx, dy) = (q.0 - p.0, q.1 - p.1);
                    let l = (dx * dx + dy * dy).sqrt().max(1e-9);
                    ((p.0 + dx / l * 4.0 * s, p.1 + dy / l * 4.0 * s), (q.0 + dx / l * 4.0 * s, q.1 + dy / l * 4.0 * s))
                };
                if offset.length() > 1e-9 {
                    // its own gap / overshoot (#445), in metres along the offset; else a few pixels
                    let o = offset.normalize();
                    let ext = |p: glam::DVec3, q: glam::DVec3, pp: (f64, f64), qq: (f64, f64)| {
                        let (s, e) = short(pp, qq);
                        let s = gap.and_then(|g| cv.project(p + o * g)).unwrap_or(s);
                        let e = over.and_then(|v| cv.project(q + o * v)).unwrap_or(e);
                        (s, e)
                    };
                    let (s0, e0) = ext(*a, a2, pa, qa);
                    let (s1, e1) = ext(*b, b2, pb, qb);
                    cv.line2d(s0, e0, ANNO, 0.5 * s);
                    cv.line2d(s1, e1, ANNO, 0.5 * s);
                }
                cv.line2d(qa, qb, ANNO, 0.6 * s);
                // architectural ticks
                for q in [qa, qb] {
                    let t = 5.0 * s;
                    cv.line2d((q.0 - t, q.1 + t), (q.0 + t, q.1 - t), ANNO, 0.9 * s);
                }
                let mid = ((qa.0 + qb.0) / 2.0, (qa.1 + qb.1) / 2.0);
                cv.text(mid.0, mid.1, &format_length(a.distance(*b), &model.units), ANNO, 2 * SS / 2 + 1);
            }
            Annotation::Text { at, text, leader, .. } => {
                let Some(p) = cv.project(*at) else { continue };
                if let Some(l) = leader.and_then(|l| cv.project(l)) {
                    cv.line2d(l, p, ANNO, 0.6 * s);
                    for dy in -2..=2 {
                        for dx in -2..=2 {
                            cv.put(l.0 as isize + dx * SS as isize / 2, l.1 as isize + dy * SS as isize / 2, ANNO);
                        }
                    }
                }
                cv.text(p.0, p.1, text, ANNO, 2 * SS / 2 + 1);
            }
            Annotation::Swing { hinge, from, to, .. } => {
                // the open leaf, and the arc its edge sweeps
                let pts = crate::layout::swing_arc(*hinge, *from, *to, 16);
                if let (Some(h), Some(t)) = (cv.project(*hinge), cv.project(*to)) {
                    cv.line2d(h, t, ANNO, 0.6 * s);
                }
                for w in pts.windows(2) {
                    if let (Some(a), Some(b)) = (cv.project(w[0]), cv.project(w[1])) {
                        cv.line2d(a, b, ANNO, 0.4 * s);
                    }
                }
            }
        }
    }
}

/// The part of a triangle on `d`'s side of the plane through `o`.
pub(crate) fn clip_plane(tri: &[DVec3; 3], o: DVec3, d: DVec3) -> Vec<DVec3> {
    let mut out = Vec::with_capacity(4);
    for i in 0..3 {
        let (a, b) = (tri[i], tri[(i + 1) % 3]);
        let (da, db) = ((a - o).dot(d), (b - o).dot(d));
        if da >= 0.0 {
            out.push(a);
        }
        if (da >= 0.0) != (db >= 0.0) {
            out.push(a + (b - a) * (da / (da - db)));
        }
    }
    out
}

fn clip_near(poly: &[DVec4]) -> Vec<DVec4> {
    let mut out = Vec::new();
    for i in 0..poly.len() {
        let (a, b) = (poly[i], poly[(i + 1) % poly.len()]);
        let (ia, ib) = (a.w >= NEAR, b.w >= NEAR);
        if ia {
            out.push(a);
        }
        if ia != ib {
            out.push(a + (b - a) * ((NEAR - a.w) / (b.w - a.w)));
        }
    }
    out
}

fn shade(base: [f32; 3], n: DVec3) -> [f32; 3] {
    let l = DVec3::new(0.35, -0.55, 0.76).normalize();
    let k = (0.62 + 0.38 * n.dot(l).max(0.0)) as f32;
    let sky = (0.04 * n.z.max(0.0)) as f32;
    [base[0] * k + sky, base[1] * k + sky, base[2] * k + sky]
}

/// Largest picture one render makes (a side, and pixels in all).
pub const MAX_SIDE: u32 = 8192;
pub const MAX_PIXELS: u64 = 25_000_000;

impl RenderOpts {
    /// The same options with a size one call can afford (about a 5000 x 5000 picture).
    pub fn limited(&self) -> RenderOpts {
        let mut o = self.clone();
        o.width = o.width.clamp(16, MAX_SIDE);
        o.height = o.height.clamp(16, MAX_SIDE);
        let px = o.width as u64 * o.height as u64;
        if px > MAX_PIXELS {
            let k = (MAX_PIXELS as f64 / px as f64).sqrt();
            o.width = ((o.width as f64 * k) as u32).max(16);
            o.height = ((o.height as f64 * k) as u32).max(16);
        }
        o
    }
}

pub fn render(model: &Model, opts: &RenderOpts) -> RgbImage {
    let limited = opts.limited();
    let opts = &limited;
    let (w, h) = (opts.width.max(16) as usize * SS, opts.height.max(16) as usize * SS);
    let cam = camera_for(model, opts);
    let eye = DVec3::from(cam.eye);
    let target = DVec3::from(cam.target);
    let up = if (target - eye).normalize().cross(DVec3::Z).length() < 1e-3 { DVec3::Y } else { DVec3::Z };
    let view = DMat4::look_at_rh(eye, target, up);
    let aspect = w as f64 / h as f64;
    let proj = if opts.parallel {
        let half = opts.ortho_height.map(|h| h / 2.0).unwrap_or_else(|| eye.distance(target) * (cam.fov.to_radians() * 0.5).tan());
        // depth range fitted to the model, so depth tests stay precise
        let reach = model.world_bounds().map(|(lo, hi)| (lo.distance(eye)).max(hi.distance(eye)) + lo.distance(hi)).unwrap_or(1000.0) + 1.0;
        DMat4::orthographic_rh_gl(-half * aspect, half * aspect, -half, half, -reach, reach)
    } else {
        DMat4::perspective_rh_gl(cam.fov.to_radians(), aspect, NEAR, 100_000.0)
    };

    let mut color = Vec::with_capacity(w * h);
    for y in 0..h {
        crate::deadline::poll();
        let t = y as f32 / h as f32;
        let (top, bot) = if opts.blueprint {
            (BLUEPRINT, BLUEPRINT)
        } else if opts.paper {
            ([1.0, 1.0, 1.0], [1.0, 1.0, 1.0])
        } else {
            ([0.86, 0.90, 0.96], [0.97, 0.97, 0.96])
        };
        color.extend(std::iter::repeat([
            top[0] + (bot[0] - top[0]) * t,
            top[1] + (bot[1] - top[1]) * t,
            top[2] + (bot[2] - top[2]) * t,
        ]).take(w));
    }
    let depth_map = if opts.parallel {
        let half = opts.ortho_height.map(|h| h / 2.0).unwrap_or_else(|| eye.distance(target) * (cam.fov.to_radians() * 0.5).tan());
        let reach = model.world_bounds().map(|(lo, hi)| (lo.distance(eye)).max(hi.distance(eye)) + lo.distance(hi)).unwrap_or(1000.0) + 1.0;
        DepthMap::Ortho { reach: 2.0 * reach / 2.0, foot: 2.0 * half / h as f64 }
    } else {
        let (n, f) = (NEAR, 100_000.0f64);
        DepthMap::Persp { k: 2.0 * f * n / (f - n), inv_far: 1.0 / f, foot: 2.0 * (cam.fov.to_radians() * 0.5).tan() / h as f64 }
    };
    let mut cv = Canvas { w, h, color, depth: vec![0.0; w * h], vp: proj * view, depth_map };

    if opts.grid && !opts.paper && !opts.blueprint {
        let (lo, hi) = model.world_bounds().unwrap_or((DVec3::splat(-5.0), DVec3::splat(5.0)));
        let pad = ((hi - lo).length() * 0.35).max(4.0);
        let gz = lo.z.min(0.0);
        // the grid is a backdrop: at most GRID_LINES lines an axis (the spacing grows with the model), and none at all when
        // the model reaches so far that the grid would be a wash of lines no one can see
        let extent = (hi - lo).length();
        let base = if extent > 200.0 { 10.0 } else { 1.0 };
        let mut step = base;
        while (extent + 2.0 * pad) / step > GRID_LINES as f64 {
            step *= 10.0;
        }
        let (x0, x1) = (((lo.x - pad) / step).floor() * step, ((hi.x + pad) / step).ceil() * step);
        let (y0, y1) = (((lo.y - pad) / step).floor() * step, ((hi.y + pad) / step).ceil() * step);
        if extent.is_finite() && extent <= GRID_MAX_EXTENT && [x0, x1, y0, y1].iter().all(|v| v.is_finite()) {
            let count = |a: f64, b: f64| (((b - a) / step).round() as usize + 1).min(GRID_LINES + 2);
            for i in 0..count(x0, x1) {
                crate::deadline::poll();
                let x = x0 + i as f64 * step;
                cv.line(DVec3::new(x, y0, gz), DVec3::new(x, y1, gz), GRID, 0.6, false);
            }
            for i in 0..count(y0, y1) {
                crate::deadline::poll();
                let y = y0 + i as f64 * step;
                cv.line(DVec3::new(x0, y, gz), DVec3::new(x1, y, gz), GRID, 0.6, false);
            }
        }
    }

    let clip = opts.clip.map(|c| (DVec3::new(c[0], c[1], c[2]), DVec3::new(c[3], c[4], c[5]).normalize_or_zero()));
    // textured faces show their images (not in blueprint or paper drawings)
    let images = if opts.blueprint || opts.paper { None } else { Some(crate::texmap::Images::load(model)) };
    let faces = model.world_faces();
    // the cut surfaces, filled as the 3D view fills them (pale on a blueprint, as its drawings are)
    if let Some(cut) = crate::cutaway::plane(opts.clip) {
        for cap in crate::cutaway::caps(model, &faces, cut) {
            for tri in cap.tris {
                cv.triangle(tri, if opts.blueprint { BLUEPRINT_INK } else { cap.color });
            }
        }
    }
    for f in faces {
        crate::deadline::poll();
        let n = f.normal;
        let front = (eye - geom::centroid(&f.outer)).dot(n) >= 0.0;
        let base = f.color.unwrap_or(DEFAULT_FRONT);
        // painted faces show their paint on both sides; bare backs stay blue
        // so you can still see which way unpainted faces point
        let col = match (front, f.color) {
            // blueprint: faces only hide what's behind them
            _ if opts.blueprint => BLUEPRINT,
            (true, _) => shade(base, n),
            (false, Some(c)) => shade([c[0] * 0.85, c[1] * 0.85, c[2] * 0.85], -n),
            (false, None) => shade(BACK, -n),
        };
        let textured = images.as_ref().and_then(|imgs| {
            let (name, t) = crate::texmap::of_face(model, &f)?;
            Some((crate::texmap::FaceMap::of(t, &f), imgs.get(name)?))
        });
        if let Some((map, img)) = textured {
            let k = shade([1.0, 1.0, 1.0], if front { n } else { -n })[0].min(1.0);
            for tri in geom::triangulate(&f.outer, &f.holes, n) {
                match clip {
                    None => cv.triangle_tex(tri, tri, &map, img, k),
                    Some((o, d)) => {
                        let poly = clip_plane(&tri, o, d);
                        for j in 1..poly.len().saturating_sub(1) {
                            cv.triangle_tex([poly[0], poly[j], poly[j + 1]], tri, &map, img, k);
                        }
                    }
                }
            }
            continue;
        }
        // vertex colours tint the face's shaded colour, smoothly across it (untextured faces)
        let vc = crate::vertex_paint::CornerColors::of(&f);
        if vc.any() && !opts.blueprint && clip.is_none() {
            for tri in geom::triangulate(&f.outer, &f.holes, n) {
                cv.triangle_g(tri, tri.map(|p| {
                    let t = vc.tint(p);
                    [col[0] * t[0], col[1] * t[1], col[2] * t[2]]
                }));
            }
            continue;
        }
        for tri in geom::triangulate(&f.outer, &f.holes, n) {
            match clip {
                None => cv.triangle(tri, col),
                Some((o, d)) => {
                    let poly = clip_plane(&tri, o, d);
                    for k in 1..poly.len().saturating_sub(1) {
                        cv.triangle([poly[0], poly[k], poly[k + 1]], col);
                    }
                }
            }
        }
    }

    if opts.edges {
        for e in model.world_edges().into_iter().filter(|e| !e.soft) {
            crate::deadline::poll();
            let (mut a, mut b) = (e.a, e.b);
            if let Some((o, d)) = clip {
                let (da, db) = ((a - o).dot(d), (b - o).dot(d));
                if da < 0.0 && db < 0.0 {
                    continue;
                }
                if da < 0.0 {
                    a = a + (b - a) * (da / (da - db));
                } else if db < 0.0 {
                    b = a + (b - a) * (da / (da - db));
                }
            }
            cv.line(a, b, if opts.blueprint { BLUEPRINT_INK } else { EDGE }, 1.1, false);
        }
    }

    if opts.annotations {
        draw_annotations(&mut cv, model);
    }
    // downsample
    let mut img = RgbImage::new(opts.width.max(16), opts.height.max(16));
    for (x, y, px) in img.enumerate_pixels_mut() {
        crate::deadline::poll();
        let mut acc = [0f32; 3];
        for sy in 0..SS {
            for sx in 0..SS {
                let c = cv.color[(y as usize * SS + sy) * w + x as usize * SS + sx];
                for k in 0..3 {
                    acc[k] += c[k];
                }
            }
        }
        let n = (SS * SS) as f32;
        *px = Rgb([
            (acc[0] / n * 255.0).clamp(0.0, 255.0) as u8,
            (acc[1] / n * 255.0).clamp(0.0, 255.0) as u8,
            (acc[2] / n * 255.0).clamp(0.0, 255.0) as u8,
        ]);
    }
    img
}
