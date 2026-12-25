//! The command set: one enum variant per command, with its JSON shape (`{"cmd":"rect",...}`).

use super::{CageOp, KnownLength};
use crate::model::Id;
use crate::render::{CameraSpec, RenderOpts};
use serde::Deserialize;
use serde_json::Value;

/// One of the viewer's files, handed over with `export_web` (as `data`, which commands may carry at length).
#[derive(Debug, Clone, Deserialize)]
pub struct WebAsset {
    pub name: String,
    pub data: String,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Command {
    /// Start an empty model.
    /// A blank model; `figure` places a scale figure ("person" or "beaver") at the origin.
    New {
        #[serde(default)]
        figure: Option<String>,
    },
    /// Axis-aligned rectangle between two opposite corners (one coordinate must match).
    Rect { from: [f64; 3], to: [f64; 3] },
    /// Planar polygon through the points (a building footprint, a gable end...).
    Polygon { points: Vec<[f64; 3]> },
    /// Many planar polygons in one command (a map's roads, a terrain's pieces): `items`, each a list of points. Answers
    /// `faces` in the same order, null for one that couldn't be made (too few points, not flat, no area), and how many
    /// `failed`. At most 20,000. With `exact`, each is made as given: its winding kept (a flat face looking down stays
    /// looking down, so a closed shell built from outward-wound faces stays whole) and never cut into a coplanar face
    /// beside it, so it is for building a complete shell in one go.
    Polygons {
        items: Vec<Vec<[f64; 3]>>,
        #[serde(default)]
        exact: bool,
    },
    /// Connected lines; if the last point closes the loop, a face is made.
    Line { points: Vec<[f64; 3]> },
    /// Run an OpenSCAD script (the Scripts pane's third language, #815): parse and evaluate `source`, then build the
    /// solid it makes in the active group. `overrides` sets top-level parameters (what the Scripts sliders/fields, or a
    /// saved plugin's form, choose). Answers `group` (the new group's id) and any `echo` lines. Same sandbox as the other
    /// script languages: no files, no network, bounded work.
    Scad {
        source: String,
        #[serde(default)]
        overrides: serde_json::Map<String, Value>,
    },
    /// Circle (or regular polygon with few `segments`) as a face.
    Circle {
        center: [f64; 3],
        radius: f64,
        #[serde(default = "up")]
        normal: [f64; 3],
        #[serde(default = "circle_segments")]
        segments: usize,
    },
    /// A ring (torus) as a closed solid group: `major` (center to the middle of the tube) and `minor` (the tube's
    /// radius) around `normal`, `segments` around the ring and `tube_segments` around the tube. A `sweep` under 360
    /// degrees makes a partial ring (a handle, an arch) closed with flat end caps.
    Torus {
        center: [f64; 3],
        major: f64,
        minor: f64,
        #[serde(default = "up")]
        normal: [f64; 3],
        #[serde(default = "torus_segments")]
        segments: usize,
        #[serde(default = "torus_tube_segments")]
        tube_segments: usize,
        #[serde(default = "torus_sweep")]
        sweep: f64,
    },
    /// Arc as edges, from `start` to `end`, bowing out by `bulge` meters.
    Arc {
        start: [f64; 3],
        end: [f64; 3],
        bulge: f64,
        #[serde(default = "up")]
        normal: [f64; 3],
        #[serde(default = "arc_segments")]
        segments: usize,
    },
    /// A smooth curve THROUGH the points (centripetal Catmull-Rom), as one chain of edges like an arc; `segments` pieces
    /// between each two points. `closed` joins the last point to the first (a flat loop makes a face).
    Spline {
        points: Vec<[f64; 3]>,
        #[serde(default)]
        closed: bool,
        #[serde(default = "arc_segments")]
        segments: usize,
    },
    /// Chained cubic Bezier curves, as one chain of edges: `points` are anchor, handle, handle, anchor (then handle,
    /// handle, anchor for each next piece), so 4, 7, 10... points. `segments` pieces per cubic. `closed`: the last
    /// anchor is the first.
    Bezier {
        points: Vec<[f64; 3]>,
        #[serde(default)]
        closed: bool,
        #[serde(default = "bezier_segments")]
        segments: usize,
    },
    /// The points a curve goes through, and how many edges it has from one to the next. `edge`: any edge of it. `drawn` is
    /// false for an arc, a circle or welded lines: those points are worked out, and draw the same shape.
    CurvePoints { edge: Id },
    /// Draw the curve `edge` belongs to through these points instead (all of them, in order): move, add or leave out some
    /// of what `curve_points` gave. What is joined to the curve follows, and the faces it bounds stay. `segments`: edges
    /// from one point to the next (as it was). `corners`: true for each point that is a sharp corner; the curve is
    /// straight from one corner to the next (left out: the corners it had).
    CurveEdit {
        edge: Id,
        points: Vec<[f64; 3]>,
        #[serde(default)]
        corners: Option<Vec<bool>>,
        #[serde(default)]
        segments: Option<usize>,
    },
    /// Close every closed loop of loose lines with a face (lines that cross or meet are cut there first). A loop inside
    /// another becomes a hole in it. `ids`: lines, or groups to take loose lines from (none: all loose lines).
    /// `open_holes`: leave the region inside a hole empty too. Skips loops that are not flat. One undo step.
    MakeFaces {
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default)]
        open_holes: bool,
    },
    /// Move points to one height `z` (meters): the ends of the given lines, the corners of the given faces, every point
    /// of the given groups (none: everything not locked). Points that land together are joined, collapsed lines and
    /// faces are dropped. One undo step.
    Flatten {
        #[serde(default)]
        ids: Vec<Id>,
        z: f64,
    },
    /// Offset a face's outline: + inward (new face inside), - outward (ring).
    Offset { face: Id, distance: f64 },
    /// Sweep a profile face along a path: `points`, `edges`, or `around` a face's outline (Follow Me, "sweep").
    /// `align`: first move the profile to the path's nearer end, square to it (it needn't touch the path).
    FollowMe {
        face: Id,
        #[serde(default)]
        align: bool,
        #[serde(default)]
        points: Option<Vec<[f64; 3]>>,
        #[serde(default)]
        edges: Option<Vec<Id>>,
        #[serde(default)]
        around: Option<Id>,
    },
    /// Loft: a surface through two or more profiles, optionally along rails; with `group`, change a loft and rebuild it (see `loft`).
    Loft(crate::loft::LoftReq),
    /// Pull a face out (positive) or push it in (negative) along its normal.
    /// `toward`: pull that way whichever way the face happens to look
    /// (a new rectangle on the ground can face up or down).
    #[serde(alias = "push_pull")]
    Pushpull {
        face: Id,
        distance: f64,
        #[serde(default)]
        toward: Option<[f64; 3]>,
    },
    /// Move faces, edges, vertices or whole groups.
    Move {
        ids: Vec<Id>,
        #[serde(default)]
        by: Option<[f64; 3]>,
        #[serde(default)]
        to: Option<crate::transform::Place>,
    },
    /// Rotate around `center` about `axis` (default: vertical), in degrees.
    Rotate {
        ids: Vec<Id>,
        center: [f64; 3],
        #[serde(default = "up")]
        axis: [f64; 3],
        angle: f64,
        /// leave `ids` where they are and make this many copies instead, the k-th turned k × `angle` (a radial array,
        /// at most 360, one undo step)
        #[serde(default)]
        copies: usize,
    },
    /// Scale from `center`: one number for uniform, or [x, y, z].
    Scale {
        ids: Vec<Id>,
        #[serde(default)]
        center: Option<[f64; 3]>,
        #[serde(default)]
        factor: Option<Factor>,
        #[serde(default)]
        to: Option<crate::transform::Size>,
        #[serde(default)]
        local: bool,
        #[serde(default)]
        keep_contact: bool,
    },
    /// Copy faces, groups or components, offset by `by`.
    Duplicate { ids: Vec<Id>, by: [f64; 3] },
    /// `count` more copies spaced `by` apart (a row of houses, a fence).
    Array { ids: Vec<Id>, by: [f64; 3], count: usize },
    Delete { ids: Vec<Id> },
    /// Flip faces (or every face in a group).
    Reverse { ids: Vec<Id> },
    /// Color faces (or every face in a group), 0..1 RGB.
    Paint {
        ids: Vec<Id>,
        #[serde(default)]
        color: Option<[f32; 3]>,
        /// a material by name (an image material from `texture`)
        #[serde(default)]
        material: Option<String>,
        /// how far from the given faces the paint spreads: "face" (default), "connected" (touching faces with the
        /// same material, stopping at any other), "all" (every face in the group with that material) or "object"
        /// (faces with that material anywhere on the connected mesh)
        #[serde(default)]
        scope: Option<String>,
        /// lay a picture material across touching painted faces as one continuous sheet (always on for
        /// "connected" and "object")
        #[serde(default)]
        through: bool,
        /// paint the faces' backs instead of their fronts (the "face" scope only); with no color or material, clears them
        #[serde(default)]
        back: bool,
    },
    /// Create or update an image material. `data` is a data: URL; `width` and
    /// `height` are meters per tile; `project` [x,y,z] projects it along a
    /// direction (null turns projection off); `color` is its average color.
    Texture {
        name: String,
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        width: Option<f64>,
        #[serde(default)]
        height: Option<f64>,
        #[serde(default)]
        color: Option<[f32; 3]>,
        #[serde(default)]
        project: Option<Option<[f64; 3]>>,
        #[serde(default)]
        origin: Option<[f64; 3]>,
    },
    /// New geometry goes into a fresh group until end_group.
    BeginGroup { #[serde(default)] name: Option<String> },
    EndGroup,
    /// Wrap existing faces into a group.
    Group { ids: Vec<Id>, #[serde(default)] name: Option<String> },
    /// List faces, optionally only one group's, or only those facing a direction.
    Faces {
        #[serde(default)]
        group: Option<Id>,
        #[serde(default)]
        facing: Option<[f64; 3]>,
        /// also give each face's outline (`outer`) and hole outlines (`inner`) as points in meters
        #[serde(default)]
        outlines: bool,
        /// also list the edges (`group`'s, or all): `id`, its corners' ids `a` and `b` and where they are (`from`, `to`),
        /// its `group`, and `soft` and `hidden` when they are set. Positions are then exact (not rounded to the
        /// millimeter), and with `outlines` each face has its corners' ids: `corners`, the outline's, then each hole's
        #[serde(default)]
        edges: bool,
    },
    /// The shown faces of groups and component placements as world-space triangles (a group's nested groups too), for
    /// a plugin that needs their shape (what cloth falls on): `triangles`, each a flat [x, y, z, x, y, z, x, y, z] in
    /// meters, and `total`. At most 200,000; past that, `truncated`.
    Triangles { ids: Vec<Id> },
    /// The face under a point (on its plane, inside its outline), or the
    /// nearest face center if none contains it. Optional facing filter.
    Pick {
        at: [f64; 3],
        #[serde(default)]
        facing: Option<[f64; 3]>,
    },
    /// Duplicate a group (a whole house), offset by `by`.
    Copy { group: Id, by: [f64; 3], #[serde(default)] name: Option<String> },
    /// Counts, bounds, groups, materials.
    Info,
    /// Read-only: what is in the model, object by object, for the Quantities plugin: every group, component placement
    /// and the loose geometry, with `area` (m², all faces), `materials` (area by material name, "" for none),
    /// `edge_length` (m, soft edges left out), `solid` and `volume` (m³, only when `solid`: closed shells, never a guess),
    /// `tag` (the innermost tagged owner around it), `component` (a placement's component name) and `top` (the top-level
    /// group it sits in). `ids` (groups, which take what is in them, and placements) limit it; none: the whole model.
    /// Hidden things are left out.
    Quantities {
        #[serde(default)]
        ids: Vec<Id>,
    },
    /// A small text a plugin keeps in the model (its settings), by plugin id: saved with the file and undone with it.
    /// With `value` it stores that (an empty text clears it, at most 64 KB); without, it reads. Replies `{ "value": ... }`.
    PluginData {
        plugin: String,
        #[serde(default)]
        value: Option<String>,
    },
    /// Each part's true size (along its own faces, so a turned board reads
    /// right): `ids` (groups or components), or every leaf group and component.
    Parts {
        #[serde(default)]
        ids: Vec<Id>,
    },
    /// Where each part would lie if the model were taken apart and laid flat on the ground: on its biggest face,
    /// length along red, longest first, equal parts next to each other, `gap` meters apart (default: 4% of the
    /// longest part, 5 to 100 mm). `ids` (groups or components), or every part. Read-only: nothing moves.
    PartsLayout {
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default)]
        gap: Option<f64>,
    },
    /// Set what the cut plan buys (saved with the model, one undo step): `kerf`, `trim` (meters), `sheet` [length, width],
    /// `board_lengths` [meters], `lengths_by_size` {"2×4": [..]}, `currency`, `materials` {name: {sheet_price, board_price,
    /// board_foot_price, grain, sheet, board_lengths}} (a material given as null is removed), `reset`.
    CutStock {
        #[serde(default)] kerf: Option<f64>,
        #[serde(default)] trim: Option<f64>,
        #[serde(default)] sheet: Option<Value>,
        #[serde(default)] board_lengths: Option<Value>,
        #[serde(default)] lengths_by_size: Option<Value>,
        #[serde(default)] currency: Option<String>,
        #[serde(default)] materials: Option<Value>,
        #[serde(default)] bands: Option<Value>,
        #[serde(default)] reset: bool,
    },
    /// How the cut plan cuts these parts (groups, or components: every placement of one). What is given changes, the rest
    /// stays. `edges`: the banding by name (null: none) on the two long edges, then the two short ones; `turn`: "along" the
    /// sheet's length, "across" it, "any", or "material" (as its material says); `skip`: leave it out.
    CutPart {
        ids: Vec<Id>,
        #[serde(default)] edges: Option<[Option<String>; 4]>,
        #[serde(default)] turn: Option<String>,
        #[serde(default)] skip: Option<bool>,
    },
    /// Read-only: the parts packed onto sheets and boards by the model's stock (`kerf` and `trim` may be tried without
    /// saving): what is placed where, waste, and what it costs. `ids` (groups or components), or every part.
    CutPlan {
        #[serde(default)] ids: Vec<Id>,
        #[serde(default)] kerf: Option<f64>,
        #[serde(default)] trim: Option<f64>,
    },
    /// Write the cutting diagrams: a .pdf (a summary, a page per sheet, boards), or an .svg (the pages one under another).
    /// `paper` "a4" or "letter".
    ExportCutDiagrams {
        path: String,
        #[serde(default)] ids: Vec<Id>,
        #[serde(default)] paper: Option<String>,
    },
    /// Write the part labels as a printable .pdf: number, name, size, material, which sheet or board, and a grain arrow.
    ExportCutLabels {
        path: String,
        #[serde(default)] ids: Vec<Id>,
        #[serde(default)] paper: Option<String>,
    },
    /// Write the parts list as a .csv for a spreadsheet: counts, sizes, what to cut to, banding, board feet and weight.
    ExportCutList {
        path: String,
        #[serde(default)] ids: Vec<Id>,
    },
    /// Write one DXF per part for a CNC router, numbered as the cut plan numbers them (docs/dev/woodworker.md): `path` a .zip
    /// (or a .dxf when there is one part), or `dir` (the person only) a folder. `tool_diameter` in meters (default 6 mm),
    /// `dogbones` adds a relief arc at every inside corner.
    ExportCnc {
        #[serde(default)] path: Option<String>,
        #[serde(default)] dir: Option<String>,
        #[serde(default)] ids: Vec<Id>,
        #[serde(default)] tool_diameter: Option<f64>,
        #[serde(default)] dogbones: bool,
    },
    /// Cut a groove in the first board where the second stands on it, as wide as the second is thick. `depth` and `width`
    /// in meters (default a third of the board, and the other board's thickness), `clearance` extra width. One undo step.
    Dado {
        ids: Vec<Id>,
        #[serde(default)] depth: Option<f64>,
        #[serde(default)] width: Option<f64>,
        #[serde(default)] clearance: Option<f64>,
    },
    /// Cut a step along the nearest edge of the first board, where the second stands on it. `depth` (default half),
    /// `width` from the edge (default to the far side of the second board), `clearance`. One undo step.
    Rabbet {
        ids: Vec<Id>,
        #[serde(default)] depth: Option<f64>,
        #[serde(default)] width: Option<f64>,
        #[serde(default)] clearance: Option<f64>,
    },
    /// Make a tenon on the end of the second board and its mortise in the first, where they touch. `length`, `thickness`,
    /// `shoulder` (in from each edge of the width) and `clearance` in meters. One undo step.
    Tenon {
        ids: Vec<Id>,
        #[serde(default)] length: Option<f64>,
        #[serde(default)] thickness: Option<f64>,
        #[serde(default)] shoulder: Option<f64>,
        #[serde(default)] clearance: Option<f64>,
    },
    /// Show the parts laid out flat (`on`: true) or the model as it is (false). Laid out, the view and `render`
    /// draw every part where `parts_layout` puts it, leave out what is not a part, and changes are refused until
    /// it is switched off (New and Open switch it off). Nothing in the model moves; not an undo step, never saved.
    LayOutParts {
        on: bool,
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default)]
        gap: Option<f64>,
    },
    /// The plugins: built in, and those in ~/Documents/SketchCraft/Plugins.
    Plugins,
    /// Turn a plugin on or off (remembered in the Plugins folder).
    PluginEnable { id: String, on: bool },
    /// Let a plugin download from the hosts its plugin.json lists, or not (remembered in the Plugins folder).
    PluginNetwork { id: String, on: bool },
    /// Download `url` for plugin `plugin` (its ctx.fetch): https, a host its plugin.json lists, network on for it.
    /// The person's (the app's) command only: a plugin's own commands can't call it (core/src/plugnet.rs).
    PluginFetch { plugin: String, url: String },
    /// Install a plugin from a .zip: a file `path`, or its bytes as base64 `data`.
    InstallPlugin {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
        /// the file's name, when sending `data` (a .rb script is told apart by it)
        #[serde(default)]
        name: Option<String>,
        /// only describe the plugin (what it is, its files, what it would replace); install nothing
        #[serde(default)]
        preview: bool,
        /// allow replacing a plugin that's already installed (the person has been asked)
        #[serde(default)]
        replace: bool,
    },
    /// What would be sent if the model (or the groups and placements `ids`) were given to the warehouse (#298): its picture,
    /// its numbers, and what stays behind. Sends nothing.
    CommunityPreview { #[serde(default)] ids: Vec<Id> },
    /// The submission itself: the packed model and its record, as two files in `folder`. `consent`: the words
    /// `community_preview` gave, when the person has agreed to them. Sends nothing.
    CommunityPack {
        #[serde(default)]
        ids: Vec<Id>,
        title: String,
        #[serde(default)]
        description: String,
        by: String,
        consent: String,
    },
    /// Make a plugin's .zip out of its files (name: text), checked the way installing it would be. With a `path` the zip is
    /// written there; without one it comes back as base64, for install_plugin.
    PackPlugin {
        files: std::collections::BTreeMap<String, String>,
        #[serde(default)]
        path: Option<String>,
    },
    /// The sample file an installed plugin ships beside its main.js (a plain name, up to 4 MB), as base64.
    PluginSample { id: String, name: String },
    /// The plugin library at trysketchcraft.com (or the copy kept from last time, offline), matched with what is
    /// installed: updates, plugins too new for this app, hosts an update would add (core/src/plugcatalog.rs).
    PluginLibrary,
    /// Install `id` from the plugin library: its zip is downloaded and refused unless its size and SHA-256 match the
    /// library's entry, then installed as install_plugin does (`preview`: describe it only; `replace`: an update).
    PluginLibraryInstall {
        id: String,
        #[serde(default)]
        preview: bool,
        #[serde(default)]
        replace: bool,
    },
    /// Picture `n` of a plugin in the library, as a data: URL (kept on disk after the first look).
    PluginLibraryPicture { id: String, n: usize },
    /// The warehouse at trysketchcraft.com (or the copy kept from last time, offline): free models, category > pack > model
    /// (core/src/warehouse.rs).
    Warehouse,
    /// A warehouse model variant's file, downloaded (once), checked against the index's size and SHA-256 and kept: its path, for insert_file.
    WarehouseGet { model: String, variant: String },
    /// A warehouse model variant's picture, as a data: URL.
    WarehousePicture { model: String, variant: String },
    /// Remove a plugin you installed (moved aside to Plugins/.removed, not deleted).
    RemovePlugin { id: String },
    /// Write text to a file (the app's Save CSV; plugins can't reach it).
    SaveText { path: String, text: String },
    /// Make faces or a group into a reusable component (placed where it was).
    MakeComponent { ids: Vec<Id>, #[serde(default)] name: Option<String> },
    /// Place a component (by id or name) at a point, optionally turned about Z.
    Place {
        component: Value,
        at: [f64; 3],
        #[serde(default)]
        rotate: f64,
        #[serde(default)]
        name: Option<String>,
        /// the face it's placed on: a component that cuts openings cuts one there
        #[serde(default)]
        host: Option<Id>,
        /// put the middle of the component's footprint (its bounding box's centre, at its lowest point) on `at`,
        /// instead of its origin
        #[serde(default)]
        center: bool,
        /// tip it up along its own red axis by this many degrees (after `rotate`), about the point on `at`
        #[serde(default)]
        tilt: f64,
    },
    /// Many placements of one component at once (the Scatter plugin), at most 5000: each spot is `{at, up?, rotate?,
    /// scale?}`: a point, the way its blue axis points (a surface normal; straight up if left out), a turn about that
    /// in degrees, and a size factor. With `center`, each sits by the middle of its footprint.
    PlaceMany {
        component: Value,
        spots: Vec<PlaceSpot>,
        #[serde(default)]
        center: bool,
    },
    /// The points of a chain of connected edges, in order (an arc or a curve is many short edges), and whether the
    /// chain comes back to its start.
    PathPoints { path: Vec<Id> },
    /// Whether a component cuts an opening in the face it's placed on.
    ComponentCuts { id: Id, cuts: bool },
    /// Whether a component always turns to face the camera (flat figures).
    ComponentFaceMe { id: Id, on: bool },
    /// Open a group, or a component's definition through one of its placements; `close` to finish.
    Edit { id: Id },
    Close {
        #[serde(default)]
        all: bool,
    },
    /// Turn a component placement back into plain geometry.
    Explode { id: Id },
    /// List the component library.
    Components,
    Hide { ids: Vec<Id> },
    /// Unhide `ids`, or everything if none given.
    Unhide { #[serde(default)] ids: Vec<Id> },
    /// Put groups/components on a tag (layer); null tag removes it.
    Tag { ids: Vec<Id>, tag: Option<String> },
    TagVisible { tag: String, visible: bool },
    /// Lock a tag: what is on it can't be edited, moved or deleted (#558); `locked: false` unlocks it.
    TagLock { tag: String, locked: bool },
    /// A tag's color (for Color by tag); null clears it.
    TagColor { tag: String, color: Option<[f32; 3]> },
    /// A tag's line weight (paper mm, 0.05 to 2; 0 clears it), line style (solid, dashed, hidden, center, or a line
    /// type name; "" clears it) and colour ("#rrggbb"; "" clears it) on drawing sheets and in the model view. Only
    /// what is given changes; `clear: true` removes the tag's whole style.
    TagStyle {
        tag: String,
        #[serde(default)]
        weight_mm: Option<f64>,
        #[serde(default)]
        line: Option<String>,
        #[serde(default)]
        color: Option<String>,
        /// the hatch the tag's cut surfaces get in plans and sections: `{pattern, color?, weight_mm?, scale?, angle?,
        /// scale_mode?: paper|model}`; only what is given changes; `{"pattern": ""}` removes it
        #[serde(default)]
        hatch: Option<HatchArgs>,
        /// how the tag's cut surfaces are filled and outlined in plans and sections (sheets and the on-screen
        /// section): `{fill?: auto|solid|hatch|none, color? ("#rrggbb" for solid; "" clears), outline_mm? (0.05 to 2;
        /// 0 clears), priority? (0 to 999: the higher tag wins where cuts overlap)}`; only what is given changes
        #[serde(default)]
        cut: Option<CutArgs>,
        #[serde(default)]
        clear: bool,
    },
    /// Keep a hatch pattern in the model (`.pat` text, AutoCAD format) under `name`, so tag hatches can use it.
    /// `text` may hold several patterns: the one called `name` is taken (or the only one). `units` is what a file
    /// that doesn't say means (`mm` or `inch`; AutoCAD's own set is in inches). `delete: true` removes it.
    HatchPattern {
        name: String,
        #[serde(default)]
        text: String,
        #[serde(default)]
        units: Option<String>,
        #[serde(default)]
        delete: bool,
    },
    /// Read-only: every hatch pattern a tag can use (built-in and in the model), with its lines; with `text`, the
    /// patterns in that `.pat` text instead (nothing is kept), and what in it couldn't be read.
    HatchPatterns {
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        units: Option<String>,
    },
    /// The same for single edges (`ids`: edges, or faces for all their edges); an edge's own style beats its tag's.
    /// `clear: true` removes the edges' own style.
    EdgeStyle {
        ids: Vec<Id>,
        #[serde(default)]
        weight_mm: Option<f64>,
        #[serde(default)]
        line: Option<String>,
        #[serde(default)]
        color: Option<String>,
        #[serde(default)]
        clear: bool,
    },
    /// Rename a tag everywhere it's used.
    RenameTag { tag: String, to: String },
    /// Put groups and components inside a group (`parent`), or at the top (null).
    SetParent { ids: Vec<Id>, parent: Option<Id> },
    /// Dissolve a group: what's inside moves up a level.
    Ungroup { id: Id },
    /// Lock or unlock groups (locked: can't be moved, edited or deleted).
    Lock { ids: Vec<Id>, #[serde(default = "yes")] locked: bool },
    /// Soft edges aren't drawn. `ids` edges, faces or groups (every face inside); `coplanar:true` softens every flat seam.
    Soften {
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default = "yes")]
        soft: bool,
        #[serde(default)]
        coplanar: bool,
    },
    Rename { id: Id, name: String },
    /// Construction guide: a line through `point` along `direction`, or a point.
    Guide { point: [f64; 3], #[serde(default)] direction: Option<[f64; 3]> },
    ClearGuides,
    /// Display units: m, cm, mm, ft (feet-inches) or in. Geometry stays in meters.
    Units { units: String },
    /// A dimension from `from` to `to`, drawn `offset` away (e.g. [0,-1,0] = 1 m toward the street).
    /// `plane` (a normal, e.g. a face's) puts it in that plane, `offset` still says how far; `gap` and `over` are the
    /// extension lines' gap from the points and run past the dimension line (metres).
    Dimension {
        from: [f64; 3], to: [f64; 3], #[serde(default)] offset: [f64; 3],
        #[serde(default)] plane: Option<[f64; 3]>, #[serde(default)] gap: Option<f64>, #[serde(default)] over: Option<f64>,
    },
    /// Change a model dimension after it is made (#445): `offset` is how far the dimension line sits from the measured
    /// points (metres; negative flips it to the other side), `plane` is "x", "y" or "z" (that axis is the plane's
    /// normal) or "auto" (back to no plane), `normal` is any plane normal (a face's), `gap` and `over` are the
    /// extension lines' gap and run past the dimension line, `reset_ext` puts both back to the default. One undo step.
    DimensionEdit {
        id: Id, #[serde(default)] offset: Option<f64>, #[serde(default)] plane: Option<String>, #[serde(default)] normal: Option<[f64; 3]>,
        #[serde(default)] gap: Option<f64>, #[serde(default)] over: Option<f64>, #[serde(default)] reset_ext: bool,
    },
    /// A text label at `at`, with an optional leader line to `leader`.
    Text { at: [f64; 3], text: String, #[serde(default)] leader: Option<[f64; 3]> },
    /// Save a camera as a named view.
    /// `photo`: a picture seen from this camera (data:image URL), as Match Photo makes
    /// Tag visibility and what's hidden are remembered with it; `style` (the
    /// app's view style) and `section` ([origin, normal], or none) when given.
    SaveView {
        name: String,
        eye: [f64; 3],
        target: [f64; 3],
        #[serde(default = "fov")]
        fov: f64,
        #[serde(default)]
        photo: Option<String>,
        #[serde(default)]
        style: Option<serde_json::Value>,
        #[serde(default)]
        section: Option<[f64; 6]>,
        /// true: the camera only (SketchUp's scene with its other properties unticked)
        #[serde(default)]
        camera_only: bool,
        /// Show only these (groups, components, faces, edges) when the scene is shown, and hide everything else,
        /// including what is drawn later (#229).
        #[serde(default)]
        only: Option<Vec<Id>>,
        /// The drawing axes (origin, red, green) the scene remembers (#67); none: the model's custom axes now, if it has any.
        #[serde(default)]
        axes: Option<[[f64; 3]; 3]>,
        /// The shadow date ("2026-06-21") and time ("15:30") the scene remembers (#67); both none: the model's own, if set.
        #[serde(default)]
        sun_date: Option<String>,
        #[serde(default)]
        sun_time: Option<String>,
        /// The active tag the scene remembers; none: the model's own, if set.
        #[serde(default)]
        active_tag: Option<String>,
    },
    /// Set the date and time the shadows are cast for (what a scene saves), or both none to clear it; and the
    /// active tag (`set_tag` true: `active_tag` none clears it). Returns what is set.
    SceneState {
        #[serde(default)]
        sun_date: Option<String>,
        #[serde(default)]
        sun_time: Option<String>,
        #[serde(default)]
        active_tag: Option<String>,
        /// change the active tag too (none: leave it as it is)
        #[serde(default)]
        set_tag: bool,
    },
    /// Turn throwing or taking shadows on or off for groups, placements, faces or lines (both on by default);
    /// none: leave that one as it is.
    ShadowFlags {
        ids: Vec<Id>,
        #[serde(default)]
        cast: Option<bool>,
        #[serde(default)]
        receive: Option<bool>,
    },
    /// Go to a saved view's state: tags shown / hidden and what's hidden as
    /// they were. Returns the view (camera, style, section) for the app.
    ShowView { name: String },
    DeleteView { name: String },
    Undo,
    Redo,
    /// Start one undo step that spans many commands (a plugin run); `end_batch` closes it.
    /// While it is open the model isn't saved after each command, and Undo is off.
    BeginBatch,
    /// `id`: the number `begin_batch` answered with; a stale one (its batch is already over) does nothing
    EndBatch {
        #[serde(default)]
        id: Option<u64>,
    },
    /// Render a PNG. Without `out`, just reports the camera it would use.
    Render {
        #[serde(default)]
        out: Option<String>,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// Write the model to `path`. Without `expect` or `expect_missing` it is written whatever is there (the CLI, scripts).
    /// A protected save says what it expects, and nothing is written when the file is not that (the file is read whole
    /// just before the new one is renamed into place):
    /// - `expect`: the version (`stamp` of an `open` or a `save`) the file must still be. A version this build can't read
    ///   (an older build's, or "unknown") matches nothing: the refusal then says which version is there.
    /// - `expect_missing`: there must be no file there (saving again where a file was moved or deleted).
    ///
    /// A refusal says `conflict` ("changed": `found` is the version there now; "missing": nothing is there); a file that
    /// can't be read is a plain error. A save that wrote answers with the `stamp` of what it wrote.
    Save {
        path: String,
        #[serde(default)]
        expect: Option<String>,
        #[serde(default)]
        expect_missing: bool,
    },
    /// The model as the text a saved file holds (what `save` would write), for Build with friends: the host hands it to a
    /// builder who joins late. The person's own caller only (not in policy's lists, so a plugin or an agent is refused).
    ModelText,
    /// Has the open file changed? `seen` is a version the person chose to ignore.
    FileStatus { path: String, stamp: String, seen: Option<String> },
    /// Open a model: from `path`, or from `data`, a model's file contents (the app's bundled examples). Exactly one.
    Open {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
    },
    /// Wavefront OBJ (+ .mtl) for Blender and friends.
    ExportObj { path: String },
    /// A view-only 3D web page of the model: a folder (or, ending in .zip, a zip of it) to put on any static host.
    /// `assets` are the viewer's files the app supplies (index.html, viewer.js, viewer.css); `dry_run` writes nothing and
    /// only says how big the page would be.
    ExportWeb {
        path: String,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        background: Option<String>,
        #[serde(default)]
        auto_rotate: bool,
        #[serde(default)]
        start: Option<String>,
        #[serde(default)]
        style: Option<Value>,
        #[serde(default)]
        camera: Option<Value>,
        /// the controls the page shows (see `webexport::CONTROLS`); none: the default set
        #[serde(default)]
        controls: Option<Vec<String>>,
        #[serde(default)]
        assets: Vec<WebAsset>,
        /// write just the data as one JSON file at `path` (no page, no assets), for the hosted viewer to load from a link
        #[serde(default)]
        file_only: bool,
        #[serde(default)]
        dry_run: bool,
    },
    /// Binary glTF (.glb): Blender, three.js, game engines, Quick Look. `only`: just these groups, placed components and
    /// faces (what is inside them too); none or empty: the whole model.
    ExportGlb { path: String, #[serde(default)] only: Vec<Id> },
    /// JSON glTF 2.0 with the single binary buffer embedded as a data URI.
    ExportGltf { path: String, #[serde(default)] only: Vec<Id> },
    /// FBX (.fbx): binary 7.4 by default (`binary` false writes ASCII); a model per group and placement, UVs, materials, textures beside it.
    ExportFbx { path: String, #[serde(default)] binary: Option<bool> },
    /// Binary STL for 3D printing; `scale` 1000 gives millimeters.
    ExportStl { path: String, #[serde(default = "one")] scale: f64 },
    /// 3MF (.3mf) for slicers: one object per group and placed component. `units`: millimeter (default), centimeter,
    /// meter, inch, foot, micron, or "model" for the model's own units.
    #[serde(rename = "export_3mf")]
    Export3mf { path: String, #[serde(default)] units: Option<String> },
    /// Animation through saved views (or a turntable): `path` .mp4/.mov
    /// (needs ffmpeg) or a folder for PNG frames. Render options apply.
    Animate {
        path: String,
        #[serde(default = "anim_fps")]
        fps: f64,
        #[serde(default = "anim_transition")]
        transition: f64,
        #[serde(default = "one")]
        delay: f64,
        #[serde(default)]
        views: Vec<String>,
        #[serde(default = "anim_turntable")]
        turntable: f64,
        /// render the timeline instead of a tour of the scenes
        #[serde(default)]
        timeline: bool,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// CREATE saved drawing sheets from a description of pages: each page becomes a sheet in the model
    /// (undoable, kept in the file) with its viewports (saved views or iso / top / front / ..., optionally at a
    /// scale like "1:100") and table. No pages: one sheet of your saved views. To write a PDF, use `export_sheets`.
    Sheets {
        /// no longer accepted here (it used to write a PDF): `export_sheets` does that
        #[serde(default)]
        path: Option<String>,
        #[serde(default = "sheet_a3")]
        sheet: String,
        #[serde(default)]
        project: Option<String>,
        #[serde(default)]
        pages: Vec<crate::layout::PageSpec>,
        /// white on blueprint blue
        #[serde(default)]
        blueprint: bool,
        /// lines in a box above the title block ("# " makes a heading)
        #[serde(default)]
        notes: Vec<String>,
    },
    /// Write drawing sheets as a PDF (or, for a `.svg` or `.dxf` path, one page of them). With `pages` as numbers (sheet ids), or none: the saved sheets (all, or those).
    /// With `pages` as descriptions (what `sheets` takes): a one-shot set that saves nothing. No saved sheets and no
    /// pages: your saved views on one sheet.
    ExportSheets {
        path: String,
        #[serde(default)]
        format: Option<String>,
        #[serde(default)]
        sheet: Option<String>,
        #[serde(default)]
        project: Option<String>,
        #[serde(default)]
        pages: Vec<ExportPage>,
        #[serde(default)]
        blueprint: Option<bool>,
        #[serde(default)]
        notes: Option<Vec<String>>,
        /// a `.svg` or `.dxf` path writes one page of the set: which one, from 1 (default 1)
        #[serde(default)]
        page: Option<usize>,
        /// PDF only: printer's bleed in mm past each page's edge (0 to 20, default 0); the page's own size is kept as the trim box
        #[serde(default)]
        bleed_mm: Option<f64>,
        /// PDF only: crop (trim) marks at each corner, outside the bleed (default false)
        #[serde(default)]
        crop_marks: Option<bool>,
        /// PDF only: a bookmarks panel with one entry per page, named by the page's title (default true)
        #[serde(default)]
        bookmarks: Option<bool>,
    },
    /// A new empty drawing sheet in the model.
    SheetAdd {
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        number: Option<String>,
        /// "a4", "a3", "a2", "letter" or "tabloid", or {w_mm, h_mm, name?} (default a3)
        #[serde(default)]
        paper: Option<PaperArg>,
        /// position in the set (default: last)
        #[serde(default)]
        order: Option<i32>,
        #[serde(default)]
        fields: std::collections::BTreeMap<String, String>,
        #[serde(default)]
        title_block: Option<Id>,
    },
    /// Change a sheet's name, number, paper, order, title block (0 clears it) or fields (null removes one).
    SheetEdit {
        sheet: Id,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        number: Option<String>,
        #[serde(default)]
        paper: Option<PaperArg>,
        #[serde(default)]
        order: Option<i32>,
        #[serde(default)]
        fields: std::collections::BTreeMap<String, Option<String>>,
        #[serde(default)]
        title_block: Option<Id>,
    },
    /// Delete a sheet and everything on it.
    SheetDelete { sheet: Id },
    /// Put a viewport (a window on the model, with its own scale, anchor and crop) on a sheet. `viewports` adds
    /// several at once (one undo step).
    ViewportAdd {
        #[serde(flatten)]
        args: ViewportArgs,
        #[serde(default)]
        viewports: Vec<ViewportArgs>,
    },
    /// Change a viewport. Only what is given changes: its anchor, scale and crop are never re-fitted.
    ViewportEdit {
        id: Id,
        #[serde(flatten)]
        args: ViewportArgs,
        /// remove the crop
        #[serde(default)]
        clear_crop: bool,
    },
    /// Move the model inside a viewport: orbit, then pan, then zoom. The frame and everything else on the page stay. One
    /// undo step. An orbited plan, elevation or section becomes a 3D view (parallel, to the same scale).
    ViewportLook {
        id: Id,
        #[serde(flatten)]
        args: LookArgs,
    },
    /// Delete things on sheets (viewports, dimensions, text, lines...) by id.
    SheetItemDelete { ids: Vec<Id> },
    /// A dimension on a sheet, attached to the model: two anchors make one, more make a chain. Each anchor is
    /// `{"point": [x, y, z]}` (the nearest vertex within `tol`, else a point along the nearest edge), or exactly:
    /// `{"vertex": id}`, `{"between": [a, b], "t": 0.5}`, `{"curve": id}` or `{"guide": id}`, with an optional
    /// `"path": [instance ids]` for geometry inside components. The value is never stored: it is measured from the
    /// live model each time. Moving the model moves the dimension; deleting its geometry breaks it (see `sheets_info`).
    SheetDim {
        sheet: Id,
        anchors: Vec<AnchorArg>,
        /// aligned (default), horizontal, vertical or baseline (every segment from the first anchor); or `angular`
        /// (3 anchors: the vertex, then a point on each ray; degrees; `offset_mm` is the arc's radius, negative for
        /// the reflex side), `radial` or `diameter` (a `{"curve": id}` anchor for an arc or circle, then optionally
        /// a point that sets the leader's direction; `offset_mm` is how far a radius leader runs past the curve)
        #[serde(default)]
        mode: Option<crate::drafting::DimMode>,
        /// millimetres from the measured line on paper (default 8)
        #[serde(default)]
        offset_mm: Option<f64>,
        /// the viewport whose drawing plane it is measured in (default: the topmost on the sheet that frames it)
        #[serde(default)]
        viewport: Option<Id>,
        /// how the line ends: tick (default, a 45 degree stroke), arrow, dot, slash or none
        #[serde(default)]
        style: Option<String>,
        #[serde(default)]
        text_override: Option<String>,
        /// how close a `point` anchor must be to geometry, in metres (default 0.001)
        #[serde(default)]
        tol: Option<f64>,
    },
    /// Paper line work on a sheet (drawn in the PDF, SVG and DXF). `kind` is `line` (2 points), `polyline` (2 or more),
    /// `arc` (3 points: start, a point on it, end) or `rect` (2 opposite corners); default: a line for 2 points, else a
    /// polyline. Points are paper millimetres from the sheet's top left. `w_mm` (0.05 to 2, default 0.25), `color`
    /// ("#rrggbb"; default the sheet's ink) and `dash_mm` (on, off, ...) make the pen. `lines: [..]` adds several as
    /// one step. With `id`, changes that item instead (only what is given; its kind stays). Delete with `sheet_item_delete`.
    SheetLine {
        #[serde(flatten)]
        args: LineArgs,
        #[serde(default)]
        lines: Vec<LineArgs>,
    },
    /// Paper text on a sheet: `text` (lines split on newlines) with its first line's baseline starting at `at_mm`
    /// (paper mm from the sheet's top left), `height_mm` tall (1 to 50, default 3.5). `width_mm` makes it a text
    /// block: each line of `text` is a paragraph, wrapped to that width (0 makes it plain text again). `align`:
    /// left, center or right (across the block, or about `at_mm` for plain text). With `id`, changes that text
    /// instead (only what is given). Delete with `sheet_item_delete`.
    SheetText {
        #[serde(default)]
        id: Option<Id>,
        #[serde(default)]
        sheet: Option<Id>,
        #[serde(default)]
        at_mm: Option<[f64; 2]>,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        height_mm: Option<f64>,
        #[serde(default)]
        width_mm: Option<f64>,
        #[serde(default)]
        align: Option<crate::drafting::Align>,
        #[serde(default)]
        z: Option<i32>,
    },
    /// A table on a sheet (a door schedule, a drawing index). New: `sheet`, `at_mm` (its top left, paper mm) and
    /// `rows` (cell text; a newline in a cell starts a new line in it) or `size: [rows, cols]` (an empty grid). With
    /// `id`, changes that table (only what is given), in this order: `insert_rows`/`delete_rows`/`insert_cols`/
    /// `delete_cols` (`{at, n}`), then `rows` (all of it), then `cells` (`[{row, col, text}]`; the table grows to
    /// hold them). `cols_mm`: each column's width (0: fit its text). `header_rows` (default 1), `header_cols`
    /// (default 0), `title`, `text_mm` (letter height, default 2.5), `border` (grid, rules, outer or none),
    /// `align` (per column: left, center, right), `source: "sheets"` (a drawing index: filled from the document's
    /// sheets, kept up to date; `""` unlinks it), `z`. One undo step.
    SheetTable {
        #[serde(default)]
        id: Option<Id>,
        #[serde(default)]
        sheet: Option<Id>,
        #[serde(default)]
        at_mm: Option<[f64; 2]>,
        #[serde(default)]
        rows: Option<Vec<Vec<String>>>,
        #[serde(default)]
        size: Option<[usize; 2]>,
        #[serde(default)]
        cells: Vec<CellArg>,
        #[serde(default)]
        insert_rows: Option<SpanArg>,
        #[serde(default)]
        delete_rows: Option<SpanArg>,
        #[serde(default)]
        insert_cols: Option<SpanArg>,
        #[serde(default)]
        delete_cols: Option<SpanArg>,
        #[serde(default)]
        cols_mm: Option<Vec<f64>>,
        #[serde(default)]
        header_rows: Option<u32>,
        #[serde(default)]
        header_cols: Option<u32>,
        #[serde(default)]
        title: Option<String>,
        #[serde(default)]
        text_mm: Option<f64>,
        #[serde(default)]
        border: Option<crate::drafting::Border>,
        #[serde(default)]
        align: Option<Vec<crate::drafting::Align>>,
        #[serde(default)]
        source: Option<String>,
        #[serde(default)]
        z: Option<i32>,
    },
    /// Paste a grid copied from a spreadsheet: `text` is tab-separated (what spreadsheets copy) or comma-separated
    /// (CSV, quotes allowed); `format`: auto (default), tsv, csv or ssv (semicolons). With `id`, writes into that
    /// table from the cell `at: [row, col]` (default [0, 0]), growing it as needed; else a new table on `sheet` at
    /// `at_mm`, its first `header_rows` (default 1) the header. One undo step.
    SheetTablePaste {
        #[serde(default)]
        id: Option<Id>,
        #[serde(default)]
        sheet: Option<Id>,
        #[serde(default)]
        at_mm: Option<[f64; 2]>,
        text: String,
        #[serde(default)]
        format: Option<String>,
        #[serde(default)]
        at: Option<[usize; 2]>,
        #[serde(default)]
        header_rows: Option<u32>,
    },
    /// Trim paper line work: cut away the span of `item` that holds `at_mm` (the point you pick on it), between the
    /// nearest places other things cross it. Boundaries are the other paper line work on the sheet, the lines the
    /// sheet's viewports draw of the model (never trimmed themselves), and viewport frames. A span in the middle
    /// leaves two pieces (the second is a new item); one at the end leaves one. With no crossing the command refuses.
    /// `pick_tol_mm` (default 2) is how far `at_mm` may be from the line work. `use_model: false` ignores the model's lines.
    SheetTrim {
        item: Id,
        at_mm: [f64; 2],
        #[serde(default)]
        pick_tol_mm: Option<f64>,
        #[serde(default)]
        use_model: Option<bool>,
        /// work out what it would do (the reply's `cut` / `to`) and change nothing: a hover preview, read-only
        #[serde(default)]
        preview: bool,
    },
    /// Extend paper line work: the end of `item` nearest `at_mm` runs on, along its own direction (an arc along its
    /// circle), to the nearest boundary ahead of it: other line work, a model line a viewport draws, or a viewport
    /// frame. Refuses when nothing lies ahead, and for closed shapes.
    SheetExtend {
        item: Id,
        at_mm: [f64; 2],
        #[serde(default)]
        pick_tol_mm: Option<f64>,
        #[serde(default)]
        use_model: Option<bool>,
        /// work out what it would do (the reply's `cut` / `to`) and change nothing: a hover preview, read-only
        #[serde(default)]
        preview: bool,
    },
    /// Offset paper line work: a parallel copy `distance_mm` away (a new item with the same pen). Say which side
    /// with `at_mm` (the side that point is on), or `side`: `left` or `right` of the way the line runs from its first
    /// point (as the sheet looks), or `inside` / `outside` for a rect or a closed polyline. Lines move over,
    /// polylines get mitred corners, arcs get a bigger or smaller radius, rects grow or shrink.
    SheetOffset {
        item: Id,
        distance_mm: f64,
        #[serde(default)]
        at_mm: Option<[f64; 2]>,
        #[serde(default)]
        side: Option<String>,
    },
    /// Attach broken anchors again. `{"item": id, "anchor": 1, "to": {..an anchor..}}` attaches one where you say.
    /// `{"all_exact": true}` (optionally with `item` or `sheet`) attaches every broken anchor that has exactly one
    /// vertex within 1 micrometre of where it last was, and leaves the rest. Nothing reattaches by itself.
    SheetReattach {
        #[serde(default)]
        item: Option<Id>,
        #[serde(default)]
        sheet: Option<Id>,
        #[serde(default)]
        anchor: Option<usize>,
        #[serde(default)]
        to: Option<AnchorArg>,
        #[serde(default)]
        all_exact: bool,
        /// with `all_exact`: how far from where it last was a vertex may be, in metres (default 0.000001)
        #[serde(default)]
        tol: Option<f64>,
    },
    /// Read-only: every sheet with what is on it (and the kinds of item this version doesn't know).
    SheetsInfo {
        #[serde(default)]
        sheet: Option<Id>,
    },
    /// Read-only: the points of a viewport's drawing a dimension can attach to, where each is on the paper (mm from the
    /// sheet's top left) and the anchor to give `sheet_dim` for it. `kinds`: `vertex` (default: the model's corners
    /// the drawing shows), `midpoint` (the middle of each edge), `opening` (the sides of doors and windows, plans
    /// only). `limit` (default 500, at most 5,000) caps the list; `total` says how many there were.
    ViewportPoints {
        viewport: Id,
        #[serde(default)]
        kinds: Vec<String>,
        #[serde(default)]
        limit: Option<usize>,
    },
    /// Attached dimension strings worked out from a plan viewport's floor (`callouts::auto_dims`): `exterior` (the
    /// overall width on the south and depth on the east), `openings` (a chain through both sides of every door and
    /// window on each face), `interior` (every wall face along the building, drawn on the north and the west), `grids`
    /// (column centres and guide points). `scope` is one of these or a list (default exterior and openings). Adds
    /// only: dimensions it made before (marked `source: "auto"`) are skipped, never doubled, and nobody else's is
    /// touched; `refresh: true` replaces its own for those scopes. One undo step.
    DimensionAuto {
        viewport: Id,
        #[serde(default)]
        scope: Option<ScopeArg>,
        #[serde(default)]
        refresh: bool,
    },
    /// Lay out a set of saved, editable sheets from the building in one undo step. `preset: "permit"`: a cover with
    /// the sheet index, a plan per floor, the four elevations, a section through the stairs (when there are stairs)
    /// and the door and window schedule. `paper` (default a3), `scale` (one scale for every drawing; default the
    /// largest that fits), `project`.
    LayoutPreset {
        #[serde(default = "preset_permit")]
        preset: String,
        #[serde(default)]
        paper: Option<String>,
        #[serde(default)]
        scale: Option<ScaleArg>,
        #[serde(default)]
        project: Option<String>,
    },
    /// Read-only: a saved sheet's drawing as its display list, in light JSON (paper mm, y down; paths as SVG path
    /// strings, joined per pen): what the app's paper view draws. `limit_kb` caps the answer (default and most
    /// 16384); past it the rest is left out and `truncated` is true.
    SheetIr {
        sheet: Id,
        #[serde(default)]
        limit_kb: Option<usize>,
    },
    /// Put the sheets in this order (every sheet's id once, first first): orders 0, 10, 20... One undo step.
    SheetOrder { sheets: Vec<Id> },
    /// A copy of a sheet with everything on it (viewports, dimensions, line work, text), placed right after it in
    /// the set. One undo step.
    SheetDuplicate {
        sheet: Id,
        #[serde(default)]
        name: Option<String>,
    },
    /// A saved sheet as a PNG picture (`path`), `px` wide (default 1600, 200 to 4000), to look at and check.
    SheetRender {
        sheet: Id,
        path: String,
        #[serde(default)]
        px: Option<u32>,
    },
    /// Read-only: how the kept drawings of sheet viewports stand (`revision` moves when a change drops some;
    /// `drawing`: the background worker is redrawing), with counters.
    DraftingStatus,
    /// A blueprint set in one go: every floor's plan and the four
    /// elevations, white on blue, at a true scale that fits the sheet.
    Blueprint {
        path: String,
        #[serde(default = "sheet_a3")]
        sheet: String,
        #[serde(default)]
        project: Option<String>,
        /// general notes under the area table
        #[serde(default)]
        notes: Vec<String>,
    },
    /// A door's swing for plans: the hinge, the strike point across the
    /// opening, and any point on the side it swings into.
    DoorSwing { hinge: [f64; 3], strike: [f64; 3], toward: [f64; 3] },
    /// The building's floor heights (m), found from its floors.
    Levels,
    /// Collada (.dae), Z up, meters: one object per group / component.
    ExportDae { path: String },
    /// Google Earth (.kmz): a zip of doc.kml and the Collada model (textures too), placed at the model's location.
    ExportKmz { path: String },
    /// Autodesk 3D Studio (.3ds): one mesh per group / component with a colored material per color. Colors only (no pictures);
    /// a mesh past the format's 65535 vertex or face limit goes out as several.
    #[serde(rename = "export_3ds")]
    Export3ds { path: String },
    /// Apple USDZ (.usdz): an uncompressed zip of a .usda with UsdPreviewSurface colors, for Quick Look and Reality Composer.
    ExportUsdz { path: String },
    /// Count features that would change or be omitted, without writing a file.
    SkpExportReport,
    /// Write an experimental SketchUp copy to a new file.
    ExportSkp { path: String },
    /// 3D DXF: 3DFACE triangles in millimeters, a layer per object.
    ExportDxf { path: String },
    /// 2D DXF of one view (SketchUp's "Export 2D graphic"): the visible lines with hidden ones removed, flat in the
    /// view plane, in millimeters. `view` is a saved view or a standard one (iso, top, front, back, left, right), or
    /// `camera` gives the way to look. Always a parallel projection: a perspective camera only sets the direction.
    /// `beyond` also writes what is hidden, dashed, on the HIDDEN layer.
    ExportViewDxf {
        path: String,
        #[serde(default)]
        view: Option<String>,
        #[serde(default)]
        camera: Option<CameraSpec>,
        #[serde(default)]
        beyond: bool,
    },
    /// PDF: a rendered view (same options as render) on a landscape A4 sheet.
    ExportPdf {
        path: String,
        #[serde(default)]
        title: Option<String>,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// Import an OBJ file; each object becomes a group. `up` "y" (default) or "z".
    ImportObj {
        #[serde(default)]
        path: Option<String>,
        /// the file's contents, instead of a path (the app sends this)
        #[serde(default)]
        text: Option<String>,
        #[serde(default = "y_up")]
        up: String,
        #[serde(default = "one")]
        scale: f64,
        #[serde(default)]
        at: [f64; 3],
        /// component name (default: the file name)
        #[serde(default)]
        name: Option<String>,
    },
    /// Import an STL file (binary or ASCII), by `path` or base64 `data`. STL has no units: `units` (default millimeter)
    /// says what its numbers mean. `merge_coplanar` (default true) joins neighbouring triangles in one plane into polygon faces.
    ImportStl {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        units: Option<String>,
        #[serde(default = "yes")]
        merge_coplanar: bool,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
    },
    /// Import a 3MF file (the file names its own unit), by `path` or base64 `data`: one group per build item, with its
    /// transforms and colors. `merge_coplanar` (default true) joins neighbouring triangles in one plane into polygon faces.
    #[serde(rename = "import_3mf")]
    Import3mf {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
        #[serde(default = "yes")]
        merge_coplanar: bool,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
    },
    /// Import a SketchUp file (SketchUp 6-8 era). `path`, or the file as base64 in `data`.
    ImportSkp {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
        /// the person opened the file as the model (File > Open): its top level lands at the top level, not inside a
        /// group named after the file (#564). Importing into an open model keeps the group.
        #[serde(default)]
        top_level: bool,
    },
    /// Import a SketchUp LayOut document (.layout): its pages become editable linework, text, dimensions and pictures.
    ImportLayout {
        #[serde(default)]
        path: Option<String>,
        /// the package's bytes as base64, instead of a path (the browser and phone send this)
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
        /// one page only, counted from 1; all pages by default
        #[serde(default)]
        page: Option<usize>,
        /// the person opened the document as the model: its pages land at the top level.
        #[serde(default)]
        top_level: bool,
        /// replace the current model with the document, but only after the whole document has been read
        /// successfully. The app uses this for File > Open and for a document opened by the desktop.
        #[serde(default)]
        replace: bool,
    },
    /// Solid tools on closed groups / components: union, subtract,
    /// intersect, trim, split, outer_shell. Subtract and trim: the first
    /// cuts the second.
    Solid { op: String, ids: Vec<Id> },
    /// Intersect Faces: draw lines where the picked faces / groups cross the
    /// model (`with: "model"`, default) or each other (`"selection"`).
    Intersect {
        ids: Vec<Id>,
        #[serde(default = "with_model")]
        with: String,
    },
    /// Flip Along an axis (red/x, green/y, blue/z) across the pick's middle.
    Flip { ids: Vec<Id>, axis: String },
    /// Section cut through `origin` facing `normal`: the cut lines and filled
    /// regions per object. With `path` (.svg or .dxf), writes it flat, in mm.
    Section {
        origin: [f64; 3],
        normal: [f64; 3],
        #[serde(default)]
        path: Option<String>,
    },
    /// Sandbox From Contours: contour edges (or groups of them) -> terrain.
    TerrainFromContours {
        ids: Vec<Id>,
        #[serde(default = "contour_spacing")]
        spacing: f64,
    },
    /// Sandbox From Scratch: a flat triangulated grid.
    TerrainGrid {
        #[serde(default)]
        at: [f64; 3],
        width: f64,
        depth: f64,
        #[serde(default = "one")]
        spacing: f64,
    },
    /// Sandbox Smoove: raise (or lower) a soft round area of a terrain.
    Smoove { group: Id, at: [f64; 3], radius: f64, height: f64 },
    /// Sandbox Stamp: flatten a pad under a footprint face, sloping out over `offset`.
    Stamp {
        group: Id,
        face: Id,
        #[serde(default = "one")]
        offset: f64,
    },
    /// Sandbox Drape: lay edges onto a terrain, splitting its faces.
    Drape { group: Id, ids: Vec<Id> },
    /// Sandbox Flip Edge: swap the diagonal between two triangles.
    FlipEdge { edge: Id },
    /// Match Photo: solve the camera from two red and two green lines drawn
    /// along a photo's edges (pixels, first line of each pair toward +axis)
    /// and the origin's spot; saves it as a view that keeps the photo.
    /// `known`: a line of known length on a face that meets the origin sets the
    /// scale, instead of `distance`. `measure`: lines to take the size of; each
    /// is put in the model as a dimension, with guide points at its ends.
    MatchPhoto {
        name: String,
        width: f64,
        height: f64,
        red: [[f64; 4]; 2],
        green: [[f64; 4]; 2],
        /// two lines along upright edges, for a more exact camera
        #[serde(default)]
        blue: Option<[[f64; 4]; 2]>,
        origin: [f64; 2],
        #[serde(default = "photo_distance")]
        distance: f64,
        #[serde(default)]
        photo: Option<String>,
        #[serde(default)]
        known: Option<KnownSize>,
        #[serde(default)]
        measure: Vec<PhotoLine>,
    },
    /// Dynamic Component attributes on a placement (or defaults on a
    /// component, by its component id). An empty value removes one.
    SetAttrs { id: Id, attrs: std::collections::BTreeMap<String, String> },
    /// A point cloud (scan) from .ply, .las, .xyz, .pts or .txt. `units` the
    /// file's (default m); at most `max_points` (thinned evenly beyond that).
    ImportCloud {
        path: String,
        #[serde(default)]
        units: Option<String>,
        #[serde(default = "cloud_budget")]
        max_points: usize,
    },
    /// A scan of a thing (a textured mesh, .obj) made into something to edit: squared up and stood on the ground, then
    /// `clean` flat faces that follow it (a group) and / or its `points` (a cloud to trace). `up`: which way of the file's is up;
    /// `turn`: quarter turns about the upright; `size`: one real length, along the width (x), depth (y) or height (z); `detail`: the
    /// smallest step kept, as a share of its largest side. Without a `path`: the scan `photo_scan` made. Replies {size, covers (how much of
    /// the scan the faces follow, 0 to 1), group, faces, cloud, points}.
    ImportScan {
        #[serde(default)]
        path: Option<String>,
        #[serde(default = "y_up")]
        up: String,
        #[serde(default)]
        turn: u8,
        #[serde(default)]
        size: Option<ScanSize>,
        #[serde(default = "yes")]
        clean: bool,
        #[serde(default = "yes")]
        points: bool,
        #[serde(default = "scan_detail")]
        detail: f64,
        #[serde(default)]
        name: Option<String>,
    },
    /// Whether this computer can make photos into a scan: {can, missing: "system" | "helper" | "mac"}, and with a `folder`
    /// how many `photos` are in it.
    PhotoScanInfo {
        #[serde(default)]
        folder: Option<String>,
    },
    /// Make the photos in a folder (taken all the way round a thing) into a scan, on this computer. `detail`: preview,
    /// reduced (default) or medium. `photo_scan_status` follows it; `import_scan` brings it in. The person's own command.
    PhotoScan {
        folder: String,
        #[serde(default)]
        detail: Option<String>,
    },
    /// How the scan is going: {running, progress (0 to 1), seconds, photos, skipped}, then {scan: true} or {error}.
    PhotoScanStatus,
    PhotoScanStop,
    /// A cloud's points for showing: base64 little-endian f32 x, y, z and
    /// u8 r, g, b (empty when uncolored), at most `max` points.
    CloudData {
        id: Id,
        #[serde(default = "cloud_show")]
        max: usize,
    },
    /// Rename, hide / show, or delete a cloud.
    Cloud {
        id: Id,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        hidden: Option<bool>,
        #[serde(default)]
        delete: bool,
    },
    /// IFC (and so Revit's exports) through IfcOpenShell, if installed: one
    /// group per element, typed for the Classifier, grouped by storey.
    ImportIfc { path: String },
    /// Selection helpers: a face (or edge) and what it touches. `all`: everything
    /// connected to it (SketchUp's triple-click); else the face and its edges
    /// (double-click; an edge gives the faces on it). Read-only.
    Connected {
        id: Id,
        #[serde(default)]
        all: bool,
    },
    /// The edge loop through an edge: on through each point where four quads meet, stopping where the quads stop.
    /// An edge with no loop (a box's top edge, a cylinder's rim) gives the outline of the face beside it: the
    /// n-gon if one side is, else `face` if given, else the one facing `toward` (default up). Read-only.
    SelectLoop {
        edge: Id,
        #[serde(default)]
        face: Option<Id>,
        #[serde(default)]
        toward: Option<[f64; 3]>,
    },
    /// Insert edge loops across the strip of quads through `edge` (its ring): `count` evenly spaced loops (default 1,
    /// at most 64), or one loop at fraction `t` (0..1) along the edge. Faces stay flat and closed solids stay closed.
    InsertLoop {
        edge: Id,
        #[serde(default)]
        t: Option<f64>,
        #[serde(default = "one_step")]
        count: usize,
    },
    /// Inset faces (Blender's I): each smaller copy sits `distance` in from its outline, joined to it by a border of
    /// faces. Neighbouring faces inset as one region unless `individual`. `depth` also moves the inset part along the
    /// normal (+ out, - in), so inset and push/pull happen in one step.
    Inset {
        faces: Vec<Id>,
        distance: f64,
        #[serde(default)]
        depth: f64,
        #[serde(default)]
        individual: bool,
    },
    /// Push/Pull several faces at once by `distance` (+ out, - in). `mode` "region" (default): faces sharing edges move
    /// as one block along their average normal, walls only round its outline; "individual": each face along its own
    /// normal with its own walls.
    ExtrudeFaces {
        faces: Vec<Id>,
        distance: f64,
        #[serde(default)]
        mode: Option<String>,
    },
    /// Thicken faces (or every face of a `group`) into a closed solid: the far layer is `distance` away along the
    /// faces' side (negative: the other way), the same thickness all over a curved surface, with walls along the
    /// borders. `both_sides`: `distance` in all, half each side.
    Thicken {
        #[serde(default)]
        faces: Vec<Id>,
        #[serde(default)]
        group: Option<Id>,
        distance: f64,
        #[serde(default)]
        both_sides: bool,
    },
    /// Joint Push/Pull: the faces move `distance` along joined normals (neighbours stay joined), with new faces only
    /// along the selection's outer border.
    JointPushpull { faces: Vec<Id>, distance: f64 },
    /// Merge points into one: `ids` are points, or edges and faces for their corners; `at` "center" (default), "first"
    /// or "last". What collapses (faces with no area, edges of no length, doubled edges) is removed.
    MergeVertices {
        ids: Vec<Id>,
        #[serde(default)]
        at: Option<String>,
    },
    /// Merge every two points within `distance` (default 0.0001 m, at most 1 m), among `ids`' points or everything
    /// in the open group: tidies near-duplicate points left by imports.
    MergeByDistance {
        #[serde(default)]
        ids: Option<Vec<Id>>,
        #[serde(default)]
        distance: Option<f64>,
    },
    /// Shrink an edge to a point at its middle.
    CollapseEdge { edge: Id },
    /// Dissolve edges (the flat faces either side become one) and points (between two lines running straight on).
    Dissolve { ids: Vec<Id> },
    /// Knife: cut faces along a line of points lying on them (straight across a face; through the shared edge between
    /// neighbouring faces). `through`: also cut every face behind, swept along `direction` (the view; default into
    /// the first face).
    Knife {
        points: Vec<[f64; 3]>,
        #[serde(default)]
        through: bool,
        #[serde(default)]
        direction: Option<[f64; 3]>,
    },
    /// The edge ring through an edge: the edges across from each other over a strip of quads. Read-only.
    SelectRing { edge: Id },
    /// Grow (or with `shrink`, shrink) a selection of faces, edges or points by `steps` (default 1): faces by the
    /// faces sharing a point, edges by the edges sharing a point, points by the points one edge away. Read-only.
    SelectGrow {
        ids: Vec<Id>,
        #[serde(default)]
        shrink: bool,
        #[serde(default = "one_step")]
        steps: usize,
    },
    /// Every face with this material (null: unpainted) / every group and
    /// placement with this tag, in the open context. Read-only.
    SameAs {
        #[serde(default)]
        material: Option<String>,
        #[serde(default)]
        tag: Option<String>,
        #[serde(default)]
        by: String,
    },
    /// Read-only: what is in the open group (or the model), for a plugin that filters or widens a selection: `faces`
    /// (`id`, `area`, `material`, `tag`: its group's), `edges` (`id`, `length`, `curve`), `groups` (`id`, `name`, `tag`)
    /// and `instances` (`id`, `name`, `component`, `tag`). Hidden things and soft edges are left out. `kinds` limits it to
    /// some of those lists; each list stops at 100,000 (`truncated` names those that were cut).
    Entities {
        #[serde(default)]
        kinds: Vec<String>,
    },
    /// Resize the model (or the open group) by `factor` (Tape Measure: measure
    /// something, type its real length).
    Resize { factor: f64 },
    /// A named section plane through `origin`, keeping the side `normal`
    /// points to; it becomes the active cut (the only one, unless `add`: then it cuts together with the planes already
    /// cutting). Named "Section N" when unnamed.
    SectionPlane {
        #[serde(default)]
        name: Option<String>,
        origin: [f64; 3],
        normal: [f64; 3],
        #[serde(default)]
        add: bool,
    },
    /// Change a section plane: rename, move, switch it on or off, or delete. `active: true` adds it to the planes cutting
    /// (several cut at once: the model keeps what is on the keep side of every one); with `exclusive` it becomes the only one.
    SectionEdit {
        id: Id,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        origin: Option<[f64; 3]>,
        #[serde(default)]
        normal: Option<[f64; 3]>,
        #[serde(default)]
        active: Option<bool>,
        #[serde(default)]
        exclusive: bool,
        #[serde(default)]
        delete: bool,
    },
    /// No section cut (the planes stay, ready to switch back on).
    SectionOff,
    /// Move the drawing axes (the Axes tool): origin, red direction, green
    /// direction (made square to red). `reset`: back to the default. Whose axes: `id` (a group or a component
    /// placement), else the group or component open for editing, else the model's.
    SetAxes {
        #[serde(default)]
        id: Option<Id>,
        #[serde(default)]
        origin: Option<[f64; 3]>,
        #[serde(default)]
        x: Option<[f64; 3]>,
        #[serde(default)]
        y: Option<[f64; 3]>,
        #[serde(default)]
        reset: bool,
    },
    /// Line the drawing axes up with a face: red along its longest outer edge, blue out of it. Whose axes:
    /// as `set_axes`.
    AlignAxes {
        face: Id,
        #[serde(default)]
        id: Option<Id>,
    },
    /// A finish on faces (or everything in groups): each keeps its color or
    /// image, as a material "<its material> (<label>)" with these values.
    Finish {
        ids: Vec<Id>,
        #[serde(default)]
        label: String,
        #[serde(default)]
        roughness: Option<f32>,
        #[serde(default)]
        metalness: Option<f32>,
        #[serde(default)]
        glass: Option<bool>,
        #[serde(default)]
        emission: Option<f32>,
        #[serde(default)]
        opacity: Option<f32>,
    },
    /// Component Options: the attributes a placement offers its user (those
    /// with an `_name_access` of textbox, list or view).
    Options { id: Id },
    /// Generate Report: every group and component with size, area, volume
    /// and attributes; `path` writes CSV.
    Report {
        #[serde(default)]
        path: Option<String>,
    },
    /// Classifier: mark groups / placements as an IFC type (IfcWall, IfcDoor,
    /// IfcWindow, IfcSlab, IfcRoof, IfcColumn, IfcBeam, IfcStair, ...);
    /// an empty type clears it.
    Classify { ids: Vec<Id>, class: String },
    /// IFC4 export: Project > Site > Building > Storey with every group and
    /// component as a typed, triangulated element.
    ExportIfc {
        path: String,
        #[serde(default)]
        project: Option<String>,
    },
    /// Add Location: terrain (and map imagery) of the area around lat / lon,
    /// `size` meters across, origin at ground level, +Y north.
    /// One OpenStreetMap map tile, as a data URL, for the app's map pickers (the person's command only).
    MapTile { z: u32, x: u32, y: u32 },
    AddLocation {
        lat: f64,
        lon: f64,
        /// degrees clockwise from +Y to true north (0 = +Y is north)
        #[serde(default)]
        north: f64,
        #[serde(default = "loc_size")]
        size: f64,
        #[serde(default = "loc_cells")]
        cells: usize,
        #[serde(default = "yes")]
        imagery: bool,
    },
    /// Georeference the model — set its latitude and longitude (and, optionally,
    /// which way is true north) so the sun is real for that place — without
    /// importing any terrain or map imagery. The model stays where it is.
    SetLocation {
        lat: f64,
        lon: f64,
        /// degrees clockwise from +Y to true north (0 = +Y is north)
        #[serde(default)]
        north: f64,
    },
    /// The component library: files you can place (default folder
    /// ~/Documents/SketchCraft/Library; subfolders are collections).
    Library {
        #[serde(default)]
        dir: Option<String>,
    },
    /// A thumbnail (PNG data URL) of a component in the model, a built-in
    /// asset, or a library file.
    Thumbnail {
        #[serde(default)]
        component: Option<Id>,
        #[serde(default)]
        asset: Option<String>,
        #[serde(default)]
        path: Option<String>,
        #[serde(default = "thumb_px")]
        size: u32,
    },
    /// Place a library file as a component (the same file again reuses it).
    InsertFile {
        path: String,
        at: [f64; 3],
        #[serde(default)]
        rotate: f64,
    },
    /// Save a component into the library (its parts come along).
    SaveToLibrary {
        component: Id,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        collection: Option<String>,
        #[serde(default)]
        dir: Option<String>,
    },
    /// Copy model files into the library.
    LibraryAdd {
        paths: Vec<String>,
        #[serde(default)]
        collection: Option<String>,
        #[serde(default)]
        dir: Option<String>,
    },
    /// Remove components nothing places.
    Purge,
    /// Take a material and its picture out of the model (the person's own command: an agent or a plugin can't).
    /// Faces that use it get `replace_with` (a material that exists), or the plain default look.
    DeleteMaterial {
        name: String,
        #[serde(default)]
        replace_with: Option<String>,
    },
    /// Remove every material no face uses (the person's own command).
    PurgeMaterials,
    /// Show a file or the library folder in Finder / Explorer.
    Reveal {
        #[serde(default)]
        path: Option<String>,
    },
    /// App skins in ~/Documents/SketchCraft/Skins (.sketchskin files, JSON).
    Skins,
    /// Save a skin there (`skin` is its JSON); returns the file's path.
    SaveSkin { name: String, skin: Value },
    /// Bevel (segments 1, a flat chamfer) or round (segments > 1) outside
    /// edges of solid groups by `size` meters.
    Bevel {
        edges: Vec<Id>,
        size: f64,
        #[serde(default = "one_seg")]
        segments: usize,
    },
    /// Round Corner: fillet or chamfer convex and concave edges (or the edges of `faces`) of solid groups, and the
    /// corners where three meet. `mode`: round, chamfer or corner_only. See roundcorner.rs.
    RoundCorner {
        #[serde(default)]
        edges: Vec<Id>,
        #[serde(default)]
        faces: Vec<Id>,
        radius: f64,
        #[serde(default = "eight_seg")]
        segments: usize,
        #[serde(default)]
        mode: Option<String>,
    },
    /// Split an edge into `count` equal parts.
    Divide { edge: Id, count: usize },
    /// Cut a solid group / component in two along a plane.
    Slice { id: Id, origin: [f64; 3], normal: [f64; 3] },
    /// A named material with a color (paint with it by name). Names say what
    /// it is to the photoreal renderer: glass / window, metal / steel /
    /// chrome, light / lamp; anything else is paint.
    /// `roughness` 0..1, `metalness` 0..1, `glass`, `emission`: how it looks
    /// in renders (and the viewport's physically based style).
    /// `roughness_map`, `metalness_map`, `normal_map`: pictures of a PBR set (PNG or JPEG data: URLs; "" takes one
    /// off) laid the way the material's own picture is; `normal_strength` 0..4 scales the normal map's bumps.
    Material {
        name: String,
        #[serde(default)]
        color: Option<[f32; 3]>,
        #[serde(default)]
        roughness: Option<f32>,
        #[serde(default)]
        metalness: Option<f32>,
        #[serde(default)]
        glass: Option<bool>,
        #[serde(default)]
        emission: Option<f32>,
        #[serde(default)]
        roughness_map: Option<String>,
        #[serde(default)]
        metalness_map: Option<String>,
        #[serde(default)]
        normal_map: Option<String>,
        #[serde(default)]
        normal_strength: Option<f32>,
    },
    /// Light renders with an HDRI: `data` is a Radiance .hdr file (equirectangular, up to 4096 x 2048, 16 MB) as a data: URL
    /// or base64. `rotation` degrees turns it counter-clockwise (seen from above), `strength` 0..20 scales its light (1 as
    /// drawn); either alone changes the one already set. The photoreal render and Render with Blender light the model with it
    /// and show it behind (the sun lamp is off: the picture is the light). `clear` takes it off.
    Hdri {
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        rotation: Option<f32>,
        #[serde(default)]
        strength: Option<f32>,
        #[serde(default)]
        clear: bool,
    },
    /// The model's HDRI as it is kept (the window draws it in the 3D view): `data` is the .hdr file as base64.
    HdriInfo,
    /// Is Blender installed? Where it is and its version (the person's own command: it runs a program).
    BlenderInfo {
        #[serde(default)]
        blender: Option<String>,
    },
    /// Render the view with Blender's Cycles, in the background (#318): the model goes to Blender as .glb with the
    /// camera and sun; `blender_status` follows it and hands back the PNG. The person's own command.
    RenderBlender {
        /// Blender's path (none: found in the usual places)
        #[serde(default)]
        blender: Option<String>,
        #[serde(default = "bl_samples")]
        samples: u32,
        #[serde(default)]
        sun_azimuth: Option<f64>,
        #[serde(default = "pt_altitude")]
        sun_altitude: f64,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        time: Option<String>,
        #[serde(default)]
        utc_offset: Option<f64>,
        #[serde(default = "bl_sun")]
        sun_strength: f32,
        #[serde(default = "bl_sky")]
        sky_strength: f32,
        #[serde(default = "pt_exposure")]
        exposure: f32,
        /// the sun's colour: -1 cool (blue hour) … 0 daylight … 1 warm (golden hour)
        #[serde(default)]
        warmth: f32,
        /// mist in the air, 0 (none) … 1 (the far ground nearly gone): a volume around the scene
        #[serde(default)]
        haze: f32,
        #[serde(default = "yes")]
        denoise: bool,
        #[serde(default = "yes")]
        ground: bool,
        #[serde(default)]
        ground_color: Option<String>,
        #[serde(default)]
        background: Option<String>,
        /// an .mp4 to write: render the animation (frames `start`..`end` at `fps`, as `anim_render` numbers them) as real
        /// keyframes in Blender, which writes the video itself. None: one picture, as before.
        #[serde(default)]
        video: Option<String>,
        #[serde(default)]
        start: Option<usize>,
        #[serde(default)]
        end: Option<usize>,
        #[serde(default)]
        fps: Option<f64>,
        /// stay with one camera (the options') even when the camera has keys
        #[serde(default)]
        fixed_camera: bool,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// How the Blender render is going: {running, sample, samples, stage, seconds}, and when done {image (PNG data
    /// URL), blend (the scene, to open in Blender)} or {error}. A video render says {frame, frames} and {video} when done,
    /// and gives `preview` (the newest frame) when it has moved past `have` frames.
    BlenderStatus {
        #[serde(default)]
        have: usize,
    },
    /// Stop the Blender render.
    BlenderStop,
    /// Photoreal render (path traced): sun from azimuth (degrees from north,
    /// clockwise) and altitude; `samples` per pixel (16 preview, 128+ final).
    Photoreal {
        #[serde(default)]
        out: Option<String>,
        #[serde(default = "pt_samples")]
        samples: u32,
        #[serde(default = "pt_bounces")]
        bounces: u32,
        /// sun direction; default: front-left of the view, for shadows
        #[serde(default)]
        sun_azimuth: Option<f64>,
        #[serde(default = "pt_altitude")]
        sun_altitude: f64,
        /// the real sun for the model's location (add_location; else 40°N
        /// 98°W): date "2026-06-21" and local time "15:30"
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        time: Option<String>,
        /// hours the local clock is ahead of UTC (default: from the longitude)
        #[serde(default)]
        utc_offset: Option<f64>,
        /// add `samples` more to the same render each call (it sharpens);
        /// changing the camera, size, light or model starts over
        #[serde(default)]
        progressive: bool,
        /// progressive: false when more passes follow, so the grain is only taken out of this one if that is worth the wait
        #[serde(default = "yes")]
        last_pass: bool,
        #[serde(default = "pt_sun")]
        sun_strength: f32,
        #[serde(default = "yes")]
        denoise: bool,
        #[serde(default = "pt_exposure")]
        exposure: f32,
        /// how bright the sky's light is (1 = normal, 0 = sun only)
        #[serde(default = "pt_exposure")]
        sky_strength: f32,
        /// a plain backdrop instead of the sky, as "#rrggbb" (the sky still lights the model)
        #[serde(default)]
        background: Option<String>,
        /// the ground plane under the model (false: the model floats)
        #[serde(default = "yes")]
        ground: bool,
        /// the ground's color, "#rrggbb"
        #[serde(default)]
        ground_color: Option<String>,
        /// the sun's color: -1 cool .. 0 daylight .. 1 warm (golden hour)
        #[serde(default)]
        warmth: f32,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// Model from several matched photos: corners marked in two or more
    /// photos are solved to 3D together with each photo's distance (see
    /// photomodel). Places guide points; `build` draws `edges` between them.
    PhotoSolve {
        points: Vec<crate::photomodel::PhotoPoint>,
        /// point index pairs to connect with lines (with `build`)
        #[serde(default)]
        edges: Vec<[usize; 2]>,
        /// keep this photo's distance (default: the first one marked)
        #[serde(default)]
        fixed: Option<String>,
        /// a known length: {a, b, length} (point indexes, meters)
        #[serde(default)]
        scale: Option<KnownLength>,
        #[serde(default = "yes")]
        place: bool,
        #[serde(default)]
        build: bool,
        /// make edges within a few degrees of an axis exactly square to it
        #[serde(default = "yes")]
        square: bool,
    },
    /// A smooth surface from a cage (Catmull-Clark, like Blender's
    /// Subdivision modifier): `points`, `faces` (index lists), optional
    /// per-face `materials`, sharp `creases` (index pairs), `levels` 0-5.
    Subd {
        #[serde(default)]
        name: Option<String>,
        points: Vec<[f64; 3]>,
        faces: Vec<Vec<usize>>,
        #[serde(default)]
        materials: Vec<Option<String>>,
        #[serde(default)]
        creases: Vec<[usize; 2]>,
        #[serde(default = "two")]
        levels: usize,
        /// keep the cage for SubD editing (cage_edit, the app's SubD mode)
        #[serde(default = "yes")]
        editable: bool,
        /// mirror plane for symmetric edits (found by itself when left out)
        #[serde(default)]
        symmetry: Option<crate::subd::Symmetry>,
    },
    /// Edit a subdivision object's cage, then rebuild its surface: move
    /// points ([[i, x, y, z], ...], mirrored when the cage is symmetric),
    /// crease/uncrease edges, and topology ops. One undo step.
    CageEdit {
        id: Id,
        #[serde(default)]
        moves: Vec<[f64; 4]>,
        #[serde(default = "yes")]
        mirror: bool,
        #[serde(default)]
        crease: Vec<[usize; 2]>,
        #[serde(default)]
        uncrease: Vec<[usize; 2]>,
        #[serde(default)]
        op: Option<CageOp>,
        #[serde(default)]
        levels: Option<usize>,
        /// "auto" (find the plane), "off", or an axis 0/1/2 (through the middle)
        #[serde(default)]
        symmetry: Option<Value>,
    },
    /// Smooth a group already modeled: it becomes its subdivision surface.
    /// `keep_sharp`: edges at a sharp angle stay creased.
    Subdivide {
        id: Id,
        #[serde(default = "two")]
        levels: usize,
        #[serde(default)]
        keep_sharp: bool,
    },
    /// Set the timeline: clips played in order (scenes, turntable, walk, sun).
    Timeline { clips: Vec<crate::timeline::Clip> },
    /// Every frame of the timeline: camera (and sun) per frame.
    TimelineFrames {
        #[serde(default = "anim_fps")]
        fps: f64,
    },
    /// Put keys on groups and components (object animation, see `anim`). At `time` seconds (or `frame`, at the
    /// animation's fps) each of `ids` gets a key on every channel in `channels`, whose value is the one given
    /// (`position`, `rotation` in degrees, `scale` as a number or three, `visible`, or `values` by channel name:
    /// px py pz rx ry rz sx sy sz vis), else what the animation already has there. No values and no channels keys
    /// everything as it is now (Set Key). Values are changes on top of the model; the model itself isn't moved.
    /// `interp` (linear, stepped, auto, flat) and `ease` (none, in, out, in_out) shape the curve leaving the key.
    AnimKey {
        #[serde(default)]
        ids: Vec<Id>,
        /// key the camera (the id 0): where it stands (`eye`), what it looks at (`target`) and its `fov`, degrees. What
        /// is left out is keyed as the animation has it at that time
        #[serde(default)]
        camera: bool,
        /// the camera where this saved view (scene) has it
        #[serde(default)]
        view: Option<String>,
        #[serde(default)]
        eye: Option<[f64; 3]>,
        #[serde(default)]
        target: Option<[f64; 3]>,
        #[serde(default)]
        fov: Option<f64>,
        #[serde(default)]
        time: Option<f64>,
        #[serde(default)]
        frame: Option<f64>,
        #[serde(default)]
        channels: Option<Vec<String>>,
        #[serde(default)]
        position: Option<[f64; 3]>,
        #[serde(default)]
        rotation: Option<[f64; 3]>,
        #[serde(default)]
        scale: Option<Value>,
        #[serde(default)]
        visible: Option<bool>,
        #[serde(default)]
        values: Option<std::collections::BTreeMap<String, f64>>,
        #[serde(default)]
        interp: Option<crate::anim::Interp>,
        #[serde(default)]
        ease: Option<crate::anim::Ease>,
    },
    /// Remove keys: of `ids` (or `all: true` for every object), only on `channels` and only the key at `time`/`frame`
    /// when given. A track left with no keys goes.
    AnimClear {
        #[serde(default)]
        ids: Option<Vec<Id>>,
        #[serde(default)]
        all: bool,
        /// the camera's keys (the id 0)
        #[serde(default)]
        camera: bool,
        #[serde(default)]
        channels: Option<Vec<String>>,
        #[serde(default)]
        time: Option<f64>,
        #[serde(default)]
        frame: Option<f64>,
    },
    /// The playback settings: `fps`, and the range played (`start`, `end` in seconds; null puts it back to the first
    /// and last key).
    AnimRange {
        #[serde(default)]
        fps: Option<f64>,
        #[serde(default, deserialize_with = "opt_opt")]
        start: Option<Option<f64>>,
        #[serde(default, deserialize_with = "opt_opt")]
        end: Option<Option<f64>>,
    },
    /// Show the model posed at `time` seconds (or `frame`) in the view, and in pictures and renders, without changing
    /// the model (nothing is saved or put on the undo list); no time puts it back. Any other change to the model
    /// ends it, so edits always land on the model as it is.
    AnimShow {
        #[serde(default)]
        time: Option<f64>,
        #[serde(default)]
        frame: Option<f64>,
    },
    /// Read-only: the curve of `channels` (default: those of `id` with keys) of one animated object, `samples` values
    /// from `from` to `to` seconds (default: the range): for drawing a graph.
    AnimCurve {
        id: Id,
        #[serde(default)]
        channels: Option<Vec<String>>,
        #[serde(default)]
        from: Option<f64>,
        #[serde(default)]
        to: Option<f64>,
        #[serde(default = "curve_samples")]
        samples: usize,
    },
    /// Render the animation to `path` (.gif or .mp4, the latter needs ffmpeg): every frame of the range at `fps`
    /// (default the animation's), the model posed at its time, seen through the keyed camera if there is one. Render options apply (camera, width, height...). The
    /// person's alone, like `animate`.
    AnimExport {
        path: String,
        #[serde(default)]
        fps: Option<f64>,
        /// stay with one camera (the options') even when the camera has keys
        #[serde(default)]
        fixed_camera: bool,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// Render the animation as a video, in the background (#412): each frame of `start`..`end` (numbered from the start of the
    /// animation's range; default all of it) at `fps` (default the animation's), the model posed at its time, drawn with the
    /// photoreal path tracer through the keyed camera (one camera when it has no keys), joined by ffmpeg into an H.264 .mp4 at `path`. `anim_render_status` follows
    /// it. The look options are `photoreal`'s. Never touches the model. The person's alone (it writes a file and starts
    /// ffmpeg).
    AnimRender {
        path: String,
        #[serde(default)]
        start: Option<usize>,
        #[serde(default)]
        end: Option<usize>,
        #[serde(default)]
        fps: Option<f64>,
        #[serde(default = "pt_samples")]
        samples: u32,
        #[serde(default = "pt_bounces")]
        bounces: u32,
        #[serde(default)]
        sun_azimuth: Option<f64>,
        #[serde(default = "pt_altitude")]
        sun_altitude: f64,
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        time: Option<String>,
        #[serde(default)]
        utc_offset: Option<f64>,
        #[serde(default = "pt_sun")]
        sun_strength: f32,
        #[serde(default = "yes")]
        denoise: bool,
        #[serde(default = "pt_exposure")]
        exposure: f32,
        #[serde(default = "pt_exposure")]
        sky_strength: f32,
        #[serde(default)]
        background: Option<String>,
        #[serde(default = "yes")]
        ground: bool,
        #[serde(default)]
        ground_color: Option<String>,
        #[serde(default)]
        warmth: f32,
        /// stay with one camera (the options') even when the camera has keys
        #[serde(default)]
        fixed_camera: bool,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// How the video render is going: {running, done, total, stage, seconds}; `preview` (a small PNG data URL of the
    /// newest frame) when it has moved past `have` frames; and when over {saved, seconds_of_video}, {stopped} or
    /// {error, ffmpeg_missing}.
    AnimRenderStatus {
        #[serde(default)]
        have: usize,
    },
    /// Stop the video render (nothing is saved).
    AnimRenderStop,
    /// Save the frames of the video render as PNG pictures in `folder` (for when ffmpeg isn't installed).
    AnimRenderFrames { folder: String },
    /// Read-only: the animation: fps, range, and each animated object's keys by channel.
    AnimInfo {
        #[serde(default)]
        ids: Option<Vec<Id>>,
    },
    /// Read-only: where the animated objects are at `time` seconds (or `frame`): position, rotation (degrees), scale,
    /// visible, and the change as a 4 x 4 matrix. Moves nothing.
    AnimEval {
        #[serde(default)]
        time: Option<f64>,
        #[serde(default)]
        frame: Option<f64>,
        #[serde(default)]
        ids: Option<Vec<Id>>,
    },
    /// The app's rendered frames for a video: one PNG/JPEG data URL each...
    VideoFrame { session: String, index: usize, data: String },
    /// ...then encode them (ffmpeg) to `path` (.mp4 / .mov) and clean up.
    VideoFinish { session: String, path: String, #[serde(default = "anim_fps")] fps: f64 },
    /// Read-only: the frames of an animated GIF (Trace a GIF). `data`: the file's bytes, base64 (or a data: URL).
    /// Reply: `{width, height, frames: [{data: PNG data: URL, delay_ms}]}`. Limits: 120 frames, 4096 x 4096 canvas, 160 million
    /// pixels in all, pictures scaled to 800 px, 32 MB of pictures.
    GifFrames { data: String },
    /// Read-only: trace a floor-plan picture (Blueprint trace). `data`: the PNG or JPEG file's bytes, base64 (or a data: URL).
    /// Without `scale` the picture is only readied: `{width, height, deskew_deg, image}` (a levelled PNG data: URL, shrunk to
    /// 2400 px at most), the frame all later answers are measured in. With `scale` (pixels per metre of that picture) it is
    /// traced: `{walls, doors, passages, windows, stairs, ...}` in pixels, y down. `deskew: false` skips the levelling (for the
    /// picture the first call returned). At most 36 million pixels.
    /// Read-only: a heightmap picture (PNG or JPEG, base64 or a data: URL) as heights, for Terrain builder: the picture
    /// shrunk to at most `size` samples on its longer side (2 to 1025, default 257), grey from black 0 to white 1, rows from
    /// the top. `{width, height, heights}`. At most 36 million pixels, as trace_plan.
    ImageHeights {
        data: String,
        #[serde(default = "heightmap_side")]
        size: usize,
    },
    TracePlan {
        data: String,
        #[serde(default)]
        scale: Option<f64>,
        #[serde(default = "yes")]
        deskew: bool,
    },
    /// Render a flipbook to `path` (.gif or .mp4, the latter needs ffmpeg): each of `frames` is the tags to show
    /// (`show`) with `delay_ms`; `hide` lists every flipbook tag (turned off first); `fps` overrides the delays.
    /// Render options apply (camera, width, height...). The person's alone, like `animate`.
    FlipbookExport {
        path: String,
        frames: Vec<crate::flipbook::FlipFrame>,
        #[serde(default)]
        hide: Vec<String>,
        #[serde(default)]
        fps: Option<f64>,
        #[serde(flatten)]
        opts: RenderOpts,
    },
    /// Import a DXF drawing (text DXF): a group with a group per layer, tagged
    /// by layer; closed outlines become faces. `units` overrides the file's.
    ImportDxf {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        text: Option<String>,
        #[serde(default)]
        units: Option<String>,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
    },
    /// Import an AutoCAD DWG (through LibreDWG or the ODA File Converter, if installed).
    ImportDwg {
        path: String,
        #[serde(default)]
        units: Option<String>,
        #[serde(default)]
        at: [f64; 3],
    },
    /// Walls from an imported plan: the thin faces between wall lines, pulled up
    /// `height` meters (in the group's wall layers if it has any).
    RaiseWalls {
        group: Id,
        #[serde(default = "wall_height")]
        height: f64,
        #[serde(default = "wall_thickness")]
        max_thickness: f64,
        /// windows found on the plan: wall below the sill and above the head
        #[serde(default = "window_sill")]
        sill: f64,
        #[serde(default = "window_head")]
        head: f64,
    },
    /// Export the model as an AutoCAD DWG (3D faces, through a converter).
    ExportDwg { path: String },
    /// Project a matched photo (a saved view with a photo) onto faces, or the
    /// faces of groups: each gets a straightened texture cut from the photo.
    ProjectPhoto {
        view: String,
        ids: Vec<Id>,
        #[serde(default = "photo_px")]
        size: u32,
    },
    /// Join connected edges into one curve (picked, offset and followed as one).
    Weld { edges: Vec<Id> },
    /// Split curves back into separate edges.
    ExplodeCurve { edges: Vec<Id> },
    /// Bend, taper or twist a selection along an axis (see `deform`).
    Deform(crate::deform::Spec),
    /// Give placements of shared components their own definitions.
    MakeUnique {
        #[serde(default)]
        id: Option<Id>,
        #[serde(default)]
        ids: Vec<Id>,
    },
    ReplaceComponent {
        ids: Vec<Id>,
        #[serde(default)]
        component: Option<Id>,
        #[serde(default)]
        asset: Option<String>,
        #[serde(default)]
        align: crate::replace::Align,
    },
    ReplaceComponentFile {
        ids: Vec<Id>,
        path: String,
        #[serde(default)]
        align: crate::replace::Align,
    },
    /// Flip a surface's faces to face the same way as `face`.
    OrientFaces { face: Id },
    /// 3D text from outlines (the app traces the font): `rings` in meters in the
    /// text plane, laid at `at` along `right` and `up`, pulled `depth` (0 = flat).
    #[serde(rename = "text_3d", alias = "text3d")]
    Text3d {
        rings: Vec<Vec<[f64; 2]>>,
        at: [f64; 3],
        #[serde(default = "x_axis")]
        right: [f64; 3],
        #[serde(default = "z_axis")]
        up: [f64; 3],
        #[serde(default)]
        depth: f64,
        #[serde(default)]
        name: Option<String>,
    },
    /// How see-through a material is in the view (reference images): 0-1.
    Opacity { material: String, value: f32 },
    /// Put the model in a ready-made setting: suburban, city, park, desert,
    /// waterfront, studio; or none to take it away.
    Environment { kind: String },
    /// Where the real sun is for the model's location at a local date and time.
    Sun {
        #[serde(default)]
        date: Option<String>,
        #[serde(default)]
        time: Option<String>,
        #[serde(default)]
        utc_offset: Option<f64>,
    },
    /// Write an image the app already has (a PNG data URL) to a file.
    SaveImage { path: String, data: String },
    /// Volume of a closed group / component (m³), or not a solid.
    Volume { id: Id },
    /// Repair the geometry in one undo step and list every change: repeated and inside faces, fins on shared edges,
    /// reversed faces, flat neighbours joined, holes closed, stray lines. `ids`: groups or faces to limit it to
    /// (none: the whole model); `dry_run`: only report what it would do.
    FixModel {
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default)]
        dry_run: bool,
        #[serde(default = "yes")]
        stray_edges: bool,
    },
    /// Simplify heavy meshes (imported furniture, scans, entourage) by quadric error metric edge collapse, keeping the shape:
    /// borders, seams and sharp edges stay, nothing turns over, pictures (UVs) and materials follow, and flat neighbours are
    /// joined back into polygons. `ids`: groups (with what is nested in them), faces, placed components or component
    /// definitions (a definition is simplified once, so every placement gets it). Keep `ratio` of the triangles (0.05 = one
    /// in twenty) or `triangles` in all. `dry_run`: only count. One undo step. See `decimate.rs`.
    Decimate {
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default)]
        ratio: Option<f64>,
        #[serde(default)]
        triangles: Option<usize>,
        #[serde(default)]
        dry_run: bool,
    },
    /// An involute spur gear as its own group, axis +z through `at` (meters). Lengths in mm: `module` (tooth size),
    /// `teeth` (8+), `pressure_angle` degrees (20), `width` (face width), `bore` (0 = none).
    MakeGear {
        module: f64,
        teeth: u32,
        #[serde(default = "default_pressure_angle")]
        pressure_angle: f64,
        width: f64,
        #[serde(default)]
        bore: f64,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
    },
    /// Read-only lint: solids (groups/placements, or `ids`) that interfere, or sit closer than `min_clearance` mm (1).
    LintClearance {
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default = "default_min_clearance")]
        min_clearance: f64,
    },
    /// Read-only: is this geometry a solid, and where it isn't (open edges, shared edges, reversed faces, inward shells).
    CheckSolid {
        #[serde(default)]
        ids: Vec<Id>,
    },
    /// Read-only 3D printing check: solid, thin walls (`min_wall` mm, default 0.8), overhangs (`overhang_angle` degrees from
    /// vertical, default 45), size in mm with a wrong-units hint, and whether it fits `build` (mm x y z).
    PrintCheck {
        #[serde(default)]
        ids: Vec<Id>,
        #[serde(default)]
        min_wall: Option<f64>,
        #[serde(default)]
        overhang_angle: Option<f64>,
        #[serde(default)]
        build: Option<[f64; 3]>,
    },
    /// Import a binary FBX (7.x): `path`, or the file as base64 in `data`.
    /// The file becomes one component; each mesh a group inside it.
    ImportFbx {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
    },
    /// Self-contained glTF 2.0 (.gltf or .glb), by path or base64.
    ImportGltf {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
    },
    /// File > Import of a .sketchcraft model into the open one: `path`, or the file's text in `data`. It comes in as one
    /// component named after the file (or `name`) with its groups, nested components, materials and tags (#443).
    ImportSketchcraft {
        #[serde(default)]
        path: Option<String>,
        #[serde(default)]
        data: Option<String>,
        #[serde(default)]
        at: [f64; 3],
        #[serde(default)]
        name: Option<String>,
    },
    /// Door or Window tool: a `kind` ("door" or "window") `width` x `height` in the wall face `host`, centred near
    /// `at`; a window `sill` above the wall's foot. Cut through the wall and classed IfcDoor or IfcWindow.
    Opening {
        kind: String,
        host: Id,
        at: [f64; 3],
        width: f64,
        height: f64,
        #[serde(default = "sill_default")]
        sill: f64,
    },
    /// A placed door's or window's size and sill, and whether it can be resized.
    OpeningInfo { instance: Id },
    /// Resize a placed door or window, or move a window's sill (in a wall the Wall tool made).
    OpeningEdit {
        instance: Id,
        #[serde(default)]
        width: Option<f64>,
        #[serde(default)]
        height: Option<f64>,
        #[serde(default)]
        sill: Option<f64>,
    },
    /// What a group was made as (wall, stairs, roof, column) and the settings it remembers.
    PartInfo { group: Id },
    /// Change a remembered wall's, stair's, roof's or column's settings and remake it in place.
    Rebuild {
        group: Id,
        #[serde(default)]
        set: serde_json::Map<String, serde_json::Value>,
        #[serde(default)]
        force: bool,
    },
    /// Walls along a path: `thickness` and `height`; `closed` makes a room.
    Wall {
        points: Vec<[f64; 3]>,
        #[serde(default = "wall_t")]
        thickness: f64,
        #[serde(default = "wall_h")]
        height: f64,
        #[serde(default)]
        closed: bool,
    },
    /// Read-only: measured facts about the model, or one group and what is inside it: rooms (area, enclosed, doorways,
    /// reachable from an exterior door), closed or open solids, floating parts, overlapping parts, sizes, counts. `tolerance`
    /// in metres (default 0.01). See `checker.rs`.
    Check {
        #[serde(default)]
        group: Option<Id>,
        #[serde(default)]
        tolerance: Option<f64>,
    },
    /// Read-only: a room by name (loose: "master" finds "Primary Bedroom"): its floor area in m² and ft², perimeter, level.
    RoomInfo { name: String },
    /// A whole house from a compact plan: floors of rooms (rect or orthogonal polygon on the wall centerlines)
    /// and openings between two rooms (or a room and "outside"). See `floorplan.rs`. One undo step.
    FloorplanBuild {
        #[serde(flatten)]
        plan: serde_json::Map<String, Value>,
    },
    /// Pull a whole wall (the one `face` is a side of) `by` metres along that face's outward normal (negative: back
    /// the other way). Both sides move together so it keeps its thickness; its doors and windows ride along; walls
    /// joined to it stretch or shrink to stay joined. Refused, with the model untouched, when it can't be done cleanly.
    WallPull { face: Id, by: f64 },
    /// What pulling the wall of `face` would involve: its faces, the pull direction, and each moving point's travel per
    /// metre (the app previews with this). Read-only. A click on a wall's top (a plan view) gives a top face: pass the
    /// point `at` and the wall side nearest to it is used.
    WallInfo {
        face: Id,
        #[serde(default)]
        at: Option<[f64; 3]>,
    },
    /// Room mode: a room dragged out from corner `from` to corner `to` (the wall centre lines, on the ground plane of
    /// `from`): four walls and a floor in one group named "Room N" (on the tag "Rooms"; the walls on "Walls"). A side that
    /// lines up with a neighbouring room's wall shares it instead of doubling it, a side within one wall thickness of a
    /// neighbour's wall snaps onto it, and a room that would overlap another is refused with the model untouched.
    RoomRect {
        from: [f64; 3],
        to: [f64; 3],
        #[serde(default = "wall_t")]
        thickness: f64,
        #[serde(default = "wall_h")]
        height: f64,
        #[serde(default)]
        name: Option<String>,
        /// `new` (default): an overlap is refused. `combine`: join the room the box overlaps (outline = union).
        /// `subtract`: cut the box out of the room it overlaps.
        #[serde(default)]
        mode: crate::room::RoomMode,
    },
    /// What `room_rect` would do for these corners, without doing it: the snapped rectangle, the inside size and area,
    /// the rooms whose walls it would share, or why it would be refused. Read-only.
    RoomPreview {
        from: [f64; 3],
        to: [f64; 3],
        #[serde(default = "wall_t")]
        thickness: f64,
        #[serde(default)]
        mode: crate::room::RoomMode,
    },
    /// The rooms in the model: name, inside rectangle, area (m²) and wall thickness. Read-only.
    Rooms,
    /// A straight stair climbing `rise` along `direction` (degrees from +X).
    Stairs {
        at: [f64; 3],
        rise: f64,
        #[serde(default)]
        direction: f64,
        #[serde(default = "stair_w")]
        width: f64,
        #[serde(default = "stair_t")]
        tread: f64,
        /// how many steps (0: as many as the rise needs)
        #[serde(default)]
        steps: u32,
        /// none | left | right | both: a railing up the side
        #[serde(default = "rail_none")]
        railing: String,
        #[serde(default = "rail_h")]
        rail_height: f64,
        #[serde(default = "rail_bal")]
        baluster_spacing: f64,
    },
    /// A profile swept along a path: `profile` is a preset name (round_handrail, flat_handrail, square_rail,
    /// gutter_half_round, gutter_k_style, base_trim, crown_trim) or a loop of edge ids near the path's start; `path` is
    /// edge ids or [x, y, z] points. It keeps its settings: change them (or the path or profile) with `rebuild`.
    ProfileSweep {
        path: Vec<serde_json::Value>,
        #[serde(default)]
        profile: serde_json::Value,
        #[serde(default = "one_f")]
        scale: f64,
        #[serde(default)]
        closed: Option<bool>,
    },
    /// A railing along a path (edge ids or [x, y, z] points): posts at the ends, corners and every `post_spacing`,
    /// balusters between them every `baluster_spacing` (0: none), a top rail swept from `rail_profile` (or "none") and an
    /// optional bottom rail. Every part is a group. It keeps its settings: change them with `rebuild`.
    Railing {
        path: Vec<serde_json::Value>,
        #[serde(default)]
        closed: Option<bool>,
        #[serde(default = "rail_h")]
        height: f64,
        #[serde(default = "rail_post_sp")]
        post_spacing: f64,
        #[serde(default = "rail_bal")]
        baluster_spacing: f64,
        #[serde(default = "rail_post_sz")]
        post_size: f64,
        #[serde(default = "rail_bal_sz")]
        baluster_size: f64,
        #[serde(default = "rail_profile")]
        rail_profile: String,
        #[serde(default)]
        bottom_rail: bool,
    },
    /// A roof over a flat face: kind gable | hip | shed, pitch in degrees.
    Roof {
        face: Id,
        #[serde(default = "gable")]
        kind: String,
        #[serde(default = "pitch")]
        pitch: f64,
        #[serde(default = "overhang")]
        overhang: f64,
        #[serde(default = "roof_t")]
        thickness: f64,
    },
    /// A square (or `round`) column.
    Column {
        at: [f64; 3],
        #[serde(default = "col_size")]
        size: f64,
        #[serde(default = "wall_h")]
        height: f64,
        #[serde(default)]
        round: bool,
    },
    /// Place a built-in asset (door, window, garage_door, tree, palm, car, streetlight, bench, hydrant).
    Insert {
        asset: String,
        at: [f64; 3],
        #[serde(default)]
        rotate: f64,
        /// the face it's placed on (doors and windows cut their opening there)
        #[serde(default)]
        host: Option<Id>,
    },
    /// List the built-in assets.
    Assets,
    /// Projection mapping: lay a material's picture on faces (`faces`, or every face of the group `entity`) with a
    /// projection: planar | box | cylinder | sphere, or `clear` to go back to the material's own placement.
    /// `material` paints them with it first. `origin` [x,y,z]; `axis` [x,y,z] (planar: the direction the projector
    /// shines; box, cylinder, sphere: the up axis); `scale` (size factor, 1); `rotation` (degrees); `fit` (cover the
    /// selection once: default for cylinder and sphere). One undo step.
    TextureProject {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        mode: String,
        #[serde(default)]
        material: Option<String>,
        #[serde(default)]
        origin: Option<[f64; 3]>,
        #[serde(default)]
        axis: Option<[f64; 3]>,
        #[serde(default)]
        scale: Option<f64>,
        #[serde(default)]
        rotation: Option<f64>,
        #[serde(default)]
        fit: Option<bool>,
    },
    /// The texture coordinates projection mapping gave these faces: per face, one [u, v] per corner of its outer loop
    /// (null: the face has none). Read-only.
    TextureUv { faces: Vec<Id> },
    /// Vertex painting: one brush stroke on `faces` (or every face of the group `entity`). Every face corner within
    /// `radius` metres of a stroke point (`points`, world [x,y,z]) blends toward `color` ([r,g,b] or [r,g,b,a], 0..1)
    /// by `strength` (0..1, default 1) times the falloff (`smooth` default, `linear`, `hard`). Without `points` the whole
    /// selection is filled. `erase` paints toward white (no tint) instead. One undo step.
    VertexPaint {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        color: Option<Vec<f32>>,
        #[serde(default)]
        points: Option<Vec<[f64; 3]>>,
        #[serde(default)]
        radius: Option<f64>,
        #[serde(default)]
        strength: Option<f64>,
        #[serde(default)]
        falloff: Option<String>,
        #[serde(default)]
        erase: bool,
    },
    /// Take vertex colours off faces (or every face of the group `entity`). One undo step.
    VertexPaintClear {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
    },
    /// The vertex colours of these faces (or of a group or placed component: all its faces): per face, one [r,g,b,a] per corner of its outer loop (null: none). Read-only.
    VertexColors { faces: Vec<Id> },
    /// Position Texture: move, rotate, scale or skew the picture on faces (`face`, or `faces`). Either `transform`
    /// ({offset [du, dv] metres, rotation degrees, scale n or [su, sv], skew degrees n or [along u, along v], pivot [u, v]
    /// metres; default the face's middle}, applied in the picture's own plane), or `matrix` [a, b, c, d, e, f] (p' =
    /// [a c; b d] p + [e f], picture metres), or `reset` (back to the material's own placement; with a transform or matrix too, the change is made from that placement). Rewrites the faces'
    /// own texture coordinates, so it works on a painted-through or projected face alike. One undo step.
    TexturePosition {
        #[serde(default)]
        face: Option<Id>,
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        transform: Option<TexTransform>,
        #[serde(default)]
        matrix: Option<[f64; 6]>,
        #[serde(default)]
        reset: bool,
    },
    /// What Position needs to draw its pins for one face: the corners' points, their picture-space coordinates (metres),
    /// the tile size. Read-only.
    /// `default`: as it would be after a reset (the material's own placement).
    TextureFrame {
        face: Id,
        #[serde(default)]
        default: bool,
    },
    /// Texture painting: make a paint texture (a new material with an embedded PNG, `size` pixels square, default 1024) and wear it
    /// on `faces` (or the group `entity`). The faces need their own UVs that don't overlap and stay in 0..1; with `unwrap`
    /// they are unwrapped first when they don't (otherwise the call is refused and says why). `base`: [r,g,b] 0..1 (default
    /// white), or "material" to bake the faces' present picture or colour through the new UVs. `name`: the material's name.
    /// One undo step.
    TexturePaintNew {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        size: Option<u32>,
        #[serde(default)]
        base: Option<serde_json::Value>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        unwrap: bool,
    },
    /// One brush stroke on a paint texture's pixels. Either `points` ([[x,y,z]...] world metres) with `radius` (metres): the brush
    /// is projected in 3D onto the texels of `faces` / `entity` (default: every face wearing `material`), across UV seams; or
    /// `uv_points` ([[u,v]...] tiles) with `uv_radius` (in tiles of the picture's width): painted straight on the picture.
    /// `fill: true` paints every texel of the faces. `color` [r,g,b] 0..1; `hardness` 0..1 (default 0.5); `opacity` 0..1 (default 1);
    /// `erase` paints back toward the material's base colour. The stroke's weight is the strongest dab, never a sum. One undo step.
    TexturePaintStroke {
        material: String,
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        points: Option<Vec<[f64; 3]>>,
        #[serde(default)]
        radius: Option<f64>,
        #[serde(default)]
        uv_points: Option<Vec<[f64; 2]>>,
        #[serde(default)]
        uv_radius: Option<f64>,
        #[serde(default)]
        fill: bool,
        #[serde(default)]
        color: Option<Vec<f32>>,
        #[serde(default)]
        hardness: Option<f64>,
        #[serde(default)]
        opacity: Option<f64>,
        #[serde(default)]
        erase: bool,
    },
    /// Can these faces be painted? Per the faces' own UVs: `without` (face ids with none), `overlap`, `outside` (leave 0..1), `paintable`. Read-only.
    TexturePaintStatus {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
    },
    /// Read a block of a material's pixels: `x`, `y`, `w`, `h` (at most 4096 pixels; default the top-left 1 x 1) as [r,g,b,a] 0..255
    /// rows, plus the picture's size and a `hash` of all its pixels. Read-only.
    TexturePixels {
        material: String,
        #[serde(default)]
        x: Option<u32>,
        #[serde(default)]
        y: Option<u32>,
        #[serde(default)]
        w: Option<u32>,
        #[serde(default)]
        h: Option<u32>,
    },
    /// Mark (`on`, default true) or clear UV seams. Either `edges`, or `auto` (degrees) with `faces` / `entity`: the edges
    /// inside those faces whose faces meet at more than that angle. Seams are where an unwrap cuts. One undo step.
    UvSeam {
        #[serde(default)]
        edges: Option<Vec<Id>>,
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        on: Option<bool>,
        #[serde(default)]
        auto: Option<f64>,
    },
    /// UV unwrap `faces` (or a group / placed component, `entity`): split into islands along seams (`seams`: "marked", the
    /// default, or "auto": marked plus every hard edge past `angle`), flatten each island (`method`: "conformal" (default,
    /// LSCM), "angle" (hard edges first, then LSCM), "planar_islands"), pack into 0..1 with `margin` (default 0.01).
    /// `pins`: [[face, corner, u, v]...] hold those corners in place (two or more on an island). Writes `Face.uv`.
    /// One undo step.
    UvUnwrap {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        method: Option<String>,
        #[serde(default)]
        seams: Option<String>,
        #[serde(default)]
        angle: Option<f64>,
        #[serde(default)]
        margin: Option<f64>,
        #[serde(default)]
        pins: Option<Vec<[f64; 4]>>,
    },
    /// Repack the islands of faces that already have UVs, as they are, as big as the sheet allows (`set`: 1, or 2 for the lightmap).
    UvPack {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        margin: Option<f64>,
        #[serde(default)]
        set: Option<u8>,
    },
    /// The lightmap UV channel (`Face.uv2`): an unwrap with no overlaps, packed into 0..1 with `margin` (default 0.02).
    /// Exported as TEXCOORD_1 (glTF) and a second UV layer (FBX); never drawn. `clear: true` removes it.
    UvLightmap {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        margin: Option<f64>,
        #[serde(default)]
        angle: Option<f64>,
        #[serde(default)]
        clear: bool,
    },
    /// Set the UVs of faces: `uv` maps a face id to one [u, v] per corner (outer loop, then each hole), or to null to drop
    /// them. `set` 1 (default) or 2 (lightmap). One undo step.
    UvSet {
        uv: std::collections::BTreeMap<String, Option<Vec<[f64; 2]>>>,
        #[serde(default)]
        set: Option<u8>,
    },
    /// Move UVs by an affine map (`matrix` [a, b, c, d, e, f]: p' = [a c; b d] p + [e f], in tiles) on `faces`; `vertices`
    /// limits it to the corners at those model vertices. One undo step.
    UvTransform {
        faces: Vec<Id>,
        #[serde(default)]
        vertices: Option<Vec<Id>>,
        matrix: [f64; 6],
        #[serde(default)]
        set: Option<u8>,
    },
    /// What the UV view draws for `faces` / `entity`: per face its corners' vertices and UVs, the island it belongs to, the
    /// faces without UVs and the marked seams. Read-only.
    UvInfo {
        #[serde(default)]
        faces: Option<Vec<Id>>,
        #[serde(default)]
        entity: Option<Id>,
        #[serde(default)]
        set: Option<u8>,
    },
}

/// One number for both axes, or one per axis.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(untagged)]
pub enum One2 {
    One(f64),
    Two([f64; 2]),
}

impl One2 {
    pub fn pair(self) -> [f64; 2] {
        match self {
            One2::One(a) => [a, a],
            One2::Two(p) => p,
        }
    }
}

/// The parts of a Position change; every part is optional.
#[derive(Debug, Clone, Copy, Deserialize, Default)]
pub struct TexTransform {
    #[serde(default)]
    pub offset: Option<[f64; 2]>,
    #[serde(default)]
    pub rotation: Option<f64>,
    #[serde(default)]
    pub scale: Option<One2>,
    #[serde(default)]
    pub skew: Option<One2>,
    #[serde(default)]
    pub pivot: Option<[f64; 2]>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum Factor {
    Uniform(f64),
    Axes([f64; 3]),
}

fn pt_samples() -> u32 {
    32
}

fn pt_bounces() -> u32 {
    6
}

fn pt_altitude() -> f64 {
    32.0
}

fn pt_sun() -> f32 {
    2.4
}

fn pt_exposure() -> f32 {
    1.0
}

fn eight_seg() -> usize {
    8
}

fn one_seg() -> usize {
    1
}

fn thumb_px() -> u32 {
    160
}

fn loc_size() -> f64 {
    300.0
}

fn loc_cells() -> usize {
    60
}

fn sheet_a3() -> String {
    "a3".into()
}

fn preset_permit() -> String {
    "permit".into()
}

/// `dimension_auto`'s scope: one name or a list of them.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum ScopeArg {
    One(String),
    Many(Vec<String>),
}

/// A paper size as a command gives it: a name, or millimetres.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum PaperArg {
    Name(String),
    Custom {
        w_mm: f64,
        h_mm: f64,
        #[serde(default)]
        name: String,
    },
}

/// A scale as a command gives it: 100 or "1:100".
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum ScaleArg {
    N(f64),
    Text(String),
}

/// Where a dimension's anchor goes: a point to snap to geometry, or the ids themselves.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct AnchorArg {
    /// a world point: attaches to the nearest vertex (else edge) within the tolerance
    pub point: Option<[f64; 3]>,
    pub vertex: Option<Id>,
    pub between: Option<[Id; 2]>,
    pub t: Option<f64>,
    pub curve: Option<Id>,
    pub guide: Option<Id>,
    /// component placements from the root down, for geometry inside components
    pub path: Vec<Id>,
}

/// What a paper line work command may set. All optional on an edit; a new item needs `sheet` and `pts_mm`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct LineArgs {
    /// the item to change (leave out to add one)
    pub id: Option<Id>,
    pub sheet: Option<Id>,
    /// line, polyline, arc or rect
    pub kind: Option<String>,
    pub pts_mm: Option<Vec<[f64; 2]>>,
    pub w_mm: Option<f64>,
    pub color: Option<String>,
    pub dash_mm: Option<Vec<f64>>,
    pub z: Option<i32>,
}

/// What a viewport command may set. All optional: a new viewport gets sensible defaults (see `sheets.rs`).
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct ViewportArgs {
    pub sheet: Option<Id>,
    /// x, y, width, height on the sheet, millimetres from its top left
    pub rect_mm: Option<[f64; 4]>,
    /// the N of 1:N, or "1:N"
    pub scale: Option<ScaleArg>,
    /// the model point pinned to the middle of the rect (default: the middle of the model, once; never re-fitted)
    pub anchor: Option<[f64; 3]>,
    /// degrees
    pub rotation: Option<f64>,
    /// an outline in paper mm from the rect's top left
    pub crop: Option<Vec<[f64; 2]>>,
    /// {"type":"plan","cut_z":1.2,"floor_z":0}, {"type":"elevation","dir":[0,-1,0]}, {"type":"section","origin":[..],"normal":[..]} or {"type":"view3d","eye":[..],"target":[..],"fov":40}
    pub view: Option<crate::drafting::ViewKind>,
    /// a saved view's name, or iso / top / front / back / left / right: a 3D view from there (parallel, when a scale is given)
    pub from_view: Option<String>,
    pub z: Option<i32>,
    pub opacity: Option<f64>,
    pub render: Option<crate::drafting::RenderMode>,
    pub scene: Option<String>,
    pub label: Option<String>,
    pub tags: Option<std::collections::BTreeMap<String, crate::drafting::TagOverride>>,
}

/// What `viewport_look` does.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
pub struct LookArgs {
    /// degrees: the viewer's way around the model (counter-clockwise from above), and up
    pub orbit: Option<[f64; 2]>,
    /// how far the picture moves on the paper, mm: right, down. A view to scale keeps its scale
    pub pan_mm: Option<[f64; 2]>,
    /// a factor: 2 shows things twice as big. A view to scale gets a new scale
    pub zoom: Option<f64>,
    /// the point on the sheet a zoom keeps in place (default: the middle of the viewport)
    pub at_mm: Option<[f64; 2]>,
    /// start from this look (the reply's `look`) instead of the saved one
    pub from: Option<Look>,
    /// back to the view it had before it was first moved
    pub reset: bool,
    /// change nothing; answer with the drawing it would have (as `sheet_ir`, this viewport only) and its `look`
    pub preview: bool,
    /// preview: how fine a perspective picture is, 0.5 to 6 pixels per paper mm (default 6, as printed)
    pub px_per_mm: Option<f64>,
}

/// What a viewport shows of the model, in full.
#[derive(Debug, Clone, Deserialize)]
pub struct Look {
    pub view: crate::drafting::ViewKind,
    pub anchor: [f64; 3],
    pub scale: f64,
}

/// One entry of `export_sheets`' `pages`: a saved sheet's id, or a page description.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum ExportPage {
    Saved(Id),
    Spec(crate::layout::PageSpec),
}

fn photo_distance() -> f64 {
    15.0
}

fn anim_fps() -> f64 {
    24.0
}

fn anim_transition() -> f64 {
    2.0
}

fn anim_turntable() -> f64 {
    8.0
}

fn contour_spacing() -> f64 {
    1.0
}
fn heightmap_side() -> usize {
    257
}

fn with_model() -> String {
    "model".into()
}

fn torus_segments() -> usize {
    crate::shapes::TORUS_SEGMENTS
}

fn torus_tube_segments() -> usize {
    crate::shapes::TORUS_TUBE_SEGMENTS
}

fn torus_sweep() -> f64 {
    crate::shapes::TORUS_FULL_SWEEP
}

fn circle_segments() -> usize {
    24
}

fn arc_segments() -> usize {
    12
}

fn bezier_segments() -> usize {
    16
}

fn sill_default() -> f64 {
    0.9
}

fn wall_t() -> f64 {
    0.2
}

fn wall_h() -> f64 {
    2.7
}

fn rail_none() -> String {
    "none".into()
}
fn rail_h() -> f64 {
    0.9
}
fn rail_bal() -> f64 {
    0.12
}
fn rail_post_sp() -> f64 {
    1.2
}
fn rail_post_sz() -> f64 {
    0.06
}
fn rail_bal_sz() -> f64 {
    0.025
}
fn rail_profile() -> String {
    "round_handrail".into()
}
fn one_f() -> f64 {
    1.0
}

fn stair_w() -> f64 {
    1.0
}

fn stair_t() -> f64 {
    0.28
}

fn gable() -> String {
    "gable".into()
}

fn pitch() -> f64 {
    30.0
}

fn overhang() -> f64 {
    0.4
}

fn roof_t() -> f64 {
    0.2
}

fn col_size() -> f64 {
    0.3
}

fn wall_height() -> f64 {
    2.7
}

fn wall_thickness() -> f64 {
    0.6
}

fn cloud_budget() -> usize {
    5_000_000
}

fn cloud_show() -> usize {
    2_000_000
}

fn window_sill() -> f64 {
    0.9
}

fn window_head() -> f64 {
    2.1
}

fn one() -> f64 {
    1.0
}

fn scan_detail() -> f64 {
    0.02
}

fn y_up() -> String {
    "y".into()
}

fn yes() -> bool {
    true
}

fn fov() -> f64 {
    45.0
}

fn two() -> usize {
    2
}

fn up() -> [f64; 3] {
    [0.0, 0.0, 1.0]
}

fn photo_px() -> u32 {
    1024
}

fn x_axis() -> [f64; 3] {
    [1.0, 0.0, 0.0]
}

fn z_axis() -> [f64; 3] {
    [0.0, 0.0, 1.0]
}

/// The cut fields `tag_style` takes; each optional (only what is given changes).
#[derive(Debug, Default, Deserialize)]
pub struct CutArgs {
    #[serde(default)]
    pub fill: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub outline_mm: Option<f64>,
    /// intersection priority, a whole number 0 to 999 (higher wins where cuts of different tags overlap)
    #[serde(default)]
    pub priority: Option<i64>,
}

/// The hatch fields `tag_style` takes; each optional (only what is given changes).
#[derive(Debug, Default, Deserialize)]
pub struct HatchArgs {
    #[serde(default)]
    pub pattern: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub weight_mm: Option<f64>,
    #[serde(default)]
    pub scale: Option<f64>,
    #[serde(default)]
    pub angle: Option<f64>,
    #[serde(default)]
    pub scale_mode: Option<String>,
}

/// One cell's new text (`sheet_table`).
#[derive(Debug, Deserialize)]
pub struct CellArg {
    pub row: usize,
    pub col: usize,
    pub text: String,
}

/// Rows or columns from `at`, `n` of them (default 1).
#[derive(Debug, Deserialize)]
pub struct SpanArg {
    pub at: usize,
    #[serde(default = "one_usize")]
    pub n: usize,
}

fn one_usize() -> usize {
    1
}

fn one_step() -> usize {
    1
}

fn bl_samples() -> u32 {
    64
}

fn bl_sun() -> f32 {
    2.0
}

fn bl_sky() -> f32 {
    0.15
}

/// `"start": null` (put back) is told apart from no `start` at all (leave alone).
fn opt_opt<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(d: D) -> Result<Option<Option<T>>, D::Error> {
    Option::<T>::deserialize(d).map(Some)
}

fn curve_samples() -> usize {
    200
}

/// One placement in `place_many`.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct PlaceSpot {
    pub at: [f64; 3],
    #[serde(default)]
    pub up: Option<[f64; 3]>,
    #[serde(default)]
    pub rotate: f64,
    #[serde(default = "one_f")]
    pub scale: f64,
}

/// A line on a photo, and the face it lies on: `front` (red and blue), `side` (green and blue) or `flat` (red and green).
#[derive(Clone, Debug, Deserialize)]
pub struct PhotoLine {
    pub line: [f64; 4],
    #[serde(default)]
    pub face: PhotoFace,
}

/// One real length of a scanned thing.
#[derive(Clone, Copy, Debug, Deserialize)]
pub struct ScanSize {
    #[serde(deserialize_with = "axis_xyz")]
    pub along: u8,
    pub length: f64,
}

fn axis_xyz<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<u8, D::Error> {
    let s = String::deserialize(d)?;
    "xyz".find(s.as_str()).filter(|_| s.len() == 1).map(|i| i as u8).ok_or_else(|| serde::de::Error::custom("along must be x (width), y (depth) or z (height)"))
}

/// A line on a photo whose real length is known, in metres.
#[derive(Clone, Debug, Deserialize)]
pub struct KnownSize {
    pub line: [f64; 4],
    #[serde(default)]
    pub face: PhotoFace,
    pub length: f64,
}

#[derive(Clone, Copy, Debug, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PhotoFace {
    #[default]
    Front,
    Side,
    Flat,
}

impl From<PhotoFace> for viewmath::photo::Face {
    fn from(f: PhotoFace) -> Self {
        match f {
            PhotoFace::Front => Self::Front,
            PhotoFace::Side => Self::Side,
            PhotoFace::Flat => Self::Flat,
        }
    }
}

fn default_pressure_angle() -> f64 {
    20.0
}

fn default_min_clearance() -> f64 {
    1.0
}
