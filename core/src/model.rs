//! The model: vertices, edges and faces that share vertices (so a box is one
//! connected solid, not six loose squares), plus groups and materials.
//!
//! Rules that make it feel like a push/pull modeler:
//!  - Points closer than WELD snap to the same vertex (within one group).
//!  - A face drawn inside an existing coplanar face cuts a hole in it, so the
//!    new face can be pushed in (window) or pulled out (bay).
//!  - Push/pull on a face whose sides already stand on it just moves it
//!    (pull the top of a box higher); otherwise it extrudes new sides.

use crate::geom;
use anyhow::{anyhow, bail, Result};
use glam::DVec3;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

pub type Id = u32;
pub const WELD: f64 = 1e-6;
/// The smallest length a drawing command accepts (0.01 mm): anything shorter would draw a face with no area.
pub const MIN_SIZE: f64 = 10.0 * WELD;

/// True when a length measured as the difference of two coordinates is under `MIN_SIZE`. `10.0 * WELD` is
/// 9.999999999999999e-6, and far from the origin `to - from` for a 0.01 mm shape can land a few ulps under that,
/// so the comparison leaves 0.1 % of slack and a 0.01 mm rectangle or arc is accepted at every position.
pub fn below_min_size(len: f64) -> bool {
    len < MIN_SIZE * 0.999
}
/// How near an existing vertex a drawn line end must be to land on it (see `Model::heal_point`).
pub const HEAL: f64 = 1e-4;
const PLANAR: f64 = 1e-5;
/// The least area (model units squared) two faces on one plane must share to be split along each other's outline.
const CROSSING_MIN_AREA: f64 = 1e-9;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Vertex {
    pub p: DVec3,
    #[serde(default)]
    pub group: Option<Id>,
}

#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
pub struct Edge {
    pub a: Id,
    pub b: Id,
    #[serde(default)]
    pub group: Option<Id>,
    /// Soft edges are drawn only in X-ray / hidden-line debug: the seams of a
    /// curved surface, or the splits in a long street.
    #[serde(default, skip_serializing_if = "is_false")]
    pub soft: bool,
    /// edges of one arc, circle or welded curve share an id: picked, offset
    /// and followed as one
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub curve: Option<Id>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub hidden: bool,
    /// this edge's own line weight and style on drawing sheets; beats its tag's style. Boxed to keep `Edge` small.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub draft: Option<Box<crate::drafting::EdgeDraft>>,
    /// a UV seam: unwrapping cuts the surface along it (see docs/dev/uv-editor.md)
    #[serde(default, skip_serializing_if = "is_false")]
    pub seam: bool,
    /// the curve was drawn through this edge's `a` end (1), its `b` end (2) or both: the points it is edited by (curveedit.rs);
    /// and it has a sharp corner there (4 and 8, #939)
    #[serde(default, skip_serializing_if = "is_zero")]
    pub knots: u8,
}

fn is_zero(n: &u8) -> bool {
    *n == 0
}

pub(crate) fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
pub struct Face {
    /// Counter-clockwise about the face normal.
    pub outer: Vec<Id>,
    /// Clockwise about the face normal.
    #[serde(default)]
    pub holes: Vec<Vec<Id>>,
    #[serde(default)]
    pub material: Option<String>,
    /// the material on the face's back; None: the back shows `material`, as it always has
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub back_material: Option<String>,
    #[serde(default)]
    pub group: Option<Id>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub hidden: bool,
    /// where this face's picture sits when it was painted through from a neighbour (none: the material's own rule)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tex: Option<TexPlace>,
    /// where the face's texture lands, per corner (set by projection mapping); None: the material's own placement
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uv: Option<FaceUv>,
    /// vertex colours per corner (set by vertex painting, RGBA 0..1); None: the face shows only its material
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vcol: Option<FaceColors>,
    /// the second texture-coordinate set (the lightmap channel): per corner, in 0..1. Exported, never drawn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uv2: Option<FaceUv>,
}

/// A picture's placement on one face: unit axes lying in the face plane and the point the image corner sits on.
/// Used only while the face still wears `material` and the axes still lie in its plane.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TexPlace {
    pub material: String,
    #[serde(deserialize_with = "lenient::de3")]
    pub u: [f64; 3],
    #[serde(deserialize_with = "lenient::de3")]
    pub v: [f64; 3],
    #[serde(deserialize_with = "lenient::de3")]
    pub origin: [f64; 3],
}

impl TexPlace {
    /// Every number finite and within `MAX_COORD` (a damaged file may hold others; see `Model::vet_face_data`).
    pub fn sane(&self) -> bool {
        self.u.iter().chain(&self.v).chain(&self.origin).all(|&x| sane(x))
    }
}

/// Per-corner data (texture coordinates, vertex colours) is kept as f32: a value the model can hold is finite and
/// within `MAX_COORD`.
pub fn sane32(v: f32) -> bool {
    v.is_finite() && (v as f64).abs() <= MAX_COORD
}

/// A texture coordinate worked out in f64, as the model keeps it (f32). Refused when it isn't a number or is out of
/// range (a tiny projection scale or a huge transform can make one), so a model never holds one.
pub fn uv32(p: [f64; 2]) -> Result<[f32; 2]> {
    let q = [p[0] as f32, p[1] as f32];
    if !sane32(q[0]) || !sane32(q[1]) {
        bail!("that would put texture coordinates out of range (not a number, or more than {MAX_COORD:e} tiles), so it was not done");
    }
    Ok(q)
}

/// `uv32` for a whole loop of corners.
pub fn uv32_ring(r: &[[f64; 2]]) -> Result<Vec<[f32; 2]>> {
    r.iter().map(|p| uv32(*p)).collect()
}

/// Reading per-corner numbers from a file: a `null` (what JSON holds for a number that isn't one) is read as NaN instead
/// of failing the whole file, so `Model::vet_face_data` can leave out just that face's data, with a notice.
mod lenient {
    use serde::{Deserialize, Deserializer};

    fn nan_for_null<const N: usize>(a: [Option<f64>; N]) -> [f64; N] {
        a.map(|x| x.unwrap_or(f64::NAN))
    }

    fn f32s<const N: usize>(a: [Option<f64>; N]) -> [f32; N] {
        nan_for_null(a).map(|x| x as f32)
    }

    pub fn de3<'de, D: Deserializer<'de>>(d: D) -> Result<[f64; 3], D::Error> {
        Ok(nan_for_null(<[Option<f64>; 3]>::deserialize(d)?))
    }

    pub fn ring2<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<[f32; 2]>, D::Error> {
        Ok(Vec::<[Option<f64>; 2]>::deserialize(d)?.into_iter().map(f32s).collect())
    }

    pub fn rings2<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Vec<[f32; 2]>>, D::Error> {
        Ok(Vec::<Vec<[Option<f64>; 2]>>::deserialize(d)?.into_iter().map(|r| r.into_iter().map(f32s).collect()).collect())
    }

    /// Vertex colours (RGBA, 0..1): a value past either end is read as that end; a missing one stays NaN, so the
    /// face's colours are dropped as before (`vet_face_data`).
    fn rgba(a: [Option<f64>; 4]) -> [f32; 4] {
        f32s(a).map(|x| if x.is_nan() { x } else { x.clamp(0.0, 1.0) })
    }

    pub fn ring4<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<[f32; 4]>, D::Error> {
        Ok(Vec::<[Option<f64>; 4]>::deserialize(d)?.into_iter().map(rgba).collect())
    }

    pub fn rings4<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Vec<[f32; 4]>>, D::Error> {
        Ok(Vec::<Vec<[Option<f64>; 4]>>::deserialize(d)?.into_iter().map(|r| r.into_iter().map(rgba).collect()).collect())
    }
}

/// Texture coordinates for a face's corners, in tiles (1 = one whole picture), v up the picture. One entry per vertex
/// of each loop, in the loop's order. A face whose loops have changed size since ignores them.
#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
pub struct FaceUv {
    #[serde(deserialize_with = "lenient::ring2")]
    pub outer: Vec<[f32; 2]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty", deserialize_with = "lenient::rings2")]
    pub holes: Vec<Vec<[f32; 2]>>,
}

impl FaceUv {
    /// Every coordinate finite and within `MAX_COORD`.
    pub fn sane(&self) -> bool {
        self.outer.iter().chain(self.holes.iter().flatten()).flatten().all(|&x| sane32(x))
    }

    /// How many corners it holds.
    pub fn corners(&self) -> usize {
        self.outer.len() + self.holes.iter().map(Vec::len).sum::<usize>()
    }

    /// Do the coordinates still fit the face's loops?
    pub fn fits(&self, f: &Face) -> bool {
        self.outer.len() == f.outer.len() && self.holes.len() == f.holes.len() && self.holes.iter().zip(&f.holes).all(|(a, b)| a.len() == b.len())
    }
}

/// Vertex colours for a face's corners (RGBA, 0..1, white = no tint): one entry per vertex of each loop, in the loop's
/// order. A face whose loops have changed size since ignores them.
#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
pub struct FaceColors {
    #[serde(deserialize_with = "lenient::ring4")]
    pub outer: Vec<[f32; 4]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty", deserialize_with = "lenient::rings4")]
    pub holes: Vec<Vec<[f32; 4]>>,
}

impl FaceColors {
    /// Every channel finite and within `MAX_COORD`.
    pub fn sane(&self) -> bool {
        self.outer.iter().chain(self.holes.iter().flatten()).flatten().all(|&x| sane32(x))
    }

    /// How many corners it holds.
    pub fn corners(&self) -> usize {
        self.outer.len() + self.holes.iter().map(Vec::len).sum::<usize>()
    }

    /// Do the colours still fit the face's loops?
    pub fn fits(&self, f: &Face) -> bool {
        self.outer.len() == f.outer.len() && self.holes.len() == f.holes.len() && self.holes.iter().zip(&f.holes).all(|(a, b)| a.len() == b.len())
    }
}

#[derive(Clone, Debug, PartialEq, Default, Serialize, Deserialize)]
pub struct Group {
    pub name: String,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub hidden: bool,
    /// the group this one sits inside (None: top level)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<Id>,
    /// can't be moved, edited or deleted until unlocked
    #[serde(default, skip_serializing_if = "is_false")]
    pub locked: bool,
    /// made by the Wall, Stairs, Roof or Column tool: its settings, to change and rebuild it (see `recipe`)
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "crate::recipe::lenient")]
    pub recipe: Option<crate::recipe::Recipe>,
    /// Its own drawing axes (origin, red, green; blue is red × green), in the same space as its geometry: used
    /// while it is open for editing, and they move with it. None: it draws on the axes of what it sits in (#266).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub axes: Option<[[f64; 3]; 3]>,
    /// how the cut plan cuts it: edge banding, grain, or not at all (`cut_part`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cut: Option<crate::cutplan::PartMarks>,
}

/// A model file written before 0.3.6 holds the absolute path of the library file; keep only its name,
/// so a home folder never travels with a shared model or reaches an agent.
fn de_source<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    let v: Option<String> = Option::deserialize(d)?;
    Ok(v.map(|s| match s.rfind(['/', '\\']) {
        Some(i) => s[i + 1..].to_string(),
        None => s,
    }))
}

/// A reusable piece (door, window, tree): geometry kept once, placed many
/// times. Editing the definition updates every placement.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Definition {
    pub name: String,
    /// Shared, not copied, between undo steps: a 200,000-triangle import
    /// stays one copy until the component itself is edited.
    pub model: std::sync::Arc<Model>,
    /// defaults for its placements' Dynamic Component attributes
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub attrs: BTreeMap<String, String>,
    /// the library file it came from, as `<file name>#<hash of its bytes>` (placing the same file again
    /// reuses it; a changed or different file with the same name doesn't). Never a folder path: an older
    /// file's absolute path is cut down to the file name when the model is read (CASHOUT-004).
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "de_source")]
    pub source: Option<String>,
    /// placed on a face, it cuts an opening there (doors, windows)
    #[serde(default, skip_serializing_if = "is_false")]
    pub cuts: bool,
    /// always turns to face the camera, around its own blue axis (flat
    /// people and trees, like SketchUp's scale figure). Drawn facing -y.
    #[serde(default, skip_serializing_if = "is_false")]
    pub face_me: bool,
    /// how the cut plan cuts every placement of it (`cut_part`)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cut: Option<crate::cutplan::PartMarks>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Instance {
    pub def: Id,
    pub name: String,
    pub transform: glam::DMat4,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub hidden: bool,
    /// Dynamic Component attributes: values or "=formulas" (see `dynamic`)
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub attrs: BTreeMap<String, String>,
    /// the group this placement sits inside (None: top level)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<Id>,
}

/// A construction guide: a line (with `dir`) or a point. Snappable, never exported.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Guide {
    pub id: Id,
    pub p: DVec3,
    #[serde(default)]
    pub dir: Option<DVec3>,
}

/// A note on the model: a dimension between two points (drawn `offset`
/// away from them), or a text label (with an optional leader to a point).
///
/// A dimension may be attached to geometry: `anchors[0]` holds `a` and `anchors[1]` holds `b` (#59). An attached end
/// follows the geometry (`Model::settle_anchors` moves `a`/`b` after every edit, in the same undo step), so moving a
/// wall moves the dimension and its value; a free end (None) keeps its point. Files without `anchors` (every file
/// before 0.3.8) read as two free ends, and a dimension with none is written exactly as before.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Annotation {
    Dimension {
        id: Id,
        a: DVec3,
        b: DVec3,
        offset: DVec3,
        #[serde(default, skip_serializing_if = "both_free")]
        anchors: Box<[Option<crate::drafting::Anchor>; 2]>,
        /// The dimension's plane, as its normal (#445): the offset lies in the plane through `a` and `b` with this
        /// normal. A face's normal makes a dimension that lies in that face. None (every file before this) keeps
        /// whatever direction `offset` already has.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        plane: Option<DVec3>,
        /// How far the extension lines stop short of the measured points, in metres (None: the default).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        gap: Option<f64>,
        /// How far the extension lines run past the dimension line, in metres (None: the default).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        over: Option<f64>,
    },
    Text { id: Id, at: DVec3, text: String, #[serde(default)] leader: Option<DVec3> },
    /// A door's swing on plan: the leaf turns about `hinge` from closed
    /// (reaching `from`, across the opening) to open (reaching `to`).
    Swing { id: Id, hinge: DVec3, from: DVec3, to: DVec3 },
}

fn both_free(a: &[Option<crate::drafting::Anchor>; 2]) -> bool {
    a.iter().all(Option::is_none)
}

impl Annotation {
    /// A dimension between two fixed points (no anchors).
    pub fn dimension(id: Id, a: DVec3, b: DVec3, offset: DVec3) -> Annotation {
        Annotation::Dimension { id, a, b, offset, anchors: Box::new([None, None]), plane: None, gap: None, over: None }
    }

    /// Does this dimension carry a plane or its own extension-line lengths (#445)? Older builds would drop them.
    pub fn has_dim_style(&self) -> bool {
        matches!(self, Annotation::Dimension { plane, gap, over, .. } if plane.is_some() || gap.is_some() || over.is_some())
    }

    /// Is this a dimension with at least one end attached to geometry?
    pub fn is_attached(&self) -> bool {
        matches!(self, Annotation::Dimension { anchors, .. } if anchors.iter().any(Option::is_some))
    }

    pub fn id(&self) -> Id {
        match self {
            Annotation::Dimension { id, .. } | Annotation::Text { id, .. } | Annotation::Swing { id, .. } => *id,
        }
    }
}

/// A saved camera ("scene" in other modelers).
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct View {
    pub name: String,
    pub eye: [f64; 3],
    pub target: [f64; 3],
    pub fov: f64,
    /// Match Photo: the photo seen from this camera (data URL)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub photo: Option<String>,
    /// What else the scene remembers (SketchUp's scene properties): the view
    /// style (as the app keeps it), tag visibility, what was hidden, and the
    /// section cut ([origin, normal]). None: not remembered, left as it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub style: Option<serde_json::Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tags: Option<BTreeMap<String, bool>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden: Option<Vec<Id>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub section: Option<[f64; 6]>,
    /// A scene that shows only these (groups, components, faces, edges) and hides everything else, including
    /// whatever is drawn after the scene was saved (#229). None: `hidden` says what's hidden, as before.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub only: Option<Vec<Id>>,
    /// The model's custom drawing axes (origin, red, green) when the scene was saved (#67). None: the scene was
    /// saved with the model's own axes, or is camera only, so showing it leaves the axes as they are.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub axes: Option<[[f64; 3]; 3]>,
    /// The shadow date and time when the scene was saved (#67). None: not remembered, left as it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sun: Option<SunWhen>,
    /// The active tag when the scene was saved (#67). None: not remembered, left as it is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_tag: Option<String>,
}

/// The local date and time the shadows are cast for (the same texts `sun` reads: "2026-06-21", "15:30").
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SunWhen {
    pub date: String,
    pub time: String,
}

/// Whether a group, placement, face or line throws shadows and takes them. Both default to yes, so only an entity
/// that turns one off has an entry (`Model::shadow_flags`).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ShadowFlags {
    #[serde(default = "yes")]
    pub cast: bool,
    #[serde(default = "yes")]
    pub receive: bool,
}

/// The longest tag name a scene's active tag may carry (the same bound `scene_state` uses).
pub const MAX_TAG_NAME: usize = 200;

/// The most section planes that may cut at once (the web export page lists the same number): each is a clipping plane
/// on every material in the viewport.
pub const MAX_ACTIVE_SECTIONS: usize = 12;

fn yes() -> bool {
    true
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Material {
    /// The color (for textures: the image's average color, used by renders).
    #[serde(deserialize_with = "unit_range::colour")]
    pub color: [f32; 3],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub texture: Option<Texture>,
    /// see-through in the view (reference images); 1 = solid
    #[serde(default = "one", skip_serializing_if = "is_one", deserialize_with = "unit_range::opacity")]
    pub opacity: f32,
    /// physically based: 0 mirror-smooth .. 1 matte (none: by its name)
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "unit_range::optional")]
    pub roughness: Option<f32>,
    /// 0 paint, plastic, wood .. 1 metal
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "unit_range::optional")]
    pub metalness: Option<f32>,
    /// clear glass (renders see through it)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glass: Option<bool>,
    /// glows (a lamp, a screen): how bright, 0..100
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "unit_range::emission")]
    pub emission: Option<f32>,
    /// pictures that vary the finish across the surface (a free PBR set: roughness, metalness, normal)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub maps: Option<PbrMaps>,
}

/// A Radiance .hdr picture (equirectangular) the photoreal renders are lit by: see `hdri`. The picture is kept in the file as
/// base64 text, so the model is self-contained.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Hdri {
    /// the .hdr file, base64 (shared, so an undo step keeps it without copying it)
    pub data: std::sync::Arc<str>,
    /// degrees the picture is turned counter-clockwise (seen from above)
    #[serde(default, deserialize_with = "unit_range::rotation")]
    pub rotation: f32,
    /// how strong its light is: 0 .. `hdri::MAX_STRENGTH`, 1 as the picture says
    #[serde(default = "one", deserialize_with = "unit_range::hdri_strength")]
    pub strength: f32,
}

/// The most a normal map's bumps are scaled by.
pub const MAX_NORMAL_STRENGTH: f32 = 4.0;

/// The pictures of a PBR set that sit on top of a material's colour and finish, each a PNG or JPEG data: URL laid the
/// way the material's own picture is (so a set's colour, roughness and normal pictures line up). Roughness is read from
/// the picture's green channel (a grey picture is the same in all of them), metalness from its blue, the normal map as
/// a tangent-space RGB picture (OpenGL, +Y up); each is multiplied into the material's scalar `roughness`/`metalness`
/// (none: 1) so the scalar still dials the set up or down.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PbrMaps {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roughness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metalness: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal: Option<String>,
    /// how strongly the normal map bends the surface: 0 flat .. 4; 1 as drawn
    #[serde(default = "one", skip_serializing_if = "is_one", deserialize_with = "unit_range::normal_strength")]
    pub normal_strength: f32,
}

impl Default for PbrMaps {
    fn default() -> Self {
        PbrMaps { roughness: None, metalness: None, normal: None, normal_strength: 1.0 }
    }
}

impl PbrMaps {
    pub fn is_empty(&self) -> bool {
        self.roughness.is_none() && self.metalness.is_none() && self.normal.is_none()
    }

    /// The pictures it holds, with the name each goes by in messages.
    fn pictures_mut(&mut self) -> [(&'static str, &mut Option<String>); 3] {
        [("roughness map", &mut self.roughness), ("metalness map", &mut self.metalness), ("normal map", &mut self.normal)]
    }
}

impl Default for Material {
    fn default() -> Self {
        // solid unless asked: a derived default would make new materials invisible
        Material { color: [0.8, 0.8, 0.8], texture: None, opacity: 1.0, roughness: None, metalness: None, glass: None, emission: None, maps: None }
    }
}

impl Material {
    /// How solid it looks in the model view, 0.05 to 1. Glass nobody gave an opacity is clear too: asked for, or a plain
    /// colour called so (the panes of the app's own windows).
    pub fn solidity(&self, name: &str) -> f32 {
        let named = || name.split(|c: char| !c.is_alphanumeric()).any(|w| w.eq_ignore_ascii_case("glass"));
        if self.texture.is_none() && self.opacity >= 1.0 && self.glass.unwrap_or_else(named) {
            GLASS_SOLIDITY
        } else {
            self.opacity.clamp(0.05, 1.0)
        }
    }

    /// Roughness and metalness as renders use them (asked for, else from the name).
    pub fn pbr(&self, name: &str) -> (f32, f32) {
        let n = name.to_ascii_lowercase();
        let metal_name = ["metal", "steel", "chrome", "alumin", "iron", "copper", "brass"].iter().any(|w| n.contains(w));
        let metal = self.metalness.unwrap_or(if metal_name { 1.0 } else { 0.0 }).clamp(0.0, 1.0);
        let rough = self.roughness.unwrap_or(if metal >= 0.5 { 0.3 } else { 0.6 }).clamp(0.0, 1.0);
        (rough, metal)
    }
}

/// The most crossings between outlines that are cut apart under a time limit (about a second's work).
pub(crate) const MAX_CROSSINGS: usize = 4_000;
/// The same for the person's own command, which has no time limit: far past anything drawn by hand, well short of
/// what takes a boolean gigabytes (outlines from a file or a plugin can cross each other a million times).
const MAX_CROSSINGS_UNTIMED: usize = 50_000;

fn rings(p: &geo::Polygon<f64>) -> impl Iterator<Item = &geo::LineString<f64>> {
    std::iter::once(p.exterior()).chain(p.interiors())
}

/// How solid glass looks in the model view when nobody said.
pub const GLASS_SOLIDITY: f32 = 0.35;

fn one() -> f32 {
    1.0
}

fn is_one(v: &f32) -> bool {
    (*v - 1.0).abs() < 1e-6
}

/// An image material. Faces show it at `width` x `height` meters per tile,
/// laid along each face, or, with `project`, projected along one direction so
/// the picture runs across every face it's painted on.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Texture {
    /// a data: URL (PNG or JPEG)
    pub data: String,
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<[f64; 3]>,
    /// for projected textures: a point the image's corner sits on
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<[f64; 3]>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Model {
    pub next_id: Id,
    pub vertices: BTreeMap<Id, Vertex>,
    pub edges: BTreeMap<Id, Edge>,
    pub faces: BTreeMap<Id, Face>,
    pub groups: BTreeMap<Id, Group>,
    pub materials: BTreeMap<String, Material>,
    #[serde(default)]
    pub active_group: Option<Id>,
    /// Tag name -> visible.
    #[serde(default)]
    pub tags: BTreeMap<String, bool>,
    /// the ready-made setting it's in ("studio" lights renders differently)
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<String>,
    /// an HDRI the renders are lit by (and that shows behind the model) in place of the plain sky
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hdri: Option<Hdri>,
    /// a color per tag (for Color by tag)
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty", deserialize_with = "unit_range::colours")]
    pub tag_colors: BTreeMap<String, [f32; 3]>,
    /// Tags whose groups and components are locked: they can't be edited, moved or deleted until the tag is unlocked (#558)
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub locked_tags: BTreeSet<String>,
    #[serde(default)]
    pub definitions: BTreeMap<Id, Definition>,
    #[serde(default)]
    pub instances: BTreeMap<Id, Instance>,
    #[serde(default)]
    pub guides: Vec<Guide>,
    /// corners marked across matched photos (Photo modeling), kept with the model
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub photo_points: Vec<crate::photomodel::PhotoPoint>,
    /// subdivision objects' editable cages, by group
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub cages: BTreeMap<Id, crate::subd::Editable>,
    /// lines to build between photo points (index pairs)
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub photo_edges: Vec<[usize; 2]>,
    /// the guide points the last photo solve placed (replaced on the next)
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub photo_guides: Vec<Id>,
    #[serde(default)]
    pub views: Vec<View>,
    /// clips played in order for videos (turntables, walks, sun studies)
    #[serde(default, skip_serializing_if = "crate::timeline::Timeline::is_empty")]
    pub timeline: crate::timeline::Timeline,
    /// keyframes on groups and components (see `anim`); never applied to the model itself, only to pictures of it
    #[serde(default, skip_serializing_if = "crate::anim::Anim::is_empty")]
    pub anim: crate::anim::Anim,
    /// Imported glTF tracks on this component's groups, kept for re-export.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gltf_motion: Option<std::sync::Arc<crate::gltf::motion::Motion>>,
    #[serde(default)]
    pub annotations: Vec<Annotation>,
    /// Display units: "m", "cm", "mm", "ft" (feet and inches) or "in". Geometry is always meters.
    #[serde(default = "meters", skip_serializing_if = "is_meters")]
    pub units: String,
    /// Classifier: IFC types (IfcWall, IfcDoor, ...) by group / placement id
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub classes: BTreeMap<Id, String>,
    /// Geo-location of the model's origin
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<Location>,
    /// Point clouds (scans), by id
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub clouds: BTreeMap<Id, crate::cloud::Cloud>,
    /// Section planes (SketchUp's), and the one cutting now
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<SectionPlane>,
    /// The section planes cutting now (several can cut at once; the kept region is the intersection of each plane's
    /// keep side). Saved under the old key `active_section`: nothing, one id (exactly the old file) or, with several, a
    /// list; an old file's single id or null reads into this list. The first is the primary plane (fills, 2D views).
    #[serde(rename = "active_section", default, skip_serializing_if = "Vec::is_empty", with = "active_sections_serde")]
    pub active_sections: Vec<Id>,
    /// Drawing axes moved with the Axes tool: origin, red and green directions
    /// (blue is red × green). None: the model's own axes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub axes: Option<[[f64; 3]; 3]>,
    /// The date and time the shadows are cast for (the last one set or a scene brought back). None: the app's own sun.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sun_when: Option<SunWhen>,
    /// The active tag, the one a scene remembers. None: no tag is active.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_tag: Option<String>,
    /// Entities that turn off throwing or taking shadows, by id (absent: both on). See `shadow_flags`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub shadows: BTreeMap<Id, ShadowFlags>,
    /// Drafting styles (tag line weights, hatches, dimension and text styles): see `drafting`
    #[serde(default, skip_serializing_if = "crate::drafting::Drafting::is_empty")]
    pub drafting: crate::drafting::Drafting,
    /// What the cut plan buys: sheet and board sizes, saw kerf, trim and prices per material (see `cutplan`)
    #[serde(default, skip_serializing_if = "crate::cutplan::CutStock::is_default")]
    pub cut_stock: crate::cutplan::CutStock,
    /// Small texts plugins keep with the model (their settings), by plugin id (see `Command::PluginData`)
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub plugin_data: BTreeMap<String, String>,
    /// Drawing sheets (page records), by id. What is on them is in `sheet_items`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub sheets: BTreeMap<Id, crate::drafting::Sheet>,
    /// Everything on paper, flat and keyed by its own id so undo works per item. `Arc`: a step's copy of the model shares them.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub sheet_items: BTreeMap<Id, std::sync::Arc<crate::drafting::SheetItem>>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub title_blocks: BTreeMap<Id, std::sync::Arc<crate::drafting::TitleBlock>>,
    /// A time limit for the work in progress (never saved): set by a command that can be slow on a big model,
    /// checked inside the expensive loops (`over_deadline`), so the limit holds end to end.
    #[serde(skip)]
    pub deadline: Option<crate::clock::Instant>,
    /// Ids an operation moved or split, for anchors on sheets to follow (never saved; `Engine::exec` settles and clears it)
    #[serde(skip)]
    pub remaps: Vec<crate::anchors::Remap>,
}

/// A named section plane: cuts away the side its normal points from.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SectionPlane {
    pub id: Id,
    pub name: String,
    pub origin: [f64; 3],
    pub normal: [f64; 3],
}

impl Model {
    /// The planes cutting now, as (origin, unit normal), the primary first; ids that match no plane are skipped.
    pub fn active_section_planes(&self) -> Vec<(DVec3, DVec3)> {
        self.active_sections.iter().filter_map(|id| self.sections.iter().find(|s| s.id == *id)).map(|s| (DVec3::from(s.origin), DVec3::from(s.normal).normalize_or_zero())).collect()
    }

    /// Is `p` kept by the section cut? With several planes cutting, only what is on the keep side of every one stays.
    pub fn section_keeps(&self, p: DVec3) -> bool {
        self.active_section_planes().iter().all(|(o, n)| (p - *o).dot(*n) >= -1e-9)
    }
}

/// Where the model's origin is on Earth. By default +Y is true north; `north` turns that, so the model
/// can sit at any angle and the sun still comes from the right compass direction.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Location {
    pub lat: f64,
    pub lon: f64,
    /// meters above sea level at the origin
    #[serde(default)]
    pub elevation: f64,
    /// degrees clockwise (seen from above) from +Y to true north; 0 means +Y points north
    #[serde(default)]
    pub north: f64,
}

fn meters() -> String {
    "m".into()
}

fn is_meters(u: &String) -> bool {
    u == "m"
}

pub fn pairs(l: &[Id]) -> impl Iterator<Item = (Id, Id)> + '_ {
    (0..l.len()).map(move |i| (l[i], l[(i + 1) % l.len()]))
}

/// Whether the boxes round two 2D outlines overlap (a cheap test before a boolean).
fn overlaps_box(a: &[glam::DVec2], b: &[glam::DVec2]) -> bool {
    let span = |p: &[glam::DVec2]| p.iter().fold((glam::DVec2::MAX, glam::DVec2::MIN), |(lo, hi), q| (lo.min(*q), hi.max(*q)));
    let ((alo, ahi), (blo, bhi)) = (span(a), span(b));
    alo.cmplt(bhi).all() && blo.cmplt(ahi).all()
}

fn same_set(a: &[Id], b: &[Id]) -> bool {
    a.len() == b.len() && a.iter().collect::<BTreeSet<_>>() == b.iter().collect::<BTreeSet<_>>()
}

impl Face {
    pub fn loops(&self) -> impl Iterator<Item = &Vec<Id>> {
        std::iter::once(&self.outer).chain(self.holes.iter())
    }

    /// Its per-corner data and painted-through placement hold only numbers the model can keep (see `sane`).
    pub fn data_sane(&self) -> bool {
        self.uv.as_ref().is_none_or(FaceUv::sane) && self.uv2.as_ref().is_none_or(FaceUv::sane) && self.vcol.as_ref().is_none_or(FaceColors::sane) && self.tex.as_ref().is_none_or(TexPlace::sane)
    }

    /// About how many bytes its texture coordinates, vertex colours and painted-through placement take in the file (on
    /// the high side, like the rest of `Model::size_estimate`).
    pub fn data_estimate(&self) -> usize {
        let uv = |u: &FaceUv| 40 + 28 * u.corners() + 4 * u.holes.len();
        self.uv.as_ref().map_or(0, uv) + self.uv2.as_ref().map_or(0, uv) + self.vcol.as_ref().map_or(0, |c| 40 + 52 * c.corners() + 4 * c.holes.len()) + self.tex.as_ref().map_or(0, |t| 300 + jl(&t.material))
    }

    /// About how many bytes the same take in memory (for the undo budget).
    pub fn data_bytes(&self) -> usize {
        let uv = |u: &FaceUv| 48 + 8 * u.corners() + 24 * u.holes.len();
        self.uv.as_ref().map_or(0, uv) + self.uv2.as_ref().map_or(0, uv) + self.vcol.as_ref().map_or(0, |c| 48 + 16 * c.corners() + 24 * c.holes.len()) + self.tex.as_ref().map_or(0, |t| 96 + t.material.len())
    }
    pub fn uses_edge(&self, a: Id, b: Id) -> bool {
        self.loops().any(|l| pairs(l).any(|(x, y)| (x == a && y == b) || (x == b && y == a)))
    }
    pub fn reverse(&mut self) {
        self.outer.reverse();
        for h in &mut self.holes {
            h.reverse();
        }
        if let Some(uv) = &mut self.uv {
            uv.outer.reverse();
            for h in &mut uv.holes {
                h.reverse();
            }
        }
        if let Some(uv) = &mut self.uv2 {
            uv.outer.reverse();
            for h in &mut uv.holes {
                h.reverse();
            }
        }
        if let Some(c) = &mut self.vcol {
            c.outer.reverse();
            for h in &mut c.holes {
                h.reverse();
            }
        }
    }
}

/// What `Model::heal` did: which face stayed, which one went, the sides of the one that went, and the sides that
/// lay between them (each as (smaller id, larger id)).
pub(crate) struct Healed {
    pub(crate) keep: Id,
    gone: Id,
    gone_sides: Vec<(Id, Id)>,
    shared: BTreeSet<(Id, Id)>,
}

/// A vertex and where it is.
type Placed = (Id, DVec3);

/// Vertices by place and edges by their ends, for commands that add many of them: the answers are the ones `vertex_in`
/// and `find_edge` give (the lowest id that fits), without going over the whole model each time. Ids only grow, so it
/// takes in whatever was added since it last looked; nothing may be moved or removed while one is in use. One Lookup
/// serves one command, which may look at only so many listed points in all (`LOOKS`).
#[derive(Default)]
pub(crate) struct Lookup {
    vertices_to: Option<Id>,
    /// each cell's points in id order, with where they are
    cells: HashMap<(Option<Id>, [i64; 3]), Vec<Placed>>,
    edges_to: Option<Id>,
    ends: HashMap<(Id, Id), Id>,
    looks: u64,
    /// faces by where they are (only when asked for, see `with_faces`)
    faces: Option<FaceCells>,
    /// set when a face was cut (edges and faces moved): this Lookup no longer matches the model
    pub(crate) stale: bool,
    /// faces are made exactly as given: their winding kept (a flat face facing down stays facing down) and never cut
    /// into or out of a coplanar face beside them (for a command building a whole shell, see `polygons`' `exact`)
    pub(crate) exact: bool,
}

/// Faces by the cells their bounding boxes touch, so a new face is compared with the faces near it, not every face.
/// The cells start 4 m across and halve (down to 1 cm) when many faces crowd into one, so a part of tiny faces or a
/// stack of thin ones is told apart too.
struct FaceCells {
    to: Option<Id>,
    cell: f64,
    cells: HashMap<[i64; 3], Vec<Id>>,
    /// faces too big to list in every cell they touch, with their boxes: always candidates
    big: Vec<(Id, DVec3, DVec3)>,
}

impl Default for FaceCells {
    fn default() -> Self {
        FaceCells { to: None, cell: Self::CELL, cells: HashMap::new(), big: Vec::new() }
    }
}

impl FaceCells {
    const CELL: f64 = 4.0;
    /// The smallest the cells get.
    const MIN_CELL: f64 = 0.01;
    /// How many faces one cell may list before the cells are halved.
    const CROWDED: usize = 48;
    /// Most cells one face is listed in.
    const MAX_CELLS: i64 = 64;
    const PAD: f64 = 0.05;

    fn range(&self, lo: DVec3, hi: DVec3) -> ([i64; 3], [i64; 3]) {
        let f = |p: DVec3| ((p - DVec3::splat(Self::PAD)) / self.cell).floor().to_array().map(|x| x as i64);
        let g = |p: DVec3| ((p + DVec3::splat(Self::PAD)) / self.cell).floor().to_array().map(|x| x as i64);
        (f(lo), g(hi))
    }

    fn bounds(m: &Model, f: &Face) -> Option<(DVec3, DVec3)> {
        let mut it = f.outer.iter().filter_map(|v| m.vertices.get(v)).map(|v| v.p);
        let first = it.next()?;
        Some(it.fold((first, first), |(lo, hi), p| (lo.min(p), hi.max(p))))
    }

    fn take_in(&mut self, m: &Model) {
        use std::ops::Bound::*;
        loop {
            let mut crowded = false;
            for (&id, f) in m.faces.range((self.to.map_or(Unbounded, Excluded), Unbounded)) {
                self.to = Some(id);
                let Some((lo, hi)) = Self::bounds(m, f) else { continue };
                let (a, b) = self.range(lo, hi);
                let count = (0..3).map(|i| (b[i] - a[i]).saturating_add(1)).fold(1i64, |x, y| x.saturating_mul(y));
                if count > Self::MAX_CELLS {
                    self.big.push((id, lo, hi));
                    continue;
                }
                for x in a[0]..=b[0] {
                    for y in a[1]..=b[1] {
                        for z in a[2]..=b[2] {
                            let list = self.cells.entry([x, y, z]).or_default();
                            list.push(id);
                            crowded |= list.len() > Self::CROWDED;
                        }
                    }
                }
            }
            // faces crowd into cells much bigger than they are: smaller cells, and everything listed again
            if crowded && self.cell > Self::MIN_CELL {
                self.cell = (self.cell / 2.0).max(Self::MIN_CELL);
                self.to = None;
                self.cells.clear();
                self.big.clear();
                continue;
            }
            return;
        }
    }
}

impl Lookup {
    /// Cells a few times the weld distance across, so two points within it are at most one cell apart on each axis.
    const CELL: f64 = 4.0 * WELD;

    fn cell(p: DVec3) -> [i64; 3] {
        (p / Self::CELL).floor().to_array().map(|x| x as i64)
    }

    fn after(last: Option<Id>) -> (std::ops::Bound<Id>, std::ops::Bound<Id>) {
        use std::ops::Bound::*;
        (last.map_or(Unbounded, Excluded), Unbounded)
    }

    /// How many listed points one command may look at in all. Points in ordinary models are far apart next to the
    /// weld distance, so one search looks at a handful; this leaves room for millions of searches through dense spots.
    const LOOKS: u64 = 1 << 26;

    pub(crate) fn vertex(&mut self, m: &Model, p: DVec3, group: Option<Id>) -> Result<Option<Id>> {
        for (&id, v) in m.vertices.range(Self::after(self.vertices_to)) {
            self.cells.entry((v.group, Self::cell(v.p))).or_default().push((id, v.p));
            self.vertices_to = Some(id);
        }
        let c = Self::cell(p);
        let mut best: Option<Id> = None;
        for dx in -1..=1i64 {
            for dy in -1..=1i64 {
                for dz in -1..=1i64 {
                    let k = [c[0].saturating_add(dx), c[1].saturating_add(dy), c[2].saturating_add(dz)];
                    let Some(list) = self.cells.get(&(group, k)) else { continue };
                    // in id order: once past the best so far, nothing further in this cell can beat it
                    let mut seen = 0u64;
                    for &(id, q) in list {
                        if best.is_some_and(|b| id >= b) {
                            break;
                        }
                        seen += 1;
                        if q.distance(p) < WELD {
                            best = Some(id);
                            break;
                        }
                    }
                    self.looks += seen;
                    if self.looks > Self::LOOKS {
                        bail!("too many coincident points to weld; spread the copies apart or copy fewer at once");
                    }
                }
            }
        }
        Ok(best)
    }

    /// A Lookup that also finds faces by place (see `faces_near`), for a command that adds many faces.
    pub(crate) fn with_faces() -> Self {
        Lookup { faces: Some(FaceCells::default()), ..Default::default() }
    }

    /// `with_faces`, and with `exact` faces are made exactly as given (see the field).
    pub(crate) fn with_faces_exact(exact: bool) -> Self {
        Lookup { exact, ..Self::with_faces() }
    }

    /// The faces whose boxes touch the box `lo`..`hi`, in id order (None when this Lookup doesn't index faces).
    pub(crate) fn faces_near(&mut self, m: &Model, lo: DVec3, hi: DVec3) -> Option<Vec<Id>> {
        self.faces_around(m, lo, hi, f64::INFINITY)
    }

    /// `faces_near`, where a face that is further off than `within` may be left out. In a drawing of paper size every
    /// face is "big" next to the cells, and each new one would be compared with them all.
    fn faces_around(&mut self, m: &Model, lo: DVec3, hi: DVec3, within: f64) -> Option<Vec<Id>> {
        let cells = self.faces.as_mut()?;
        cells.take_in(m);
        let (a, b) = cells.range(lo, hi);
        let count = (0..3).map(|i| (b[i] - a[i]).saturating_add(1)).fold(1i64, |x, y| x.saturating_mul(y));
        let pad = DVec3::splat(within);
        let (from, to) = (lo - pad, hi + pad);
        let mut out: Vec<Id> = cells.big.iter().filter(|(_, l, h)| l.cmple(to).all() && h.cmpge(from).all()).map(|(id, ..)| *id).collect();
        if count > FaceCells::MAX_CELLS {
            // a big new face: too many cells to visit one by one, so go through the cells that hold anything and keep
            // those inside its box (the same faces as below; a whole-model list made every big face check them all,
            // 6 ms each next to a 30,000-face terrain)
            out.extend(
                cells
                    .cells
                    .iter()
                    .filter(|(k, _)| (0..3).all(|i| k[i] >= a[i] && k[i] <= b[i]))
                    .flat_map(|(_, ids)| ids.iter().copied()),
            );
            out.sort_unstable();
            out.dedup();
        } else {
            for x in a[0]..=b[0] {
                for y in a[1]..=b[1] {
                    for z in a[2]..=b[2] {
                        out.extend(cells.cells.get(&[x, y, z]).into_iter().flatten().copied());
                    }
                }
            }
            out.sort_unstable();
            out.dedup();
        }
        Some(out)
    }

    /// The edge between `a` and `b` is being removed: it is no longer found (an edge made later between them is).
    pub(crate) fn drop_edge(&mut self, a: Id, b: Id) {
        self.ends.remove(&(a.min(b), a.max(b)));
    }

    fn edge(&mut self, m: &Model, a: Id, b: Id) -> Option<Id> {
        for (&id, e) in m.edges.range(Self::after(self.edges_to)) {
            self.ends.entry((e.a.min(e.b), e.a.max(e.b))).or_insert(id);
            self.edges_to = Some(id);
        }
        self.ends.get(&(a.min(b), a.max(b))).copied().filter(|id| m.edges.get(id).is_some_and(|e| (e.a == a && e.b == b) || (e.a == b && e.b == a)))
    }
}

/// What a component's own model may refer to besides its own tables: the root model's component definitions and materials.
struct Root {
    defs: BTreeSet<Id>,
    materials: BTreeSet<String>,
}

/// Two faces this close in area (as a share) count as the same size when erasing the edge between them.
const SAME_SIZE: f64 = 1e-4;

impl Model {
    pub(crate) fn new_id(&mut self) -> Id {
        // never wraps (a wrapped id would overwrite something that is there): past the end the command fails and is undone
        crate::deadline::poll();
        match self.next_id.checked_add(1) {
            Some(n) => {
                self.next_id = n;
                n
            }
            None => panic!("{IDS_OUT}"),
        }
    }

    // ----- vertices & edges -------------------------------------------------

    /// Vertex at `p` in the active group, reusing one that's already there.
    pub fn vertex(&mut self, p: DVec3) -> Id {
        self.vertex_in(p, self.active_group)
    }

    /// Where a drawn point lands: on the nearest existing vertex of the active group within `HEAL` (0.1 mm), else
    /// where it is. Files made before points were kept to a micrometer carry gaps of a few hundredths of a
    /// millimeter between ends that look joined; a line drawn onto such an end closes the gap instead of leaving
    /// a second point a hair away. A point already on a vertex (within WELD) is left alone.
    pub fn heal_point(&self, p: DVec3) -> DVec3 {
        let mut best: Option<(f64, DVec3)> = None;
        for v in self.vertices.values().filter(|v| v.group == self.active_group) {
            let d = v.p.distance(p);
            if d < HEAL && best.map_or(true, |(b, _)| d < b) {
                best = Some((d, v.p));
            }
        }
        best.map_or(p, |(_, q)| q)
    }

    pub fn vertex_in(&mut self, p: DVec3, group: Option<Id>) -> Id {
        if let Some((&id, _)) = self.vertices.iter().find(|(_, v)| v.group == group && v.p.distance(p) < WELD) {
            return id;
        }
        let id = self.new_id();
        self.vertices.insert(id, Vertex { p, group });
        id
    }

    /// `vertex_in` through `look`: the same vertex, found without going over every vertex.
    pub(crate) fn vertex_with(&mut self, p: DVec3, group: Option<Id>, look: &mut Lookup) -> Result<Id> {
        if let Some(id) = look.vertex(self, p, group)? {
            return Ok(id);
        }
        let id = self.new_id();
        self.vertices.insert(id, Vertex { p, group });
        Ok(id)
    }

    /// `find_edge` through `look`.
    pub(crate) fn find_edge_with(&self, a: Id, b: Id, look: &mut Lookup) -> Option<Id> {
        look.edge(self, a, b)
    }

    /// `edge` through `look`: the same edge, found without going over every edge.
    pub(crate) fn edge_with(&mut self, a: Id, b: Id, look: &mut Lookup) -> Id {
        if let Some(id) = look.edge(self, a, b) {
            return id;
        }
        let id = self.new_id();
        let group = self.vertices[&a].group;
        self.edges.insert(id, Edge { a, b, group, ..Default::default() });
        id
    }

    pub fn p(&self, v: Id) -> DVec3 {
        self.vertices[&v].p
    }

    pub fn pts(&self, l: &[Id]) -> Vec<DVec3> {
        l.iter().map(|v| self.p(*v)).collect()
    }

    pub fn find_edge(&self, a: Id, b: Id) -> Option<Id> {
        self.edges
            .iter()
            .find(|(_, e)| (e.a == a && e.b == b) || (e.a == b && e.b == a))
            .map(|(&id, _)| id)
    }

    pub fn edge(&mut self, a: Id, b: Id) -> Id {
        if let Some(id) = self.find_edge(a, b) {
            return id;
        }
        let id = self.new_id();
        let group = self.vertices[&a].group;
        self.edges.insert(id, Edge { a, b, group, ..Default::default() });
        id
    }

    // ----- faces ------------------------------------------------------------

    pub fn face(&self, f: Id) -> Result<&Face> {
        self.faces.get(&f).ok_or_else(|| anyhow!("no face {f}"))
    }

    pub fn normal(&self, f: Id) -> DVec3 {
        geom::newell(&self.pts(&self.faces[&f].outer))
    }

    pub fn center(&self, f: Id) -> DVec3 {
        geom::centroid(&self.pts(&self.faces[&f].outer))
    }

    pub fn face_area(&self, f: Id) -> f64 {
        let face = &self.faces[&f];
        geom::area(&self.pts(&face.outer)) - face.holes.iter().map(|h| geom::area(&self.pts(h))).sum::<f64>()
    }

    /// Is `p` on face `f` (on its plane, inside the outline, not in a hole)?
    pub fn contains(&self, f: Id, p: DVec3) -> bool {
        let face = &self.faces[&f];
        let outer = self.pts(&face.outer);
        let n = geom::newell(&outer);
        if (p - outer[0]).dot(n).abs() > 1e-4 {
            return false;
        }
        let (u, v) = geom::basis(n);
        let q = geom::to2d(&[p], u, v)[0];
        geom::inside(q, &geom::to2d(&outer, u, v))
            && !face.holes.iter().any(|h| geom::inside(q, &geom::to2d(&self.pts(h), u, v)))
    }

    /// Resize everything by `k` about the origin (Tape Measure's "resize the
    /// model"): geometry, component placements (where they sit, and how big),
    /// guides, notes, saved cameras and point clouds. With a group open, just
    /// that group's contents, about its lowest corner. Components keep their
    /// own geometry and are scaled where placed.
    pub fn resize(&mut self, k: f64) -> Result<()> {
        if !(k.is_finite() && k > 1e-6 && k < 1e6) {
            bail!("the new length needs to be more than zero");
        }
        if let Some(g) = self.active_group {
            let inside = self.subtree(g);
            let vs: Vec<Id> = self.vertices.iter().filter(|(_, v)| v.group.is_some_and(|x| inside.contains(&x))).map(|(k, _)| *k).collect();
            let o = vs.iter().map(|v| self.p(*v)).fold(DVec3::splat(f64::MAX), |a, p| a.min(p));
            for v in vs {
                let p = self.vertices[&v].p;
                self.vertices.get_mut(&v).unwrap().p = o + (p - o) * k;
            }
            for i in self.instances.values_mut().filter(|i| i.parent.is_some_and(|x| inside.contains(&x))) {
                let (s, r, t) = i.transform.to_scale_rotation_translation();
                i.transform = glam::DMat4::from_scale_rotation_translation(s * k, r, o + (t - o) * k);
            }
            // cages and custom axes of groups in the open subtree ride the resize too (#846/#26)
            for cage in self.cages.iter_mut().filter(|(gid, _)| inside.contains(gid)).map(|(_, c)| c) {
                for p in &mut cage.points {
                    *p = (o + (DVec3::from(*p) - o) * k).to_array();
                }
            }
            for grp in self.groups.iter_mut().filter(|(gid, _)| inside.contains(gid)).map(|(_, g)| g) {
                if let Some(ax) = &mut grp.axes {
                    ax[0] = (o + (DVec3::from(ax[0]) - o) * k).to_array();
                }
            }
            return Ok(());
        }
        for v in self.vertices.values_mut() {
            v.p *= k;
        }
        for i in self.instances.values_mut() {
            i.transform = glam::DMat4::from_scale(DVec3::splat(k)) * i.transform;
        }
        for g in &mut self.guides {
            g.p *= k;
        }
        for a in &mut self.annotations {
            match a {
                Annotation::Dimension { a, b, offset, gap, over, .. } => {
                    *a *= k;
                    *b *= k;
                    *offset *= k;
                    // the extension-line gap and overrun are lengths in metres (#846/#26)
                    if let Some(g) = gap {
                        *g *= k;
                    }
                    if let Some(o) = over {
                        *o *= k;
                    }
                }
                Annotation::Text { at, leader, .. } => {
                    *at *= k;
                    if let Some(l) = leader {
                        *l *= k;
                    }
                }
                Annotation::Swing { hinge, from, to, .. } => {
                    *hinge *= k;
                    *from *= k;
                    *to *= k;
                }
            }
        }
        for v in &mut self.views {
            v.eye = (DVec3::from(v.eye) * k).to_array();
            v.target = (DVec3::from(v.target) * k).to_array();
        }
        for c in self.clouds.values_mut() {
            c.points = std::sync::Arc::new(c.points.iter().map(|x| (*x as f64 * k) as f32).collect());
            c.version += 1;
        }
        // Model-space metadata that also rides a whole-model resize (#846/#26). Positions scale; unit
        // directions and face normals do not. Locked groups are included: a unit rescale isn't an edit of a
        // group, and skipping them would leave the model at two scales.
        if let Some(ax) = &mut self.axes {
            ax[0] = (DVec3::from(ax[0]) * k).to_array();
        }
        for g in self.groups.values_mut() {
            if let Some(ax) = &mut g.axes {
                ax[0] = (DVec3::from(ax[0]) * k).to_array();
            }
        }
        for s in &mut self.sections {
            s.origin = (DVec3::from(s.origin) * k).to_array();
        }
        for cage in self.cages.values_mut() {
            for p in &mut cage.points {
                *p = (DVec3::from(*p) * k).to_array();
            }
        }
        for mat in self.materials.values_mut() {
            if let Some(t) = &mut mat.texture {
                t.width *= k;
                t.height *= k;
                if let Some(o) = &mut t.origin {
                    *o = (DVec3::from(*o) * k).to_array();
                }
            }
        }
        Ok(())
    }

    /// A face or edge and what it touches: with `all`, everything connected
    /// (through shared points, in the same group); else a face's own edges, or
    /// an edge's faces. Returns (faces, edges).
    pub fn connected(&self, id: Id, all: bool) -> Result<(Vec<Id>, Vec<Id>)> {
        let edge_ids = |vs: &BTreeSet<Id>, group: Option<Id>| -> Vec<Id> { self.edges.iter().filter(|(_, e)| e.group == group && vs.contains(&e.a) && vs.contains(&e.b)).map(|(k, _)| *k).collect() };
        if !all {
            if let Some(f) = self.faces.get(&id) {
                let mut out = vec![];
                for l in f.loops() {
                    for (a, b) in pairs(l) {
                        out.extend(self.edges.iter().filter(|(_, e)| (e.a == a && e.b == b) || (e.a == b && e.b == a)).map(|(k, _)| *k));
                    }
                }
                return Ok((vec![id], out));
            }
            if let Some(e) = self.edges.get(&id) {
                return Ok((self.faces_using_edge(e.a, e.b), vec![id]));
            }
            bail!("no face or edge {id}");
        }
        let (start, group): (Vec<Id>, Option<Id>) = if let Some(f) = self.faces.get(&id) {
            (f.loops().flatten().copied().collect(), f.group)
        } else if let Some(e) = self.edges.get(&id) {
            (vec![e.a, e.b], e.group)
        } else {
            bail!("no face or edge {id}");
        };
        // points joined by edges, and by faces
        let mut nb: HashMap<Id, Vec<Id>> = HashMap::new();
        for e in self.edges.values().filter(|e| e.group == group) {
            nb.entry(e.a).or_default().push(e.b);
            nb.entry(e.b).or_default().push(e.a);
        }
        let face_list: Vec<(Id, Vec<Id>)> = self.faces.iter().filter(|(_, f)| f.group == group).map(|(k, f)| (*k, f.loops().flatten().copied().collect())).collect();
        for (_, vs) in &face_list {
            for w in vs.windows(2) {
                nb.entry(w[0]).or_default().push(w[1]);
                nb.entry(w[1]).or_default().push(w[0]);
            }
            if let (Some(a), Some(b)) = (vs.first(), vs.last()) {
                nb.entry(*a).or_default().push(*b);
                nb.entry(*b).or_default().push(*a);
            }
        }
        let mut seen: BTreeSet<Id> = start.iter().copied().collect();
        let mut todo = start;
        while let Some(v) = todo.pop() {
            for w in nb.get(&v).into_iter().flatten() {
                if seen.insert(*w) {
                    todo.push(*w);
                }
            }
        }
        let faces = face_list.iter().filter(|(_, vs)| vs.iter().any(|v| seen.contains(v))).map(|(k, _)| *k).collect();
        Ok((faces, edge_ids(&seen, group)))
    }

    pub fn faces_using_edge(&self, a: Id, b: Id) -> Vec<Id> {
        self.faces.iter().filter(|(_, f)| f.uses_edge(a, b)).map(|(&id, _)| id).collect()
    }

    /// True once the deadline set by the command in progress has passed.
    pub fn over_deadline(&self) -> bool {
        self.deadline.is_some_and(|d| crate::clock::Instant::now() >= d) || crate::deadline::over()
    }

    /// The earliest of the command's own limit and the engine-wide one (see `deadline`), for work that runs on another thread.
    pub fn effective_deadline(&self) -> Option<crate::clock::Instant> {
        match (self.deadline, crate::deadline::current()) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    /// Run `f` with a time limit of `limit` (None: no new limit; an earlier deadline still stands), then put the
    /// deadline back as it was.
    pub fn with_deadline<T>(&mut self, limit: Option<std::time::Duration>, f: impl FnOnce(&mut Model) -> T) -> T {
        let before = self.deadline;
        if let Some(l) = limit {
            let d = crate::clock::Instant::now() + l;
            self.deadline = Some(before.map_or(d, |b| b.min(d)));
        }
        let r = f(self);
        self.deadline = before;
        r
    }

    /// An error once the deadline has passed (see `deadline`).
    pub fn check_deadline(&self) -> Result<()> {
        if self.over_deadline() {
            bail!("that took too long, so it was stopped (use fewer or simpler outlines, or a smaller model)");
        }
        Ok(())
    }

    /// Insert a face as given (no checks), creating its edges.
    pub(crate) fn insert_face(&mut self, face: Face) -> Id {
        for l in face.loops().cloned().collect::<Vec<_>>() {
            for (a, b) in pairs(&l) {
                self.edge(a, b);
            }
        }
        let id = self.new_id();
        self.faces.insert(id, face);
        id
    }

    /// `insert_face` through `look`.
    pub(crate) fn insert_face_with(&mut self, face: Face, look: &mut Lookup) -> Id {
        for l in face.loops() {
            for (a, b) in pairs(l) {
                self.edge_with(a, b, look);
            }
        }
        let id = self.new_id();
        self.faces.insert(id, face);
        id
    }

    /// Add a planar face from a loop of vertex ids. Returns the face id (an
    /// existing one if this loop is already a face).
    pub fn add_face(&mut self, lp: Vec<Id>) -> Result<Id> {
        self.add_face_with(lp, None)
    }

    /// `add_face`, finding existing edges through `look` when the face goes in without cutting another (a cut moves
    /// edges, which a Lookup can't follow).
    pub(crate) fn add_face_with(&mut self, mut lp: Vec<Id>, mut look: Option<&mut Lookup>) -> Result<Id> {
        lp.dedup();
        if lp.len() > 1 && lp.first() == lp.last() {
            lp.pop();
        }
        if lp.len() < 3 {
            bail!("a face needs at least 3 distinct points");
        }
        let pts = self.pts(&lp);
        let n = geom::newell(&pts);
        if n == DVec3::ZERO {
            bail!("points are in a line; no face");
        }
        if pts.iter().any(|p| (*p - pts[0]).dot(n).abs() > PLANAR) {
            bail!("points are not on one plane");
        }
        let group = self.active_group;
        // the faces worth comparing with: those near this one when the caller keeps a face index, else all
        let (lo, hi) = pts.iter().fold((pts[0], pts[0]), |(lo, hi), p| (lo.min(*p), hi.max(*p)));
        let exact = look.as_deref().is_some_and(|l| l.exact);
        let near: Option<Vec<Id>> = look.as_deref_mut().and_then(|l| l.faces_around(self, lo, hi, 1e-3));
        let candidates = || -> Box<dyn Iterator<Item = (&Id, &Face)> + '_> {
            match &near {
                Some(ids) => Box::new(ids.iter().filter_map(|id| self.faces.get_key_value(id))),
                None => Box::new(self.faces.iter()),
            }
        };
        if let Some((&id, _)) = candidates().find(|(_, f)| {
            crate::deadline::poll();
            f.group == group && same_set(&f.outer, &lp)
        }) {
            return Ok(id);
        }

        // Drawn on an existing coplanar face? Strictly inside: it becomes a hole
        // there. Touching the face's edge (a door at the bottom of a wall): the
        // face is split around it.
        let (u, v) = geom::basis(n);
        let mine = geom::to2d(&pts, u, v);
        let mid = mine.iter().copied().sum::<glam::DVec2>() / mine.len() as f64;
        let mut hole_in = None;
        let mut split = None;
        let mut coplanar: Vec<Id> = Vec::new();
        for (k, (&id, f)) in candidates().enumerate() {
            if f.group != group || exact {
                continue;
            }
            // (each corner of one outline against each side of the other: for big ones that is work)
            if k % 64 == 0 || mine.len() * f.outer.len() > 10_000 {
                self.check_deadline()?;
            }
            let fp = self.pts(&f.outer);
            let fnorm = geom::newell(&fp);
            if fnorm.dot(n).abs() < 1.0 - 1e-9 || (fp[0] - pts[0]).dot(n).abs() > PLANAR {
                continue;
            }
            let outer2 = geom::to2d(&fp, u, v);
            let holes2: Vec<_> = f.holes.iter().map(|h| geom::to2d(&self.pts(h), u, v)).collect();
            let in_hole = |p: &glam::DVec2| holes2.iter().any(|h| geom::inside(*p, h));
            if mine.iter().all(|p| geom::inside(*p, &outer2) && !in_hole(p)) {
                hole_in = Some((id, fnorm));
                break;
            }
            if mine.iter().all(|p| geom::inside_or_on(*p, &outer2) && !in_hole(p)) && geom::inside(mid, &outer2) && !in_hole(&mid) {
                split = Some((id, fnorm));
                break;
            }
            if overlaps_box(&outer2, &mine) {
                coplanar.push(id);
            }
        }
        // crossing a face's outline on the same plane (neither inside the other): both are split along it (#421)
        if hole_in.is_none() && split.is_none() && !coplanar.is_empty() {
            if let Some(id) = self.split_across(&lp, &coplanar)? {
                if let Some(l) = look.as_deref_mut() {
                    l.stale = true;
                }
                return Ok(id);
            }
        }

        let cutting = split.is_some() && hole_in.is_none();
        // re-tracing the split face can drop a corner in line anywhere along its outline (where a cut's wall meets
        // it), not only next to the new shape: the repair below looks over the whole face
        let parent_pts: Vec<DVec3> = match split {
            Some((pid, _)) if cutting => self.pts(&self.faces[&pid].outer),
            _ => vec![],
        };
        let mut inner_holes: Vec<Vec<Id>> = Vec::new();
        if let Some((pid, fnorm)) = hole_in.or(split) {
            if fnorm.dot(n) < 0.0 {
                lp.reverse();
            }
            if hole_in.is_some() {
                let mut hole = lp.clone();
                hole.reverse();
                // holes of the face that the new loop goes around are the new face's now: left in the old face
                // too, they would overlap its new hole
                let around: Vec<usize> = self.faces[&pid]
                    .holes
                    .iter()
                    .enumerate()
                    .filter(|(_, h)| geom::to2d(&self.pts(h), u, v).iter().all(|p| geom::inside_or_on(*p, &mine)))
                    .map(|(i, _)| i)
                    .collect();
                let parent = self.faces.get_mut(&pid).unwrap();
                for i in around.iter().rev() {
                    inner_holes.push(parent.holes.remove(*i));
                }
                parent.holes.push(hole);
            } else {
                // the loop touches the face's outline: share whole edges with the
                // faces across it, or the solid opens along that outline
                lp = self.stitch_loop(&lp)?;
                // holes of the face inside the new loop are the new face's (as for a loop drawn strictly inside)
                let around: Vec<Vec<Id>> = self.faces[&pid].holes.iter().filter(|h| geom::to2d(&self.pts(h), u, v).iter().all(|p| geom::inside_or_on(*p, &mine))).cloned().collect();
                inner_holes.extend(around);
                self.cut_from(pid, &lp)?;
            }
        } else if n.z < -0.999 && !exact {
            // ground-like faces face up
            lp.reverse();
        }
        let around: Vec<DVec3> = if cutting { self.pts(&lp).into_iter().chain(parent_pts).collect() } else { vec![] };
        let face = Face { outer: lp, holes: inner_holes, group, ..Default::default() };
        if cutting {
            if let Some(l) = look.as_deref_mut() {
                l.stale = true;
            }
        }
        let id = match look {
            Some(look) if !cutting => self.insert_face_with(face, look),
            _ => self.insert_face(face),
        };
        // splitting a face can merge points in a line (a corner of the face beside it), leaving its edge whole
        // where the new shape meets it at a corner: put those corners back, so the shape is seen as part of the surface
        if cutting {
            self.mend_t_junctions(&around, group)?;
        }
        Ok(id)
    }

    /// Remove the area of loop `cut` from face `pid` (they share an edge or
    /// touch), rebuilding its outline. Pieces left over become extra faces.
    fn cut_from(&mut self, pid: Id, cut: &[Id]) -> Result<()> {
        let region = vec![(self.pts(cut), vec![])];
        self.subtract_region(pid, &region, cut)
    }

    /// Remove `region` (polygons in 3D on the face's plane, each an outline and its holes) from face `pid`. Pieces
    /// left over become extra faces; nothing left removes the face. `near` are vertices to reuse where the result
    /// lands on them (any other point is welded to a vertex already there, or made).
    fn subtract_region(&mut self, pid: Id, region: &[(Vec<DVec3>, Vec<Vec<DVec3>>)], near: &[Id]) -> Result<()> {
        use geo::{Coord, LineString, MultiPolygon, Polygon};
        let fp = self.pts(&self.faces[&pid].outer);
        let (u, v) = geom::basis(geom::newell(&fp));
        let ring3 = |pts: &[DVec3]| -> LineString<f64> { LineString::from(geom::to2d(pts, u, v).iter().map(|p| Coord { x: p.x, y: p.y }).collect::<Vec<_>>()) };
        let cpoly = MultiPolygon::new(region.iter().map(|(o, hs)| Polygon::new(ring3(o), hs.iter().map(|h| ring3(h)).collect())).collect());
        let look = &mut Lookup::default();
        let (outline, group) = self.carve_apart(pid, &cpoly, near, look)?;
        // the boolean re-traces the whole outline, so a corner in line anywhere along it (where a neighbouring face
        // still has one) can be gone: put those back over the whole face, not only near the cut
        self.mend_with(&outline, group, look)
    }

    /// `subtract_region` for a region already in the 2D basis of the face's plane, without mending the corners along
    /// the faces round it (the caller does, once, after carving all it carves). Returns the face's outline as it was, and its group.
    /// `look` finds the points and lines there already are without going over all of them (a command carving many
    /// faces keeps one between them).
    fn carve_apart(&mut self, pid: Id, cpoly: &geo::MultiPolygon<f64>, near: &[Id], look: &mut Lookup) -> Result<(Vec<DVec3>, Option<Id>)> {
        self.check_deadline()?;
        use geo::BooleanOps;
        let parent = self.faces[&pid].clone();
        let fp = self.pts(&parent.outer);
        let ppoly = self.poly2d(&parent, geom::newell(&fp));
        self.check_crossings(rings(&ppoly).chain(cpoly.iter().flat_map(rings)))?;
        let result = ppoly.difference(cpoly);

        let pieces = self.pieces_of(&parent, &result, near, look)?;
        self.faces.remove(&pid);
        let mut first = true;
        for piece in pieces {
            if first {
                for l in piece.loops() {
                    for (a, b) in pairs(l) {
                        self.edge_with(a, b, look);
                    }
                }
                self.faces.insert(pid, piece); // keep the id stable
                first = false;
            } else {
                self.insert_face_with(piece, look);
            }
        }
        Ok((fp, parent.group))
    }

    /// `f` as a polygon in the 2D basis of the plane with normal `n`.
    fn poly2d(&self, f: &Face, n: DVec3) -> geo::Polygon<f64> {
        use geo::{Coord, LineString, Polygon};
        let (u, v) = geom::basis(n);
        let ring = |ids: &[Id]| -> LineString<f64> { LineString::from(geom::to2d(&self.pts(ids), u, v).iter().map(|p| Coord { x: p.x, y: p.y }).collect::<Vec<_>>()) };
        Polygon::new(ring(&f.outer), f.holes.iter().map(|h| ring(h)).collect())
    }

    /// Under a time limit: an error when the outlines in `lines` cross each other (or themselves) so often that cutting
    /// them up, which can't be interrupted, could outlast it.
    fn check_crossings<'a>(&self, lines: impl IntoIterator<Item = &'a geo::LineString<f64>>) -> Result<()> {
        let most = if self.effective_deadline().is_none() { MAX_CROSSINGS_UNTIMED } else { MAX_CROSSINGS };
        if crosses_too_often(lines, most, &mut |i| if i % 256 == 0 { self.check_deadline() } else { Ok(()) })? {
            bail!("these outlines cross each other too many times to cut them apart in time: use simpler ones");
        }
        Ok(())
    }
}

/// Do the outlines in `lines` cross each other (or themselves) more than `most` times, or touch far more often than they
/// have sides? Then cutting them up with a boolean, which can't be interrupted, could take minutes. `tick` is called with
/// each side's number (to keep a time limit). Outlines of fewer than 200 sides in all are never too much.
pub(crate) fn crosses_too_often<'a>(lines: impl IntoIterator<Item = &'a geo::LineString<f64>>, most: usize, tick: &mut dyn FnMut(usize) -> Result<()>) -> Result<bool> {
    {
        // [least x, most x, least y, most y] and the ends, by least x
        let mut segs: Vec<([f64; 4], geo::Line<f64>)> = lines.into_iter().flat_map(|l| l.lines()).map(|l| ([l.start.x.min(l.end.x), l.start.x.max(l.end.x), l.start.y.min(l.end.y), l.start.y.max(l.end.y)], l)).collect();
        if segs.len() < 200 {
            return Ok(false);
        }
        segs.sort_by(|a, b| a.0[0].total_cmp(&b.0[0]));
        let turn = |l: &geo::Line<f64>, p: geo::Coord<f64>| (l.end.x - l.start.x) * (p.y - l.start.y) - (l.end.y - l.start.y) * (p.x - l.start.x);
        let (mut crossings, mut touches) = (0, 0);
        for (i, (a, la)) in segs.iter().enumerate() {
            tick(i)?;
            for (b, lb) in segs[i + 1..].iter().take_while(|(b, _)| b[0] <= a[1]) {
                if b[2] > a[3] || a[2] > b[3] {
                    continue;
                }
                let (p, q) = (turn(la, lb.start) * turn(la, lb.end), turn(lb, la.start) * turn(lb, la.end));
                if p <= 0.0 && q <= 0.0 {
                    // (neighbours along an outline touch, and so do two outlines that share a side)
                    if p < 0.0 && q < 0.0 {
                        crossings += 1;
                    } else {
                        touches += 1;
                    }
                    if crossings > most || touches > segs.len().max(most) * 4 {
                        return Ok(true);
                    }
                }
            }
        }
        Ok(false)
    }
}

impl Model {
    /// The new loop `lp` crosses faces of the group `coplanar` (same plane, not one inside the other: those are
    /// holes and cuts, above): every face is split along the other's outline, as SketchUp's sticky geometry does, so
    /// no two faces overlap. Each crossed face loses the overlap, which becomes a face of its own, and the part of
    /// the new loop outside them all is a face too. Returns one of the new faces; None when nothing overlaps.
    fn split_across(&mut self, lp: &[Id], coplanar: &[Id]) -> Result<Option<Id>> {
        use geo::{Area, BooleanOps, MultiPolygon};
        let mut lp = lp.to_vec();
        let mut n = geom::newell(&self.pts(&lp));
        if geom::newell(&self.pts(&self.faces[&coplanar[0]].outer)).dot(n) < 0.0 {
            lp.reverse();
            n = -n;
        }
        let group = self.active_group;
        let mine = Face { outer: lp, group, ..Default::default() };
        let mpoly = self.poly2d(&mine, n);
        let mut hits: Vec<(Id, MultiPolygon<f64>)> = Vec::new();
        for &pid in coplanar {
            self.check_deadline()?;
            let f = &self.faces[&pid];
            if geom::newell(&self.pts(&f.outer)).dot(n) <= 0.0 {
                continue;
            }
            let theirs = self.poly2d(f, n);
            self.check_crossings(rings(&mpoly).chain(rings(&theirs)))?;
            let inter = mpoly.intersection(&theirs);
            if inter.unsigned_area() > CROSSING_MIN_AREA {
                hits.push((pid, inter));
            }
        }
        if hits.is_empty() {
            return Ok(None);
        }
        let look = &mut Lookup::default();
        let mut near: Vec<Id> = mine.outer.clone();
        let mut made: Vec<Face> = Vec::new();
        let mut covered = MultiPolygon::new(vec![]);
        for (pid, inter) in &hits {
            self.check_deadline()?;
            let theirs: Vec<Id> = self.faces[pid].loops().flatten().copied().collect();
            made.extend(self.pieces_of(&mine, inter, &theirs, look)?);
            near.extend(theirs);
            // (the faces under the new one may overlap each other, from a file: their pieces cross as theirs do)
            self.check_crossings(covered.iter().flat_map(rings).chain(inter.iter().flat_map(rings)))?;
            covered = covered.union(inter);
        }
        self.check_crossings(rings(&mpoly).chain(covered.iter().flat_map(rings)))?;
        let rest = MultiPolygon::new(vec![mpoly.clone()]).difference(&covered);
        let outside = self.pieces_of(&mine, &rest, &near, look)?;
        for (pid, inter) in &hits {
            self.check_deadline()?;
            self.carve_apart(*pid, inter, &mine.outer, look)?;
        }
        let ids: Vec<Id> = outside.into_iter().chain(made).map(|f| self.insert_face_with(f, look)).collect();
        let around: Vec<DVec3> = self.pts(&near);
        self.mend_with(&around, group, look)?;
        Ok(ids.first().copied())
    }

    /// The faces of `result` (polygons on `parent`'s plane, from a boolean in the 2D basis of that plane), made of
    /// vertices already there where they land on one of `parent`'s or `near`, else new ones. They take `parent`'s
    /// material, picture placement and group; nothing is inserted yet.
    fn pieces_of(&mut self, parent: &Face, result: &geo::MultiPolygon<f64>, near: &[Id], look: &mut Lookup) -> Result<Vec<Face>> {
        let fp = self.pts(&parent.outer);
        let n = geom::newell(&fp);
        let (u, v) = geom::basis(n);
        let depth = fp[0].dot(n);
        // reuse existing vertices wherever the result lands on one
        // by 1e-6 cells, so a face with thousands of holes isn't searched point by point for every corner
        let mut known: HashMap<(i64, i64), Vec<(glam::DVec2, Id)>> = HashMap::new();
        let cell = |q: glam::DVec2| ((q.x * 1e6).floor() as i64, (q.y * 1e6).floor() as i64);
        let find = |known: &HashMap<(i64, i64), Vec<(glam::DVec2, Id)>>, q: glam::DVec2| -> Option<Id> {
            let (cx, cy) = cell(q);
            (cx - 1..=cx + 1).flat_map(|x| (cy - 1..=cy + 1).map(move |y| (x, y))).filter_map(|c| known.get(&c)).flatten().find(|(k, _)| k.distance(q) < 1e-6).map(|(_, id)| *id)
        };
        for id in parent.loops().flatten().chain(near.iter()) {
            let p = self.p(*id);
            let q = glam::DVec2::new(p.dot(u), p.dot(v));
            known.entry(cell(q)).or_default().push((q, *id));
        }
        let mut to_ids = |m: &mut Model, ls: &geo::LineString<f64>, ccw: bool| -> Result<Vec<Id>> {
            let mut pts2: Vec<glam::DVec2> = ls.coords().map(|c| glam::DVec2::new(c.x, c.y)).collect();
            if pts2.len() > 1 && pts2.first() == pts2.last() {
                pts2.pop();
            }
            if (geom::signed_area(&pts2) > 0.0) != ccw {
                pts2.reverse();
            }
            let mut ids: Vec<Id> = pts2
                .iter()
                .map(|q| {
                    if let Some(id) = find(&known, *q) {
                        return Ok(id);
                    }
                    let id = m.vertex_with(u * q.x + v * q.y + n * depth, parent.group, look)?;
                    known.entry(cell(*q)).or_default().push((*q, id));
                    Ok(id)
                })
                .collect::<Result<_>>()?;
            ids.dedup();
            Ok(ids)
        };
        // corners in a row that are at one spot (two vertices a hair apart, from a boolean on decimal sizes) are one
        // corner, and a loop with no area left is no loop: either would leave a sliver with edges nothing else uses
        let tidy = |m: &Model, ids: Vec<Id>| -> Vec<Id> {
            let mut out: Vec<Id> = Vec::with_capacity(ids.len());
            for id in ids {
                if out.last().is_some_and(|&l| m.p(l).distance(m.p(id)) < WELD) {
                    continue;
                }
                out.push(id);
            }
            while out.len() > 1 && m.p(out[0]).distance(m.p(*out.last().unwrap())) < WELD {
                out.pop();
            }
            // a spike: the outline runs out along a line and straight back (a sliver of no width the boolean left on
            // decimal sizes). Its tip goes; corners that only carry straight on stay (an edge shared with a neighbour)
            let mut from = 0;
            loop {
                let n = out.len();
                if n < 3 {
                    break;
                }
                from = from.min(n - 1);
                // (on from the last one, then round to the start: not over the whole outline for each)
                let spike = (from..n).chain(0..from).find(|&i| {
                    let (a, b, c) = (m.p(out[(i + n - 1) % n]), m.p(out[i]), m.p(out[(i + 1) % n]));
                    let (ab, bc) = (b - a, c - b);
                    ab.cross(bc).length() <= WELD * (ab.length() + bc.length()) && ab.dot(bc) < 0.0
                });
                let Some(i) = spike else { break };
                out.remove(i);
                from = i.saturating_sub(2);
                // its neighbours may now meet at one spot
                let n = out.len();
                if n >= 2 {
                    let j = i % n;
                    let k = (j + n - 1) % n;
                    if m.p(out[j]).distance(m.p(out[k])) < WELD {
                        out.remove(j);
                    }
                }
            }
            if out.len() < 3 || geom::signed_area(&geom::to2d(&m.pts(&out), u, v)).abs() < 1e-9 {
                return Vec::new();
            }
            out
        };
        let mut pieces = Vec::new();
        for poly in result.0.iter() {
            let outer = to_ids(self, poly.exterior(), true)?;
            let outer = tidy(self, outer);
            let mut holes = Vec::new();
            for h in poly.interiors() {
                let h = to_ids(self, h, false)?;
                let h = tidy(self, h);
                if !h.is_empty() {
                    holes.push(h);
                }
            }
            if outer.len() < 3 {
                continue;
            }
            for (outer, holes) in self.part_where_touching(outer, holes, u, v) {
                pieces.push(Face { outer, holes, material: parent.material.clone(), back_material: parent.back_material.clone(), group: parent.group, tex: parent.tex.clone(), ..Default::default() });
            }
        }
        Ok(pieces)
    }

    /// An outline and its holes as whole faces: where the shape is cut through along a side, leaving a strip of no
    /// width (a corner of what was cut out lies on that side, and a boolean's rounding leaves the two sides of the cut
    /// as one outline, or as a hole along the outline), the strip goes and the parts either side are faces of their
    /// own. Anything else comes back as it was.
    fn part_where_touching(&self, outer: Vec<Id>, holes: Vec<Vec<Id>>, u: DVec3, v: DVec3) -> Vec<(Vec<Id>, Vec<Vec<Id>>)> {
        let flat = |id: Id| { let p = self.p(id); glam::DVec2::new(p.dot(u), p.dot(v)) };
        // the corners from left to right, so a side looks only at those it passes
        let mut corners: Vec<(glam::DVec2, Id)> = outer.iter().chain(holes.iter().flatten()).map(|&id| (flat(id), id)).collect();
        corners.sort_by(|a, b| a.0.x.total_cmp(&b.0.x).then(a.1.cmp(&b.1)));
        corners.dedup_by_key(|c| c.1);
        let mut touching = false;
        // every side, in pieces from corner to corner
        let mut sides: Vec<(Id, Id)> = Vec::with_capacity(corners.len());
        for (a, b) in std::iter::once(&outer).chain(&holes).flat_map(|l| pairs(l)) {
            crate::deadline::poll();
            let (pa, pb) = (flat(a), flat(b));
            let ab = pb - pa;
            let (lo, hi) = (pa.x.min(pb.x) - WELD, pa.x.max(pb.x) + WELD);
            let mut on: Vec<(f64, Id)> = corners[corners.partition_point(|c| c.0.x < lo)..]
                .iter()
                .take_while(|c| c.0.x <= hi)
                .filter(|c| c.1 != a && c.1 != b)
                .filter_map(|&(p, id)| {
                    let t = (p - pa).dot(ab) / ab.length_squared();
                    (t > 1e-9 && t < 1.0 - 1e-9 && (pa + ab * t).distance(p) < WELD).then_some((t, id))
                })
                .collect();
            on.sort_by(|x, y| x.0.total_cmp(&y.0));
            touching |= !on.is_empty();
            let mut from = a;
            for id in on.into_iter().map(|x| x.1).chain([b]) {
                sides.push((from, id));
                from = id;
            }
        }
        let all: std::collections::HashSet<(Id, Id)> = sides.iter().copied().collect();
        if !touching && !sides.iter().any(|&(a, b)| all.contains(&(b, a))) {
            return vec![(outer, holes)];
        }
        // a side run both ways has nothing between: what is left is walked round, always keeping to the same part
        let mut next: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
        for &(a, b) in sides.iter().filter(|&&(a, b)| !all.contains(&(b, a))) {
            next.entry(a).or_default().push(b);
        }
        let (mut outers, mut inners): (Vec<Vec<Id>>, Vec<Vec<Id>>) = (vec![], vec![]);
        while let Some(start) = next.iter().find(|(_, to)| !to.is_empty()).map(|(&k, _)| k) {
            let (mut at, mut to) = (start, next.get_mut(&start).and_then(Vec::pop));
            let first = to;
            let mut ring = vec![];
            while let Some(b) = to {
                ring.push(at);
                // of the ways on, the first one clockwise from the way back
                let back = flat(at) - flat(b);
                let ways = next.entry(b).or_default();
                if b == start && (ways.is_empty() || first.is_none()) {
                    break;
                }
                let turn = |id: Id| { let d = flat(id) - flat(b); let t = (-back.perp_dot(d)).atan2(back.dot(d)); if t <= 1e-12 { t + std::f64::consts::TAU } else { t } };
                let best = (0..ways.len()).min_by(|&i, &j| turn(ways[i]).total_cmp(&turn(ways[j])));
                // back at the start, and the way on from here is the one it set out by
                if b == start && first.is_some_and(|f| best.is_none_or(|i| turn(f) < turn(ways[i]))) {
                    break;
                }
                (at, to) = (b, best.map(|i| ways.swap_remove(i)));
            }
            let area = geom::signed_area(&ring.iter().map(|&id| flat(id)).collect::<Vec<_>>());
            if ring.len() >= 3 && area.abs() >= 1e-9 {
                if area > 0.0 { outers.push(ring) } else { inners.push(ring) }
            }
        }
        let mut parts: Vec<(Vec<Id>, Vec<Vec<Id>>)> = outers.into_iter().map(|o| (o, vec![])).collect();
        for h in inners {
            let within = |o: &[Id]| { let o: Vec<_> = o.iter().map(|&id| flat(id)).collect(); h.iter().any(|&id| geom::inside(flat(id), &o)) };
            let i = parts.iter().position(|(o, _)| within(o)).unwrap_or(0);
            if let Some(p) = parts.get_mut(i) {
                p.1.push(h);
            }
        }
        parts
    }

    /// Take the area of polygon `quad` out of every face of the active group lying in its plane (a doorway's foot
    /// through a wall's bottom face, however many holes or pieces that face has). Returns how many faces it cut.
    pub(crate) fn remove_footprint(&mut self, quad: &[DVec3]) -> Result<usize> {
        let n = geom::newell(quad).normalize_or_zero();
        let w = n.dot(quad[0]);
        let g = self.active_group;
        let mid = geom::centroid(quad);
        let hits: Vec<Id> = self
            .faces
            .iter()
            .filter(|(&id, f)| f.group == g && !f.outer.is_empty() && self.contains(id, mid) && self.normal(id).dot(n).abs() > 1.0 - 1e-6 && self.pts(&f.outer).iter().all(|p| (p.dot(n) - w).abs() < 1e-5))
            .map(|(&id, _)| id)
            .collect();
        let mut cut = 0;
        for id in hits {
            if self.faces.contains_key(&id) {
                self.subtract_region(id, &[(quad.to_vec(), vec![])], &[])?;
                cut += 1;
            }
        }
        Ok(cut)
    }

    /// Delete the edges of the active group that no face uses and that run along the segment p-q (a doorway's foot
    /// once the floor under it is gone).
    pub(crate) fn drop_loose_edges_along(&mut self, p: DVec3, q: DVec3) {
        let g = self.active_group;
        let used: std::collections::HashSet<(Id, Id)> = self.faces.values().flat_map(|f| f.loops().flat_map(|l| (0..l.len()).map(move |i| (l[i].min(l[(i + 1) % l.len()]), l[i].max(l[(i + 1) % l.len()]))))).collect();
        let d = q - p;
        let len2 = d.length_squared();
        if len2 < 1e-18 {
            return;
        }
        let on_pq = |x: DVec3| {
            let t = (x - p).dot(d) / len2;
            (-1e-6..=1.0 + 1e-6).contains(&t) && (p + d * t).distance(x) < 1e-5
        };
        let dead: Vec<Id> = self
            .edges
            .iter()
            .filter(|(_, e)| e.group == g && !used.contains(&(e.a.min(e.b), e.a.max(e.b))))
            .filter(|(_, e)| {
                let (a, b) = (self.p(e.a), self.p(e.b));
                // collinear with p-q and overlapping it
                let col = (a - p).cross(d).length() < 1e-5 * len2.sqrt() && (b - p).cross(d).length() < 1e-5 * len2.sqrt();
                let ab = b - a;
                let mid = (p + q) * 0.5;
                let t = (mid - a).dot(ab) / ab.length_squared().max(1e-18);
                col && (on_pq(a) || on_pq(b) || ((0.0..=1.0).contains(&t) && (a + ab * t).distance(mid) < 1e-5))
            })
            .map(|(&id, _)| id)
            .collect();
        for id in dead {
            self.edges.remove(&id);
        }
    }

    /// Imported data is rarely perfectly flat: points within 1 cm of the
    /// best-fit plane are moved onto it before the face is made.
    pub fn add_polygon(&mut self, points: &[DVec3]) -> Result<Id> {
        self.add_polygon_with(points, &mut Lookup::default())
    }

    /// `add_polygon` through `look`, which a command adding many faces keeps between them (replacing it once it says it
    /// is `stale`, after a face was cut).
    pub(crate) fn add_polygon_with(&mut self, points: &[DVec3], look: &mut Lookup) -> Result<Id> {
        let mut points = points.to_vec();
        let n = geom::newell(&points);
        if n != DVec3::ZERO {
            let c = geom::centroid(&points);
            if points.iter().all(|p| (*p - c).dot(n).abs() < 0.01) {
                for p in &mut points {
                    *p -= n * (*p - c).dot(n);
                }
            }
        }
        let g = self.active_group;
        let lp: Vec<Id> = points.iter().map(|p| self.vertex_with(*p, g, look)).collect::<Result<_>>()?;
        self.add_face_with(lp, Some(look))
    }

    // ----- keeping solids closed -------------------------------------------------

    /// For each group (None: loose geometry) with faces: how many of its edges only one of its faces uses: an open
    /// edge, a gap in the surface. A closed solid has none (an edge shared by more faces is not a gap: two cuts
    /// meeting at a corner, or a face left inside the solid when a tapered top is pushed).
    pub fn open_edges_by_group(&self) -> HashMap<Option<Id>, usize> {
        self.edge_faults_by_group(false)
    }

    /// As `open_edges_by_group`, or with `strict` every edge not used by exactly two faces (non-manifold too).
    /// The model's pieces: faces of one group joined through shared points, each with its points and whether every
    /// edge of it is used by two faces (`strict`: exactly two; otherwise an even number, as `edge_faults_by_group`).
    fn solid_pieces(&self, strict: bool) -> Vec<Piece> {
        let ids: Vec<Id> = self.faces.keys().copied().collect();
        let mut parent: Vec<usize> = (0..ids.len()).collect();
        fn root(p: &mut [usize], mut i: usize) -> usize {
            while p[i] != i {
                p[i] = p[p[i]];
                i = p[i];
            }
            i
        }
        // faces sharing a point (in the same group) are one piece
        let mut first: HashMap<(Option<Id>, Id), usize> = HashMap::new();
        for (i, k) in ids.iter().enumerate() {
            // a pass over the whole model, twice per checked change: the command's clock applies (hardening for 0.3.12)
            crate::deadline::poll();
            let f = &self.faces[k];
            for &v in f.loops().flatten() {
                match first.get(&(f.group, v)) {
                    Some(&j) => {
                        let (a, b) = (root(&mut parent, i), root(&mut parent, j));
                        parent[a] = b;
                    }
                    None => {
                        first.insert((f.group, v), i);
                    }
                }
            }
        }
        let mut by_root: HashMap<usize, (Option<Id>, HashSet<Id>, HashMap<(Id, Id), u32>)> = HashMap::new();
        for (i, k) in ids.iter().enumerate() {
            let f = &self.faces[k];
            let r = root(&mut parent, i);
            let e = by_root.entry(r).or_insert_with(|| (f.group, HashSet::new(), HashMap::new()));
            for l in f.loops() {
                e.1.extend(l.iter().copied());
                for (a, b) in pairs(l) {
                    *e.2.entry((a.min(b), a.max(b))).or_default() += 1;
                }
            }
        }
        by_root
            .into_values()
            .map(|(group, points, uses)| Piece { group, points, closed: uses.values().all(|&n| if strict { n == 2 } else { n != 1 }) })
            .collect()
    }

    fn edge_faults_by_group(&self, strict: bool) -> HashMap<Option<Id>, usize> {
        let mut uses: HashMap<(Option<Id>, Id, Id), u32> = HashMap::new();
        for f in self.faces.values() {
            crate::deadline::poll();
            for l in f.loops() {
                for (a, b) in pairs(l) {
                    *uses.entry((f.group, a.min(b), a.max(b))).or_default() += 1;
                }
            }
        }
        let mut out: HashMap<Option<Id>, usize> = HashMap::new();
        for f in self.faces.values() {
            out.entry(f.group).or_default();
        }
        for ((g, _, _), n) in uses {
            if n == 1 || (strict && n != 2) {
                *out.entry(g).or_default() += 1;
            }
        }
        out
    }

    /// Run a change that cuts into solids (push/pull, a door or a window, a rebuilt part), and refuse it if a group
    /// that was a closed solid before is not one after: the geometry has cases it can't cut cleanly yet, and a
    /// refusal (the engine puts the model back) is better than a model with a gap in it that says nothing is wrong.
    pub fn keep_closed<T>(&mut self, change: impl FnOnce(&mut Model) -> Result<T>) -> Result<T> {
        self.keep_sound(false, change)
    }

    /// As `keep_closed`, and (`strict`) a solid whose every edge joined exactly two faces must stay so: for changes
    /// that only reshape a surface (follow me), where an edge shared three or four ways is a fault too.
    pub fn keep_sound<T>(&mut self, strict: bool, change: impl FnOnce(&mut Model) -> Result<T>) -> Result<T> {
        let before = self.edge_faults_by_group(strict);
        // and piece by piece: a closed solid among loose faces (or in a group with a stray face) is a solid too, and
        // one open face elsewhere must not switch the check off for it. Its points are what is kept of it.
        let closed_points: HashSet<Id> = self.solid_pieces(strict).into_iter().filter(|p| p.closed).flat_map(|p| p.points).collect();
        let out = change(self)?;
        let after = self.edge_faults_by_group(strict);
        let gap = |m: &Model, g: Option<Id>| {
            let what = g.and_then(|g| m.groups.get(&g)).map(|x| format!("\"{}\"", x.name)).unwrap_or_else(|| "the model".into());
            anyhow::anyhow!("that would leave a gap in {what}'s surface, so it wasn't done: SketchCraft can't cut this one cleanly yet (try a slightly different size or position, or make the cuts in another order)")
        };
        for (g, n) in &before {
            if *n == 0 && after.get(g).copied().unwrap_or(0) > 0 {
                return Err(gap(self, *g));
            }
        }
        if !closed_points.is_empty() {
            if let Some(p) = self.solid_pieces(strict).into_iter().find(|p| !p.closed && p.points.iter().any(|v| closed_points.contains(v))) {
                return Err(gap(self, p.group));
            }
        }
        Ok(out)
    }

    // ----- push / pull ----------------------------------------------------------

    /// Push (negative) or pull (positive) a face along its normal. Returns the
    /// ids of faces created or moved; the pushed face's id is first.
    pub fn pushpull(&mut self, fid: Id, d: f64) -> Result<Vec<Id>> {
        self.check_deadline()?;
        let f = self.face(fid)?.clone();
        if d.abs() < WELD {
            return Ok(vec![fid]);
        }
        if d.abs() < MIN_SIZE {
            bail!("too small: below 0.01 mm");
        }
        let n = self.normal(fid);
        let dir = n * d;
        let loops: Vec<Vec<Id>> = f.loops().cloned().collect();

        // which faces use each of this face's edges: one pass over the model, not one per edge
        let mut users: HashMap<(Id, Id), Vec<Id>> = loops.iter().flat_map(|l| pairs(l)).map(|(a, b)| ((a.min(b), a.max(b)), Vec::new())).collect();
        for (&id, g) in &self.faces {
            for l in g.loops() {
                for (a, b) in pairs(l) {
                    if let Some(v) = users.get_mut(&(a.min(b), a.max(b))) {
                        if v.last() != Some(&id) {
                            v.push(id);
                        }
                    }
                }
            }
        }
        let using = |a: Id, b: Id| -> &[Id] { users.get(&(a.min(b), a.max(b))).map_or(&[], |v| v.as_slice()) };
        let mut rest = false;
        // Sides already standing on this face -> just slide it.
        let slide = loops.iter().all(|l| {
            pairs(l).all(|(a, b)| {
                let others: Vec<Id> = using(a, b).iter().copied().filter(|g| *g != fid).collect();
                !others.is_empty() && others.iter().all(|g| self.normal(*g).dot(n).abs() < 1e-6)
            })
        });
        self.check_deadline()?;
        if slide {
            let verts: BTreeSet<Id> = loops.iter().flatten().copied().collect();
            let sides: BTreeSet<Id> = loops.iter().flat_map(|l| pairs(l)).flat_map(|(a, b)| using(a, b).iter().copied()).filter(|g| *g != fid).collect();
            match self.recess_end(&f, fid, d, &sides) {
                None => {
                    verts.iter().for_each(|v| self.vertices.get_mut(v).unwrap().p += dir);
                    return Ok(vec![fid]);
                }
                Some((depth, true)) => {
                    let dir = n * -depth;
                    verts.iter().for_each(|v| self.vertices.get_mut(v).unwrap().p += dir);
                    return self.open_through(&f, std::iter::once(fid).chain(sides).collect(), dir);
                }
                // (a door: the floor it stands on is cut too, so the rest of the way is a cut of its own)
                Some((_, false)) => rest = true,
            }
        }

        // Is this face filling a hole in a bigger face (window on a wall)?
        let parent = self
            .faces
            .iter()
            .find(|(&id, g)| id != fid && g.holes.iter().any(|h| same_set(h, &f.outer)))
            .map(|(&id, _)| id);
        // Part of a bigger flat surface (a window in a wall, or a door cut from
        // its edge)? Then pushing carves into the solid and the base disappears.
        let embedded = rest
            || parent.is_some()
            || loops.iter().any(|l| {
                pairs(l).any(|(a, b)| using(a, b).iter().any(|&g| g != fid && self.normal(g).dot(n) > 1.0 - 1e-9))
            });
        let carving = embedded && d < 0.0;
        // Pushed into the solid as far as the far side, or past it, or to within
        // a millimetre of it (the drag rounds to 0.1 mm): it stops on the far
        // face, and the recess goes right through.
        let d = match carving.then(|| self.far_face(fid)).flatten() {
            Some((_, depth)) if -d > depth - 1e-3 => -depth,
            _ => d,
        };
        let dir = n * d;
        self.check_deadline()?;

        let mut map: HashMap<Id, Id> = HashMap::new();
        let mut look = Lookup::default();
        for &v in loops.iter().flatten() {
            if !map.contains_key(&v) {
                let p = self.p(v) + dir;
                let nv = self.vertex_with(p, f.group, &mut look)?;
                map.insert(v, nv);
            }
        }

        let mut out = Vec::new();
        let mut sides = Vec::new();
        for l in &loops {
            for (a, b) in pairs(l) {
                let (a2, b2) = (map[&a], map[&b]);
                let mut quad = if d > 0.0 { vec![a, b, b2, a2] } else { vec![a, a2, b2, b] };
                if carving {
                    quad.reverse();
                }
                sides.push(self.insert_face_with(Face { outer: quad, material: f.material.clone(), back_material: f.back_material.clone(), group: f.group, ..Default::default() }, &mut look));
            }
        }
        let mut top = Face {
            outer: f.outer.iter().map(|v| map[v]).collect(),
            holes: f.holes.iter().map(|h| h.iter().map(|v| map[v]).collect()).collect(),
            material: f.material.clone(),
            back_material: f.back_material.clone(),
            group: f.group,
            ..Default::default()
        };
        if d < 0.0 && !carving {
            top.reverse();
        }
        let top_id = self.insert_face_with(top, &mut look);
        out.push(top_id);
        self.soften_smooth(&sides); // a pulled circle reads as a smooth cylinder
        out.extend(sides);

        if embedded {
            self.faces.remove(&fid); // now inside the solid / open to the recess
        } else if d > 0.0 {
            self.faces.get_mut(&fid).unwrap().reverse(); // becomes the bottom
        }
        // Carved all the way to the far side (a window pushed through a wall):
        // the bottom of the recess lies back to back on the far face, so both go
        // and the recess becomes a hole.
        // The sides too: a side along the outline of the face it was cut from (a notch at a part's edge, a door
        // at the foot of a wall) lies back to back on the outside face there, and a side around a hole that was
        // already through lies on that hole's own wall.
        if carving {
            out = self.open_through(&f, out, dir)?;
        }
        Ok(out)
    }

    /// Is `fid` (`f`) the bottom of a recess that a push by `d` takes to the far side of the solid, or past it? How far that
    /// is, and whether the solid is all around the recess (a window; a door is open at its foot). A face pushed there in one
    /// go opens a hole, so one pushed there in two does too: on a phone it usually takes more than one. `sides`: the faces
    /// that stand on it.
    fn recess_end(&self, f: &Face, fid: Id, d: f64, sides: &BTreeSet<Id>) -> Option<(f64, bool)> {
        if d >= 0.0 {
            return None;
        }
        let n = self.normal(fid);
        // the walls of a recess face in over its bottom
        let walls: Vec<bool> = pairs(&f.outer)
            .map(|(a, b)| {
                let inward = n.cross(self.p(b) - self.p(a)).normalize_or_zero();
                sides.iter().any(|g| self.faces[g].uses_edge(a, b) && self.normal(*g).dot(inward) > 0.5)
            })
            .collect();
        if !walls.contains(&true) {
            return None;
        }
        let (_, depth) = self.far_face(fid)?;
        (-d > depth - 1e-3).then(|| (depth, !walls.contains(&false)))
    }

    /// `out` is the bottom of a recess and then its sides, just pushed by `dir` from where `f` was. What of them lies back to
    /// back on another face of the solid goes, with that face's share. Returns what is left, the face to name first.
    fn open_through(&mut self, f: &Face, mut out: Vec<Id>, dir: DVec3) -> Result<Vec<Id>> {
        if let Some(kept) = self.punch_through(out[0])? {
            out[0] = kept;
        }
        for i in 1..out.len() {
            self.check_deadline()?;
            if self.faces.contains_key(&out[i]) {
                self.punch_through(out[i])?;
            }
        }
        // what is left of them, where it lies only partly on a face across (a cut beside another cut)
        for i in 0..out.len() {
            self.check_deadline()?;
            if self.faces.contains_key(&out[i]) {
                self.cancel_overlaps(out[i])?;
            }
        }
        // where cuts meet, a corner of one face can sit in the middle of a neighbour's edge: put it into that edge
        let around: Vec<DVec3> = f.outer.iter().map(|v| self.p(*v)).flat_map(|p| [p, p + dir]).collect();
        self.mend_t_junctions(&around, f.group)?;
        let mut left: Vec<Id> = out.iter().copied().filter(|id| self.faces.contains_key(id)).collect();
        // the first is the face the reply names: the pushed one if it's still there, else what took its place
        if self.faces.contains_key(&out[0]) || left.is_empty() {
            left.retain(|id| *id != out[0]);
            left.insert(0, out[0]);
        }
        Ok(left)
    }

    /// Vertices of `group` inside the box around `pts` that lie in the middle of a face's edge there become corners of
    /// that face, and the edge is split at them (keeping its style), so every edge is shared whole by its two faces.
    fn mend_t_junctions(&mut self, pts: &[DVec3], group: Option<Id>) -> Result<()> {
        self.mend_with(pts, group, &mut Lookup::default())
    }

    /// `mend_t_junctions`, finding the lines of the faces it splits through `look`.
    fn mend_with(&mut self, pts: &[DVec3], group: Option<Id>, look: &mut Lookup) -> Result<()> {
        let (mut lo, mut hi) = (DVec3::splat(f64::MAX), DVec3::splat(f64::MIN));
        for p in pts {
            lo = lo.min(*p);
            hi = hi.max(*p);
        }
        let (lo, hi) = (lo - DVec3::splat(WELD * 10.0), hi + DVec3::splat(WELD * 10.0));
        let inside = |p: DVec3| p.cmpge(lo).all() && p.cmple(hi).all();
        let verts: Vec<(Id, DVec3)> = self.vertices.iter().filter(|(_, v)| v.group == group && inside(v.p)).map(|(&id, v)| (id, v.p)).collect();
        if verts.is_empty() {
            return Ok(());
        }
        // the vertices in a grid of cells, so an edge looks only at the ones near it
        let size = ((hi - lo).max_element() / 64.0).max(WELD * 100.0);
        let cell = |p: DVec3| (((p.x - lo.x) / size).floor() as i64, ((p.y - lo.y) / size).floor() as i64, ((p.z - lo.z) / size).floor() as i64);
        let mut grid: HashMap<(i64, i64, i64), Vec<usize>> = HashMap::new();
        for (i, (_, p)) in verts.iter().enumerate() {
            grid.entry(cell(*p)).or_default().push(i);
        }
        // faces whose box meets the box (an edge can cross it with no corner inside)
        let near: Vec<Id> = self
            .faces
            .iter()
            .filter(|(_, f)| {
                f.group == group && {
                    let (mut a, mut b) = (DVec3::splat(f64::MAX), DVec3::splat(f64::MIN));
                    for v in f.outer.iter() {
                        let p = self.p(*v);
                        a = a.min(p);
                        b = b.max(p);
                    }
                    a.cmple(hi).all() && b.cmpge(lo).all()
                }
            })
            .map(|(&id, _)| id)
            .collect();
        // the vertices lying on the line from `a` to `b`, between its ends, in order
        let along = |m: &Model, a: Id, b: Id, skip: &dyn Fn(Id) -> bool| -> Vec<Id> {
            let (pa, pb) = (m.p(a), m.p(b));
            let ab = pb - pa;
            let len2 = ab.length_squared();
            if len2 < WELD * WELD {
                return vec![];
            }
            // the cells the edge's box covers (an edge longer than the whole box is clipped to it)
            // one cell more each way: a vertex within the weld distance of the edge can sit just across a cell's side
            let (c0, c1) = (cell(pa.min(pb).max(lo)), cell(pa.max(pb).min(hi)));
            let (c0, c1) = ((c0.0 - 1, c0.1 - 1, c0.2 - 1), (c1.0 + 1, c1.1 + 1, c1.2 + 1));
            let mut cand: Vec<usize> = Vec::new();
            if (c1.0 - c0.0 + 1) * (c1.1 - c0.1 + 1) * (c1.2 - c0.2 + 1) <= 4096 {
                for x in c0.0..=c1.0 {
                    for y in c0.1..=c1.1 {
                        for z in c0.2..=c1.2 {
                            if let Some(v) = grid.get(&(x, y, z)) {
                                cand.extend(v);
                            }
                        }
                    }
                }
            } else {
                cand.extend(0..verts.len());
            }
            let mut on: Vec<(f64, Id)> = cand
                .into_iter()
                .map(|i| &verts[i])
                .filter(|(id, _)| *id != a && *id != b && !skip(*id))
                .filter_map(|(id, p)| {
                    let t = (*p - pa).dot(ab) / len2;
                    (t > 1e-9 && t < 1.0 - 1e-9 && (pa + ab * t).distance(*p) < WELD).then_some((t, *id))
                })
                .collect();
            on.sort_by(|x, y| x.0.total_cmp(&y.0));
            on.dedup_by_key(|x| x.1);
            on.into_iter().map(|x| x.1).collect()
        };
        for fid in near {
            self.check_deadline()?;
            let face = self.faces[&fid].clone();
            let mut changed = false;
            let mut splits: Vec<(Id, Id, Vec<Id>)> = Vec::new();
            let mut fix = |m: &Model, l: &[Id]| -> Vec<Id> {
                let mut out = Vec::with_capacity(l.len());
                let mine: std::collections::HashSet<Id> = l.iter().copied().collect();
                for (a, b) in pairs(l) {
                    // a face with a great many corners beside a big cut is real work: the time limit is kept here too
                    crate::deadline::poll();
                    out.push(a);
                    let mid = along(m, a, b, &|id| mine.contains(&id));
                    if !mid.is_empty() {
                        out.extend(&mid);
                        splits.push((a, b, mid));
                        changed = true;
                    }
                }
                out
            };
            let outer = fix(self, &face.outer);
            let holes: Vec<Vec<Id>> = face.holes.iter().map(|h| fix(self, h)).collect();
            if !changed {
                continue;
            }
            let f = self.faces.get_mut(&fid).unwrap();
            f.outer = outer;
            f.holes = holes;
            // the edge record splits the same way, its style kept
            for (a, b, mid) in splits {
                self.split_line(a, b, &mid, look);
            }
        }
        // a line no face runs along whole any more (the faces either side were cut at new corners on it) is those pieces too
        let spot = |id: Id| self.vertices.get(&id).map(|v| v.p);
        let mut lines: Vec<(Id, Id, Vec<Id>)> = Vec::new();
        for (k, e) in self.edges.values().filter(|e| e.group == group).enumerate() {
            if k % 1024 == 0 {
                self.check_deadline()?;
            }
            // (a damaged file can have a line to a point that isn't there)
            let (Some(a), Some(b)) = (spot(e.a), spot(e.b)) else { continue };
            if a.min(b).cmple(hi).all() && a.max(b).cmpge(lo).all() {
                let mid = along(self, e.a, e.b, &|_| false);
                if !mid.is_empty() {
                    lines.push((e.a, e.b, mid));
                }
            }
        }
        if !lines.is_empty() {
            let used: HashSet<(Id, Id)> = self.faces.values().filter(|f| f.group == group).flat_map(|f| f.loops()).flat_map(|l| pairs(l)).map(|(a, b)| (a.min(b), a.max(b))).collect();
            for (a, b, mid) in lines {
                if !used.contains(&(a.min(b), a.max(b))) {
                    self.split_line(a, b, &mid, look);
                }
            }
        }
        Ok(())
    }

    /// The line from `a` to `b` becomes lines through `mid`, each with its style. One already there keeps its own,
    /// unless it has none and is newer (a cut just made it along the old line).
    fn split_line(&mut self, a: Id, b: Id, mid: &[Id], look: &mut Lookup) {
        let group = self.vertices.get(&a).and_then(|v| v.group);
        let chain: Vec<Id> = std::iter::once(a).chain(mid.iter().copied()).chain(std::iter::once(b)).collect();
        let old = self.find_edge_with(a, b, look).and_then(|id| Some((id, self.edges.remove(&id)?)));
        look.drop_edge(a, b);
        for w in chain.windows(2) {
            let styled = |a: Id, b: Id| match &old {
                Some((_, o)) => Edge { a, b, ..o.clone() },
                None => Edge { a, b, group, ..Default::default() },
            };
            match self.find_edge_with(w[0], w[1], look) {
                None => {
                    let e = styled(w[0], w[1]);
                    let id = self.new_id();
                    self.edges.insert(id, e);
                }
                Some(id) if old.as_ref().is_some_and(|(was, _)| id > *was) => {
                    if let Some(e) = self.edges.get_mut(&id).filter(|e| **e == Edge { a: e.a, b: e.b, group: e.group, ..Default::default() }) {
                        *e = styled(e.a, e.b);
                    }
                }
                Some(_) => {}
            }
        }
    }

    /// `fid` lies on faces of its group that face the other way, only partly (cuts side by side: a pocket beside a
    /// hole, two notches in a row): where they overlap there is nothing between them, so that area goes from both.
    fn cancel_overlaps(&mut self, fid: Id) -> Result<()> {
        use geo::{Area, BooleanOps, Coord, LineString, MultiPolygon, Polygon};
        let Some(t) = self.faces.get(&fid).cloned() else { return Ok(()) };
        let tp = self.pts(&t.outer);
        let n = geom::newell(&tp).normalize_or_zero();
        if n == DVec3::ZERO {
            return Ok(());
        }
        let (u, v) = geom::basis(n);
        let depth = tp[0].dot(n);
        let ring = |pts: &[DVec3]| -> LineString<f64> { LineString::from(geom::to2d(pts, u, v).iter().map(|p| Coord { x: p.x, y: p.y }).collect::<Vec<_>>()) };
        let poly_of = |m: &Model, f: &Face| Polygon::new(ring(&m.pts(&f.outer)), f.holes.iter().map(|h| ring(&m.pts(h))).collect());
        let tpoly = poly_of(self, &t);
        let (lo, hi) = {
            let b = tpoly.exterior().coords().fold((f64::MAX, f64::MAX, f64::MIN, f64::MIN), |b, c| (b.0.min(c.x), b.1.min(c.y), b.2.max(c.x), b.3.max(c.y)));
            ((b.0, b.1), (b.2, b.3))
        };
        let mut hits: Vec<(Id, MultiPolygon<f64>)> = Vec::new();
        for (k, (&id, g)) in self.faces.iter().enumerate() {
            if k % 256 == 0 {
                self.check_deadline()?;
            }
            if id == fid || g.group != t.group {
                continue;
            }
            let gp = self.pts(&g.outer);
            if geom::newell(&gp).normalize_or_zero().dot(n) > -1.0 + 1e-9 || (gp[0].dot(n) - depth).abs() > PLANAR {
                continue;
            }
            // a box test first: most faces on the plane are nowhere near
            let g2 = geom::to2d(&gp, u, v);
            if g2.iter().all(|q| q.x <= lo.0) || g2.iter().all(|q| q.x >= hi.0) || g2.iter().all(|q| q.y <= lo.1) || g2.iter().all(|q| q.y >= hi.1) {
                continue;
            }
            crate::deadline::poll();
            let gpoly = poly_of(self, g);
            self.check_crossings(rings(&tpoly).chain(rings(&gpoly)))?;
            let inter = tpoly.intersection(&gpoly);
            if inter.unsigned_area() > 1e-9 {
                hits.push((id, inter));
            }
        }
        if hits.is_empty() {
            return Ok(());
        }
        // the overlap's corners are the faces' own corners: a boolean on decimal sizes puts them a hair off, and a
        // region a hair short of a corner leaves a sliver of wall along it
        let snap_to: Vec<DVec3> = std::iter::once(&t).chain(hits.iter().filter_map(|(id, _)| self.faces.get(id))).flat_map(|f| f.loops().flatten().map(|v| self.p(*v)).collect::<Vec<_>>()).collect();
        // snap each result corner to the nearest original corner within WELD. Bucket the corners into WELD-sized cells
        // so this is a 27-cell look, not a scan of every corner for every corner (which was O(corners^2))
        let scell = |p: DVec3| ((p.x / WELD).floor() as i64, (p.y / WELD).floor() as i64, (p.z / WELD).floor() as i64);
        let mut sgrid: HashMap<(i64, i64, i64), Vec<DVec3>> = HashMap::new();
        for &q in &snap_to {
            sgrid.entry(scell(q)).or_default().push(q);
        }
        let snap = |p: DVec3| {
            let c = scell(p);
            let (mut best, mut bd) = (p, WELD);
            for dx in -1..=1 {
                for dy in -1..=1 {
                    for dz in -1..=1 {
                        if let Some(v) = sgrid.get(&(c.0 + dx, c.1 + dy, c.2 + dz)) {
                            for &q in v {
                                let d = q.distance(p);
                                if d < bd {
                                    bd = d;
                                    best = q;
                                }
                            }
                        }
                    }
                }
            }
            best
        };
        let to3 = |mp: &MultiPolygon<f64>| -> Vec<(Vec<DVec3>, Vec<Vec<DVec3>>)> {
            let back = |ls: &LineString<f64>| -> Vec<DVec3> {
                let mut pts: Vec<DVec3> = ls.coords().map(|c| snap(u * c.x + v * c.y + n * depth)).collect();
                if pts.len() > 1 && pts.first() == pts.last() {
                    pts.pop();
                }
                pts
            };
            mp.0.iter().map(|p| (back(p.exterior()), p.interiors().iter().map(back).collect())).collect()
        };
        let mut all = MultiPolygon::new(vec![]);
        for (gid, inter) in &hits {
            self.subtract_region(*gid, &to3(inter), &t.outer)?;
            crate::deadline::poll();
            self.check_crossings(all.iter().flat_map(rings).chain(inter.iter().flat_map(rings)))?;
            all = all.union(inter);
        }
        self.subtract_region(fid, &to3(&all), &[])?;
        Ok(())
    }

    /// How a face of the group covers the outline `mine` (2D, in the basis of the
    /// outline's plane): 0 the same outline, 1 strictly inside it, 2 inside and
    /// touching its outline. None: it doesn't cover it.
    fn covers(&self, g: &Face, ids: &[Id], mine: &[glam::DVec2], u: DVec3, v: DVec3) -> Option<u8> {
        if same_set(&g.outer, ids) && g.holes.is_empty() {
            return Some(0);
        }
        let outer2 = geom::to2d(&self.pts(&g.outer), u, v);
        let holes2: Vec<_> = g.holes.iter().map(|h| geom::to2d(&self.pts(h), u, v)).collect();
        let in_hole = |p: &glam::DVec2| holes2.iter().any(|h| geom::inside(*p, h));
        let mid = mine.iter().copied().sum::<glam::DVec2>() / mine.len() as f64;
        if mine.iter().all(|p| geom::inside(*p, &outer2) && !in_hole(p)) {
            Some(1)
        } else if mine.iter().all(|p| geom::inside_or_on(*p, &outer2) && !in_hole(p)) && geom::inside(mid, &outer2) && !in_hole(&mid) {
            Some(2)
        } else {
            None
        }
    }

    /// The nearest face of `fid`'s group behind it (facing the other way, parallel)
    /// that covers its whole outline, and how far back it is.
    fn far_face(&self, fid: Id) -> Option<(Id, f64)> {
        let f = &self.faces[&fid];
        let fp = self.pts(&f.outer);
        let n = geom::newell(&fp).normalize_or_zero();
        if n == DVec3::ZERO {
            return None;
        }
        let (u, v) = geom::basis(n);
        let mine = geom::to2d(&fp, u, v);
        let mut best: Option<(Id, f64)> = None;
        for (&id, g) in &self.faces {
            if id == fid || g.group != f.group {
                continue;
            }
            let gp = self.pts(&g.outer);
            if geom::newell(&gp).normalize_or_zero().dot(n) > -1.0 + 1e-9 {
                continue;
            }
            let depth = (fp[0] - gp[0]).dot(n);
            if depth <= WELD || best.is_some_and(|(_, b)| b <= depth) {
                continue;
            }
            if self.covers(g, &[], &mine, u, v).is_some() {
                best = Some((id, depth));
            }
        }
        best
    }

    /// `top` lies on a face of its group that faces the other way (back to back,
    /// zero thickness between them): take `top`'s area out of that face and drop
    /// `top`. Returns a face to report in its place (the far face, or a side when
    /// the far face is gone), or None when nothing was there.
    fn punch_through(&mut self, top: Id) -> Result<Option<Id>> {
        let t = self.faces[&top].clone();
        let tp = self.pts(&t.outer);
        let n = geom::newell(&tp).normalize_or_zero();
        if n == DVec3::ZERO {
            return Ok(None);
        }
        let (u, v) = geom::basis(n);
        let mine = geom::to2d(&tp, u, v);
        let hit = self.faces.iter().find_map(|(&id, f)| {
            if id == top || f.group != t.group {
                return None;
            }
            let fp = self.pts(&f.outer);
            if geom::newell(&fp).normalize_or_zero().dot(n) > -1.0 + 1e-9 || (fp[0] - tp[0]).dot(n).abs() > PLANAR {
                return None;
            }
            self.covers(f, &t.outer, &mine, u, v).map(|how| (id, how))
        });
        let Some((far, how)) = hit else { return Ok(None) };
        self.faces.remove(&top);
        // a bottom with holes of its own (a ring around something left standing, a pillar under a pocket): only its
        // own area goes from the far face, so what stands inside keeps its foot
        if !t.holes.is_empty() {
            let region = vec![(tp.clone(), t.holes.iter().map(|h| self.pts(h)).collect())];
            let near: Vec<Id> = t.loops().flatten().copied().collect();
            self.subtract_region(far, &region, &near)?;
            return Ok(Some(far).filter(|f| self.faces.contains_key(f)));
        }
        match how {
            0 => {
                self.faces.remove(&far);
                // nothing left there: report a wall of the new opening
                let side = self.faces.iter().find(|(_, f)| f.group == t.group && pairs(&t.outer).any(|(a, b)| f.uses_edge(a, b))).map(|(&k, _)| k);
                Ok(side)
            }
            1 => {
                // a hole runs against its face's outline; `top` faces the other
                // way, so its own outline already does. Holes of the far face inside the new opening are part of it.
                let inside: Vec<bool> = self.faces[&far].holes.iter().map(|h| geom::to2d(&self.pts(h), u, v).iter().all(|p| geom::inside_or_on(*p, &mine))).collect();
                let f = self.faces.get_mut(&far).unwrap();
                let mut k = 0;
                f.holes.retain(|_| {
                    k += 1;
                    !inside[k - 1]
                });
                f.holes.push(t.outer.clone());
                Ok(Some(far))
            }
            _ => {
                self.cut_from(far, &t.outer)?;
                Ok(Some(far))
            }
        }
    }

    // ----- editing ------------------------------------------------------------

    /// All vertex ids that belong to the given entities (faces, edges, groups, vertices).
    pub fn vertices_of(&self, ids: &[Id]) -> Result<BTreeSet<Id>> {
        let mut vs = BTreeSet::new();
        let mut kids: Option<HashMap<Id, Vec<Id>>> = None;
        let mut by_group: Option<HashMap<Id, Vec<Id>>> = None;
        for id in ids {
            crate::deadline::poll();
            if let Some(f) = self.faces.get(id) {
                vs.extend(f.loops().flatten().copied());
            } else if let Some(e) = self.edges.get(id) {
                vs.insert(e.a);
                vs.insert(e.b);
            } else if self.groups.contains_key(id) {
                let tree = Self::subtree_in(kids.get_or_insert_with(|| self.group_children()), *id);
                let index = by_group.get_or_insert_with(|| {
                    let mut m: HashMap<Id, Vec<Id>> = HashMap::new();
                    for (&k, v) in &self.vertices {
                        if let Some(g) = v.group {
                            m.entry(g).or_default().push(k);
                        }
                    }
                    m
                });
                vs.extend(tree.iter().flat_map(|g| index.get(g).into_iter().flatten().copied()));
            } else if self.vertices.contains_key(id) {
                vs.insert(*id);
            } else {
                bail!("no entity {id}");
            }
        }
        Ok(vs)
    }

    pub fn translate(&mut self, ids: &[Id], by: DVec3) -> Result<usize> {
        self.transform(ids, glam::DMat4::from_translation(by))
    }

    /// Each group's child groups (one pass over the groups).
    pub(crate) fn group_children(&self) -> HashMap<Id, Vec<Id>> {
        let mut k: HashMap<Id, Vec<Id>> = HashMap::new();
        for (&g, grp) in &self.groups {
            if let Some(p) = grp.parent {
                k.entry(p).or_default().push(g);
            }
        }
        k
    }

    /// A group and every group nested in it, from `group_children`.
    pub(crate) fn subtree_in(kids: &HashMap<Id, Vec<Id>>, root: Id) -> BTreeSet<Id> {
        let mut tree: BTreeSet<Id> = BTreeSet::from([root]);
        let mut stack = vec![root];
        while let Some(x) = stack.pop() {
            for &k in kids.get(&x).into_iter().flatten() {
                if tree.insert(k) {
                    stack.push(k);
                }
            }
        }
        tree
    }

    /// Faces named directly, or every face of a named group.
    pub fn faces_of(&self, ids: &[Id]) -> Result<Vec<Id>> {
        let mut out = Vec::new();
        // the group tree and the faces of each group, found once for the whole list (not by a pass over the whole model
        // for every group named)
        let mut kids: Option<HashMap<Id, Vec<Id>>> = None;
        let mut by_group: Option<HashMap<Id, Vec<Id>>> = None;
        for id in ids {
            crate::deadline::poll();
            if self.faces.contains_key(id) {
                out.push(*id);
            } else if self.groups.contains_key(id) {
                let tree = Self::subtree_in(kids.get_or_insert_with(|| self.group_children()), *id);
                let index = by_group.get_or_insert_with(|| {
                    let mut m: HashMap<Id, Vec<Id>> = HashMap::new();
                    for (&k, f) in &self.faces {
                        if let Some(g) = f.group {
                            m.entry(g).or_default().push(k);
                        }
                    }
                    m
                });
                let mut found: Vec<Id> = tree.iter().flat_map(|g| index.get(g).into_iter().flatten().copied()).collect();
                if tree.len() > 1 {
                    found.sort_unstable();
                }
                out.extend(found);
            } else {
                bail!("{id} is not a face or group");
            }
        }
        Ok(out)
    }

    pub(crate) fn has_own(&self, id: Id) -> bool {
        self.groups.contains_key(&id) || self.instances.contains_key(&id) || self.faces.contains_key(&id) || self.edges.contains_key(&id)
    }

    /// Refuse to change something locked (or inside a locked group).
    pub fn check_unlocked(&self, ids: &[Id]) -> Result<()> {
        for id in ids {
            let g = if self.groups.contains_key(id) {
                Some(*id)
            } else if let Some(i) = self.instances.get(id) {
                if self.tag_locked(&i.tag) {
                    bail!("{} is on the locked tag {}: unlock the tag first", i.name, i.tag.as_deref().unwrap_or_default());
                }
                i.parent
            } else if let Some(f) = self.faces.get(id) {
                f.group
            } else if let Some(e) = self.edges.get(id) {
                e.group
            } else {
                None
            };
            if let Some(name) = self.locked_by(g) {
                bail!("{name} is locked: unlock it in the Outliner first");
            }
        }
        Ok(())
    }

    pub fn delete(&mut self, ids: &[Id]) -> Result<()> {
        self.delete_with(ids, &mut None, true)
    }

    /// The faces using each side (as (lower, higher) corner ids), for `delete_with`. Ids of faces since removed may
    /// linger in a kept one; check them against `faces`.
    pub(crate) fn side_users(&self) -> HashMap<(Id, Id), Vec<Id>> {
        let mut ix: HashMap<(Id, Id), Vec<Id>> = HashMap::new();
        for (&k, f) in &self.faces {
            for l in f.loops() {
                for (a, b) in pairs(l) {
                    ix.entry((a.min(b), a.max(b))).or_default().push(k);
                }
            }
        }
        ix
    }

    /// `delete`, with the faces-by-side index in `by_edge` kept by the caller between calls (built when None and an edge
    /// is deleted) so a command deleting one edge after another doesn't go over the model each time, and with `gc`
    /// off to leave dropping unused points to the caller.
    pub(crate) fn delete_with(&mut self, ids: &[Id], by_edge: &mut Option<HashMap<(Id, Id), Vec<Id>>>, gc: bool) -> Result<()> {
        self.check_unlocked(ids)?;
        // which faces use a line, found once when the first line is deleted (searching every face for each line made deleting many lines quadratic)
        let mut gone_groups: Vec<Id> = Vec::new();
        for (n, id) in ids.iter().enumerate() {
            if n % 256 == 0 {
                self.check_deadline()?;
            }
            if self.faces.remove(id).is_some() {
                // a face's edges stay behind as lines, like a real modeler
            } else if let Some(e) = self.edges.remove(id) {
                // deleting the edge between two faces lying flat together heals them into one, as in SketchUp;
                // any other edge takes the faces that need it with it
                let index = by_edge.get_or_insert_with(|| self.side_users());
                let key = (e.a.min(e.b), e.a.max(e.b));
                let users: Vec<Id> = index.get(&key).into_iter().flatten().copied().filter(|f| self.faces.contains_key(f)).collect();
                let healed = if let [a, b] = users[..] { self.heal(a, b, key) } else { None };
                if let Some(h) = healed {
                    // keep the index true: the kept face now has the other's sides, and the sides between them have no face
                    for s in &h.gone_sides {
                        let list = index.entry(*s).or_default();
                        list.retain(|&f| f != h.gone);
                        if !h.shared.contains(s) && !list.contains(&h.keep) {
                            list.push(h.keep);
                        }
                    }
                    for s in &h.shared {
                        if let Some(list) = index.get_mut(s) {
                            list.retain(|&f| f != h.keep && f != h.gone);
                        }
                    }
                } else {
                    for f in users {
                        self.faces.remove(&f);
                    }
                }
            } else if let Some(i) = self.annotations.iter().position(|a| a.id() == *id) {
                self.annotations.remove(i);
            } else if self.instances.remove(id).is_some() {
                // component placement removed; its definition stays in the library
            } else if let Some(i) = self.guides.iter().position(|g| g.id == *id) {
                // one construction guide (#732); the others stay
                self.guides.remove(i);
                self.photo_guides.retain(|p| p != id);
            } else if self.groups.contains_key(id) {
                gone_groups.push(*id);
            } else {
                bail!("no face, edge or group {id}");
            }
        }
        if !gone_groups.is_empty() {
            // the groups and everything nested in them, together: one pass over the model however many groups there are
            let tree = self.subtrees(&gone_groups);
            let inside = |g: &Option<Id>| g.is_some_and(|g| tree.contains(&g));
            self.faces.retain(|_, f| !inside(&f.group));
            self.edges.retain(|_, e| !inside(&e.group));
            self.vertices.retain(|_, v| !inside(&v.group));
            self.instances.retain(|_, i| !inside(&i.parent));
            for g in &tree {
                self.groups.remove(g);
                self.cages.remove(g);
            }
            if inside(&self.active_group) {
                self.active_group = None;
            }
        }
        self.check_deadline()?;
        if gc {
            self.gc();
        }
        self.prune_dead_refs();
        Ok(())
    }

    /// Drop references to ids that no longer exist from `classes` (IFC classes) and from every scene's
    /// hide/isolate lists, so a deleted entity's id can't linger there or be reused by a later id (#846/#25).
    fn prune_dead_refs(&mut self) {
        if self.classes.is_empty() && self.shadows.is_empty() && self.views.iter().all(|v| v.hidden.is_none() && v.only.is_none()) {
            return;
        }
        // Take the collections out so `alive` may borrow the rest of the model.
        let mut classes = std::mem::take(&mut self.classes);
        let mut views = std::mem::take(&mut self.views);
        let mut shadows = std::mem::take(&mut self.shadows);
        let alive = |id: &Id| {
            self.faces.contains_key(id) || self.edges.contains_key(id) || self.vertices.contains_key(id) || self.groups.contains_key(id) || self.instances.contains_key(id)
        };
        classes.retain(|id, _| alive(id));
        shadows.retain(|id, _| alive(id));
        for v in &mut views {
            if let Some(h) = &mut v.hidden {
                h.retain(&alive);
            }
            if let Some(o) = &mut v.only {
                o.retain(&alive);
            }
        }
        drop(alive);
        self.classes = classes;
        self.views = views;
        self.shadows = shadows;
    }

    /// Settle what a file or a restored model says about sections, scene axes and scene sun/tag text: the active list
    /// keeps each plane that exists once, up to `MAX_ACTIVE_SECTIONS`; axes that are not a frame, a sun that can't be
    /// read and an over-long tag name are dropped (a scene without them leaves the model's own as they are).
    pub fn vet_scene_state(&mut self) {
        if !self.active_sections.is_empty() {
            let planes: std::collections::HashSet<Id> = self.sections.iter().map(|s| s.id).collect();
            let mut seen = std::collections::HashSet::new();
            self.active_sections.retain(|id| planes.contains(id) && seen.insert(*id));
            self.active_sections.truncate(MAX_ACTIVE_SECTIONS);
        }
        if self.axes.is_some_and(|a| axes_frame(a[0], a[1], a[2]).is_err()) {
            self.axes = None;
        }
        if self.sun_when.as_ref().is_some_and(|w| crate::commands::check_sun_when(w).is_err()) {
            self.sun_when = None;
        }
        if self.active_tag.as_ref().is_some_and(|t| t.is_empty() || t.len() > MAX_TAG_NAME) {
            self.active_tag = None;
        }
        for v in &mut self.views {
            if v.axes.is_some_and(|a| axes_frame(a[0], a[1], a[2]).is_err()) {
                v.axes = None;
            }
            if v.sun.as_ref().is_some_and(|w| crate::commands::check_sun_when(w).is_err()) {
                v.sun = None;
            }
            if v.active_tag.as_ref().is_some_and(|t| t.is_empty() || t.len() > MAX_TAG_NAME) {
                v.active_tag = None;
            }
        }
        for d in self.definitions.values_mut() {
            if d.model.active_sections.len() > 0 || !d.model.views.is_empty() {
                std::sync::Arc::make_mut(&mut d.model).vet_scene_state();
            }
        }
    }

    /// Merge faces `a` and `b` into one when they lie flat together: the same plane, the same side out, the same group
    /// and the same visibility. Every side the two share leaves the outline; the edges themselves stay as lines, as in
    /// SketchUp. The bigger face (the older, when they are the same size) keeps its id, material and picture placement; per-corner data (texture coordinates,
    /// vertex colours) carries over when both faces have it. Returns None, changing nothing, when the faces don't lie
    /// flat together or the merged outline isn't one face (it would pass a corner twice, or have two outlines).
    pub(crate) fn heal(&mut self, a: Id, b: Id, edge: (Id, Id)) -> Option<Healed> {
        let (fa, fb) = (self.faces.get(&a)?, self.faces.get(&b)?);
        if fa.group != fb.group || fa.hidden != fb.hidden {
            return None;
        }
        // a damaged file or a script can leave a face naming a corner that isn't there: delete it as before, never panic
        if fa.outer.len() < 3 || fb.outer.len() < 3 || !fa.loops().chain(fb.loops()).flatten().all(|v| self.vertices.contains_key(v)) {
            return None;
        }
        let n = self.normal(a);
        if n.dot(self.normal(b)) < 1.0 - 1e-6 {
            return None;
        }
        let p0 = self.vertices[&fa.outer[0]].p;
        if fb.loops().flatten().any(|v| (self.vertices[v].p - p0).dot(n).abs() > 1e-5) {
            return None;
        }
        // the sides of both faces; a side the other face runs the other way lies between them and goes
        let sides: Vec<(Id, Id)> = fa.loops().chain(fb.loops()).flat_map(|l| pairs(l)).collect();
        let all: BTreeSet<(Id, Id)> = sides.iter().copied().collect();
        let shared: BTreeSet<(Id, Id)> = sides.iter().filter(|&&(x, y)| all.contains(&(y, x))).map(|&(x, y)| (x.min(y), x.max(y))).collect();
        if !shared.contains(&edge) {
            return None; // the two run the deleted edge the same way: not one surface
        }
        let mut next = BTreeMap::new();
        for &(x, y) in sides.iter().filter(|&&(x, y)| !all.contains(&(y, x))) {
            if next.insert(x, y).is_some() {
                return None; // the outline would pass this corner twice
            }
        }
        let mut loops = Vec::new();
        while let Some((start, mut v)) = next.pop_first() {
            let mut l = vec![start];
            while v != start {
                l.push(v);
                v = next.remove(&v)?;
            }
            if l.len() < 3 {
                return None;
            }
            loops.push(l);
        }
        // the one loop turning the face's way is its outline; the rest are holes
        let (mut outers, holes): (Vec<Vec<Id>>, Vec<Vec<Id>>) = loops.into_iter().partition(|l| geom::newell_raw(&self.pts(l)).dot(n) > 0.0);
        if outers.len() != 1 {
            return None;
        }
        // of two the same size (the last digits are rounding), the older one: a script has to be able to tell which is left
        let (old, new) = (a.min(b), a.max(b));
        let (keep, gone) = if self.face_area(new) > self.face_area(old) * (1.0 + SAME_SIZE) { (new, old) } else { (old, new) };
        let old = self.faces.remove(&gone)?;
        let gone_sides = old.loops().flat_map(|l| pairs(l)).map(|(x, y)| (x.min(y), x.max(y))).collect();
        let kept = self.faces[&keep].clone();
        let mut merged = kept.clone();
        merged.outer = outers.remove(0);
        merged.holes = holes;
        // per-corner data, looked up by corner: the kept face's values win where both faces have that corner
        // a face's per-corner values: its outline's, then each hole's
        type Rings<'a, T> = (&'a Vec<T>, &'a Vec<Vec<T>>);
        fn carry<T: Copy>(parts: [(&Face, Option<Rings<T>>); 2], to: &Face) -> Option<(Vec<T>, Vec<Vec<T>>)> {
            let mut at = HashMap::new();
            for (f, d) in parts {
                let (o, h) = d?;
                for (l, vals) in f.loops().zip(std::iter::once(o).chain(h)) {
                    at.extend(l.iter().copied().zip(vals.iter().copied()));
                }
            }
            let ring = |l: &Vec<Id>| l.iter().map(|v| at.get(v).copied()).collect::<Option<Vec<T>>>();
            Some((ring(&to.outer)?, to.holes.iter().map(ring).collect::<Option<_>>()?))
        }
        fn uv<'a>(f: &Face, u: &'a Option<FaceUv>) -> Option<Rings<'a, [f32; 2]>> {
            u.as_ref().filter(|u| u.fits(f)).map(|u| (&u.outer, &u.holes))
        }
        fn col(f: &Face) -> Option<Rings<'_, [f32; 4]>> {
            f.vcol.as_ref().filter(|c| c.fits(f)).map(|c| (&c.outer, &c.holes))
        }
        merged.uv = carry([(&old, uv(&old, &old.uv)), (&kept, uv(&kept, &kept.uv))], &merged).map(|(outer, holes)| FaceUv { outer, holes });
        merged.uv2 = carry([(&old, uv(&old, &old.uv2)), (&kept, uv(&kept, &kept.uv2))], &merged).map(|(outer, holes)| FaceUv { outer, holes });
        merged.vcol = carry([(&old, col(&old)), (&kept, col(&kept))], &merged).map(|(outer, holes)| FaceColors { outer, holes });
        self.faces.insert(keep, merged);
        Some(Healed { keep, gone, gone_sides, shared })
    }

    /// Drop vertices nothing uses.
    pub fn gc(&mut self) {
        let mut used = BTreeSet::new();
        for e in self.edges.values() {
            used.insert(e.a);
            used.insert(e.b);
        }
        for f in self.faces.values() {
            used.extend(f.loops().flatten().copied());
        }
        self.vertices.retain(|k, _| used.contains(k));
    }

    pub fn group(&mut self, ids: &[Id], name: String) -> Result<Id> {
        // groups and placements go inside the new group as they are; loose
        // faces become its own geometry
        let (nest, loose): (Vec<Id>, Vec<Id>) = ids.iter().partition(|id| self.groups.contains_key(id) || self.instances.contains_key(id));
        // the new group is made inside the open one: it can't take that group (or one around it) in, or they'd hold each other
        if let Some(open) = self.ancestors(self.active_group).into_iter().find(|a| nest.contains(a)) {
            let name = self.groups.get(&open).map(|g| g.name.clone()).unwrap_or_default();
            bail!("{name} is the group you are working in (or one around it), so it can't be grouped into a new group inside itself: close it first (end_group)");
        }
        let faces = self.faces_of(&loose)?;
        let nested = nest.clone();
        let gid = self.new_id();
        self.groups.insert(gid, Group { name, parent: self.active_group, ..Default::default() });
        for id in nest {
            if let Some(g) = self.groups.get_mut(&id) {
                g.parent = Some(gid);
            } else if let Some(i) = self.instances.get_mut(&id) {
                i.parent = Some(gid);
            }
        }
        let inside: BTreeSet<Id> = faces.iter().copied().collect();
        let mut verts = BTreeSet::new();
        for f in &faces {
            let face = self.faces.get_mut(f).unwrap();
            face.group = Some(gid);
            verts.extend(face.loops().flatten().copied());
        }
        // a corner that faces outside the group also use can't belong to both: the
        // group gets its own copy (and its own copies of the edges between them)
        let shared: BTreeSet<Id> = self.faces.iter().filter(|(k, _)| !inside.contains(k)).flat_map(|(_, f)| f.loops().flatten().copied()).filter(|v| verts.contains(v)).collect();
        let mut remap: HashMap<Id, Id> = HashMap::new();
        for v in &shared {
            let p = self.vertices[v].p;
            let id = self.new_id();
            self.vertices.insert(id, Vertex { p, group: Some(gid) });
            remap.insert(*v, id);
        }
        if !remap.is_empty() {
            let outside_edges: BTreeSet<(Id, Id)> = self.faces.iter().filter(|(k, _)| !inside.contains(k)).flat_map(|(_, f)| f.loops().flat_map(|l| pairs(l).map(|(a, b)| (a.min(b), a.max(b))).collect::<Vec<_>>()).collect::<Vec<_>>()).collect();
            let used: Vec<(Id, Id)> = faces.iter().flat_map(|f| self.faces[f].loops().flat_map(|l| pairs(l).map(|(a, b)| (a.min(b), a.max(b))).collect::<Vec<_>>()).collect::<Vec<_>>()).collect();
            for f in &faces {
                let face = self.faces.get_mut(f).unwrap();
                for v in face.outer.iter_mut().chain(face.holes.iter_mut().flatten()) {
                    if let Some(n) = remap.get(v) {
                        *v = *n;
                    }
                }
            }
            // one lookup of the edges by their ends (a linear search per edge made this quadratic)
            let key = |a: Id, b: Id| (a.min(b), a.max(b));
            let mut by_ends: HashMap<(Id, Id), Id> = HashMap::new();
            for (k, e) in &self.edges {
                by_ends.entry(key(e.a, e.b)).or_insert(*k);
            }
            for (a, b) in used {
                let Some((eid, e)) = by_ends.get(&key(a, b)).and_then(|k| self.edges.get(k).map(|e| (*k, e.clone()))) else { continue };
                let (na, nb) = (remap.get(&e.a).copied().unwrap_or(e.a), remap.get(&e.b).copied().unwrap_or(e.b));
                if !by_ends.contains_key(&key(na, nb)) {
                    let id = self.new_id();
                    self.edges.insert(id, Edge { a: na, b: nb, group: Some(gid), ..e });
                    by_ends.insert(key(na, nb), id);
                }
                if !outside_edges.contains(&(a, b)) && (remap.contains_key(&e.a) || remap.contains_key(&e.b)) {
                    self.edges.remove(&eid);
                    if by_ends.get(&key(a, b)) == Some(&eid) {
                        by_ends.remove(&key(a, b));
                    }
                }
            }
            verts = verts.iter().map(|v| remap.get(v).copied().unwrap_or(*v)).collect();
        }
        for v in &verts {
            self.vertices.get_mut(v).unwrap().group = Some(gid);
        }
        if !remap.is_empty() {
            // dimensions whose geometry all went into the group follow the copies (see `Model::group_follow`)
            self.note_remap(false, || crate::anchors::Remap::Group { copies: remap.iter().map(|(a, b)| (*a, *b)).collect(), inside: verts.clone(), nested });
        }
        let originals: BTreeSet<Id> = remap.keys().copied().collect();
        for e in self.edges.values_mut() {
            if verts.contains(&e.a) && verts.contains(&e.b) && !originals.contains(&e.a) && !originals.contains(&e.b) {
                e.group = Some(gid);
            }
        }
        Ok(gid)
    }

    /// Duplicate a group, offset by `by`. Returns the new group id.
    pub fn copy_group(&mut self, gid: Id, by: DVec3, name: Option<String>) -> Result<Id> {
        self.check_room(self.copy_cost(&[gid]))?;
        let parent = self.groups.get(&gid).ok_or_else(|| anyhow!("{gid} is not a group"))?.parent;
        let mut index = CopyIndex::new(self);
        self.copy_group_into(gid, by, name, parent, &mut index)
    }

    /// Copy a group (and everything nested in it) into `parent`. Iterative (a deeply nested model can't overflow the
    /// stack) and cycle-safe, and it reads the model through `index` (built once per command) so copying many groups
    /// costs about what they hold, not the groups times the model.
    pub(crate) fn copy_group_into(&mut self, gid: Id, by: DVec3, name: Option<String>, parent: Option<Id>, index: &mut CopyIndex) -> Result<Id> {
        enum Todo {
            Enter { gid: Id, parent: Option<Id>, name: Option<String> },
            Finish { gid: Id, new: Id },
        }
        if !self.groups.contains_key(&gid) {
            bail!("{gid} is not a group");
        }
        let mut root = None;
        let mut seen: std::collections::HashSet<Id> = std::collections::HashSet::new();
        let mut todo = vec![Todo::Enter { gid, parent, name }];
        while let Some(t) = todo.pop() {
            self.check_deadline()?;
            match t {
                Todo::Enter { gid, parent, name } => {
                    if !seen.insert(gid) {
                        continue; // a loop (never in a checked model): each group is copied once
                    }
                    let Some(g) = self.groups.get(&gid).cloned() else { continue };
                    let new = self.new_id();
                    // a copied wall, stair, roof or column remembers its settings too, offset to where the copy lands
                    let recipe = g.recipe.clone().map(|mut r| {
                        r.frame = (glam::DMat4::from_translation(by) * glam::DMat4::from_cols_array(&r.frame)).to_cols_array();
                        r
                    });
                    let axes = g.axes.map(|[o, x, y]| [(DVec3::from(o) + by).to_array(), x, y]);
                    self.groups.insert(new, Group { name: name.unwrap_or_else(|| format!("{} copy", g.name)), tag: g.tag.clone(), hidden: false, parent, locked: false, recipe, axes, cut: g.cut.clone() });
                    if let Some(p) = parent {
                        index.kids.entry(p).or_default().push(new);
                    }
                    root.get_or_insert(new);
                    if let Some(mut c) = self.cages.get(&gid).cloned() {
                        for p in c.points.iter_mut() {
                            *p = (DVec3::from(*p) + by).to_array();
                        }
                        if let Some(s) = c.symmetry.as_mut() {
                            s.center += by[s.axis];
                        }
                        self.cages.insert(new, c);
                    }
                    // nested groups come first (in order), then this group's own placements and geometry
                    todo.push(Todo::Finish { gid, new });
                    let kids: Vec<Id> = index.kids.get(&gid).cloned().unwrap_or_default();
                    for &k in kids.iter().rev() {
                        if let Some(n) = self.groups.get(&k).map(|c| c.name.clone()) {
                            todo.push(Todo::Enter { gid: k, parent: Some(new), name: Some(n) });
                        }
                    }
                }
                Todo::Finish { gid, new } => self.copy_group_contents(gid, new, by, index),
            }
        }
        root.ok_or_else(|| anyhow!("{gid} is not a group"))
    }

    /// The placements, points, edges and faces that belong to group `gid`, copied into group `new`.
    fn copy_group_contents(&mut self, gid: Id, new: Id, by: DVec3, index: &CopyIndex) {
        let placed: Vec<crate::model::Instance> = index.instances.get(&gid).into_iter().flatten().filter_map(|k| self.instances.get(k)).cloned().collect();
        for mut i in placed {
            i.parent = Some(new);
            i.transform = glam::DMat4::from_translation(by) * i.transform;
            let id = self.new_id();
            self.instances.insert(id, i);
        }
        let mut map: HashMap<Id, Id> = HashMap::new();
        let verts: Vec<(Id, DVec3)> = index.vertices.get(&gid).into_iter().flatten().filter_map(|k| self.vertices.get(k).map(|v| (*k, v.p))).collect();
        for (k, p) in verts {
            let id = self.new_id();
            self.vertices.insert(id, Vertex { p: p + by, group: Some(new) });
            map.insert(k, id);
        }
        let edges: Vec<Edge> = index.edges.get(&gid).into_iter().flatten().filter_map(|k| self.edges.get(k)).cloned().collect();
        let mut curves: HashMap<Id, Id> = HashMap::new();
        for e in edges {
            // a copy's curves are its own
            let curve = e.curve.map(|c| *curves.entry(c).or_insert_with(|| self.new_id()));
            let id = self.new_id();
            self.edges.insert(id, Edge { a: map[&e.a], b: map[&e.b], group: Some(new), soft: e.soft, hidden: e.hidden, curve, draft: e.draft.clone(), seam: e.seam, knots: e.knots });
        }
        let faces: Vec<Face> = index.faces.get(&gid).into_iter().flatten().filter_map(|k| self.faces.get(k)).cloned().collect();
        for f in faces {
            let id = self.new_id();
            let face = Face {
                outer: f.outer.iter().map(|v| map[v]).collect(),
                holes: f.holes.iter().map(|h| h.iter().map(|v| map[v]).collect()).collect(),
                material: f.material.clone(),
                back_material: f.back_material.clone(),
                group: Some(new),
                hidden: f.hidden,
                tex: None,
                uv: f.uv.clone(),
                vcol: f.vcol.clone(),
                uv2: f.uv2.clone(),
            };
            self.faces.insert(id, face);
        }
    }

    pub fn begin_group(&mut self, name: String) -> Id {
        let gid = self.new_id();
        // inside an open group, the new one nests in it
        self.groups.insert(gid, Group { name, parent: self.active_group, ..Default::default() });
        self.active_group = Some(gid);
        gid
    }

    pub fn paint(&mut self, ids: &[Id], color: [f32; 3]) -> Result<String> {
        let name = self.color_material(color);
        for f in self.faces_of(ids)? {
            let face = self.faces.get_mut(&f).unwrap();
            face.material = Some(name.clone());
            face.tex = None;
        }
        Ok(name)
    }

    /// The plain-color material for `color` (made if it isn't there yet); its name.
    /// Material colours and finishes from a file brought into range (0..1), here and in component definitions: a
    /// file edited by hand or by another program may hold anything.
    /// Anything `clamp_colours` would change, here or in a definition at any depth.
    fn colours_out_of_range(&self) -> bool {
        let off = |x: f32| !(0.0..=1.0).contains(&x);
        self.materials.values().any(|m| m.color.iter().any(|c| off(*c)) || off(m.opacity) || m.roughness.is_some_and(off) || m.metalness.is_some_and(off) || m.emission.is_some_and(|e| !(0.0..=100.0).contains(&e)) || m.maps.as_ref().is_some_and(|k| !(0.0..=MAX_NORMAL_STRENGTH).contains(&k.normal_strength)))
            || self.tag_colors.values().any(|c| c.iter().any(|x| off(*x)))
            || self.definitions.values().any(|d| d.model.colours_out_of_range())
    }

    pub fn clamp_colours(&mut self) {
        let fix = |m: &mut Material| {
            for c in &mut m.color {
                *c = if c.is_nan() { 0.8 } else { c.clamp(0.0, 1.0) };
            }
            m.opacity = if m.opacity.is_nan() { 1.0 } else { m.opacity.clamp(0.0, 1.0) };
            for x in [&mut m.roughness, &mut m.metalness] {
                *x = x.filter(|v| !v.is_nan()).map(|v| v.clamp(0.0, 1.0));
            }
            m.emission = m.emission.filter(|v| !v.is_nan()).map(|v| v.clamp(0.0, 100.0));
            if let Some(k) = &mut m.maps {
                k.normal_strength = if k.normal_strength.is_nan() { 1.0 } else { k.normal_strength.clamp(0.0, MAX_NORMAL_STRENGTH) };
            }
        };
        self.materials.values_mut().for_each(fix);
        for c in self.tag_colors.values_mut() {
            *c = c.map(|x| if x.is_nan() { 0.8 } else { x.clamp(0.0, 1.0) });
        }
        for d in self.definitions.values_mut() {
            // only a definition (at any depth) that needs it is copied out of its shared Arc
            if d.model.colours_out_of_range() {
                std::sync::Arc::make_mut(&mut d.model).clamp_colours();
            }
        }
    }

    pub fn color_material(&mut self, color: [f32; 3]) -> String {
        let name = format!(
            "#{:02x}{:02x}{:02x}",
            (color[0].clamp(0.0, 1.0) * 255.0).round() as u8,
            (color[1].clamp(0.0, 1.0) * 255.0).round() as u8,
            (color[2].clamp(0.0, 1.0) * 255.0).round() as u8
        );
        self.materials.entry(name.clone()).or_insert(Material { color, texture: None, opacity: 1.0, ..Default::default() });
        name
    }

    /// Make faces see-through (`to` 0.05 to 1: solid): each wears its own material at that opacity, named "Oak (50%)" or
    /// "Oak (Gloss, 50%)", so nothing else painted with it changes. Returns the names.
    pub(crate) fn set_opacity(&mut self, faces: &[Id], to: f32) -> BTreeSet<String> {
        let to = to.clamp(0.05, 1.0);
        let mut made = BTreeSet::new();
        // what each material became: worked out once, not for every face that wears it
        let mut became: HashMap<Option<String>, Option<String>> = HashMap::new();
        for fid in faces {
            let base = self.faces.get(fid).and_then(|f| f.material.clone());
            if let Some(name) = became.get(&base) {
                if let (Some(name), Some(f)) = (name, self.faces.get_mut(fid)) {
                    f.material = Some(name.clone());
                }
                continue;
            }
            let full = base.as_deref().unwrap_or("Default");
            // what is in the brackets already: a finish's name, and an earlier opacity
            let (root, inside) = full.strip_suffix(')').and_then(|n| n.rsplit_once(" (")).unwrap_or((full, ""));
            let mut words: Vec<String> = inside.split(", ").filter(|w| !w.is_empty() && !w.strip_suffix('%').is_some_and(|n| n.parse::<u32>().is_ok())).map(String::from).collect();
            let named = |words: &[String]| if words.is_empty() { root.to_string() } else { format!("{root} ({})", words.join(", ")) };
            if base.is_none() && to >= 1.0 {
                became.insert(None, None);
                continue;
            }
            let mut mat = base.as_deref().and_then(|b| self.materials.get(b)).cloned().unwrap_or_else(|| Material { color: crate::scene::DEFAULT_COLOR, ..Default::default() });
            mat.opacity = to;
            // solid glass has to say so: without it, it would be clear again
            let still_clear = to >= 1.0 && (mat.solidity(&named(&words)) < 1.0 || self.materials.get(&named(&words)).is_some_and(|m| m.solidity(&named(&words)) < 1.0));
            if still_clear {
                mat.glass = Some(false);
            }
            if to < 1.0 || still_clear {
                words.push(format!("{}%", (to * 100.0).round()));
            }
            // (a different material may have the name already)
            let name = (1..).map(|i| if i == 1 { named(&words) } else { named(&words).replacen(root, &format!("{root} {i}"), 1) }).find(|n| self.materials.get(n).is_none_or(|m| *m == mat)).unwrap_or_else(|| named(&words));
            self.materials.entry(name.clone()).or_insert(mat);
            became.insert(base, Some(name.clone()));
            if let Some(f) = self.faces.get_mut(fid) {
                f.material = Some(name.clone());
            }
            made.insert(name);
        }
        made
    }

    /// Paint faces (or whole groups) with an existing material by name.
    pub fn paint_material(&mut self, ids: &[Id], name: &str) -> Result<()> {
        if !self.materials.contains_key(name) {
            bail!("no material {name}");
        }
        for f in self.faces_of(ids)? {
            let face = self.faces.get_mut(&f).unwrap();
            face.material = Some(name.to_string());
            face.tex = None;
        }
        Ok(())
    }

    /// Paint the backs of faces (or whole groups) with an existing material; `None` clears them back to the front's.
    pub fn paint_back_material(&mut self, ids: &[Id], name: Option<&str>) -> Result<()> {
        if let Some(n) = name {
            if !self.materials.contains_key(n) {
                bail!("no material {n}");
            }
        }
        for f in self.faces_of(ids)? {
            self.faces.get_mut(&f).unwrap().back_material = name.map(str::to_string);
        }
        Ok(())
    }

    /// The faces a Paint Bucket click reaches from the clicked faces `seeds`, in the seed's group.
    /// - `face` (or none): just the seeds.
    /// - `connected`: faces joined to a seed through shared edges that wear the seed's material; the spread stops
    ///   at a face with any other material (it is not crossed), and it crosses hard and soft edges alike.
    /// - `all`: every face in the group with the seed's material, joined or not.
    /// - `object`: faces with the seed's material anywhere on the connected mesh, crossing faces of other materials.
    ///
    /// Hidden faces are skipped. The result is in face-id order.
    pub fn paint_targets(&self, seeds: &[Id], scope: Option<&str>) -> Result<Vec<Id>> {
        let seeds = self.faces_of(seeds)?;
        let scope = scope.unwrap_or("face");
        if scope == "face" {
            return Ok(seeds);
        }
        if !matches!(scope, "connected" | "all" | "object") {
            bail!("unknown paint scope {scope} (face, connected, all or object)");
        }
        let mut out = BTreeSet::new();
        // faces next to each other through a shared edge, per group
        let mut by_edge: HashMap<(Option<Id>, Id, Id), Vec<Id>> = HashMap::new();
        if scope != "all" {
            for (&id, f) in self.faces.iter().filter(|(_, f)| !f.hidden) {
                for l in f.loops() {
                    for (a, b) in pairs(l) {
                        by_edge.entry((f.group, a.min(b), a.max(b))).or_default().push(id);
                    }
                }
            }
        }
        if scope == "all" {
            // every face of the seeds' groups that wears a seed's material: one pass, however many seeds
            let keys: std::collections::HashSet<(Option<Id>, Option<&str>)> = seeds.iter().map(|s| (self.faces[s].group, self.faces[s].material.as_deref())).collect();
            out.extend(self.faces.iter().filter(|(_, f)| !f.hidden && keys.contains(&(f.group, f.material.as_deref()))).map(|(&k, _)| k));
            return Ok(out.into_iter().collect());
        }
        if scope == "object" {
            // each connected piece is walked once, however many seeds (and materials) it holds; then every face of a
            // seed's piece that wears that seed's material is kept
            let mut piece: HashMap<Id, usize> = HashMap::new();
            let mut members: Vec<Vec<Id>> = Vec::new();
            let mut wanted: BTreeMap<usize, std::collections::HashSet<Option<&str>>> = BTreeMap::new();
            for &s in &seeds {
                let sf = &self.faces[&s];
                let mat = sf.material.as_deref();
                // a hidden seed is kept itself and reaches the pieces next to it
                let starts: Vec<Id> = if sf.hidden {
                    out.insert(s);
                    let mut next = Vec::new();
                    for l in sf.loops() {
                        for (a, b) in pairs(l) {
                            next.extend(by_edge.get(&(sf.group, a.min(b), a.max(b))).into_iter().flatten().copied());
                        }
                    }
                    next
                } else {
                    vec![s]
                };
                for start in starts {
                    let k = match piece.get(&start) {
                        Some(&k) => k,
                        None => {
                            let k = members.len();
                            let group = self.faces[&start].group;
                            piece.insert(start, k);
                            let mut all = vec![start];
                            let mut todo = vec![start];
                            while let Some(id) = todo.pop() {
                                for l in self.faces[&id].loops() {
                                    for (a, b) in pairs(l) {
                                        for &n in by_edge.get(&(group, a.min(b), a.max(b))).into_iter().flatten() {
                                            if let std::collections::hash_map::Entry::Vacant(v) = piece.entry(n) {
                                                v.insert(k);
                                                all.push(n);
                                                todo.push(n);
                                            }
                                        }
                                    }
                                }
                            }
                            members.push(all);
                            k
                        }
                    };
                    wanted.entry(k).or_default().insert(mat);
                }
            }
            for (k, mats) in &wanted {
                out.extend(members[*k].iter().copied().filter(|id| mats.contains(&self.faces[id].material.as_deref())));
            }
            return Ok(out.into_iter().collect());
        }
        for &s in &seeds {
            // a seed already reached from an earlier one gives the same faces again (the walk stays in its group, and
            // a face it kept wears the same material)
            if out.contains(&s) {
                continue;
            }
            let sf = &self.faces[&s];
            let (group, mat) = (sf.group, sf.material.clone());
            let mut seen: BTreeSet<Id> = BTreeSet::from([s]);
            let mut todo = vec![s];
            while let Some(id) = todo.pop() {
                for l in self.faces[&id].loops() {
                    for (a, b) in pairs(l) {
                        for &n in by_edge.get(&(group, a.min(b), a.max(b))).into_iter().flatten() {
                            if self.faces[&n].material == mat && seen.insert(n) {
                                todo.push(n);
                            }
                        }
                    }
                }
            }
            out.extend(seen.into_iter().filter(|id| self.faces[id].material == mat));
        }
        Ok(out.into_iter().collect())
    }

    /// Give `faces` the material `name`. With `through`, a picture material is laid across the faces that touch
    /// along an edge as one continuous sheet: the first face of each touching run gets the material's own
    /// placement, every neighbour's is that placement unfolded across the shared edge (same tile size, lined up
    /// on the edge, turned into the neighbour's plane). Plain colors and projected pictures just fill.
    pub fn apply_paint(&mut self, faces: &[Id], name: &str, through: bool) -> Result<()> {
        let tex = self.materials.get(name).ok_or_else(|| anyhow::anyhow!("no material {name}"))?.texture.clone();
        for f in faces {
            let face = self.faces.get_mut(f).ok_or_else(|| anyhow::anyhow!("{f} is not a face"))?;
            face.material = Some(name.to_string());
            face.tex = None;
        }
        if !through || tex.is_none_or(|t| t.project.is_some()) {
            return Ok(());
        }
        let set: BTreeSet<Id> = faces.iter().copied().collect();
        let mut by_edge: HashMap<(Option<Id>, Id, Id), Vec<Id>> = HashMap::new();
        for &id in &set {
            let f = &self.faces[&id];
            for l in f.loops() {
                for (a, b) in pairs(l) {
                    by_edge.entry((f.group, a.min(b), a.max(b))).or_default().push(id);
                }
            }
        }
        let mut placed: BTreeSet<Id> = BTreeSet::new();
        for &start in faces {
            if placed.contains(&start) {
                continue;
            }
            let n0 = self.normal(start);
            let (u, v) = geom::basis(n0);
            self.faces.get_mut(&start).unwrap().tex = Some(TexPlace { material: name.to_string(), u: u.into(), v: v.into(), origin: [0.0; 3] });
            placed.insert(start);
            let mut todo = vec![start];
            while let Some(a) = todo.pop() {
                let (fa, na) = (self.faces[&a].clone(), self.normal(a));
                let pa = fa.tex.clone().unwrap();
                for l in fa.loops() {
                    for (i, j) in pairs(l) {
                        let key = (fa.group, i.min(j), i.max(j));
                        for &b in by_edge.get(&key).into_iter().flatten() {
                            if placed.contains(&b) {
                                continue;
                            }
                            let nb = self.normal(b);
                            let (p0, p1) = (self.vertices[&i].p, self.vertices[&j].p);
                            let e = (p1 - p0).normalize_or_zero();
                            if e == DVec3::ZERO || nb == DVec3::ZERO {
                                continue;
                            }
                            let angle = na.cross(nb).dot(e).atan2(na.dot(nb));
                            let q = glam::DQuat::from_axis_angle(e, angle);
                            let place = TexPlace {
                                material: name.to_string(),
                                u: (q * DVec3::from(pa.u)).normalize().into(),
                                v: (q * DVec3::from(pa.v)).normalize().into(),
                                origin: (p0 + q * (DVec3::from(pa.origin) - p0)).into(),
                            };
                            self.faces.get_mut(&b).unwrap().tex = Some(place);
                            placed.insert(b);
                            todo.push(b);
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// How many faces use material `name`, in the model and in every component.
    pub fn material_uses(&self, name: &str) -> usize {
        self.faces.values().map(|f| (f.material.as_deref() == Some(name)) as usize + (f.back_material.as_deref() == Some(name)) as usize).sum::<usize>() + self.definitions.values().map(|d| d.model.material_uses(name)).sum::<usize>()
    }

    /// Take material `name` (and its picture) out of the model. Faces that use it (here and in components) go to
    /// `replace_with`, an existing material, or back to the plain default look. Returns how many faces were changed.
    pub fn remove_material(&mut self, name: &str, replace_with: Option<&str>) -> Result<usize> {
        if !self.materials.contains_key(name) && self.material_uses(name) == 0 && !self.definitions.values().any(|d| d.model.materials.contains_key(name)) {
            bail!("no material {name}");
        }
        if let Some(r) = replace_with {
            if r == name {
                bail!("a material can't replace itself");
            }
            if !self.materials.contains_key(r) {
                bail!("no material {r} to put in its place");
            }
        }
        fn go(m: &mut Model, name: &str, to: Option<&str>) -> usize {
            let mut n = 0;
            for f in m.faces.values_mut() {
                if f.material.as_deref() == Some(name) {
                    f.material = to.map(str::to_string);
                    n += 1;
                }
                if f.back_material.as_deref() == Some(name) {
                    f.back_material = to.map(str::to_string);
                    n += 1;
                }
            }
            m.materials.remove(name);
            for d in m.definitions.values_mut() {
                // look first: a shared component model is only copied if it uses the material
                if d.model.material_uses(name) > 0 || d.model.materials.contains_key(name) {
                    n += go(std::sync::Arc::make_mut(&mut d.model), name, to);
                }
            }
            n
        }
        Ok(go(self, name, replace_with))
    }

    /// Remove every material that no face uses (and no placement or component names in its `material` attribute).
    /// Returns the names removed, and about how many bytes of pictures went with them.
    pub fn purge_materials(&mut self) -> (Vec<String>, usize) {
        let named: BTreeSet<String> = {
            fn collect(m: &Model, out: &mut BTreeSet<String>) {
                for a in m.instances.values().map(|i| &i.attrs).chain(m.definitions.values().map(|d| &d.attrs)) {
                    for (k, v) in a {
                        if k.eq_ignore_ascii_case("material") {
                            out.insert(v.trim().to_string());
                        }
                    }
                }
                for d in m.definitions.values() {
                    collect(&d.model, out);
                }
            }
            let mut out = BTreeSet::new();
            collect(self, &mut out);
            out
        };
        let unused: Vec<String> = self.materials.keys().filter(|k| self.material_uses(k) == 0 && !named.contains(*k)).cloned().collect();
        let mut bytes = 0;
        for k in &unused {
            bytes += self.materials.get(k).and_then(|m| m.texture.as_ref()).map_or(0, |t| t.data.len());
            let _ = self.remove_material(k, None);
        }
        (unused, bytes)
    }

    /// A group and every group nested in it, at any depth.
    pub fn subtree(&self, gid: Id) -> BTreeSet<Id> {
        self.subtrees(&[gid])
    }

    /// Several groups and every group nested in any of them.
    pub fn subtrees(&self, roots: &[Id]) -> BTreeSet<Id> {
        // one pass over the groups to find each one's children, then a walk down: linear however deep the nesting goes
        let mut kids: HashMap<Id, Vec<Id>> = HashMap::new();
        for (&k, g) in &self.groups {
            if let Some(p) = g.parent {
                kids.entry(p).or_default().push(k);
            }
        }
        let mut out: BTreeSet<Id> = BTreeSet::new();
        let mut stack: Vec<Id> = Vec::new();
        for &r in roots {
            if out.insert(r) {
                stack.push(r);
            }
        }
        while let Some(x) = stack.pop() {
            for &k in kids.get(&x).into_iter().flatten() {
                if out.insert(k) {
                    stack.push(k);
                }
            }
        }
        out
    }

    /// Does any group sit inside itself (its parent chain comes back round)? One pass, no recursion.
    pub fn has_group_loop(&self) -> bool {
        self.group_depths().is_err()
    }

    /// How deep every group sits (a top-level group is level 1), in one pass over the groups and without recursion; or
    /// a group on a loop of parents (the group a walk up from it came back to).
    fn group_depths(&self) -> Result<HashMap<Id, u32>, Id> {
        // `ON_WALK` marks a group on the walk in progress
        const ON_WALK: u32 = u32::MAX;
        let mut depth: HashMap<Id, u32> = HashMap::with_capacity(self.groups.len());
        let mut walk: Vec<Id> = Vec::new();
        for &start in self.groups.keys() {
            if depth.contains_key(&start) {
                continue;
            }
            walk.clear();
            let mut cur = Some(start);
            let mut base = 0u32;
            while let Some(g) = cur {
                match depth.get(&g) {
                    Some(&ON_WALK) => return Err(g),
                    Some(&d) => {
                        base = d;
                        break;
                    }
                    None => {}
                }
                let Some(grp) = self.groups.get(&g) else { break };
                depth.insert(g, ON_WALK);
                walk.push(g);
                cur = grp.parent;
            }
            for (k, g) in walk.iter().rev().enumerate() {
                depth.insert(*g, base + 1 + k as u32);
            }
        }
        Ok(depth)
    }

    /// The deepest nesting of groups (0 when there are none), or `None` if some groups sit inside each other in a loop.
    pub fn group_nesting(&self) -> Option<u32> {
        self.group_depths().ok().map(|d| d.values().copied().max().unwrap_or(0))
    }

    /// Break every loop of groups by putting one group of each at the top level, and bring every group nested deeper than
    /// `MAX_GROUP_DEPTH` levels up to the limit (a group's own contents stay in it; only where it sits changes), in the
    /// model and inside every component. A file from outside may carry both; the program's own never do. One pass over
    /// the groups each, so a file of any size repairs in time proportional to its groups.
    pub fn repair_group_nesting(&mut self) -> GroupRepair {
        let mut out = GroupRepair::default();
        self.repair_group_nesting_into(&mut out, "");
        out
    }

    fn repair_group_nesting_into(&mut self, out: &mut GroupRepair, within: &str) {
        let label = |n: &str| if within.is_empty() { tidy_group_name(n) } else { format!("{} (in {})", tidy_group_name(n), tidy_group_name(within)) };
        // loops: one walk over all groups; the one cut on each loop is its lowest id (so the result doesn't depend on where the walk began)
        let mut state: HashMap<Id, (bool, usize)> = HashMap::with_capacity(self.groups.len()); // (finished, place on the walk)
        let mut walk: Vec<Id> = Vec::new();
        let mut cuts: Vec<Id> = Vec::new();
        let keys: Vec<Id> = self.groups.keys().copied().collect();
        for start in keys {
            if state.contains_key(&start) {
                continue;
            }
            walk.clear();
            let mut cur = Some(start);
            while let Some(g) = cur {
                match state.get(&g) {
                    Some((true, _)) => break,
                    Some((false, at)) => {
                        // the walk is back on itself: the loop is walk[at..]
                        if let Some(&cut) = walk[*at..].iter().min() {
                            cuts.push(cut);
                            if let Some(x) = self.groups.get_mut(&cut) {
                                x.parent = None;
                            }
                        }
                        break;
                    }
                    None => {}
                }
                let Some(grp) = self.groups.get(&g) else { break };
                state.insert(g, (false, walk.len()));
                walk.push(g);
                cur = grp.parent;
            }
            for g in &walk {
                state.insert(*g, (true, 0));
            }
        }
        cuts.sort_unstable();
        for g in &cuts {
            out.loops += 1;
            if out.loop_names.len() < GroupRepair::NAMED {
                out.loop_names.push(label(&self.groups[g].name));
            }
        }
        // depth: a group nested below the limit comes up to the limit's level
        if let Ok(depth) = self.group_depths() {
            let max = MAX_GROUP_DEPTH as u32;
            let mut deep: Vec<(u32, Id)> = depth.iter().filter(|(_, d)| **d >= max).map(|(g, d)| (*d, *g)).collect();
            if !deep.is_empty() {
                deep.sort_unstable();
                // where what sat in a group goes when its own level is gone: the nearest group above the limit
                let mut home: HashMap<Id, Option<Id>> = HashMap::new();
                let mut moved: Vec<Id> = Vec::new();
                for (d, g) in deep {
                    let parent = self.groups[&g].parent;
                    let up = parent.and_then(|p| home.get(&p).copied().unwrap_or(Some(p)));
                    home.insert(g, up);
                    if d > max {
                        self.groups.get_mut(&g).unwrap().parent = up;
                        moved.push(g);
                    }
                }
                for i in self.instances.values_mut() {
                    if let Some(p) = i.parent {
                        if depth.get(&p).is_some_and(|d| *d > max) {
                            i.parent = home.get(&p).copied().flatten();
                        }
                    }
                }
                moved.sort_unstable();
                out.too_deep += moved.len();
                for g in moved.iter().take(GroupRepair::NAMED.saturating_sub(out.deep_names.len())) {
                    out.deep_names.push(label(&self.groups[g].name));
                }
            }
        }
        for d in self.definitions.values_mut() {
            // look first: a shared component model is only copied if it needs the repair
            if d.model.needs_group_repair() {
                let name = d.name.clone();
                std::sync::Arc::make_mut(&mut d.model).repair_group_nesting_into(out, &name);
            }
        }
    }

    fn needs_group_repair(&self) -> bool {
        self.group_nesting().is_none_or(|d| d > MAX_GROUP_DEPTH as u32) || self.definitions.values().any(|d| d.model.needs_group_repair())
    }

    /// A group and the groups it sits inside, innermost first.
    pub fn ancestors(&self, gid: Option<Id>) -> Vec<Id> {
        let mut out = Vec::new();
        let mut cur = gid;
        while let Some(g) = cur {
            if out.contains(&g) || out.len() > MAX_GROUP_DEPTH {
                break; // a loop (shouldn't happen): stop rather than spin
            }
            out.push(g);
            cur = self.groups.get(&g).and_then(|x| x.parent);
        }
        out
    }

    /// Is this group, or anything it sits inside, locked, by its own lock or by its tag's? (Its name, if so.)
    pub fn locked_by(&self, gid: Option<Id>) -> Option<String> {
        self.ancestors(gid).into_iter().filter_map(|g| self.groups.get(&g)).find(|g| g.locked || self.tag_locked(&g.tag)).map(|g| g.name.clone())
    }

    /// The name of something locked anywhere in the model (a locked group, or a group or placement on a locked tag), for a
    /// command that changes the whole model at once.
    pub fn any_locked(&self) -> Option<String> {
        let group = self.groups.values().find(|g| g.locked || self.tag_locked(&g.tag)).map(|g| g.name.clone());
        group.or_else(|| self.instances.values().find(|i| self.tag_locked(&i.tag)).map(|i| i.name.clone()))
    }

    /// Is this tag locked? (No tag: no.)
    pub fn tag_locked(&self, tag: &Option<String>) -> bool {
        tag.as_ref().is_some_and(|t| self.locked_tags.contains(t))
    }

    /// Put groups and placements inside `parent` (None: top level).
    pub fn set_parent(&mut self, ids: &[Id], parent: Option<Id>) -> Result<()> {
        if let Some(p) = parent {
            if !self.groups.contains_key(&p) {
                bail!("{p} is not a group");
            }
        }
        for id in ids {
            if self.groups.contains_key(id) {
                if parent.is_some_and(|p| self.subtree(*id).contains(&p)) {
                    bail!("a group can't go inside itself");
                }
                self.groups.get_mut(id).unwrap().parent = parent;
            } else if let Some(i) = self.instances.get_mut(id) {
                i.parent = parent;
            } else {
                bail!("{id} is not a group or component");
            }
        }
        Ok(())
    }

    /// Dissolve a group: its geometry, groups and placements move up to
    /// the group it sat in.
    pub fn ungroup(&mut self, gid: Id) -> Result<()> {
        let g = self.groups.remove(&gid).ok_or_else(|| anyhow!("{gid} is not a group"))?;
        let up = g.parent;
        for f in self.faces.values_mut().filter(|f| f.group == Some(gid)) {
            f.group = up;
        }
        for e in self.edges.values_mut().filter(|e| e.group == Some(gid)) {
            e.group = up;
        }
        for v in self.vertices.values_mut().filter(|v| v.group == Some(gid)) {
            v.group = up;
        }
        for c in self.groups.values_mut().filter(|c| c.parent == Some(gid)) {
            c.parent = up;
        }
        for i in self.instances.values_mut().filter(|i| i.parent == Some(gid)) {
            i.parent = up;
        }
        if self.active_group == Some(gid) {
            self.active_group = up;
        }
        Ok(())
    }

    pub fn bounds(&self) -> Option<(DVec3, DVec3)> {
        let mut it = self.vertices.values().map(|v| v.p);
        let first = it.next()?;
        Some(it.fold((first, first), |(lo, hi), p| (lo.min(p), hi.max(p))))
    }
}

/// The most levels groups may be nested (a group in a group in a group ...). Real models stay in single digits (the
/// SketchUp and SketchCraft files kept for testing nest one level; a deeply organised house is a dozen); this is far above that, and
/// low enough that every walk over the tree, the program's and a plugin's, is cheap and none can run out of stack. A
/// model that goes past it is refused when made, and one opened from a file is brought up to it (`repair_group_nesting`).
pub const MAX_GROUP_DEPTH: usize = 256;

/// What `Model::repair_group_nesting` changed: groups that sat inside each other in a loop, and groups nested more than
/// `MAX_GROUP_DEPTH` levels deep. The names are the first few only.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct GroupRepair {
    pub loops: usize,
    pub too_deep: usize,
    pub loop_names: Vec<String>,
    pub deep_names: Vec<String>,
}

impl GroupRepair {
    /// How many group names a notice lists.
    pub const NAMED: usize = 5;

    pub fn is_empty(&self) -> bool {
        self.loops == 0 && self.too_deep == 0
    }

    /// The fields an `open` reply (and the notice the app shows) carries; nothing when there was nothing to repair.
    pub fn add_to(&self, reply: &mut serde_json::Value) {
        if self.loops > 0 {
            reply["group_loops_repaired"] = serde_json::json!(self.loops);
            reply["group_loop_names"] = serde_json::json!(self.loop_names);
        }
        if self.too_deep > 0 {
            reply["groups_flattened"] = serde_json::json!(self.too_deep);
            reply["groups_flattened_names"] = serde_json::json!(self.deep_names);
        }
    }

    /// The repair a reply carries (see `add_to`).
    pub fn from_reply(r: &serde_json::Value) -> GroupRepair {
        let names = |k: &str| r[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()).unwrap_or_default();
        GroupRepair { loops: r["group_loops_repaired"].as_u64().unwrap_or(0) as usize, too_deep: r["groups_flattened"].as_u64().unwrap_or(0) as usize, loop_names: names("group_loop_names"), deep_names: names("groups_flattened_names") }
    }

    /// What to tell the person, in plain English (the app shows its own translation of the same facts).
    pub fn notice(&self, what: &str) -> Option<String> {
        if self.is_empty() {
            return None;
        }
        let list = |n: usize, names: &[String]| {
            if names.is_empty() {
                String::new()
            } else if n > names.len() {
                format!(" ({} and {} more)", names.join(", "), n - names.len())
            } else {
                format!(" ({})", names.join(", "))
            }
        };
        let mut parts = Vec::new();
        if self.loops > 0 {
            let n = self.loops;
            parts.push(if n == 1 {
                format!("1 group{} that sat inside itself (a loop), which could have made copying fail; it was moved to the top level", list(n, &self.loop_names))
            } else {
                format!("{n} groups{} that sat inside each other in loops, which could have made copying fail; they were moved to the top level", list(n, &self.loop_names))
            });
        }
        if self.too_deep > 0 {
            let n = self.too_deep;
            parts.push(if n == 1 {
                format!("1 group{} that was nested more than {MAX_GROUP_DEPTH} levels deep; it was moved up to level {MAX_GROUP_DEPTH}", list(n, &self.deep_names))
            } else {
                format!("{n} groups{} that were nested more than {MAX_GROUP_DEPTH} levels deep; they were moved up to level {MAX_GROUP_DEPTH}", list(n, &self.deep_names))
            });
        }
        Some(format!("This {what} had {}. Nothing was lost; the file itself is unchanged until the model is saved.", parts.join(", and ")))
    }
}

/// A group's name as a notice shows it: one line, at most 40 characters.
fn tidy_group_name(n: &str) -> String {
    let one: String = n
        .chars()
        .map(|c| if c.is_control() || crate::text::is_odd_space(c) || matches!(c, '\u{2028}' | '\u{2029}') { ' ' } else { c })
        .filter(|c| !crate::text::is_format_char(*c) && !crate::text::is_invisible_filler(*c))
        .take(40)
        .collect();
    let one = one.trim();
    if one.is_empty() { "unnamed".to_string() } else { one.to_string() }
}

/// A model whose counter or any id is above this is refused on Open, Restore and insert (the program never writes one:
/// that is 4 billion ids; a file from outside might). The room left is more than any command can use.
pub const ID_LIMIT: Id = u32::MAX - 50_000_000;
/// What the panic says when the counter would pass the top of the id range (turned into a plain error reply).
pub const IDS_OUT: &str = "this model has used up its ids";

/// Free text (names, notes) a model may hold in total.
///
/// The size budget (`MAX_MODEL_BYTES`) is what bounds the whole model; this one stops text from using all of it. 64 MB
/// holds a model of a million named, tagged placements. An agent or a plugin gets a smaller share (`MAX_TEXT_BYTES_UNTRUSTED`:
/// it may not take the model's text past 2 MB), so the person's own naming, notes and colours always have room.
pub const MAX_TEXT_BYTES: usize = 64 << 20;
pub const MAX_TEXT_BYTES_UNTRUSTED: usize = 2 << 20;

fn attr_bytes(m: &BTreeMap<String, String>) -> usize {
    m.iter().map(|(k, v)| k.len() + v.len() + 8).sum()
}

/// What the text costs in the file: its bytes, plus what escaping adds (`"` and `\\` are written as two bytes; a control
/// character as two or six). Counted in one pass over the bytes, so the estimate never falls under the real size
/// whatever characters a string holds (non-ASCII is written as it is, so its length already counts).
pub fn jl(s: &str) -> usize {
    let b = s.as_bytes();
    let mut extra = 0usize;
    // 240 bytes at a time in byte-sized counters: the compiler turns this into vector instructions (a 300 MB picture in
    // a few tens of milliseconds, where counting with two passes and word-sized counters took 0.2 s)
    let mut chunks = b.chunks_exact(240);
    for chunk in &mut chunks {
        let (mut quoted, mut ctrl) = (0u8, 0u8);
        for &c in chunk {
            quoted += ((c == b'"') | (c == b'\\')) as u8;
            ctrl += (c < 0x20) as u8;
        }
        extra += quoted as usize + 5 * ctrl as usize;
    }
    for &c in chunks.remainder() {
        extra += ((c == b'"') | (c == b'\\')) as usize + 5 * (c < 0x20) as usize;
    }
    b.len() + extra
}

/// `attr_bytes` as the file holds it (escaping counted).
fn attr_json(m: &BTreeMap<String, String>) -> usize {
    m.iter().map(|(k, v)| jl(k) + jl(v) + 8).sum()
}

/// Bytes `serde_json` would write for a value (counted, never stored).
fn jsz<T: Serialize + ?Sized>(v: &T) -> usize {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
            self.0 += b.len();
            Ok(b.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut c = Count(0);
    serde_json::to_writer(&mut c, v).ok();
    c.0
}

/// Largest coordinate (meters) the model accepts anywhere.
pub const MAX_COORD: f64 = 1e9;

/// Every number of a point or direction is finite (no range check: see `sane3`).
pub fn finite3(v: &[f64; 3]) -> bool {
    v.iter().all(|x| x.is_finite())
}

/// A number the model can hold: finite and within `MAX_COORD`.
pub fn sane(v: f64) -> bool {
    v.is_finite() && v.abs() <= MAX_COORD
}

pub fn sane3(v: DVec3) -> bool {
    sane(v.x) && sane(v.y) && sane(v.z)
}

/// The most one command may add (copies of heavy groups), and the most a model may hold:
/// past these a model can't be saved, reloaded or drawn in reasonable time or memory.
///
/// Why 2 million: the whole model is written to one file on every change and read back by every
/// program that shares it. About 70 bytes of JSON per point, edge or face puts 2 million at around
/// 140 MB, which is about a second to save and a few to reload on an ordinary disk; the old 8 million
/// meant a 470 MB file, 4 s per command and 1.2 GB of memory (measured in the round-4 tests). Real
/// models are far below it (a 360,000-line site plan is under 1 million).
///
/// #71: raised from 2 million to 3 million. At about 70 bytes per entity 3 million is some 210 MB of JSON, still well
/// under the byte budget below (`MAX_MODEL_BYTES`, 512 MiB), which stays as the guard that counts everything
/// (textures, photos, text), so memory is still bounded whatever the count says. The count stays a hard number (not
/// derived from free memory) so a file opens the same on every machine. `nesting::MAX_EXPANDED` does not follow it up:
/// it is pinned at 4 million, so what the viewport may be asked to draw is unchanged.
pub const MAX_GROWTH: usize = 500_000;
pub const MAX_ENTITIES: usize = 3_000_000;
/// The most corners one face (its outer ring and holes) may have in a model that is opened or imported.
pub const MAX_FACE_CORNERS: usize = 100_000;
/// The most bulk data (textures, photos on views, scan points) a model may hold, and the most one command may add:
/// the person's (imports of photos or scans) and an agent's or a plugin's. The geometry limits above don't see these,
/// and every one of them is rewritten on each save, read by each program and copied into each backup.
///
/// The one limit that counts everything is the model's estimated file size (`size_estimate`: every string, map and
/// image is in it). The person's models may go up to `MAX_MODEL_BYTES`; the file of such a model is always under
/// `commands::MAX_OPEN_BYTES`, so a model the program wrote can be opened again. An agent or a plugin may add at most
/// `MAX_GROWTH_BYTES_UNTRUSTED` in one command and may not take a model past `MAX_MODEL_BYTES_UNTRUSTED` in all.
pub const MAX_MODEL_BYTES: usize = 512 << 20;
pub const MAX_MODEL_BYTES_UNTRUSTED: usize = 160 << 20;
pub const MAX_GROWTH_BYTES_UNTRUSTED: usize = 32 << 20;
/// The most keys one component or placement may carry in its Dynamic Component attributes.
pub const MAX_ATTRS: usize = 256;

thread_local! {
    /// what the command running on this thread may add (see `Engine::exec`)
    static GROWTH: std::cell::Cell<usize> = const { std::cell::Cell::new(MAX_GROWTH) };
}

/// Set how many points, edges and faces the command about to run may add in one go.
pub fn set_growth_limit(n: usize) {
    GROWTH.with(|g| g.set(n));
}

impl Model {
    /// Every number the model holds is finite and within `MAX_COORD`. A model
    /// that fails this can't be saved (NaN would be written as `null` and the
    /// file could never be opened again), so commands that produce one are
    /// undone.
    pub fn check_sane(&self) -> Result<()> {
        self.check_sane_with(true)
    }

    /// `check_sane`, with or without the limit on how much geometry the model holds (a model over it
    /// is opened for viewing and for deleting parts, never refused outright).
    pub fn check_sane_with(&self, count: bool) -> Result<()> {
        self.check_sane_inner(count, None)
    }

    /// `check_sane` for a caller that has just worked out the size estimate (a walk over every string and picture).
    pub fn check_sane_est(&self, estimate: usize) -> Result<()> {
        self.check_sane_inner(true, Some(estimate))
    }

    fn check_sane_inner(&self, count: bool, estimate: Option<usize>) -> Result<()> {
        let bad = |what: &str| -> Result<()> { bail!("that would put a non-finite or absurdly large number ({what}) in the model, so it was not done") };
        if self.next_id > ID_LIMIT || self.max_own_id() > ID_LIMIT {
            bail!("this model's ids are too close to the top of the range ({} is the most the program accepts), so it can't be used: a file edited by hand or damaged may do this; open an earlier copy", ID_LIMIT);
        }
        match self.group_nesting() {
            None => bail!("that would leave groups inside each other in a loop, so it was not done"),
            Some(d) if d > MAX_GROUP_DEPTH as u32 => bail!("that would nest groups more than {MAX_GROUP_DEPTH} levels deep, so it was not done"),
            Some(_) => {}
        }
        if !self.vertices.values().all(|v| sane3(v.p)) {
            return bad("a point");
        }
        if let Some((id, n)) = self.faces.iter().map(|(id, f)| (*id, f.outer.len() + f.holes.iter().map(Vec::len).sum::<usize>())).find(|&(_, n)| n > MAX_FACE_CORNERS) {
            bail!("face {id} has {n} corners, and SketchCraft works with faces of up to {MAX_FACE_CORNERS}: split it into smaller faces in the program that made it, so it was not done");
        }
        if let Some(id) = self.faces.iter().find(|(_, f)| !f.data_sane()).map(|(id, _)| *id) {
            return bad(&format!("the texture coordinates or vertex colours of face {id}"));
        }
        if !self.guides.iter().all(|g| sane3(g.p) && g.dir.is_none_or(sane3)) {
            return bad("a guide");
        }
        for a in &self.annotations {
            let ok = match a {
                Annotation::Dimension { a, b, offset, plane, gap, over, .. } => sane3(*a) && sane3(*b) && sane3(*offset) && plane.map_or(true, sane3) && [gap, over].iter().all(|v| v.map_or(true, |x| x.is_finite() && (0.0..=1e4).contains(&x))),
                Annotation::Text { at, leader, .. } => sane3(*at) && leader.is_none_or(sane3),
                Annotation::Swing { hinge, from, to, .. } => sane3(*hinge) && sane3(*from) && sane3(*to),
            };
            if !ok {
                return bad("an annotation");
            }
        }
        if !self.instances.values().all(|i| i.transform.to_cols_array().iter().all(|&x| sane(x))) {
            return bad("a placement");
        }
        // a colour or finish that isn't a number would be saved as null, and the file would not open again
        let fin = |x: f32| x.is_finite();
        let mat_ok = |m: &Material| m.color.iter().all(|&c| fin(c)) && fin(m.opacity) && m.roughness.is_none_or(fin) && m.metalness.is_none_or(fin) && m.emission.is_none_or(fin) && m.maps.as_ref().is_none_or(|k| fin(k.normal_strength));
        if !self.materials.values().all(mat_ok) || !self.definitions.values().all(|d| d.model.materials.values().all(mat_ok)) {
            return bad("a material's colour");
        }
        if !self.views.iter().all(|v| v.eye.iter().chain(v.target.iter()).all(|&x| sane(x)) && sane(v.fov)) {
            return bad("a view");
        }
        if !self.sections.iter().all(|s| s.origin.iter().chain(s.normal.iter()).all(|&x| sane(x))) {
            return bad("a section plane");
        }
        if let Some(ax) = &self.axes {
            if !ax.iter().flatten().all(|&x| sane(x)) {
                return bad("the axes");
            }
        }
        if !self.groups.values().filter_map(|g| g.axes.as_ref()).all(|ax| ax.iter().flatten().all(|&x| sane(x))) {
            return bad("a group's axes");
        }
        if !self.cages.values().all(|c| c.points.iter().flatten().all(|&x| sane(x))) {
            return bad("a cage");
        }
        if !self.sheets.values().all(|s| s.sane()) || !self.sheet_items.values().all(|i| i.sane()) || !self.title_blocks.values().all(|t| t.sane()) || !self.drafting.sane() {
            return bad("a number on a drawing sheet");
        }
        for c in self.clouds.values() {
            if !c.points.iter().all(|&x| sane(x as f64)) {
                return bad("a point cloud");
            }
        }
        for d in self.definitions.values() {
            d.model.check_sane_with(false)?;
        }
        if count && self.entity_count() > MAX_ENTITIES {
            bail!("the model has more than {MAX_ENTITIES} points, edges and faces ({}), so it can't be saved: delete parts of it until it is under the limit", self.entity_count());
        }
        let est = if count { estimate.unwrap_or_else(|| self.size_estimate()) } else { 0 };
        if count && est > MAX_MODEL_BYTES {
            bail!("the model would be about {} MB (names, notes, attributes, images and scans included), over the limit of {} MB, so that was not done", est >> 20, MAX_MODEL_BYTES >> 20);
        }
        if count && self.attrs_over() {
            bail!("a component or placement has more than {MAX_ATTRS} attributes, so that was not done");
        }
        if count && self.text_bytes() > MAX_TEXT_BYTES {
            bail!("the model's names, notes and attributes add up to more than {} MB ({}), so that was not done", MAX_TEXT_BYTES >> 20, self.text_use());
        }
        Ok(())
    }

    /// Take out any picture (a texture, a photo on a view; components' too) that is over the picture limits, which only a file from
    /// outside can hold: the person's window would decode it at whatever size it claims. The material keeps its color, the view its
    /// camera. Returns what was taken out, for the notice ("texture Brick: 30000 x 30000 pixels").
    pub fn vet_pictures(&mut self) {
        for what in self.drop_oversize_pictures() {
            crate::safety::note_skipped(&what, "over the picture limits, so the picture was left out of the model (the rest is as it was)");
        }
    }

    /// Bring the drawing sheets a file holds (paper sizes, tables, paper texts, hatch scales, hatch patterns) within
    /// what the commands make (see `drafting::clamp_to_limits`); a file within the limits is not touched. Sheets are
    /// the root model's, so components' models are not looked at. Returns what was changed (at most 20), for a notice.
    pub fn vet_sheets(&mut self) -> Vec<String> {
        let mut out = crate::drafting::clamp_to_limits(&mut self.sheets, &mut self.sheet_items, &mut self.drafting);
        if out.len() > 20 {
            let more = out.len() - 20;
            out.truncate(20);
            out.push(format!("and {more} more"));
        }
        out
    }

    /// Take out per-face data (texture coordinates, the second set, vertex colours, a painted-through placement) that
    /// holds something that isn't a number or is out of range, which only a damaged file can hold (one written with
    /// `null`s, say): those faces fall back to their material's own placement and colour, and the rest of the model
    /// opens as it was. Components' models too. A notice says how many faces lost it.
    pub fn vet_face_data(&mut self) {
        let n = self.drop_bad_face_data();
        if n > 0 {
            crate::safety::note_skipped(&format!("{n} face{}", if n == 1 { "" } else { "s" }), "held texture coordinates or vertex colours that weren't numbers (a damaged file), so those were left out; the faces keep their material");
        }
    }

    fn drop_bad_face_data(&mut self) -> usize {
        let mut n = 0;
        for f in self.faces.values_mut() {
            if f.data_sane() {
                continue;
            }
            n += 1;
            if f.uv.as_ref().is_some_and(|u| !u.sane()) {
                f.uv = None;
            }
            if f.uv2.as_ref().is_some_and(|u| !u.sane()) {
                f.uv2 = None;
            }
            if f.vcol.as_ref().is_some_and(|c| !c.sane()) {
                f.vcol = None;
            }
            if f.tex.as_ref().is_some_and(|t| !t.sane()) {
                f.tex = None;
            }
        }
        for d in self.definitions.values_mut() {
            if !d.model.face_data_sane() {
                n += std::sync::Arc::make_mut(&mut d.model).drop_bad_face_data();
            }
        }
        n
    }

    /// Every face's per-corner data is sane, components' too.
    fn face_data_sane(&self) -> bool {
        self.faces.values().all(Face::data_sane) && self.definitions.values().all(|d| d.model.face_data_sane())
    }

    fn drop_oversize_pictures(&mut self) -> Vec<String> {
        self.drop_oversize_pictures_at(0)
    }

    /// Whether this model, or a component inside it at any depth (up to `MAX_NEST`), holds a picture over the limits.
    fn has_oversize_picture(&self, depth: usize) -> bool {
        let bad = |d: &str| crate::safety::picture_too_big(d).is_some();
        self.materials.values().any(|m| m.texture.as_ref().is_some_and(|t| bad(&t.data)) || m.maps.as_ref().is_some_and(|k| [&k.roughness, &k.metalness, &k.normal].into_iter().flatten().any(|d| bad(d))))
            || self.views.iter().any(|v| v.photo.as_deref().is_some_and(bad))
            || (depth < crate::nesting::MAX_NEST && self.definitions.values().any(|d| d.model.has_oversize_picture(depth + 1)))
    }

    fn drop_oversize_pictures_at(&mut self, depth: usize) -> Vec<String> {
        let mut out = vec![];
        let bad = |d: &str| crate::safety::picture_too_big(d);
        for (k, m) in self.materials.iter_mut() {
            if let Some((w, h)) = m.texture.as_ref().and_then(|t| bad(&t.data)) {
                m.texture = None;
                out.push(format!("texture {k}: {w} x {h} pixels"));
            }
            if let Some(maps) = m.maps.as_mut() {
                for (what, slot) in maps.pictures_mut() {
                    if let Some((w, h)) = slot.as_deref().and_then(bad) {
                        *slot = None;
                        out.push(format!("{what} of {k}: {w} x {h} pixels"));
                    }
                }
            }
        }
        // a file from outside may hold an HDRI over the size a command takes (the renders read it with the same limits)
        if let Some(Err(e)) = self.hdri.as_ref().map(|h| crate::hdri::decode_data(&h.data).and_then(|b| crate::hdri::size(&b))) {
            self.hdri = None;
            out.push(format!("HDRI: {e}"));
        }
        for v in self.views.iter_mut() {
            if let Some((w, h)) = v.photo.as_deref().and_then(bad) {
                v.photo = None;
                out.push(format!("photo of view {}: {w} x {h} pixels", v.name));
            }
        }
        if depth < crate::nesting::MAX_NEST {
            for d in self.definitions.values_mut() {
                // look first: a shared component model is only copied if it holds a picture to take out, at any depth
                if d.model.has_oversize_picture(depth + 1) {
                    out.extend(std::sync::Arc::make_mut(&mut d.model).drop_oversize_pictures_at(depth + 1));
                }
            }
        }
        out.truncate(20);
        out
    }

    /// A component or placement carries more attributes than a command may give it (a file from outside can).
    pub fn attrs_over(&self) -> bool {
        self.definitions.values().any(|d| d.attrs.len() > MAX_ATTRS) || self.instances.values().any(|i| i.attrs.len() > MAX_ATTRS)
    }

    /// Over any of the limits a command may not take a model past (geometry, bytes, text, attributes): such a model is
    /// opened for looking at and cutting down, never refused (see `check_sane_with`).
    pub fn over_limits(&self) -> bool {
        self.entity_count() > MAX_ENTITIES || self.size_estimate() > MAX_MODEL_BYTES || self.text_bytes() > MAX_TEXT_BYTES || self.attrs_over()
    }

    /// What the text in the model is made of, for a message ("placements 7.9 MB, components 0.1 MB, everything else 0.2 MB").
    pub fn text_use(&self) -> String {
        let mb = |n: usize| format!("{:.1} MB", n as f64 / (1 << 20) as f64);
        let places: usize = self.instances.values().map(|i| i.name.len() + i.tag.as_ref().map_or(0, String::len) + attr_bytes(&i.attrs)).sum();
        let comps: usize = self.definitions.values().map(|d| d.name.len() + d.source.as_ref().map_or(0, String::len) + attr_bytes(&d.attrs) + d.model.text_bytes()).sum();
        let all = self.text_bytes();
        format!("placements {}, components {}, everything else {}", mb(places), mb(comps), mb(all.saturating_sub(places + comps)))
    }

    /// Bytes of names, notes and other free text the model holds (counted
    /// toward the undo budget and capped so they can't be used to exhaust memory).
    pub fn text_bytes(&self) -> usize {
        let notes: usize = self.annotations.iter().map(|a| if let Annotation::Text { text, .. } = a { text.len() } else { 0 }).sum();
        let views: usize = self.views.iter().map(|v| v.name.len() + v.sun.as_ref().map_or(0, |w| w.date.len() + w.time.len()) + v.active_tag.as_ref().map_or(0, String::len) + v.style.as_ref().map_or(0, |s| s.to_string().len()) + v.tags.as_ref().map_or(0, |t| t.keys().map(|k| k.len() + 8).sum())).sum();
        self.materials.keys().map(|k| k.len() + 16).sum::<usize>()
            + self.tags.keys().map(|k| k.len() + 16).sum::<usize>()
            + self.tag_colors.keys().map(|k| k.len() + 16).sum::<usize>()
            + self.groups.values().map(|g| g.name.len() + g.tag.as_ref().map_or(0, String::len)).sum::<usize>()
            + self.classes.values().map(String::len).sum::<usize>()
            + self.sections.iter().map(|s| s.name.len()).sum::<usize>()
            + self.clouds.values().map(|c| c.name.len()).sum::<usize>()
            + self.definitions.values().map(|d| d.name.len() + d.source.as_ref().map_or(0, String::len) + attr_bytes(&d.attrs) + d.model.text_bytes()).sum::<usize>()
            + self.instances.values().map(|i| i.name.len() + i.tag.as_ref().map_or(0, String::len) + attr_bytes(&i.attrs)).sum::<usize>()
            + self.timeline.clips.iter().map(|c| c.name.as_ref().map_or(0, String::len)).sum::<usize>()
            + self.environment.as_ref().map_or(0, String::len)
            + self.units.len()
            + self.sheets.values().map(|s| s.text_bytes()).sum::<usize>()
            + self.sheet_items.values().map(|i| i.text_bytes()).sum::<usize>()
            + self.title_blocks.values().map(|t| t.text_bytes()).sum::<usize>()
            + self.drafting.text_bytes()
            + self.photo_points.iter().map(|p| p.name.len() + p.marks.keys().map(|k| k.len() + 8).sum::<usize>()).sum::<usize>()
            + self.active_tag.as_ref().map_or(0, String::len)
            + self.sun_when.as_ref().map_or(0, |w| w.date.len() + w.time.len())
            + notes
            + views
    }

    /// About how big this model's file would be (what `serde_json` writes, a little over): every free string,
    /// map and image counted by its length, geometry by its count. It never serializes the model, so it costs a
    /// walk over the small collections and a count of the big ones (a few milliseconds at a million entities),
    /// which is why every command can afford it. The constants are on the high side of what the writer produces (a
    /// test compares them with real files), so the open limit has room over this limit.
    pub fn size_estimate(&self) -> usize {
        let faces: usize = self.faces.values().map(|f| 80 + 10 * f.outer.len() + f.holes.iter().map(|h| 10 * h.len() + 4).sum::<usize>() + f.material.as_ref().map_or(0, |m| jl(m) + 4) + f.back_material.as_ref().map_or(0, |m| jl(m) + 4) + f.data_estimate()).sum();
        let mats: usize = self.materials.iter().map(|(k, m)| jl(k) + 200 + m.texture.as_ref().map_or(0, |t| jl(&t.data) + 200) + m.maps.as_ref().map_or(0, |k| [&k.roughness, &k.metalness, &k.normal].into_iter().flatten().map(|d| jl(d) + 20).sum::<usize>())).sum();
        let clouds: usize = self.clouds.values().map(|c| jl(&c.name) + 128 + (4 * c.points.len() + c.colors.len()) * 4 / 3 + 8).sum();
        let views: usize = self.views.iter().map(|v| 320 + jl(&v.name) + v.photo.as_ref().map_or(0, |p| jl(p)) + v.style.as_ref().map_or(0, jsz) + v.tags.as_ref().map_or(0, |t| t.keys().map(|k| jl(k) + 12).sum()) + v.hidden.as_ref().map_or(0, |h| 12 * h.len()) + v.only.as_ref().map_or(0, |o| 12 * o.len()) + v.sun.as_ref().map_or(0, |w| jl(&w.date) + jl(&w.time) + 30) + v.active_tag.as_ref().map_or(0, |t| jl(t) + 20) + if v.axes.is_some() { 120 } else { 0 }).sum();
        let anns: usize = self.annotations.iter().map(|a| 260 + if let Annotation::Text { text, .. } = a { jl(text) } else { 0 }).sum();
        let groups: usize = self.groups.values().map(|g| 110 + jl(&g.name) + g.tag.as_ref().map_or(0, |t| jl(t))).sum();
        let insts: usize = self.instances.values().map(|i| 420 + jl(&i.name) + i.tag.as_ref().map_or(0, |t| jl(t)) + attr_json(&i.attrs)).sum();
        let defs: usize = self.definitions.values().map(|d| 160 + jl(&d.name) + d.source.as_ref().map_or(0, |t| jl(t)) + attr_json(&d.attrs) + d.model.size_estimate()).sum();
        let tags: usize = self.tags.keys().chain(self.tag_colors.keys()).chain(self.locked_tags.iter()).map(|k| jl(k) + 40).sum();
        let photo: usize = self.photo_points.iter().map(|p| 40 + jl(&p.name) + p.marks.keys().map(|k| jl(k) + 50).sum::<usize>()).sum();
        256 + self.vertices.len() * 120 + self.edges.len() * 80 + faces + mats + clouds + views + anns + groups + insts + defs + tags + photo
            + self.guides.len() * 150
            + self.cages.values().map(|c| 16 + jsz(c)).sum::<usize>()
            + self.photo_edges.len() * 16
            + self.photo_guides.len() * 12
            + jsz(&self.timeline)
            + jsz(&self.anim)
            + self.gltf_motion.as_ref().map_or(0, jsz)
            + self.classes.values().map(|c| jl(c) + 30).sum::<usize>()
            + self.sections.iter().map(|s| 280 + jl(&s.name)).sum::<usize>()
            + self.active_sections.len() * 12
            + self.shadows.len() * 40
            + self.sun_when.as_ref().map_or(0, |w| jl(&w.date) + jl(&w.time) + 30)
            + self.active_tag.as_ref().map_or(0, |t| jl(t) + 20)
            + self.environment.as_ref().map_or(0, |e| jl(e) + 20)
            + self.hdri.as_ref().map_or(0, |h| jl(&h.data) + 80)
            + jl(&self.units)
            + self.sheets.values().map(|s| 400 + 2 * s.text_bytes()).sum::<usize>()
            + self.sheet_items.values().map(|i| i.size_estimate()).sum::<usize>()
            + self.title_blocks.values().map(|t| 300 + 2 * t.text_bytes() + 60 * t.lines_mm.len() + 80 * t.fields.len()).sum::<usize>()
            + if self.drafting.is_empty() { 0 } else { 2 * self.drafting.text_bytes() + 400 * (self.drafting.tag_styles.len() + self.drafting.dim_styles.len() + self.drafting.text_styles.len() + self.drafting.line_types.len()) + 64 }
    }

    /// Things in the model that refer to something that isn't there, as short phrases ("edge 7", "material #ff0000"),
    /// sorted, at most `MAX_PROBLEMS`. `full` false: only what would make drawing or saving panic or fail (a point,
    /// a component definition that is missing); `full` true: also every group, material and other reference.
    pub fn broken_refs(&self, full: bool) -> Vec<String> {
        let root = Root { defs: self.definitions.keys().copied().collect(), materials: self.materials.keys().cloned().collect() };
        self.broken_refs_in(full, &root)
    }

    /// `broken_refs` for a model that is a component's own: its placements name definitions in the *root* model's
    /// table (`root`), not in its own (usually empty) one; a standalone file (a library part) has its own as well.
    fn broken_refs_in(&self, full: bool, root: &Root) -> Vec<String> {
        const MAX_PROBLEMS: usize = 50;
        let mut out: BTreeSet<String> = BTreeSet::new();
        let mut add = |s: String| {
            if out.len() < MAX_PROBLEMS {
                out.insert(s);
            }
        };
        let edge_keys: Option<std::collections::HashSet<(Id, Id)>> = full.then(|| self.edges.values().map(|e| (e.a.min(e.b), e.a.max(e.b))).collect());
        let group_ok = |g: &Option<Id>| g.is_none_or(|g| self.groups.contains_key(&g));
        for (id, v) in &self.vertices {
            if full && !group_ok(&v.group) {
                add(format!("point {id} (group)"));
            }
        }
        for (id, e) in &self.edges {
            if !self.vertices.contains_key(&e.a) || !self.vertices.contains_key(&e.b) {
                add(format!("edge {id}"));
            }
            if full && !group_ok(&e.group) {
                add(format!("edge {id} (group)"));
            }
        }
        for (id, f) in &self.faces {
            for l in f.loops() {
                if l.iter().any(|v| !self.vertices.contains_key(v)) {
                    add(format!("face {id}"));
                    continue;
                }
                if let Some(keys) = &edge_keys {
                    for i in 0..l.len() {
                        let (a, b) = (l[i], l[(i + 1) % l.len()]);
                        if !keys.contains(&(a.min(b), a.max(b))) {
                            add(format!("face {id}"));
                            break;
                        }
                    }
                }
            }
            if full {
                if !group_ok(&f.group) {
                    add(format!("face {id} (group)"));
                }
                if let Some(m) = f.material.as_ref().filter(|m| !self.materials.contains_key(*m) && !root.materials.contains(*m)) {
                    add(format!("material {m}"));
                }
            }
        }
        for (id, i) in &self.instances {
            if !self.definitions.contains_key(&i.def) && !root.defs.contains(&i.def) {
                add(format!("placement {id}"));
            }
            if full && !group_ok(&i.parent) {
                add(format!("placement {id} (group)"));
            }
        }
        if full {
            for (id, g) in &self.groups {
                if !group_ok(&g.parent) {
                    add(format!("group {id}"));
                }
            }
            if !group_ok(&self.active_group) {
                add("the group being edited".into());
            }
            for id in self.cages.keys() {
                if !self.groups.contains_key(id) {
                    add(format!("subdivision cage {id}"));
                }
            }
            for (id, s) in &self.sheets {
                if s.title_block.is_some_and(|t| !self.title_blocks.contains_key(&t)) {
                    add(format!("sheet {id} (title block)"));
                }
            }
            for (id, i) in &self.sheet_items {
                match i.sheet() {
                    Some(s) if self.sheets.contains_key(&s) => {}
                    _ => add(format!("sheet item {id}")),
                }
                if i.title_block().is_some_and(|t| !self.title_blocks.contains_key(&t)) {
                    add(format!("sheet item {id} (title block)"));
                }
            }
            for id in self.classes.keys() {
                if !self.groups.contains_key(id) && !self.instances.contains_key(id) {
                    add(format!("class of {id}"));
                }
            }
            let guide_ids: std::collections::HashSet<Id> = self.guides.iter().map(|g| g.id).collect();
            for id in &self.photo_guides {
                if !guide_ids.contains(id) {
                    add(format!("photo guide {id}"));
                }
            }
        }
        for (id, d) in &self.definitions {
            // a component is a model of its own: held to the same rules, down the whole tree
            for p in d.model.broken_refs_in(full, root).into_iter().take(MAX_PROBLEMS) {
                add(format!("component {id}: {p}"));
            }
        }
        out.into_iter().collect()
    }

    /// The highest id used anywhere in this model (not inside components: each has its own counter).
    fn max_own_id(&self) -> Id {
        let top = |m: Option<&Id>| m.copied().unwrap_or(0);
        let mut hi = top(self.vertices.keys().next_back()).max(top(self.edges.keys().next_back())).max(top(self.faces.keys().next_back())).max(top(self.groups.keys().next_back())).max(top(self.instances.keys().next_back())).max(top(self.definitions.keys().next_back())).max(top(self.clouds.keys().next_back())).max(top(self.cages.keys().next_back())).max(top(self.classes.keys().next_back())).max(top(self.sheets.keys().next_back())).max(top(self.sheet_items.keys().next_back())).max(top(self.title_blocks.keys().next_back()));
        hi = hi.max(self.sheets.values().filter_map(|s| s.title_block).max().unwrap_or(0)).max(self.sheet_items.values().map(|i| i.max_id()).max().unwrap_or(0));
        hi = hi.max(self.guides.iter().map(|g| g.id).max().unwrap_or(0)).max(self.annotations.iter().map(Annotation::id).max().unwrap_or(0)).max(self.sections.iter().map(|s| s.id).max().unwrap_or(0)).max(self.photo_guides.iter().copied().max().unwrap_or(0));
        hi = hi.max(self.edges.values().filter_map(|e| e.curve).max().unwrap_or(0)).max(self.active_group.unwrap_or(0)).max(self.active_sections.iter().copied().max().unwrap_or(0));
        hi
    }

    /// Is there any paper (sheets, items, title blocks, drafting styles) in this model or the models of its components?
    pub fn has_paper(&self) -> bool {
        !(self.sheets.is_empty() && self.sheet_items.is_empty() && self.title_blocks.is_empty() && self.drafting.is_empty()) || self.definitions.values().any(|d| d.model.has_paper())
    }

    /// Drop the drawing sheets, what is on them, the title blocks and the drafting styles (this model, and the models of its
    /// components): a model used as a part has no paper of its own.
    pub fn clear_paper(&mut self) {
        self.sheets.clear();
        self.sheet_items.clear();
        self.title_blocks.clear();
        self.drafting = Default::default();
        for d in self.definitions.values_mut() {
            // look first: a shared component model is only copied if it has paper to drop
            if d.model.has_paper() {
                std::sync::Arc::make_mut(&mut d.model).clear_paper();
            }
        }
    }

    /// Make every id counter in this model (and in every component) higher than any id in use, so that the next
    /// thing drawn can never take the id of something already there. A file written by another tool, edited by hand
    /// or damaged may carry a counter that is too low; the program's own files never do. Returns whether anything changed.
    pub fn repair_ids(&mut self) -> bool {
        let mut changed = false;
        let hi = self.max_own_id();
        if self.next_id < hi {
            self.next_id = hi;
            changed = true;
        }
        for d in self.definitions.values_mut() {
            // look first: a shared component model is only copied if it needs the repair
            if d.model.needs_id_repair() {
                changed |= std::sync::Arc::make_mut(&mut d.model).repair_ids();
            }
        }
        changed
    }

    fn needs_id_repair(&self) -> bool {
        self.next_id < self.max_own_id() || self.definitions.values().any(|d| d.model.needs_id_repair())
    }

    /// How much geometry the model holds (points, edges, faces and placements, with every
    /// component's own once). Copying and saving are bounded by this, not by how many ids
    /// a command names, since one id can stand for a whole subdivided model.
    pub fn entity_count(&self) -> usize {
        self.vertices.len() + self.edges.len() + self.faces.len() + self.instances.len() + self.definitions.values().map(|d| d.model.entity_count()).sum::<usize>()
    }

    /// What copying these faces, groups and placements once would add (see `entity_count`).
    pub fn copy_cost(&self, ids: &[Id]) -> usize {
        let mut cost = 0usize;
        let mut roots: Vec<Id> = Vec::new();
        for id in ids {
            if self.groups.contains_key(id) {
                roots.push(*id);
            } else if self.faces.contains_key(id) {
                cost += 1 + self.faces[id].loops().map(|l| l.len()).sum::<usize>();
            } else if self.instances.contains_key(id) {
                cost += 1;
            }
        }
        if !roots.is_empty() {
            // the groups' trees, together: one pass over the groups however many are named
            let trees = self.subtrees(&roots);
            let inside = |g: &Option<Id>| g.is_some_and(|g| trees.contains(&g));
            cost += self.vertices.values().filter(|v| inside(&v.group)).count() + self.edges.values().filter(|e| inside(&e.group)).count() + self.faces.values().filter(|f| inside(&f.group)).count() + self.instances.values().filter(|i| inside(&i.parent)).count();
        }
        cost
    }

    /// Refuse to grow past the limits: `adding` more entities in one go, or the model's total.
    pub fn check_room(&self, adding: usize) -> Result<()> {
        let per_command = GROWTH.with(|g| g.get());
        if adding > per_command || self.entity_count().saturating_add(adding) > MAX_ENTITIES {
            bail!("that would add about {adding} points, edges and faces to a model of {}; the limits are {per_command} at a time and {MAX_ENTITIES} in all, so it was not done", self.entity_count());
        }
        Ok(())
    }

    /// Nothing drawn yet (a fresh model): not worth a backup.
    pub fn is_blank(&self) -> bool {
        self.vertices.is_empty() && self.edges.is_empty() && self.faces.is_empty() && self.groups.is_empty() && self.instances.is_empty() && self.definitions.is_empty() && self.clouds.is_empty() && self.annotations.is_empty() && self.guides.is_empty() && self.views.is_empty() && self.materials.is_empty() && self.sheets.is_empty()
    }

    /// A rough size in bytes, for budgeting undo history (not exact; shared
    /// component geometry isn't counted, since undo steps share it).
    pub fn approx_bytes(&self) -> usize {
        // a picture counts for the room its text really takes (a string read from a file or a command has spare room at the end)
        let tex: usize = self.materials.values().map(|m| 64 + m.texture.as_ref().map_or(0, |t| t.data.capacity())).sum();
        let faces: usize = self.faces.values().map(|f| 96 + 4 * (f.outer.len() + f.holes.iter().map(Vec::len).sum::<usize>()) + f.data_bytes()).sum();
        // scenes: the photo, and the lists of what each hides or shows (copied into every undo step)
        let photos: usize = self.views.iter().map(|v| 160 + v.photo.as_ref().map_or(0, String::len) + 8 * (v.hidden.as_ref().map_or(0, Vec::len) + v.only.as_ref().map_or(0, Vec::len))).sum();
        let clouds: usize = self.clouds.values().map(|c| 64 + 4 * c.points.len() + c.colors.len()).sum();
        self.text_bytes() + clouds + self.vertices.len() * 64 + self.edges.len() * 72 + faces + self.groups.len() * 96 + self.instances.len() * 200 + self.definitions.len() * 128 + tex + photos + self.annotations.len() * 120 + self.guides.len() * 80 + self.sheets.len() * 160 + self.sheet_items.len() * 160
    }
}

/// What belongs to each group, worked out once per copy command (one pass over the model) so that copying many
/// groups doesn't search the whole model for each one.
#[derive(Default)]
pub(crate) struct CopyIndex {
    pub kids: HashMap<Id, Vec<Id>>,
    pub instances: HashMap<Id, Vec<Id>>,
    pub vertices: HashMap<Id, Vec<Id>>,
    pub edges: HashMap<Id, Vec<Id>>,
    pub faces: HashMap<Id, Vec<Id>>,
}

impl CopyIndex {
    pub fn new(m: &Model) -> Self {
        let mut ix = CopyIndex::default();
        for (&k, g) in &m.groups {
            if let Some(p) = g.parent {
                ix.kids.entry(p).or_default().push(k);
            }
        }
        for (&k, i) in &m.instances {
            if let Some(p) = i.parent {
                ix.instances.entry(p).or_default().push(k);
            }
        }
        for (&k, v) in &m.vertices {
            if let Some(g) = v.group {
                ix.vertices.entry(g).or_default().push(k);
            }
        }
        for (&k, e) in &m.edges {
            if let Some(g) = e.group {
                ix.edges.entry(g).or_default().push(k);
            }
        }
        for (&k, f) in &m.faces {
            if let Some(g) = f.group {
                ix.faces.entry(g).or_default().push(k);
            }
        }
        ix
    }
}

#[cfg(test)]
mod lookup_tests {
    use super::*;

    /// A small deterministic stream of numbers in 0..1.
    fn stream(seed: u64) -> impl FnMut() -> f64 {
        let mut s = seed;
        move || {
            s = s.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (s >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    #[test]
    fn the_lookup_finds_the_vertex_and_edge_a_full_scan_finds() {
        let mut m = Model::default();
        let mut r = stream(7);
        // points packed closer than the weld distance, in two groups and at large and small coordinates
        let place = |r: &mut dyn FnMut() -> f64, k: usize| {
            let base = [DVec3::ZERO, DVec3::splat(-3.0), DVec3::new(1e7, -2e6, 0.5)][k % 3];
            base + DVec3::new(r(), r(), r()) * 6e-6
        };
        let mut look = Lookup::default();
        for round in 0..4 {
            for k in 0..300 {
                let id = m.new_id();
                let p = place(&mut r, k);
                m.vertices.insert(id, Vertex { p, group: (k % 5 == 0).then_some(9) });
            }
            let ids: Vec<Id> = m.vertices.keys().copied().collect();
            for k in 0..200 {
                let (a, b) = (ids[(r() * ids.len() as f64) as usize], ids[(r() * ids.len() as f64) as usize]);
                let id = m.new_id();
                m.edges.insert(id, Edge { a, b, group: None, ..Default::default() });
                if k % 3 == 0 {
                    // the same ends again, and reversed
                    let id = m.new_id();
                    m.edges.insert(id, Edge { a: b, b: a, group: None, ..Default::default() });
                }
            }
            for k in 0..2000 {
                let p = place(&mut r, k);
                let group = (k % 4 == 0).then_some(9);
                let scan = m.vertices.iter().find(|(_, v)| v.group == group && v.p.distance(p) < WELD).map(|(&id, _)| id);
                assert_eq!(look.vertex(&m, p, group).unwrap(), scan, "round {round} point {k}");
                let (a, b) = (ids[(r() * ids.len() as f64) as usize], ids[(r() * ids.len() as f64) as usize]);
                assert_eq!(look.edge(&m, a, b), m.find_edge(a, b));
            }
            // edges from the stream's earlier picks are found too
            let some: Vec<(Id, Id)> = m.edges.values().map(|e| (e.a, e.b)).collect();
            for (a, b) in some {
                assert_eq!(look.edge(&m, b, a), m.find_edge(b, a));
            }
        }
    }

    /// `duplicate` of loose faces the plain way: a full scan for every corner and side.
    fn duplicate_by_scan(m: &mut Model, ids: &[Id], by: DVec3) {
        let mut map: HashMap<Id, Id> = HashMap::new();
        for fid in ids {
            let f = m.faces[fid].clone();
            let mut remap = |m: &mut Model, l: &[Id]| -> Vec<Id> {
                l.iter()
                    .map(|v| {
                        *map.entry(*v).or_insert_with(|| {
                            let p = m.p(*v) + by;
                            if by.length() < WELD {
                                let id = m.new_id();
                                m.vertices.insert(id, Vertex { p, group: f.group });
                                id
                            } else {
                                m.vertex_in(p, f.group)
                            }
                        })
                    })
                    .collect()
            };
            let outer = remap(m, &f.outer);
            let holes = f.holes.iter().map(|h| remap(m, h)).collect();
            m.insert_face(Face { outer, holes, ..f.clone() });
        }
    }

    fn tables(m: &Model) -> String {
        serde_json::to_string(&(&m.vertices, &m.edges, &m.faces)).unwrap()
    }

    #[test]
    fn copies_through_the_lookup_match_copies_by_full_scan() {
        let mut r = stream(11);
        for seed in 0..40 {
            let mut a = Model::default();
            // a few unit squares side by side, some in a group, each piled a few times in place
            let mut faces = Vec::new();
            for k in 0..4 {
                let group = (k % 3 == 2).then_some(5);
                let x = k as f64 + [0.0, 1e9 - 7.0, -12345.678][seed % 3];
                let c = [DVec3::new(x, 0.0, 0.0), DVec3::new(x + 1.0, 0.0, 0.0), DVec3::new(x + 1.0, 1.0, 0.0), DVec3::new(x, 1.0, 0.0)];
                let outer = c.iter().map(|p| a.vertex_in(*p, group)).collect();
                faces.push(a.insert_face(Face { outer, group, ..Default::default() }));
            }
            let mut b = a.clone();
            for step in 0..5 {
                let pick: Vec<Id> = faces.iter().copied().filter(|_| r() < 0.7).collect();
                let noise = [0.0, 1e-9, 0.999e-6, 1.001e-6, 1.5e-6, 3.999e-6, 4.001e-6][(r() * 7.0) as usize];
                let by = match step % 3 {
                    0 => DVec3::new(noise, 0.0, 0.0),
                    1 => DVec3::new(1.0 + noise, -noise, 0.0),
                    _ => DVec3::new(-noise, 1.0, noise),
                };
                let count = if step == 4 { 3 } else { 1 };
                let new = if count > 1 { a.array(&pick, by, count).unwrap() } else { a.duplicate(&pick, by).unwrap() };
                let before: BTreeSet<Id> = b.faces.keys().copied().collect();
                for k in 1..=count {
                    duplicate_by_scan(&mut b, &pick, by * k as f64);
                }
                assert_eq!(tables(&a), tables(&b), "seed {seed} step {step} by {by}");
                assert_eq!(new, b.faces.keys().copied().filter(|f| !before.contains(f)).collect::<Vec<_>>());
                faces.extend(new);
            }
        }
    }
}

/// Colours and finishes as they are read from any file (a saved model, a backup, the undo history, a library
/// component), brought into range on the way in: a file edited by hand or by another program may hold anything,
/// and a number that isn't one would be saved as `null` and the file would not open again.
mod unit_range {
    use serde::{Deserialize, Deserializer};
    use std::collections::BTreeMap;

    fn unit(x: f32, or: f32) -> f32 {
        if x.is_nan() {
            or
        } else {
            x.clamp(0.0, 1.0)
        }
    }
    pub fn colour<'de, D: Deserializer<'de>>(d: D) -> Result<[f32; 3], D::Error> {
        let c = <[f32; 3]>::deserialize(d)?;
        Ok(c.map(|x| unit(x, 0.8)))
    }
    pub fn colours<'de, D: Deserializer<'de>>(d: D) -> Result<BTreeMap<String, [f32; 3]>, D::Error> {
        let m = BTreeMap::<String, [f32; 3]>::deserialize(d)?;
        Ok(m.into_iter().map(|(k, c)| (k, c.map(|x| unit(x, 0.8)))).collect())
    }
    pub fn opacity<'de, D: Deserializer<'de>>(d: D) -> Result<f32, D::Error> {
        Ok(unit(f32::deserialize(d)?, 1.0))
    }
    pub fn optional<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f32>, D::Error> {
        Ok(Option::<f32>::deserialize(d)?.filter(|x| !x.is_nan()).map(|x| x.clamp(0.0, 1.0)))
    }
    pub fn normal_strength<'de, D: Deserializer<'de>>(d: D) -> Result<f32, D::Error> {
        let x = f32::deserialize(d)?;
        Ok(if x.is_nan() { 1.0 } else { x.clamp(0.0, super::MAX_NORMAL_STRENGTH) })
    }
    pub fn rotation<'de, D: Deserializer<'de>>(d: D) -> Result<f32, D::Error> {
        let x = f32::deserialize(d)?;
        Ok(if x.is_finite() { x.rem_euclid(360.0) } else { 0.0 })
    }
    pub fn hdri_strength<'de, D: Deserializer<'de>>(d: D) -> Result<f32, D::Error> {
        let x = f32::deserialize(d)?;
        Ok(if x.is_nan() { 1.0 } else { x.clamp(0.0, crate::hdri::MAX_STRENGTH) })
    }
    pub fn emission<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f32>, D::Error> {
        Ok(Option::<f32>::deserialize(d)?.filter(|x| !x.is_nan()).map(|x| x.clamp(0.0, 100.0)))
    }
}

/// Drawing axes from an origin, a red direction and a green one (made square to red), or why not.
pub fn axes_frame(o: [f64; 3], x: [f64; 3], y: [f64; 3]) -> anyhow::Result<[[f64; 3]; 3]> {
    let x = glam::DVec3::from(x).normalize_or_zero();
    let y = glam::DVec3::from(y);
    let y = (y - x * y.dot(x)).normalize_or_zero();
    if !finite3(&o) || !x.is_finite() || !y.is_finite() || x == glam::DVec3::ZERO || y == glam::DVec3::ZERO {
        anyhow::bail!("the red and green directions need to be different");
    }
    Ok([o, x.to_array(), y.to_array()])
}

/// Axes carried by `t` (a move, turn or scale of what they belong to); None if `t` flattens them.
pub fn axes_through(t: glam::DMat4, [o, x, y]: [[f64; 3]; 3]) -> Option<[[f64; 3]; 3]> {
    let o = t.transform_point3(glam::DVec3::from(o));
    axes_frame(o.to_array(), t.transform_vector3(glam::DVec3::from(x)).to_array(), t.transform_vector3(glam::DVec3::from(y)).to_array()).ok()
}

impl Model {
    /// Axes lying on face `f`: red along its longest outer edge (from that edge's start), blue out of the face.
    pub fn face_axes(&self, f: Id) -> anyhow::Result<[[f64; 3]; 3]> {
        let Some(face) = self.faces.get(&f) else { anyhow::bail!("{f} is not a face") };
        let pts: Vec<DVec3> = face.outer.iter().filter_map(|v| self.vertices.get(v)).map(|v| v.p).collect();
        let n = crate::geom::newell(&pts);
        let mut best: Option<(f64, DVec3, DVec3)> = None;
        for i in 0..pts.len() {
            let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
            let l = a.distance(b);
            if best.is_none_or(|(bl, ..)| l > bl + 1e-9) {
                best = Some((l, a, b));
            }
        }
        let Some((l, a, b)) = best.filter(|(l, ..)| *l > 1e-9) else { anyhow::bail!("face {f} has no edge to line the axes up with") };
        let _ = l;
        let x = (b - a).normalize();
        if n.length_squared() < 1e-18 {
            anyhow::bail!("face {f} isn't flat enough to line the axes up with");
        }
        let y = n.normalize().cross(x);
        axes_frame(a.to_array(), x.to_array(), y.to_array())
    }

    /// The drawing axes in force where new geometry goes: the nearest open group (or one it sits in) that has
    /// its own, else the model's. None: the model's own (the world).
    pub fn axes_here(&self) -> Option<[[f64; 3]; 3]> {
        let mut g = self.active_group;
        let mut steps = 0;
        while let Some(id) = g {
            let Some(gr) = self.groups.get(&id) else { break };
            if gr.axes.is_some() {
                return gr.axes;
            }
            g = gr.parent;
            steps += 1;
            if steps > MAX_GROUP_DEPTH {
                break;
            }
        }
        self.axes
    }
}

/// One connected piece of a group's faces (see `Model::solid_pieces`).
struct Piece {
    group: Option<Id>,
    points: HashSet<Id>,
    closed: bool,
}

/// `Model::active_sections` on disk: one plane is written as the bare id the single-plane format always had, several
/// as a list; reading takes null, an id or a list.
mod active_sections_serde {
    use super::Id;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Saved {
        One(Id),
        Many(Vec<Id>),
        None,
    }

    pub fn serialize<S: Serializer>(v: &[Id], s: S) -> Result<S::Ok, S::Error> {
        match v {
            [one] => one.serialize(s),
            many => many.serialize(s),
        }
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<Id>, D::Error> {
        let mut ids = match Option::<Saved>::deserialize(d)?.unwrap_or(Saved::None) {
            Saved::One(id) => vec![id],
            Saved::Many(v) => v,
            Saved::None => Vec::new(),
        };
        let mut seen = std::collections::BTreeSet::new();
        ids.retain(|id| seen.insert(*id));
        Ok(ids)
    }
}
