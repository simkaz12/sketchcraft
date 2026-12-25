//! Building blocks and terrain: walls, stairs, roofs, columns, doors and windows, and the sandbox tools.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;
use crate::recipe::Part;
use anyhow::anyhow;

impl Engine {
    pub(super) fn run_build(&mut self, cmd: Command) -> Result<Value> {
        let frame = crate::editing::PlacingFrame::of(&self.model, &self.open_path);
        let placed_asset = match &cmd {
            Command::Insert { asset, .. } if self.ctx.is_some() => crate::assets::existing(&self.model, asset)?,
            _ => None,
        };
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::RaiseWalls { group, height, max_thickness, sill, head } => {
                m.check_unlocked(&[group])?;
                let r = crate::dxf::raise_walls_with(m, group, height, max_thickness, sill, head)?;
                json!({"walls": r.walls, "windows": r.windows, "layers": r.layers})
            }
            Command::DoorSwing { hinge, strike, toward } => {
                let (h, s, t) = (v3(hinge), v3(strike), v3(toward));
                let across = DVec3::new(s.x - h.x, s.y - h.y, 0.0);
                let w = across.length();
                if w < 0.1 {
                    bail!("the hinge and strike points are the same");
                }
                // open: square to the opening, on the side `toward` is
                let mut perp = DVec3::Z.cross(across).normalize();
                if (t - h).dot(perp) < 0.0 {
                    perp = -perp;
                }
                let id = m.new_id();
                m.annotations.push(crate::model::Annotation::Swing { id, hinge: h, from: s, to: h + perp * w });
                json!({"swing": id})
            }
            Command::TerrainFromContours { ids, spacing } => json!({"group": m.terrain_from_contours(&ids, spacing)?}),
            Command::TerrainGrid { at, width, depth, spacing } => json!({"group": m.terrain_grid(v3(at), width, depth, spacing)?}),
            Command::Smoove { group, at, radius, height } => {
                m.check_unlocked(&[group])?;
                json!({"moved": m.smoove(group, v3(at), radius, height)?})
            }
            Command::Stamp { group, face, offset } => {
                m.check_unlocked(&[group])?;
                json!({"moved": m.stamp(group, face, offset)?})
            }
            Command::Drape { group, ids } => json!({"lines": m.drape(group, &ids)?}),
            Command::Wall { points, thickness, height, closed } => json!({"group": m.build_part(Part::Wall { points, thickness, height, closed })?.0}),
            Command::PartInfo { group } => m.part_info(group)?,
            Command::Opening { kind, host, at, width, height, sill } => {
                if !matches!(kind.as_str(), "door" | "window" | "rough") {
                    bail!("kind is door, window or rough");
                }
                m.keep_closed(|m| m.place_opening(&kind, host, v3(at), width, height, sill))?
            }
            Command::OpeningInfo { instance } => m.opening_info(instance)?,
            Command::OpeningEdit { instance, width, height, sill } => m.keep_closed(|m| m.edit_opening(instance, width, height, sill))?,
            Command::Rebuild { group, set, force } => m.keep_closed(|m| m.rebuild_part(group, &set, force))?,
            Command::RoomInfo { name } => m.room_info(&name)?,
            Command::Check { group, tolerance } => {
                let root = &self.model;
                let open = self.ctx.and_then(|d| root.definitions.get(&d));
                open.map_or(root, |d| &*d.model).check_in(root, group, tolerance)?
            }
            Command::FloorplanBuild { plan } => {
                let plan = crate::floorplan::parse(&Value::Object(plan))?;
                m.floorplan_build(&plan)?
            }
            Command::WallPull { face, by } => {
                let p = m.wall_pull(face, by)?;
                json!({"moved": p.moves.len(), "faces": p.faces, "instances": p.instances})
            }
            Command::WallInfo { face, at } => {
                let face = match at {
                    Some(at) if m.faces.contains_key(&face) && m.normal(face).z.abs() > 0.9999 => m.wall_side_from_top(face, v3(at))?,
                    _ => face,
                };
                let p = m.wall_plan(face)?;
                let a = |v: DVec3| json!([v.x, v.y, v.z]);
                json!({
                    "face": p.a, "other": p.b, "normal": a(p.n), "thickness": p.thickness, "faces": p.faces, "instances": p.instances,
                    "strips": p.strips.iter().map(|q| q.iter().map(|v| a(*v)).collect::<Vec<_>>()).collect::<Vec<_>>(),
                    "moves": p.moves.iter().map(|(v, k)| json!({"v": v, "at": a(m.p(*v)), "per_m": a(*k)})).collect::<Vec<_>>(),
                })
            }
            Command::RoomRect { from, to, thickness, height, name, mode } => {
                let built = m.room_rect(v3(from), v3(to), thickness, height, name, mode)?;
                let mut out = room_plan_json(m, &built.plan);
                out["group"] = json!(built.room);
                out["name"] = json!(m.groups[&built.room].name);
                out["walls"] = json!(built.walls);
                out["floor"] = json!(built.floor);
                out["kept_openings"] = json!(built.kept);
                out["removed_openings"] = json!(built.removed);
                out
            }
            Command::RoomPreview { from, to, thickness, mode } => room_plan_json(m, &m.room_plan_mode(v3(from), v3(to), thickness, mode)?),
            Command::Rooms => {
                let list: Vec<Value> = m
                    .rooms()
                    .iter()
                    .map(|r| json!({"id": r.id, "name": r.name, "floor": r.floor, "inside": r.inside, "outline": r.outline, "centre_outline": r.centre_poly(), "z": r.z, "thickness": r.thickness, "area": r.area, "center": [r.label[0], r.label[1], r.z]}))
                    .collect();
                json!({"rooms": list})
            }
            Command::Stairs { at, rise, direction, width, tread, steps, railing, rail_height, baluster_spacing } => {
                let (g, mut extra) = m.build_part(Part::Stairs { at, direction, width, rise, tread, steps, railing, rail_height, baluster_spacing })?;
                extra["group"] = json!(g);
                extra
            }
            Command::ProfileSweep { path, profile, scale, closed } => {
                let (pts, was_closed) = path_points(m, &path)?;
                let (profile, shape) = match &profile {
                    Value::Null => ("round_handrail".to_string(), Vec::new()),
                    Value::String(name) => (name.clone(), Vec::new()),
                    ids => {
                        let ids: Vec<crate::model::Id> = serde_json::from_value(ids.clone()).map_err(|_| anyhow!("profile is a preset name or a list of edge ids"))?;
                        let (ring, _) = m.edge_path(&ids)?;
                        ("custom".to_string(), crate::assemblies::profile_from_loop(&ring, &pts)?)
                    }
                };
                let closed = closed.unwrap_or(was_closed);
                let (g, _) = m.build_part(Part::Sweep { path: pts.iter().map(|p| p.to_array()).collect(), closed, profile, shape, scale })?;
                m.part_info(g)?
            }
            Command::Railing { path, closed, height, post_spacing, baluster_spacing, post_size, baluster_size, rail_profile, bottom_rail } => {
                let (pts, was_closed) = path_points(m, &path)?;
                let closed = closed.unwrap_or(was_closed);
                let part = Part::Railing { path: pts.iter().map(|p| p.to_array()).collect(), closed, height, post_spacing, baluster_spacing, post_size, baluster_size, rail_profile, bottom_rail };
                let (g, extra) = m.build_part(part)?;
                let mut out = m.part_info(g)?;
                if let (Value::Object(o), Value::Object(x)) = (&mut out, extra) {
                    o.extend(x);
                }
                out
            }
            Command::PathPoints { path } => {
                if path.len() > 2000 {
                    bail!("that path has more than 2000 edges");
                }
                let (pts, closed) = m.edge_path(&path)?;
                // the length counts the closing edge of a loop
                let n = pts.len();
                let length: f64 = (1..n).map(|i| pts[i - 1].distance(pts[i])).sum::<f64>() + if closed && n > 1 { pts[n - 1].distance(pts[0]) } else { 0.0 };
                json!({"points": pts.iter().map(|p| p.to_array()).collect::<Vec<_>>(), "closed": closed, "length": length})
            }
            Command::Roof { face, kind, pitch, overhang, thickness } => {
                let outline = m.pts(&m.face(face)?.outer.clone()).iter().map(|p| p.to_array()).collect();
                json!({"group": m.build_part(Part::Roof { outline, style: kind, pitch, overhang, thickness })?.0})
            }
            Command::Column { at, size, height, round } => json!({"group": m.build_part(Part::Column { at, size, height, round })?.0}),
            Command::Insert { asset, at, rotate, host } => {
                let def = match placed_asset {
                    Some(def) => def,
                    None => crate::assets::definition(m, &asset)?,
                };
                frame.check(m, def)?;
                // a door or window placed into a wall cuts it: the same net as the Door and Window tools
                let (instance, opening) = m.keep_closed(|m| {
                    let i = m.place(def, v3(at), rotate, None)?;
                    frame.settle(m, i);
                    Ok((i, place_cut(m, i, host)))
                })?;
                json!({"instance": instance, "component": def, "opening": opening})
            }
            Command::Assets => json!({"assets": crate::assets::ASSETS.iter().map(|a| json!({"key": a.key, "name": a.name, "about": a.about, "face_me": a.face_me})).collect::<Vec<_>>()}),
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}

/// A path given as edge ids, or as [x, y, z] points; and whether it comes back to its start.
fn path_points(m: &crate::Model, path: &[Value]) -> Result<(Vec<DVec3>, bool)> {
    if path.len() > 2000 {
        bail!("that path has more than 2000 points");
    }
    if path.first().is_some_and(Value::is_array) {
        let pts: Vec<DVec3> = path.iter().map(|p| serde_json::from_value::<[f64; 3]>(p.clone()).map(DVec3::from).map_err(|_| anyhow!("a path point is [x, y, z]"))).collect::<Result<_>>()?;
        let closed = pts.len() > 2 && pts[0].distance(pts[pts.len() - 1]) < 1e-9;
        Ok((pts, closed))
    } else {
        let ids: Vec<crate::model::Id> = path.iter().map(|v| serde_json::from_value(v.clone()).map_err(|_| anyhow!("path is a list of edge ids or of [x, y, z] points"))).collect::<Result<_>>()?;
        m.edge_path(&ids)
    }
}

fn room_plan_json(m: &crate::Model, p: &crate::room::RoomPlan) -> Value {
    let shared: Vec<Value> = p.shared.iter().map(|(id, side)| json!({"room": id, "name": m.groups.get(id).map(|g| g.name.clone()), "side": side})).collect();
    let target = p.target.as_ref().map(|(id, name)| json!({"room": id, "name": name}));
    json!({
        "rect": p.rect, "inside": p.inside, "width": p.inside[2] - p.inside[0], "depth": p.inside[3] - p.inside[1], "area": p.area, "thickness": p.thickness,
        "shared": shared, "snapped": p.snapped, "mode": p.mode.name(), "target": target,
        "outline": p.outline, "centre_outline": p.centre_outline, "label": p.label,
    })
}
