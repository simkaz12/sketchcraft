//! Small geometry helpers: plane normals, 2D projection, point-in-polygon,
//! triangulation. Units are meters, Z is up.

use glam::{DVec2, DVec3};

/// Unnormalized Newell normal: direction follows the right-hand rule around
/// the loop, length is twice the loop's area.
pub fn newell_raw(pts: &[DVec3]) -> DVec3 {
    let mut n = DVec3::ZERO;
    for i in 0..pts.len() {
        let a = pts[i];
        let b = pts[(i + 1) % pts.len()];
        n.x += (a.y - b.y) * (a.z + b.z);
        n.y += (a.z - b.z) * (a.x + b.x);
        n.z += (a.x - b.x) * (a.y + b.y);
    }
    n
}

pub fn newell(pts: &[DVec3]) -> DVec3 {
    newell_raw(pts).normalize_or_zero()
}

pub fn area(pts: &[DVec3]) -> f64 {
    newell_raw(pts).length() * 0.5
}

pub fn centroid(pts: &[DVec3]) -> DVec3 {
    pts.iter().copied().sum::<DVec3>() / pts.len().max(1) as f64
}

/// Right-handed in-plane axes (u, v) for a unit normal: u x v = n.
/// Projecting with these keeps a loop that is CCW about n CCW in 2D.
pub fn basis(n: DVec3) -> (DVec3, DVec3) {
    let u = if n.z.abs() < 0.9 { DVec3::Z.cross(n) } else { DVec3::X.cross(n) }.normalize();
    (u, n.cross(u))
}

pub fn to2d(pts: &[DVec3], u: DVec3, v: DVec3) -> Vec<DVec2> {
    pts.iter().map(|p| DVec2::new(p.dot(u), p.dot(v))).collect()
}

/// Even-odd ray cast. Points on the boundary count as outside (good enough
/// for "is this new loop strictly inside that face").
pub fn inside(p: DVec2, poly: &[DVec2]) -> bool {
    let mut c = false;
    let n = poly.len();
    let mut j = n - 1;
    for i in 0..n {
        let (a, b) = (poly[i], poly[j]);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            c = !c;
        }
        j = i;
    }
    c && !on_boundary(p, poly)
}

pub fn inside_or_on(p: DVec2, poly: &[DVec2]) -> bool {
    inside(p, poly) || on_boundary(p, poly)
}

/// Shoelace area: positive when the 2D loop is counter-clockwise.
pub fn signed_area(poly: &[DVec2]) -> f64 {
    let n = poly.len();
    (0..n).map(|i| poly[i].perp_dot(poly[(i + 1) % n])).sum::<f64>() * 0.5
}

pub fn on_boundary(p: DVec2, poly: &[DVec2]) -> bool {
    let n = poly.len();
    (0..n).any(|i| {
        let (a, b) = (poly[i], poly[(i + 1) % n]);
        let ab = b - a;
        let t = ((p - a).dot(ab) / ab.length_squared()).clamp(0.0, 1.0);
        (a + ab * t).distance(p) < 1e-7
    })
}

/// Triangulate a planar polygon with holes. Triangles come out wound
/// counter-clockwise about `n` (so their normals agree with the face).
pub fn triangulate(outer: &[DVec3], holes: &[Vec<DVec3>], n: DVec3) -> Vec<[DVec3; 3]> {
    // a triangle is already triangulated (most of a scan or a terrain): no need for the general triangulator
    if holes.is_empty() && outer.len() == 3 {
        let (a, b, c) = (outer[0], outer[1], outer[2]);
        return vec![if (b - a).cross(c - a).dot(n) < 0.0 { [a, c, b] } else { [a, b, c] }];
    }
    // a ring with thousands of points on straight runs (a wall with a point every few millimetres) makes the triangulator
    // quadratic: the points that only continue a straight line are left out of such a face
    if outer.len() + holes.iter().map(Vec::len).sum::<usize>() > MAX_T_JUNCTION_POINTS {
        let o = drop_flat(outer);
        let hs: Vec<Vec<DVec3>> = holes.iter().map(|h| drop_flat(h)).filter(|h| h.len() >= 3).collect();
        if o.len() < 3 {
            return Vec::new();
        }
        if o.len() < outer.len() || hs.len() != holes.len() || hs.iter().zip(holes).any(|(a, b)| a.len() < b.len()) {
            return triangulate(&o, &hs, n);
        }
    }
    let (u, v) = basis(n);
    let mut all: Vec<DVec3> = outer.to_vec();
    let mut hole_idx = Vec::new();
    for h in holes {
        hole_idx.push(all.len());
        all.extend_from_slice(h);
    }
    // the points that only continue a straight line add nothing to the triangles (the triangulator takes them out itself,
    // slowly when there are thousands): a long ring is handed over without them, and the pass below puts them back
    let mut cut: Vec<DVec3> = Vec::new();
    let mut cut_holes: Vec<usize> = Vec::new();
    if all.len() > LONG_RING_POINTS {
        let o = drop_flat(outer);
        let hs: Vec<Vec<DVec3>> = holes.iter().map(|h| drop_flat(h)).collect();
        if o.len() >= 3 && hs.iter().all(|h| h.len() >= 3) {
            cut = o;
            for h in &hs {
                cut_holes.push(cut.len());
                cut.extend_from_slice(h);
            }
        }
    }
    let (pts, hole_at) = if cut.is_empty() { (&all, &hole_idx) } else { (&cut, &cut_holes) };
    let flat: Vec<f64> = to2d(pts, u, v).iter().flat_map(|p| [p.x, p.y]).collect();
    // a loop that has collapsed (a placement scaled to nothing, points on one line) can make the triangulator give up with a
    // panic inside it: such a face has no area to draw, so it comes out empty rather than taking the whole drawing down
    if flat.iter().any(|x| !x.is_finite()) {
        return Vec::new();
    }
    let idx = match std::panic::catch_unwind(|| earcutr::earcut(&flat, hole_at, 2)) {
        Ok(Ok(i)) => i,
        _ => return Vec::new(),
    };
    let tris: Vec<[DVec3; 3]> = idx
        .chunks_exact(3)
        .map(|t| {
            let (a, b, c) = (pts[t[0]], pts[t[1]], pts[t[2]]);
            if (b - a).cross(c - a).dot(n) < 0.0 { [a, c, b] } else { [a, b, c] }
        })
        .collect();
    // earcut bridges holes and drops collinear points without caring that a bridge edge can pass straight through other
    // vertices of the same face: those would be T-junctions, so only a face with holes or a flat ring point needs the pass
    if holes.is_empty() && !has_flat_vertex(outer) {
        return tris;
    }
    split_t_junctions(tris, &all, u, v)
}

/// `fill` works out the rings of at most this many edges itself (each pair of them is looked at).
const MAX_FILL_EDGES: usize = 800;
/// An outline of more edges than this is looked at for crossings before it is given to the triangulator.
const LONG_FILL: usize = 150;
/// ... and at most this many times that they start, end and cross: a scribble that crosses itself more is left to the triangulator.
const MAX_FILL_HEIGHTS: usize = 20_000;

/// How much work the tangled outlines of one cut may take together; the ones after that are left to the triangulator.
pub struct FillBudget {
    heights: usize,
    /// edges looked at, height by height
    looks: usize,
}

impl Default for FillBudget {
    fn default() -> Self {
        FillBudget { heights: 100_000, looks: 40_000_000 }
    }
}

/// The triangles of a cut surface: what lies inside an odd number of the rings. A cut's outline can touch or cross itself
/// (a door skin running into its frame, a stud wrapped in its board), which the triangulator doesn't take: it answers with
/// triangles across the room (#942). When its triangles don't add up to the area the rings enclose, the surface is cut
/// into level strips instead.
pub fn fill(outer: &[DVec3], holes: &[Vec<DVec3>], n: DVec3, left: &mut FillBudget) -> Vec<[DVec3; 3]> {
    let edges = outer.len() + holes.iter().map(Vec::len).sum::<usize>();
    if edges > LONG_FILL {
        // the triangulator takes its time over a long outline that crosses itself, and gets it wrong
        if left.looks == 0 {
            return vec![];
        }
        if edges <= MAX_FILL_EDGES && crosses_itself(outer, holes, n) {
            return fill_strips(outer, holes, n, left).unwrap_or_default();
        }
    }
    let tris = triangulate(outer, holes, n);
    let drawn: f64 = tris.iter().map(|[a, b, c]| (*b - *a).cross(*c - *a).length() / 2.0).sum();
    let ringed = area(outer) - holes.iter().map(|h| area(h)).sum::<f64>();
    if (drawn - ringed).abs() <= 1e-3 * ringed.abs() + 1e-9 {
        return tris;
    }
    left.looks = left.looks.saturating_sub(20 * edges * edges);
    if edges > MAX_FILL_EDGES {
        return tris;
    }
    fill_strips(outer, holes, n, left).unwrap_or(tris)
}

/// Does an edge of the rings cross another one (touching at a corner is not crossing)?
fn crosses_itself(outer: &[DVec3], holes: &[Vec<DVec3>], n: DVec3) -> bool {
    let (u, v) = basis(n);
    let mut edges: Vec<[DVec2; 2]> = Vec::new();
    for ring in std::iter::once(outer).chain(holes.iter().map(Vec::as_slice)) {
        let flat: Vec<DVec2> = ring.iter().map(|p| DVec2::new((*p - outer[0]).dot(u), (*p - outer[0]).dot(v))).collect();
        edges.extend((0..flat.len()).map(|i| [flat[i], flat[(i + 1) % flat.len()]]));
    }
    let side = |a: DVec2, b: DVec2, p: DVec2| (b - a).perp_dot(p - a);
    edges.iter().enumerate().any(|(i, &[a, b])| {
        crate::deadline::poll();
        edges[i + 1..].iter().any(|&[c, d]| side(a, b, c) * side(a, b, d) < 0.0 && side(c, d, a) * side(c, d, b) < 0.0)
    })
}

/// The even-odd surface of the rings as strips between the heights where an edge starts, ends or meets another.
fn fill_strips(outer: &[DVec3], holes: &[Vec<DVec3>], n: DVec3, left: &mut FillBudget) -> Option<Vec<[DVec3; 3]>> {
    let n = n.try_normalize()?;
    let (u, v) = basis(n);
    let o = *outer.first()?;
    let mut edges: Vec<(DVec2, DVec2)> = Vec::new();
    let mut heights: Vec<f64> = Vec::new();
    for ring in std::iter::once(outer).chain(holes.iter().map(Vec::as_slice)) {
        for i in 0..ring.len() {
            let [a, b] = [ring[i], ring[(i + 1) % ring.len()]].map(|p| DVec2::new((p - o).dot(u), (p - o).dot(v)));
            if !a.is_finite() || !b.is_finite() {
                return None;
            }
            heights.push(a.y);
            if a.y != b.y {
                edges.push(if a.y < b.y { (a, b) } else { (b, a) });
            }
        }
    }
    for (i, (a, b)) in edges.iter().enumerate() {
        crate::deadline::poll();
        if heights.len() > MAX_FILL_HEIGHTS.min(left.heights) {
            return None;
        }
        for (c, d) in &edges[i + 1..] {
            let (r, s) = (*b - *a, *d - *c);
            let den = r.perp_dot(s);
            if den == 0.0 || a.y.max(c.y) >= b.y.min(d.y) {
                continue;
            }
            let (t, w) = ((*c - *a).perp_dot(s) / den, (*c - *a).perp_dot(r) / den);
            if t > 0.0 && t < 1.0 && w > 0.0 && w < 1.0 {
                heights.push(a.y + r.y * t);
            }
        }
    }
    let pairs = edges.len() * edges.len() / 2;
    heights.sort_by(f64::total_cmp);
    heights.dedup_by(|b, a| *b - *a < 1e-7);
    let looks = pairs + heights.len() * edges.len();
    if looks > left.looks || heights.len() > left.heights {
        // (finding that out was work too)
        left.looks = left.looks.saturating_sub(pairs);
        return None;
    }
    left.looks -= looks;
    left.heights -= heights.len();
    let to3 = |x: f64, y: f64| o + u * x + v * y;
    let at = |e: usize, y: f64| {
        let (a, b) = edges[e];
        a.x + (b.x - a.x) * ((y - a.y) / (b.y - a.y)).clamp(0.0, 1.0)
    };
    let mut out = Vec::new();
    let mut piece = |(l, r): (usize, usize), lo: f64, hi: f64| {
        let [a, b, c, d] = [to3(at(l, lo), lo), to3(at(r, lo), lo), to3(at(r, hi), hi), to3(at(l, hi), hi)];
        for t in [[a, b, c], [a, c, d]] {
            let turn = (t[1] - t[0]).cross(t[2] - t[0]).dot(n);
            if turn.abs() > 1e-12 {
                out.push(if turn < 0.0 { [t[0], t[2], t[1]] } else { t });
            }
        }
    };
    // what lies between the same two edges over several heights is one piece, not one for each
    let mut open: std::collections::BTreeMap<(usize, usize), f64> = Default::default();
    for h in heights.windows(2) {
        crate::deadline::poll();
        let mid = (h[0] + h[1]) / 2.0;
        let mut across: Vec<(f64, usize)> = edges.iter().enumerate().filter(|(_, (a, b))| a.y < mid && b.y > mid).map(|(e, _)| (at(e, mid), e)).collect();
        across.sort_by(|p, q| p.0.total_cmp(&q.0));
        // (two edges on top of each other have nothing between them)
        let now: std::collections::BTreeMap<(usize, usize), f64> = across.chunks_exact(2).filter(|p| p[1].0 - p[0].0 >= 1e-7).map(|p| (p[0].1, p[1].1)).map(|k| (k, open.get(&k).copied().unwrap_or(h[0]))).collect();
        open.iter().filter(|(k, _)| !now.contains_key(k)).for_each(|(k, lo)| piece(*k, *lo, h[0]));
        open = now;
    }
    if let Some(top) = heights.last() {
        open.iter().for_each(|(k, lo)| piece(*k, *lo, *top));
    }
    Some(out)
}

/// Rings (with their holes) of more points than this are triangulated without the T-junction pass.
const MAX_T_JUNCTION_POINTS: usize = 5_000;

/// Rings of more points than this are triangulated without their straight-run points (an ordinary face has far fewer).
const LONG_RING_POINTS: usize = 300;

/// The ring without the points that only continue a straight line (the ones `has_flat_vertex` finds).
fn drop_flat(ring: &[DVec3]) -> Vec<DVec3> {
    let k = ring.len();
    (0..k)
        .filter(|&i| {
            let (p, q, r) = (ring[(i + k - 1) % k], ring[i], ring[(i + 1) % k]);
            !((q - p).cross(r - q).length_squared() <= 1e-14 * (q - p).length_squared().max(1e-30) * (r - q).length_squared().max(1e-30) && (q - p).dot(r - q) > 0.0)
        })
        .map(|i| ring[i])
        .collect()
}

fn has_flat_vertex(ring: &[DVec3]) -> bool {
    let k = ring.len();
    (0..k).any(|i| {
        let (p, q, r) = (ring[(i + k - 1) % k], ring[i], ring[(i + 1) % k]);
        (q - p).cross(r - q).length_squared() <= 1e-14 * (q - p).length_squared().max(1e-30) * (r - q).length_squared().max(1e-30)
            && (q - p).dot(r - q) > 0.0
    })
}

/// Make every vertex of the face that lies inside a triangle edge an endpoint of it: the triangle is cut into a fan
/// from its opposite corner, so neighbouring triangles (and the neighbouring face) meet edge to edge.
fn split_t_junctions(tris: Vec<[DVec3; 3]>, all: &[DVec3], u: DVec3, v: DVec3) -> Vec<[DVec3; 3]> {
    const EPS: f64 = 1e-7;
    // the pass looks at every point near every triangle edge: for a ring this long it would take longer than it is
    // worth, so the plain triangles are kept
    if all.len() > MAX_T_JUNCTION_POINTS {
        return tris;
    }
    // the points are kept in a grid (about one point to a cell), so an edge only looks at the cells it passes through
    // (a face whose points all lie along one line, or an edge across it, no longer meets every point)
    let pu: Vec<DVec2> = all.iter().map(|p| DVec2::new(p.dot(u), p.dot(v))).collect();
    let (mut lo, mut hi) = (DVec2::splat(f64::MAX), DVec2::splat(f64::MIN));
    for p in &pu {
        lo = lo.min(*p);
        hi = hi.max(*p);
    }
    let (ex, ey) = (hi.x - lo.x, hi.y - lo.y);
    let n = all.len() as f64;
    let cell = (ex * ey / n).sqrt().max(ex.max(ey) / n).max(EPS * 4.0);
    let (gx, gy) = (((ex / cell) as usize + 1).min(1 << 20), ((ey / cell) as usize + 1).min(1 << 20));
    let cell_of = |p: DVec2| -> (usize, usize) { ((((p.x - lo.x) / cell).max(0.0) as usize).min(gx - 1), (((p.y - lo.y) / cell).max(0.0) as usize).min(gy - 1)) };
    // cell contents as one array, a cell's points being starts[c]..starts[c + 1]
    let mut starts = vec![0u32; gx * gy + 1];
    for p in &pu {
        let (cx, cy) = cell_of(*p);
        starts[cy * gx + cx + 1] += 1;
    }
    for i in 0..gx * gy {
        starts[i + 1] += starts[i];
    }
    let mut fill = starts.clone();
    let mut slots = vec![0u32; all.len()];
    for (i, p) in pu.iter().enumerate() {
        let (cx, cy) = cell_of(*p);
        let c = cy * gx + cx;
        slots[fill[c] as usize] = i as u32;
        fill[c] += 1;
    }
    let to2 = |p: DVec3| DVec2::new(p.dot(u), p.dot(v));
    // vertices strictly inside segment a-b, ordered from a to b
    let on_edge = |a: DVec3, b: DVec3| -> Vec<DVec3> {
        let ab = b - a;
        let len2 = ab.length_squared();
        if len2 < EPS * EPS {
            return Vec::new();
        }
        let len = len2.sqrt();
        let (a2, b2) = (to2(a), to2(b));
        let (cx0, cy0) = cell_of(a2.min(b2) - DVec2::splat(EPS));
        let (cx1, cy1) = cell_of(a2.max(b2) + DVec2::splat(EPS));
        let mut hits: Vec<(f64, DVec3)> = Vec::new();
        let mut look = |c: usize| {
            for &i in &slots[starts[c] as usize..starts[c + 1] as usize] {
                let p = all[i as usize];
                let t = (p - a).dot(ab) / len2;
                if t * len <= EPS || (1.0 - t) * len <= EPS || (a + ab * t).distance(p) >= EPS {
                    continue;
                }
                hits.push((t, p));
            }
        };
        // walk the longer side of the segment's box, a column or a row at a time, over the cells the segment can touch
        let d = b2 - a2;
        if cx1 - cx0 >= cy1 - cy0 {
            for cx in cx0..=cx1 {
                let (x0, x1) = (lo.x + cx as f64 * cell - EPS, lo.x + (cx + 1) as f64 * cell + EPS);
                let (ya, yb) = if d.x.abs() < 1e-300 { (a2.y.min(b2.y), a2.y.max(b2.y)) } else {
                    let (t0, t1) = (((x0 - a2.x) / d.x).clamp(0.0, 1.0), ((x1 - a2.x) / d.x).clamp(0.0, 1.0));
                    let (y0, y1) = (a2.y + d.y * t0, a2.y + d.y * t1);
                    (y0.min(y1), y0.max(y1))
                };
                let (_, r0) = cell_of(DVec2::new(a2.x, ya - EPS));
                let (_, r1) = cell_of(DVec2::new(a2.x, yb + EPS));
                for cy in r0..=r1 {
                    look(cy * gx + cx);
                }
            }
        } else {
            for cy in cy0..=cy1 {
                let (y0, y1) = (lo.y + cy as f64 * cell - EPS, lo.y + (cy + 1) as f64 * cell + EPS);
                let (xa, xb) = if d.y.abs() < 1e-300 { (a2.x.min(b2.x), a2.x.max(b2.x)) } else {
                    let (t0, t1) = (((y0 - a2.y) / d.y).clamp(0.0, 1.0), ((y1 - a2.y) / d.y).clamp(0.0, 1.0));
                    let (x0, x1) = (a2.x + d.x * t0, a2.x + d.x * t1);
                    (x0.min(x1), x0.max(x1))
                };
                let (c0, _) = cell_of(DVec2::new(xa - EPS, a2.y));
                let (c1, _) = cell_of(DVec2::new(xb + EPS, a2.y));
                for cx in c0..=c1 {
                    look(cy * gx + cx);
                }
            }
        }
        // sorted along the edge, a repeat of a vertex is next to the one it repeats
        hits.sort_by(|x, y| x.0.total_cmp(&y.0));
        hits.dedup_by(|later, kept| kept.1.distance(later.1) < EPS);
        hits.into_iter().map(|h| h.1).collect()
    };
    let mut out: Vec<[DVec3; 3]> = Vec::with_capacity(tris.len() + 8);
    let mut work = tris;
    work.reverse();
    let mut guard = work.len() * 8 + 64;
    while let Some(t) = work.pop() {
        crate::deadline::poll();
        let mut split = None;
        if guard > 0 {
            for e in 0..3 {
                let (a, b, c) = (t[e], t[(e + 1) % 3], t[(e + 2) % 3]);
                let hits = on_edge(a, b);
                if !hits.is_empty() {
                    split = Some((a, b, c, hits));
                    break;
                }
            }
        }
        match split {
            None => out.push(t),
            Some((a, b, c, hits)) => {
                guard -= 1;
                let mut chain = vec![a];
                chain.extend(hits);
                chain.push(b);
                // pushed in reverse so they are revisited in order (the new c-edges may pass through vertices too)
                for w in chain.windows(2).rev() {
                    work.push([w[0], w[1], c]);
                }
            }
        }
    }
    out
}
