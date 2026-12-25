//! Drawing: lines, rectangles, circles and arcs, push/pull, move, rotate, scale, copy and delete.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;
use glam::DMat4;

impl Engine {
    pub(super) fn run_draw(&mut self, cmd: Command) -> Result<Value> {
        let untrusted = self.untrusted;
        let own_box = match &cmd {
            Command::Scale { ids, local: true, .. } => ids.first().and_then(|&id| Model::placed_box(&self.model, &self.open_path, id)),
            _ => None,
        };
        let shown = Model::shown_transform(&self.model, &self.open_path);
        let bounds = match &cmd {
            Command::Move { ids, to: Some(_), .. } | Command::Scale { ids, to: Some(_), local: false, .. } => {
                Some(Model::shown_bounds(&self.model, &self.open_path, ids))
            }
            _ => None,
        };
        let contact = match &cmd {
            Command::Scale { ids, to, local, keep_contact: true, .. } => match ids[..] {
                [id] => {
                    let axes = if to.is_some() { shown.inverse() } else { DMat4::IDENTITY };
                    Model::contact_anchor(&self.model, &self.open_path, id, *local, axes)
                }
                _ => None,
            },
            _ => None,
        };
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::Scad { source, overrides } => {
                let run = crate::scad::run(&source, &overrides)?;
                let gid = crate::csg::to_group(m, &run.polys, "OpenSCAD")?;
                let mut out = json!({ "group": gid });
                if !run.echoes.is_empty() {
                    out["echo"] = json!(run.echoes);
                }
                out
            }
            Command::New { figure } => {
                // a new model is the whole file's, even when a component is open for editing (that one goes with the old model)
                self.close_all();
                self.model = Model::default();
                let m = &mut self.model;
                match figure.as_deref() {
                    None | Some("" | "none") => json!({}),
                    Some(key @ ("person" | "beaver")) => {
                        let def = crate::assets::definition(m, key)?;
                        let id = m.place(def, DVec3::ZERO, 0.0, None)?;
                        json!({"figure": id})
                    }
                    Some(other) => bail!("figure is person, beaver or none (got {other:?})"),
                }
            }
            Command::Rect { from, to } => {
                let (a, b) = (v3(from), v3(to));
                let d = b - a;
                let k = (0..3).find(|&k| d[k].abs() < 1e-9);
                let Some(k) = k else { bail!("rect corners must share one coordinate (use polygon for tilted shapes)") };
                let (i, j) = ((k + 1) % 3, (k + 2) % 3);
                if d[i].abs() < 1e-9 || d[j].abs() < 1e-9 {
                    bail!("rect has zero width");
                }
                if crate::model::below_min_size(d[i].abs()) || crate::model::below_min_size(d[j].abs()) {
                    bail!("too small: below 0.01 mm");
                }
                let mut p1 = a;
                p1[i] = b[i];
                let mut p3 = a;
                p3[j] = b[j];
                let f = m.add_polygon(&[a, p1, b, p3])?;
                json!({"face": f})
            }
            Command::Polygon { points } => {
                let pts: Vec<DVec3> = points.into_iter().map(v3).collect();
                json!({"face": m.add_polygon(&pts)?})
            }
            Command::Polygons { items, exact } => {
                if items.len() > 20_000 {
                    bail!("polygons takes at most 20000 items");
                }
                let mut failed = 0;
                // one lookup for the whole command (vertices, edges and nearby faces), so thousands of items cost
                // little more than one; a cut face changes what it knows, so it starts over then
                let fresh = || crate::model::Lookup::with_faces_exact(exact);
                let mut look = fresh();
                let mut faces: Vec<Value> = Vec::with_capacity(items.len());
                for (k, points) in items.into_iter().enumerate() {
                    if k % 64 == 0 {
                        m.check_deadline()?;
                    }
                    let pts: Vec<DVec3> = points.into_iter().map(v3).collect();
                    match m.add_polygon_with(&pts, &mut look) {
                        Ok(f) => faces.push(json!(f)),
                        Err(_) => {
                            failed += 1;
                            faces.push(Value::Null);
                        }
                    }
                    if look.stale {
                        look = fresh();
                    }
                }
                json!({"faces": faces, "failed": failed})
            }
            Command::Line { points } => {
                if points.len() < 2 {
                    bail!("a line needs 2 points");
                }
                let mut pts: Vec<DVec3> = points.into_iter().map(v3).collect();
                // ends a hair off an existing vertex land on it (but never so that a segment collapses to nothing)
                // (only the two ends: a loop closes at its ends, and each look-up scans the group's vertices)
                let last = pts.len() - 1;
                for i in [0, last] {
                    let q = m.heal_point(pts[i]);
                    let collapses = [i.wrapping_sub(1), i + 1].iter().any(|&j| pts.get(j).is_some_and(|o| o.distance(q) < crate::model::WELD));
                    if !collapses {
                        pts[i] = q;
                    }
                }
                let r = m.draw_pieces(&pts, untrusted)?;
                json!({"edges": r.edges, "faces": r.faces, "face": r.faces.last()})
            }
            Command::Circle { center, radius, normal, segments } => {
                let f = m.circle(v3(center), v3(normal), radius, segments)?;
                let ring = m.pts(&m.face(f)?.outer.clone());
                m.curve_through(&ring, true);
                json!({"face": f})
            }
            Command::Torus { center, major, minor, normal, segments, tube_segments, sweep } => {
                let (group, faces) = m.torus(v3(center), v3(normal), major, minor, segments, tube_segments, sweep)?;
                json!({"group": group, "faces": faces, "solid": true})
            }
            Command::Arc { start, end, bulge, normal, segments } => {
                let pts = Model::arc_points(v3(start), v3(end), bulge, v3(normal), segments)?;
                let mut edges = vec![];
                let mut faces = vec![];
                for w in pts.windows(2) {
                    let r = m.draw_line(w[0], w[1])?;
                    edges.extend(r.edges);
                    faces.extend(r.faces);
                }
                m.curve_through(&pts, false);
                json!({"edges": edges, "faces": faces, "face": faces.last()})
            }
            Command::Spline { points, closed, segments } => {
                let through: Vec<_> = points.into_iter().map(v3).collect();
                let pts = crate::curves::spline_points(&through, closed, segments)?;
                let r = m.draw_curve_for(&pts, closed, untrusted)?;
                if let Some(c) = r.curve {
                    m.mark_knots(c, &through);
                }
                json!({"edges": r.edges, "faces": r.faces, "face": r.faces.last(), "curve": r.curve, "points": r.points})
            }
            Command::Bezier { points, closed, segments } => {
                let pts = crate::curves::bezier_points(&points.into_iter().map(v3).collect::<Vec<_>>(), closed, segments)?;
                let r = m.draw_curve_for(&pts, closed, untrusted)?;
                json!({"edges": r.edges, "faces": r.faces, "face": r.faces.last(), "curve": r.curve, "points": r.points})
            }
            Command::CurvePoints { edge } => serde_json::to_value(m.curve_points(edge)?)?,
            Command::CurveEdit { edge, points, corners, segments } => {
                let most = if untrusted { crate::policy::MAX_CURVE_EDGES_UNTRUSTED } else { crate::curves::MAX_CURVE_EDGES };
                let r = m.curve_edit(edge, &points.into_iter().map(v3).collect::<Vec<_>>(), corners.as_deref(), segments, most)?;
                json!({"curve": r.curve, "edges": r.edges, "points": r.points})
            }
            Command::MakeFaces { ids, open_holes } => {
                let lines = m.make_faces_scope(&ids)?;
                let r = m.make_faces(&lines, &crate::makefaces::MakeFacesOptions { open_holes })?;
                let mut v = serde_json::to_value(&r)?;
                v["unchanged"] = json!(r.created == 0 && r.split == 0);
                v
            }
            Command::Flatten { ids, z } => {
                let verts = m.flatten_scope(&ids)?;
                let r = m.flatten(&verts, z)?;
                let mut v = serde_json::to_value(&r)?;
                v["unchanged"] = json!(r.changes() == 0);
                v
            }
            // not under the net: an outward offset on a solid makes a ledge around the face, open at its rim by design
            Command::Offset { face, distance } => {
                m.check_unlocked(&[face])?;
                json!({"face": m.offset(face, distance)?})
            }
            Command::FollowMe { face, align, points, edges, around } => {
                let (path, closed) = if let Some(p) = points {
                    let pts: Vec<DVec3> = p.into_iter().map(v3).collect();
                    let closed = pts.len() > 2 && pts[0].distance(*pts.last().unwrap()) < 1e-9;
                    (pts, closed)
                } else if let Some(es) = edges {
                    m.edge_path(&es)?
                } else if let Some(f) = around {
                    (m.pts(&m.face(f)?.outer.clone()), true)
                } else {
                    bail!("follow_me needs points, edges or around");
                };
                let faces = m.keep_sound(true, |m| {
                    if align {
                        m.align_profile(face, &path, closed)?;
                    }
                    m.follow_me(face, &path, closed)
                })?;
                json!({"faces": faces})
            }
            Command::Loft(req) => m.loft_command(req)?,
            Command::Pushpull { face, distance, toward } => {
                m.check_unlocked(&[face])?;
                let distance = match toward {
                    Some(t) if m.normal(face).dot(v3(t)) < 0.0 => -distance,
                    _ => distance,
                };
                let ids = m.keep_closed(|m| m.pushpull(face, distance))?;
                json!({"face": ids[0], "created": &ids[1..]})
            }
            // a door or window that cuts takes its hole with it: the old one fills and a new one opens (#608)
            Command::Move { ids, by, to } => {
                let by = match (by, to) {
                    (Some(by), None) => v3(by),
                    (None, Some(to)) => {
                        let (low, _) = bounds.expect("measured for `to`")?;
                        let Some(step) = to.offset(low)? else { return Ok(json!({"moved": 0, "unchanged": true})) };
                        shown.inverse().transform_vector3(step)
                    }
                    _ => bail!("move takes either by or to"),
                };
                m.keep_closed(|m| {
                    let cuts = m.cuts_before(&ids);
                    let moved = m.translate(&ids, by)?;
                    let left = m.recut_after(&cuts)?;
                    Ok(holes_left(json!({"moved": moved}), left))
                })?
            }
            // like Move (#608): a door or window that cuts carries its hole when it is turned or scaled (#846/#22)
            Command::Rotate { ids, center, axis, angle, copies: 0 } => m.keep_closed(|m| {
                let cuts = m.cuts_before(&ids);
                let moved = m.rotate(&ids, v3(center), v3(axis), angle)?;
                let left = m.recut_after(&cuts)?;
                Ok(holes_left(json!({"moved": moved}), left))
            })?,
            Command::Rotate { ids, center, axis, angle, copies } => json!({"ids": m.with_deadline(untrusted.then_some(UNTRUSTED_COPY_SECONDS), |m| m.rotate_array(&ids, v3(center), v3(axis), angle, copies))?}),
            Command::Scale { ids, center, factor, to, local, .. } => {
                let center = contact.or(center.map(v3));
                let (f, world) = match (factor, to) {
                    (Some(Factor::Uniform(k)), None) => (DVec3::splat(k), None),
                    (Some(Factor::Axes(a)), None) => (v3(a), None),
                    (None, Some(to)) => {
                        let (size, low) = if local {
                            let [id] = ids[..] else { bail!("scaling along its own axes takes one component") };
                            let Some(placed) = own_box else { bail!("{id} is not a component placement") };
                            (Model::own_size(placed), DVec3::ZERO)
                        } else {
                            let (low, high) = bounds.expect("measured for `to`")?;
                            (high - low, low)
                        };
                        let Some(f) = to.factor(size)? else { return Ok(json!({"moved": 0, "unchanged": true})) };
                        (f, (!local).then_some(low))
                    }
                    _ => bail!("scale takes either factor or to"),
                };
                m.keep_closed(|m| {
                    let cuts = m.cuts_before(&ids);
                    let moved = if local {
                        m.scale_along_own_axes(&ids, own_box, center, f)?
                    } else if let Some(low) = world {
                        let about = center.map_or(low, |c| shown.transform_point3(c));
                        let stretch = DMat4::from_translation(about) * DMat4::from_scale(f) * DMat4::from_translation(-about);
                        m.transform(&ids, shown.inverse() * stretch * shown)?
                    } else {
                        m.scale(&ids, center.ok_or_else(|| anyhow::anyhow!("scale needs a center"))?, f)?
                    };
                    let left = m.recut_after(&cuts)?;
                    Ok(holes_left(json!({"moved": moved}), left))
                })?
            }
            // an agent's or a plugin's copying is stopped (and put back) if it takes longer than `UNTRUSTED_COPY_SECONDS`; the person's is not
            Command::Duplicate { ids, by } => {
                let copies = m.with_deadline(untrusted.then_some(UNTRUSTED_COPY_SECONDS), |m| m.duplicate(&ids, v3(by)))?;
                // a copy of a door or window that lies on a wall cuts its hole there
                m.keep_closed(|m| m.cut_where_they_lie(&copies))?;
                json!({"ids": copies})
            }
            Command::Array { ids, by, count } => {
                let copies = m.with_deadline(untrusted.then_some(UNTRUSTED_COPY_SECONDS), |m| m.array(&ids, v3(by), count))?;
                m.keep_closed(|m| m.cut_where_they_lie(&copies))?;
                json!({"ids": copies})
            }
            Command::Delete { ids } => {
                let cuts = m.cuts_before(&ids);
                m.with_deadline(untrusted.then_some(UNTRUSTED_COPY_SECONDS), |m| m.delete(&ids))?;
                // the hole a deleted door or window cut is filled again
                let left = m.keep_closed(|m| m.recut_after(&cuts))?;
                holes_left(json!({}), left)
            }
            Command::Reverse { ids } => {
                m.check_unlocked(&ids)?;
                let faces = m.faces_of(&ids)?;
                for f in &faces {
                    m.faces.get_mut(f).unwrap().reverse();
                }
                json!({"faces": faces})
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}
