//! Bend, taper and twist (#29): deform a selection along an axis.
//!
//! Every point of the selection is moved by a smooth map of where it sits along the axis:
//!
//! * **bend**: the neutral axis (the line through the middle of the selection's cross-section) keeps its length and
//!   curves into an arc of `angle` degrees; points off the axis stay the same distance from it, so the inside of the
//!   bend is shorter and the outside longer;
//! * **taper**: the cross-section scales linearly from 1 at the start to `factor` at the far end;
//! * **twist**: the cross-section turns about the axis, linearly, by `angle` degrees over the length.
//!
//! Only points move, so a closed solid stays closed. A flat face that a twist bends out of flat is split into flat
//! triangles (soft edges), like any other move. Straight edges only bend where they have points to bend at, so
//! `segments` first cuts loops across the strips of quads that run along the axis (Insert Loop).
//!
//! The whole thing is computed before anything moves; the engine puts the model back if it refuses or runs out of time.

use crate::fix::FixScope;
use crate::model::{Id, Model};
use anyhow::{bail, Result};
use glam::{DMat3, DVec3};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashSet};

/// Most points one deform will move (the whole selection, after any added segments).
pub const MAX_POINTS: usize = 200_000;
/// Most pieces `segments` may cut the length into.
pub const MAX_SEGMENTS: usize = 64;
/// The self-intersection check looks at this many triangles at most; a bigger selection is moved but not checked.
pub const MAX_CHECK_TRIANGLES: usize = 30_000;

#[derive(Debug, Deserialize, Clone)]
#[serde(untagged)]
pub enum AxisSpec {
    Name(String),
    Vector([f64; 3]),
}

/// `{cmd: "deform", ids, kind: bend|taper|twist, axis?, ...}`
#[derive(Debug, Deserialize)]
pub struct Spec {
    /// groups, faces, edges or placed components to deform
    pub ids: Vec<Id>,
    pub kind: String,
    /// "x", "y", "z" or a direction (default: the selection's longest direction)
    #[serde(default)]
    pub axis: Option<AxisSpec>,
    /// bend: degrees of arc over the whole length (negative bends the other way); twist: degrees over the length
    #[serde(default)]
    pub angle: Option<f64>,
    /// taper: the scale at the far end (1 at the start)
    #[serde(default)]
    pub factor: Option<f64>,
    /// taper: scale only across this direction (default: both cross directions)
    #[serde(default)]
    pub cross: Option<AxisSpec>,
    /// bend: the direction the bend curves toward (default: up, or x for a vertical axis)
    #[serde(default)]
    pub toward: Option<[f64; 3]>,
    /// bend: an arc (its curve id or one of its edges) to take the angle and direction from
    #[serde(default)]
    pub arc: Option<Id>,
    /// cut the length into this many pieces first, so there are points to bend
    #[serde(default)]
    pub segments: Option<usize>,
    /// a point the neutral axis passes through (default: the middle of the selection's cross-section)
    #[serde(default)]
    pub origin: Option<[f64; 3]>,
    /// go ahead even when the result would cut through itself
    #[serde(default)]
    pub allow_intersect: bool,
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Bend,
    Taper,
    Twist,
}

#[derive(Default)]
struct Report {
    moved: usize,
    loops: usize,
    notes: Vec<String>,
    solid: bool,
    intersections: usize,
    axis: [f64; 3],
    length: f64,
}

fn finite(v: f64, what: &str) -> Result<f64> {
    if !v.is_finite() {
        bail!("{what} must be a number");
    }
    Ok(v)
}

fn world_axis(name: &str) -> Result<DVec3> {
    Ok(match name.to_ascii_lowercase().as_str() {
        "x" => DVec3::X,
        "y" => DVec3::Y,
        "z" => DVec3::Z,
        o => bail!("axis is x, y, z or a direction like [1,0,0] (got {o:?})"),
    })
}

fn axis_vec(a: &AxisSpec) -> Result<DVec3> {
    let v = match a {
        AxisSpec::Name(n) => world_axis(n)?,
        AxisSpec::Vector(v) => DVec3::from(*v),
    };
    if !v.is_finite() || v.length() < 1e-9 {
        bail!("the axis direction is zero");
    }
    Ok(v)
}

/// Run a deform on the selection `ids` of `m` (the model being edited).
pub fn run(m: &mut Model, s: Spec, placed_outside: &BTreeSet<Id>) -> Result<Value> {
    let kind = match s.kind.to_ascii_lowercase().as_str() {
        "bend" => Kind::Bend,
        "taper" => Kind::Taper,
        "twist" => Kind::Twist,
        o => bail!("kind is bend, taper or twist (got {o:?})"),
    };
    if s.ids.is_empty() {
        bail!("pick what to {}: a group, a component or faces", s.kind);
    }
    if let Some(n) = s.segments {
        if n > MAX_SEGMENTS {
            bail!("segments is at most {MAX_SEGMENTS} (got {n})");
        }
    }
    for (v, what) in [(s.angle, "angle"), (s.factor, "factor")] {
        if let Some(v) = v {
            finite(v, what)?;
        }
    }
    m.check_unlocked(&s.ids)?;
    let mut ids = s.ids.clone();
    ids.sort_unstable();
    ids.dedup();
    let (inst, loose): (Vec<Id>, Vec<Id>) = ids.iter().partition(|i| m.instances.contains_key(i));
    let mut total = Report::default();
    let mut all_notes = vec![];
    if !loose.is_empty() {
        let scope = m.fix_scope(&loose)?;
        let r = deform_set(m, Some(&loose), scope, &s, kind, DMat3::IDENTITY)?;
        // placed components inside a picked group keep their shape: say so
        let kids: BTreeSet<Id> = loose.iter().filter(|g| m.groups.contains_key(g)).flat_map(|&g| m.subtree(g)).collect();
        let n = m.instances.values().filter(|i| i.parent.is_some_and(|p| kids.contains(&p))).count();
        if n > 0 {
            all_notes.push(format!("{n} placed component{} inside the group {} not deformed: deform {} separately", if n == 1 { "" } else { "s" }, if n == 1 { "was" } else { "were" }, if n == 1 { "it" } else { "them" }));
        }
        merge(&mut total, r, &mut all_notes);
    }
    for i in inst {
        let (def, shared) = {
            let ins = &m.instances[&i];
            (ins.def, m.placements_of(ins.def) > 1 || placed_outside.contains(&ins.def))
        };
        let t = m.instances[&i].transform;
        let to_local = DMat3::from_mat4(t);
        if to_local.determinant().abs() < 1e-12 {
            bail!("component {i} is flattened to nothing, so it can't be deformed");
        }
        let to_local = to_local.inverse();
        let name = m.definitions[&def].name.clone();
        let new_def = if shared { m.copy_definition(def)? } else { def };
        m.instances.get_mut(&i).unwrap().def = new_def;
        if shared {
            all_notes.push(format!("component \"{name}\" is placed more than once, so this placement was made unique first (now \"{}\"); the others are unchanged", m.definitions[&new_def].name));
        }
        let dm = std::sync::Arc::make_mut(&mut m.definitions.get_mut(&new_def).unwrap().model);
        if dm.instances.values().any(|_| true) {
            all_notes.push("components nested inside this component were left as they are".into());
        }
        let r = deform_set(dm, None, FixScope::all(), &s, kind, to_local)?;
        merge(&mut total, r, &mut all_notes);
    }
    Ok(json!({
        "kind": s.kind.to_ascii_lowercase(),
        "axis": total.axis,
        "length": total.length,
        "moved": total.moved,
        "loops_added": total.loops,
        "solid": total.solid,
        "intersections": total.intersections,
        "notes": all_notes,
    }))
}

fn merge(total: &mut Report, r: Report, notes: &mut Vec<String>) {
    total.moved += r.moved;
    total.loops += r.loops;
    total.solid = total.solid || r.solid;
    total.intersections += r.intersections;
    total.axis = r.axis;
    total.length = r.length;
    notes.extend(r.notes);
}

/// The common part: `ids` (None: every point of `m`) deformed in `m`. `to_local` carries the person's directions into
/// the model's own space (for a component, whose points sit in its own frame).
fn deform_set(m: &mut Model, ids: Option<&[Id]>, scope: FixScope, s: &Spec, kind: Kind, to_local: DMat3) -> Result<Report> {
    crate::deadline::poll();
    let mut vs: BTreeSet<Id> = match ids {
        Some(ids) => m.vertices_of(ids)?,
        None => m.vertices.keys().copied().collect(),
    };
    if vs.is_empty() {
        bail!("nothing to {}: no geometry in the selection", s.kind);
    }
    if vs.iter().any(|v| m.vertices[v].group.is_some_and(|g| m.cages.contains_key(&g))) {
        bail!("that is a subdivision object: deform its cage points (cage_edit) or explode it first");
    }
    if vs.len() > MAX_POINTS {
        bail!("that is {} points; deform handles up to {MAX_POINTS}", vs.len());
    }
    let local = |v: DVec3| -> Result<DVec3> {
        let l = to_local * v;
        if l.length() < 1e-9 {
            bail!("a direction came out as zero");
        }
        Ok(l.normalize())
    };
    // the axis
    let (lo0, hi0) = bbox(m, &vs);
    let a = match &s.axis {
        Some(a) => local(axis_vec(a)?)?,
        None => {
            let d = hi0 - lo0;
            if d.x >= d.y && d.x >= d.z { DVec3::X } else if d.y >= d.z { DVec3::Y } else { DVec3::Z }
        }
    };
    let mut report = Report { axis: a.to_array(), ..Default::default() };

    // what to compute and its limits, before anything moves
    let angle = s.angle;
    let (angle, toward) = match kind {
        Kind::Bend => bend_arc(m, s, a, to_local, angle)?,
        Kind::Twist => {
            let t = angle.ok_or_else(|| anyhow::anyhow!("twist needs angle (degrees over the length)"))?;
            if t == 0.0 || t.abs() > 3600.0 {
                bail!("twist angle is between -3600 and 3600 degrees and not 0 (got {t})");
            }
            (t, None)
        }
        Kind::Taper => (0.0, None),
    };
    let factor = match kind {
        Kind::Taper => {
            let f = s.factor.ok_or_else(|| anyhow::anyhow!("taper needs factor (the scale at the far end, 1 = none)"))?;
            if !(0.01..=100.0).contains(&f) {
                bail!("taper factor is between 0.01 and 100 (got {f})");
            }
            if f == 1.0 {
                bail!("taper factor 1 changes nothing");
            }
            f
        }
        _ => 1.0,
    };
    let cross_only = match (&s.cross, kind) {
        (Some(c), Kind::Taper) => {
            let c = local(axis_vec(c)?)?;
            let c = c - a * c.dot(a);
            if c.length() < 1e-6 {
                bail!("cross must point across the axis, not along it");
            }
            Some(c.normalize())
        }
        _ => None,
    };

    // the check before: is it a solid now, and what already cuts through itself
    let was_solid = m.solid_check(&scope).solid;
    let tri_before = triangles(m, &vs);
    let before_x = tri_before.as_ref().map(|t| count_crossings(t)).unwrap_or(0);

    // points to bend at
    if let Some(n) = s.segments.filter(|&n| n >= 2) {
        let (lo, hi) = extent(m, &vs, a);
        let added = add_segments(m, &mut vs, a, n, hi - lo, &mut report.notes)?;
        report.loops = added;
        if vs.len() > MAX_POINTS {
            bail!("with those segments that is {} points; deform handles up to {MAX_POINTS}", vs.len());
        }
    }
    let (s0, s1) = extent(m, &vs, a);
    let len = s1 - s0;
    report.length = len;
    if len < 1e-9 {
        bail!("the selection has no length along that axis: pick another axis");
    }
    let rings = {
        let mut ss: Vec<i64> = vs.iter().map(|v| ((m.vertices[v].p.dot(a)) * 1e6).round() as i64).collect();
        ss.sort_unstable();
        ss.dedup();
        ss.len()
    };
    if rings < 3 && kind != Kind::Taper {
        report.notes.push(format!("only {rings} rings of points run along the axis, so the {} is rough: add segments for a smooth one", s.kind));
    }

    // the neutral axis: through the middle of the cross-section, or the point given
    let (lo, hi) = bbox(m, &vs);
    let mid = (lo + hi) / 2.0;
    let o = match s.origin {
        Some(p) => to_local * DVec3::from(p),
        None => mid,
    };
    let cc = o - a * o.dot(a); // the axis point at s = 0
    let start = cc + a * s0;
    let (u, w, radius) = match kind {
        Kind::Bend => {
            let t = toward.unwrap_or_else(|| if a.dot(DVec3::Z).abs() < 0.9 { DVec3::Z } else { DVec3::X });
            let u = t - a * t.dot(a);
            if u.length() < 1e-6 {
                bail!("toward must point across the axis, not along it");
            }
            let u = u.normalize();
            (u, a.cross(u), len / angle.to_radians())
        }
        _ => (DVec3::ZERO, DVec3::ZERO, 0.0),
    };

    // every new place, worked out first
    let mut new: Vec<(Id, DVec3)> = Vec::with_capacity(vs.len());
    for &v in &vs {
        crate::deadline::poll();
        let p = m.vertices[&v].p;
        let sa = p.dot(a);
        let t = ((sa - s0) / len).clamp(0.0, 1.0);
        let q = match kind {
            Kind::Bend => {
                let d = (p - cc).dot(u);
                let wd = (p - cc).dot(w);
                let r = radius - d;
                if r / radius < 0.02 {
                    bail!("that bend is too tight for the {:.3} m the part reaches toward the middle of the arc: use a smaller angle or bend a shorter piece", d.abs());
                }
                let phi = (sa - s0) / radius;
                start + u * radius + (u * -phi.cos() + a * phi.sin()) * r + w * wd
            }
            Kind::Taper => {
                let k = 1.0 + (factor - 1.0) * t;
                let rel = p - cc;
                let along = a * rel.dot(a);
                match cross_only {
                    Some(c) => cc + rel + c * (rel.dot(c) * (k - 1.0)),
                    None => cc + along + (rel - along) * k,
                }
            }
            Kind::Twist => {
                let rot = glam::DQuat::from_axis_angle(a, (angle * t).to_radians());
                let rel = p - cc;
                let along = a * rel.dot(a);
                cc + along + rot * (rel - along)
            }
        };
        if !q.is_finite() {
            bail!("that {} puts a point out of range", s.kind);
        }
        new.push((v, q));
    }
    for (v, q) in &new {
        m.vertices.get_mut(v).unwrap().p = *q;
    }
    m.fold(&vs);
    report.moved = vs.len();

    // the check after
    let now = m.solid_check(&scope);
    report.solid = now.solid;
    if was_solid && !now.solid {
        bail!("that would leave the solid with holes or bad faces, so it wasn't done");
    }
    match triangles(m, &vs) {
        Some(t) => {
            let x = count_crossings(&t);
            report.intersections = x;
            if x > before_x {
                if was_solid && !s.allow_intersect {
                    bail!("that {} makes the solid cut through itself ({x} crossings): use a gentler angle, more room, or allow_intersect to do it anyway", s.kind);
                }
                report.notes.push(format!("the result cuts through itself in {x} places"));
            }
        }
        None => report.notes.push(format!("not checked for cutting through itself: more than {MAX_CHECK_TRIANGLES} triangles")),
    }
    Ok(report)
}

/// The bend angle (degrees, signed) and direction, from `angle`/`toward` or taken off an arc.
fn bend_arc(m: &Model, s: &Spec, a: DVec3, to_local: DMat3, angle: Option<f64>) -> Result<(f64, Option<DVec3>)> {
    let mut toward = s.toward.map(|t| to_local * DVec3::from(t)).filter(|t| t.length() > 1e-9);
    let mut angle = angle;
    if let Some(arc) = s.arc {
        let pts = arc_points(m, arc)?;
        let n = pts.len();
        let mut normal = DVec3::ZERO;
        let mut turn = 0.0;
        let dirs: Vec<DVec3> = pts.windows(2).map(|w| (w[1] - w[0]).normalize_or_zero()).collect();
        for w in dirs.windows(2) {
            normal += w[0].cross(w[1]);
            turn += w[0].dot(w[1]).clamp(-1.0, 1.0).acos();
        }
        if normal.length() < 1e-9 || n < 3 {
            bail!("that curve doesn't bend: pick an arc");
        }
        let normal = normal.normalize();
        // n points have n - 2 turns; the arc's sweep is those plus one step
        let sweep = turn * (n as f64 - 1.0) / (n as f64 - 2.0);
        angle = Some(sweep.to_degrees());
        // the centre lies to the left of travel about the arc's normal
        toward = Some(to_local * normal.cross(dirs[0]));
    }
    let Some(t) = angle else { bail!("bend needs angle (degrees of arc over the length), or arc (an arc to follow)") };
    if t == 0.0 || t.abs() > 360.0 {
        bail!("bend angle is between -360 and 360 degrees and not 0 (got {t})");
    }
    if let Some(d) = toward {
        let u = d - a * d.dot(a);
        if u.length() < 1e-6 {
            bail!("the bend direction runs along the axis: bend toward a direction across it");
        }
    }
    Ok((t, toward))
}

/// The points of a drawn curve (a curve id, or one of its edges) in order.
fn arc_points(m: &Model, id: Id) -> Result<Vec<DVec3>> {
    let curve = m.edges.get(&id).and_then(|e| e.curve).unwrap_or(id);
    let es: Vec<(Id, Id)> = m.edges.values().filter(|e| e.curve == Some(curve)).map(|e| (e.a, e.b)).collect();
    if es.len() < 2 {
        bail!("{id} isn't an arc or curve (pick one drawn with the Arc tool)");
    }
    // walk the chain from an end (or anywhere, for a closed one)
    let mut deg: std::collections::HashMap<Id, usize> = Default::default();
    for &(a, b) in &es {
        *deg.entry(a).or_default() += 1;
        *deg.entry(b).or_default() += 1;
    }
    let first = deg.iter().filter(|(_, &d)| d == 1).map(|(&v, _)| v).min().unwrap_or(es[0].0);
    let mut chain = vec![first];
    let mut used = HashSet::new();
    loop {
        let cur = *chain.last().unwrap();
        let Some(k) = (0..es.len()).find(|k| !used.contains(k) && (es[*k].0 == cur || es[*k].1 == cur)) else { break };
        used.insert(k);
        chain.push(if es[k].0 == cur { es[k].1 } else { es[k].0 });
    }
    Ok(chain.into_iter().map(|v| m.p(v)).collect())
}

fn bbox(m: &Model, vs: &BTreeSet<Id>) -> (DVec3, DVec3) {
    let (mut lo, mut hi) = (DVec3::splat(f64::INFINITY), DVec3::splat(f64::NEG_INFINITY));
    for v in vs {
        let p = m.vertices[v].p;
        lo = lo.min(p);
        hi = hi.max(p);
    }
    (lo, hi)
}

fn extent(m: &Model, vs: &BTreeSet<Id>, a: DVec3) -> (f64, f64) {
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    for v in vs {
        let s = m.vertices[v].p.dot(a);
        lo = lo.min(s);
        hi = hi.max(s);
    }
    (lo, hi)
}

/// Cut `n` pieces along the axis: loops across every strip of quads that runs along it. The new points join `vs`.
/// Returns how many loops were cut.
fn add_segments(m: &mut Model, vs: &mut BTreeSet<Id>, a: DVec3, n: usize, length: f64, notes: &mut Vec<String>) -> Result<usize> {
    if length < 1e-9 {
        bail!("the selection has no length along that axis: pick another axis");
    }
    let first_new = m.next_id;
    let cand: Vec<Id> = m
        .edges
        .iter()
        .filter(|(_, e)| vs.contains(&e.a) && vs.contains(&e.b))
        .filter(|(_, e)| {
            let d = m.p(e.b) - m.p(e.a);
            d.length() > 1e-9 && d.cross(a).length() < 0.01 * d.length()
        })
        .map(|(&id, _)| id)
        .collect();
    let mut done: HashSet<Id> = HashSet::new();
    let (mut loops, mut skipped) = (0, 0);
    for e in cand {
        crate::deadline::poll();
        let Some(ed) = m.edges.get(&e) else { continue };
        let (ea, eb) = (ed.a, ed.b);
        if done.contains(&ea) || done.contains(&eb) {
            continue;
        }
        let pieces = ((m.p(eb) - m.p(ea)).length() / length * n as f64).round() as usize;
        if pieces < 2 {
            done.insert(ea);
            done.insert(eb);
            continue;
        }
        match crate::meshedit::strip(m, e) {
            Ok((ring, ..)) => {
                for (x, y) in ring {
                    done.insert(x);
                    done.insert(y);
                }
                m.insert_loop(e, None, (pieces - 1).min(crate::meshedit::MAX_LOOPS))?;
                loops += pieces - 1;
            }
            Err(_) => {
                done.insert(ea);
                done.insert(eb);
                skipped += 1;
            }
        }
    }
    if skipped > 0 {
        notes.push(format!("{skipped} edge{} along the axis aren't part of a strip of four-sided faces, so no loops were cut there", if skipped == 1 { "" } else { "s" }));
    }
    if loops == 0 {
        notes.push("no strip of four-sided faces runs along the axis, so no segments were added".into());
    }
    let fresh: Vec<Id> = m.vertices.keys().copied().filter(|&v| v >= first_new).collect();
    vs.extend(fresh);
    Ok(loops)
}

// ----- does it cut through itself ----------------------------------------------------------------------------------

type Tri = [DVec3; 3];

/// The triangles of every face that touches `vs`; None when there are too many to check.
fn triangles(m: &Model, vs: &BTreeSet<Id>) -> Option<Vec<Tri>> {
    let mut out = vec![];
    for f in m.faces.values() {
        crate::deadline::poll();
        if !f.loops().flatten().any(|v| vs.contains(v)) {
            continue;
        }
        let outer = m.pts(&f.outer);
        let n = crate::geom::newell(&outer);
        if n == DVec3::ZERO {
            continue;
        }
        let holes: Vec<Vec<DVec3>> = f.holes.iter().map(|h| m.pts(h)).collect();
        out.extend(crate::geom::triangulate(&outer, &holes, n));
        if out.len() > MAX_CHECK_TRIANGLES {
            return None;
        }
    }
    Some(out)
}

fn corner(p: DVec3) -> [i64; 3] {
    [(p.x * 1e6).round() as i64, (p.y * 1e6).round() as i64, (p.z * 1e6).round() as i64]
}

/// How many pairs of triangles cross each other (pairs that share a corner don't count). Sweeps along x.
fn count_crossings(tris: &[Tri]) -> usize {
    let boxes: Vec<(DVec3, DVec3)> = tris.iter().map(|t| (t[0].min(t[1]).min(t[2]), t[0].max(t[1]).max(t[2]))).collect();
    let mut order: Vec<usize> = (0..tris.len()).collect();
    order.sort_by(|&i, &j| boxes[i].0.x.total_cmp(&boxes[j].0.x));
    let corners: Vec<[[i64; 3]; 3]> = tris.iter().map(|t| [corner(t[0]), corner(t[1]), corner(t[2])]).collect();
    let mut n = 0;
    for (k, &i) in order.iter().enumerate() {
        crate::deadline::poll();
        for &j in &order[k + 1..] {
            if boxes[j].0.x > boxes[i].1.x + 1e-7 {
                break;
            }
            let (bi, bj) = (&boxes[i], &boxes[j]);
            if bj.0.y > bi.1.y + 1e-7 || bi.0.y > bj.1.y + 1e-7 || bj.0.z > bi.1.z + 1e-7 || bi.0.z > bj.1.z + 1e-7 {
                continue;
            }
            if corners[i].iter().any(|c| corners[j].contains(c)) {
                continue;
            }
            if tri_tri(&tris[i], &tris[j]) {
                n += 1;
                if n >= 10_000 {
                    return n;
                }
            }
        }
    }
    n
}

/// Do two triangles cut through each other? (Coplanar ones don't count.)
fn tri_tri(a: &Tri, b: &Tri) -> bool {
    const EPS: f64 = 1e-7;
    let na = (a[1] - a[0]).cross(a[2] - a[0]);
    let nb = (b[1] - b[0]).cross(b[2] - b[0]);
    if na.length() < 1e-14 || nb.length() < 1e-14 {
        return false;
    }
    let (na, nb) = (na.normalize(), nb.normalize());
    let db: [f64; 3] = [0, 1, 2].map(|i| na.dot(b[i] - a[0])); // b's corners against a's plane
    if db.iter().all(|&d| d > EPS) || db.iter().all(|&d| d < -EPS) {
        return false;
    }
    let da: [f64; 3] = [0, 1, 2].map(|i| nb.dot(a[i] - b[0]));
    if da.iter().all(|&d| d > EPS) || da.iter().all(|&d| d < -EPS) {
        return false;
    }
    let line = na.cross(nb);
    if line.length() < 1e-9 {
        return false;
    }
    let line = line.normalize();
    let (Some(x), Some(y)) = (interval(a, &da, line), interval(b, &db, line)) else { return false };
    x.0.max(y.0) + EPS < x.1.min(y.1)
}

/// Where a triangle (corner distances `d` from the other's plane) crosses that plane, as a span along `line`.
fn interval(t: &Tri, d: &[f64; 3], line: DVec3) -> Option<(f64, f64)> {
    const EPS: f64 = 1e-7;
    let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
    let mut put = |x: f64| {
        lo = lo.min(x);
        hi = hi.max(x);
    };
    for i in 0..3 {
        if d[i].abs() <= EPS {
            put(t[i].dot(line));
        }
        let j = (i + 1) % 3;
        if (d[i] > EPS && d[j] < -EPS) || (d[i] < -EPS && d[j] > EPS) {
            let k = d[i] / (d[i] - d[j]);
            put((t[i] + (t[j] - t[i]) * k).dot(line));
        }
    }
    (lo <= hi).then_some((lo, hi))
}
