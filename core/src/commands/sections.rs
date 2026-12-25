//! Section planes and cuts.
//! Arms of `Engine::run`; each works on the model being edited (inside `edit`, the open component's definition).

use super::*;

/// On screen, a paper-scaled hatch is drawn as on a 1:50 drawing (the model view has no paper).
pub const SCREEN_HATCH_SCALE: f64 = 50.0;
/// Most hatch segments one `section` answer carries as lines (only patterns the app's shader can't draw are sent as
/// lines; the rest of those regions get a tint).
const SCREEN_HATCH_SEGMENTS: usize = 60_000;
/// The most line families, and dashes per family, the app's hatch shader draws (`app/src/viewport/hatchshader.ts`).
pub const SHADER_FAMILIES: usize = 16;
pub const SHADER_DASHES: usize = 16;

/// A tag's hatch placed on the cut plane for the app's shader: its families in the plane's millimetres (from
/// `cut.origin` along `cut.u` and `cut.v`), as `screen_hatch` would generate them. None: no such pattern, or more
/// families or dashes than the shader takes (the lines are sent instead).
fn shader_hatch(d: &crate::drafting::Drafting, u: &crate::drafting::HatchUse) -> Option<Vec<crate::draft::hatch::Placed>> {
    use crate::draft::hatch;
    let p = crate::draft::pat::lookup(d, &u.pattern)?;
    let k = match u.scale_mode {
        crate::drafting::ScaleMode::Paper => hatch::scale_k(u, 1.0) * SCREEN_HATCH_SCALE,
        crate::drafting::ScaleMode::Model => hatch::scale_k(u, 1.0),
    };
    let fams = hatch::place(&p, k, if u.angle.is_finite() { u.angle } else { 0.0 });
    let fits = !fams.is_empty() && fams.len() <= SHADER_FAMILIES && fams.iter().all(|f| f.dash.len() <= SHADER_DASHES && f.angle.is_finite() && f.base.iter().chain(&f.offset).chain(&f.dash).all(|v| v.is_finite()));
    fits.then_some(fams)
}

/// The on-screen hatch of a cut region whose tag has one: segments in world metres on the cut plane.
fn screen_hatch(d: &crate::drafting::Drafting, u: &crate::drafting::HatchUse, cut: &crate::section::Cut, outer: &[DVec3], holes: &[Vec<DVec3>], budget: usize) -> crate::draft::hatch::Hatched {
    use crate::draft::hatch;
    // the plane's own axes, in mm from its origin (as the cut lies on paper: plans north up)
    let flat = |p: &DVec3| {
        let q = *p - cut.origin;
        [q.dot(cut.u) * 1000.0, q.dot(cut.v) * 1000.0]
    };
    let rings: Vec<Vec<[f64; 2]>> = std::iter::once(outer).chain(holes.iter().map(|h| h.as_slice())).map(|r| r.iter().map(flat).collect()).collect();
    let Some(p) = crate::draft::pat::lookup(d, &u.pattern) else {
        return hatch::Hatched { lines: vec![], over: Some(format!("there is no hatch pattern {:?}", u.pattern)) };
    };
    // pattern mm to model mm: a paper-scaled hatch as on a 1:50 drawing, a model-scaled one as it is
    let k = match u.scale_mode {
        crate::drafting::ScaleMode::Paper => hatch::scale_k(u, 1.0) * SCREEN_HATCH_SCALE,
        crate::drafting::ScaleMode::Model => hatch::scale_k(u, 1.0),
    };
    hatch::generate(&rings, &hatch::place(&p, k, if u.angle.is_finite() { u.angle } else { 0.0 }), budget.min(hatch::MAX_SEGMENTS))
}

/// A cut as the app draws it (and the web page export carries it): its fills as triangles, by each region's tag cut style
/// (design §3.4), and its lines.
pub fn cut_answer(cut: &crate::section::Cut, drafting: &crate::drafting::Drafting) -> Value {
    // fills as triangles, ready to draw, by each region's tag cut style (design §3.4): the default
    // poché in `fill`; a tag's own solid colour in `solid`; a tag's hatch in `hatches` (its triangles and
    // its pattern placed on the plane, which the app's shader draws at the hatch's weight, with no limit on
    // lines); nothing for a tag whose cut fill is none. A pattern the shader can't take (over 16 families
    // or dashes) comes as lines instead: paper under it in `hatchFill`, its lines per tag in `hatch` (world
    // metres, on the plane). A tag with its own outline (weight or colour) lists its regions' rings in
    // `outlines`.
    use crate::drafting::CutFill;
    let mut fill: Vec<f64> = Vec::new();
    let mut paper: Vec<f64> = Vec::new();
    let mut owners: Vec<Id> = Vec::new();
    let mut by_tag: std::collections::BTreeMap<String, (String, Vec<f64>, Vec<String>)> = Default::default();
    let mut solid: std::collections::BTreeMap<String, (String, Vec<f64>)> = Default::default();
    let mut outlines: std::collections::BTreeMap<String, (f64, String, Vec<f64>)> = Default::default();
    let mut open: std::collections::BTreeSet<String> = Default::default();
    let mut shaded: std::collections::BTreeMap<String, (Value, Vec<f64>)> = Default::default();
    let mut budget = SCREEN_HATCH_SEGMENTS;
    let tri_list = |tris: Vec<[DVec3; 3]>, to: &mut Vec<f64>| to.extend(tris.iter().flat_map(|t| t.iter().flat_map(|p| [p.x, p.y, p.z])));
    let mut fills = crate::geom::FillBudget::default();
    for r in &cut.regions {
        let (o, h, tag) = (&r.outer, &r.holes, r.tag.as_deref());
        let style = tag.and_then(|t| drafting.tag_style(t));
        // (a fill with very many corners takes a while: a command's time limit is looked at between them)
        crate::deadline::poll();
        let tris = crate::geom::fill(o, h, cut.n, &mut fills);
        if let (Some(t), Some(st)) = (tag, style) {
            if st.cut.outline_mm > 0.0 || crate::draft::ir::parse_hex(&st.color).is_some() {
                let pen = crate::draft::ir::Pens::new(false).for_cut(drafting, tag);
                let [cr, cg, cb] = pen.rgb;
                let e = outlines.entry(t.to_string()).or_insert_with(|| (pen.w, format!("#{cr:02x}{cg:02x}{cb:02x}"), Vec::new()));
                for ring in std::iter::once(o).chain(h.iter()) {
                    for (i, a) in ring.iter().enumerate() {
                        let b = ring[(i + 1) % ring.len()];
                        e.2.extend([a.x, a.y, a.z, b.x, b.y, b.z]);
                    }
                }
            }
        }
        match (drafting.cut_fill(tag), drafting.cut_hatch(tag), tag) {
            (CutFill::Hatch, Some(u), Some(tag)) if shaded.contains_key(tag) || shader_hatch(drafting, u).is_some() => {
                let e = shaded.entry(tag.to_string()).or_insert_with(|| {
                    let fams: Vec<Value> = shader_hatch(drafting, u).unwrap_or_default().iter().map(|f| json!({"angle": f.angle, "base": f.base, "offset": f.offset, "dash": f.dash})).collect();
                    let w = if u.weight_mm.is_finite() && u.weight_mm > 0.0 { u.weight_mm } else { 0.13 };
                    (json!({"tag": tag, "color": u.color, "weight_mm": w, "pattern": u.pattern, "families": fams, "origin": cut.origin.to_array(), "u": cut.u.to_array(), "v": cut.v.to_array()}), Vec::new())
                });
                tri_list(tris, &mut e.1);
            }
            (CutFill::Hatch, Some(u), Some(tag)) => {
                let got = screen_hatch(drafting, u, cut, o, h, budget);
                let e = by_tag.entry(tag.to_string()).or_insert_with(|| (u.color.clone(), Vec::new(), Vec::new()));
                if let Some(why) = got.over {
                    if !e.2.contains(&why) {
                        e.2.push(why);
                    }
                    // too dense to draw here: the solid fill, as without a hatch
                    owners.extend(std::iter::repeat_n(r.owner, tris.len()));
                    tri_list(tris, &mut fill);
                    continue;
                }
                budget = budget.saturating_sub(got.lines.len());
                let to = |q: [f64; 2]| cut.origin + cut.u * (q[0] / 1000.0) + cut.v * (q[1] / 1000.0);
                for [a, b] in &got.lines {
                    let (a, b) = (to(*a), to(*b));
                    e.1.extend([a.x, a.y, a.z, b.x, b.y, b.z]);
                }
                tri_list(tris, &mut paper);
            }
            (CutFill::None, _, Some(tag)) => {
                open.insert(tag.to_string());
            }
            (CutFill::Solid, _, Some(tag)) if style.is_some_and(|s| crate::draft::ir::parse_hex(&s.cut.color).is_some()) => {
                let color = style.map(|s| s.cut.color.clone()).unwrap_or_default();
                tri_list(tris, &mut solid.entry(tag.to_string()).or_insert_with(|| (color, Vec::new())).1);
            }
            _ => {
                owners.extend(std::iter::repeat_n(r.owner, tris.len()));
                tri_list(tris, &mut fill);
            }
        }
    }
    let hatch: Vec<Value> = by_tag.into_iter().map(|(tag, (color, lines, notes))| json!({"tag": tag, "color": color, "lines": lines, "notes": notes})).collect();
    let solid: Vec<Value> = solid.into_iter().map(|(tag, (color, fill))| json!({"tag": tag, "color": color, "fill": fill})).collect();
    let outlines: Vec<Value> = outlines.into_iter().map(|(tag, (w, color, lines))| json!({"tag": tag, "weight_mm": w, "color": color, "lines": lines})).collect();
    let lines: Vec<f64> = cut.segments.iter().flat_map(|(a, b)| [a.x, a.y, a.z, b.x, b.y, b.z]).collect();
    let hatches: Vec<Value> = shaded
        .into_values()
        .map(|(mut v, fill)| {
            v["fill"] = json!(fill);
            v
        })
        .collect();
    json!({"regions": cut.regions.len(), "fill": fill, "fillOwners": owners, "hatchFill": paper, "hatch": hatch, "hatches": hatches, "solid": solid, "open": open, "outlines": outlines, "lines": lines})
}

impl Engine {
    pub(super) fn run_sections(&mut self, cmd: Command) -> Result<Value> {
        // tag styles are the whole model's, whatever component is open
        let drafting = self.model.drafting.clone();
        let m: &mut Model = active_model!(self);
        Ok(match cmd {
            Command::Section { origin, normal, path } => {
                let cut = m.section_styled(v3(origin), v3(normal), &drafting)?;
                if let Some(p) = &path {
                    let text = if p.to_ascii_lowercase().ends_with(".dxf") { cut.dxf() } else { cut.svg() };
                    crate::safety::write_output(p, text)?;
                }
                let mut answer = cut_answer(&cut, &drafting);
                answer["path"] = json!(path);
                answer
            }
            Command::SectionPlane { name, origin, normal, add } => {
                let n = DVec3::from(normal);
                if !(n.length() > 1e-9) || !crate::model::finite3(&origin) {
                    bail!("a section plane needs a point and a direction");
                }
                if add && m.active_sections.len() >= crate::model::MAX_ACTIVE_SECTIONS {
                    bail!("{} section planes are already cutting; the most is {}. Turn one off first", m.active_sections.len(), crate::model::MAX_ACTIVE_SECTIONS);
                }
                let id = m.new_id();
                let name = name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| format!("Section {}", m.sections.len() + 1));
                m.sections.push(crate::model::SectionPlane { id, name, origin, normal: n.normalize().to_array() });
                if !add {
                    m.active_sections.clear();
                }
                m.active_sections.push(id);
                json!({"section": id})
            }
            Command::SectionEdit { id, name, origin, normal, active, exclusive, delete } => {
                let i = m.sections.iter().position(|s| s.id == id).ok_or_else(|| anyhow::anyhow!("no section plane {id}"))?;
                if delete {
                    m.sections.remove(i);
                    m.active_sections.retain(|a| *a != id);
                    return Ok(json!({"deleted": id}));
                }
                let s = &mut m.sections[i];
                if let Some(n) = name.filter(|n| !n.trim().is_empty()) {
                    s.name = n.trim().chars().take(80).collect();
                }
                if let Some(o) = origin.filter(crate::model::finite3) {
                    s.origin = o;
                }
                if let Some(n) = normal.map(DVec3::from).filter(|n| n.length() > 1e-9) {
                    s.normal = n.normalize().to_array();
                }
                match active {
                    Some(true) => {
                        if exclusive {
                            m.active_sections.clear();
                        }
                        if !m.active_sections.contains(&id) {
                            if m.active_sections.len() >= crate::model::MAX_ACTIVE_SECTIONS {
                                bail!("{} section planes are already cutting; the most is {}. Turn one off first", m.active_sections.len(), crate::model::MAX_ACTIVE_SECTIONS);
                            }
                            m.active_sections.push(id);
                        }
                    }
                    Some(false) => m.active_sections.retain(|a| *a != id),
                    None => {}
                }
                json!({"section": id})
            }
            Command::SectionOff => {
                m.active_sections.clear();
                json!({})
            }
            other => unreachable!("command routed to the wrong group: {other:?}"),
        })
    }
}
