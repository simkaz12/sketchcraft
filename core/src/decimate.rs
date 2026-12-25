//! Simplify a heavy mesh (#32): fewer triangles, the same shape. A scanned chair or a 2-million-triangle statue
//! is cut by quadric error metric edge collapse (Garland and Heckbert, 1997): each collapse is the one that moves
//! the surface least, measured against the planes of the triangles around the two points.
//!
//! What it keeps:
//! - open boundaries, material borders and texture seams: planes standing across them are added to the points'
//!   quadrics, so a collapse that would eat into one costs a lot (the edge may still shorten along itself);
//! - sharp edges and corners: they come from the quadrics themselves (two planes meet there);
//! - the model's own faces: points shared with something outside the selection never move or disappear;
//! - the outside of every triangle: a collapse that would turn a triangle over (or nearly) is not done, and
//!   one that would pinch the surface (the link condition) is not either;
//! - texture coordinates and vertex colours: each corner's values are read off the old triangle's own plane at
//!   the new place, so a picture slides with the surface and does not smear.
//!
//! The model keeps planar polygons, so the result is turned back into faces: neighbouring triangles that lie in
//! one plane (and keep one picture mapping) are joined into one polygon wherever their outline is a single loop.
//! One component definition is decimated once, so every placement of it benefits.
//!
//! No clock, threads or process ids: the same code runs in the browser engine (`/try`).

use crate::model::{Edge, Face, FaceColors, FaceUv, Id, Model};
use anyhow::{bail, Result};
use glam::DVec3;
use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, BinaryHeap, HashMap, HashSet};

/// How much a boundary, seam or material border is worth against a flat surface: moving a point across it by d costs
/// this times the edge's length squared times d squared.
const BORDER_WEIGHT: f64 = 40.0;
/// A collapse may not turn a triangle further than this (cosine of the angle between its old and new normal).
const MIN_NORMAL_COS: f64 = 0.2;
/// A piece with fewer triangles than this is left as it is.
const MIN_TRIANGLES: usize = 12;
/// A collapse that would leave a point with more neighbours than this (counting both ends' own) is not done.
const MAX_VALENCE: usize = 120;
/// Seams and borders mean the same picture on both sides, to this much (tiles).
const ATTR_EPS: f32 = 1e-5;

// ---------------------------------------------------------------------------------------------------------------
// the error quadric

#[derive(Clone, Copy, Debug)]
struct Q([f64; 10]);

impl Q {
    const ZERO: Q = Q([0.0; 10]);

    /// `w` times the squared distance to the plane `n . x + d = 0` (n a unit vector)
    fn plane(n: DVec3, d: f64, w: f64) -> Q {
        let (a, b, c) = (n.x, n.y, n.z);
        Q([a * a, a * b, a * c, a * d, b * b, b * c, b * d, c * c, c * d, d * d].map(|x| x * w))
    }

    fn add(&mut self, o: &Q) {
        for i in 0..10 {
            self.0[i] += o.0[i];
        }
    }

    fn sum(a: &Q, b: &Q) -> Q {
        let mut q = *a;
        q.add(b);
        q
    }

    fn eval(&self, v: DVec3) -> f64 {
        let q = &self.0;
        let (x, y, z) = (v.x, v.y, v.z);
        x * x * q[0] + 2.0 * x * y * q[1] + 2.0 * x * z * q[2] + 2.0 * x * q[3] + y * y * q[4] + 2.0 * y * z * q[5] + 2.0 * y * q[6] + z * z * q[7] + 2.0 * z * q[8] + q[9]
    }

    /// the point of least error, when the three planes it is held by are not (nearly) parallel
    fn optimal(&self) -> Option<DVec3> {
        let q = &self.0;
        let m = glam::DMat3::from_cols(DVec3::new(q[0], q[1], q[2]), DVec3::new(q[1], q[4], q[5]), DVec3::new(q[2], q[5], q[7]));
        let det = m.determinant();
        let scale = q[0] + q[4] + q[7];
        if !det.is_finite() || det.abs() <= 1e-9 * scale * scale * scale {
            return None;
        }
        let v = m.inverse() * -DVec3::new(q[3], q[6], q[8]);
        v.is_finite().then_some(v)
    }
}

// ---------------------------------------------------------------------------------------------------------------
// the working mesh

/// Triangles over points, with what each triangle carries. `simplify` rewrites it in place.
#[derive(Default)]
pub struct TriMesh {
    pub pos: Vec<DVec3>,
    pub tris: Vec<[u32; 3]>,
    /// per triangle: triangles of different classes never merge back into one face, and a class border is kept like an edge
    pub class: Vec<u32>,
    /// per triangle: which face it came from (opaque here)
    pub src: Vec<u32>,
    /// numbers per corner (texture coordinates, vertex colours): `stride` for each of a triangle's three corners
    pub stride: usize,
    pub attr: Vec<f32>,
    /// points that never move or disappear (shared with geometry outside the mesh)
    pub pinned: Vec<bool>,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Stats {
    pub collapses: usize,
    /// the target count was reached (it stops short when nothing may be collapsed any more)
    pub reached: bool,
    /// the largest error of a collapse made: the mean squared distance (metres squared) of the new point from the planes
    /// of the triangles around the two it replaced
    pub max_cost: f64,
}

#[derive(Clone, Copy)]
struct Entry {
    cost: f32,
    a: u32,
    b: u32,
    stamp: u32,
}

impl PartialEq for Entry {
    fn eq(&self, o: &Self) -> bool {
        self.cmp(o) == Ordering::Equal
    }
}
impl Eq for Entry {}
impl PartialOrd for Entry {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Entry {
    // BinaryHeap is a max-heap: the cheapest collapse is the greatest
    fn cmp(&self, o: &Self) -> Ordering {
        o.cost.total_cmp(&self.cost).then(o.a.cmp(&self.a)).then(o.b.cmp(&self.b))
    }
}

struct S<'a> {
    m: &'a mut TriMesh,
    adj: Vec<Vec<u32>>,
    q: Vec<Q>,
    ver: Vec<u32>,
    vdead: Vec<bool>,
    tdead: Vec<bool>,
    heap: BinaryHeap<Entry>,
    live: usize,
}

fn corner(t: &[u32; 3], v: u32) -> Option<usize> {
    t.iter().position(|&x| x == v)
}

impl<'a> S<'a> {
    fn tri_normal(&self, t: u32) -> DVec3 {
        let [a, b, c] = self.m.tris[t as usize];
        let p = &self.m.pos;
        (p[b as usize] - p[a as usize]).cross(p[c as usize] - p[a as usize])
    }

    /// (how many live triangles hold the edge, the first two)
    fn edge_tris(&self, a: u32, b: u32) -> (usize, u32, u32) {
        let (mut n, mut t0, mut t1) = (0, u32::MAX, u32::MAX);
        for &t in &self.adj[a as usize] {
            if !self.tdead[t as usize] && self.m.tris[t as usize].contains(&b) {
                match n {
                    0 => t0 = t,
                    1 => t1 = t,
                    _ => {}
                }
                n += 1;
            }
        }
        (n, t0, t1)
    }

    fn attr_at(&self, t: u32, c: usize) -> &[f32] {
        let s = self.m.stride;
        let i = (t as usize * 3 + c) * s;
        &self.m.attr[i..i + s]
    }

    /// do the two triangles show the same picture at both ends of the edge?
    fn seam(&self, t0: u32, t1: u32, a: u32, b: u32) -> bool {
        if self.m.stride == 0 {
            return false;
        }
        [a, b].iter().any(|&v| {
            let (c0, c1) = (corner(&self.m.tris[t0 as usize], v).unwrap(), corner(&self.m.tris[t1 as usize], v).unwrap());
            self.attr_at(t0, c0).iter().zip(self.attr_at(t1, c1)).any(|(x, y)| (x - y).abs() > ATTR_EPS)
        })
    }

    /// An edge the surface must keep: open, non-manifold, a border between classes, or a texture seam.
    fn edge_constrained(&self, a: u32, b: u32) -> bool {
        let (n, t0, t1) = self.edge_tris(a, b);
        n != 2 || self.m.class[t0 as usize] != self.m.class[t1 as usize] || self.seam(t0, t1, a, b)
    }

    fn vertex_constrained(&self, v: u32) -> bool {
        self.adj[v as usize].iter().filter(|&&t| !self.tdead[t as usize]).any(|&t| self.m.tris[t as usize].iter().any(|&u| u != v && self.edge_constrained(v, u)))
    }

    /// a plane standing across the edge, on the side of triangle `t`'s normal, so leaving the edge costs
    fn border_plane(&self, t: u32, a: u32, b: u32) -> Option<(Q, Q)> {
        let n = self.tri_normal(t);
        let n = n.try_normalize()?;
        let e = self.m.pos[b as usize] - self.m.pos[a as usize];
        let len2 = e.length_squared();
        let m = e.cross(n).try_normalize()?;
        let d = -m.dot(self.m.pos[a as usize]);
        let q = Q::plane(m, d, BORDER_WEIGHT * len2);
        Some((q, q))
    }

    fn init(&mut self) {
        let nv = self.m.pos.len();
        let nt = self.m.tris.len();
        for (t, tri) in self.m.tris.iter().enumerate() {
            for &v in tri {
                self.adj[v as usize].push(t as u32);
            }
        }
        // plane quadrics, by area: each triangle's on any core, then added to its corners in triangle order (the sums
        // are floating point, so the order is kept: the same cost as one thread would get, #31)
        let tri_ids: Vec<u32> = (0..nt as u32).collect();
        let planes: Vec<Option<Q>> = crate::par::map(&tri_ids, 4096, |&t| {
            let nrm = self.tri_normal(t);
            let area2 = nrm.length();
            if area2 <= 0.0 || !area2.is_finite() {
                return None;
            }
            let n = nrm / area2;
            let [a, _, _] = self.m.tris[t as usize];
            let d = -n.dot(self.m.pos[a as usize]);
            Some(Q::plane(n, d, area2 * 0.5))
        });
        for (t, q) in planes.iter().enumerate() {
            if let Some(q) = q {
                for v in self.m.tris[t] {
                    self.q[v as usize].add(q);
                }
            }
        }
        drop(planes);
        // borders: each edge once, from the lowest triangle holding it
        let mut edges: Vec<(u32, u32)> = Vec::with_capacity(nt * 3 / 2 + 8);
        for t in 0..nt as u32 {
            if t % 8192 == 0 {
                crate::deadline::poll();
            }
            let tri = self.m.tris[t as usize];
            for k in 0..3 {
                let (a, b) = (tri[k], tri[(k + 1) % 3]);
                let (n, t0, t1) = self.edge_tris(a, b);
                // adj lists are in triangle order, so t0 is the lowest
                if t0 != t {
                    continue;
                }
                edges.push((a.min(b), a.max(b)));
                if n >= 3 {
                    self.m.pinned[a as usize] = true;
                    self.m.pinned[b as usize] = true;
                } else if n == 1 {
                    if let Some((qa, qb)) = self.border_plane(t0, a, b) {
                        self.q[a as usize].add(&qa);
                        self.q[b as usize].add(&qb);
                    }
                } else if n == 2 && (self.m.class[t0 as usize] != self.m.class[t1 as usize] || self.seam(t0, t1, a, b)) {
                    for tt in [t0, t1] {
                        if let Some((qa, qb)) = self.border_plane(tt, a, b) {
                            self.q[a as usize].add(&qa);
                            self.q[b as usize].add(&qb);
                        }
                    }
                }
            }
        }
        // the cost of each edge's collapse on any core; the heap is built from them in edge order
        let costs: Vec<Option<Entry>> = crate::par::map(&edges, 4096, |&(a, b)| {
            let (cost, _) = self.best(a, b);
            cost.is_finite().then(|| Entry { cost: cost as f32, a, b, stamp: self.ver[a as usize].wrapping_add(self.ver[b as usize]) })
        });
        let entries: Vec<Entry> = costs.into_iter().flatten().collect();
        self.heap = BinaryHeap::from(entries);
        self.live = nt;
        let _ = nv;
    }

    /// cost and place of collapsing a and b into one point
    fn best(&self, a: u32, b: u32) -> (f64, DVec3) {
        let (pa, pb) = (self.m.pos[a as usize], self.m.pos[b as usize]);
        let (fa, fb) = (self.m.pinned[a as usize], self.m.pinned[b as usize]);
        let q = Q::sum(&self.q[a as usize], &self.q[b as usize]);
        if fa && fb {
            return (f64::INFINITY, pa);
        }
        // flat ground costs nothing to collapse, in any order: a hair of cost per edge length makes the short edges go first,
        // or one point swallows a whole flat side and every collapse after it walks that point's thousands of neighbours
        let tie = (q.0[0] + q.0[4] + q.0[7]) * (1e-6 * (pb - pa).length()).powi(2);
        if fa {
            return (q.eval(pa).max(0.0) + tie, pa);
        }
        if fb {
            return (q.eval(pb).max(0.0) + tie, pb);
        }
        let mid = (pa + pb) * 0.5;
        let mut best = (q.eval(pa).max(0.0), pa);
        for p in [pb, mid] {
            let c = q.eval(p).max(0.0);
            if c < best.0 {
                best = (c, p);
            }
        }
        if let Some(v) = q.optimal() {
            // an optimum far from the edge is a spike waiting to happen
            if (v - mid).length() <= (pb - pa).length() * 1.5 {
                let c = q.eval(v).max(0.0);
                if c < best.0 {
                    best = (c, v);
                }
            }
        }
        (best.0 + tie, best.1)
    }

    fn neighbours(&self, v: u32) -> Vec<u32> {
        let mut out: Vec<u32> = self.adj[v as usize].iter().filter(|&&t| !self.tdead[t as usize]).flat_map(|&t| self.m.tris[t as usize]).filter(|&u| u != v).collect();
        out.sort_unstable();
        out.dedup();
        out
    }

    /// Can a and b become one point at `p` without a pinch or a turned-over triangle?
    fn allowed(&self, a: u32, b: u32, p: DVec3) -> bool {
        let (n, t0, t1) = self.edge_tris(a, b);
        if n == 0 || n > 2 {
            return false;
        }
        // link condition: the only neighbours a and b share are the far corners of the triangles on the edge
        let (na, nb) = (self.neighbours(a), self.neighbours(b));
        // (a point with hundreds of neighbours makes every collapse near it slow, and its triangles slivers)
        if na.len() + nb.len() > MAX_VALENCE {
            return false;
        }
        let common: Vec<u32> = na.iter().copied().filter(|v| *v != b && nb.binary_search(v).is_ok()).collect();
        let mut opp: Vec<u32> = [t0, t1].iter().take(n).map(|&t| *self.m.tris[t as usize].iter().find(|&&v| v != a && v != b).unwrap()).collect();
        opp.sort_unstable();
        if common.len() != n || common != opp {
            return false;
        }
        // two border points joined by an edge that is not itself a border would pinch the border in two
        if !self.edge_constrained(a, b) && self.vertex_constrained(a) && self.vertex_constrained(b) {
            return false;
        }
        // nothing turns over
        for &v in &[a, b] {
            for &t in &self.adj[v as usize] {
                if self.tdead[t as usize] {
                    continue;
                }
                let tri = self.m.tris[t as usize];
                if tri.contains(&a) && tri.contains(&b) {
                    continue;
                }
                let old = self.tri_normal(t);
                let at = |u: u32| if u == a || u == b { p } else { self.m.pos[u as usize] };
                let new = (at(tri[1]) - at(tri[0])).cross(at(tri[2]) - at(tri[0]));
                let (lo, ln) = (old.length(), new.length());
                if lo > 1e-18 && (ln <= 1e-12 * lo || old.dot(new) < MIN_NORMAL_COS * lo * ln) {
                    return false;
                }
            }
        }
        true
    }

    fn collapse(&mut self, a: u32, b: u32, p: DVec3) {
        let stride = self.m.stride;
        // corner values at the new place, read off each old triangle's own plane
        let mut updates: Vec<(u32, usize, Vec<f32>)> = Vec::new();
        if stride > 0 {
            for &v in &[a, b] {
                if self.m.pos[v as usize] == p {
                    continue;
                }
                for &t in &self.adj[v as usize] {
                    if self.tdead[t as usize] {
                        continue;
                    }
                    let tri = self.m.tris[t as usize];
                    if tri.contains(&a) && tri.contains(&b) {
                        continue;
                    }
                    let c = corner(&tri, v).unwrap();
                    let pts = [self.m.pos[tri[0] as usize], self.m.pos[tri[1] as usize], self.m.pos[tri[2] as usize]];
                    let (a0, a1, a2) = (self.attr_at(t, 0), self.attr_at(t, 1), self.attr_at(t, 2));
                    let mut out = self.attr_at(t, c).to_vec();
                    extrapolate(pts, [a0, a1, a2], p, &mut out);
                    updates.push((t, c, out));
                }
            }
        }
        let tris_b: Vec<u32> = self.adj[b as usize].clone();
        for t in tris_b {
            if self.tdead[t as usize] {
                continue;
            }
            let tri = self.m.tris[t as usize];
            if tri.contains(&a) {
                // the triangle on the edge disappears
                self.tdead[t as usize] = true;
                self.live -= 1;
                let c = *tri.iter().find(|&&v| v != a && v != b).unwrap();
                self.adj[c as usize].retain(|&x| x != t);
                self.adj[a as usize].retain(|&x| x != t);
            } else {
                let c = corner(&tri, b).unwrap();
                self.m.tris[t as usize][c] = a;
                self.adj[a as usize].push(t);
            }
        }
        self.adj[b as usize].clear();
        for (t, c, vals) in updates {
            let i = (t as usize * 3 + c) * stride;
            self.m.attr[i..i + stride].copy_from_slice(&vals);
        }
        self.m.pos[a as usize] = p;
        let qb = self.q[b as usize];
        self.q[a as usize].add(&qb);
        self.vdead[b as usize] = true;
        self.ver[a as usize] += 1;
        self.ver[b as usize] += 1;
        for n in self.neighbours(a) {
            let (cost, _) = self.best(a, n);
            if cost.is_finite() {
                let stamp = self.ver[a as usize].wrapping_add(self.ver[n as usize]);
                self.heap.push(Entry { cost: cost as f32, a, b: n, stamp });
            }
        }
    }

    fn run(&mut self, target: usize) -> Stats {
        let mut st = Stats::default();
        let mut pops = 0u32;
        while self.live > target {
            let Some(e) = self.heap.pop() else { break };
            pops = pops.wrapping_add(1);
            if pops % 1024 == 0 {
                crate::deadline::poll();
            }
            let (mut a, mut b) = (e.a, e.b);
            if self.vdead[a as usize] || self.vdead[b as usize] || self.ver[a as usize].wrapping_add(self.ver[b as usize]) != e.stamp {
                continue;
            }
            // the survivor is the pinned one, so nothing the rest of the model holds goes away
            if self.m.pinned[b as usize] {
                std::mem::swap(&mut a, &mut b);
            }
            let (cost, p) = self.best(a, b);
            if !cost.is_finite() || !self.allowed(a, b, p) {
                continue;
            }
            // as a distance: the cost is the planes' weight times the squared distance, so over the weight it is
            // the (weighted) mean squared distance of the new point from the planes around the two old ones
            let q = Q::sum(&self.q[a as usize], &self.q[b as usize]);
            let msd = cost / (q.0[0] + q.0[4] + q.0[7]).max(1e-300);
            self.collapse(a, b, p);
            st.collapses += 1;
            st.max_cost = st.max_cost.max(msd);
        }
        st.reached = self.live <= target;
        st
    }
}

/// Barycentric coordinates of `p` against a triangle (in its plane), clamped to a sane range.
fn bary(pts: [DVec3; 3], p: DVec3) -> Option<[f64; 3]> {
    let (e1, e2, w) = (pts[1] - pts[0], pts[2] - pts[0], p - pts[0]);
    let (d00, d01, d11, d20, d21) = (e1.dot(e1), e1.dot(e2), e2.dot(e2), w.dot(e1), w.dot(e2));
    let den = d00 * d11 - d01 * d01;
    if den.abs() <= 1e-24 * (d00 * d11).max(1e-300) || !den.is_finite() {
        return None;
    }
    let v = ((d11 * d20 - d01 * d21) / den).clamp(-200.0, 200.0);
    let w = ((d00 * d21 - d01 * d20) / den).clamp(-200.0, 200.0);
    Some([1.0 - v - w, v, w])
}

/// The corner values a triangle would have at `p`, written into `out` (left alone when the triangle has no area).
fn extrapolate(pts: [DVec3; 3], at: [&[f32]; 3], p: DVec3, out: &mut [f32]) {
    if let Some(l) = bary(pts, p) {
        for (k, o) in out.iter_mut().enumerate() {
            let x = l[0] * at[0][k] as f64 + l[1] * at[1][k] as f64 + l[2] * at[2][k] as f64;
            if x.is_finite() && x.abs() < 1e6 {
                *o = x as f32;
            }
        }
    }
}

/// Cut `m` down to `target` triangles (as near as the rules above allow), in place: `tris`, `class`, `src` and `attr`
/// come out holding only the triangles that are left, over the same point numbers (the ones that went are unused).
pub fn simplify(m: &mut TriMesh, target: usize) -> Stats {
    let nv = m.pos.len();
    let nt = m.tris.len();
    let mut s = S { adj: vec![Vec::new(); nv], q: vec![Q::ZERO; nv], ver: vec![0; nv], vdead: vec![false; nv], tdead: vec![false; nt], heap: BinaryHeap::new(), live: nt, m };
    s.init();
    let st = s.run(target);
    let tdead = std::mem::take(&mut s.tdead);
    let stride = m.stride;
    let mut keep = 0usize;
    for t in 0..nt {
        if tdead[t] {
            continue;
        }
        if keep != t {
            m.tris[keep] = m.tris[t];
            m.class[keep] = m.class[t];
            m.src[keep] = m.src[t];
            if stride > 0 {
                m.attr.copy_within(t * 3 * stride..(t * 3 + 3) * stride, keep * 3 * stride);
            }
        }
        keep += 1;
    }
    m.tris.truncate(keep);
    m.class.truncate(keep);
    m.src.truncate(keep);
    m.attr.truncate(keep * 3 * stride);
    st
}

// ---------------------------------------------------------------------------------------------------------------
// back to polygons

/// One polygon of the result: corners as point numbers, and what to read the rest from.
pub struct Poly {
    pub loop_: Vec<u32>,
    /// a triangle of it, and the corner of that triangle each loop point is (for the corner values)
    pub tri: u32,
    pub corners: Vec<(u32, u8)>,
}

fn unit_normal(m: &TriMesh, t: usize) -> DVec3 {
    let [a, b, c] = m.tris[t];
    (m.pos[b as usize] - m.pos[a as usize]).cross(m.pos[c as usize] - m.pos[a as usize]).normalize_or_zero()
}

/// Join neighbouring triangles that lie in one plane (and keep one picture mapping) into polygons, wherever the joined
/// piece has one outline. `tol` is how far from the plane a point may be (metres).
pub fn merge_coplanar(m: &TriMesh, tol: f64) -> Vec<Poly> {
    let nt = m.tris.len();
    // each edge: up to two triangles, and whether more than two meet there
    let mut emap: HashMap<u64, (u32, u32, bool)> = HashMap::with_capacity(nt * 3 / 2 + 8);
    let key = |a: u32, b: u32| ((a.min(b) as u64) << 32) | a.max(b) as u64;
    for (t, tri) in m.tris.iter().enumerate() {
        for k in 0..3 {
            let e = emap.entry(key(tri[k], tri[(k + 1) % 3])).or_insert((u32::MAX, u32::MAX, false));
            if e.0 == u32::MAX {
                e.0 = t as u32;
            } else if e.1 == u32::MAX {
                e.1 = t as u32;
            } else {
                e.2 = true;
            }
        }
    }
    let normals: Vec<DVec3> = (0..nt).map(|t| unit_normal(m, t)).collect();
    let stride = m.stride;
    let attr = |t: usize, c: usize| &m.attr[(t * 3 + c) * stride..(t * 3 + c + 1) * stride];
    let mut region = vec![u32::MAX; nt];
    let mut out: Vec<Poly> = Vec::new();
    for seed in 0..nt {
        if region[seed] != u32::MAX {
            continue;
        }
        let rid = seed as u32;
        region[seed] = rid;
        let mut members = vec![seed as u32];
        let ns = normals[seed];
        let p0 = m.pos[m.tris[seed][0] as usize];
        let mut i = 0;
        while i < members.len() && ns != DVec3::ZERO {
            let t = members[i] as usize;
            i += 1;
            let tri = m.tris[t];
            for k in 0..3 {
                let (x, y) = (tri[k], tri[(k + 1) % 3]);
                let e = emap[&key(x, y)];
                if e.2 {
                    continue;
                }
                let nb = if e.0 as usize == t { e.1 } else { e.0 };
                if nb == u32::MAX || region[nb as usize] != u32::MAX || m.class[nb as usize] != m.class[t] {
                    continue;
                }
                let nbt = m.tris[nb as usize];
                if normals[nb as usize].dot(ns) < 1.0 - 1e-8 || nbt.iter().any(|&v| (m.pos[v as usize] - p0).dot(ns).abs() > tol) {
                    continue;
                }
                if stride > 0 {
                    // the same mapping across the edge: equal at both ends, and the far corner on the neighbour's plane
                    let opp = nbt.iter().position(|&v| v != x && v != y).unwrap();
                    let same = [x, y].iter().all(|&v| {
                        let (c0, c1) = (corner(&tri, v).unwrap(), corner(&nbt, v).unwrap());
                        attr(t, c0).iter().zip(attr(nb as usize, c1)).all(|(p, q)| (p - q).abs() <= ATTR_EPS)
                    });
                    if !same {
                        continue;
                    }
                    let pts = [m.pos[tri[0] as usize], m.pos[tri[1] as usize], m.pos[tri[2] as usize]];
                    let mut got = attr(nb as usize, opp).to_vec();
                    extrapolate(pts, [attr(t, 0), attr(t, 1), attr(t, 2)], m.pos[nbt[opp] as usize], &mut got);
                    if got.iter().zip(attr(nb as usize, opp)).any(|(p, q)| (p - q).abs() > 1e-4) {
                        continue;
                    }
                }
                region[nb as usize] = rid;
                members.push(nb);
            }
        }
        // the outline: directed edges whose neighbour is outside the region
        let mut next: HashMap<u32, (u32, u32, u8)> = HashMap::new();
        let mut ok = true;
        'edges: for &t in &members {
            let tri = m.tris[t as usize];
            for k in 0..3 {
                let (x, y) = (tri[k], tri[(k + 1) % 3]);
                let e = emap[&key(x, y)];
                let nb = if e.0 == t { e.1 } else { e.0 };
                if nb != u32::MAX && region[nb as usize] == rid && !e.2 {
                    continue;
                }
                if next.insert(x, (y, t, k as u8)).is_some() {
                    ok = false;
                    break 'edges;
                }
            }
        }
        if ok && !next.is_empty() {
            let start = *next.keys().min().unwrap();
            let mut loop_ = vec![start];
            let mut corners = vec![(next[&start].1, next[&start].2)];
            let mut cur = next[&start].0;
            while cur != start && loop_.len() <= next.len() {
                loop_.push(cur);
                let n = next[&cur];
                corners.push((n.1, n.2));
                cur = n.0;
            }
            if cur == start && loop_.len() == next.len() && loop_.len() >= 3 {
                out.push(Poly { loop_, tri: seed as u32, corners: corners.into_iter().map(|(t, k)| (t, k)).collect() });
                continue;
            }
        }
        // not one clean outline: its triangles stand alone
        for &t in &members {
            let tri = m.tris[t as usize];
            out.push(Poly { loop_: tri.to_vec(), tri: t, corners: vec![(t, 0), (t, 1), (t, 2)] });
        }
        // members now belong to no region, so a neighbour never counts them as joined
        for &t in &members {
            region[t as usize] = u32::MAX - 1;
        }
    }
    out
}

// ---------------------------------------------------------------------------------------------------------------
// the model

/// How much to keep.
#[derive(Clone, Copy, Debug)]
pub enum Target {
    /// a fraction of the triangles (0.05 = one in twenty)
    Ratio(f64),
    /// a triangle count for everything selected together
    Triangles(usize),
}

#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Report {
    pub triangles_before: usize,
    pub triangles_after: usize,
    pub faces_before: usize,
    pub faces_after: usize,
    /// meshes simplified (one per group or component definition, or per set of faces)
    pub pieces: usize,
    /// component definitions simplified (each once, however many placements use it)
    pub definitions: Vec<Id>,
    /// the largest error of a collapse made, as a distance in metres: how far the new point sat from the planes around the
    /// two it replaced (root mean square). The shape's own distance from the original is measured by `shapecheck`.
    pub max_error: f64,
    /// what was left alone, and why
    pub skipped: Vec<String>,
    #[serde(skip)]
    removed: usize,
}

/// Triangles a face comes to: the corners less two, and two more for every hole.
fn face_tris(f: &Face) -> usize {
    let corners = f.outer.len() + f.holes.iter().map(Vec::len).sum::<usize>();
    (corners + 2 * f.holes.len()).saturating_sub(2)
}

const COS_SOFT: f64 = 0.819_152_044_288_991_8; // cos 35 degrees, as the importers soften

impl Model {
    /// Triangles in these faces.
    pub fn triangles_of(&self, faces: &[Id]) -> usize {
        faces.iter().filter_map(|f| self.faces.get(f)).map(face_tris).sum()
    }

    /// The faces to simplify, by piece: one piece per group (nested groups are separate pieces), or the loose faces
    /// named. Component definitions come in `defs`, each once.
    fn decimate_targets(&self, ids: &[Id], report: &mut Report) -> Result<(Vec<(Option<Id>, Vec<Id>)>, BTreeSet<Id>)> {
        let mut groups: BTreeSet<Id> = BTreeSet::new();
        let mut loose: BTreeMap<Option<Id>, Vec<Id>> = BTreeMap::new();
        let mut defs: BTreeSet<Id> = BTreeSet::new();
        let mut loose_ids: Vec<Id> = Vec::new();
        for &id in ids {
            if self.groups.contains_key(&id) {
                groups.extend(self.subtree(id));
            } else if let Some(i) = self.instances.get(&id) {
                defs.insert(i.def);
            } else if self.faces.contains_key(&id) {
                loose_ids.push(id);
            } else if !self.edges.contains_key(&id) && self.definitions.contains_key(&id) {
                defs.insert(id);
            } else {
                bail!("{id} is not a group, component, placed component or face");
            }
        }
        // (a face named with its own group is simplified with the group)
        for id in loose_ids {
            let g = self.faces[&id].group;
            if !g.is_some_and(|g| groups.contains(&g)) {
                loose.entry(g).or_default().push(id);
            }
        }
        let mut pieces: Vec<(Option<Id>, Vec<Id>)> = Vec::new();
        if !groups.is_empty() {
            let mut by: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
            for (&fid, f) in &self.faces {
                if let Some(g) = f.group.filter(|g| groups.contains(g)) {
                    by.entry(g).or_default().push(fid);
                }
            }
            for (g, faces) in by {
                if let Some(who) = self.locked_by(Some(g)) {
                    report.skipped.push(format!("group {g} is locked ({who})"));
                } else if self.groups[&g].recipe.is_some() {
                    report.skipped.push(format!("group {g} was made by a building tool (wall, stairs, roof or column): simplifying it would break its settings"));
                } else if self.cages.contains_key(&g) {
                    report.skipped.push(format!("group {g} is a subdivision object: change its cage instead"));
                } else {
                    pieces.push((Some(g), faces));
                }
            }
        }
        for (g, faces) in loose {
            if let Some(who) = self.locked_by(g) {
                report.skipped.push(format!("faces in a locked group ({who}) were left alone"));
            } else if g.is_some_and(|g| self.groups.get(&g).is_some_and(|x| x.recipe.is_some())) || g.is_some_and(|g| self.cages.contains_key(&g)) {
                report.skipped.push("faces of a building-tool group or a subdivision object were left alone".into());
            } else {
                pieces.push((g, faces));
            }
        }
        Ok((pieces, defs))
    }

    pub(crate) fn decimate_definitions(&self, ids: &[Id]) -> Result<BTreeSet<Id>> {
        Ok(self.decimate_targets(ids, &mut Report::default())?.1)
    }

    /// Cut the selection's triangles to `target`, keeping its shape. `ids`: groups (with what is nested in them), faces,
    /// placed components or component definitions (each definition once, so every placement shares the result).
    /// `dry_run` only counts. Faces come back as polygons, flat neighbours joined.
    pub fn decimate(&mut self, ids: &[Id], target: Target, dry_run: bool) -> Result<Report> {
        match target {
            Target::Ratio(r) if !(r > 0.0 && r <= 1.0) => bail!("ratio is more than 0 and at most 1 (0.05 keeps one triangle in twenty)"),
            Target::Triangles(0) => bail!("triangles must be at least 1"),
            _ => {}
        }
        if ids.is_empty() {
            bail!("say what to simplify: ids of groups, components or faces");
        }
        // count first, so a triangle count can be shared out
        let mut seen_defs = BTreeSet::new();
        let total = self.decimate_count(ids, &mut seen_defs)?;
        let ratio = match target {
            Target::Ratio(r) => r,
            Target::Triangles(n) => (n as f64 / total.max(1) as f64).min(1.0),
        };
        let mut report = Report { triangles_before: total, ..Default::default() };
        let mut done = BTreeSet::new();
        self.decimate_into(ids, ratio, dry_run, &mut report, &mut done)?;
        report.triangles_after = if dry_run { ((total as f64 * ratio).ceil() as usize).max(1).min(total) } else { total - report.removed };
        Ok(report)
    }

    /// Triangles that `decimate` would work on (a definition once, the ones its placements use too).
    fn decimate_count(&self, ids: &[Id], seen: &mut BTreeSet<Id>) -> Result<usize> {
        let mut scratch = Report::default();
        let (pieces, defs) = self.decimate_targets(ids, &mut scratch)?;
        let mut n: usize = pieces.iter().map(|(_, f)| self.triangles_of(f)).sum();
        for d in defs {
            n += self.definition_tris(d, seen);
        }
        Ok(n)
    }

    fn definition_tris(&self, d: Id, seen: &mut BTreeSet<Id>) -> usize {
        let Some(def) = self.definitions.get(&d) else { return 0 };
        if !seen.insert(d) {
            return 0;
        }
        let faces: Vec<Id> = def.model.faces.keys().copied().collect();
        def.model.triangles_of(&faces) + def.model.instances.values().map(|i| self.definition_tris(i.def, seen)).sum::<usize>()
    }

    fn decimate_into(&mut self, ids: &[Id], ratio: f64, dry_run: bool, report: &mut Report, done: &mut BTreeSet<Id>) -> Result<()> {
        let (pieces, defs) = self.decimate_targets(ids, report)?;
        for (group, faces) in pieces {
            if dry_run {
                continue;
            }
            self.decimate_piece(group, &faces, ratio, report)?;
        }
        for d in defs {
            self.decimate_definition(d, ratio, dry_run, report, done)?;
        }
        Ok(())
    }

    fn decimate_definition(&mut self, d: Id, ratio: f64, dry_run: bool, report: &mut Report, done: &mut BTreeSet<Id>) -> Result<()> {
        if !done.insert(d) {
            return Ok(());
        }
        // the placements inside it point at definitions of this model: those go too
        let inner_defs: Vec<Id> = {
            let Some(def) = self.definitions.get(&d) else { bail!("{d} is not a group, component, placed component or face") };
            def.model.instances.values().map(|i| i.def).collect()
        };
        if !dry_run {
            let def = self.definitions.get_mut(&d).unwrap();
            let inner = std::sync::Arc::make_mut(&mut def.model);
            let all: Vec<Id> = inner.faces.keys().copied().collect();
            let mut by: BTreeMap<Option<Id>, Vec<Id>> = BTreeMap::new();
            for f in all {
                by.entry(inner.faces[&f].group).or_default().push(f);
            }
            let before = report.pieces;
            for (g, faces) in by {
                if inner.locked_by(g).is_some() {
                    continue;
                }
                inner.decimate_piece(g, &faces, ratio, report)?;
            }
            if report.pieces > before {
                report.definitions.push(d);
            }
        }
        for dd in inner_defs {
            self.decimate_definition(dd, ratio, dry_run, report, done)?;
        }
        Ok(())
    }

    /// One mesh: the faces `faces` (all in `group`).
    fn decimate_piece(&mut self, group: Option<Id>, faces: &[Id], ratio: f64, report: &mut Report) -> Result<()> {
        let mut faces: Vec<Id> = faces.iter().copied().filter(|f| self.faces.contains_key(f)).collect();
        faces.sort_unstable();
        faces.dedup();
        let faces = &faces[..];
        // ---- gather: triangles over local point numbers
        let mut idx: HashMap<Id, u32> = HashMap::new();
        let mut vids: Vec<Id> = Vec::new();
        let mut m = TriMesh::default();
        let mut classes: HashMap<(Option<String>, bool, u8, Id), u32> = HashMap::new();
        let mut class_info: Vec<(Option<String>, bool, u8)> = Vec::new();
        let mut src_tex: Vec<Option<(crate::model::TexPlace, DVec3)>> = Vec::new();
        let mut done_faces: Vec<Id> = Vec::new();
        // what a face is, for its triangles
        let any_uv = faces.iter().any(|f| self.faces[f].uv.as_ref().is_some_and(|u| u.fits(&self.faces[f]) && u.sane()));
        let any_uv2 = faces.iter().any(|f| self.faces[f].uv2.as_ref().is_some_and(|u| u.fits(&self.faces[f]) && u.sane()));
        let any_vcol = faces.iter().any(|f| self.faces[f].vcol.as_ref().is_some_and(|u| u.fits(&self.faces[f]) && u.sane()));
        let stride = if any_uv { 2 } else { 0 } + if any_uv2 { 2 } else { 0 } + if any_vcol { 4 } else { 0 };
        m.stride = stride;
        let mut triangles_in = 0usize;
        // each face's triangles and corner values on any core; merged below in face order, so the numbering is the same on any
        // thread count
        let lanes = Lanes { uv: any_uv, uv2: any_uv2, vcol: any_vcol, stride };
        for batch in faces.chunks(GATHER_BATCH) {
            let gathered: Vec<Option<FaceGather>> = crate::par::map(batch, GATHER_CHUNK, |fid| self.gather_face(*fid, &lanes));
            for (&fid, g) in batch.iter().zip(gathered) {
                crate::deadline::poll();
                let Some(g) = g else { continue };
                let f = &self.faces[&fid];
                let next = classes.len() as u32;
                let class = *classes.entry((f.material.clone(), f.hidden, g.flags, g.own)).or_insert(next);
                if class == next {
                    class_info.push((f.material.clone(), f.hidden, g.flags));
                }
                let srcn = done_faces.len() as u32;
                done_faces.push(fid);
                src_tex.push(f.tex.clone().map(|t| (t, g.normal)));
                for t in g.local {
                    let mut tri = [0u32; 3];
                    for (j, &k) in t.iter().enumerate() {
                        let vid = g.ring[k];
                        tri[j] = *idx.entry(vid).or_insert_with(|| {
                            vids.push(vid);
                            m.pos.push(g.pts[k]);
                            (vids.len() - 1) as u32
                        });
                    }
                    m.tris.push(tri);
                    m.class.push(class);
                    m.src.push(srcn);
                    for &k in &t {
                        m.attr.extend_from_slice(&g.attr[k * stride..(k + 1) * stride]);
                    }
                    triangles_in += 1;
                }
            }
        }
        if triangles_in < MIN_TRIANGLES {
            if triangles_in > 0 {
                report.skipped.push(format!("{triangles_in} triangles are too few to simplify"));
            }
            return Ok(());
        }
        let target = ((triangles_in as f64 * ratio).ceil() as usize).max(4);
        if target >= triangles_in {
            return Ok(());
        }
        // ---- what the rest of the model holds
        let in_set: HashSet<Id> = done_faces.iter().copied().collect();
        m.pinned = vec![false; vids.len()];
        let mut external: HashSet<(Id, Id)> = HashSet::new();
        let ekey = |a: Id, b: Id| (a.min(b), a.max(b));
        for (fid, f) in &self.faces {
            if in_set.contains(fid) {
                continue;
            }
            for l in f.loops() {
                for i in 0..l.len() {
                    let (a, b) = (l[i], l[(i + 1) % l.len()]);
                    let (ia, ib) = (idx.get(&a), idx.get(&b));
                    if let Some(&i) = ia {
                        m.pinned[i as usize] = true;
                    }
                    if ia.is_some() && ib.is_some() {
                        external.insert(ekey(a, b));
                    }
                }
            }
        }
        // the edges around the gathered faces, and which edges of the model are among them: the lookups on any core, the sets
        // filled in order
        let loop_keys: HashSet<(Id, Id)> = crate::par::map_chunks(&done_faces, EDGE_CHUNK, |_, fs| {
            let mut keys = Vec::new();
            for fid in fs {
                for l in self.faces[fid].loops() {
                    keys.extend((0..l.len()).map(|i| ekey(l[i], l[(i + 1) % l.len()])));
                }
            }
            keys
        })
        .into_iter()
        .flatten()
        .collect();
        let edge_list: Vec<(&Id, &Edge)> = self.edges.iter().collect();
        let mut old_edges: HashMap<(Id, Id), Id> = HashMap::new();
        for (kept, pinned) in crate::par::map_chunks(&edge_list, EDGE_CHUNK, |_, es| {
            let (mut kept, mut pinned) = (Vec::new(), Vec::new());
            for &(&eid, e) in es {
                let (ia, ib) = (idx.get(&e.a), idx.get(&e.b));
                if ia.is_none() && ib.is_none() {
                    continue;
                }
                if loop_keys.contains(&ekey(e.a, e.b)) {
                    kept.push((ekey(e.a, e.b), eid));
                } else {
                    // a loose line, or one that leaves the mesh: its points stay
                    pinned.extend([ia, ib].into_iter().flatten().copied());
                }
            }
            (kept, pinned)
        }) {
            old_edges.extend(kept);
            for i in pinned {
                m.pinned[i as usize] = true;
            }
        }
        // ---- simplify
        let st = simplify(&mut m, target);
        report.max_error = report.max_error.max(st.max_cost.sqrt());
        // ---- polygons
        let diag = {
            let (mut lo, mut hi) = (DVec3::splat(f64::MAX), DVec3::splat(f64::MIN));
            for p in &m.pos {
                lo = lo.min(*p);
                hi = hi.max(*p);
            }
            (hi - lo).length()
        };
        let polys = merge_coplanar(&m, (diag * 1e-6).min(5e-6));
        // ---- put it in the model
        let used: HashSet<u32> = m.tris.iter().flatten().copied().collect();
        // (one pass over each map: a map of millions, cut one key at a time, is slow)
        if in_set.len() > 4096 {
            self.faces.retain(|k, _| !in_set.contains(k));
        } else {
            for f in &done_faces {
                self.faces.remove(f);
            }
        }
        let mut gone: HashSet<Id> = HashSet::new();
        for (i, &vid) in vids.iter().enumerate() {
            if used.contains(&(i as u32)) {
                if let Some(v) = self.vertices.get_mut(&vid) {
                    v.p = m.pos[i];
                }
            } else if !m.pinned[i] {
                gone.insert(vid);
            }
        }
        if gone.len() > 4096 {
            self.vertices.retain(|k, _| !gone.contains(k));
        } else {
            for v in &gone {
                self.vertices.remove(v);
            }
        }
        let mut actual = 0usize;
        let mut reused: HashSet<Id> = HashSet::new();
        // edge -> (its id, made now, the normal of the first face on it)
        let mut users: HashMap<(Id, Id), (Id, bool, DVec3)> = HashMap::new();
        let lanes_uv = if any_uv { Some(0) } else { None };
        let lanes_uv2 = if any_uv2 { Some(if any_uv { 2 } else { 0 }) } else { None };
        let lanes_vcol = if any_vcol { Some((if any_uv { 2 } else { 0 }) + if any_uv2 { 2 } else { 0 }) } else { None };
        // each polygon's points, normal and the triangles the viewport will draw for it, on any core; the faces are made in order
        let shapes: Vec<(Vec<Id>, DVec3, usize)> = crate::par::map(&polys, SHAPE_CHUNK, |poly| {
            let ids: Vec<Id> = poly.loop_.iter().map(|&i| vids[i as usize]).collect();
            let pts: Vec<DVec3> = ids.iter().map(|v| self.vertices[v].p).collect();
            let n = crate::geom::newell(&pts).normalize_or_zero();
            // what the viewport will draw for it (a side with points along its edges is cut at each)
            let drawn = if ids.len() == 3 { 1 } else { crate::geom::triangulate(&pts, &[], n).len() };
            (ids, n, drawn)
        });
        for (poly, (ids, n, drawn)) in polys.iter().zip(shapes) {
            let (material, hidden, flags) = class_info[m.class[poly.tri as usize] as usize].clone();
            let tex = src_tex[m.src[poly.tri as usize] as usize].as_ref().filter(|(_, on)| on.dot(n) > 0.9998).map(|(t, _)| t.clone());
            let at = |c: &(u32, u8)| &m.attr[(c.0 as usize * 3 + c.1 as usize) * stride..(c.0 as usize * 3 + c.1 as usize + 1) * stride];
            let two = |off: usize| -> Vec<[f32; 2]> { poly.corners.iter().map(|c| [at(c)[off], at(c)[off + 1]]).collect() };
            let uv = lanes_uv.filter(|_| flags & 1 != 0).map(|o| FaceUv { outer: two(o), holes: vec![] });
            let uv2 = lanes_uv2.filter(|_| flags & 2 != 0).map(|o| FaceUv { outer: two(o), holes: vec![] });
            let vcol = lanes_vcol.filter(|_| flags & 4 != 0).map(|o| FaceColors { outer: poly.corners.iter().map(|c| [at(c)[o], at(c)[o + 1], at(c)[o + 2], at(c)[o + 3]].map(|x| x.clamp(0.0, 1.0))).collect(), holes: vec![] });
            actual += drawn;
            let face = Face { outer: ids.clone(), holes: vec![], material, back_material: None, group, hidden, tex, uv, vcol, uv2 };
            let fid = self.new_id();
            self.faces.insert(fid, face);
            for i in 0..ids.len() {
                let (a, b) = (ids[i], ids[(i + 1) % ids.len()]);
                let key = ekey(a, b);
                if let Some(u) = users.get_mut(&key) {
                    if u.1 && u.2.dot(n).abs() > COS_SOFT {
                        if let Some(e) = self.edges.get_mut(&u.0) {
                            e.soft = true;
                        }
                    }
                    u.1 = false;
                    continue;
                }
                let (eid, made) = match old_edges.get(&key) {
                    Some(&e) => {
                        reused.insert(e);
                        (e, false)
                    }
                    None => {
                        let e = self.new_id();
                        self.edges.insert(e, Edge { a, b, group, ..Default::default() });
                        (e, true)
                    }
                };
                users.insert(key, (eid, made, n));
            }
        }
        let dead: HashSet<Id> = old_edges.iter().filter(|(key, eid)| !reused.contains(*eid) && !external.contains(*key)).map(|(_, e)| *e).collect();
        if dead.len() > 4096 {
            self.edges.retain(|k, _| !dead.contains(k));
        } else {
            for e in &dead {
                self.edges.remove(e);
            }
        }
        report.pieces += 1;
        report.faces_before += done_faces.len();
        report.faces_after += polys.len();
        report.removed += triangles_in.saturating_sub(actual);
        Ok(())
    }
}

/// Result polygons shaped per piece of work.
const SHAPE_CHUNK: usize = 2048;
/// Edges looked up per piece of work.
const EDGE_CHUNK: usize = 8192;
/// Faces gathered before they are merged into the mesh (what is held at once, not what is worked on at once).
const GATHER_BATCH: usize = 1 << 16;
/// Faces gathered per piece of work (a face is a few microseconds; the piece must be worth a thread's start).
const GATHER_CHUNK: usize = 2048;

/// Which per-corner values the mesh being gathered carries, and how many numbers a corner holds.
struct Lanes {
    uv: bool,
    uv2: bool,
    vcol: bool,
    stride: usize,
}

/// What one face contributes to the mesh: read only from the model, so any core can work it out.
struct FaceGather {
    ring: Vec<Id>,
    pts: Vec<DVec3>,
    /// triangles, as indices into `ring`
    local: Vec<[usize; 3]>,
    /// which of uv, uv2 and vertex colours it has (bits 0, 1, 2)
    flags: u8,
    /// the face's own id when it has a painted-through texture, else 0 (a class of its own)
    own: Id,
    /// the face's normal, for the painted-through texture
    normal: DVec3,
    /// each ring corner's values, `stride` numbers each
    attr: Vec<f32>,
}

/// The value at ring position `k` of per-corner data kept as an outer ring and hole rings.
fn ring_value<T: Copy>(outer: &[T], holes: &[Vec<T>], k: usize) -> Option<T> {
    if k < outer.len() {
        return outer.get(k).copied();
    }
    let mut at = k - outer.len();
    for r in holes {
        if at < r.len() {
            return Some(r[at]);
        }
        at -= r.len();
    }
    None
}

impl Model {
    /// The triangles and corner values of one face, or None when it cannot be triangulated (it is left as it is).
    fn gather_face(&self, fid: Id, lanes: &Lanes) -> Option<FaceGather> {
        let f = &self.faces[&fid];
        let ring: Vec<Id> = f.outer.iter().chain(f.holes.iter().flatten()).copied().collect();
        let pts: Vec<DVec3> = ring.iter().map(|v| self.vertices[v].p).collect();
        let normal = crate::geom::newell(&pts[..f.outer.len()]);
        let local: Vec<[usize; 3]> = if f.holes.is_empty() && f.outer.len() == 3 {
            vec![[0, 1, 2]]
        } else {
            if normal == DVec3::ZERO {
                return None;
            }
            let (u, v) = crate::geom::basis(normal);
            let flat: Vec<f64> = crate::geom::to2d(&pts, u, v).iter().flat_map(|p| [p.x, p.y]).collect();
            if flat.iter().any(|x| !x.is_finite()) {
                return None;
            }
            let mut at = f.outer.len();
            let holes: Vec<usize> = f
                .holes
                .iter()
                .map(|h| {
                    let s = at;
                    at += h.len();
                    s
                })
                .collect();
            let Ok(Ok(t)) = std::panic::catch_unwind(|| earcutr::earcut(&flat, &holes, 2)) else { return None };
            t.chunks_exact(3)
                .map(|c| {
                    let (a, b, d) = (pts[c[0]], pts[c[1]], pts[c[2]]);
                    if (b - a).cross(d - a).dot(normal) < 0.0 { [c[0], c[2], c[1]] } else { [c[0], c[1], c[2]] }
                })
                .collect()
        };
        if local.is_empty() || local.iter().any(|t| t[0] == t[1] || t[1] == t[2] || t[0] == t[2] || ring[t[0]] == ring[t[1]] || ring[t[1]] == ring[t[2]] || ring[t[0]] == ring[t[2]]) {
            return None;
        }
        let flags = (f.uv.as_ref().is_some_and(|u| u.fits(f) && u.sane()) as u8) | ((f.uv2.as_ref().is_some_and(|u| u.fits(f) && u.sane()) as u8) << 1) | ((f.vcol.as_ref().is_some_and(|u| u.fits(f) && u.sane()) as u8) << 2);
        let mut attr = Vec::with_capacity(ring.len() * lanes.stride);
        if lanes.stride > 0 {
            for k in 0..ring.len() {
                let mut pair = |on: bool, values: Option<[f32; 2]>| {
                    if on {
                        attr.extend(values.unwrap_or([0.0, 0.0]));
                    }
                };
                pair(lanes.uv, f.uv.as_ref().and_then(|u| ring_value(&u.outer, &u.holes, k)));
                pair(lanes.uv2, f.uv2.as_ref().and_then(|u| ring_value(&u.outer, &u.holes, k)));
                if lanes.vcol {
                    attr.extend(f.vcol.as_ref().and_then(|c| ring_value(&c.outer, &c.holes, k)).unwrap_or([1.0; 4]));
                }
            }
        }
        Some(FaceGather { ring, pts, local, flags, own: if f.tex.is_some() { fid } else { 0 }, normal: normal.normalize_or_zero(), attr })
    }
}
