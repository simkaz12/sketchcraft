//! Editing a curve by its points (#770). A curve is a chain of edges with one `curve` id; `Edge::knots` marks the places
//! the curve was drawn through, so the points follow it wherever it is moved, turned, scaled or copied. A curve with no
//! marks (an arc, a circle, welded or imported lines, an older file) gets points that draw the same shape.
//!
//! Changing the points reshapes the chain in place: what is joined to it follows, and faces it bounds stay its faces.
//! See docs/dev/small-tools.md.

use crate::curves::{self_crossings, spline_points};
use crate::model::{Edge, Face, Id, Model, Vertex};
use anyhow::{bail, Result};
use glam::DVec3;
use std::collections::{BTreeSet, HashMap, HashSet};

/// `Edge::knots`: the curve was drawn through the edge's `a` end, its `b` end.
pub const KNOT_A: u8 = 1;
pub const KNOT_B: u8 = 2;
/// `Edge::knots`: the curve has a sharp corner at the edge's `a` end, its `b` end (#939).
pub const CORNER_A: u8 = 4;
pub const CORNER_B: u8 = 8;
/// Lines welded end to end keep a corner where they turn by more than this (degrees); less is a smooth curve drawn in pieces.
const CORNER_TURN: f64 = 30.0;
/// Edges between two points when nothing of the curve says how many (all its sides are straight).
const PIECES: usize = 12;
/// The most points worked out for a curve that has none marked.
const MAX_FITTED: usize = 60;
/// The most evenly spaced points tried first.
const MAX_EVEN: usize = 12;
/// How far (as a share of the curve's size) the worked-out points' curve may be from the edges.
const FIT: f64 = 0.01;
/// Pieces per span the fit is measured with.
const FIT_PIECES: usize = 16;

/// A curve's edges in order.
struct Run {
    curve: Id,
    edges: Vec<Id>,
    /// its corners in order; a closed curve's first is not repeated
    verts: Vec<Id>,
    closed: bool,
}

/// What a curve is drawn through.
#[derive(serde::Serialize)]
pub struct CurvePoints {
    pub curve: Id,
    pub points: Vec<[f64; 3]>,
    pub closed: bool,
    /// which points are sharp corners: the curve stops there and starts afresh, and is straight from one corner to the next
    pub corners: Vec<bool>,
    /// edges from one point to the next (a straight side between two corners has one)
    pub segments: usize,
    /// false: worked out from the shape, not drawn
    pub drawn: bool,
}

pub struct CurveEdited {
    pub curve: Id,
    pub edges: Vec<Id>,
    pub points: usize,
}

impl Model {
    fn curve_run(&self, edge: Id) -> Result<Run> {
        let Some(e) = self.edges.get(&edge) else { bail!("no edge {edge}") };
        let Some(curve) = e.curve else { bail!("that line isn't part of a curve: weld lines into one first, or draw one with the Curve tool") };
        let mut at: HashMap<Id, Vec<Id>> = HashMap::new();
        let mut count = 0;
        for (&k, x) in self.edges.iter().filter(|(_, x)| x.curve == Some(curve) && x.group == e.group) {
            at.entry(x.a).or_default().push(k);
            at.entry(x.b).or_default().push(k);
            count += 1;
        }
        if at.values().any(|u| u.len() > 2) {
            bail!("that curve branches, so it has no one line of points");
        }
        let other = |k: Id, v: Id| if self.edges[&k].a == v { self.edges[&k].b } else { self.edges[&k].a };
        let closed = at.values().all(|u| u.len() == 2);
        // the same start and direction every time: the oldest end, or a closed curve's oldest point, towards its older neighbour
        let start = if closed {
            let marked = self.knots_of(curve);
            at.keys().filter(|v| marked.contains(v)).min().or(at.keys().min()).copied()
        } else {
            at.iter().filter(|(_, u)| u.len() == 1).map(|(&v, _)| v).min()
        };
        let Some(start) = start else { bail!("that curve has no length") };
        let mut next = at[&start].iter().copied().min_by_key(|&k| other(k, start));
        let (mut verts, mut edges) = (vec![start], Vec::with_capacity(count));
        while let Some(k) = next {
            edges.push(k);
            let v = other(k, *verts.last().unwrap());
            if v == start {
                break;
            }
            verts.push(v);
            next = at[&v].iter().copied().find(|&x| x != k);
        }
        if edges.len() != count {
            bail!("that curve is in separate pieces now: explode it, then weld each piece");
        }
        Ok(Run { curve, edges, verts, closed })
    }

    /// The corners a curve is marked as drawn through.
    fn knots_of(&self, curve: Id) -> HashSet<Id> {
        let mut out = HashSet::new();
        for e in self.edges.values().filter(|e| e.curve == Some(curve) && e.knots != 0) {
            if e.knots & KNOT_A != 0 {
                out.insert(e.a);
            }
            if e.knots & KNOT_B != 0 {
                out.insert(e.b);
            }
        }
        out
    }

    /// The corners of a curve that are sharp.
    fn corners_of(&self, curve: Id) -> HashSet<Id> {
        self.edges.values().filter(|e| e.curve == Some(curve)).flat_map(|e| [(e.knots & CORNER_A != 0).then_some(e.a), (e.knots & CORNER_B != 0).then_some(e.b)]).flatten().collect()
    }

    /// Mark where lines and curves about to be welded into one meet at a corner, so that editing the weld keeps its
    /// straight sides straight and each curve in it as it was drawn. `uses`: the welded edges at each point.
    pub(crate) fn mark_weld_corners(&mut self, uses: &HashMap<Id, Vec<Id>>) {
        for (&v, at) in uses {
            let &[x, y] = at.as_slice() else { continue };
            let (cx, cy) = (self.edges[&x].curve, self.edges[&y].curve);
            if cx.is_some() && cx == cy {
                continue; // inside one curve: as it was
            }
            let way = |k: Id| {
                let e = &self.edges[&k];
                (self.p(if e.a == v { e.b } else { e.a }) - self.p(v)).normalize_or_zero()
            };
            // (two loose lines: a corner only if they turn enough; anything meeting a curve ends that curve)
            let corner = cx.is_some() || cy.is_some() || (-way(x)).dot(way(y)) < CORNER_TURN.to_radians().cos();
            for k in [x, y] {
                let e = self.edges.get_mut(&k).unwrap();
                let bits = if e.a == v { KNOT_A | CORNER_A } else { KNOT_B | CORNER_B };
                e.knots = if corner { e.knots | bits } else { e.knots & !bits };
            }
        }
    }

    /// Remember the points a new curve was drawn through.
    pub(crate) fn mark_knots(&mut self, curve: Id, points: &[DVec3]) {
        let mine: Vec<Id> = self.edges.iter().filter(|(_, e)| e.curve == Some(curve)).map(|(&k, _)| k).collect();
        let key = |p: DVec3| (p * 1e6).round().to_array().map(|x| x as i64);
        let at: HashSet<[i64; 3]> = points.iter().map(|&p| key(p)).collect();
        for k in mine {
            let (a, b) = (self.p(self.edges[&k].a), self.p(self.edges[&k].b));
            self.edges.get_mut(&k).unwrap().knots = if at.contains(&key(a)) { KNOT_A } else { 0 } | if at.contains(&key(b)) { KNOT_B } else { 0 };
        }
    }

    /// The points a curve goes through: those it was drawn with, else points that draw the same shape.
    pub fn curve_points(&self, edge: Id) -> Result<CurvePoints> {
        let run = self.curve_run(edge)?;
        Ok(self.run_points(&run))
    }

    fn run_points(&self, run: &Run) -> CurvePoints {
        let pts = self.pts(&run.verts);
        let marked = self.knots_of(run.curve);
        let sharp = self.corners_of(run.curve);
        // (the ends of an open curve are ends, not corners)
        let bends: Vec<usize> = (0..pts.len()).filter(|&i| sharp.contains(&run.verts[i]) && (run.closed || (i > 0 && i + 1 < pts.len()))).collect();
        if !bends.is_empty() {
            return self.cornered_points(run, &pts, &marked, &bends);
        }
        let mut at: Vec<usize> = (0..pts.len()).filter(|&i| marked.contains(&run.verts[i])).collect();
        let drawn = at.len() >= if run.closed { 3 } else { 2 };
        if !drawn {
            at = fit(&pts, run.closed);
        } else if !run.closed {
            // (an end is always a point, even where the curve was cut since)
            at.extend([0, pts.len() - 1]);
            at.sort_unstable();
            at.dedup();
        }
        let spans = if run.closed { at.len() } else { at.len() - 1 }.max(1);
        // (worked-out points: never coarser than the curve is now)
        let per = run.edges.len() as f64 / spans as f64;
        let segments = (if drawn { per.round() } else { per.ceil() } as usize).max(1);
        CurvePoints { curve: run.curve, points: at.iter().map(|&i| pts[i].to_array()).collect(), closed: run.closed, corners: vec![false; at.len()], segments, drawn }
    }

    /// `run_points` for a curve with sharp corners: each stretch from one to the next is a line or a curve of its own.
    fn cornered_points(&self, run: &Run, pts: &[DVec3], marked: &HashSet<Id>, bends: &[usize]) -> CurvePoints {
        let n = pts.len();
        let mut stops = bends.to_vec();
        if run.closed {
            stops.push(bends[0] + n);
        } else {
            stops.insert(0, 0);
            stops.push(n - 1);
        }
        let (mut at, mut segments, mut drawn): (Vec<usize>, usize, bool) = (vec![], 0, true);
        for w in stops.windows(2) {
            let (from, to) = (w[0], w[1]);
            at.push(from % n);
            if to - from < 2 {
                continue;
            }
            let mut inner: Vec<usize> = (from + 1..to).filter(|i| marked.contains(&run.verts[i % n])).collect();
            if inner.is_empty() {
                // an arc, or lines that turn a little at a time: points that draw the same shape
                let part: Vec<DVec3> = (from..=to).map(|i| pts[i % n]).collect();
                let fitted = fit(&part, false);
                inner = fitted[1..fitted.len() - 1].iter().map(|i| from + i).collect();
                drawn = false;
            }
            if !inner.is_empty() {
                segments = segments.max(((to - from) as f64 / (inner.len() + 1) as f64).round() as usize);
            }
            at.extend(inner.iter().map(|i| i % n));
        }
        if !run.closed {
            at.push(n - 1);
        }
        // a closed curve's first point is the one its corners are counted from
        at.sort_unstable();
        at.dedup();
        CurvePoints { curve: run.curve, points: at.iter().map(|&i| pts[i].to_array()).collect(), closed: run.closed, corners: at.iter().map(|i| bends.contains(i)).collect(), segments: if segments == 0 { PIECES } else { segments }, drawn }
    }

    /// Draw a curve through other points. With as many edges as before its corners only move, and everything joined to
    /// them follows. With more or fewer, its inside is made again: that needs faces to have all of the curve on their
    /// outline, and nothing else joined to its middle. `corners`: which points are sharp (none given: those that were).
    /// `most`: the most edges it may have.
    pub fn curve_edit(&mut self, edge: Id, points: &[DVec3], corners: Option<&[bool]>, segments: Option<usize>, most: usize) -> Result<CurveEdited> {
        let run = self.curve_run(edge)?;
        self.check_unlocked(&run.edges)?;
        let was = self.run_points(&run);
        let k = segments.unwrap_or(was.segments).clamp(1, crate::curves::MAX_SPAN_SEGMENTS);
        let corners: Vec<bool> = match corners {
            Some(c) if c.len() != points.len() => bail!("corners says yes or no for each point: {} points, {} corners", points.len(), c.len()),
            Some(c) => c.to_vec(),
            None if points.len() == was.points.len() => was.corners,
            None => points.iter().map(|p| was.points.iter().zip(&was.corners).any(|(q, &c)| c && p.distance(DVec3::from(*q)) < 1e-9)).collect(),
        };
        let (mut new, knots) = through(points, &corners, run.closed, k, most)?;
        if run.closed {
            new.pop();
        }
        if new.len() > most {
            bail!("that curve would have {} edges; the most is {most} (use fewer points or segments)", new.len());
        }
        let whole: Vec<Id> = self.faces.iter().filter(|(_, f)| f.loops().any(|l| find_run(l, &run).is_some())).map(|(&k, _)| k).collect();
        for f in &whole {
            for l in self.faces[f].loops().filter(|l| find_run(l, &run).is_some()) {
                let mut ring = splice(l, &run, &new, |v| self.p(v));
                ring.push(ring[0]);
                if self_crossings(&ring, true).is_some_and(|n| n > 0) {
                    bail!("the curve would cross the outline of its face");
                }
            }
        }
        let (edges, moved) = if new.len() == run.verts.len() { self.move_run(&run, &new)? } else { self.remake_run(&run, &new, &whole)? };
        for (i, e) in edges.iter().enumerate() {
            let (a, knot) = (moved[i], |j: usize| knots.get(&if run.closed { j % moved.len() } else { j }).copied());
            let e = self.edges.get_mut(e).unwrap();
            let bits = |at_a: bool, sharp: Option<bool>| match (sharp, at_a) {
                (None, _) => 0,
                (Some(c), true) => KNOT_A | if c { CORNER_A } else { 0 },
                (Some(c), false) => KNOT_B | if c { CORNER_B } else { 0 },
            };
            let forward = e.a == a;
            e.knots = bits(forward, knot(i)) | bits(!forward, knot(i + 1));
        }
        self.fold(&moved.iter().copied().collect());
        Ok(CurveEdited { curve: run.curve, edges, points: points.len() })
    }

    /// The same corners in new places.
    fn move_run(&mut self, run: &Run, new: &[DVec3]) -> Result<(Vec<Id>, Vec<Id>)> {
        let to: HashMap<Id, DVec3> = run.verts.iter().copied().zip(new.iter().copied()).collect();
        let moved: BTreeSet<Id> = run.verts.iter().copied().collect();
        let folds = self.plan_opening_folds(&moved, |v| to[&v])?;
        for (v, p) in to {
            self.vertices.get_mut(&v).unwrap().p = p;
        }
        let mut look = crate::model::Lookup::default();
        for (face, triangles) in folds {
            self.replace_folded_face(face, triangles, &mut look);
        }
        Ok((run.edges.clone(), run.verts.clone()))
    }

    /// Other corners between the same ends (a closed curve keeps its first).
    fn remake_run(&mut self, run: &Run, new: &[DVec3], whole: &[Id]) -> Result<(Vec<Id>, Vec<Id>)> {
        let last = if run.closed { None } else { run.verts.last().copied() };
        let gone: HashSet<Id> = run.verts[1..].iter().copied().filter(|&v| Some(v) != last).collect();
        let mine: HashSet<Id> = run.edges.iter().copied().collect();
        let whole: HashSet<Id> = whole.iter().copied().collect();
        // (a corner between the ends that something else uses can't go)
        let joined = self.edges.iter().any(|(k, e)| !mine.contains(k) && (gone.contains(&e.a) || gone.contains(&e.b)))
            || self.faces.iter().any(|(k, f)| f.loops().any(|l| l.iter().any(|v| gone.contains(v)) && (!whole.contains(k) || find_run(l, run).is_none())));
        if joined {
            bail!("something is joined to the middle of this curve, so points can't be added or removed. Moving its points still works");
        }
        let like = Edge { knots: 0, ..self.edges[&run.edges[0]].clone() };
        let mut verts = vec![run.verts[0]];
        for _ in 1..new.len() - last.is_some() as usize {
            let id = self.new_id();
            self.vertices.insert(id, Vertex { p: DVec3::ZERO, group: like.group });
            verts.push(id);
        }
        verts.extend(last);
        for (v, p) in verts.iter().zip(new) {
            self.vertices.get_mut(v).unwrap().p = *p;
        }
        for f in whole {
            let old = self.faces[&f].clone();
            let put = |l: &Vec<Id>| splice(l, run, &verts, |v| v);
            // (what was kept corner by corner no longer has its corners)
            let face = Face { outer: put(&old.outer), holes: old.holes.iter().map(put).collect(), uv: None, uv2: None, vcol: None, ..old };
            self.faces.insert(f, face);
        }
        for e in &run.edges {
            self.edges.remove(e);
        }
        for v in gone {
            self.vertices.remove(&v);
        }
        let sides = if run.closed { verts.len() } else { verts.len() - 1 };
        let edges = (0..sides)
            .map(|i| {
                let id = self.new_id();
                self.edges.insert(id, Edge { a: verts[i], b: verts[(i + 1) % verts.len()], ..like.clone() });
                id
            })
            .collect();
        Ok((edges, verts))
    }
}

/// The corners of a curve through `points`, and which of them are points (and sharp). It stops at each sharp point and
/// starts afresh, so it is straight between two of them (one edge); elsewhere `k` edges go from one point to the next.
fn through(points: &[DVec3], corners: &[bool], closed: bool, k: usize, most: usize) -> Result<(Vec<DVec3>, HashMap<usize, bool>)> {
    let n = points.len();
    let bends: Vec<usize> = (0..n).filter(|&i| corners[i] && (closed || (i > 0 && i + 1 < n))).collect();
    if bends.is_empty() {
        let line = spline_points(points, closed, k)?;
        let knots = (0..line.len()).step_by(k).map(|i| (i, false)).collect();
        return Ok((line, knots));
    }
    if closed && n < 3 {
        bail!("a closed curve needs at least 3 different points");
    }
    if n.saturating_mul(k) > most.saturating_add(k) {
        bail!("that curve would have about {} edges; the most is {most} (use fewer points or segments)", n.saturating_mul(k));
    }
    let mut stops = bends.clone();
    if closed {
        stops.push(bends[0] + n);
    } else {
        stops.insert(0, 0);
        stops.push(n - 1);
    }
    // the corners from each point up to (not with) the next, put in the order of the points
    let mut spans: Vec<Vec<DVec3>> = vec![vec![]; n];
    for w in stops.windows(2) {
        let part: Vec<DVec3> = (w[0]..=w[1]).map(|i| points[i % n]).collect();
        if part.windows(2).any(|p| !(p[0].distance(p[1]) > crate::model::WELD)) {
            bail!("two of the curve's points are in one place");
        }
        let each = if part.len() == 2 { 1 } else { k };
        let line = if each == 1 { part } else { spline_points(&part, false, k)? };
        if line.len() != each * (w[1] - w[0]) + 1 {
            bail!("two of the curve's points are in one place");
        }
        for (j, s) in line[..line.len() - 1].chunks(each).enumerate() {
            spans[(w[0] + j) % n] = s.to_vec();
        }
    }
    let (mut out, mut knots) = (vec![], HashMap::new());
    for (i, s) in spans.into_iter().enumerate() {
        knots.insert(out.len(), bends.contains(&i));
        out.extend(s);
    }
    out.push(points[if closed { 0 } else { n - 1 }]);
    Ok((out, knots))
}

/// Where all of the curve runs along a loop: the loop's index of its first corner, and whether the loop goes the same way.
fn find_run(l: &[Id], run: &Run) -> Option<(usize, bool)> {
    let (n, m) = (l.len(), run.verts.len());
    if m > n || (run.closed && m != n) {
        return None;
    }
    let at = l.iter().position(|&v| v == run.verts[0])?;
    let same = |forward: bool| (0..m).all(|i| l[(at + if forward { i } else { n - i }) % n] == run.verts[i]);
    if same(true) {
        Some((at, true))
    } else if same(false) {
        Some((at, false))
    } else {
        None
    }
}

/// The loop with the curve's corners replaced by `new` (a loop the curve isn't along stays as it is).
fn splice<T: Copy>(l: &[Id], run: &Run, new: &[T], keep: impl Fn(Id) -> T) -> Vec<T> {
    let Some((at, forward)) = find_run(l, run) else { return l.iter().map(|&v| keep(v)).collect() };
    let (n, m) = (l.len(), run.verts.len());
    let mut out: Vec<T> = new.to_vec();
    // the rest of the loop, from the curve's last corner back round to its first
    out.extend((m..n).map(|i| keep(l[(at + if forward { i } else { n - i }) % n])));
    if !forward {
        out.reverse();
    }
    out
}

/// Which corners of a chain to draw a curve through so that it keeps the chain's shape: as few as will do, evenly spaced
/// (an arc, a circle); else the ends and then the corner furthest from the curve, again and again until none is far.
fn fit(pts: &[DVec3], closed: bool) -> Vec<usize> {
    let n = pts.len();
    let least = if closed { 3 } else { 2 };
    if n <= least {
        return (0..n).collect();
    }
    let (lo, hi) = pts.iter().fold((pts[0], pts[0]), |(lo, hi), p| (lo.min(*p), hi.max(*p)));
    let far = lo.distance(hi) * FIT;
    // (round a closed curve, or from one end to the other)
    let even = |k: usize| -> Vec<usize> {
        let (length, spans) = if closed { (n, k) } else { (n - 1, k - 1) };
        (0..k).map(|i| (i as f64 * length as f64 / spans as f64).round() as usize).collect()
    };
    // (first those that fall on the corners with the same number of edges between each)
    let exact = |k: &usize| if closed { n % k == 0 } else { (n - 1) % (k - 1) == 0 };
    let counts = least..=MAX_EVEN.min(n);
    for k in counts.clone().filter(exact).chain(counts.filter(|k| !exact(k))) {
        let at = even(k);
        if matches!(furthest(pts, &at, closed), Some((d, _)) if d <= far) {
            return at;
        }
    }
    let mut at = even(least);
    while at.len() < MAX_FITTED.min(n) {
        let Some((d, i)) = furthest(pts, &at, closed) else { break };
        if d <= far {
            break;
        }
        at.push(i);
        at.sort_unstable();
    }
    at
}

/// The corner furthest from the curve through corners `at`, and how far it is. None: no curve goes through those.
fn furthest(pts: &[DVec3], at: &[usize], closed: bool) -> Option<(f64, usize)> {
    let through: Vec<DVec3> = at.iter().map(|&i| pts[i]).collect();
    let line = spline_points(&through, closed, FIT_PIECES).ok()?;
    let spans = if closed { at.len() } else { at.len() - 1 };
    // (two corners in one place: the spans don't line up)
    if line.len() != FIT_PIECES * spans + 1 {
        return None;
    }
    let mut worst = (0.0, at[0]);
    for s in 0..spans {
        let to = at.get(s + 1).copied().unwrap_or(pts.len());
        let span = &line[s * FIT_PIECES..=(s + 1) * FIT_PIECES];
        for i in at[s] + 1..to {
            let d = span.windows(2).map(|w| to_segment(pts[i], w[0], w[1])).fold(f64::INFINITY, f64::min);
            if d > worst.0 {
                worst = (d, i);
            }
        }
    }
    Some(worst)
}

fn to_segment(p: DVec3, a: DVec3, b: DVec3) -> f64 {
    let d = b - a;
    let t = if d.length_squared() > 0.0 { ((p - a).dot(d) / d.length_squared()).clamp(0.0, 1.0) } else { 0.0 };
    p.distance(a + d * t)
}
