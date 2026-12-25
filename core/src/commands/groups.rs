//! Groups and components: making, placing, opening and closing them, and picking what is in the model.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;
use crate::replace::{Replaced, Target};
use crate::editing::PlacingFrame;

/// `triangles`: the most it answers (a reply of about 9 MB; Cloth drape takes 60,000), and the most groups and
/// placements it takes
const MAX_TRIANGLES: usize = 100_000;
const MAX_TRIANGLE_IDS: usize = 1000;
/// `triangles` answers points to a micrometre: far under what a plugin can use, and a third of the reply's size
const TRIANGLE_STEP: f64 = 1e6;

fn replaced_reply(done: Replaced) -> Value {
    let mut reply = json!({"component": done.component, "replaced": done.ids});
    if done.ids.is_empty() {
        reply["unchanged"] = json!(true);
    }
    if done.holes_left > 0 {
        reply["holes_left"] = json!(done.holes_left);
    }
    done.repair.add_to(&mut reply);
    reply
}

impl Engine {
    pub(super) fn run_groups(&mut self, cmd: Command) -> Result<Value> {
        match cmd {
            Command::Edit { id } => return self.open_for_editing(id),
            Command::Close { all } => return Ok(self.close_editing(all)),
            Command::Components => return Ok(self.components()),
            _ => {}
        }
        let self_untrusted = self.untrusted;
        let frame = PlacingFrame::of(&self.model, &self.open_path);
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::BeginGroup { name } => {
                let n = name.unwrap_or_else(|| format!("Group {}", m.groups.len() + 1));
                json!({"group": m.begin_group(n)})
            }
            Command::EndGroup => {
                // back out one level (to the group this one sits in)
                m.active_group = m.active_group.and_then(|g| m.groups.get(&g)).and_then(|g| g.parent);
                json!({})
            }
            Command::Group { ids, name } => {
                m.check_unlocked(&ids)?;
                let n = name.unwrap_or_else(|| format!("Group {}", m.groups.len() + 1));
                json!({"group": m.group(&ids, n)?})
            }
            Command::Faces { group, facing, outlines, edges } => {
                let dir = facing.map(|f| v3(f).normalize_or_zero());
                let list: Vec<Value> = m
                    .faces
                    .iter()
                    .filter(|(_, f)| group.is_none() || f.group == group)
                    .map(|(&id, _)| id)
                    .filter(|&id| dir.map_or(true, |d| m.normal(id).dot(d) > 0.94))
                    .map(|id| {
                        let f = &m.faces[&id];
                        let r = |v: DVec3| [round(v.x), round(v.y), round(v.z)];
                        let mut o = json!({
                            "id": id,
                            "normal": r(m.normal(id)),
                            "center": r(m.center(id)),
                            "area": round(m.face_area(id)),
                            "points": f.outer.len(),
                            "holes": f.holes.len(),
                            "group": f.group,
                            "material": f.material,
                            "tag": m.group_tag(f.group),
                        });
                        if f.hidden {
                            o["hidden"] = json!(true);
                        }
                        if outlines {
                            let r = |v: DVec3| if edges { v.to_array() } else { r(v) };
                            o["outer"] = json!(m.pts(&f.outer).into_iter().map(r).collect::<Vec<_>>());
                            o["inner"] = json!(f.holes.iter().map(|h| m.pts(h).into_iter().map(r).collect::<Vec<_>>()).collect::<Vec<_>>());
                            if edges {
                                o["normal"] = json!(m.normal(id).to_array());
                                o["corners"] = json!(f.loops().collect::<Vec<_>>());
                            }
                        }
                        o
                    })
                    .collect();
                let mut out = json!({"faces": list});
                if edges {
                    let at = |id: Id| m.vertices.get(&id).map_or([0.0; 3], |v| v.p.to_array());
                    let list: Vec<Value> = m
                        .edges
                        .iter()
                        .filter(|(_, e)| group.is_none() || e.group == group)
                        .map(|(&id, e)| {
                            let mut o = json!({"id": id, "a": e.a, "b": e.b, "from": at(e.a), "to": at(e.b), "group": e.group});
                            for (k, on) in [("soft", e.soft), ("hidden", e.hidden)] {
                                if on {
                                    o[k] = json!(true);
                                }
                            }
                            o
                        })
                        .collect();
                    out["edges"] = json!(list);
                }
                out
            }
            Command::Triangles { ids } => {
                if ids.len() > MAX_TRIANGLE_IDS {
                    bail!("pick at most {MAX_TRIANGLE_IDS} groups and components");
                }
                let want: std::collections::HashSet<Id> = ids.into_iter().collect();
                // a root face is picked through its group or one around it; a component's face, through its top-level
                // placement (its owner)
                let picked = |f: &crate::components::WFace| {
                    want.contains(&f.owner) || f.face.and_then(|id| m.faces.get(&id)).is_some_and(|x| m.ancestors(x.group).iter().any(|g| want.contains(g)))
                };
                let mut tris: Vec<[f64; 9]> = Vec::new();
                let mut truncated = false;
                'faces: for f in m.world_faces().iter().filter(|f| f.normal.length_squared() >= 1e-18 && picked(f)) {
                    for [a, b, c] in crate::geom::triangulate(&f.outer, &f.holes, f.normal) {
                        if tris.len() == MAX_TRIANGLES {
                            truncated = true;
                            break 'faces;
                        }
                        tris.push([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z].map(|v| (v * TRIANGLE_STEP).round() / TRIANGLE_STEP));
                    }
                }
                json!({"triangles": tris, "total": tris.len(), "truncated": truncated})
            }
            Command::Pick { at, facing } => {
                let p = v3(at);
                let dir = facing.map(|f| v3(f).normalize_or_zero());
                let candidates: Vec<Id> = m
                    .faces
                    .keys()
                    .copied()
                    .filter(|&id| dir.map_or(true, |d| m.normal(id).dot(d) > 0.94))
                    .collect();
                let on = candidates.iter().copied().find(|&id| m.contains(id, p));
                let face = on.or_else(|| {
                    candidates.iter().copied().min_by(|a, b| {
                        m.center(*a).distance(p).partial_cmp(&m.center(*b).distance(p)).unwrap()
                    })
                });
                let Some(face) = face else { bail!("no face there") };
                json!({"face": face, "exact": on.is_some()})
            }
            Command::Copy { group, by, name } => json!({"group": m.with_deadline(self_untrusted.then_some(UNTRUSTED_COPY_SECONDS), |m| m.copy_group(group, v3(by), name))?}),
            Command::MakeComponent { ids, name } => {
                let ctx = self.ctx;
                let n = name.unwrap_or_else(|| format!("Component {}", self.model.definitions.len() + 1));
                let inst = self.model.with_deadline(self_untrusted.then_some(UNTRUSTED_COPY_SECONDS), |root| root.make_component_in(ctx, &ids, n))?;
                let placed = &self.model.container(ctx).instances[&inst];
                // `origin`: where the component's own zero is in the model
                json!({"instance": inst, "component": placed.def, "origin": placed.transform.w_axis.truncate().to_array()})
            }
            Command::Place { component, at, rotate, name, host, center, tilt } => {
                let key = match &component {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                let Some(def) = m.find_definition(&key) else { bail!("no component {key}") };
                frame.check(m, def)?;
                let (instance, opening) = m.keep_closed(|m| {
                    let i = m.place_at(def, v3(at), rotate, name, center, tilt)?;
                    frame.settle(m, i);
                    Ok((i, place_cut(m, i, host)))
                })?;
                json!({"instance": instance, "opening": opening})
            }
            Command::PlaceMany { component, spots, center } => {
                if spots.len() > 5000 {
                    bail!("that is {} placements; the most in one go is 5000", spots.len());
                }
                if spots.iter().any(|s| !s.at.iter().chain(s.up.iter().flatten()).all(|v| v.is_finite()) || !s.rotate.is_finite() || !(s.scale.is_finite() && s.scale > 0.0)) {
                    bail!("every placement needs finite numbers and a size above zero");
                }
                let key = match &component {
                    Value::String(s) => s.clone(),
                    other => other.to_string(),
                };
                let Some(def) = m.find_definition(&key) else { bail!("no component {key}") };
                let list: Vec<_> = spots.iter().map(|s| (v3(s.at), s.up.map(v3), s.rotate, s.scale)).collect();
                // the placed parts stay inside what the model can hold (a huge spot or size would put a corner far past it)
                if let Some((lo, hi)) = m.definitions.get(&def).and_then(|d| d.model.bounds()) {
                    let reach = lo.abs().max(hi.abs()).max_element();
                    if list.iter().any(|(at, _, _, scale)| !at.abs().max_element().is_finite() || at.abs().max_element() + reach * scale * 2.0 > crate::model::MAX_COORD) {
                        bail!("that would put a placed component past the largest size the model can hold, so it was not done");
                    }
                }
                frame.check(m, def)?;
                let ids = m.place_many(def, &list, center)?;
                ids.iter().for_each(|&i| frame.settle(m, i));
                json!({"placed": ids.len(), "instances": ids})
            }
            Command::ComponentFaceMe { id, on } => {
                let shadowed = m.has_own(id);
                let def = m.instances.get(&id).map(|i| i.def).or_else(|| (!shadowed).then_some(id));
                let d = def.and_then(|def| m.definitions.get_mut(&def)).ok_or_else(|| anyhow::anyhow!("{id} is not a component"))?;
                d.face_me = on;
                json!({"component": def, "face_me": on})
            }
            Command::ComponentCuts { id, cuts } => {
                let shadowed = m.has_own(id);
                let def = m.instances.get(&id).map(|i| i.def).or_else(|| (!shadowed).then_some(id));
                let d = def.and_then(|def| m.definitions.get_mut(&def)).ok_or_else(|| anyhow::anyhow!("{id} is not a component"))?;
                d.cuts = cuts;
                json!({"component": def, "cuts": cuts})
            }
            Command::Explode { id } => {
                m.check_unlocked(&[id])?;
                json!({"group": m.with_deadline(self_untrusted.then_some(UNTRUSTED_COPY_SECONDS), |m| m.explode(id))?})
            }
            Command::Ungroup { id } => {
                m.check_unlocked(&[id])?;
                m.ungroup(id)?;
                json!({})
            }
            Command::MakeUnique { id, ids } => {
                let given: Vec<Id> = id.into_iter().chain(ids).collect();
                let first = given.first().and_then(|i| m.instances.get(i)).map(|i| i.def);
                let (now, made) = self.model.make_unique_many(self.ctx, &given)?;
                let mut reply = json!({"component": first.and_then(|d| now.get(&d)), "components": now.values().collect::<Vec<_>>()});
                if !made {
                    reply["unchanged"] = json!(true);
                }
                reply
            }
            Command::ReplaceComponent { ids, component, asset, align } => {
                let target = match (component, asset.as_deref()) {
                    (Some(component), None) => Target::Component(component),
                    (None, Some(asset)) => Target::Asset(asset),
                    _ => bail!("replace_component takes exactly one of component (an id in the model) or asset (a built-in)"),
                };
                let ctx = self.ctx;
                let limit = Some(if self_untrusted { UNTRUSTED_COPY_SECONDS } else { REPLACE_SECONDS });
                replaced_reply(self.model.with_deadline(limit, |root| root.replace_instances(ctx, &ids, target, align))?)
            }
            Command::ReplaceComponentFile { ids, path, align } => {
                let ctx = self.ctx;
                let limit = Some(if self_untrusted { UNTRUSTED_COPY_SECONDS } else { REPLACE_SECONDS });
                let target = Target::File(&path);
                replaced_reply(self.model.with_deadline(limit, |root| root.replace_instances(ctx, &ids, target, align))?)
            }
            Command::Connected { id, all } => {
                let (faces, edges) = m.connected(id, all)?;
                json!({"faces": faces, "edges": edges})
            }
            Command::SelectLoop { edge, face, toward } => json!({"edges": m.select_loop(edge, face, toward.map(v3))?}),
            Command::SelectRing { edge } => {
                let (edges, closed) = m.select_ring_closed(edge)?;
                json!({"edges": edges, "closed": closed})
            }
            Command::SelectGrow { ids, shrink, steps } => {
                if steps > 1000 {
                    bail!("grow or shrink by at most 1000 steps at once");
                }
                let (faces, edges, points) = m.select_grow(&ids, shrink, steps)?;
                json!({"faces": faces, "edges": edges, "points": points})
            }
            Command::SameAs { material, tag, by } => {
                let ctx = m.active_group;
                if by == "tag" {
                    let groups: Vec<Id> = m.groups.iter().filter(|(_, g)| g.parent == ctx && g.tag == tag).map(|(k, _)| *k).collect();
                    let instances: Vec<Id> = m.instances.iter().filter(|(_, i)| i.parent == ctx && i.tag == tag).map(|(k, _)| *k).collect();
                    json!({"groups": groups, "instances": instances})
                } else {
                    let faces: Vec<Id> = m.faces.iter().filter(|(_, f)| f.group == ctx && f.material == material && !f.hidden).map(|(k, _)| *k).collect();
                    json!({"faces": faces})
                }
            }
            Command::Entities { kinds } => {
                const CAP: usize = 100_000;
                let ctx = m.active_group;
                let want = |k: &str| kinds.is_empty() || kinds.iter().any(|x| x == k);
                if let Some(bad) = kinds.iter().find(|k| !["faces", "edges", "groups", "instances"].contains(&k.as_str())) {
                    bail!("entities: kinds are faces, edges, groups and instances (not \"{bad}\")");
                }
                let mut out = serde_json::Map::new();
                let mut cut: Vec<&str> = Vec::new();
                if want("faces") {
                    let ids: Vec<Id> = m.faces.iter().filter(|(_, f)| f.group == ctx && !f.hidden).map(|(k, _)| *k).collect();
                    if ids.len() > CAP {
                        cut.push("faces");
                    }
                    let list: Vec<Value> = ids.into_iter().take(CAP).map(|id| json!({"id": id, "area": m.face_area(id), "material": m.faces[&id].material, "tag": m.group_tag(ctx)})).collect();
                    out.insert("faces".into(), json!(list));
                }
                if want("edges") {
                    let ids: Vec<Id> = m.edges.iter().filter(|(_, e)| e.group == ctx && !e.hidden && !e.soft).map(|(k, _)| *k).collect();
                    if ids.len() > CAP {
                        cut.push("edges");
                    }
                    let list: Vec<Value> = ids.into_iter().take(CAP).map(|id| {
                        let e = &m.edges[&id];
                        json!({"id": id, "length": m.p(e.a).distance(m.p(e.b)), "curve": e.curve})
                    }).collect();
                    out.insert("edges".into(), json!(list));
                }
                if want("groups") {
                    let list: Vec<Value> = m.groups.iter().filter(|(_, g)| g.parent == ctx && !g.hidden).map(|(k, g)| json!({"id": k, "name": g.name, "tag": g.tag})).take(CAP + 1).collect();
                    if list.len() > CAP {
                        cut.push("groups");
                    }
                    out.insert("groups".into(), json!(list.into_iter().take(CAP).collect::<Vec<_>>()));
                }
                if want("instances") {
                    let list: Vec<Value> = m.instances.iter().filter(|(_, i)| i.parent == ctx && !i.hidden).map(|(k, i)| json!({"id": k, "name": i.name, "component": i.def, "tag": i.tag})).take(CAP + 1).collect();
                    if list.len() > CAP {
                        cut.push("instances");
                    }
                    out.insert("instances".into(), json!(list.into_iter().take(CAP).collect::<Vec<_>>()));
                }
                out.insert("context".into(), json!(ctx));
                out.insert("truncated".into(), json!(cut));
                Value::Object(out)
            }
            Command::Resize { factor } => {
                // the whole model scales: a locked thing in it would change too
                if let Some(name) = m.any_locked() {
                    bail!("{name} is locked: unlock it before resizing the model");
                }
                m.resize(factor)?;
                json!({"factor": factor})
            }
            Command::SetAxes { id, origin, x, y, reset } => {
                let frame = if reset {
                    None
                } else {
                    let (Some(o), Some(x), Some(y)) = (origin, x, y) else { bail!("set_axes needs origin, x and y (or reset)") };
                    Some(crate::model::axes_frame(o, x, y)?)
                };
                let (whose, axes) = set_axes_of(m, id, frame)?;
                json!({"axes": axes, "of": whose})
            }
            Command::AlignAxes { face, id } => {
                let frame = m.face_axes(face)?;
                let (whose, axes) = set_axes_of(m, id, Some(frame))?;
                json!({"axes": axes, "of": whose})
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }

    fn open_for_editing(&mut self, id: Id) -> Result<Value> {
        let m: &mut Model = active_model!(self);
        // going inside a locked group or component to draw there is editing it
        m.check_unlocked(&[id])?;
        if m.groups.contains_key(&id) {
            m.active_group = Some(id);
            return Ok(json!({"editing_group": id}));
        }

        let placed = m.instances.get(&id).map(|i| i.def);
        let Some(component) = placed else { bail!("{id} is not a group or component placement") };
        // (nothing drawn inside could be placed: there is no way back from a point to where it was)
        if !m.instances[&id].transform.inverse().is_finite() {
            bail!("this copy is scaled to nothing, so it can't be opened; set its size first, or open another copy");
        }

        let stale_group = self.model.definitions.get(&component).is_some_and(|d| d.model.active_group.is_some());
        if stale_group {
            std::sync::Arc::make_mut(&mut self.model.definitions.get_mut(&component).unwrap().model).active_group = None;
        }

        self.open_path.push(id);
        self.follow_open_path();
        Ok(json!({"editing": component}))
    }

    fn close_editing(&mut self, all: bool) -> Value {
        loop {
            let m: &mut Model = active_model!(self);
            if m.active_group.is_some() {
                m.active_group = m.active_group.and_then(|g| m.groups.get(&g)).and_then(|g| g.parent);
            } else if self.open_path.pop().is_some() {
                self.follow_open_path();
            }

            let outermost = self.open_path.is_empty() && self.model.active_group.is_none();
            if !all || outermost {
                return json!({});
            }
        }
    }

    fn components(&self) -> Value {
        let m = &self.model;
        json!({"components": m.definitions.iter().map(|(id, d)| json!({
            "id": id, "name": d.name, "faces": d.model.faces.len(),
            "placed": m.instances.values().filter(|i| i.def == *id).count(),
        })).collect::<Vec<_>>()})
    }
}

/// Give `frame` (None: the default) to whoever's axes `id` names: a group, a component placement (whose
/// component keeps them in its own coordinates, for all its copies), or with no `id` the open group, else the
/// model being edited. Says whose they were and what they are now, in the coordinates the command used.
fn set_axes_of(m: &mut Model, id: Option<Id>, frame: Option<[[f64; 3]; 3]>) -> Result<(Value, Option<[[f64; 3]; 3]>)> {
    match id {
        Some(g) if m.groups.contains_key(&g) => {
            m.groups.get_mut(&g).unwrap().axes = frame;
            Ok((json!({"group": g}), frame))
        }
        Some(i) => {
            let Some(inst) = m.instances.get(&i) else { bail!("{i} is not a group or component placement") };
            let (def, t) = (inst.def, inst.transform);
            let local = match frame {
                Some(f) => Some(crate::model::axes_through(t.inverse(), f).ok_or_else(|| anyhow::anyhow!("that placement is flattened, so it can't have axes"))?),
                None => None,
            };
            let Some(d) = m.definitions.get_mut(&def) else { bail!("{i} is not a group or component placement") };
            std::sync::Arc::make_mut(&mut d.model).axes = local;
            Ok((json!({"component": def}), frame))
        }
        None => match m.active_group {
            Some(g) if m.groups.contains_key(&g) => {
                m.groups.get_mut(&g).unwrap().axes = frame;
                Ok((json!({"group": g}), frame))
            }
            _ => {
                m.axes = frame;
                Ok((json!("model"), frame))
            }
        },
    }
}
