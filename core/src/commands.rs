//! The command layer. Everything that changes or inspects a model goes
//! through `Engine::exec`, whether it comes from a mouse in the app, a script,
//! the CLI or an AI agent over MCP. Commands are JSON:
//!
//!   {"cmd":"rect","from":[0,0,0],"to":[8,12,0]}
//!   {"cmd":"pushpull","face":7,"distance":6}
//!
//! Each reply is JSON too: {"ok":true, ...} or {"ok":false,"error":"..."}.

use crate::export;
use crate::history::Step;
use crate::model::{Id, Model};
use crate::policy::Caller;
use crate::render;
use anyhow::{bail, Result};
use glam::DVec3;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

// `Engine::run`'s arms live in one file per area. Each works on the model being edited
// (inside `edit`, the open component's definition), borrowed field by field so an arm can
// still reach the engine's other fields; hence a macro, not a method.
macro_rules! active_model {
    ($engine:expr) => {
        match $engine.ctx {
            Some(d) => std::sync::Arc::make_mut(&mut $engine.model.definitions.get_mut(&d).unwrap().model),
            None => &mut $engine.model,
        }
    };
}

mod annotate;
mod woodworker;
mod build;
mod command;
mod draw;
mod drawings;
mod viewlook;
mod files;
mod groups;
mod library;
pub use library::exec_detached;
mod media;
mod paint;
mod projection;
mod texpaint;
mod uv;
mod vertex_paint;
mod rendering;
mod scanning;
mod sections;
mod session;
mod shape;
mod sheets;
mod tables;
mod autodraft;
mod tags;

pub use command::{Command, Factor, LookArgs};
pub use sections::cut_answer;


















fn axis_index(a: &str) -> Result<usize> {
    Ok(match a.to_ascii_lowercase().as_str() {
        "red" | "x" => 0,
        "green" | "y" => 1,
        "blue" | "z" => 2,
        _ => bail!("axis is red, green or blue (x, y, z)"),
    })
}












/// "#rrggbb" (or "rrggbb") to sRGB 0..1.
fn hex_rgb(s: &str) -> Result<[f32; 3]> {
    let h = s.trim().trim_start_matches('#');
    if h.len() != 6 || !h.chars().all(|c| c.is_ascii_hexdigit()) {
        bail!("a color is written #rrggbb, like #ffffff (got {s:?})");
    }
    let v = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).map(|x| x as f32 / 255.0);
    Ok([v(0)?, v(2)?, v(4)?])
}





impl Command {
    pub fn mutates(&self) -> bool {
        if let Command::FixModel { dry_run: true, .. } | Command::Decimate { dry_run: true, .. } | Command::PluginData { value: None, .. } = self {
            return false;
        }
        !matches!(
            self,
            Command::Faces { .. }
                | Command::Triangles { .. }
                | Command::Volume { .. }
                | Command::CheckSolid { .. }
                | Command::PrintCheck { .. }
                | Command::LintClearance { .. }
                | Command::Photoreal { .. }
                | Command::BlenderInfo { .. }
                | Command::RenderBlender { .. }
                | Command::BlenderStatus { .. }
                | Command::BlenderStop
                | Command::PhotoScanInfo { .. }
                | Command::PhotoScan { .. }
                | Command::PhotoScanStatus
                | Command::PhotoScanStop
                | Command::SaveImage { .. }
                | Command::Sun { .. }
                | Command::Library { .. }
                | Command::Thumbnail { .. }
                | Command::SaveToLibrary { .. }
                | Command::LibraryAdd { .. }
                | Command::Reveal { .. }
                | Command::Skins
                | Command::SaveSkin { .. }
                | Command::Report { .. }
                | Command::Options { .. }
                | Command::CloudData { .. }
                | Command::Connected { .. }
                | Command::SelectLoop { .. }
                | Command::SelectRing { .. }
                | Command::SelectGrow { .. }
                | Command::SameAs { .. }
                | Command::Entities { .. }
                | Command::Section { .. }
                | Command::Info
                | Command::Parts { .. }
                | Command::Quantities { .. }
                | Command::PartsLayout { .. }
                | Command::CutPlan { .. }
                | Command::ExportCutDiagrams { .. }
                | Command::ExportCutLabels { .. }
                | Command::ExportCutList { .. }
                | Command::ExportCnc { .. }
                | Command::LayOutParts { .. }
                | Command::RoomInfo { .. }
                | Command::Plugins
                | Command::PluginEnable { .. }
                | Command::PluginNetwork { .. }
                | Command::PluginFetch { .. }
                | Command::MapTile { .. }
                | Command::InstallPlugin { .. }
                | Command::PackPlugin { .. }
                | Command::CommunityPreview { .. }
                | Command::CommunityPack { .. }
                | Command::CurvePoints { .. }
                | Command::PluginSample { .. }
                | Command::RemovePlugin { .. }
                | Command::PluginLibrary
                | Command::PluginLibraryInstall { .. }
                | Command::PluginLibraryPicture { .. }
                | Command::Warehouse
                | Command::WarehouseGet { .. }
                | Command::WarehousePicture { .. }
                | Command::SaveText { .. }
                | Command::Components
                | Command::Pick { .. }
                | Command::BeginBatch
                | Command::EndBatch { .. }
                | Command::Undo
                | Command::Redo
                | Command::Render { .. }
                | Command::Save { .. }
                | Command::FileStatus { .. }
                | Command::ModelText
                | Command::ExportObj { .. }
                | Command::ExportGlb { .. } | Command::ExportGltf { .. }
                | Command::ExportWeb { .. }
                | Command::ExportFbx { .. }
                | Command::ExportStl { .. }
                | Command::Export3mf { .. }
                | Command::ExportDae { .. } | Command::ExportKmz { .. } | Command::Export3ds { .. } | Command::ExportUsdz { .. } | Command::SkpExportReport | Command::ExportSkp { .. }
                | Command::ExportIfc { .. }
                | Command::ExportSheets { .. }
                | Command::SheetsInfo { .. }
                | Command::SheetTrim { preview: true, .. }
                | Command::SheetExtend { preview: true, .. }
                | Command::ViewportLook { args: LookArgs { preview: true, .. }, .. }
                | Command::ViewportPoints { .. }
                | Command::SheetRender { .. }
                | Command::SheetIr { .. }
                | Command::DraftingStatus
                | Command::HatchPatterns { .. }
                | Command::Blueprint { .. }
                | Command::Levels
                | Command::Animate { .. }
                | Command::TimelineFrames { .. }
                | Command::AnimInfo { .. }
                | Command::AnimShow { .. }
                | Command::AnimCurve { .. }
                | Command::AnimEval { .. }
                | Command::AnimRender { .. }
                | Command::AnimRenderStatus { .. }
                | Command::AnimRenderStop
                | Command::AnimRenderFrames { .. }
                | Command::VideoFrame { .. }
                | Command::VideoFinish { .. }
                | Command::GifFrames { .. }
                | Command::TracePlan { .. }
                | Command::ImageHeights { .. }
                | Command::FlipbookExport { .. }
                | Command::ExportDwg { .. }
                | Command::ExportDxf { .. }
                | Command::ExportViewDxf { .. }
                | Command::ExportPdf { .. }
                | Command::Assets
                | Command::WallInfo { .. }
                | Command::PartInfo { .. }
                | Command::OpeningInfo { .. }
                | Command::RoomPreview { .. }
                | Command::Rooms
                | Command::Check { .. }
                | Command::TextureUv { .. }
                | Command::VertexColors { .. }
                | Command::TextureFrame { .. }
                | Command::UvInfo { .. }
                | Command::TexturePaintStatus { .. }
                | Command::TexturePixels { .. }
                | Command::HdriInfo
        )
    }
}

/// What `lay_out_parts` was asked to show.
#[derive(Clone, Debug, Default)]
pub struct LayOutRequest {
    pub ids: Vec<Id>,
    pub gap: Option<f64>,
}

/// Why a change is refused while the parts are laid out.
pub const LAID_OUT_REFUSAL: &str = "The parts are laid out to look at. Switch back to the model (View > Lay out parts) to change it.";

#[derive(Default)]
pub struct Engine {
    pub model: Model,
    undo: Vec<Step>,
    redo: Vec<Step>,
    /// Script names: `"as":"front"` on a command stores its result id,
    /// and any later `"@front"` value is replaced by it.
    pub names: HashMap<String, Id>,
    /// Component definition being edited (`edit`), if any: the one `open_path` leads to.
    pub ctx: Option<Id>,
    pub open_path: Vec<Id>,
    /// The parts are laid out flat to look at (`lay_out_parts`): which parts and what gap. Only the request is kept;
    /// the view is worked out from the model each time it is drawn, so it is never out of date. Never saved.
    pub laid_out: Option<LayOutRequest>,
    /// the view was switched on by a plugin or an agent: the person's own edit switches it off instead of being refused
    laid_out_by_other: bool,
    /// The model is shown posed at this many seconds (`anim_show`): pictures draw `anim::posed`, the model is untouched.
    /// Never saved, never undone; any other change to the model ends it.
    pub anim_at: Option<f64>,
    /// bumps on every change to the model (progressive renders start over)
    revision: u64,
    /// `revision`, less the changes that only move where the person works (Edit, Close): what the drawn scene depends on (#559)
    geo_revision: u64,
    /// a photoreal render in progress
    pt: Option<crate::pt::Progress>,
    /// a Blender render in progress or just finished (`render_blender`)
    blender_job: Option<crate::blender::Job>,
    /// photos being made into a scan, or the scan they became (`photo_scan`)
    scan_job: Option<crate::photoscan::Job>,
    /// the video render in progress or just finished (`anim_render`)
    video_job: Option<crate::animrender::VideoJob>,
    /// memory undo history may use (estimated bytes); 0: the default
    pub undo_budget: usize,
    /// what each copy of the model in the undo and redo lists measured, so a step is measured once, not on every command
    step_sizes: HashMap<(usize, usize, usize), usize>,
    /// an open batch: the model before it began, the revision then, and when
    batch: Option<(Model, u64, crate::clock::Instant)>,
    /// whose the open batch is (see `BatchKind`)
    batch_kind: BatchKind,
    /// when a command last joined the open batch (an app-made batch that goes quiet is closed, see `BATCH_IDLE_APP`)
    batch_last: Option<crate::clock::Instant>,
    /// counts batches, so an `end_batch` can say which one it means
    batch_seq: u64,
    /// what the plugin commands in the open batch have used so far: how many, and how much engine time
    batch_used: (usize, std::time::Duration),
    /// the open plugin batch used up its limits and was taken back: every command until it ends is refused
    batch_dead: bool,
    /// the component being edited when the open batch began (put back when a plugin's run ends)
    batch_path: Vec<Id>,
    /// the seconds the command now running is allowed when an agent or a plugin runs it (for the message when it is cut off)
    limit_secs: u64,
    /// another client (the app, a plugin's run) was told to wait for an agent's batch and hasn't had its turn yet
    turn_waiting: bool,
    /// when an agent's batch last closed: while someone waits, the agent's next batch waits `BATCH_TURN` after it
    agent_batch_ended: Option<crate::clock::Instant>,
    /// the model was opened with more geometry than the limit allows: it can be looked at and
    /// cut down, but nothing that adds geometry runs and it can't be saved until it is under
    pub oversize: bool,
    /// the model came from a file saved by a newer SketchCraft (see `format`): it can be looked at, but nothing changes it
    /// and nothing is saved over its file, so an older program can never damage it. New, Open and Restore end it.
    pub read_only: Option<crate::format::ReadOnly>,
    /// the last Undo (true) or Redo (false) that was refused because of another program's change, and left
    /// its step in the list: asking again skips that step
    refused: Option<bool>,
    /// the command being run comes from an agent or a plugin (tighter limits); false: the person, whose importers
    /// and terrain may use the whole model budget
    untrusted: bool,
    /// set while `environment` runs its own fixed list of commands: they run as the person (the policy check passed for the
    /// whole), but keep the limits of whoever asked for it
    nested_untrusted: bool,
    /// who made each undo step (`you`, `plugin “X”`, `an agent`), oldest first; kept the same length as `undo`
    step_origins: Vec<String>,
    /// the same for the redo list
    redo_origins: Vec<String>,
    /// who the open batch's changes are from (the last plugin to send a command into it)
    batch_origin: Option<String>,
    /// each plugin's display name by the id it runs as, looked up once (#579); emptied when plugins are installed,
    /// updated or removed
    plugin_names: HashMap<String, Option<String>>,
    /// what the last batch that a plugin made changed: who, and how many things (read by `end_batch`'s reply)
    last_batch: Option<(String, usize)>,
    /// drawings of sheet viewports and hatches kept between page views and exports (never saved; see `draft::cache`)
    pub drawings: crate::draft::cache::Drawings,
}

/// Most commands one plugin run may send (a whole run is one batch).
pub const MAX_PLUGIN_COMMANDS: usize = 10_000;

/// What `Engine::call_snapshot` keeps.
pub struct CallSnapshot {
    model: Model,
    open_path: Vec<Id>,
    names: HashMap<String, Id>,
    undo_len: usize,
    batch_open: bool,
}

/// Whose an open batch is. A batch groups ONE client's commands into one undo step; another client's commands never join it.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum BatchKind {
    /// no batch is open
    #[default]
    None,
    /// the app opened it and nothing has joined yet: the first command decides whose it is (the app's own, or a plugin's run)
    Fresh,
    /// the app's own commands (a reorder, a multi-part edit); a plugin or agent command is refused until it ends
    App,
    /// a plugin run the app opened; the person's own edit closes it (saving what it did first)
    Plugin,
    /// an agent's (an AI answer's commands); the person's own edit closes it the same way
    Agent,
}

/// A batch the app opened for its own commands that has gone quiet this long is closed (the page that opened it went
/// away). A plugin run or an agent may think for longer, so those only have `BATCH_MAX`.
pub const BATCH_IDLE_APP: std::time::Duration = std::time::Duration::from_secs(30);

/// An agent's batch that has gone this long without a command from the agent is closed (what it did so far stays one
/// undo step), so plugins are not kept waiting on an agent that has stopped.
pub const BATCH_IDLE_AGENT: std::time::Duration = std::time::Duration::from_secs(60);

/// A batch nobody closed (the app went away mid-run) is closed after this (a plugin run is
/// limited to 60 s, a Ruby replay to the same).
pub const BATCH_MAX: std::time::Duration = std::time::Duration::from_secs(150);

/// Turn-taking: when another client was told to wait for an agent's batch, the agent's next batch can begin this long
/// after its last one closed, so the one waiting gets in first. With nobody waiting, an agent begins batches freely.
pub const BATCH_TURN: std::time::Duration = std::time::Duration::from_secs(3);

/// The biggest model file `open` and Restore read (a model in memory is several times its file's size).
/// A model of the biggest size the program writes (`model::MAX_MODEL_BYTES`) is under this, with room: what the app
/// saved it can open again.
pub const MAX_OPEN_BYTES: u64 = 768 << 20;
/// What an agent's `open` reads: its own model cap (`model::MAX_MODEL_BYTES_UNTRUSTED`, 160 MB) plus the room a file has over
/// its estimate. A library part or a thumbnail is held to `library::MAX_LIBRARY_BYTES`.
pub const MAX_OPEN_BYTES_UNTRUSTED: u64 = 256 << 20;
/// The biggest OBJ file `import_obj` reads by path. The text is held whole and a mesh takes several times its size once
/// imported, so it is held to the agent's size for everyone (256 MB is some four million triangles).
pub const MAX_OBJ_BYTES: u64 = 256 << 20;

/// How long copying (copy, duplicate, array) for an agent or a plugin may take before it is stopped and put back.
/// The longest the person's own replace may take before it is put back: thousands of doors in one wall would hold the app for minutes.
pub(crate) const REPLACE_SECONDS: std::time::Duration = std::time::Duration::from_secs(30);
pub(crate) const UNTRUSTED_COPY_SECONDS: std::time::Duration = std::time::Duration::from_secs(8);
const UNDO_LIMIT: usize = 200;
/// Undo history never holds more than about this much (per-step sizes are estimates; measured with 11 MB picture
/// steps the estimate matches the live heap to within a few percent). The system holds more than the live heap, since
/// memory freed as old steps are dropped isn't all handed back at once: about 1.5 times the budget in all on macOS, so
/// the budget is set to keep that under about 800 MB.
pub const UNDO_BYTES: usize = 512 << 20;

fn uses_lent_definitions(cmd: &Command) -> bool {
    !matches!(
        cmd,
        Command::Edit { .. }
            | Command::Close { .. }
            | Command::Undo
            | Command::Redo
            | Command::BeginBatch
            | Command::EndBatch { .. }
            | Command::New { .. }
            | Command::Open { .. }
            | Command::ImportLayout { .. }
            | Command::Save { .. }
            | Command::ModelText
            | Command::Components
            | Command::SaveToLibrary { .. }
            | Command::Thumbnail { .. }
            | Command::Purge
            | Command::DeleteMaterial { .. }
            | Command::PurgeMaterials
            | Command::Resize { .. }
            | Command::MakeComponent { .. }
            | Command::MakeUnique { .. }
            | Command::ReplaceComponent { .. }
            | Command::ReplaceComponentFile { .. }
    )
}

fn v3(a: [f64; 3]) -> DVec3 {
    DVec3::from(a)
}




impl Engine {
    pub fn new() -> Self {
        Self::default()
    }

    /// What pictures of the model show: the laid-out view while the parts are laid out, otherwise the model.
    pub fn shown_model(&self) -> std::borrow::Cow<'_, Model> {
        match self.display_override() {
            Some(m) => std::borrow::Cow::Owned(m),
            None => std::borrow::Cow::Borrowed(&self.model),
        }
    }

    /// A copy of the model as pictures show it when that isn't the model itself: laid out, or posed by `anim_show`.
    pub fn display_override(&self) -> Option<Model> {
        self.laid_out_view().map(|v| v.model).or_else(|| self.posed_view())
    }

    /// The model posed at the time `anim_show` was given, while it is on and there are keys.
    pub fn posed_view(&self) -> Option<Model> {
        let t = self.anim_at?;
        // (camera keys alone move nothing in the model)
        (!self.model.anim.tracks.is_empty()).then(|| crate::anim::posed(&self.model, t))
    }

    /// The laid-out view of the model as it is now, when the parts are laid out (see `lay_out_parts`).
    pub fn laid_out_view(&self) -> Option<crate::parts_layout::LaidOutView> {
        let r = self.laid_out.as_ref()?;
        crate::parts_layout::laid_out_view(&self.model, &r.ids, r.gap).ok()
    }

    /// Run one JSON command line as the person using the app (no limits on
    /// which command, beyond the sanity checks) and return a JSON reply.
    pub fn exec_json(&mut self, line: &str) -> Value {
        self.exec_json_as(&Caller::Ui, line)
    }

    /// Run one JSON command line for `caller` (see `policy`). Never panics:
    /// bad input is an error reply, and a bug inside a command is an error
    /// reply with the model put back as it was.
    pub fn exec_json_as(&mut self, caller: &Caller, line: &str) -> Value {
        let v: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(e) => return json!({"ok": false, "error": format!("bad JSON: {e}")}),
        };
        self.exec_value_as(caller, v)
    }

    pub fn exec_value_as(&mut self, caller: &Caller, v: Value) -> Value {
        self.exec_value_as_from(caller, v, None)
    }

    /// Like `exec_value_as`; `from` names the plugin that sent the command (set by the app, never by the
    /// plugin), so the undo step it makes says who made it.
    pub fn exec_value_as_from(&mut self, caller: &Caller, v: Value, from: Option<&str>) -> Value {
        // a panic anywhere (not only inside a command) is an error reply
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.exec_value_tracked(caller, v, from))).unwrap_or_else(|_| json!({"ok": false, "error": "SketchCraft hit a bug running that."}))
    }

    /// Who an undo step is from, for the history: the person, a named plugin, or an agent.
    pub fn origin_label(caller: &Caller, from: Option<&str>) -> String {
        match caller {
            Caller::Ui => "you".into(),
            Caller::Mcp(_) => "an agent".into(),
            Caller::Plugin => match from.map(|f| f.chars().filter(|c| !c.is_control() && *c != '“' && *c != '”').take(40).collect::<String>()).filter(|f| !f.trim().is_empty()) {
                Some(n) => format!("plugin “{}”", n.trim()),
                None => "a plugin".into(),
            },
        }
    }

    /// The program is ending: a render's frames go (see `VideoJob::discard`).
    pub fn discard_video_frames(&mut self) {
        if let Some(job) = self.video_job.take() {
            job.discard();
        }
    }

    /// Who made the step Undo would take back, and the one Redo would do again.
    pub fn undo_origin(&self) -> Option<&str> {
        if self.undo.is_empty() { None } else { self.step_origins.last().map(String::as_str) }
    }
    pub fn redo_origin(&self) -> Option<&str> {
        if self.redo.is_empty() { None } else { self.redo_origins.last().map(String::as_str) }
    }

    /// The name the history shows for the plugin `from` (its plugin.json name; else its id).
    fn plugin_shown(&mut self, from: Option<&str>) -> Option<String> {
        let id = from?;
        let name = self.plugin_names.entry(id.to_string()).or_insert_with(|| crate::plugins::name_of(id)).clone();
        Some(name.unwrap_or_else(|| id.to_string()))
    }

    /// Keep each step's origin beside the step: the commands that push or take steps say who made them.
    fn exec_value_tracked(&mut self, caller: &Caller, v: Value, from: Option<&str>) -> Value {
        let cmd = v.get("cmd").and_then(Value::as_str).unwrap_or("").to_string();
        // a plugin's steps are labeled with its name; `from` (its id) still keys anything by plugin
        let shown = if matches!(caller, Caller::Plugin) { self.plugin_shown(from) } else { None };
        let label = Self::origin_label(caller, shown.as_deref());
        if PLUGIN_CHANGES.contains(&cmd.as_str()) {
            self.plugin_names.clear();
        }
        let (u0, r0) = (self.undo.len(), self.redo.len());
        // a plugin's commands inside a batch make the batch the plugin's
        if self.batch.is_some() && !matches!(caller, Caller::Ui) {
            self.batch_origin = Some(label.clone());
        }
        let mut v = v;
        // a plugin keeps its notes under its own id, the one the app runs it as, whatever the command names
        if cmd == "plugin_data" && matches!(caller, Caller::Plugin) {
            let own = from.map(plugin_key).unwrap_or_default();
            if own.is_empty() {
                return json!({"ok": false, "error": "plugin_data needs to know which plugin is asking"});
            }
            match v.get("plugin").and_then(Value::as_str) {
                Some(asked) if asked != own => return json!({"ok": false, "error": format!("a plugin can keep and read only its own data ({own})")}),
                _ => {}
            }
            v["plugin"] = json!(own);
        }
        let mut r = self.exec_value_inner(caller, v);
        // picture names come from a file: an agent reads them as data
        if matches!(caller, Caller::Mcp(_)) {
            let names: Option<Vec<String>> = r.get("skipped_pictures").and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect());
            if let Some(names) = names {
                r["skipped_pictures"] = crate::policy::untrusted_text(&names);
            }
        }
        // what a plugin kept is its text, not the engine's: an agent reads it as data
        if cmd == "plugin_data" && matches!(caller, Caller::Mcp(_)) {
            if let Some(text) = r.get("value").and_then(Value::as_str).map(String::from) {
                r["value"] = crate::policy::untrusted_text(&[text]);
            }
        }
        let (ul, rl) = (self.undo.len(), self.redo.len());
        match cmd.as_str() {
            "undo" | "redo" if r["ok"] == true => {
                let back = cmd == "undo";
                let (from_list, from_n, to_list, grew) = if back { (&mut self.step_origins, u0.saturating_sub(ul), &mut self.redo_origins, rl > r0) } else { (&mut self.redo_origins, r0.saturating_sub(rl), &mut self.step_origins, ul > u0) };
                let mut last = None;
                for _ in 0..from_n {
                    last = from_list.pop();
                }
                let who = last.unwrap_or_else(|| "an earlier change".into());
                if grew {
                    to_list.push(who.clone());
                }
                if let Some(o) = r.as_object_mut() {
                    o.insert("origin".into(), json!(who));
                }
            }
            _ => {
                while self.step_origins.len() < ul {
                    self.step_origins.push(label.clone());
                }
                self.step_origins.truncate(ul);
            }
        }
        self.redo_origins.truncate(rl);
        while self.redo_origins.len() < rl {
            self.redo_origins.insert(0, "an earlier change".into());
        }
        r
    }

    fn exec_value_inner(&mut self, caller: &Caller, mut v: Value) -> Value {
        if self.batch_expired() {
            self.end_batch();
        }
        if let Err(e) = self.batch_gate(caller, &v) {
            return json!({"ok": false, "error": e});
        }
        if let Some(e) = self.plugin_budget(caller, &v) {
            return json!({"ok": false, "error": e, "timed_out": true});
        }
        let name = v.as_object_mut().and_then(|o| o.remove("as")).and_then(|n| n.as_str().map(String::from));
        if let Err(e) = crate::policy::vet(caller, &mut v) {
            return json!({"ok": false, "error": e});
        }
        self.untrusted = !matches!(caller, Caller::Ui) || self.nested_untrusted;
        // for this command only (put back as it was when the command returns or unwinds)
        let _no_follow = crate::safety::NoFollow::set(self.untrusted);
        if let Err(e) = self.resolve(&mut v) {
            crate::policy::settle(caller, false);
            return json!({"ok": false, "error": e.to_string()});
        }
        dedupe_ids(&mut v);
        let mut limit = crate::deadline::command_seconds(v.get("cmd").and_then(Value::as_str).unwrap_or(""));
        // a plugin run's commands share one budget of engine time
        let in_plugin_run = self.batch.is_some() && matches!(caller, Caller::Plugin);
        if in_plugin_run {
            limit = limit.min(crate::deadline::call_seconds().saturating_sub(self.batch_used.1));
        }
        self.limit_secs = limit.as_secs();
        let started = crate::clock::Instant::now();
        let r = match serde_json::from_value::<Command>(v) {
            // an agent's or a plugin's command (read-only ones too) runs under the engine-wide limit; the person's has none
            Ok(cmd) if self.untrusted => crate::deadline::command_scope(limit, || self.exec(cmd)),
            Ok(cmd) => self.exec(cmd),
            Err(e) => {
                crate::policy::settle(caller, false);
                return json!({"ok": false, "error": format!("bad command: {e}")});
            }
        };
        if in_plugin_run {
            self.batch_used.1 += started.elapsed();
        }
        crate::policy::settle(caller, r["ok"] == true);
        if let (Some(n), true) = (name, r["ok"] == true) {
            if let Some(id) = ["face", "group", "instance", "guide", "dimension", "text", "sheet", "viewport"]
                .iter()
                .find_map(|k| r[*k].as_u64())
                .or_else(|| r["ids"][0].as_u64())
                .or_else(|| r["edges"][0].as_u64())
            {
                self.names.insert(n, id as Id);
            }
        }
        r
    }

    /// A plugin's run is one batch, and all of its commands share a count and a budget of engine time (the same seconds
    /// an agent's call gets). When either runs out the batch is taken back whole and everything the plugin sends until
    /// it ends is refused. Returns the refusal for this command, if any.
    fn plugin_budget(&mut self, caller: &Caller, v: &Value) -> Option<String> {
        if !matches!(caller, Caller::Plugin) || self.batch.is_none() {
            return None;
        }
        if matches!(v.get("cmd").and_then(Value::as_str), Some("begin_batch" | "end_batch")) {
            return None;
        }
        if self.batch_dead {
            return Some("This plugin run was stopped (it used up its limits) and everything it did was undone.".into());
        }
        self.batch_used.0 += 1;
        let over_count = self.batch_used.0 > MAX_PLUGIN_COMMANDS;
        let over_time = self.batch_used.1 >= crate::deadline::call_seconds();
        if !(over_count || over_time) {
            return None;
        }
        if let Some(b) = self.batch.as_mut() {
            self.model = b.0.clone();
            self.revision += 1;
            self.geo_revision += 1;
            b.1 = self.revision;
        }
        self.follow_open_path();
        self.redo.clear();
        self.redo_origins.clear();
        self.drawings.clear();
        self.batch_dead = true;
        Some(if over_count {
            format!("This plugin sent more than {MAX_PLUGIN_COMMANDS} commands in one run, so the run was stopped and everything it did was undone.")
        } else {
            format!("This plugin used its {} seconds of work, so the run was stopped and everything it did was undone.", crate::deadline::call_seconds().as_secs())
        })
    }

    /// Is the open batch past its limit: too long since it began, or (an app-made one) too long since it was last used?
    fn batch_expired(&self) -> bool {
        let Some(b) = &self.batch else { return false };
        b.2.elapsed() > BATCH_MAX || self.batch_idle_limit().is_some_and(|idle| self.batch_last.is_some_and(|t| t.elapsed() > idle))
    }

    /// How long the open batch may go without a command from its owner before it is closed (a plugin run has only
    /// `BATCH_MAX`).
    fn batch_idle_limit(&self) -> Option<std::time::Duration> {
        match self.batch_kind {
            BatchKind::Fresh | BatchKind::App => Some(BATCH_IDLE_APP),
            BatchKind::Agent => Some(BATCH_IDLE_AGENT),
            _ => None,
        }
    }

    /// The longest the open batch can still stay open.
    fn batch_left(&self) -> std::time::Duration {
        let Some(b) = &self.batch else { return std::time::Duration::ZERO };
        let total = BATCH_MAX.saturating_sub(b.2.elapsed());
        match (self.batch_idle_limit(), self.batch_last) {
            (Some(idle), Some(t)) => total.min(idle.saturating_sub(t.elapsed())),
            _ => total,
        }
    }

    /// Whose batch is open, if one is.
    pub fn batch_kind(&self) -> BatchKind {
        if self.batch.is_some() { self.batch_kind } else { BatchKind::None }
    }

    /// Would the person's own edit close the open batch (a plugin's or an agent's)? An app-made batch is the person's
    /// own, so their edits join it.
    pub fn person_edit_ends_batch(&self) -> bool {
        matches!(self.batch_kind(), BatchKind::Plugin | BatchKind::Agent)
    }

    /// Batches belong to one client: decide whether this command may run while a batch is open, and note who it joins.
    /// `begin_batch` and `end_batch` are checked in `session.rs`.
    fn batch_gate(&mut self, caller: &Caller, v: &Value) -> Result<(), String> {
        if self.batch.is_none() {
            // the client that waited for an agent's batch has its turn once it changes something (or begins a batch)
            if self.turn_waiting && !matches!(caller, Caller::Mcp(_)) {
                let name = v.get("cmd").and_then(Value::as_str).unwrap_or("");
                if name == "begin_batch" || serde_json::from_value::<Command>(v.clone()).is_ok_and(|c| c.mutates()) {
                    self.turn_waiting = false;
                }
            }
            return Ok(());
        }
        let name = v.get("cmd").and_then(Value::as_str).unwrap_or("");
        if matches!(name, "begin_batch" | "end_batch" | "undo" | "redo") || !serde_json::from_value::<Command>(v.clone()).is_ok_and(|c| c.mutates()) {
            // an agent that is still reading is still at work on its batch
            if self.batch_kind == BatchKind::Agent && matches!(caller, Caller::Mcp(_)) {
                self.batch_last = Some(crate::clock::Instant::now());
            }
            return Ok(());
        }
        let mine = match caller {
            Caller::Ui => BatchKind::App,
            Caller::Plugin => BatchKind::Plugin,
            Caller::Mcp(_) => BatchKind::Agent,
        };
        match (self.batch_kind, mine) {
            // the first command decides whose a fresh batch is
            (BatchKind::Fresh, _) => self.batch_kind = mine,
            (k, m) if k == m => {}
            // the person's edit into a plugin's or an agent's batch: the host closes that batch first (see `Live`)
            (BatchKind::Plugin | BatchKind::Agent, BatchKind::App) => {}
            (BatchKind::App, _) => return Err("The app is in the middle of its own change; try again in a moment.".into()),
            _ => {
                self.turn_waiting |= self.batch_kind == BatchKind::Agent;
                return Err(format!("Another client's batch is open (a plugin run or an agent's changes); try again when it has finished (at the latest in {} s).", self.batch_left().as_secs().max(1)));
            }
        }
        self.batch_last = Some(crate::clock::Instant::now());
        Ok(())
    }

    /// Is a batch (see `BeginBatch`) open?
    pub fn in_batch(&self) -> bool {
        self.batch.is_some()
    }

    #[doc(hidden)]
    pub fn expire_batch_for_test(&mut self) {
        if let Some(b) = self.batch.as_mut() {
            b.2 = crate::clock::Instant::now() - BATCH_MAX - std::time::Duration::from_secs(1);
        }
    }

    /// As if the open batch's owner sent its last command `secs` seconds ago.
    #[doc(hidden)]
    pub fn quiet_batch_for_test(&mut self, secs: u64) {
        self.batch_last = Some(crate::clock::Instant::now() - std::time::Duration::from_secs(secs));
    }

    #[doc(hidden)]
    pub fn idle_batch_for_test(&mut self) {
        self.batch_last = Some(crate::clock::Instant::now() - BATCH_IDLE_APP - std::time::Duration::from_secs(1));
    }

    /// Close a batch nobody closed in time (the page went away mid-run). True if one was closed.
    pub fn close_expired_batch(&mut self) -> bool {
        if self.batch_expired() {
            self.end_batch();
            return true;
        }
        false
    }

    /// Close a batch: everything since it began is ONE undo step.
    fn end_batch(&mut self) {
        if self.batch.is_some() && self.batch_kind == BatchKind::Agent {
            self.agent_batch_ended = Some(crate::clock::Instant::now());
        }
        let who = self.batch_origin.take();
        let was_plugin = self.batch_kind == BatchKind::Plugin;
        if let Some((before, rev, _)) = self.batch.take() {
            // a plugin's run that was cut off (or forgot) between begin_group and end_group leaves the person where
            // they were, not inside its half-made group
            // ... and only into what is still there: a group or component the run deleted is gone, not restored
            if was_plugin {
                let group = before.active_group.filter(|g| self.model.groups.contains_key(g));
                if self.model.active_group != group {
                    self.model.active_group = group;
                    self.revision += 1;
                    self.geo_revision += 1;
                }
                let path = self.batch_path[..crate::editing::walk(&self.model, &self.batch_path).components.len()].to_vec();
                if self.open_path != path {
                    self.open_path = path;
                    self.follow_open_path();
                    self.revision += 1;
                    self.geo_revision += 1;
                }
            }
            // a batch whose commands were all refused (or changed nothing) is no step: Undo would do nothing visible
            // and every Undo after it would land one step later than the person expects
            let patch = if self.revision != rev { Some(crate::history::patch_between(&before, &self.model)) } else { None };
            if let Some(patch) = patch.filter(|p| !p.is_empty()) {
                // a plugin's run: say how much it changed (the app tells the person)
                self.last_batch = who.as_ref().map(|w| (w.clone(), patch.things()));
                self.undo.push(Step::Snap(Box::new(before)));
                self.step_origins.push(who.unwrap_or_else(|| "you".into()));
                self.redo.clear();
                self.trim_undo();
            }
        }
    }

    /// Everything needed to undo a whole call of an agent's commands (see `rollback_call`).
    pub fn call_snapshot(&self) -> CallSnapshot {
        CallSnapshot { model: self.model.clone(), open_path: self.open_path.clone(), names: self.names.clone(), undo_len: self.undo.len(), batch_open: self.batch.is_some() }
    }

    /// Put the model back as it was when `call_snapshot` was taken: what the commands of one call did is thrown
    /// away (it is not a step to undo). A batch the call opened is dropped with it.
    pub fn rollback_call(&mut self, s: CallSnapshot) {
        self.model = s.model;
        self.open_path = s.open_path;
        self.follow_open_path();
        self.names = s.names;
        self.undo.truncate(s.undo_len);
        self.step_origins.truncate(s.undo_len);
        if !s.batch_open && self.batch.is_some() {
            self.batch = None;
            self.batch_kind = BatchKind::None;
            self.batch_origin = None;
        }
        self.redo.clear();
        self.redo_origins.clear();
        self.drawings.clear();
        self.revision += 1;
        self.geo_revision += 1;
    }

    /// The model a call began with (the snapshot is consumed).
    pub fn into_snapshot_model(s: CallSnapshot) -> Model {
        s.model
    }

    /// The model as it was when the snapshot was taken.
    pub fn snapshot_model(s: &CallSnapshot) -> &Model {
        &s.model
    }

    /// An aborted call's model is replaced by `model` (the file as it stands with the call taken out): the steps the
    /// call added to the history go with it, and nothing is left to Redo. A batch the call opened is dropped.
    pub fn replace_after_call(&mut self, model: Model, undo_len: usize, batch_was_open: bool) {
        self.model = model;
        self.follow_open_path();
        self.undo.truncate(undo_len);
        self.step_origins.truncate(undo_len);
        if !batch_was_open && self.batch.is_some() {
            self.batch = None;
            self.batch_kind = BatchKind::None;
            self.batch_origin = None;
        }
        self.redo.clear();
        self.redo_origins.clear();
        self.drawings.clear();
        self.revision += 1;
        self.geo_revision += 1;
    }

    /// Was a batch open when the snapshot was taken?
    pub fn snapshot_batch_open(s: &CallSnapshot) -> bool {
        s.batch_open
    }

    /// How many undo steps there were when the snapshot was taken.
    pub fn snapshot_undo_len(s: &CallSnapshot) -> usize {
        s.undo_len
    }

    /// Close an open batch now (the person went on working): what it did becomes one undo step.
    pub fn close_batch(&mut self) {
        self.end_batch();
    }

    /// Take back, without a trace in the history, whatever steps were added after the history had `depth` of them
    /// (their change is being thrown away, for instance because another program saved first): the model goes back
    /// to what it was before them.
    pub fn drop_steps_after(&mut self, depth: usize) {
        let mut before = None;
        while self.undo.len() > depth {
            if let Some(Step::Snap(m)) = self.undo.pop() {
                before = Some(*m);
            }
        }
        if let Some(m) = before {
            let next = self.model.next_id;
            self.model = m;
            self.model.next_id = self.model.next_id.max(next);
            self.drawings.clear();
        }
    }

    /// The undo and redo lists in a form that survives the reload of a model somebody else saved
    /// (see `history`: nothing is worked out yet, so this is instant). The lists are taken out of the
    /// engine: give the result to `install_history` once the reload is over, whether it worked or not.
    pub fn history_for_reload(&mut self) -> Option<crate::history::History> {
        if self.undo.is_empty() && self.redo.is_empty() {
            return None;
        }
        let (undo, redo) = (std::mem::take(&mut self.undo), std::mem::take(&mut self.redo));
        Some(crate::history::carry(undo, redo, &self.model))
    }

    /// Put a carried history back after a reload. Returns how many steps could not be kept.
    pub fn install_history(&mut self, h: crate::history::History) -> (usize, usize) {
        self.undo = h.undo;
        self.redo = h.redo;
        // what each step was made by isn't carried across another program's save
        self.step_origins = vec!["an earlier change".to_string(); self.undo.len()];
        self.redo_origins = vec!["an earlier change".to_string(); self.redo.len()];
        self.refused = None;
        self.trim_undo();
        (h.dropped, h.dropped_redo)
    }

    /// A step that is not a whole-model copy is about to move through the model: the copy next to it on the other
    /// list (the redo step beyond an Undo, the undo step beyond a Redo) is paired with the model as it is right now, so
    /// that it survives another program's save as a set of changes instead of being let go (the copy alone says
    /// nothing about what it leads from once a patch sits between).
    fn pair_neighbour(&mut self, back: bool) {
        let other = if back { &mut self.redo } else { &mut self.undo };
        if let Some(Step::Snap(_)) = other.last() {
            if let Some(Step::Snap(m)) = other.pop() {
                let now = std::sync::Arc::new(self.model.clone());
                // Undo: the redo copy is the model one step ahead of this one; Redo: the undo copy is one step behind
                other.push(if back { Step::Stale { before: now, after: std::sync::Arc::new(*m) } } else { Step::Stale { before: std::sync::Arc::new(*m), after: now } });
            }
        }
    }

    /// Replace the whole model with `model` as one undoable step (a restore from a backup).
    pub fn replace_model(&mut self, model: Model) -> Result<crate::model::GroupRepair> {
        if self.batch.is_some() {
            bail!("a plugin is still running; try again when it has finished");
        }
        // a file that names points, placements or groups that aren't there would draw nothing but trouble
        if let Some(what) = model.broken_refs(false).first() {
            bail!("that file isn't a consistent model ({what} refers to something that isn't there), so it was not restored");
        }
        if let Err(why) = model.check_nesting(crate::nesting::MAX_EXPANDED) {
            bail!("that file can't be restored: {why}");
        }
        let mut model = model;
        model.repair_ids();
        let repair = model.repair_group_nesting();
        model.vet_pictures();
        model.vet_face_data();
        model.vet_scene_state();
        model.vet_sheets();
        // a model over the size limits is restored for viewing and cutting down, like Open: the limits never block getting work back
        model.check_sane_with(false)?;
        let over = model.over_limits();
        // ids are never handed out twice: not after a restore either (an agent or another program may still hold the ones in use now)
        model.next_id = model.next_id.max(self.model.next_id);
        let before = std::mem::replace(&mut self.model, model);
        self.undo.push(Step::Snap(Box::new(before)));
        self.redo.clear();
        self.close_all();
        self.names.clear();
        self.read_only = None;
        self.oversize = over;
        self.revision += 1;
        self.geo_revision += 1;
        self.trim_undo();
        Ok(repair)
    }

    /// How many steps Undo can go back.
    pub fn undo_depth(&self) -> usize {
        self.undo.len()
    }

    /// Bumps on every change to the model (and undo/redo); a client can tell
    /// whether a command changed anything.
    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// `revision`, but not moved by Edit or Close: when it is the same as at the last scene, the drawing of the model is too.
    pub fn geo_revision(&self) -> u64 {
        self.geo_revision
    }

    /// Build (or replace, or remove) the environment around the model: one
    /// undo step, in a locked group tagged "Environment".
    pub fn environment(&mut self, kind: &str) -> Result<Value> {
        let (was, outer) = (self.nested_untrusted, self.untrusted);
        self.nested_untrusted = outer;
        // (also when it unwinds: the command ran out of its time, say)
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.environment_inner(kind)));
        self.nested_untrusted = was;
        // the nested commands set the flag as they ran: it goes back to what the caller's own command had
        self.untrusted = outer;
        match r {
            Ok(r) => r,
            Err(p) => std::panic::resume_unwind(p),
        }
    }

    fn environment_inner(&mut self, kind: &str) -> Result<Value> {
        if self.ctx.is_some() {
            bail!("close the component you're editing first");
        }
        let before = self.model.clone();
        let depth = self.undo.len();
        let fail = |e: &mut Engine, msg: String| -> Result<Value> {
            e.model = before.clone();
            e.undo.truncate(depth);
            bail!(msg)
        };
        // the old one goes
        // Identify the generated environment by its "Environment" tag (set below), not by a name prefix,
        // so a user's own top-level group merely named e.g. "Environment notes" is never unlocked and deleted (#846/#13).
        let old: Vec<Id> = self.model.groups.iter().filter(|(_, g)| g.parent.is_none() && g.tag.as_deref() == Some("Environment")).map(|(&k, _)| k).collect();
        for g in &old {
            self.model.groups.get_mut(g).unwrap().locked = false;
        }
        if !old.is_empty() {
            self.model.delete(&old)?;
        }
        self.model.environment = None;
        self.model.active_group = None;
        if kind == "none" {
            self.undo.push(Step::Snap(Box::new(before)));
            return Ok(json!({"environment": null}));
        }
        // around what's there (or a 10 m square at the origin)
        let (lo, hi) = self.model.world_bounds().unwrap_or((DVec3::new(-5.0, -5.0, 0.0), DVec3::new(5.0, 5.0, 0.0)));
        let cmds = crate::environment::build(kind, lo, hi)?;
        let title = crate::environment::KINDS.iter().find(|k| k.0 == kind).map(|k| k.1.split(':').next().unwrap_or(kind)).unwrap_or(kind);
        let outer = self.model.begin_group(format!("Environment: {title}"));
        let saved_names = std::mem::take(&mut self.names);
        for c in cmds {
            let r = self.exec_json(&c.to_string());
            if r["ok"] != true {
                self.names = saved_names;
                return fail(self, format!("building the {kind} environment: {}", r["error"]));
            }
            // pieces made by end_group step back out to the environment group
            if self.model.active_group.is_none() {
                self.model.active_group = Some(outer);
            }
        }
        self.names = saved_names;
        self.model.active_group = None;
        // placed assets sit inside it too
        let loose: Vec<Id> = self.model.instances.iter().filter(|(k, i)| i.parent.is_none() && !before.instances.contains_key(k)).map(|(&k, _)| k).collect();
        self.model.set_parent(&loose, Some(outer))?;
        self.model.set_tag(&[outer], Some("Environment".into()))?;
        self.model.tags.entry("Environment".into()).or_insert(true);
        self.model.groups.get_mut(&outer).unwrap().locked = true;
        self.model.environment = Some(kind.to_string());
        // all of it is one undo step
        self.undo.truncate(depth);
        self.undo.push(Step::Snap(Box::new(before)));
        self.redo.clear();
        Ok(json!({"environment": kind, "group": outer}))
    }

    fn resolve(&self, v: &mut Value) -> Result<()> {
        match v {
            Value::String(s) if s.starts_with('@') => {
                let Some(id) = self.names.get(&s[1..]) else { bail!("unknown name {s}") };
                *v = json!(id);
            }
            Value::Array(a) => a.iter_mut().try_for_each(|x| self.resolve(x))?,
            Value::Object(o) => o.values_mut().try_for_each(|x| self.resolve(x))?,
            _ => {}
        }
        Ok(())
    }

    pub(crate) fn close_all(&mut self) {
        self.open_path.clear();
        self.ctx = None;
    }

    pub(crate) fn follow_open_path(&mut self) {
        let opened = crate::editing::walk(&self.model, &self.open_path);
        self.open_path.truncate(opened.components.len());
        self.ctx = opened.component;
    }

    /// Run a command. A command that fails, panics, or leaves a non-finite
    /// or absurd number in the model changes nothing (and costs no undo step),
    /// so it doesn't move the revision either.
    pub fn exec(&mut self, cmd: Command) -> Value {
        // Edit, Close, Undo and Redo aren't put back from a copy when they fail: they keep counting as they did
        let put_back = (cmd.mutates() || matches!(cmd, Command::Environment { .. })) && !matches!(cmd, Command::Edit { .. } | Command::Close { .. });
        let (revision, posed, laid_out) = (self.revision, self.anim_at.is_some(), self.laid_out.is_some());
        let r = self.exec_counted(cmd);
        self.follow_open_path();
        // (a failed command can still have ended the posed or the laid-out view, which does change what is drawn)
        if put_back && r["ok"] == false && posed == self.anim_at.is_some() && laid_out == self.laid_out.is_some() {
            self.revision = revision;
        }
        r
    }

    fn exec_counted(&mut self, cmd: Command) -> Value {
        let is_env = matches!(cmd, Command::Environment { .. });
        // a model from a newer SketchCraft is only looked at: whatever would change it, or write it out as a model file, is refused
        if let Some(ro) = &self.read_only {
            if (cmd.mutates() || is_env || matches!(cmd, Command::Undo | Command::Redo | Command::BeginBatch | Command::Save { .. })) && !matches!(cmd, Command::New { .. } | Command::Open { .. } | Command::ImportLayout { replace: true, .. }) {
                return json!({"ok": false, "error": ro.refusal(), "read_only": true});
            }
        }
        // laid out, the parts are only looked at: changes wait until the model is back (New and Open end the view)
        if self.laid_out.is_some() && (cmd.mutates() || is_env || matches!(cmd, Command::Undo | Command::Redo | Command::BeginBatch)) && !matches!(cmd, Command::New { .. } | Command::Open { .. } | Command::ImportLayout { replace: true, .. }) {
            if !self.untrusted && self.laid_out_by_other {
                // a plugin or an agent switched the view on: the person's own edit ends it rather than being refused
                self.laid_out = None;
                self.laid_out_by_other = false;
            } else {
                return json!({"ok": false, "error": LAID_OUT_REFUSAL, "laid_out": true});
            }
        }
        // a change to the model ends the posed view, so it lands on the model as it is (keys and the range keep it)
        if self.anim_at.is_some()
            && (cmd.mutates() || is_env)
            && !matches!(cmd, Command::AnimKey { .. } | Command::AnimClear { .. } | Command::AnimRange { .. })
        {
            self.anim_at = None;
        }
        let was_read_only = self.read_only.clone();
        let is_new = matches!(cmd, Command::New { .. });
        // opening a file replaces the model and the history with it: Undo must never
        // step back to a model that isn't the one on disk
        let is_open = matches!(cmd, Command::Open { .. });
        // A LayOut document opened as the model replaces it in the same way, but
        // only after the whole document has imported successfully.
        let is_replace = matches!(cmd, Command::ImportLayout { replace: true, .. });
        let replaces_model = is_open || is_replace;
        let mutates = cmd.mutates() || is_env;
        // Edit and Close only move where the person works: no copy of the model for Undo, no checks of the model, no step (#559: on a
        // big model the copy alone took a good part of a second)
        let moves_work_only = matches!(cmd, Command::Edit { .. } | Command::Close { .. });
        if mutates {
            self.refused = None;
        }
        if mutates || matches!(cmd, Command::Undo | Command::Redo) {
            self.revision += 1;
            if !matches!(cmd, Command::Edit { .. } | Command::Close { .. }) {
                self.geo_revision += 1;
            }
        }
        // everything needed to put things back as they were
        let saved = (mutates && !moves_work_only).then(|| (self.model.clone(), self.open_path.clone(), self.names.clone(), self.undo.len()));
        // Undo and Redo replace the model too: what kept drawings it reaches is worked out from the model before
        let pre_step = (matches!(cmd, Command::Undo | Command::Redo) && !self.drawings.is_empty()).then(|| self.model.clone());
        let count_before = self.model.entity_count();
        let bytes_before = if mutates && !moves_work_only { self.model.size_estimate() } else { 0 };
        let text_before = if mutates && !moves_work_only { self.model.text_bytes() } else { 0 };
        let oversize_before = self.oversize;
        // how much one command may add: the person's importers and terrain may use up to the model's total; everything
        // else (repeat commands such as `array`, and anything an agent or a plugin runs) is held to MAX_GROWTH
        let grow_cap = if self.untrusted {
            crate::model::MAX_GROWTH
        } else if matches!(cmd, Command::ImportObj { .. } | Command::ImportStl { .. } | Command::Import3mf { .. } | Command::ImportSkp { .. } | Command::ImportLayout { .. } | Command::ImportSketchcraft { .. } | Command::ImportDxf { .. } | Command::ImportDwg { .. } | Command::ImportFbx { .. } | Command::ImportGltf { .. } | Command::ImportIfc { .. } | Command::ImportCloud { .. } | Command::ImportScan { .. } | Command::TerrainGrid { .. } | Command::TerrainFromContours { .. } | Command::Open { .. }) {
            crate::model::MAX_ENTITIES
        } else {
            crate::model::MAX_GROWTH
        };
        crate::model::set_growth_limit(grow_cap);
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            if let Command::Environment { kind } = &cmd {
                // pushes its own (single) undo step
                return self.environment(kind).map(|mut v| {
                    v["ok"] = json!(true);
                    (v, false)
                });
            }
            crate::safety::take_skipped();
            self.run(cmd).map(|mut v| {
                if is_new || is_replace {
                    self.read_only = None;
                }
                // a new or opened model ends the laid-out view (a reload by `Live` puts it back)
                if is_new || replaces_model {
                    self.laid_out = None;
                    self.anim_at = None;
                    // nothing drawn or worked out for the last model is any use for this one (a kept scene copy of
                    // another document must never reach this one's sheets)
                    self.drawings.clear();
                }
                // dimensions on sheets follow what the command did, in the same undo step (see `anchors`)
                if mutates && !moves_work_only && !is_new && !replaces_model {
                    self.settle_anchors();
                    // the keys of an object that is gone go too, or the animation stays as long as they were
                    let mut anim = std::mem::take(&mut self.model.anim);
                    anim.prune(&self.model);
                    self.model.anim = anim;
                }
                v["ok"] = json!(true);
                // pictures left out of a render, an import or a projection are said, never dropped silently
                let skipped = crate::safety::take_skipped();
                if !skipped.is_empty() && v.is_object() {
                    v["skipped_pictures"] = json!(skipped);
                }
                (v, mutates)
            })
        }));
        let restore = |e: &mut Engine, saved: Option<(Model, Vec<Id>, HashMap<String, Id>, usize)>| {
            if let Some((model, open_path, names, depth)) = saved {
                e.read_only = was_read_only.clone();
                e.model = model;
                e.open_path = open_path;
                e.names = names;
                e.undo.truncate(depth);
            }
        };
        match outcome {
            Ok(Ok((v, push_undo))) => {
                if mutates && !moves_work_only {
                    // a model over the geometry limit (opened that way) may only get smaller; one command may not add more than MAX_GROWTH
                    let count = self.model.entity_count();
                    let bytes = self.model.size_estimate();
                    let text = self.model.text_bytes();
                    let within = count <= crate::model::MAX_ENTITIES && bytes <= crate::model::MAX_MODEL_BYTES && text <= crate::model::MAX_TEXT_BYTES && !self.model.attrs_over();
                    // components must not contain themselves, nest too deep or multiply past the limit (a model that did
                    // would take the program down when drawn); a model already over the limit may only get smaller
                    let nest_err =
                        self.nesting_error(replaces_model, saved.as_ref().map(|(m, ..)| m));
                    let checked = if let Some(e) = nest_err {
                        Err(e)
                    } else if replaces_model && self.oversize {
                        self.model.check_sane_with(false)
                    } else if self.oversize && within {
                        self.oversize = false;
                        self.model.check_sane_est(bytes)
                    } else if self.oversize {
                        self.model.check_sane_with(false).and_then(|_| if count > count_before || bytes > bytes_before || text > text_before { Err(anyhow::anyhow!("this model is over the size limits ({} points, edges and faces; about {} MB), so it is open for viewing and for deleting parts only; that would add more", count_before, bytes_before >> 20)) } else { Ok(()) })
                    } else if !replaces_model && count > count_before.saturating_add(grow_cap) {
                        Err(anyhow::anyhow!("that would add {} points, edges and faces at once (the limit is {}), so it was not done", count - count_before, grow_cap))
                    } else if !replaces_model && self.untrusted && bytes > bytes_before.saturating_add(crate::model::MAX_GROWTH_BYTES_UNTRUSTED) {
                        Err(anyhow::anyhow!("that would add {} MB of text, images, attributes or scan points at once (the limit for an agent or a plugin is {} MB), so it was not done", (bytes - bytes_before) >> 20, crate::model::MAX_GROWTH_BYTES_UNTRUSTED >> 20))
                    } else if !replaces_model && self.untrusted && text > crate::model::MAX_TEXT_BYTES_UNTRUSTED && text > text_before {
                        Err(anyhow::anyhow!("the model's names, notes and attributes are about {} MB; an agent or a plugin can't add more past {} MB (the person's own naming has the rest of the room), so it was not done ({})", text >> 20, crate::model::MAX_TEXT_BYTES_UNTRUSTED >> 20, self.model.text_use()))
                    } else if !replaces_model && self.untrusted && bytes > crate::model::MAX_MODEL_BYTES_UNTRUSTED && bytes > bytes_before {
                        Err(anyhow::anyhow!("the model is about {} MB; an agent or a plugin can't make it bigger past {} MB (the person can), so it was not done", bytes >> 20, crate::model::MAX_MODEL_BYTES_UNTRUSTED >> 20))
                    } else {
                        self.model.check_sane_est(bytes)
                    };
                    if let Err(e) = checked {
                        restore(self, saved);
                        self.oversize = oversize_before;
                        return json!({"ok": false, "error": e.to_string()});
                    }
                    // kept drawings this change reached are dropped (and the pages looked at last redrawn in the background)
                    if let Some((before, ..)) = &saved {
                        self.drawings_changed(before);
                    }
                    if replaces_model {
                        self.undo.clear();
                    } else if push_undo && self.batch.is_none() && v.get("unchanged") != Some(&json!(true)) {
                        // (a command that says it changed nothing, such as a `dimension_auto` with everything already
                        // there, takes no undo step)
                        if let Some((before, ..)) = saved {
                            self.undo.push(Step::Snap(Box::new(before)));
                        }
                    }
                    if v.get("unchanged") != Some(&json!(true)) {
                        self.redo.clear();
                    }
                    self.trim_undo();
                }
                if let Some(before) = &pre_step {
                    self.drawings_changed(before);
                }
                v
            }
            Ok(Err(e)) => {
                restore(self, saved);
                let mut v = json!({"ok": false, "error": e.to_string()});
                // a save refused because the file changed on disk: the app asks the person what to do (see `Save`)
                if let Some(c) = e.downcast_ref::<files::FileConflict>() {
                    v["conflict"] = json!(c.kind());
                    v["found"] = json!(c.found.map(|s| s.to_token()));
                }
                v
            }
            Err(panic) if crate::deadline::is_exceeded(&*panic) => {
                restore(self, saved);
                self.model.deadline = None;
                self.oversize = oversize_before;
                json!({"ok": false, "error": format!("that took longer than the time an agent's or a plugin's command is given ({} s), so it was stopped and nothing was changed (use fewer or simpler parts, or a smaller model, or do it in steps)", if self.limit_secs > 0 { self.limit_secs } else { crate::deadline::AGENT_COMMAND_SECONDS.as_secs() }), "timed_out": true})
            }
            Err(panic) => {
                let msg = panic.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| panic.downcast_ref::<String>().cloned()).unwrap_or_else(|| "unknown".into());
                eprintln!("sketchcraft: a command panicked: {msg}");
                restore(self, saved);
                if msg.starts_with(crate::model::IDS_OUT) {
                    return json!({"ok": false, "error": "this model has used up its ids (the counter is at the top of its range), so nothing more can be added; export it (OBJ or SketchUp) and import it into a new model. Nothing was changed."});
                }
                json!({"ok": false, "error": "SketchCraft hit a bug running that. Nothing was changed."})
            }
        }
    }

    /// Why the model as it now stands has components that can't be allowed (see `nesting`), if it does.
    fn nesting_error(&self, is_open: bool, before: Option<&Model>) -> Option<anyhow::Error> {
        if self.model.definitions.is_empty() && self.model.instances.is_empty() {
            return None;
        }
        let limit = if self.untrusted { crate::nesting::MAX_EXPANDED_UNTRUSTED } else { crate::nesting::MAX_EXPANDED };
        match self.model.expanded_count() {
            Err(p) => Some(anyhow::anyhow!("{p}, so it was not done")),
            Ok(n) if n > limit => {
                // not a new problem when the model was already this big (an agent may still delete or edit what is there)
                let was = if is_open { None } else { before.and_then(|b| b.expanded_count().ok()) };
                match was {
                    Some(w) if n <= w => None,
                    _ => Some(anyhow::anyhow!("{}. It was not done, and the model is as it was.", self.model.too_big_text(n, limit))),
                }
            }
            Ok(_) => {
                // the same limit on what the faces draw as: a face with many corners and no edges is one entry
                let t = self.model.expanded_triangles().unwrap_or(0);
                if t <= limit {
                    return None;
                }
                let was = if is_open { None } else { before.and_then(|b| b.expanded_triangles().ok()) };
                match was {
                    Some(w) if t <= w => None,
                    _ => Some(anyhow::anyhow!("{}. It was not done, and the model is as it was.", self.model.too_many_triangles_text(t, limit))),
                }
            }
        }
    }

    /// Keep undo history within `UNDO_LIMIT` steps and `UNDO_BYTES` of memory
    /// (the newest step is always kept).
    fn trim_undo(&mut self) {
        let mut memo = std::mem::take(&mut self.step_sizes);
        let mut total: usize = self.undo.iter().map(|s| step_bytes(&mut memo, s)).sum();
        while self.undo.len() > UNDO_LIMIT || (self.undo.len() > 1 && total > if self.undo_budget == 0 { UNDO_BYTES } else { self.undo_budget }) {
            total = total.saturating_sub(step_bytes(&mut memo, &self.undo[0]));
            self.undo.remove(0);
            if !self.step_origins.is_empty() {
                self.step_origins.remove(0);
            }
        }
        // what Redo holds counts against the same memory (patches are small; copies are not)
        let limit = if self.undo_budget == 0 { UNDO_BYTES } else { self.undo_budget };
        let mut redo_total: usize = self.redo.iter().map(|s| step_bytes(&mut memo, s)).sum();
        while self.redo.len() > 1 && redo_total > limit {
            redo_total = redo_total.saturating_sub(step_bytes(&mut memo, &self.redo[0]));
            self.redo.remove(0);
            if !self.redo_origins.is_empty() {
                self.redo_origins.remove(0);
            }
        }
        // forget the copies that are gone
        let live: std::collections::HashSet<(usize, usize, usize)> = self.undo.iter().chain(self.redo.iter()).flat_map(step_keys).collect();
        memo.retain(|k, _| live.contains(k));
        self.step_sizes = memo;
    }

    /// Undo (`back`) or Redo one step. A step taken since the last reload is a copy of the model; one taken before
    /// another program saved is worked out now (see `history`) and applied on top of the model as it is, touching only
    /// what that step changed. If another program's change stands in the way the step is refused with a reason and
    /// stays in the list; asking again skips it and goes one step further.
    fn step_history(&mut self, back: bool) -> Result<Value> {
        let verb = if back { "Undo" } else { "Redo" };
        let mut skipped = 0;
        loop {
            let step = if back { self.undo.pop() } else { self.redo.pop() };
            let Some(step) = step else {
                if skipped > 0 {
                    self.refused = None;
                    bail!("{verb}: {skipped} step{} couldn't be {} because another program changed what {} touched, and there is nothing further {}", if skipped == 1 { "" } else { "s" }, if back { "taken back" } else { "done again" }, if skipped == 1 { "it" } else { "they" }, if back { "back" } else { "ahead" });
                }
                bail!("nothing to {}", verb.to_lowercase())
            };
            let step = match step {
                Step::Snap(other) => {
                    // a step taken since the last reload: the model is exactly as that step left it
                    let next = self.model.next_id;
                    let was = std::mem::replace(&mut self.model, *other);
                    // ids are never handed out twice: not after Undo either (another program may have used the ones this step freed)
                    self.model.next_id = self.model.next_id.max(next);
                    let was = Step::Snap(Box::new(was));
                    if back { self.redo.push(was) } else { self.undo.push(was) }
                    self.refused = None;
                    return Ok(json!({}));
                }
                Step::Stale { before, after } => {
                    self.pair_neighbour(back);
                    let p = crate::history::patch_between(&before, &after);
                    if p.is_empty() {
                        // it changed nothing in the model's content (a view, a selection): not a step
                        continue;
                    }
                    p
                }
                Step::Patch(p) => {
                    self.pair_neighbour(back);
                    p
                }
            };
            match step.apply(&self.model, !back) {
                Ok(m) => {
                    let next = self.model.next_id;
                    self.model = m;
                    self.model.next_id = self.model.next_id.max(next);
                    if back { self.redo.push(Step::Patch(step)) } else { self.undo.push(Step::Patch(step)) }
                    self.refused = None;
                    return Ok(if skipped > 0 { json!({"skipped": skipped}) } else { json!({}) });
                }
                Err(why) => {
                    if self.refused == Some(back) {
                        // asked again after a refusal: this step is let go and the next one is tried
                        self.refused = None;
                        skipped += 1;
                        continue;
                    }
                    // kept: the other program may take its change back, and then this works
                    if back { self.undo.push(Step::Patch(step)) } else { self.redo.push(Step::Patch(step)) }
                    self.refused = Some(back);
                    bail!("{verb} stopped: this step can't be {} right now because {why} (another program changed it). The step is kept: try again after that program's change is taken back, or press {verb} again to skip this step and go one {}.", if back { "taken back" } else { "done again" }, if back { "further back" } else { "further ahead" });
                }
            }
        }
    }

    fn run(&mut self, cmd: Command) -> Result<Value> {
        // inside `edit`, geometry commands work on the component's definition
        self.follow_open_path();

        let lent = self.ctx.filter(|_| uses_lent_definitions(&cmd)).and_then(|d| crate::editing::lend(&mut self.model, d));
        let Some(lent) = lent else { return self.dispatch(cmd) };

        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.dispatch(cmd)));
        crate::editing::give_back(&mut self.model, lent);
        outcome.unwrap_or_else(|panic| std::panic::resume_unwind(panic))
    }

    /// Each area's arms live in commands/<area>.rs.
    fn dispatch(&mut self, cmd: Command) -> Result<Value> {
        match cmd {
            c @ (
                Command::New { .. } | Command::Rect { .. } | Command::Polygon { .. } | Command::Polygons { .. } | Command::Line { .. } |
                Command::Circle { .. } | Command::Torus { .. } | Command::Arc { .. } | Command::Spline { .. } | Command::Bezier { .. } | Command::CurvePoints { .. } | Command::CurveEdit { .. } | Command::MakeFaces { .. } | Command::Flatten { .. } | Command::Offset { .. } | Command::FollowMe { .. } | Command::Loft(_) | Command::Scad { .. } |
                Command::Pushpull { .. } | Command::Move { .. } | Command::Rotate { .. } | Command::Scale { .. } |
                Command::Duplicate { .. } | Command::Array { .. } | Command::Delete { .. } | Command::Reverse { .. }
            ) => self.run_draw(c),
            c @ (
                Command::Weld { .. } | Command::ExplodeCurve { .. } | Command::OrientFaces { .. } | Command::InsertLoop { .. } | Command::Inset { .. } | Command::ExtrudeFaces { .. } | Command::Thicken { .. } | Command::JointPushpull { .. } |
                Command::MergeVertices { .. } | Command::MergeByDistance { .. } | Command::CollapseEdge { .. } | Command::Dissolve { .. } | Command::Knife { .. } |
                Command::Text3d { .. } | Command::Subd { .. } | Command::CageEdit { .. } |
                Command::Subdivide { .. } | Command::FlipEdge { .. } | Command::Bevel { .. } | Command::RoundCorner { .. } |
                Command::Deform(..) | Command::Divide { .. } | Command::Slice { .. } | Command::Intersect { .. } | Command::Flip { .. } |
                Command::Solid { .. } | Command::Volume { .. } | Command::FixModel { .. } | Command::Decimate { .. } | Command::CheckSolid { .. } | Command::PrintCheck { .. } | Command::MakeGear { .. } | Command::LintClearance { .. }
            ) => self.run_shape(c),
            c @ (
                Command::RaiseWalls { .. } | Command::DoorSwing { .. } | Command::TerrainFromContours { .. } |
                Command::TerrainGrid { .. } | Command::Smoove { .. } | Command::Stamp { .. } |
                Command::Drape { .. } | Command::Wall { .. } | Command::Stairs { .. } | Command::FloorplanBuild { .. } | Command::RoomInfo { .. } | Command::Check { .. } | Command::Roof { .. } |
                Command::Column { .. } | Command::Insert { .. } | Command::Assets { .. } | Command::ProfileSweep { .. } | Command::Railing { .. } | Command::PathPoints { .. } |
                Command::WallPull { .. } | Command::WallInfo { .. } | Command::PartInfo { .. } | Command::Rebuild { .. } |
                Command::Opening { .. } | Command::OpeningInfo { .. } | Command::OpeningEdit { .. } |
                Command::RoomRect { .. } | Command::RoomPreview { .. } | Command::Rooms
            ) => self.run_build(c),
            c @ (
                Command::BeginGroup { .. } | Command::EndGroup { .. } | Command::Group { .. } |
                Command::Faces { .. } | Command::Triangles { .. } | Command::Pick { .. } | Command::Copy { .. } | Command::MakeComponent { .. } |
                Command::Place { .. } | Command::PlaceMany { .. } | Command::ComponentFaceMe { .. } | Command::ComponentCuts { .. } |
                Command::Edit { .. } | Command::Close { .. } | Command::Explode { .. } | Command::Components { .. } |
                Command::Ungroup { .. } | Command::MakeUnique { .. } | Command::ReplaceComponent { .. } | Command::ReplaceComponentFile { .. } | Command::Connected { .. } |
                Command::SelectLoop { .. } | Command::SelectRing { .. } | Command::SelectGrow { .. } |
                Command::SameAs { .. } | Command::Entities { .. } | Command::Resize { .. } | Command::SetAxes { .. } | Command::AlignAxes { .. }
            ) => self.run_groups(c),
            c @ (
                Command::Hide { .. } | Command::Unhide { .. } | Command::Tag { .. } | Command::TagVisible { .. } | Command::TagLock { .. } |
                Command::TagColor { .. } | Command::RenameTag { .. } | Command::SetParent { .. } |
                Command::TagStyle { .. } | Command::EdgeStyle { .. } | Command::HatchPattern { .. } | Command::HatchPatterns { .. } |
                Command::Lock { .. } | Command::Soften { .. } | Command::Rename { .. } | Command::Opacity { .. } |
                Command::SetAttrs { .. } | Command::Classify { .. } | Command::Reveal { .. }
            ) => self.run_tags(c),
            c @ (
                Command::Paint { .. } | Command::Texture { .. } | Command::Purge { .. } |
                Command::DeleteMaterial { .. } | Command::PurgeMaterials { .. } | Command::Skins { .. } |
                Command::SaveSkin { .. } | Command::Material { .. } | Command::Hdri { .. } | Command::HdriInfo
            ) => self.run_paint(c),
            c @ (Command::TextureProject { .. } | Command::TextureUv { .. } | Command::TexturePosition { .. } | Command::TextureFrame { .. }) => self.run_projection(c),
            c @ (Command::UvSeam { .. } | Command::UvUnwrap { .. } | Command::UvPack { .. } | Command::UvLightmap { .. } | Command::UvSet { .. } | Command::UvTransform { .. } | Command::UvInfo { .. }) => self.run_uv(c),
            c @ (Command::TexturePaintNew { .. } | Command::TexturePaintStroke { .. } | Command::TexturePaintStatus { .. } | Command::TexturePixels { .. }) => self.run_texpaint(c),
            c @ (Command::VertexPaint { .. } | Command::VertexPaintClear { .. } | Command::VertexColors { .. }) => self.run_vertex_paint(c),
            c @ (
                Command::Photoreal { .. } | Command::Render { .. } | Command::Environment { .. } |
                Command::BlenderInfo { .. } | Command::RenderBlender { .. } | Command::BlenderStatus { .. } | Command::BlenderStop |
                Command::Sun { .. } | Command::AddLocation { .. } | Command::SetLocation { .. } | Command::MapTile { .. } | Command::Thumbnail { .. } |
                Command::SaveImage { .. } | Command::AnimRender { .. } | Command::AnimRenderStatus { .. } | Command::AnimRenderStop | Command::AnimRenderFrames { .. }
            ) => self.run_rendering(c),
            c @ (Command::ImportScan { .. } | Command::PhotoScanInfo { .. } | Command::PhotoScan { .. } | Command::PhotoScanStatus | Command::PhotoScanStop) => self.run_scanning(c),
            c @ (
                Command::Section { .. } | Command::SectionPlane { .. } | Command::SectionEdit { .. } |
                Command::SectionOff { .. }
            ) => self.run_sections(c),
            c @ (Command::CutStock { .. } | Command::CutPlan { .. } | Command::ExportCutDiagrams { .. } | Command::ExportCutLabels { .. } | Command::ExportCutList { .. } | Command::CutPart { .. } | Command::ExportCnc { .. } | Command::Dado { .. } | Command::Rabbet { .. } | Command::Tenon { .. }) => self.run_woodworker(c),
            c @ (
                Command::Guide { .. } | Command::Dimension { .. } | Command::DimensionEdit { .. } | Command::Text { .. } | Command::Units { .. } |
                Command::ClearGuides { .. } | Command::ShowView { .. } | Command::SaveView { .. } | Command::SceneState { .. } | Command::ShadowFlags { .. } |
                Command::MatchPhoto { .. } | Command::DeleteView { .. } | Command::Parts { .. } | Command::Quantities { .. } | Command::PluginData { .. } | Command::PartsLayout { .. } | Command::LayOutParts { .. } |
                Command::Info { .. } | Command::ProjectPhoto { .. } | Command::PhotoSolve { .. } |
                Command::Finish { .. } | Command::Options { .. } | Command::Report { .. }
            ) => self.run_annotate(c),
            c @ (
                Command::Save { .. } | Command::FileStatus { .. } | Command::ModelText | Command::Open { .. } | Command::ExportGlb { .. } | Command::ExportGltf { .. } | Command::ExportWeb { .. } | Command::ExportFbx { .. } | Command::ExportStl { .. } | Command::Export3mf { .. } |
                Command::ImportDxf { .. } | Command::ImportDwg { .. } | Command::ExportDwg { .. } |
                Command::ExportIfc { .. } | Command::ExportDae { .. } | Command::ExportKmz { .. } | Command::Export3ds { .. } | Command::ExportUsdz { .. } | Command::SkpExportReport | Command::ExportSkp { .. } | Command::ExportDxf { .. } | Command::ExportViewDxf { .. } |
                Command::ExportPdf { .. } | Command::ImportObj { .. } | Command::ImportStl { .. } | Command::Import3mf { .. } | Command::ImportSkp { .. } | Command::ImportLayout { .. } | Command::ImportSketchcraft { .. } |
                Command::ImportCloud { .. } | Command::CloudData { .. } | Command::Cloud { .. } |
                Command::ImportIfc { .. } | Command::ImportFbx { .. } | Command::ImportGltf { .. } | Command::ExportObj { .. }
            ) => self.run_files(c),
            c @ (
                Command::Plugins { .. } | Command::PluginEnable { .. } | Command::PluginNetwork { .. } | Command::PluginFetch { .. } | Command::InstallPlugin { .. } |
                Command::CommunityPreview { .. } | Command::CommunityPack { .. } | Command::PackPlugin { .. } | Command::PluginSample { .. } | Command::RemovePlugin { .. } | Command::PluginLibrary | Command::PluginLibraryInstall { .. } |
                Command::PluginLibraryPicture { .. } | Command::Warehouse | Command::WarehouseGet { .. } | Command::WarehousePicture { .. } | Command::SaveText { .. } | Command::Library { .. } |
                Command::InsertFile { .. } | Command::SaveToLibrary { .. } | Command::LibraryAdd { .. }
            ) => self.run_library(c),
            c @ (
                Command::Animate { .. } | Command::Blueprint { .. } | Command::Levels { .. } |
                Command::Timeline { .. } | Command::TimelineFrames { .. } | Command::AnimKey { .. } | Command::AnimClear { .. } |
                Command::AnimRange { .. } | Command::AnimShow { .. } | Command::AnimCurve { .. } | Command::AnimExport { .. } | Command::AnimInfo { .. } | Command::AnimEval { .. } | Command::VideoFrame { .. } |
                Command::VideoFinish { .. } | Command::GifFrames { .. } | Command::TracePlan { .. } | Command::ImageHeights { .. } | Command::FlipbookExport { .. }
            ) => self.run_media(c),
            c @ (
                Command::Sheets { .. } | Command::ExportSheets { .. } | Command::SheetAdd { .. } | Command::SheetEdit { .. } |
                Command::SheetDelete { .. } | Command::ViewportAdd { .. } | Command::ViewportEdit { .. } | Command::ViewportLook { .. } |
                Command::SheetItemDelete { .. } | Command::SheetsInfo { .. } | Command::SheetDim { .. } | Command::SheetReattach { .. } |
                Command::SheetLine { .. } | Command::SheetText { .. } | Command::SheetTable { .. } | Command::SheetTablePaste { .. } | Command::SheetTrim { .. } | Command::SheetExtend { .. } | Command::SheetOffset { .. } |
                Command::SheetDuplicate { .. } | Command::SheetOrder { .. }
            ) => self.run_sheets(c),
            c @ (Command::ViewportPoints { .. } | Command::DimensionAuto { .. } | Command::LayoutPreset { .. } | Command::SheetRender { .. } | Command::SheetIr { .. }) => self.run_autodraft(c),
            c @ (
                Command::BeginBatch { .. } | Command::EndBatch { .. } | Command::Undo { .. } | Command::Redo { .. }
            ) => self.run_session(c),            Command::DraftingStatus => Ok(self.drafting_status()),
        }
    }
}

/// After placing: a component that cuts openings, put on a face, cuts one.
/// What happened, for the reply (null when nothing was asked).
fn place_cut(m: &mut Model, instance: Id, host: Option<Id>) -> Value {
    let Some(host) = host else { return Value::Null };
    let Some(i) = m.instances.get(&instance) else { return Value::Null };
    let (def_id, t) = (i.def, i.transform);
    let Some(d) = m.definitions.get(&def_id).filter(|d| d.cuts) else { return Value::Null };
    let def = d.model.clone();
    match crate::openings::cut(m, &def, t, host) {
        Ok(n) => json!({"faces": n}),
        Err(e) => json!({"error": e.to_string()}),
    }
}

/// A reply for a move or delete that left `left` holes of cutting components unfilled (see `Model::recut_after`).
fn holes_left(mut reply: Value, left: usize) -> Value {
    if left > 0 {
        reply["holes_left"] = json!(left);
    }
    reply
}

fn round(x: f64) -> f64 {
    (x * 1000.0).round() / 1000.0
}

/// A readable name from a download's file name: "uploads_files_2787791_Mercedes+Benz+GLS+580"
/// -> "Mercedes Benz GLS 580".
fn tidy_name(stem: &str) -> String {
    let s = stem.replace(['+', '_'], " ");
    let words: Vec<&str> = s.split_whitespace().collect();
    // drop store prefixes like "uploads files 2787791"
    let start = words.iter().position(|w| !matches!(w.to_ascii_lowercase().as_str(), "uploads" | "files" | "upload" | "file") && !w.chars().all(|c| c.is_ascii_digit())).unwrap_or(0);
    let name = words[start..].join(" ");
    if name.is_empty() { stem.to_string() } else { name }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CageOp {
    InsertLoop { edge: [usize; 2], #[serde(default = "half")] t: f64 },
    Extrude { faces: Vec<usize>, distance: f64 },
    DeleteFaces { faces: Vec<usize> },
    Merge { points: Vec<usize> },
}

fn half() -> f64 {
    0.5
}

#[derive(Debug, Clone, Deserialize)]
pub struct KnownLength {
    pub a: usize,
    pub b: usize,
    pub length: f64,
}

#[derive(serde::Serialize)]
struct SunAt {
    /// the true compass bearing of the sun (degrees clockwise from north), for showing the direction
    azimuth: f64,
    /// where the sun sits in the model: the compass azimuth turned by the location's true north, so +Y need
    /// not point north. This is what positions the sun in the scene and in a render.
    scene_azimuth: f64,
    altitude: f64,
    lat: f64,
    lon: f64,
    /// degrees clockwise from +Y to true north (0 when no location is set)
    north: f64,
    /// false: no location set, so a default (40 N, 98 W) was used
    located: bool,
    utc_offset: f64,
}

/// The real sun for the model's location at a local date ("2026-06-21") and time ("15:30").
fn sun_at(model: &Model, date: Option<&str>, time: Option<&str>, utc_offset: Option<f64>) -> Result<SunAt> {
    let located = model.location.is_some();
    let (lat, lon, north) = model.location.as_ref().map(|l| (l.lat, l.lon, l.north)).unwrap_or((40.0, -98.0, 0.0));
    let parts: Vec<&str> = date.unwrap_or("2026-06-21").split('-').collect();
    let num = |i: usize| parts.get(i).and_then(|s| s.trim().parse::<i64>().ok());
    let (Some(y), Some(mo), Some(da)) = (num(0), num(1), num(2)) else { bail!("date is year-month-day, like 2026-06-21") };
    if !(1..=12).contains(&mo) || !(1..=31).contains(&da) {
        bail!("date is year-month-day, like 2026-06-21");
    }
    let hm: Vec<&str> = time.unwrap_or("15:00").split(':').collect();
    let Some(h) = hm.first().and_then(|s| s.trim().parse::<f64>().ok()) else { bail!("time is hours:minutes, like 15:30") };
    let m = hm.get(1).and_then(|s| s.trim().parse::<f64>().ok()).unwrap_or(0.0);
    let utc_offset = utc_offset.unwrap_or((lon / 15.0).round());
    let (azimuth, altitude) = crate::pt::solar_position(lat, lon, y as i32, mo as u32, da as u32, h + m / 60.0, utc_offset);
    // the sun's place in the model turns with true north, so +Y need not point north
    let scene_azimuth = crate::geo::norm_north(azimuth + north);
    Ok(SunAt { azimuth, scene_azimuth, altitude, lat, lon, north, located, utc_offset })
}

/// A scene's or the model's shadow date and time must be ones `sun` can read.
pub(crate) fn check_sun_when(w: &crate::model::SunWhen) -> Result<()> {
    // the reader stops at the first parts it needs, so anything after them would otherwise ride along unchecked
    if w.date.len() > 32 || w.time.len() > 16 {
        bail!("date is year-month-day, like 2026-06-21, and time is hours:minutes, like 15:30");
    }
    sun_at(&Model::default(), Some(&w.date), Some(&w.time), None).map(|_| ())
}

/// The sun for a sun-study frame: [azimuth, altitude] in model space (turned by true north) from the model's location.
fn timeline_sun(model: &Model, date: &str, time: &str) -> Result<[f64; 2]> {
    let s = sun_at(model, Some(date), Some(time), None)?;
    Ok([s.scene_azimuth, s.altitude])
}

#[cfg(test)]
mod sun_tests {
    use super::*;

    #[test]
    fn true_north_turns_the_scene_sun_but_not_the_compass_bearing() {
        let mut m = Model::default();
        crate::geo::set_location(&mut m, 37.8199, -122.4783, 0.0).unwrap(); // San Francisco, +Y north
        let base = sun_at(&m, Some("2026-06-21"), Some("15:00"), Some(-7.0)).unwrap();
        assert_eq!(base.scene_azimuth, base.azimuth, "no north turn: sun sits at its compass bearing");

        // turn true north 90° clockwise of +Y: the sun's compass bearing is unchanged, but it sits 90° further
        // around in the model
        crate::geo::set_location(&mut m, 37.8199, -122.4783, 90.0).unwrap();
        let turned = sun_at(&m, Some("2026-06-21"), Some("15:00"), Some(-7.0)).unwrap();
        assert!((turned.azimuth - base.azimuth).abs() < 1e-9, "the real compass direction doesn't change");
        assert!((turned.scene_azimuth - crate::geo::norm_north(base.azimuth + 90.0)).abs() < 1e-9);
        assert_eq!(turned.north, 90.0);
    }
}

/// Where a video's frames wait to be encoded (a session name is letters and digits only).
fn video_dir(session: &str) -> Result<std::path::PathBuf> {
    if session.is_empty() || session.len() > 40 || !session.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        bail!("bad video session name");
    }
    Ok(crate::safety::cache_dir("video").join(session))
}

/// Where app skins live: ~/Documents/SketchCraft/Skins.
fn skins_dir() -> std::path::PathBuf {
    crate::library::default_dir().parent().map(|p| p.join("Skins")).unwrap_or_else(|| std::path::PathBuf::from("Skins"))
}

/// A list of `ids` names each thing once: a repeat would only make the command do (and pay for) the same work again.
/// The first mention keeps its place. (Not for the commands that take two boards or shapes, where the order and the
/// count mean something: a board named twice is an error they say so about.)
fn dedupe_ids(v: &mut Value) {
    // (`solid` subtract, trim and split take exactly two different solids and say so; its other tools take any number, and a repeat is nothing new)
    let cmd = v.get("cmd").and_then(Value::as_str);
    if matches!(cmd, Some("dado" | "rabbet" | "tenon")) || (cmd == Some("solid") && !matches!(v.get("op").and_then(Value::as_str), Some("union" | "intersect" | "outer_shell"))) {
        return;
    }
    if let Some(a) = v.get_mut("ids").and_then(Value::as_array_mut) {
        if a.iter().all(Value::is_u64) {
            let mut seen = std::collections::HashSet::new();
            a.retain(|x| seen.insert(x.as_u64()));
        }
    }
}

/// Who a copy of the model is: where it lives and how big it is (a copy in the history is never changed, so the same
/// place with the same counts is the same copy).
fn model_key(m: &Model) -> (usize, usize, usize) {
    (m as *const Model as usize, m.next_id as usize, m.vertices.len() + m.edges.len() + m.faces.len() + m.instances.len() + m.groups.len())
}

fn step_keys(s: &Step) -> Vec<(usize, usize, usize)> {
    match s {
        Step::Snap(m) => vec![model_key(m)],
        Step::Patch(_) => vec![],
        Step::Stale { before, after } => vec![model_key(before), model_key(after)],
    }
}

fn sized(memo: &mut HashMap<(usize, usize, usize), usize>, m: &Model) -> usize {
    *memo.entry(model_key(m)).or_insert_with(|| m.approx_bytes())
}

/// `Step::approx_bytes`, measuring each copy of the model once.
fn step_bytes(memo: &mut HashMap<(usize, usize, usize), usize>, s: &Step) -> usize {
    match s {
        Step::Snap(m) => sized(memo, m),
        Step::Patch(_) => s.approx_bytes(),
        Step::Stale { before, after } => sized(memo, before) + if std::sync::Arc::strong_count(after) == 1 { sized(memo, after) } else { 0 },
    }
}

/// A plugin's id as `plugin_data` keys it: the same slug the install gives its folder.
/// Commands that install, update or remove plugins: a plugin's name may change with them.
const PLUGIN_CHANGES: &[&str] = &["install_plugin", "remove_plugin", "plugin_library_install"];

fn plugin_key(name: &str) -> String {
    crate::plugins::slug(name)
}
