//! A section cut in a picture, photoreal or quick (#942): what is on the far side of the plane is left out, and the cut surfaces
//! are filled the way the 3D view fills them (a tag's own cut colour, else the dark poché).
//!
//! The plane is `RenderOpts::clip`: [origin, direction]; the direction's side is kept.

use crate::components::WFace;
use crate::drafting::CutFill;
use crate::model::Model;
use glam::DVec3;

/// The 3D view's own cut fill (`CAP_FILL` in app/src/viewport/sectioncap.ts), as sRGB 0..1.
const POCHE: [f32; 3] = [0x3a as f32 / 255.0, 0x3d as f32 / 255.0, 0x4a as f32 / 255.0];
/// Under a hatch: paper. (The hatch's lines are the drawing's; a photoreal picture has none.)
const PAPER: [f32; 3] = [0.97, 0.97, 0.96];

/// How far (m) the fill stands out from the cut, as in the 3D view: a face lying in the plane doesn't show through it.
const LIFT: f64 = 0.002;

/// Triangles of one colour.
pub struct Cap {
    pub color: [f32; 3],
    pub tris: Vec<[DVec3; 3]>,
}

/// The plane of a cut, if it is one: a point on it and the way it keeps.
pub fn plane(clip: Option<[f64; 6]>) -> Option<(DVec3, DVec3)> {
    let c = clip.filter(|c| c.iter().all(|x| x.is_finite()))?;
    let d = DVec3::new(c[3], c[4], c[5]).try_normalize()?;
    Some((DVec3::new(c[0], c[1], c[2]), d))
}

/// The filled cut surfaces of `m` (whose faces are `faces`).
pub fn caps(m: &Model, faces: &[WFace], (o, d): (DVec3, DVec3)) -> Vec<Cap> {
    let Ok(cut) = m.section_of(faces, o, d, &m.drafting) else { return vec![] };
    let mut out: Vec<Cap> = vec![];
    let mut budget = crate::geom::FillBudget::default();
    for r in &cut.regions {
        crate::deadline::poll();
        let tag = r.tag.as_deref();
        let color = match m.drafting.cut_fill(tag) {
            CutFill::None if tag.is_some() => continue,
            CutFill::Hatch => PAPER,
            CutFill::Solid => tag.and_then(|t| m.drafting.tag_style(t)).and_then(|s| crate::draft::ir::parse_hex(&s.cut.color)).map_or(POCHE, |c| c.map(|x| x as f32 / 255.0)),
            _ => POCHE,
        };
        // seen from the side that was cut away
        let tris: Vec<[DVec3; 3]> = crate::geom::fill(&r.outer, &r.holes, -d, &mut budget).into_iter().map(|t| t.map(|p| p - d * LIFT)).collect();
        match out.iter_mut().find(|c| c.color == color) {
            Some(c) => c.tris.extend(tris),
            None => out.push(Cap { color, tris }),
        }
    }
    out
}
