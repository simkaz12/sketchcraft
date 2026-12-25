//! `check`: measured facts about a model (or one group), read-only.
//!
//! The small local AI claims things ("the house has three bedrooms", "every room has a door", "the shed is closed").
//! This command measures them, so an eval or the AI box tests a claim against the engine rather than against the
//! words of the commands that were run. It changes nothing, takes no clock (the WASI build has none) and reports
//! the same numbers for the same model, in the same order.
//!
//! What it reports (see `Model::check` for the exact fields):
//!
//! * **parts**: the model is cut into parts: each connected shell of faces (faces that share vertices) inside a group, and
//!   each placed component, with everything placed inside it. A group with several separate shells gets one part per
//!   shell, so a table made of loose boxes is five parts. Past `MAX_PARTS` shells the parts are whole groups instead (and `caps.parts_truncated` says so).
//! * **rooms**: every room (a group on the "Rooms" tag with a floor: floorplan_build and Room mode make them): floor area,
//!   size, level, whether its walls are closed all round, which rooms and the outside it connects to through doorways
//!   and openings, and whether each room can be reached from an exterior door (levels are joined by stairs).
//!   Walls are read from the geometry: a doorway is where a short walk through the wall touches no face, both at
//!   knee height and at head height. Walls that are not along x or y are not seen. The roof is not considered.
//! * **solids**: for every part that is not a flat sheet, closed (every edge shared by exactly two faces, facing the same
//!   way) or open (how many open edges).
//! * **floating**: parts that rest on nothing: not on the ground (lowest point at z = 0, within tolerance) and not
//!   touching, directly or through other parts, anything that is. Judged on bounding boxes, so it never calls
//!   a part floating that a box-shaped neighbour touches.
//! * **overlaps**: parts whose bounding boxes penetrate each other by more than the tolerance on every axis, then
//!   confirmed by a surface test (an edge of one piercing a face of the other, or a corner inside the other) on up to
//!   `MAX_PRECISE_PAIRS` pairs within a work budget. Unconfirmed pairs are listed as `bbox_only`.
//! * **sizes**: the bounding box of everything, of every named group (with its subgroups) and of every part.
//! * **counts**: groups and components by name, doors and windows placed, stairs and their steps.

use crate::geom;
use crate::model::{Definition, Id, Instance, Model};
use crate::rectpoly as rp;
use anyhow::{bail, Result};
use glam::{DMat4, DVec3};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// Default tolerance (metres) for "touching" and "penetrating".
pub const DEFAULT_TOLERANCE: f64 = 0.01;
/// Most parts judged one by one; past it parts are whole groups.
const MAX_PARTS: usize = 2000;
/// Longest lists in the reply.
const MAX_LISTED: usize = 200;
/// A face smaller than this (square metres) is reported as having no area.
const MIN_FACE_AREA: f64 = 1e-12;
const MAX_PAIRS_LISTED: usize = 50;
/// Pairs given the precise surface test, and the work (face tests) all of them may use.
const MAX_PRECISE_PAIRS: usize = 150;
const PRECISE_BUDGET: u64 = 6_000_000;
/// Spacing (metres) of the points a room's walls are probed at, and the shortest stretch that counts as a doorway.
const STEP: f64 = 0.1;
const MIN_PASSAGE: f64 = 0.5;
/// A gap in the outside wall shorter than this is not counted (a jamb that does not quite meet).
const MIN_GAP: f64 = 0.25;

fn r3(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

fn v3(p: DVec3) -> Value {
    json!([r3(p.x), r3(p.y), r3(p.z)])
}

struct Part {
    name: String,
    /// face ids of the shell (empty for a placed component)
    faces: Vec<Id>,
    /// the instance id, for a placed component
    instance: Option<Id>,
    group: Option<Id>,
    min: DVec3,
    max: DVec3,
    closed: bool,
    open_edges: usize,
    /// a flat sheet (a floor face): not a solid, never an overlap
    flat: bool,
    /// a placed door or window: hosted in a wall, so never floating and never an overlap
    opening: bool,
}

impl Part {
    fn id(&self) -> Id {
        self.instance.unwrap_or_else(|| self.faces.first().copied().unwrap_or(0))
    }
}

/// A face's world polygon, for the surface tests.
struct Poly3 {
    outer: Vec<DVec3>,
    holes: Vec<Vec<DVec3>>,
    n: DVec3,
    min: DVec3,
    max: DVec3,
}

/// An upright, axis-aligned face (a wall side), flattened to (u, z) for the doorway probes.
struct Upright {
    coord: f64,
    lo: [f64; 2],
    hi: [f64; 2],
    loops: Vec<Vec<[f64; 2]>>,
}

#[derive(Default)]
struct Uprights {
    /// faces whose normal is along x (their plane is x = coord; u is y), and along y (u is x); sorted by coord
    along: [Vec<Upright>; 2],
}

fn in_loops(loops: &[Vec<[f64; 2]>], p: [f64; 2]) -> bool {
    let mut inside = false;
    for l in loops {
        let mut j = l.len().wrapping_sub(1);
        for i in 0..l.len() {
            let (a, b) = (l[i], l[j]);
            if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0] {
                inside = !inside;
            }
            j = i;
        }
    }
    inside
}

impl Uprights {
    /// Is there any wall face across the walk from `c0` to `c1` (along the axis `axis`'s normal) at across-position `u`, height `z`?
    fn blocked(&self, axis: usize, u: f64, z: f64, c0: f64, c1: f64) -> bool {
        let list = &self.along[axis];
        let (lo, hi) = (c0.min(c1), c0.max(c1));
        let start = list.partition_point(|f| f.coord < lo);
        // a hair off any face edge, so a sample never sits exactly on one
        let p = [u + 3.7e-5, z + 2.9e-5];
        list[start..].iter().take_while(|f| f.coord <= hi).any(|f| p[0] >= f.lo[0] && p[0] <= f.hi[0] && p[1] >= f.lo[1] && p[1] <= f.hi[1] && in_loops(&f.loops, p))
    }
}

struct RoomFacts {
    id: Id,
    name: String,
    z: f64,
    outline: Vec<rp::Pt>,
    area: f64,
    bbox: [f64; 4],
    level: usize,
    wall_h: f64,
    gap_m: f64,
    exterior: f64,
    links: BTreeMap<usize, f64>,
    /// doorways and windows seen in its walls: centre x, y, width, and the room on the other side (None: outside)
    doors: Vec<(f64, f64, f64, Option<usize>)>,
    windows: Vec<(f64, f64, f64, Option<usize>)>,
}

type Run = (Option<usize>, usize, usize);

type Bounds = Option<(DVec3, DVec3)>;

struct PlacedBounds<'a> {
    root: &'a Model,
    own: HashMap<*const Model, Bounds>,
    budget: usize,
}

impl<'a> PlacedBounds<'a> {
    fn new(root: &'a Model) -> Self {
        Self { root, own: HashMap::new(), budget: crate::nesting::MAX_EXPANDED }
    }

    fn of(&mut self, inst: &Instance, def: &'a Definition) -> Bounds {
        let (mut lo, mut hi) = (DVec3::splat(f64::MAX), DVec3::splat(f64::MIN));
        let mut stack: Vec<(&'a Model, DMat4, usize)> = vec![(&def.model, inst.transform, 0)];
        while let Some((model, t, depth)) = stack.pop() {
            crate::deadline::poll();

            if let Some((a, b)) = *self.own.entry(model as *const Model).or_insert_with(|| model.bounds()) {
                for c in 0..8 {
                    let corner = DVec3::new(
                        if c & 1 == 0 { a.x } else { b.x },
                        if c & 2 == 0 { a.y } else { b.y },
                        if c & 4 == 0 { a.z } else { b.z },
                    );
                    let p = t.transform_point3(corner);
                    lo = lo.min(p);
                    hi = hi.max(p);
                }
            }

            if depth >= crate::nesting::MAX_NEST {
                continue;
            }
            for child in model.instances.values() {
                let hidden = child.hidden || child.parent.is_some_and(|g| model.groups.get(&g).is_some_and(|x| x.hidden));
                if hidden || self.budget == 0 {
                    continue;
                }
                let found = self.root.definitions.get(&child.def).or_else(|| model.definitions.get(&child.def));
                if let Some(inner) = found {
                    self.budget -= 1;
                    stack.push((&inner.model, t * child.transform, depth + 1));
                }
            }
        }
        (lo.x <= hi.x).then_some((lo, hi))
    }
}

impl Model {
    /// Measured facts about the model, or about `group` and what is inside it. See the module doc. Read-only.
    pub fn check(&self, group: Option<Id>, tolerance: Option<f64>) -> Result<Value> {
        self.check_in(self, group, tolerance)
    }

    pub(crate) fn check_in(&self, root: &Model, group: Option<Id>, tolerance: Option<f64>) -> Result<Value> {
        let tol = tolerance.unwrap_or(DEFAULT_TOLERANCE);
        if !(0.0001..=1.0).contains(&tol) {
            bail!("tolerance is between 0.0001 and 1 metre");
        }
        let scope: Option<BTreeSet<Id>> = match group {
            Some(g) => {
                if !self.groups.contains_key(&g) {
                    bail!("{g} is not a group");
                }
                Some(self.subtree(g))
            }
            None => None,
        };
        let (parts, truncated) = self.check_parts(root, scope.as_ref());
        crate::deadline::poll();

        // ----- sizes --------------------------------------------------------------------------------------------
        let overall = parts.iter().fold(None, |acc: Option<(DVec3, DVec3)>, p| Some(acc.map_or((p.min, p.max), |(l, h)| (l.min(p.min), h.max(p.max)))));
        let mut gbox: BTreeMap<Id, (DVec3, DVec3, bool, usize)> = BTreeMap::new(); // min, max, all closed, solids
        for p in &parts {
            let mut at = p.group;
            let mut hops = 0;
            while let Some(g) = at {
                let e = gbox.entry(g).or_insert((p.min, p.max, true, 0));
                e.0 = e.0.min(p.min);
                e.1 = e.1.max(p.max);
                if !p.flat && !p.opening && p.instance.is_none() {
                    e.2 &= p.closed;
                    e.3 += 1;
                }
                at = self.groups.get(&g).and_then(|x| x.parent);
                hops += 1;
                if hops > crate::model::MAX_GROUP_DEPTH {
                    break;
                }
            }
        }
        let group_rows: Vec<Value> = gbox
            .iter()
            .take(MAX_LISTED)
            .map(|(g, (lo, hi, closed, solids))| {
                json!({"id": g, "name": self.groups[g].name, "parent": self.groups[g].parent, "min": v3(*lo), "max": v3(*hi), "size": v3(*hi - *lo),
                       "closed": if *solids == 0 { Value::Null } else { json!(*closed) }})
            })
            .collect();

        // ----- counts -------------------------------------------------------------------------------------------
        let in_scope = |g: Option<Id>| scope.as_ref().is_none_or(|s| g.is_some_and(|g| s.contains(&g)));
        let mut group_names: BTreeMap<String, usize> = BTreeMap::new();
        for (id, g) in &self.groups {
            if scope.as_ref().is_none_or(|s| s.contains(id)) {
                *group_names.entry(g.name.clone()).or_default() += 1;
            }
        }
        let mut comps: BTreeMap<String, usize> = BTreeMap::new();
        let (mut doors, mut windows) = (0usize, 0usize);
        for i in self.instances.values().filter(|i| in_scope(i.parent) && !i.hidden) {
            let Some(def) = root.definitions.get(&i.def) else { continue };
            *comps.entry(def.name.clone()).or_default() += 1;
            match crate::doorwin::sized(def) {
                Some(("door", ..)) => doors += 1,
                Some(("window", ..)) => windows += 1,
                _ => {}
            }
        }
        let openings: Vec<Value> = parts
            .iter()
            .filter(|p| p.opening)
            .take(MAX_LISTED)
            .map(|p| {
                let kind = p.instance.and_then(|i| self.instances.get(&i)).and_then(|i| root.definitions.get(&i.def)).and_then(crate::doorwin::sized).map(|k| k.0).unwrap_or("opening");
                let c = (p.min + p.max) / 2.0;
                json!({"id": p.id(), "kind": kind, "center": v3(c), "size": v3(p.max - p.min), "sill_m": r3(p.min.z)})
            })
            .collect();
        let stairs: Vec<Value> = self
            .groups
            .iter()
            .filter(|(id, g)| g.name.to_lowercase().starts_with("stair") && scope.as_ref().is_none_or(|s| s.contains(id)))
            .filter_map(|(id, g)| {
                let (lo, hi, ..) = gbox.get(id)?;
                // the treads: distinct heights of up-facing flat faces in the stair's groups
                let sub = self.subtree(*id);
                let mut levels: BTreeSet<i64> = BTreeSet::new();
                for (fid, f) in &self.faces {
                    if f.group.is_some_and(|x| sub.contains(&x)) && self.normal(*fid).z > 0.99 {
                        levels.insert((self.p(f.outer[0]).z * 1000.0).round() as i64);
                    }
                }
                let steps = levels.len().saturating_sub(usize::from(levels.contains(&((lo.z * 1000.0).round() as i64))));
                let rise = hi.z - lo.z;
                Some(json!({"id": id, "name": g.name, "min": v3(*lo), "max": v3(*hi), "size": v3(*hi - *lo), "rise_m": r3(rise), "steps": steps,
                            "step_rise_m": if steps > 0 { json!(r3(rise / steps as f64)) } else { Value::Null }}))
            })
            .collect();

        // ----- solids -------------------------------------------------------------------------------------------
        let solids: Vec<&Part> = parts.iter().filter(|p| !p.flat && !p.opening && p.instance.is_none()).collect();
        let open: Vec<Value> = solids.iter().filter(|p| !p.closed).take(MAX_LISTED).map(|p| json!({"id": p.id(), "name": p.name, "open_edges": p.open_edges})).collect();
        let n_open = solids.iter().filter(|p| !p.closed).count();

        // ----- floating and overlaps ----------------------------------------------------------------------------
        let idx: Vec<usize> = (0..parts.len()).filter(|&i| !parts[i].opening).collect();
        let mut by_x = idx.clone();
        by_x.sort_by(|&a, &b| parts[a].min.x.total_cmp(&parts[b].min.x).then(a.cmp(&b)));
        let mut held_by: Vec<Vec<usize>> = vec![Vec::new(); parts.len()]; // held_by[q] = parts q holds up
        let mut cand: Vec<(usize, usize)> = Vec::new();
        for (k, &i) in by_x.iter().enumerate() {
            crate::deadline::poll();
            for &j in &by_x[k + 1..] {
                if parts[j].min.x > parts[i].max.x + tol {
                    break;
                }
                let (a, b) = (&parts[i], &parts[j]);
                if a.min.y > b.max.y + tol || b.min.y > a.max.y + tol {
                    continue;
                }
                // a holds b up when it reaches b's underside and does not start above it
                let holds = |q: &Part, p: &Part| q.max.z >= p.min.z - tol && q.min.z <= p.min.z + tol;
                if holds(a, b) {
                    held_by[i].push(j);
                }
                if holds(b, a) {
                    held_by[j].push(i);
                }
                let pen = |lo: f64, hi: f64, lo2: f64, hi2: f64| hi.min(hi2) - lo.max(lo2) > tol;
                if !a.flat && !b.flat && pen(a.min.x, a.max.x, b.min.x, b.max.x) && pen(a.min.y, a.max.y, b.min.y, b.max.y) && pen(a.min.z, a.max.z, b.min.z, b.max.z) {
                    cand.push((i.min(j), i.max(j)));
                }
            }
        }
        let mut grounded = vec![false; parts.len()];
        let mut stack: Vec<usize> = idx.iter().copied().filter(|&i| parts[i].min.z <= tol).collect();
        for &i in &stack {
            grounded[i] = true;
        }
        while let Some(q) = stack.pop() {
            for &p in &held_by[q] {
                if !grounded[p] {
                    grounded[p] = true;
                    stack.push(p);
                }
            }
        }
        let floating: Vec<&Part> = idx.iter().filter(|&&i| !grounded[i]).map(|&i| &parts[i]).collect();
        cand.sort();
        cand.dedup();
        let mut budget = PRECISE_BUDGET;
        let mut polys: HashMap<usize, Vec<Poly3>> = HashMap::new();
        let (mut confirmed, mut bbox_only) = (Vec::new(), Vec::new());
        for (n, &(i, j)) in cand.iter().enumerate() {
            crate::deadline::poll();
            let (a, b) = (&parts[i], &parts[j]);
            let depth = [a.max.x.min(b.max.x) - a.min.x.max(b.min.x), a.max.y.min(b.max.y) - a.min.y.max(b.min.y), a.max.z.min(b.max.z) - a.min.z.max(b.min.z)];
            let hit = if n < MAX_PRECISE_PAIRS && budget > 0 {
                polys.entry(i).or_insert_with(|| self.poly3(&parts[i]));
                polys.entry(j).or_insert_with(|| self.poly3(&parts[j]));
                self.surfaces_meet(a, &polys[&i], b, &polys[&j], &mut budget)
            } else {
                None
            };
            let row = json!({"a": {"id": a.id(), "name": a.name}, "b": {"id": b.id(), "name": b.name}, "depth": [r3(depth[0]), r3(depth[1]), r3(depth[2])]});
            if hit == Some(true) {
                confirmed.push(row);
            } else {
                bbox_only.push(row);
            }
        }

        // ----- rooms --------------------------------------------------------------------------------------------
        let rooms = self.check_rooms(scope.as_ref(), &gbox);

        // ----- the verdict --------------------------------------------------------------------------------------
        let mut problems: Vec<String> = Vec::new();
        if n_open > 0 {
            problems.push(format!("{n_open} solid part(s) are open: {}", solids.iter().filter(|p| !p.closed).take(3).map(|p| p.name.clone()).collect::<Vec<_>>().join(", ")));
        }
        if !floating.is_empty() {
            problems.push(format!("{} part(s) float: {}", floating.len(), floating.iter().take(3).map(|p| p.name.clone()).collect::<Vec<_>>().join(", ")));
        }
        if !confirmed.is_empty() {
            problems.push(format!("{} pair(s) of parts overlap", confirmed.len()));
        }
        for r in rooms["list"].as_array().into_iter().flatten() {
            if r["enclosed"] == false {
                problems.push(format!("room {} is not enclosed", r["name"]));
            }
        }
        if let Some(u) = rooms["unreachable"].as_array().filter(|u| !u.is_empty()) {
            problems.push(format!("{} room(s) cannot be reached from an exterior door: {}", u.len(), u.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")));
        }

        // faces with no real area (a sliver collapsed to a line or a point)
        let tiny: Vec<Id> = self.faces.iter().filter(|(_, f)| in_scope(f.group) && geom::area(&self.pts(&f.outer)) < MIN_FACE_AREA).map(|(&id, _)| id).collect();
        if !tiny.is_empty() {
            problems.push(format!("{} face(s) have no area: {}", tiny.len(), tiny.iter().take(3).map(|i| i.to_string()).collect::<Vec<_>>().join(", ")));
        }

        let listed = |v: &[Value], n: usize| v.iter().take(n).cloned().collect::<Vec<_>>();
        Ok(json!({
            "units": if self.units.is_empty() { "m" } else { self.units.as_str() },
            "scope": group.map(|g| json!({"group": g, "name": self.groups[&g].name})),
            "tolerance_m": tol,
            "bounds": overall.map(|(lo, hi)| json!({"min": v3(lo), "max": v3(hi), "size": v3(hi - lo)})),
            "groups": group_rows,
            "parts": {
                "count": parts.len(),
                "list": parts.iter().take(MAX_LISTED).map(|p| json!({"id": p.id(), "name": p.name, "kind": if p.instance.is_some() { "component" } else { "shell" },
                    "min": v3(p.min), "max": v3(p.max), "size": v3(p.max - p.min),
                    "closed": if p.flat || p.instance.is_some() { Value::Null } else { json!(p.closed) }})).collect::<Vec<_>>(),
            },
            "counts": {"groups": group_names.values().sum::<usize>(), "by_group_name": group_names, "components": comps.values().sum::<usize>(), "by_component": comps,
                       "doors": doors, "windows": windows, "stairs": stairs.len()},
            "stairs": stairs,
            "openings": openings,
            "rooms": rooms,
            "solids": {"checked": solids.len(), "closed": solids.len() - n_open, "open": n_open, "all_closed": n_open == 0, "open_parts": open},
            "floating": {"count": floating.len(), "parts": floating.iter().take(MAX_LISTED).map(|p| json!({"id": p.id(), "name": p.name, "bottom_z": r3(p.min.z)})).collect::<Vec<_>>()},
            "overlaps": {"count": confirmed.len(), "bbox_only": bbox_only.len(), "pairs": listed(&confirmed, MAX_PAIRS_LISTED), "bbox_only_pairs": listed(&bbox_only, MAX_PAIRS_LISTED),
                         "pairs_tested": cand.len().min(MAX_PRECISE_PAIRS)},
            "zero_area_faces": {"count": tiny.len(), "faces": tiny.iter().take(MAX_LISTED).collect::<Vec<_>>()},
            "caps": {"parts_truncated": truncated, "max_parts": MAX_PARTS, "lists_capped_at": MAX_LISTED},
            "problems": problems,
            "clean": problems.is_empty(),
        }))
    }

    // ----- parts ------------------------------------------------------------------------------------------------

    fn check_parts(&self, root: &Model, scope: Option<&BTreeSet<Id>>) -> (Vec<Part>, bool) {
        let live = |g: Option<Id>| match g {
            Some(g) => scope.is_none_or(|s| s.contains(&g)) && !self.groups.get(&g).is_some_and(|x| x.hidden),
            None => scope.is_none(),
        };
        let faces: Vec<Id> = self.faces.iter().filter(|(_, f)| !f.hidden && f.outer.len() >= 3 && live(f.group)).map(|(id, _)| *id).collect();
        // shells: faces joined by shared vertices
        let mut slot: HashMap<Id, usize> = HashMap::new();
        let mut dsu: Vec<usize> = Vec::new();
        fn find(d: &mut [usize], mut x: usize) -> usize {
            while d[x] != x {
                d[x] = d[d[x]];
                x = d[x];
            }
            x
        }
        for &f in &faces {
            crate::deadline::poll();
            let face = &self.faces[&f];
            let mut first: Option<usize> = None;
            for &v in face.loops().flatten() {
                let s = *slot.entry(v).or_insert_with(|| {
                    dsu.push(dsu.len());
                    dsu.len() - 1
                });
                match first {
                    None => first = Some(s),
                    Some(a) => {
                        let (ra, rb) = (find(&mut dsu, a), find(&mut dsu, s));
                        if ra != rb {
                            dsu[rb.max(ra)] = rb.min(ra);
                        }
                    }
                }
            }
        }
        let mut shells: BTreeMap<usize, Vec<Id>> = BTreeMap::new();
        for &f in &faces {
            let s = slot[&self.faces[&f].outer[0]];
            shells.entry(find(&mut dsu, s)).or_default().push(f);
        }
        let mut shells: Vec<Vec<Id>> = shells.into_values().collect();
        shells.sort_by_key(|s| s[0]);
        let truncated = shells.len() > MAX_PARTS;
        if truncated {
            let mut by_group: BTreeMap<Option<Id>, Vec<Id>> = BTreeMap::new();
            for &f in &faces {
                by_group.entry(self.faces[&f].group).or_default().push(f);
            }
            shells = by_group.into_values().collect();
            shells.sort_by_key(|s| s[0]);
        }
        let mut per_group: BTreeMap<Option<Id>, usize> = BTreeMap::new();
        for s in &shells {
            *per_group.entry(self.faces[&s[0]].group).or_default() += 1;
        }
        let mut seen: BTreeMap<Option<Id>, usize> = BTreeMap::new();
        let mut parts = Vec::new();
        for s in shells {
            crate::deadline::poll();
            let group = self.faces[&s[0]].group;
            let base = group.map(|g| self.groups[&g].name.clone()).unwrap_or_else(|| "(ungrouped)".to_string());
            let k = seen.entry(group).or_default();
            *k += 1;
            let name = if per_group[&group] > 1 { format!("{base} [{k}]") } else { base };
            let (mut lo, mut hi) = (DVec3::splat(f64::MAX), DVec3::splat(f64::MIN));
            let mut directed: HashMap<(Id, Id), u32> = HashMap::new();
            for f in &s {
                for l in self.faces[f].loops() {
                    for p in self.pts(l) {
                        lo = lo.min(p);
                        hi = hi.max(p);
                    }
                    for i in 0..l.len() {
                        let (a, b) = (l[i], l[(i + 1) % l.len()]);
                        if a != b {
                            *directed.entry((a, b)).or_default() += 1;
                        }
                    }
                }
            }
            let open_edges = directed.iter().filter(|(&(a, b), &n)| n != 1 || directed.get(&(b, a)) != Some(&1)).count();
            let flat = (hi - lo).min_element() < 1e-3;
            parts.push(Part { name, faces: s, instance: None, group, min: lo, max: hi, closed: open_edges == 0, open_edges, flat, opening: false });
        }
        let mut placed = PlacedBounds::new(root);
        for (&id, inst) in &self.instances {
            if inst.hidden || !live(inst.parent) {
                continue;
            }
            let Some(def) = root.definitions.get(&inst.def) else { continue };
            let Some((lo, hi)) = placed.of(inst, def) else { continue };
            let name = if inst.name.is_empty() { def.name.clone() } else { inst.name.clone() };
            parts.push(Part { name, faces: Vec::new(), instance: Some(id), group: inst.parent, min: lo, max: hi, closed: true, open_edges: 0, flat: false, opening: crate::doorwin::sized(def).is_some() });
        }
        (parts, truncated)
    }

    // ----- overlaps: the precise test ---------------------------------------------------------------------------

    fn poly3(&self, p: &Part) -> Vec<Poly3> {
        p.faces
            .iter()
            .map(|f| {
                let face = &self.faces[f];
                let outer = self.pts(&face.outer);
                let holes: Vec<Vec<DVec3>> = face.holes.iter().map(|h| self.pts(h)).collect();
                let (lo, hi) = outer.iter().fold((DVec3::splat(f64::MAX), DVec3::splat(f64::MIN)), |(l, h), q| (l.min(*q), h.max(*q)));
                Poly3 { outer, holes, n: self.normal(*f), min: lo, max: hi }
            })
            .collect()
    }

    /// Do the surfaces of two parts meet: an edge of one pierces a face of the other, or a corner of one is inside the
    /// other? None when the work budget ran out first.
    fn surfaces_meet(&self, a: &Part, pa: &[Poly3], b: &Part, pb: &[Poly3], budget: &mut u64) -> Option<bool> {
        for (x, px, y, py) in [(a, pa, b, pb), (b, pb, a, pa)] {
            // x's edges against y's faces
            let mut seen: HashSet<(Id, Id)> = HashSet::new();
            for f in &x.faces {
                for l in self.faces[f].loops() {
                    for i in 0..l.len() {
                        let (u, v) = (l[i], l[(i + 1) % l.len()]);
                        if u == v || !seen.insert((u.min(v), u.max(v))) {
                            continue;
                        }
                        let (p, q) = (self.p(u), self.p(v));
                        let (slo, shi) = (p.min(q), p.max(q));
                        if slo.cmpgt(y.max).any() || shi.cmplt(y.min).any() {
                            continue;
                        }
                        for fy in py {
                            if *budget == 0 {
                                return None;
                            }
                            *budget -= 1;
                            if slo.cmpgt(fy.max).any() || shi.cmplt(fy.min).any() {
                                continue;
                            }
                            if segment_pierces(p, q, fy) {
                                return Some(true);
                            }
                        }
                    }
                }
            }
            // x's corners inside y (needs y closed)
            if y.closed {
                let mut corners: Vec<DVec3> = px.iter().flat_map(|f| f.outer.iter().copied()).collect();
                corners.sort_by(|p, q| p.x.total_cmp(&q.x).then(p.y.total_cmp(&q.y)).then(p.z.total_cmp(&q.z)));
                corners.dedup();
                for c in corners.into_iter().take(64) {
                    if c.cmplt(y.min + DVec3::splat(DEFAULT_TOLERANCE)).any() || c.cmpgt(y.max - DVec3::splat(DEFAULT_TOLERANCE)).any() {
                        continue;
                    }
                    if *budget < py.len() as u64 {
                        return None;
                    }
                    *budget -= py.len() as u64;
                    if point_inside(c, py) {
                        return Some(true);
                    }
                }
            }
        }
        Some(false)
    }

    // ----- rooms ------------------------------------------------------------------------------------------------

    fn uprights(&self) -> Uprights {
        let mut out = Uprights::default();
        for (&fid, f) in &self.faces {
            crate::deadline::poll();
            if f.hidden || f.outer.len() < 3 || f.group.is_some_and(|g| self.groups.get(&g).is_some_and(|x| x.hidden)) {
                continue;
            }
            let n = self.normal(fid);
            if n.z.abs() > 0.2 {
                continue;
            }
            let axis = if n.x.abs() > 0.98 {
                0
            } else if n.y.abs() > 0.98 {
                1
            } else {
                continue;
            };
            let flat = |p: &DVec3| if axis == 0 { [p.y, p.z] } else { [p.x, p.z] };
            let outer = self.pts(&f.outer);
            let coord = outer.iter().map(|p| if axis == 0 { p.x } else { p.y }).sum::<f64>() / outer.len() as f64;
            let mut loops = vec![outer.iter().map(flat).collect::<Vec<_>>()];
            loops.extend(f.holes.iter().map(|h| self.pts(h).iter().map(flat).collect::<Vec<_>>()));
            let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
            for p in &loops[0] {
                for k in 0..2 {
                    lo[k] = lo[k].min(p[k]);
                    hi[k] = hi[k].max(p[k]);
                }
            }
            out.along[axis].push(Upright { coord, lo, hi, loops });
        }
        for l in &mut out.along {
            l.sort_by(|a, b| a.coord.total_cmp(&b.coord));
        }
        out
    }

    fn check_rooms(&self, scope: Option<&BTreeSet<Id>>, gbox: &BTreeMap<Id, (DVec3, DVec3, bool, usize)>) -> Value {
        let infos: Vec<_> = self.rooms().into_iter().filter(|r| scope.is_none_or(|s| s.contains(&r.id))).collect();
        if infos.is_empty() {
            return json!({"count": 0, "list": [], "connections": [], "levels": 0, "exterior_doors": 0, "exterior_windows": 0, "unreachable": [], "all_reachable": Value::Null, "all_enclosed": Value::Null});
        }
        let walls = self.uprights();
        let mut zs: Vec<f64> = infos.iter().map(|r| r.z).collect();
        zs.sort_by(f64::total_cmp);
        let mut levels: Vec<f64> = Vec::new();
        for z in zs {
            if levels.last().is_none_or(|l| z - l > 0.05) {
                levels.push(z);
            }
        }
        let mut rooms: Vec<RoomFacts> = infos
            .iter()
            .map(|r| {
                let mut outline = r.outline.clone();
                if rp::signed_area(&outline) < 0.0 {
                    outline.reverse();
                }
                let level = levels.iter().position(|l| (r.z - l).abs() <= 0.05).unwrap_or(0);
                RoomFacts { id: r.id, name: r.name.clone(), z: r.z, area: r.area, bbox: rp::bbox(&outline), outline, level, wall_h: 0.0, gap_m: 0.0, exterior: 0.0, links: BTreeMap::new(), doors: Vec::new(), windows: Vec::new() }
            })
            .collect();
        let mut outside_links: BTreeSet<usize> = BTreeSet::new();
        for i in 0..rooms.len() {
            crate::deadline::poll();
            // how tall its walls are: upright faces tall enough to be a wall, that start at its floor, near its outline
            let bb = rooms[i].bbox;
            let z = rooms[i].z;
            let mut wall_h = 0.0f64;
            for (axis, list) in walls.along.iter().enumerate() {
                for f in list {
                    let (lo_c, hi_c) = if axis == 0 { (bb[0] - 0.5, bb[2] + 0.5) } else { (bb[1] - 0.5, bb[3] + 0.5) };
                    if f.coord < lo_c || f.coord > hi_c {
                        continue;
                    }
                    let (ulo, uhi) = if axis == 0 { (bb[1] - 0.5, bb[3] + 0.5) } else { (bb[0] - 0.5, bb[2] + 0.5) };
                    if f.hi[0] < ulo || f.lo[0] > uhi {
                        continue;
                    }
                    if f.hi[1] - f.lo[1] >= 1.8 && f.lo[1] <= z + 0.3 && f.hi[1] > z {
                        wall_h = wall_h.max(f.hi[1] - z);
                    }
                }
            }
            rooms[i].wall_h = wall_h;
            if wall_h == 0.0 {
                // no walls: the whole outline is a gap
                let per: f64 = (0..rooms[i].outline.len()).map(|k| dist(rooms[i].outline[k], rooms[i].outline[(k + 1) % rooms[i].outline.len()])).sum();
                rooms[i].gap_m = per;
                continue;
            }
            let (h_low, h_door, h_mid, h_top) = (z + 0.15, z + wall_h.min(2.0) * 0.9, z + 1.3_f64.min(wall_h * 0.5), z + wall_h * 0.9);
            let pts = rooms[i].outline.clone();
            for k in 0..pts.len() {
                let (a, b) = (pts[k], pts[(k + 1) % pts.len()]);
                let len = dist(a, b);
                if len < 2.0 * STEP {
                    continue;
                }
                let (dx, dy) = ((b[0] - a[0]) / len, (b[1] - a[1]) / len);
                let (nx, ny) = (dy, -dx); // outward for a counter-clockwise outline
                let along_x = dx.abs() > dy.abs();
                let axis = if along_x { 1 } else { 0 };
                let samples = ((len - 0.1) / STEP).floor() as usize + 1;
                let mut run: Option<Run> = None;
                let mut runs: Vec<Run> = Vec::new();
                let mut wrun: Option<Run> = None;
                let mut wruns: Vec<Run> = Vec::new();
                let mut gap = 0usize;
                for s in 0..samples {
                    let t = 0.05 + s as f64 * STEP;
                    let (px, py) = (a[0] + dx * t, a[1] + dy * t);
                    let (c0, c1, u) = if along_x { (py - ny * 0.05, py + ny * 0.5, px) } else { (px - nx * 0.05, px + nx * 0.5, py) };
                    let out = [px + nx * 0.5, py + ny * 0.5];
                    let other: Option<usize> = (0..rooms.len()).find(|&j| j != i && rooms[j].level == rooms[i].level && rp::contains(&rooms[j].outline, out));
                    if other.is_none() && rp::contains(&rooms[i].outline, out) {
                        // a notch of its own: not a wall to the outside
                        run = close(run, &mut runs);
                        wrun = close(wrun, &mut wruns);
                        continue;
                    }
                    let free = |h: f64| !walls.blocked(axis, u, h, c0, c1);
                    if other.is_none() && free(h_top) {
                        gap += 1;
                    }
                    if free(h_low) && free(h_door) {
                        run = match run {
                            Some((o, n, st)) if o == other => Some((o, n + 1, st)),
                            r => {
                                close(r, &mut runs);
                                Some((other, 1, s))
                            }
                        };
                    } else {
                        run = close(run, &mut runs);
                    }
                    // a window: wall below it and above it, open between
                    if !free(h_low) && free(h_mid) && !free(h_top) {
                        wrun = match wrun {
                            Some((o, n, st)) if o == other => Some((o, n + 1, st)),
                            r => {
                                close(r, &mut wruns);
                                Some((other, 1, s))
                            }
                        };
                    } else {
                        wrun = close(wrun, &mut wruns);
                    }
                }
                close(run, &mut runs);
                close(wrun, &mut wruns);
                let centre = |n: usize, st: usize| {
                    let t = 0.05 + (st as f64 + (n as f64 - 1.0) / 2.0) * STEP;
                    (a[0] + dx * t, a[1] + dy * t)
                };
                for (o, n, st) in wruns {
                    if n as f64 * STEP >= 0.3 {
                        let (cx, cy) = centre(n, st);
                        rooms[i].windows.push((cx, cy, n as f64 * STEP, o));
                    }
                }
                rooms[i].gap_m += gap as f64 * STEP;
                for (o, n, st) in runs {
                    let w = n as f64 * STEP;
                    if w < MIN_PASSAGE {
                        continue;
                    }
                    let (cx, cy) = centre(n, st);
                    rooms[i].doors.push((cx, cy, w, o));
                    match o {
                        Some(j) => {
                            let e = rooms[i].links.entry(j).or_insert(0.0);
                            *e = e.max(w);
                        }
                        None => {
                            rooms[i].exterior = rooms[i].exterior.max(w);
                            outside_links.insert(i);
                        }
                    }
                }
            }
        }
        // a doorway seen from one side is a doorway from the other
        for i in 0..rooms.len() {
            let ls: Vec<(usize, f64)> = rooms[i].links.iter().map(|(j, w)| (*j, *w)).collect();
            for (j, w) in ls {
                let e = rooms[j].links.entry(i).or_insert(0.0);
                *e = e.max(w);
            }
        }
        // stairs join the levels
        let mut stair_links: Vec<(usize, usize)> = Vec::new();
        for (id, g) in &self.groups {
            if !g.name.to_lowercase().starts_with("stair") {
                continue;
            }
            let Some((lo, hi, ..)) = gbox.get(id) else { continue };
            if hi.z - lo.z < 0.3 {
                continue;
            }
            let near = |r: &RoomFacts, pad: f64| r.bbox[0] - pad <= hi.x && r.bbox[2] + pad >= lo.x && r.bbox[1] - pad <= hi.y && r.bbox[3] + pad >= lo.y;
            let low: Vec<usize> = (0..rooms.len()).filter(|&i| (rooms[i].z - lo.z).abs() < 0.35 && near(&rooms[i], 0.4)).collect();
            let up: Vec<usize> = (0..rooms.len()).filter(|&i| (rooms[i].z - hi.z).abs() < 0.35 && near(&rooms[i], 1.6)).collect();
            for &a in &low {
                for &b in &up {
                    stair_links.push((a, b));
                }
            }
        }
        // reachable from an exterior door
        let mut seen = vec![false; rooms.len()];
        let mut stack: Vec<usize> = outside_links.iter().copied().collect();
        for &i in &stack {
            seen[i] = true;
        }
        while let Some(i) = stack.pop() {
            let mut next: Vec<usize> = rooms[i].links.keys().copied().collect();
            next.extend(stair_links.iter().filter_map(|&(a, b)| if a == i { Some(b) } else if b == i { Some(a) } else { None }));
            for j in next {
                if !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            }
        }
        let unreachable: Vec<String> = (0..rooms.len()).filter(|&i| !seen[i]).map(|i| rooms[i].name.clone()).collect();
        let list: Vec<Value> = rooms
            .iter()
            .enumerate()
            .map(|(i, r)| {
                let mut to: Vec<String> = r.links.keys().map(|j| rooms[*j].name.clone()).collect();
                to.sort();
                if r.exterior > 0.0 {
                    to.push("outside".to_string());
                }
                let enclosed = r.wall_h > 0.0 && r.gap_m < MIN_GAP;
                json!({"id": r.id, "name": r.name, "level": r.level, "z": r3(r.z), "area_m2": r3(r.area), "area_ft2": r3(r.area / (0.3048 * 0.3048)),
                       "size": [r3(r.bbox[2] - r.bbox[0]), r3(r.bbox[3] - r.bbox[1])], "wall_height_m": r3(r.wall_h),
                       "enclosed": enclosed, "gap_to_outside_m": r3(r.gap_m), "exterior_door": r.exterior > 0.0, "connects_to": to, "reachable": seen[i],
                       "doors": r.doors.iter().map(|d| json!({"at": [r3(d.0), r3(d.1)], "width_m": r3(d.2), "to": d.3.map(|j| rooms[j].name.clone()).unwrap_or_else(|| "outside".into())})).collect::<Vec<_>>(),
                       "windows": r.windows.iter().map(|d| json!({"at": [r3(d.0), r3(d.1)], "width_m": r3(d.2), "to": d.3.map(|j| rooms[j].name.clone()).unwrap_or_else(|| "outside".into())})).collect::<Vec<_>>()})
            })
            .collect();
        let mut conns: Vec<Value> = Vec::new();
        for (i, r) in rooms.iter().enumerate() {
            for (j, w) in &r.links {
                if *j > i {
                    conns.push(json!({"a": r.name, "b": rooms[*j].name, "width_m": r3(*w)}));
                }
            }
            if r.exterior > 0.0 {
                conns.push(json!({"a": r.name, "b": "outside", "width_m": r3(r.exterior)}));
            }
        }
        json!({
            "count": rooms.len(), "list": list, "connections": conns, "levels": levels.len(), "exterior_doors": outside_links.len(),
            "unreachable": unreachable, "all_reachable": unreachable.is_empty(), "all_enclosed": list.iter().all(|r| r["enclosed"] == true),
            "total_area_m2": r3(rooms.iter().map(|r| r.area).sum::<f64>()),
            "exterior_windows": rooms.iter().map(|r| r.windows.iter().filter(|w| w.3.is_none()).count()).sum::<usize>(),
        })
    }
}

fn dist(a: rp::Pt, b: rp::Pt) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt()
}

fn close(run: Option<Run>, runs: &mut Vec<Run>) -> Option<Run> {
    if let Some(r) = run {
        runs.push(r);
    }
    None
}

/// Is `p` inside the polygon with its holes, in the face's plane (dropping the axis the normal points along most)?
fn in_face(p: DVec3, f: &Poly3) -> bool {
    let drop = if f.n.x.abs() >= f.n.y.abs() && f.n.x.abs() >= f.n.z.abs() {
        0
    } else if f.n.y.abs() >= f.n.z.abs() {
        1
    } else {
        2
    };
    let flat = |q: &DVec3| match drop {
        0 => [q.y, q.z],
        1 => [q.x, q.z],
        _ => [q.x, q.y],
    };
    let mut loops = vec![f.outer.iter().map(flat).collect::<Vec<_>>()];
    loops.extend(f.holes.iter().map(|h| h.iter().map(flat).collect::<Vec<_>>()));
    in_loops(&loops, flat(&p))
}

/// Does the segment p..q cross the face's interior (not just touch its plane at an end)?
fn segment_pierces(p: DVec3, q: DVec3, f: &Poly3) -> bool {
    let d = f.n.dot(q - p);
    if d.abs() < 1e-12 {
        return false;
    }
    let t = f.n.dot(f.outer[0] - p) / d;
    if t <= 1e-6 || t >= 1.0 - 1e-6 {
        return false;
    }
    in_face(p + (q - p) * t, f)
}

/// Is `c` inside the closed surface made of `faces` (an odd number of crossings along a slightly tilted ray)?
fn point_inside(c: DVec3, faces: &[Poly3]) -> bool {
    let dir = DVec3::new(1.0, 0.000731, 0.000419);
    let far = c + dir * 1.0e4;
    faces.iter().filter(|f| {
        if f.max.x < c.x || f.min.y > c.y.max(far.y) || f.max.y < c.y.min(far.y) || f.max.z < c.z.min(far.z) || f.min.z > c.z.max(far.z) {
            return false;
        }
        let d = f.n.dot(dir);
        if d.abs() < 1e-12 {
            return false;
        }
        let t = f.n.dot(f.outer[0] - c) / d;
        t > 1e-9 && in_face(c + dir * t, f)
    }).count() % 2 == 1
}

#[cfg(test)]
mod tiny_face_tests {
    use crate::model::{Face, Model};
    use glam::DVec3;

    #[test]
    fn check_lists_a_face_with_no_area() {
        let mut m = Model::default();
        let ids: Vec<_> = [DVec3::ZERO, DVec3::new(1e-8, 0.0, 0.0), DVec3::new(0.0, 1e-8, 0.0)].iter().map(|&p| m.vertex_in(p, None)).collect();
        let f = m.new_id();
        m.faces.insert(f, Face { outer: ids, ..Default::default() });
        let r = m.check(None, None).unwrap();
        assert_eq!(r["clean"], false, "{r}");
        assert_eq!(r["zero_area_faces"]["count"], 1, "{r}");
    }
}
