// Build with friends: which commands are shared. The engine already knows which commands change the model
// (`Command::mutates` in core/src/commands.rs): every other command only looks, or works on this person's own machine
// (save, export, render, picking, the camera), so it never crosses the wire and runs here as it always did. A command that
// changes the model is run once, by the host's engine, and then everyone applies the same one (so every copy stays the
// same; the engine is deterministic).
//
// The host runs a guest's command as a plugin would (`execPlugin`): the engine's own allowlist and checks (core/src/policy.rs)
// are the filter, so a guest can make the host do nothing a plugin couldn't. This file only decides where a command goes.
import { hasFilePath, MAX_CMD_BYTES, OP_FRAME_BYTES, type Cmd } from "./wire";

/** The commands that do not change the model (the complement of `mutates()`, which tests/group-filter.test.ts keeps in step). */
export const NON_MODEL: ReadonlySet<string> = new Set([
  "faces", "triangles", "volume", "check_solid", "lint_clearance", "print_check", "photoreal", "blender_info", "render_blender", "blender_status", "blender_stop", "photo_scan_info", "photo_scan", "photo_scan_status", "photo_scan_stop", "save_image", "sun", "library", "thumbnail",
  "save_to_library", "library_add", "reveal", "skins", "save_skin", "report", "options", "cloud_data", "connected", "select_loop", "select_ring", "select_grow", "same_as", "entities", "section",
  "info", "parts", "quantities", "parts_layout", "cut_plan", "export_cut_diagrams", "export_cut_labels", "export_cut_list", "export_cnc", "lay_out_parts", "room_info", "plugins", "plugin_enable", "plugin_network",
  "plugin_fetch", "map_tile", "install_plugin", "pack_plugin", "community_preview", "community_pack", "curve_points", "plugin_sample", "remove_plugin", "plugin_library", "plugin_library_install", "plugin_library_picture", "warehouse", "warehouse_get", "warehouse_picture", "save_text", "components", "pick",
  "begin_batch", "end_batch", "render", "save", "file_status", "model_text", "export_obj", "export_glb", "export_gltf", "export_web", "export_fbx", "export_stl", "export_3mf", "export_dae", "export_kmz", "export_3ds", "export_usdz", "skp_export_report", "export_skp", "export_ifc", "export_sheets",
  "sheets_info", "viewport_points", "sheet_render", "sheet_ir", "drafting_status", "hatch_patterns", "blueprint", "levels", "animate", "timeline_frames", "anim_info", "anim_show", "anim_curve",
  "anim_eval", "anim_render", "anim_render_status", "anim_render_stop", "anim_render_frames", "video_frame", "video_finish", "gif_frames", "trace_plan", "image_heights", "flipbook_export",
  "export_dwg", "export_dxf", "export_view_dxf", "export_pdf", "assets", "wall_info", "part_info", "opening_info", "room_preview", "rooms", "check", "texture_uv", "vertex_colors", "texture_frame", "uv_info",
  "texture_paint_status", "texture_pixels", "hdri_info",
]);

/** Undo and Redo step the history, which is the host's alone (see `decide`). */
const HISTORY = new Set(["undo", "redo"]);
/** Commands that replace the model or bring a file into it: only the host has the file, so the host sends everyone the whole model after. */
const REPLACES = /^(new|open|restore_backup|insert_file|replace_component_file|add_location|import_[a-z0-9_]+)$/;
/** Commands the engine counts as changing the model that really write a file on this machine (the person's alone): a guest's is refused like any file, with or without a path in it. */
const WRITES_FILES = new Set(["anim_export"]);
/** Commands that look only when asked to (a dry run, a preview, reading a plugin's data). */
const looksWhen = (cmd: Cmd): boolean =>
  (["fix_model", "decimate"].includes(String(cmd.cmd)) && cmd.dry_run === true) ||
  (["sheet_trim", "sheet_extend", "viewport_look"].includes(String(cmd.cmd)) && cmd.preview === true) ||
  (cmd.cmd === "plugin_data" && (cmd.value === undefined || cmd.value === null));

export type Role = "host" | "guest";

export type Decision =
  /** runs here and is not shared */
  | { route: "local" }
  /** the host's: runs here, then everyone gets it: as the command itself (`op`), or as the whole model (`snapshot`) */
  | { route: "share"; how: "op" | "snapshot" }
  /** a guest's: goes to the host, which runs it and tells everyone */
  | { route: "forward" }
  /** a guest's, and it can't be done from here (`why` is the words' key) */
  | { route: "refuse"; why: "history" | "file" | "big" };

export const isModelChange = (cmd: Cmd): boolean => {
  const name = String(cmd.cmd);
  return !HISTORY.has(name) && !NON_MODEL.has(name) && !looksWhen(cmd);
};

/**
 * Where a command goes. The host runs everything itself; what changes the model reaches the others. A guest's command
 * that changes the model goes to the host, unless it can't: Undo and Redo (the history is the host's, so nobody's copy
 * can be taken back to a state the others never had), a file (the path is on this machine) or something too big for one message.
 */
export function decide(role: Role, cmd: Cmd): Decision {
  const name = String(cmd.cmd);
  if (HISTORY.has(name)) return role === "host" ? { route: "share", how: "snapshot" } : { route: "refuse", why: "history" };
  if (!isModelChange(cmd)) return { route: "local" };
  const size = JSON.stringify(cmd).length;
  const bulky = hasFilePath(cmd) || REPLACES.test(name) || WRITES_FILES.has(name);
  if (role === "host") return { route: "share", how: bulky || size > OP_FRAME_BYTES ? "snapshot" : "op" };
  if (bulky) return { route: "refuse", why: "file" };
  return size > MAX_CMD_BYTES ? { route: "refuse", why: "big" } : { route: "forward" };
}
