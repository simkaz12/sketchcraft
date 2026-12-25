//! Components that cut openings (SketchUp's "cut opening"): a window or door
//! dropped on a wall makes a hole in it, and in a thick wall goes through to
//! the wall's other face, with reveals (the sides of the opening) between.
//!
//! The opening's outline is the component's back: the biggest face lying on
//! one of its own base planes (x, y or z = 0), placed in the world. Cutting
//! draws that outline on the wall the way the Line tool would (which splits
//! the face, or notches it where the outline meets the wall's edge) and
//! removes the piece inside.

use anyhow::{anyhow, bail, Result};
use glam::{DMat4, DVec2, DVec3};
use std::collections::BTreeSet;

use crate::geom;
use crate::model::{pairs, Face, Id, Model};

/// How far off a face's plane a component's back may float and still sit on it, in metres.
const FLAT_TOL: f64 = 0.02;
/// How far behind the face it is cut into the wall's other face may be, in metres (nearest, farthest).
const BEHIND: (f64, f64) = (0.005, 0.6);
/// How closely two corners must meet along a plane to be one corner, in metres.
const CORNER_TOL: f64 = 1e-5;

/// Does the segment a-b lie along one of the edges of the closed outline `rim` (within 0.1 mm)?
fn along_rim(a: DVec3, b: DVec3, rim: &[DVec3]) -> bool {
    let on = |p: DVec3, s: DVec3, e: DVec3| {
        let d = e - s;
        let len2 = d.length_squared();
        if len2 < 1e-18 {
            return false;
        }
        let t = (p - s).dot(d) / len2;
        (-1e-6..=1.0 + 1e-6).contains(&t) && (s + d * t).distance(p) < 1e-4
    };
    // both ends and the middle on the outline (it may carry extra corners along the foot)
    let near = |p: DVec3| (0..rim.len()).any(|k| on(p, rim[k], rim[(k + 1) % rim.len()]));
    near(a) && near(b) && near((a + b) * 0.5)
}

/// The open ring at a component's base, in its own coordinates: a hole's mouth (SketchUp's bench dog hole, a socket).
/// The edges lying on the component's z = 0 plane that only one of its faces uses, joined into one closed loop, with
/// no face of the component on that plane. None if there's no such ring (a solid part has none), or more than one.
pub fn open_rim(def: &Model) -> Option<Vec<DVec3>> {
    use std::collections::HashMap;
    let on = |v: Id| def.p(v).z.abs() < 1e-6;
    if def.faces.values().any(|f| !f.outer.is_empty() && f.outer.iter().all(|&v| on(v))) {
        return None;
    }
    let key = |a: Id, b: Id| if a < b { (a, b) } else { (b, a) };
    let mut uses: HashMap<(Id, Id), usize> = HashMap::new();
    for f in def.faces.values() {
        for l in f.loops() {
            for (a, b) in crate::model::pairs(l) {
                *uses.entry(key(a, b)).or_default() += 1;
            }
        }
    }
    let rim: Vec<(Id, Id)> = def.edges.values().filter(|e| on(e.a) && on(e.b) && uses.get(&key(e.a, e.b)) == Some(&1)).map(|e| (e.a, e.b)).collect();
    if rim.len() < 3 {
        return None;
    }
    let mut next: HashMap<Id, Vec<Id>> = HashMap::new();
    for &(a, b) in &rim {
        next.entry(a).or_default().push(b);
        next.entry(b).or_default().push(a);
    }
    // one loop: every corner has two rim edges, and walking round visits them all
    if next.values().any(|v| v.len() != 2) {
        return None;
    }
    let start = rim[0].0;
    let (mut prev, mut at) = (start, rim[0].1);
    let mut ring = vec![start];
    while at != start {
        if ring.len() > rim.len() {
            return None;
        }
        ring.push(at);
        let n = &next[&at];
        let go = if n[0] == prev { n[1] } else { n[0] };
        prev = at;
        at = go;
    }
    (ring.len() == rim.len()).then(|| ring.iter().map(|&v| def.p(v)).collect())
}

/// The back outline of a component's geometry, in its own coordinates.
pub fn back_outline(def: &Model) -> Option<Vec<DVec3>> {
    let mut best: Option<(f64, Vec<DVec3>)> = None;
    for f in def.faces.values() {
        let pts: Vec<DVec3> = f.outer.iter().map(|v| def.p(*v)).collect();
        if pts.len() < 3 {
            continue;
        }
        // on x = 0, y = 0 or z = 0?
        let on = (0..3).any(|k| pts.iter().all(|p| p[k].abs() < 1e-6));
        if !on {
            continue;
        }
        let a = geom::area(&pts);
        if best.as_ref().is_none_or(|(b, _)| a > *b) {
            best = Some((a, pts));
        }
    }
    best.map(|(_, p)| p)
}

fn inside(p: DVec2, ring: &[DVec2]) -> bool {
    let mut c = false;
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        if (a.y > p.y) != (b.y > p.y) && p.x < a.x + (p.y - a.y) / (b.y - a.y) * (b.x - a.x) {
            c = !c;
        }
    }
    c
}

/// Draw `outline` on the faces of its plane in `group`, then delete the
/// pieces now inside it. Returns how many were removed.
pub(crate) fn cut_on_plane(m: &mut Model, outline: &[DVec3], n: DVec3, group: Option<Id>) -> Result<usize> {
    let keep = m.active_group;
    m.active_group = group;
    let r = (|| {
        for i in 0..outline.len() {
            m.draw_line(outline[i], outline[(i + 1) % outline.len()])?;
        }
        let (u, v) = geom::basis(n);
        let to2 = |p: DVec3| DVec2::new(p.dot(u), p.dot(v));
        let ring: Vec<DVec2> = outline.iter().map(|p| to2(*p)).collect();
        let w = n.dot(outline[0]);
        // faces on this plane whose middle is inside the outline, and that
        // don't reach outside it
        let dead: Vec<Id> = m
            .faces
            .iter()
            .filter(|(_, f)| f.group == group)
            .filter(|(id, f)| {
                let pts: Vec<DVec3> = f.outer.iter().map(|x| m.p(*x)).collect();
                pts.iter().all(|p| (p.dot(n) - w).abs() < 1e-5) && m.normal(**id).dot(n).abs() > 1.0 - 1e-6 && {
                    let c = to2(geom::centroid(&pts));
                    inside(c, &ring) && pts.iter().all(|p| {
                        let q = to2(*p);
                        // on or inside (corners of the outline sit on its edge)
                        inside(q, &ring) || ring.iter().zip(ring.iter().cycle().skip(1)).any(|(a, b)| {
                            let d = *b - *a;
                            let t = ((q - *a).dot(d) / d.length_squared()).clamp(0.0, 1.0);
                            (*a + d * t).distance(q) < 1e-5
                        })
                    })
                }
            })
            .map(|(id, _)| *id)
            .collect();
        for id in &dead {
            m.faces.remove(id);
        }
        Ok(dead.len())
    })();
    m.active_group = keep;
    r
}

/// Cut the opening for a component placed with `transform` against face
/// `host`; through the wall when the face behind is near and parallel.
/// Returns how many faces were opened (1, or 2 through a thick wall).
pub fn cut(m: &mut Model, def: &Model, transform: DMat4, host: Id) -> Result<usize> {
    // a door or window in a remembered wall is part of it, not a hand edit: the wall can still be rebuilt (#263)
    let group = m.faces.get(&host).and_then(|f| f.group);
    let fresh = group.and_then(|g| m.groups.get(&g)?.recipe.as_ref().map(|r| (g, glam::DMat4::from_cols_array(&r.frame), r.print))).filter(|&(g, frame, print)| m.part_print(g, frame) == print);
    let r = cut_into(m, def, transform, host);
    if let (Ok(_), Some((g, frame, _))) = (&r, fresh) {
        let print = m.part_print(g, frame);
        if let Some(r) = m.groups.get_mut(&g).and_then(|g| g.recipe.as_mut()) {
            r.print = print;
        }
    }
    r
}

fn cut_into(m: &mut Model, def: &Model, transform: DMat4, host: Id) -> Result<usize> {
    let Some(local) = back_outline(def) else { bail!("this component has no flat back to cut an opening with") };
    let f = m.faces.get(&host).cloned().ok_or_else(|| anyhow::anyhow!("no face {host}"))?;
    let n = m.normal(host);
    let w = n.dot(m.p(f.outer[0]));
    let mut outline: Vec<DVec3> = local.iter().map(|p| transform.transform_point3(*p)).collect();
    // the back sits on the wall: flatten it onto the face's plane (it may float a hair off)
    if outline.iter().any(|p| (p.dot(n) - w).abs() > FLAT_TOL) {
        bail!("the component's back isn't on that face");
    }
    for p in &mut outline {
        *p -= n * (p.dot(n) - w);
    }
    // the wall face's own outline, before the cut: an opening edge lying along it (a door's foot) gets no reveal
    let rim = m.pts(&f.outer);
    let group = f.group;
    // an opening whose foot is on the wall's own foot (a door) is cut out of the faces as a region (holes and other
    // doors on the face don't matter); drawing its lines instead lets the line tool close loops through the
    // outlines left by earlier doors, or through the hole of a closed wall's bottom
    let foot = (0..outline.len()).any(|i| along_rim(outline[i], outline[(i + 1) % outline.len()], &rim));
    let cut_region = |m: &mut Model, poly: &[DVec3]| -> Result<usize> {
        let keep = m.active_group;
        m.active_group = group;
        let r = m.remove_footprint(poly);
        m.active_group = keep;
        r
    };
    let mut opened = if foot { cut_region(m, &outline)? } else { cut_on_plane(m, &outline, n, group)? };
    if opened == 0 {
        bail!("the opening doesn't fit on that face");
    }
    // a thick wall: the parallel face behind, within 60 cm, that the opening's middle crosses
    let c = geom::centroid(&outline);
    let (u, v) = geom::basis(n);
    let behind = m
        .faces
        .iter()
        .filter(|(_, g)| g.group == group)
        .filter_map(|(id, g)| {
            let gn = m.normal(*id);
            if gn.dot(n) > -1.0 + 1e-6 {
                return None;
            }
            let d = w - n.dot(m.p(g.outer[0])); // how far back
            if !(BEHIND.0..=BEHIND.1).contains(&d) {
                return None;
            }
            let ring: Vec<DVec2> = g.outer.iter().map(|x| DVec2::new(m.p(*x).dot(u), m.p(*x).dot(v))).collect();
            inside(DVec2::new(c.dot(u), c.dot(v)), &ring).then_some(d)
        })
        .fold(None, |a: Option<f64>, d| Some(a.map_or(d, |a| a.min(d))));
    if let Some(d) = behind {
        let back: Vec<DVec3> = outline.iter().map(|p| *p - n * d).collect();
        opened += if foot { cut_region(m, &back)? } else { cut_on_plane(m, &back, -n, group)? };
        // reveals: a side face for each edge of the opening, facing into it
        let keep = m.active_group;
        m.active_group = group;
        let mut feet: Vec<[DVec3; 2]> = Vec::new();
        for i in 0..outline.len() {
            let j = (i + 1) % outline.len();
            let quad = [outline[i], outline[j], back[j], back[i]];
            // along the wall's own edge (a door's foot on the floor) there is no side to fill: the quad lies on the
            // wall's bottom face, so drawing it splits that face, and the piece across the doorway goes (kept as a
            // reveal it lay across the opening and left the wall with open edges)
            if along_rim(outline[i], outline[j], &rim) {
                if let Err(e) = m.remove_footprint(&quad) {
                    m.active_group = keep;
                    return Err(e);
                }
                feet.push([outline[i], outline[j]]);
                feet.push([back[i], back[j]]);
                continue;
            }
            if let Ok(id) = m.add_polygon(&quad) {
                let mid = (quad[0] + quad[1] + quad[2] + quad[3]) / 4.0;
                if m.normal(id).dot(c - n * (d / 2.0) - mid) < 0.0 {
                    if let Some(face) = m.faces.get_mut(&id) {
                        face.reverse();
                    }
                }
            }
        }
        // the doorway's foot has no face on either side now; edges left behind along it would let a later cut close
        // a loop through them (a face with the doorway filled in)
        for [p, q] in feet {
            m.drop_loose_edges_along(p, q);
        }
        m.active_group = keep;
    }
    Ok(opened)
}


/// How far from the outlines a face may reach to still be among the faces `Scope` offers: a hole's other side is up to `BEHIND.1`
/// behind it, and a back may float `FLAT_TOL` off the face.
const SCOPE_MARGIN: f64 = BEHIND.1 + 2.0 * FLAT_TOL;

/// The id the next thing made will have (`next_id` is the last one handed out).
fn first_new_id(m: &Model) -> Id {
    m.next_id.saturating_add(1)
}

/// The faces that finding, filling and cutting openings look at, so that a command moving or deleting many of them
/// doesn't go over the whole model for each one: those that reach the outlines' box when the scope is made (the box
/// of every outline, and `SCOPE_MARGIN` round it), and the faces made since (their ids are higher than any then).
pub(crate) struct Scope {
    near: Vec<Id>,
    since: Id,
    /// the box the faces were chosen by
    lo: DVec3,
    hi: DVec3,
}

impl Scope {
    pub(crate) fn around<'a>(m: &Model, outlines: impl IntoIterator<Item = &'a Vec<DVec3>>) -> Self {
        let (lo, hi) = outlines.into_iter().flatten().fold((DVec3::MAX, DVec3::MIN), |(lo, hi), p| (lo.min(*p), hi.max(*p)));
        let (lo, hi) = (lo - DVec3::splat(SCOPE_MARGIN), hi + DVec3::splat(SCOPE_MARGIN));
        let reaches = |f: &Face| {
            let (flo, fhi) = f.outer.iter().map(|&v| m.p(v)).fold((DVec3::MAX, DVec3::MIN), |(l, h), p| (l.min(p), h.max(p)));
            flo.cmple(hi).all() && fhi.cmpge(lo).all()
        };
        let near = m.faces.iter().filter(|(_, f)| { crate::deadline::poll(); reaches(f) }).map(|(&id, _)| id).collect();
        Scope { near, since: first_new_id(m), lo, hi }
    }

    /// The faces in scope, by id.
    pub(crate) fn faces<'a>(&'a self, m: &'a Model) -> impl Iterator<Item = (Id, &'a Face)> + 'a {
        self.near.iter().filter_map(|&id| m.faces.get(&id).map(|f| (id, f))).chain(m.faces.range(self.since..).map(|(&id, f)| (id, f)))
    }

    /// Run `work` with the model cut down to what is in scope, and put the rest back after (whatever `work` does, even
    /// if it is stopped half way): each line it draws then goes over the corners, lines and faces round the openings,
    /// not over the whole model. What stays: the faces in scope and those made since, every face that shares a corner with
    /// one of them (so no change reaches a face that is out of sight), the lines and corners they use, and what else
    /// reaches the box. Ids are never reused, so what was set aside goes back as it was.
    pub(crate) fn only_near<T>(&self, m: &mut Model, work: impl FnOnce(&mut Model) -> T) -> T {
        let reaches = |a: DVec3, b: DVec3| a.min(b).cmple(self.hi).all() && a.max(b).cmpge(self.lo).all();
        let mut kept_corners: BTreeSet<Id> = m.vertices.iter().filter(|(_, v)| reaches(v.p, v.p)).map(|(&id, _)| id).collect();
        let near: BTreeSet<Id> = self.near.iter().copied().filter(|id| m.faces.contains_key(id)).chain(m.faces.range(self.since..).map(|(&id, _)| id)).collect();
        for id in &near {
            kept_corners.extend(m.faces[id].loops().flatten().copied());
        }
        // faces that touch a corner that stays stay too, with their corners
        let touching: Vec<Id> = m.faces.iter().filter(|(id, f)| !near.contains(id) && f.loops().flatten().any(|v| kept_corners.contains(v))).map(|(&id, _)| id).collect();
        let kept_faces: BTreeSet<Id> = near.into_iter().chain(touching).collect();
        for id in &kept_faces {
            kept_corners.extend(m.faces[id].loops().flatten().copied());
        }
        let keeps_edge = |m: &Model, e: &crate::model::Edge, corners: &BTreeSet<Id>| corners.contains(&e.a) || corners.contains(&e.b) || reaches(m.p(e.a), m.p(e.b));
        let kept_edges: BTreeSet<Id> = m.edges.iter().filter(|(_, e)| keeps_edge(m, e, &kept_corners)).map(|(&id, _)| id).collect();
        for id in &kept_edges {
            kept_corners.extend([m.edges[id].a, m.edges[id].b]);
        }
        let aside = (
            split_off(&mut m.faces, |id| !kept_faces.contains(id)),
            split_off(&mut m.edges, |id| !kept_edges.contains(id)),
            split_off(&mut m.vertices, |id| !kept_corners.contains(id)),
        );
        let done = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| work(m)));
        m.faces.extend(aside.0);
        m.edges.extend(aside.1);
        m.vertices.extend(aside.2);
        done.unwrap_or_else(|e| std::panic::resume_unwind(e))
    }

    /// The faces in scope as they are now, to put back if what follows can't be finished (see `Undo`).
    pub(crate) fn undo_point(&self, m: &Model) -> Undo {
        Undo { saved: self.faces(m).map(|(id, f)| (id, f.clone())).collect(), since: first_new_id(m) }
    }
}

/// Take out of `map` the entries whose id `out` says go.
fn split_off<V>(map: &mut std::collections::BTreeMap<Id, V>, out: impl Fn(&Id) -> bool) -> std::collections::BTreeMap<Id, V> {
    let (gone, kept) = std::mem::take(map).into_iter().partition(|(id, _)| out(id));
    *map = kept;
    gone
}

/// The faces in scope at a moment: `restore` puts them back and drops the faces made since.
pub(crate) struct Undo {
    saved: Vec<(Id, Face)>,
    since: Id,
}

impl Undo {
    pub(crate) fn restore(self, m: &mut Model) {
        m.faces.split_off(&self.since);
        m.faces.extend(self.saved);
    }
}

/// The faces round a hole that a component cut: the face it was cut in, its corners in the outline's order, and (in
/// a thick wall) the face behind with its corners.
pub(crate) struct Hole {
    /// the face on the component's side of the wall
    pub front: Id,
    ring: Vec<Id>,
    back: Option<(Id, Vec<Id>)>,
}

/// The ids of `f`'s corners that meet the points of `outline` (one each, in order), when it has a corner at every one.
fn corners_on(m: &Model, f: &Face, outline: &[DVec3], n: DVec3) -> Option<Vec<Id>> {
    let ids: Vec<Id> = f.loops().flatten().copied().collect();
    outline
        .iter()
        .map(|o| {
            ids.iter().copied().find(|&v| {
                let d = m.p(v) - *o;
                (d - n * d.dot(n)).length() < CORNER_TOL
            })
        })
        .collect()
}

/// The hole a component with this back outline (world points) cut, found by the corners it left in the faces round
/// it. None when nothing is cut there: the outline floats over solid wall, or the wall is gone.
pub(crate) fn find_hole(m: &Model, scope: &Scope, outline: &[DVec3]) -> Option<Hole> {
    let n = geom::newell(outline).normalize_or_zero();
    if n == DVec3::ZERO {
        return None;
    }
    let w = n.dot(outline[0]);
    // the cheap tests (how far off the plane) before the dear one (the face's normal)
    let (front, ring) = scope
        .faces(m)
        .filter(|(id, f)| f.outer.len() >= 3 && (n.dot(m.p(f.outer[0])) - w).abs() <= FLAT_TOL && m.normal(*id).dot(n).abs() > 1.0 - 1e-6)
        .find_map(|(id, f)| corners_on(m, f, outline, n).map(|ring| (id, ring)))?;
    let (nf, group) = (m.normal(front), m.faces[&front].group);
    let wf = nf.dot(m.p(ring[0]));
    let back = scope
        .faces(m)
        .filter(|(id, f)| f.group == group && f.outer.len() >= 3 && (BEHIND.0..=BEHIND.1).contains(&(wf - nf.dot(m.p(f.outer[0])))) && m.normal(*id).dot(nf) < -1.0 + 1e-6)
        .find_map(|(id, f)| corners_on(m, f, outline, nf).map(|ring| (id, ring)));
    Some(Hole { front, ring, back })
}

/// Close a hole: its reveals go, and the faces it was cut from are made whole again, each face's piece joined to the
/// face round it (a doorway's foot too, which the cut took out of the wall's bottom). Returns the sides of the outline's
/// lines, for `drop_spent` to remove, with the corners, once nothing uses them: that is left to the caller, so that
/// filling many holes goes over the model's lines and corners once, not once each. A hole that can't be filled leaves
/// only its faces changed (`Scope::undo_point` puts them back).
pub(crate) fn fill(m: &mut Model, scope: &Scope, hole: &Hole) -> Result<BTreeSet<(Id, Id)>> {
    let Hole { front, ring, back } = hole;
    let sides = |ring: &[Id]| -> Vec<(Id, Id)> { pairs(ring).collect() };
    let mut feet: Vec<[Id; 4]> = Vec::new();
    let mut keys: BTreeSet<(Id, Id)> = sides(ring).into_iter().map(|(a, b)| (a.min(b), a.max(b))).collect();
    if let Some((_, behind)) = back {
        keys.extend(sides(behind).into_iter().map(|(a, b)| (a.min(b), a.max(b))));
        let n = ring.len();
        for i in 0..n {
            let j = (i + 1) % n;
            keys.insert((ring[i].min(behind[i]), ring[i].max(behind[i])));
            let want = [ring[i], ring[j], behind[j], behind[i]];
            let reveal = scope.faces(m).find(|(_, f)| f.holes.is_empty() && f.outer.len() == 4 && same_corners(&f.outer, &want)).map(|(id, _)| id);
            match reveal {
                Some(id) => {
                    m.faces.remove(&id);
                }
                // no reveal along the wall's own edge (a doorway's foot): the face it was cut out of is missing a piece
                None => feet.push(want),
            }
        }
    }
    patch(m, *front, ring)?;
    if let Some((face, behind)) = back {
        patch(m, *face, behind)?;
    }
    for quad in feet {
        let across = |m: &Model, (a, b): (Id, Id), not: Option<Id>| scope.faces(m).find(|(id, f)| Some(*id) != not && f.uses_edge(a, b)).map(|(id, _)| id);
        let like = across(m, (quad[0], quad[3]), None).ok_or_else(|| anyhow!("nothing under the doorway to join its floor to"))?;
        let floor = patch(m, like, &quad)?;
        // the doorway ran right across the wall's foot: its floor joins the piece on the other side too (if they
        // don't lie flat together they stay two faces, as they were)
        if let Some(other) = across(m, (quad[1], quad[2]), Some(floor)) {
            m.heal(floor, other, (quad[1].min(quad[2]), quad[1].max(quad[2])));
        }
    }
    Ok(keys)
}

/// Do these corners and `quad` name the same set of corners?
fn same_corners(outer: &[Id], quad: &[Id; 4]) -> bool {
    outer.iter().all(|v| quad.contains(v)) && quad.iter().all(|v| outer.contains(v))
}

/// After `fill`ed holes: the lines on `spent` (the sides `fill` returned) that no face in scope uses any more go, and the
/// corners nothing uses with them.
pub(crate) fn drop_spent(m: &mut Model, scope: &Scope, spent: &BTreeSet<(Id, Id)>) {
    let mut used = BTreeSet::new();
    for (_, f) in scope.faces(m) {
        used.extend(f.loops().flat_map(|l| pairs(l)).map(|(a, b)| (a.min(b), a.max(b))).filter(|k| spent.contains(k)));
    }
    m.edges.retain(|_, e| {
        let k = (e.a.min(e.b), e.a.max(e.b));
        !spent.contains(&k) || used.contains(&k)
    });
    m.gc();
}

/// A face on `ring` (corners that face `like` has a piece of), turned the way `like` faces and joined into it.
/// Returns the face that is left.
fn patch(m: &mut Model, like: Id, ring: &[Id]) -> Result<Id> {
    let mut outer = ring.to_vec();
    if geom::newell(&m.pts(&outer)).dot(m.normal(like)) < 0.0 {
        outer.reverse();
    }
    let (group, material) = m.faces.get(&like).map(|f| (f.group, f.material.clone())).ok_or_else(|| anyhow!("no face {like}"))?;
    let (a, b) = pairs(&outer).find(|&(a, b)| m.faces[&like].uses_edge(a, b)).ok_or_else(|| anyhow!("the faces round the hole don't meet where it was cut"))?;
    let id = m.new_id();
    m.faces.insert(id, Face { outer, group, material, ..Default::default() });
    m.heal(id, like, (a.min(b), a.max(b))).map(|h| h.keep).ok_or_else(|| anyhow!("the faces round the hole don't join up"))
}

/// The face a component with this back outline (world points) sits on and within: the one whose plane it lies in
/// (within `FLAT_TOL`), with its middle on the face and every corner inside the face's extent. None in the open air,
/// over a hole, or partly off the wall's end.
pub(crate) fn host_under(m: &Model, scope: &Scope, outline: &[DVec3]) -> Option<Id> {
    let n = geom::newell(outline).normalize_or_zero();
    if n == DVec3::ZERO {
        return None;
    }
    let w = n.dot(outline[0]);
    let c = geom::centroid(outline);
    let (u, v) = geom::basis(n);
    let ext = |pts: &[DVec3]| geom::to2d(pts, u, v).iter().fold((DVec2::MAX, DVec2::MIN), |(lo, hi), q| (lo.min(*q), hi.max(*q)));
    let (out_lo, out_hi) = ext(outline);
    scope
        .faces(m)
        .filter(|(id, f)| f.outer.len() >= 3 && (n.dot(m.p(f.outer[0])) - w).abs() <= FLAT_TOL && m.normal(*id).dot(n).abs() > 1.0 - 1e-6)
        .find(|&(id, f)| {
            let on_face = c - n * (n.dot(c) - n.dot(m.p(f.outer[0])));
            let (lo, hi) = ext(&m.pts(&f.outer));
            m.contains(id, on_face) && out_lo.cmpge(lo - DVec2::splat(CORNER_TOL)).all() && out_hi.cmple(hi + DVec2::splat(CORNER_TOL)).all()
        })
        .map(|(id, _)| id)
}

fn lowest_between(ring: &[DVec3], along: DVec3, from: f64, to: f64) -> Option<f64> {
    let mut lowest: Option<f64> = None;
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        let (sa, sb) = (along.dot(a), along.dot(b));
        if sa.max(sb) < from || sa.min(sb) > to {
            continue;
        }
        let heights = if (sb - sa).abs() < 1e-12 {
            [a.z, b.z]
        } else {
            [from, to].map(|s| a.lerp(b, ((s - sa) / (sb - sa)).clamp(0.0, 1.0)).z)
        };
        let here = heights[0].min(heights[1]);
        lowest = Some(lowest.map_or(here, |z: f64| z.min(here)));
    }
    lowest
}

pub(crate) fn foot_under(m: &Model, scope: &Scope, outline: &[DVec3]) -> Option<f64> {
    let n = geom::newell(outline).normalize_or_zero();
    if n == DVec3::ZERO || n.z.abs() > 1e-6 {
        return None;
    }

    let w = n.dot(outline[0]);
    let along = DVec3::Z.cross(n).normalize();
    let (from, to) = outline.iter().map(|p| along.dot(*p)).fold((f64::MAX, f64::MIN), |(lo, hi), s| (lo.min(s), hi.max(s)));
    let top = outline.iter().map(|p| p.z).fold(f64::MIN, f64::max);
    let under_head = along * ((from + to) / 2.0) + n * w + DVec3::Z * (top - CORNER_TOL);

    let (_, host) = scope
        .faces(m)
        .filter(|(id, f)| f.outer.len() >= 3 && (n.dot(m.p(f.outer[0])) - w).abs() <= FLAT_TOL && m.normal(*id).dot(n).abs() > 1.0 - 1e-6)
        .find(|&(id, f)| m.contains(id, under_head - n * (n.dot(under_head) - n.dot(m.p(f.outer[0])))))?;

    lowest_between(&m.pts(&host.outer), along, from, to)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rect(e: &mut crate::Engine, x: f64) {
        let r = e.exec_json(&json!({"cmd": "rect", "from": [x, 0, 0], "to": [x + 1.0, 1.0, 0]}).to_string());
        assert_eq!(r["ok"], true, "{r}");
    }

    #[test]
    fn scope_holds_the_faces_that_reach_the_outlines_and_those_made_later() {
        let mut e = crate::Engine::new();
        (rect(&mut e, 0.0), rect(&mut e, 100.0));
        let outline = vec![DVec3::new(0.2, 0.2, 0.0), DVec3::new(0.8, 0.2, 0.0), DVec3::new(0.8, 0.8, 0.0)];
        let scope = Scope::around(&e.model, [&outline]);
        let near: Vec<Id> = scope.faces(&e.model).map(|(id, _)| id).collect();
        assert_eq!((e.model.faces.len(), near.len()), (2, 1), "the face a hundred metres off is left out");
        rect(&mut e, 200.0);
        assert_eq!(scope.faces(&e.model).count(), 2, "a face made since is in");
    }

    #[test]
    fn an_undo_point_puts_the_faces_back_and_drops_those_made_since() {
        let mut e = crate::Engine::new();
        rect(&mut e, 0.0);
        let outline = vec![DVec3::new(0.2, 0.2, 0.0), DVec3::new(0.8, 0.2, 0.0), DVec3::new(0.8, 0.8, 0.0)];
        let scope = Scope::around(&e.model, [&outline]);
        let before = e.model.faces.clone();
        let undo = scope.undo_point(&e.model);
        let id = *e.model.faces.keys().next().unwrap();
        e.model.faces.get_mut(&id).unwrap().hidden = true;
        rect(&mut e, 5.0);
        undo.restore(&mut e.model);
        assert_eq!(e.model.faces.len(), before.len());
        assert_eq!(e.model.faces[&id].hidden, before[&id].hidden);
    }
}
