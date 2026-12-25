//! Shaping what is drawn: welding, flipping, solids, bevels, slicing, subdivision and 3D text.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;

impl Engine {
    pub(super) fn run_shape(&mut self, cmd: Command) -> Result<Value> {
        let untrusted = self.untrusted;
        let frame = crate::editing::PlacingFrame::of(&self.model, &self.open_path);
        let placed_outside = crate::editing::placed_outside(&self.model, self.ctx);
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::Weld { edges } => json!({"curve": m.weld(&edges)?}),
            Command::MergeVertices { ids, at } => merged(m.merge_vertices(&ids, at.as_deref().unwrap_or("center"))?),
            Command::MergeByDistance { ids, distance } => merged(m.merge_by_distance(ids.as_deref(), distance.unwrap_or(crate::meshedit::MERGE_DISTANCE))?),
            Command::CollapseEdge { edge } => merged(m.collapse_edge(edge)?),
            Command::Knife { points, through, direction } => {
                let pts: Vec<DVec3> = points.into_iter().map(v3).collect();
                json!({"edges": m.knife(&pts, through, direction.map(v3))?})
            }
            Command::Dissolve { ids } => {
                let (dissolved, left) = m.dissolve(&ids)?;
                json!({"dissolved": dissolved, "left": left})
            }
            Command::ExtrudeFaces { faces, distance, mode } => {
                let individual = match mode.as_deref() {
                    None | Some("region") => false,
                    Some("individual") => true,
                    Some(o) => bail!("mode is region or individual (got {o:?})"),
                };
                json!({"walls": m.extrude_faces(&faces, distance, individual)?, "faces": faces})
            }
            Command::Thicken { faces, group, distance, both_sides } => {
                let r = m.thicken(&faces, group, distance, both_sides)?;
                json!({"faces": r.faces, "walls": r.walls})
            }
            Command::JointPushpull { faces, distance } => {
                let r = m.joint_push_pull(&faces, distance)?;
                json!({"faces": r.faces, "walls": r.walls})
            }
            Command::Inset { faces, distance, depth, individual } => {
                let (faces, border) = m.inset(&faces, distance, depth, individual)?;
                json!({"faces": faces, "border": border})
            }
            Command::InsertLoop { edge, t, count } => {
                m.check_unlocked(&[edge])?;
                json!({"edges": m.insert_loop(edge, t, count)?})
            }
            Command::ExplodeCurve { edges } => json!({"edges": m.explode_curve(&edges)}),
            Command::OrientFaces { face } => json!({"flipped": m.orient_faces(face)?}),
            Command::Text3d { rings, at, right, up, depth, name } => {
                // its own group, like SketchUp's 3D Text
                let g = m.begin_group(name.unwrap_or_else(|| "3D Text".into()));
                let r = m.text_3d(&rings, v3(at), v3(right), v3(up), depth);
                m.active_group = m.groups.get(&g).and_then(|g| g.parent);
                let faces = r?;
                json!({"group": g, "faces": faces})
            }
            Command::Subd { name, points, faces, materials, creases, levels, editable, symmetry } => {
                let n = faces.len();
                let mut ed = crate::subd::Editable { points, faces, materials: (0..n).map(|i| materials.get(i).cloned().flatten()).collect(), creases, levels: levels.clamp(0, 5), symmetry };
                if ed.symmetry.is_none() {
                    ed.detect_symmetry();
                }
                let g = crate::subd::build(m, ed.cage(), ed.levels, &name.unwrap_or_else(|| "Smooth surface".into()))?;
                let sym = ed.symmetry;
                if editable {
                    m.cages.insert(g, ed);
                }
                json!({"group": g, "faces": m.faces.values().filter(|f| f.group == Some(g)).count(), "symmetry": sym})
            }
            Command::CageEdit { id, moves, mirror, crease, uncrease, op, levels, symmetry } => {
                m.check_unlocked(&[id])?;
                let Some(mut ed) = m.cages.get(&id).cloned() else { bail!("{id} isn't an editable subdivision object") };
                match symmetry.as_ref() {
                    Some(Value::String(s)) if s == "off" => ed.symmetry = None,
                    Some(Value::String(s)) if s == "auto" => ed.detect_symmetry(),
                    Some(Value::Number(a)) => {
                        let axis = a.as_u64().unwrap_or(1).min(2) as usize;
                        let mid = ed.points.iter().map(|p| p[axis]).fold((f64::MAX, f64::MIN), |(lo, hi), v| (lo.min(v), hi.max(v)));
                        ed.symmetry = Some(crate::subd::Symmetry { axis, center: (mid.0 + mid.1) / 2.0 });
                    }
                    _ => {}
                }
                if !moves.is_empty() {
                    let mv: Vec<(usize, [f64; 3])> = moves.iter().map(|m| (m[0] as usize, [m[1], m[2], m[3]])).collect();
                    ed.move_points(&mv, mirror)?;
                }
                // creases, mirrored when symmetric
                let partners = ed.mirrors();
                let mirror_edges = |es: &[[usize; 2]]| -> Vec<[usize; 2]> {
                    let mut all = es.to_vec();
                    if mirror {
                        for e in es {
                            if let (Some(Some(a)), Some(Some(b))) = (partners.get(e[0]), partners.get(e[1])) {
                                all.push([*a, *b]);
                            }
                        }
                    }
                    all
                };
                ed.set_creases(&mirror_edges(&crease), true);
                ed.set_creases(&mirror_edges(&uncrease), false);
                let mut out = json!({});
                if let Some(op) = op {
                    match op {
                        CageOp::InsertLoop { edge, t } => out["points"] = json!(ed.insert_loop(edge[0], edge[1], t)?),
                        CageOp::Extrude { faces, distance } => out["faces"] = json!(ed.extrude(&faces, distance)?),
                        CageOp::DeleteFaces { faces } => ed.delete_faces(&faces),
                        CageOp::Merge { points } => ed.merge(&points)?,
                    }
                }
                if let Some(l) = levels {
                    ed.levels = l.clamp(0, 5);
                }
                crate::subd::fill(m, ed.cage(), ed.levels, id)?;
                out["cage_points"] = json!(ed.points.len());
                out["cage_faces"] = json!(ed.faces.len());
                out["symmetry"] = json!(ed.symmetry);
                m.cages.insert(id, ed);
                out
            }
            Command::Subdivide { id, levels, keep_sharp } => {
                let Some(old) = m.groups.get(&id).cloned() else { bail!("{id} is not a group") };
                m.check_unlocked(&[id])?;
                let cage = crate::subd::cage_of(m, id, keep_sharp)?;
                // keep the cage, so the result opens in SubD mode (Tab) like one made with `subd`
                let mut ed = crate::subd::Editable {
                    points: cage.points.iter().map(|p| p.to_array()).collect(),
                    faces: cage.faces.clone(),
                    materials: cage.materials.clone(),
                    creases: {
                        let mut c: Vec<[usize; 2]> = cage.creases.iter().map(|&(a, b)| [a, b]).collect();
                        c.sort();
                        c
                    },
                    levels: (levels as usize).clamp(0, 5),
                    symmetry: None,
                };
                ed.detect_symmetry();
                // What the subdivide must not quietly destroy (#846/#15): the group's own metadata, its class
                // and scene membership, and anything nested inside it that isn't plain mesh (component
                // placements and sub-groups). The recipe is dropped on purpose — a subdivided surface is no
                // longer a parametric Wall/Stairs/Roof/Column.
                let child_insts: Vec<Id> = m.instances.iter().filter(|(_, i)| i.parent == Some(id)).map(|(k, _)| *k).collect();
                let child_grps: Vec<Id> = m.groups.iter().filter(|(k, grp)| **k != id && grp.parent == Some(id)).map(|(k, _)| *k).collect();
                // lift the nested objects up a level so delete(id) leaves them be (their own descendants ride along)
                for ci in &child_insts {
                    m.instances.get_mut(ci).unwrap().parent = old.parent;
                }
                for cg in &child_grps {
                    m.groups.get_mut(cg).unwrap().parent = old.parent;
                }
                let old_class = m.classes.get(&id).cloned();
                let in_hidden: Vec<usize> = m.views.iter().enumerate().filter(|(_, v)| v.hidden.as_ref().is_some_and(|l| l.contains(&id))).map(|(i, _)| i).collect();
                let in_only: Vec<usize> = m.views.iter().enumerate().filter(|(_, v)| v.only.as_ref().is_some_and(|l| l.contains(&id))).map(|(i, _)| i).collect();
                m.delete(&[id])?;
                let prev = m.active_group;
                m.active_group = old.parent;
                let g = crate::subd::build(m, cage, levels, &old.name)?;
                m.active_group = prev;
                if let Some(x) = m.groups.get_mut(&g) {
                    x.parent = old.parent;
                    x.tag = old.tag;
                    x.hidden = old.hidden;
                    x.axes = old.axes;
                    x.cut = old.cut;
                }
                // re-home the nested objects inside the new surface group
                for ci in &child_insts {
                    if let Some(i) = m.instances.get_mut(ci) {
                        i.parent = Some(g);
                    }
                }
                for cg in &child_grps {
                    if let Some(grp) = m.groups.get_mut(cg) {
                        grp.parent = Some(g);
                    }
                }
                // carry class and scene membership from the old group id onto the new one
                if let Some(c) = old_class {
                    m.classes.insert(g, c);
                }
                m.classes.remove(&id);
                for v in &mut m.views {
                    if let Some(l) = v.hidden.as_mut() {
                        l.retain(|&x| x != id);
                    }
                    if let Some(l) = v.only.as_mut() {
                        l.retain(|&x| x != id);
                    }
                }
                for i in in_hidden {
                    if let Some(l) = m.views[i].hidden.as_mut() {
                        if !l.contains(&g) {
                            l.push(g);
                        }
                    }
                }
                for i in in_only {
                    if let Some(l) = m.views[i].only.as_mut() {
                        if !l.contains(&g) {
                            l.push(g);
                        }
                    }
                }
                m.cages.insert(g, ed);
                json!({"group": g, "faces": m.faces.values().filter(|f| f.group == Some(g)).count()})
            }
            Command::FlipEdge { edge } => {
                m.flip_edge(edge)?;
                json!({})
            }
            Command::Bevel { edges, size, segments } => {
                let groups = m.with_deadline(untrusted.then_some(crate::csg::SOLID_SECONDS), |m| m.bevel(&edges, size, segments))?;
                json!({"groups": groups, "group": groups.first()})
            }
            Command::RoundCorner { edges, faces, radius, segments, mode } => {
                let mode = crate::roundcorner::Mode::parse(mode.as_deref().unwrap_or("round"))?;
                let r = m.with_deadline(untrusted.then_some(crate::csg::SOLID_SECONDS), |m| m.keep_closed(|m| m.round_corner(&edges, &faces, radius, segments, mode)))?;
                r.to_json()
            }
            Command::Deform(spec) => crate::deform::run(m, spec, &placed_outside)?,
            Command::Divide { edge, count } => {
                m.check_unlocked(&[edge])?;
                json!({"points": m.divide(edge, count)?})
            }
            Command::Slice { id, origin, normal } => {
                let groups = m.with_deadline(untrusted.then_some(crate::csg::SOLID_SECONDS), |m| m.slice(id, v3(origin), v3(normal)))?;
                json!({"groups": groups, "group": groups.first()})
            }
            Command::Intersect { ids, with } => json!({"lines": m.intersect(&ids, with != "selection")?}),
            Command::Flip { ids, axis } => json!({"moved": m.flip(&ids, axis_index(&axis)?)?}),
            Command::Solid { op, ids } => {
                let groups = m.with_deadline(untrusted.then_some(crate::csg::SOLID_SECONDS), |m| crate::csg::solid(m, &op, &ids))?;
                json!({"groups": groups, "group": groups.first()})
            }
            // on a scratch copy: checking adds paint entries it doesn't need to keep
            Command::Volume { id } => match crate::csg::solid_info(&mut m.clone(), id) {
                Some(v) => json!({"solid": true, "volume": v}),
                None => json!({"solid": false}),
            },
            Command::FixModel { ids, dry_run, stray_edges } => {
                let opts = crate::fix::FixOptions { stray_edges };
                // inside `edit` or with ids it works on that model's own geometry; with neither, components too
                let scope = m.fix_scope(&ids)?;
                let whole = ids.is_empty() && self.ctx.is_none();
                let run = |m: &mut Model| if whole { m.fix_everything(&opts) } else { m.fix_model(&scope, &opts) };
                let mut report = if dry_run { run(&mut m.clone()) } else { run(m) };
                report.dry_run = dry_run;
                let mut v = serde_json::to_value(&report)?;
                v["changes"] = json!(report.changes());
                if dry_run || report.changes() == 0 {
                    v["unchanged"] = json!(true);
                }
                v
            }
            Command::Decimate { ids, ratio, triangles, dry_run } => {
                let target = match (ratio, triangles) {
                    (Some(r), None) => crate::decimate::Target::Ratio(r),
                    (None, Some(n)) => crate::decimate::Target::Triangles(n),
                    _ => bail!("give ratio (0.05 keeps one triangle in twenty) or triangles, one of them"),
                };
                for component in m.decimate_definitions(&ids)? {
                    if frame.holds_open(m, component) {
                        bail!("that component is open or holds the one you're editing: close the component first, then simplify it");
                    }
                }
                let report = m.decimate(&ids, target, dry_run)?;
                let mut v = serde_json::to_value(&report)?;
                v["dry_run"] = json!(dry_run);
                if dry_run || report.pieces == 0 {
                    v["unchanged"] = json!(true);
                }
                v
            }
            Command::MakeGear { module, teeth, pressure_angle, width, bore, at, name } => {
                let spec = crate::assembly::GearSpec { module, teeth, pressure_angle_deg: pressure_angle, width, bore };
                crate::assembly::make_gear(m, &spec, v3(at), name)?
            }
            Command::LintClearance { ids, min_clearance } => crate::assembly::lint_clearance(m, &ids, min_clearance)?,
            Command::CheckSolid { ids } => {
                let scope = m.fix_scope(&ids)?;
                serde_json::to_value(m.solid_check(&scope))?
            }
            Command::PrintCheck { ids, min_wall, overhang_angle, build } => {
                let scope = m.fix_scope(&ids)?;
                let d = crate::print::PrintOptions::default();
                let opts = crate::print::PrintOptions {
                    min_wall_mm: min_wall.unwrap_or(d.min_wall_mm).clamp(0.0, 1000.0),
                    overhang_deg: overhang_angle.unwrap_or(d.overhang_deg).clamp(0.0, 90.0),
                    build_mm: build,
                };
                serde_json::to_value(m.print_check(&scope, &opts))?
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}

fn merged(r: crate::meshedit::Merged) -> Value {
    json!({"merged": r.points, "faces_removed": r.faces_removed, "edges_removed": r.edges_removed})
}
