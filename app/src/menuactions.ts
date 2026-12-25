// What each menu item does, and whether it is available or ticked right now. App.tsx fills in `MenuCtx` with the
// app's own handlers (the same ones the keyboard, the command search and the buttons use), so a menu item never
// has a second implementation of anything. Pure (no React): the Vitest suite builds this with stand-ins.

import type { Styles, Tool } from "./Viewport";
import { BACKGROUNDS, EXPORT_FORMATS, FACE_STYLES, LAYOUTS } from "./menumodel";
import { WORKSPACES, type Layout } from "./workspace";
import { WHEEL_MODES, type WheelMode } from "./viewport/wheel";
import { liveAvailable } from "./viewport/live";
import type { StandardView } from "./viewport/standardviews";

export interface MenuAction {
  run: () => void;
  /** false: shown greyed out */
  enabled: boolean;
  /** why it is greyed out, as a tooltip */
  why?: string;
  /** a ticked check item or the chosen radio item */
  checked?: boolean;
  /** not shown at all (Check for updates, outside the desktop app) */
  hidden?: boolean;
}

/** everything the menus read from the app, and every handler they call */
export interface MenuCtx {
  // the state the menus look at
  /** a dimension is picked (Delete removes it) */
  dimensionPicked: boolean;
  /** a guide line is picked (Delete removes just it) */
  guidePicked: boolean;
  selection: { total: number; faces: number; edges: number; groups: number; instances: number };
  canPaste: boolean;
  /** inside a group or component that is open for editing */
  editing: boolean;
  /** a section cut is showing */
  section: boolean;
  /** the Layout workspace (paper) is up: the model's tools and views are put away */
  onPaper: boolean;
  workspace: string;
  styles: Styles;
  layout: Layout;
  showLeft: boolean;
  showRight: boolean;
  leftTabs: string[];
  desktop: boolean;
  /** Build with friends can be used here (the desktop app, or a dev build); the menu item is hidden otherwise */
  groupBuild: boolean;
  /** Blender can render here (not on a phone or in the browser build); its menu item is hidden otherwise */
  blender: boolean;
  /** RenderCraft can be opened (or fetched) here: on a computer; hidden otherwise */
  renderCraft: boolean;
  /** a model can be offered to the Warehouse from here (#298) */
  shareModel: boolean;
  /** TextureCraft is installed here (found by the desktop side); the Tools item is hidden otherwise */
  textureCraft: boolean;
  // files
  file: {
    new: () => void;
    open: () => void;
    save: (as: boolean) => void;
    import: () => void;
    upload: () => void;
    export: (format: string) => void;
    section: (format: "svg" | "dxf") => void;
    /** the current view as flat 2D lines (DXF) */
    viewDxf: () => void;
    png: () => void;
    exportTexture: () => void;
    tour: () => void;
    flipbook: () => void;
    webPage: () => void;
    blueprint: () => void;
    report: () => void;
  };
  // the edit commands
  edit: {
    undo: () => void;
    redo: () => void;
    cut: () => void;
    copy: () => void;
    paste: (inPlace: boolean) => void;
    delete: () => void;
    selectAll: () => void;
    selectNone: () => void;
    /** one step of neighbours more (or fewer) for the selected faces and edges */
    grow: (shrink: boolean) => void;
    group: () => void;
    component: () => void;
    explode: () => void;
    hide: () => void;
    unhide: () => void;
    clearGuides: () => void;
    resetAxes: () => void;
  };
  // the camera and the view
  tool: (t: Tool) => void;
  view: (name: StandardView) => void;
  fit: () => void;
  previousView: () => void;
  nextView: () => void;
  plan: () => void;
  clearSection: () => void;
  /** the parts are laid out flat to look at (`lay_out_parts`), and the switch */
  laidOut: boolean;
  layOutParts: () => void;
  toggleStyle: (key: "shadows" | "xray" | "backEdges" | "edges" | "profiles" | "vertexColors" | "sketchy" | "ao" | "notes" | "help" | "hideRest" | "showHidden" | "live") => void;
  setStyles: (patch: Partial<Styles>) => void;
  /** the camera glides to a stop after an orbit or pan (#251) */
  glide: boolean;
  toggleGlide: () => void;
  /** View › Four Views: Top, Perspective, Front and Right side by side */
  fourViews: boolean;
  toggleFourViews: () => void;
  /** Window › Scripts (#786): open or not; null where there are none (a phone) */
  scripts: boolean | null;
  toggleScripts: () => void;
  /** Window › Scratchpad (#686): the drawing panel beside the model */
  scratchpad: boolean;
  toggleScratchpad: () => void;
  /** the tool sets and panels (#627): locked where they are, moved at all, and back to how they come (absent: not movable here) */
  arrange?: { locked: boolean; moved: boolean; lock: (on: boolean) => void; reset: () => void };
  // panels, layout
  workspaceTo: (id: string) => void;
  showTab: (tab: "outliner" | "library" | "views") => void;
  showRightPanel: () => void;
  togglePanel: (side: "left" | "right") => void;
  setLayout: (l: Layout) => void;
  /** View › Scroll wheel */
  wheelMode: WheelMode;
  setWheelMode: (m: WheelMode) => void;
  /** Tools › Mesh (#316): merge, merge by distance, collapse, dissolve on what is picked */
  mesh: (op: "merge" | "mergeDistance" | "collapse" | "dissolve") => void;
  /** Tools › Solid Tools: run `op` on the two solids picked, or start picking them */
  solid: (op: string) => void;
  /** the Key menu (#412): keying what is picked at the playhead */
  anim: {
    /** the Animate workspace is up */
    on: boolean;
    /** the Animate workspace is offered (the Animation timeline plugin is on, or the model has keys) */
    available: boolean;
    autoKey: boolean;
    key: (kind: "all" | "translate" | "rotate" | "scale") => void;
    /** key the camera where the view is */
    keyCamera: () => void;
    toggleAuto: () => void;
    deleteKeys: () => void;
    copyKeys: () => void;
    pasteKeys: () => void;
    canPaste: boolean;
    tangent: (i: "auto" | "linear" | "stepped" | "flat") => void;
  };
  // dialogs and links
  open: Record<"graphEditor" | "dopeSheet" | "displaySettings" | "restore" | "render" | "renderBlender" | "renderCraft" | "sheets" | "layout" | "timeline" | "location" | "text3d" | "liveLink" | "groupBuild" | "projection" | "positionTexture" | "uvEditor" | "newPaintTexture" | "photocraft" | "textureCraft" | "fixModel" | "checkModel" | "printCheck" | "loft" | "deform" | "cutPlan" | "roundCorner" | "simplify" | "dado" | "rabbet" | "tenon" | "makeFaces" | "railing" | "profileSweep" | "flatten" | "thicken" | "plugins" | "pluginLibrary" | "warehouse" | "shareModel" | "themes" | "settings" | "keys" | "keyEditor" | "spaceMouse" | "mouseSettings" | "palette" | "learn" | "about" | "customize" | "welcome", () => void>;
  checkForUpdates: () => void;
  openLink: (which: "issues") => void;
}

/** every menu action by id */
export function buildMenuActions(c: MenuCtx): Record<string, MenuAction> {
  const out: Record<string, MenuAction> = {};
  const add = (id: string, run: () => void, enabled = true, checked?: boolean) => {
    out[id] = { run, enabled, ...(checked === undefined ? {} : { checked }) };
  };
  const model = !c.onPaper; // the model's own tools and keys do nothing on paper
  const sel = c.selection;
  const has = sel.total > 0;
  const s = c.styles;

  // File
  add("file.new", c.file.new);
  add("file.open", c.file.open);
  add("file.save", () => c.file.save(false));
  add("file.saveas", () => c.file.save(true));
  add("file.restore", c.open.restore);
  add("file.import", c.file.import);
  add("file.upload", c.file.upload);
  for (const [k] of EXPORT_FORMATS) add(`file.export.${k}`, () => c.file.export(k));
  add("file.export.pdf", () => c.file.export("pdf"));
  add("file.export.png", c.file.png);
  add("file.export.tour", c.file.tour);
  add("file.export.flipbook", c.file.flipbook);
  add("file.export.web", c.file.webPage);
  add("file.export.section.svg", () => c.file.section("svg"), c.section);
  add("file.export.section.dxf", () => c.file.section("dxf"), c.section);
  add("file.export.view.dxf", c.file.viewDxf, model);
  add("file.render", c.open.render);
  add("file.renderblender", c.open.renderBlender);
  out["file.renderblender"].hidden = !c.blender;
  add("file.rendercraft", c.open.renderCraft, model);
  out["file.rendercraft"].hidden = !c.renderCraft;
  add("file.blueprint", c.file.blueprint);
  add("file.layout", c.open.layout);
  add("file.sheets", c.open.sheets);
  add("file.timeline", c.open.timeline);
  add("file.location", c.open.location);
  add("file.text3d", c.open.text3d);
  add("file.livelink", c.open.liveLink, !c.onPaper && c.desktop);
  out["file.livelink"].hidden = !c.desktop;
  add("file.groupbuild", c.open.groupBuild, !c.onPaper);
  out["file.groupbuild"].hidden = !c.groupBuild;
  add("file.warehouse", c.open.warehouse, !c.onPaper);
  add("file.sharemodel", c.open.shareModel, model);
  out["file.sharemodel"].hidden = !c.shareModel;
  add("file.report", c.file.report);
  add("win.plugins", c.open.plugins);
  add("file.getplugins", c.open.pluginLibrary);

  // Edit
  add("edit.undo", c.edit.undo);
  add("edit.redo", c.edit.redo);
  add("edit.cut", c.edit.cut, model && has);
  add("edit.copy", c.edit.copy, model && has);
  add("edit.paste", () => c.edit.paste(false), model && c.canPaste);
  add("edit.pasteinplace", () => c.edit.paste(true), model && c.canPaste);
  add("edit.delete", c.edit.delete, model && (has || c.dimensionPicked || c.guidePicked));
  add("edit.selectall", c.edit.selectAll, model);
  add("edit.selectnone", c.edit.selectNone, model && has);
  add("edit.growsel", () => c.edit.grow(false), model && (sel.faces > 0 || sel.edges > 0));
  add("edit.shrinksel", () => c.edit.grow(true), model && (sel.faces > 0 || sel.edges > 0));
  add("edit.group", c.edit.group, model && (sel.faces > 0 || sel.groups + sel.instances > 1));
  add("edit.makecomponent", c.edit.component, model && (sel.faces > 0 || sel.groups > 0 || sel.instances > 0));
  add("edit.explode", c.edit.explode, model && sel.instances > 0);
  add("edit.hide", c.edit.hide, model && has);
  add("edit.unhide", c.edit.unhide);
  add("edit.clearguides", c.edit.clearGuides, model);
  add("edit.resetaxes", c.edit.resetAxes, model);

  // View
  for (const w of WORKSPACES) add(`ws.${w.id}`, () => c.workspaceTo(w.id), w.id !== "animate" || c.anim.available, c.workspace === w.id);
  for (const f of FACE_STYLES) add(`view.face.${f}`, () => c.setStyles({ face: f }), model, (s.face ?? "textured") === f);
  for (const b of BACKGROUNDS) add(`view.bg.${b}`, () => c.setStyles({ background: b }), model, (s.background ?? "default") === b);
  add("view.shadows", () => c.toggleStyle("shadows"), model, !!s.shadows);
  add("view.hidden", () => c.toggleStyle("showHidden"), model, !!s.showHidden);
  add("view.xray", () => c.toggleStyle("xray"), model, !!s.xray);
  add("view.backedges", () => c.toggleStyle("backEdges"), model, !!s.backEdges);
  add("view.edges", () => c.toggleStyle("edges"), model, !!s.edges);
  add("view.profiles", () => c.toggleStyle("profiles"), model, !!s.profiles);
  add("view.vertexcolors", () => c.toggleStyle("vertexColors"), model, s.vertexColors !== false);
  add("view.sketchy", () => c.toggleStyle("sketchy"), model, !!s.sketchy);
  add("view.ao", () => c.toggleStyle("ao"), model, !!s.ao);
  // Live render (#297): not on a phone or tablet held by touch, which keeps the ordinary view
  add("view.live", () => c.toggleStyle("live"), model && liveAvailable(), !!s.live);
  add("view.notes", () => c.toggleStyle("notes"), model, s.notes !== false);
  add("view.coach", () => c.toggleStyle("help"), model, s.help !== false);
  add("view.hiderest", () => c.toggleStyle("hideRest"), model && c.editing, !!s.hideRest);
  // the whole model laid out: not while a group or component is open for editing
  add("view.laidout", c.layOutParts, model && (c.laidOut || !c.editing), c.laidOut);
  add("view.plan", c.plan, model && !c.section);
  add("view.section.clear", c.clearSection, model && c.section);
  add("view.panel.left", () => c.togglePanel("left"), true, c.showLeft);
  add("view.panel.right", () => c.togglePanel("right"), true, c.showRight);
  for (const l of LAYOUTS) add(`view.layout.${l}`, () => c.setLayout(l), true, c.layout === l);
  for (const m of WHEEL_MODES) add(`view.wheel.${m}`, () => c.setWheelMode(m), true, c.wheelMode === m);
  add("view.mouse", c.open.mouseSettings);
  add("view.customize", c.open.customize);
  add("win.themes", c.open.themes);
  add("win.settings", c.open.settings);

  // Camera
  for (const v of ["iso", "top", "front", "right", "back", "left"] as const) add(`view.${v}`, () => c.view(v), model);
  add("view.fit", c.fit, model);
  add("view.prev", c.previousView, model);
  add("view.next", c.nextView, model);
  add("view.perspective", () => c.setStyles({ parallel: false }), model, !s.parallel);
  add("view.parallel", () => c.setStyles({ parallel: true }), model, !!s.parallel);
  add("view.glide", c.toggleGlide, true, c.glide);
  add("view.quad", c.toggleFourViews, model, c.fourViews);

  // every tool a menu offers (Draw, Tools, Camera)
  for (const id of ["orbit", "pan", "zoom", "zoomwindow", "position", "lookaround", "walk", "line", "freehand", "spline", "arc", "arccenter", "arc3", "pie", "rect", "rrect", "circle", "polygon", "torus", "wall", "room", "select", "move", "rotate", "scale", "push", "wallpull", "followme", "offset", "inset", "insertloop", "knife", "tape", "dimension", "text", "paint", "vpaint", "tpaint", "erase", "section"] as const) {
    add(`tool:${id}`, () => c.tool(id), model);
  }

  // Project texture: a panel over a selection (the same action the command search and the context menu run)
  add("tools.projecttexture", c.open.projection, model && has);
  // Position texture: move, rotate, scale and skew the picture on the selected face
  add("tools.positiontexture", c.open.positionTexture, model && has);
  // the UV editor (Tools and Window open the same panel)
  add("tools.uveditor", c.open.uvEditor, model);
  // Texture paint: the tool's panel makes a paint texture for the selection; File > Export texture saves the picture
  add("tools.newpainttexture", c.open.newPaintTexture, model && has);
  // Edit texture in PhotoCraft: the selection's picture, with its UV layout as a guide; saved there, it comes back
  add("tools.photocraft", c.open.photocraft, model && has && c.desktop);
  // Paint in TextureCraft: the selection goes there as a GLB with UVs; its exported textures come back as the material.
  // Shown only where TextureCraft is installed.
  add("tools.texturecraft", c.open.textureCraft, model && has && c.desktop && c.textureCraft);
  out["tools.texturecraft"].hidden = !(c.desktop && c.textureCraft);
  // Fix model and Check model: the engine repairs (or only reports on) the selection, or the whole model
  add("tools.fixmodel", c.open.fixModel, model);
  add("tools.checkmodel", c.open.checkModel, model);
  // Print check: solid, thin walls, overhangs, size, with Fix model one click away
  add("tools.printcheck", c.open.printCheck, model);
  // Loft: a surface through the profiles picked, optionally along rails (the panel over the view)
  add("tools.loft", c.open.loft, model);
  // Bend / Taper / Twist: deform the selection along an axis
  add("tools.deform", c.open.deform, model && has);
  // Cut plan: the cut list packed onto sheets and boards, with prices, diagrams and labels
  add("tools.cutplan", c.open.cutPlan, model);
  // Joinery: a dado, rabbet or tenon between the two boards picked
  // Round corner: edges or faces picked, then radius, segments and mode
  add("tools.roundcorner", c.open.roundCorner, model && sel.edges + sel.faces > 0);
  // Simplify: fewer triangles for the picked groups, components or faces
  add("tools.simplify", c.open.simplify, model && sel.groups + sel.instances + sel.faces > 0);
  add("tools.dado", c.open.dado, model);
  add("tools.rabbet", c.open.rabbet, model);
  add("tools.tenon", c.open.tenon, model);
  add("mesh.merge", () => c.mesh("merge"), model && sel.faces + sel.edges > 0);
  add("mesh.mergeDistance", () => c.mesh("mergeDistance"), model);
  add("mesh.collapse", () => c.mesh("collapse"), model && sel.edges === 1 && sel.faces === 0);
  add("mesh.dissolve", () => c.mesh("dissolve"), model && sel.edges > 0);
  for (const op of ["outer_shell", "union", "intersect", "subtract", "trim", "split"]) add(`tools.solid.${op}`, () => c.solid(op), model);
  // Make faces and Flatten to height: the engine closes loops of loose lines / moves the picked points to one height
  add("tools.railing", c.open.railing, model);
  add("tools.profilesweep", c.open.profileSweep, model);
  add("tools.makefaces", c.open.makeFaces, model);
  add("tools.flatten", c.open.flatten, model);
  add("tools.thicken", c.open.thicken, model);
  add("file.exporttexture", c.file.exportTexture, model);
  add("win.uveditor", c.open.uvEditor, model);

  // Window
  add("win.outliner", () => c.showTab("outliner"), c.leftTabs.includes("outliner"));
  add("win.library", () => c.showTab("library"), c.leftTabs.includes("library"));
  add("win.views", () => c.showTab("views"), c.leftTabs.includes("views"));
  add("win.info", c.showRightPanel);
  add("win.scripts", c.toggleScripts, c.scripts !== null, !!c.scripts);
  add("win.scratchpad", c.toggleScratchpad, true, c.scratchpad);
  add("win.lock", () => c.arrange?.lock(!c.arrange.locked), !!c.arrange, !!c.arrange?.locked);
  add("win.arrange", () => c.arrange?.reset(), !!c.arrange?.moved);
  add("win.graph", c.open.graphEditor);
  add("win.dopesheet", c.open.dopeSheet);
  add("win.display", c.open.displaySettings);
  add("win.keyeditor", c.open.keyEditor);
  add("win.spacemouse", c.open.spaceMouse);

  // Key (the Animate workspace)
  const picked = sel.groups + sel.instances > 0;
  const k = c.anim;
  for (const [id, kind] of [["key.set", "all"], ["key.translate", "translate"], ["key.rotate", "rotate"], ["key.scale", "scale"]] as const) add(id, () => k.key(kind), picked);
  add("key.camera", k.keyCamera);
  add("key.auto", k.toggleAuto, true, k.autoKey);
  add("key.delete", k.deleteKeys, picked);
  add("key.copy", k.copyKeys, picked);
  add("key.paste", k.pasteKeys, k.canPaste);
  for (const i of ["auto", "linear", "stepped", "flat"] as const) add(`key.tan.${i}`, () => k.tangent(i), picked);
  add("key.bake", () => {}, false);
  out["key.bake"].why = "Baking writes the poses into the model itself, which this version of the engine can't do yet.";

  // Help
  add("help.learn", c.open.learn);
  add("help.welcome", c.open.welcome);
  add("help.shortcuts", c.open.keys);
  add("help.search", c.open.palette);
  add("help.updates", c.checkForUpdates);
  out["help.updates"].hidden = !c.desktop;
  add("help.bug", () => c.openLink("issues"));
  add("help.about", c.open.about);
  return out;
}
