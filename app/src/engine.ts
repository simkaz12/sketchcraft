// Thin bridge to the Rust engine. The UI never edits geometry itself: every
// change is an engine command, exactly what scripts and Claude send.
//
// Inside the desktop app this calls Tauri; in a plain browser it talks to
// `sketchcraft bridge` on 127.0.0.1:5175.
import { followCommand } from "./debug/log";
import type { AnimData } from "./anim";
import type { InstancedGroup, SceneLists } from "./instanced";
import { decodeScene } from "./scenecodec";
export { decodeScene };
import { invoke } from "@tauri-apps/api/core";
import type { HatchUseInfo } from "./hatchswatch";
import { settleSaves } from "./androidsave";
import { callQueue, waitForPass } from "./callqueue";

export type Vec3 = [number, number, number];

export interface FaceInfo {
  id: number;
  normal: Vec3;
  outer: Vec3[];
  group: number | null;
  area: number;
  material: string | null;
  hidden: boolean;
}

export interface EdgeInfo {
  id: number;
  a: Vec3;
  b: Vec3;
  /** the two points' vertex ids (Move can grab one) */
  va?: number;
  vb?: number;
  soft: boolean;
  /** a UV seam */
  seam?: boolean;
  group: number | null;
  /** edges of one arc, circle or welded curve share this */
  curve?: number | null;
  /** this edge's own line weight and style on sheets and in the model view (beats its tag's) */
  draft?: EdgeDraft | null;
}

/** A line weight (paper mm), style (solid, dashed, hidden, center) and color ("#rrggbb"); each optional. */
export interface EdgeDraft {
  weight_mm?: number;
  line?: string;
  color?: string;
}

export interface TagStyleInfo {
  weight_mm?: number;
  line?: string;
  color?: string;
  /** how the tag's cut walls are filled in plans and sections: the drawing's own poché ("auto", also when unset), a
   * solid `color`, the hatch, or nothing ("none"); `outline_mm` is the cut outline's pen (0: the heavy default) */
  cut?: { fill?: "auto" | "none" | "solid" | "hatch"; outline_mm?: number; color?: string; hatch?: HatchUseInfo; /** intersection priority 0 to 999: the higher tag wins where cuts overlap (absent: 0) */ priority?: number };
}

export interface GroupInfo {
  id: number;
  name: string;
  faces: number;
  tag: string | null;
  hidden: boolean;
  /** the group it sits inside (null: top level) */
  parent: number | null;
  locked: boolean;
  /** it has its own drawing axes (#266) */
  ownAxes?: boolean;
}

export interface InstanceInfo {
  id: number;
  name: string;
  component: number;
  tag: string | null;
  hidden: boolean;
  /** the group it sits inside (null: top level) */
  parent: number | null;
  transform: number[];
  /** Dynamic Component attributes (values or "=formulas") */
  attrs?: Record<string, string>;
  /** it always turns to face the camera (a flat scale figure) */
  faceMe?: boolean;
  /** its component has its own drawing axes (#266) */
  ownAxes?: boolean;
}

/** A face-me figure: drawn around its own point, turned toward the camera. */
export interface Figure {
  id: number;
  pivot: Vec3;
  /** which way it faces now (radians in the ground plane) */
  facing: number;
  positions: number[];
  /** one color per triangle */
  colors: number[];
  edges: number[];
}

export interface ComponentInfo {
  id: number;
  /** cuts an opening in the face it's placed on */
  cuts?: boolean;
  name: string;
  /** placements in the model */
  placed: number;
  /** placements inside other components (it's a part) */
  inside?: number;
  /** the library file it came from */
  source?: string | null;
}

export interface GuideInfo {
  id: number;
  p: Vec3;
  dir: Vec3 | null;
}

export interface SavedView {
  name: string;
  eye: Vec3;
  target: Vec3;
  fov: number;
  /** Match Photo: the photo behind this view (data URL) */
  photo?: string;
  /** shows only these and hides the rest, even what is drawn later (#229) */
  only?: number[];
}

export type Annotation =
  | { kind: "dimension"; id: number; a: Vec3; b: Vec3; offset: Vec3; /** the plane's normal, when it has one (#445) */ plane?: Vec3; /** extension lines: stop this far short of the points, run this far past the line (metres) */ gap?: number; over?: number }
  | { kind: "text"; id: number; at: Vec3; text: string; leader: Vec3 | null }
  | { kind: "swing"; id: number; hinge: Vec3; from: Vec3; to: Vec3 };

export interface MaterialInfo {
  name: string;
  color: Vec3;
  texture: { data: string; width: number; height: number; project: Vec3 | null } | null;
  /** see-through in the view (reference images): 1 solid */
  opacity?: number;
  /** how solid it looks in the view, 0 to 1 (glass is clear without an opacity of its own) */
  solidity?: number;
  roughness?: number | null;
  metalness?: number | null;
  glass?: boolean | null;
  emission?: number | null;
  /** the other pictures of a PBR set, laid the way `texture` is (see core's `PbrMaps`) */
  maps?: { roughness?: string | null; metalness?: string | null; normal?: string | null; normalStrength: number } | null;
}

export interface CloudInfo {
  id: number;
  name: string;
  count: number;
  colored: boolean;
  hidden: boolean;
  /** changes when its points do */
  version: number;
  lo: Vec3;
  hi: Vec3;
}

export interface SectionInfo {
  id: number;
  name: string;
  origin: Vec3;
  normal: Vec3;
}

/** the parts laid out flat (`lay_out_parts`): what the view shows instead of the model */
export interface LaidOut {
  parts: { id: number; name: string; kind: "group" | "component"; material: string | null; size: [number, number, number] }[];
  gap: number;
  bounds: { min: [number, number, number]; max: [number, number, number] } | null;
  /** visible faces in no group: no part, so not shown */
  loose_faces: number;
}

/**
 * How a scene differs from the one the page held before it (#34): what the engine sent as a delta, already put into
 * the scene's lists. The viewport can change its own copy of the geometry in the same places instead of building it all
 * again. Every op is `[at, remove, insert]` in triangles (or segments), done in order on the list as the ops before it left it.
 */
export interface ScenePatch {
  /** `srev` of the scene this one follows */
  baseRev: number;
  tris: [number, number, number][];
  edges: [number, number, number][];
  soft: [number, number, number][];
  /** the data the ops put in, the same lists as the scene's (triangles and segments of every insert, in order) */
  added: { positions: Float32Array; colors: Float32Array; backColors: Float32Array; pbr: Float32Array; triFace: Uint32Array; edges: Float32Array; softEdges: Float32Array };
}

export interface Scene {
  /** Reasons a newer model is read-only. Live::decorate includes this on full and incremental scenes. */
  read_only?: string[] | null;
  /**
   * Components placed many times, drawn as instances (#33; see instanced.ts). Their placements are not in `rest`; the lists
   * named `positions`, `triFace`, `edges` ... of a scene that has these are getters that expand them on first use.
   */
  instanced?: InstancedGroup[];
  /** the scene's lists less what `instanced` draws (only on a scene that has groups) */
  rest?: SceneLists;
  /** which scene this is, for the engine to send only what changed since (see `loadScene`) */
  srev?: number;
  /** set when this scene came as a delta from the one before it */
  patch?: ScenePatch;
  /** set when the engine said this scene draws exactly what the one before it (`sameBase`) did: only where the person works moved (Edit, Close, #559) */
  same?: boolean;
  sameBase?: number;
  /** the parts are laid out flat to look at; null or absent: the model as it is */
  laid_out?: LaidOut | null;
  /** who made the step Undo would take back / Redo would do again: "you", "plugin “X”", "an agent" */
  undo_origin?: string | null;
  redo_origin?: string | null;
  /** section planes, and the one cutting now */
  sections?: SectionInfo[];
  /** drawing axes moved with the Axes tool: origin, red, green */
  axes?: [Vec3, Vec3, Vec3] | null;
  activeSection?: number | null;
  /** every section plane cutting now (several cut at once; the first is the primary one) */
  activeSections?: number[];
  /** point clouds (scans); their points come by cloud_data */
  clouds?: CloudInfo[];
  /** Classifier: IFC type by group / placement id */
  classes?: Record<string, string>;
  /** geo-location of the origin */
  location?: { lat: number; lon: number; elevation: number; north?: number } | null;
  /** the ready-made setting around the model (suburban, city, park, desert, waterfront, studio) */
  environment?: string | null;
  /** the HDRI the renders are lit by: `id` changes when the picture does (its data is asked for with `hdri_info`) */
  hdri?: { id: string; rotation: number; strength: number } | null;
  /** Model from photos: corners marked across matched photos, and the edges between them */
  photoPoints?: { name: string; marks: Record<string, [number, number]> }[];
  photoEdges?: [number, number][];
  /** subdivision objects' editable cages, by group id */
  cages?: Record<string, { points: number[][]; faces: number[][]; materials: (string | null)[]; creases: number[][]; levels: number; symmetry: { axis: number; center: number } | null; mirror?: (number | null)[] }>;
  /** texture coordinates, two per vertex */
  uvs: Float32Array;
  /** per triangle: 1 when its face holds its own texture coordinates (an unwrap); the checker shows those; empty when none do */
  triUv?: Uint8Array;
  /** marked UV seams: line segments (6 numbers each), world space */
  seams?: Float32Array;
  /** vertex colours: an rgb tint per vertex (3 numbers each, like `positions`); empty when nothing is painted */
  vcolors?: Float32Array;
  /** how solid each triangle looks, 0 to 1 (see seethrough.ts); empty when everything is */
  solid?: Float32Array;
  /** per triangle: index into `textures`, or -1 */
  triTex: Int32Array;
  /** material names of the images in use */
  textures: string[];
  materials: MaterialInfo[];
  positions: Float32Array;
  /** per triangle: r, g, b */
  colors: Float32Array;
  /** per triangle: r, g, b */
  backColors: Float32Array;
  /** per triangle: roughness, metalness (the physically based style) */
  pbr?: Float32Array;
  /** owner of each triangle: a face id, or a component instance id */
  triFace: Uint32Array;
  faces: FaceInfo[];
  edgeList: EdgeInfo[];
  /** video clips, played in order */
  timeline?: { clips: Clip[] };
  /** object animation: the keys on groups and components (core/src/anim.rs); absent when there are none */
  anim?: AnimData | null;
  /** seconds: the view shows the model posed at this time (the model itself is not changed) */
  anim_at?: number | null;
  edges: Float32Array;
  edgeIds: Uint32Array;
  /** per segment of `edges`: 0 for the default line, else a 1-based index into `edgeStyles` */
  edgeStyle?: Uint16Array;
  /** the distinct pens: width in paper mm, dash pattern in paper mm, rgb */
  edgeStyles?: { w: number; dash: number[]; color: [number, number, number] }[];
  softEdges: Float32Array;
  /** segments of what is hidden (empty when nothing is), for View > Hidden Geometry */
  ghostEdges?: Float32Array;
  groups: GroupInfo[];
  instances: InstanceInfo[];
  figures?: Figure[];
  components: ComponentInfo[];
  loose: number;
  activeGroup: number | null;
  editing: number | null;
  /** when editing a component: its faces' triangles (world space) and ids */
  editPositions: Float32Array;
  editTriFace: Uint32Array;
  /** where the placement opened for editing is in the model (column-major) */
  editTransform: number[];
  inside?: { groups: GroupInfo[]; instances: InstanceInfo[]; activeGroup: number | null } | null;
  editPath?: { id: number; name: string }[];
  insidePositions?: Float32Array;
  insideTriOwner?: Uint32Array;
  insideEdges?: Float32Array;
  insideEdgeIds?: Uint32Array;
  tags: Record<string, boolean>;
  /** a color per tag (Color by tag) */
  tagColors: Record<string, [number, number, number]>;
  /** the tags that are locked: what is on them can't be edited, moved or deleted */
  lockedTags?: string[];
  /** line weight and style per tag (drawing sheets and the model view) */
  tagStyles?: Record<string, TagStyleInfo>;
  guides: GuideInfo[];
  views: SavedView[];
  annotations: Annotation[];
  units: string;
  doc: string;
  /** something to tell the person (a damaged file was set aside, a save failed) */
  notice?: string;
  /** when the notice is about groups repaired as a file or backup came in: the facts it is made from (the window words it) */
  notice_repair?: Record<string, unknown>;
}

export interface Reply {
  ok: boolean;
  error?: string;
  /** the command worked but the model couldn't be saved (why) */
  save_error?: string;
  [k: string]: unknown;
}

export const inTauri = "__TAURI_INTERNALS__" in window;
/** the /try page: the engine is WebAssembly in a worker in this tab (wasmworker.ts), built with VITE_ENGINE=wasm */
export const inWasm = !inTauri && import.meta.env.VITE_ENGINE === "wasm";
/** the Android (later iOS) app: tablets for now; it doesn't update itself */
export const onMobileApp = inTauri && /Android|iPhone|iPad/i.test(navigator.userAgent);
/** Blender can render here: it runs beside the desktop engine, never on a phone or tablet or in the browser build */
export const blenderHere = !onMobileApp && !inWasm;
const BRIDGE = `http://127.0.0.1:${import.meta.env.VITE_BRIDGE_PORT ?? 5175}`;

// In a plain browser the bridge needs its per-launch token. The dev server
// hands it over from the file the bridge wrote (see docs/dev/building.md);
// it is read again if the bridge was restarted.
let bridgeToken: Promise<string> | null = null;
const readToken = () => (bridgeToken ??= fetch("/__bridge-token", { cache: "no-store", headers: { "X-Sketchcraft-Dev": "1" } }).then((r) => (r.ok ? r.text() : "")).catch(() => ""));

async function http<T>(path: string, body?: unknown, retry = true): Promise<T> {
  const token = (await readToken()).trim();
  const r = await fetch(BRIDGE + path, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { "X-Sketchcraft-Token": token } });
  if (r.status === 403 && retry) {
    bridgeToken = null; // restarted bridge: new token
    return http<T>(path, body, false);
  }
  return r.json() as Promise<T>;
}

/** The model's revision, from the engine's last reply (it moves on every change, undo and redo, whoever made it; a
 *  question such as "info" leaves it): a step a tool remembers to repeat ("x5", a retyped length) is only repeated
 *  while the model is still as that step left it. */
let rev = -1;
export const modelRevision = () => rev;
const noteRev = (r: Reply): Reply => {
  if (typeof r?.rev === "number") rev = r.rev;
  return r;
};
// ---- the /try page: the engine in a worker ----
let worker: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, { ok: (v: unknown) => void; bad: (e: Error) => void }>();
function ask<T>(msg: Record<string, unknown>): Promise<T> {
  if (!worker) {
    worker = new Worker(new URL("./wasmworker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const w = waiting.get(ev.data.id);
      waiting.delete(ev.data.id);
      if (ev.data.error != null) w?.bad(new Error(ev.data.error));
      else w?.ok(ev.data.result);
    };
  }
  const id = ++nextId;
  return new Promise<T>((ok, bad) => {
    waiting.set(id, { ok: ok as (v: unknown) => void, bad });
    worker!.postMessage({ id, ...msg });
  });
}
// The model lives only in this tab: leaving with changes not downloaded asks first (the browser's own "Leave site?").
let unsaved = false;
/** More that counts as unsaved besides the model (the scratchpad's sketches, when they are kept with the file). */
let alsoUnsaved: () => boolean = () => false;
export const setAlsoUnsaved = (probe: () => boolean) => void (alsoUnsaved = probe);
if (inWasm) window.addEventListener("beforeunload", (e) => {
  if (unsaved || alsoUnsaved()) e.preventDefault();
});
let lastRev = -1;

/** A save or an export in the browser: what it wrote comes back with the reply, and goes to the browser's downloads. */
function handOver(r: Reply): Reply {
  if (typeof r.rev === "number" && r.rev !== lastRev) {
    if (lastRev !== -1) unsaved = true;
    lastRev = r.rev;
  }
  const files = r.downloads as { name: string; data: Uint8Array }[] | undefined;
  if (!files) return r;
  if (files.some((f) => /\.sketchcraft$/i.test(f.name))) unsaved = false;
  delete r.downloads;
  files.forEach((f, i) => {
    const url = URL.createObjectURL(new Blob([f.data as BlobPart]));
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name.split("/").pop() ?? "download";
    // a few files from one export (an .obj and its .mtl): one after another, or the browser keeps only the first
    setTimeout(() => {
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }, i * 300);
  });
  return r;
}
/**
 * The desktop app's engine commands run off the window's thread (so a long Open or a big scene never freezes the
 * window, #296), where they could overtake one another. They go one after another, in the order they were asked.
 */
const queue = callQueue();
const inOrder = queue.inOrder;
const wasmExec = (cmd: Record<string, unknown>, as: "ui" | "plugin", plugin: string | null = null) =>
  ask<Reply>({ op: "exec", cmd, as, plugin }).then(handOver, (e: Error) => ({ ok: false, error: `SketchCraft's engine stopped: ${e.message}` }) as Reply);

/** Run a command on this machine's engine as the person using the app, whatever a room says (what a room itself uses). */
export const execHere = (cmd: Record<string, unknown>) => followCommand(cmd, answerHere(cmd));
const answerHere = (cmd: Record<string, unknown>) => (inTauri ? inOrder(() => invoke<Reply>("exec", { cmd })).then((r) => (onMobileApp ? settleSaves(cmd, r) : r)) : inWasm ? wasmExec(cmd, "ui") : http<Reply>("/exec", cmd)).then(noteRev);
/** The same as a plugin would run it: only modeling, through the engine's allowlist and checks (core/src/policy.rs). */
export const execPluginHere = (cmd: Record<string, unknown>, plugin?: string) => followCommand(cmd, answerPlugin(cmd, plugin), plugin ?? "");
const answerPlugin = (cmd: Record<string, unknown>, plugin?: string) =>
  (inTauri ? inOrder(() => invoke<Reply>("exec", { cmd, source: "plugin", plugin: plugin ?? null })) : inWasm ? wasmExec(cmd, "plugin", plugin?.slice(0, 80) ?? null) : http<Reply>(`/exec?as=plugin${plugin ? `&plugin=${encodeURIComponent(plugin.slice(0, 80))}` : ""}`, cmd)).then(noteRev);

/**
 * Build with friends (group/session.ts): while the person is in a room, a command that changes the model goes through
 * the room first. The gate answers a command itself (a guest's goes to the host) or returns null to let it run here.
 * Not in a room: no gate, and nothing here changes.
 */
export type RoomGate = (cmd: Record<string, unknown>, real: () => Promise<Reply>) => Promise<Reply> | null;
let roomGate: RoomGate | null = null;
export const setRoomGate = (gate: RoomGate | null) => void (roomGate = gate);

/** The commands that put a different model in this window (what a scratchpad, for one, starts again on). */
const REPLACES_MODEL = new Set(["new", "open", "restore_backup"]);
const replacedWatchers = new Set<(cmd: string) => void>();
export const onModelReplaced = (cb: (cmd: string) => void) => void replacedWatchers.add(cb);
const noteReplaced = (cmd: Record<string, unknown>, r: Promise<Reply>): Promise<Reply> =>
  r.then((reply) => {
    if (reply.ok && REPLACES_MODEL.has(String(cmd.cmd))) replacedWatchers.forEach((cb) => cb(String(cmd.cmd)));
    return reply;
  });

/** Run an engine command as the person using the app. */
export const exec = (cmd: Record<string, unknown>): Promise<Reply> => noteReplaced(cmd, roomGate?.(cmd, () => execHere(cmd)) ?? execHere(cmd));

/** Progressive stills can be dropped before dispatch or ignored after Stop.
 * Keep the room gate outside the desktop queue, just like exec. */
export function renderPass(cmd: Record<string, unknown> & { cmd: "photoreal" }, signal: AbortSignal): Promise<Reply | undefined> {
  if (!inTauri) return waitForPass(signal, (start) => start(), () => exec(cmd));
  const local = async (): Promise<Reply> => {
    const reply = await waitForPass<Reply>(signal, inOrder, () => invoke<Reply>("exec", { cmd }));
    if (!reply) return { ok: true, cancelled: true };
    return noteRev(onMobileApp ? await settleSaves(cmd, reply) : reply);
  };
  return roomGate?.(cmd, local) ?? followCommand(cmd, local());
}
/**
 * Run an engine command that plugin code asked for (JavaScript or SketchUp
 * Ruby). The engine only lets these model: no files, programs, network or
 * plugin management (core/src/policy.rs). Anything a plugin triggers goes
 * through here, never through `exec`.
 */
export const execPlugin = (cmd: Record<string, unknown>, plugin?: string): Promise<Reply> => roomGate?.(cmd, () => execPluginHere(cmd, plugin)) ?? execPluginHere(cmd, plugin);
/** The model as a saved file's text, for a builder joining a room late (null when it could not be made). The page's own copy; no file is written on the desktop. */
export async function modelText(): Promise<string | null> {
  if (inWasm) return browserSnapshot();
  const r = await execHere({ cmd: "model_text" });
  return r.ok && typeof r.data === "string" ? r.data : null;
}
/** The tab's model as a .sketchcraft file's text, for the browser's own autosave (#521); null on the desktop. */
export async function browserSnapshot(): Promise<string | null> {
  if (!inWasm) return null;
  try {
    return await ask<string | null>({ op: "snapshot" });
  } catch {
    return null;
  }
}
/** the scene as bytes, from the desktop app, the dev bridge or the engine in the page's worker (the JSON `scene` stays for tests, MCP and the command line); `since`: the `srev` of the scene held, for only what changed */
async function sceneBytes(since?: number): Promise<ArrayBuffer> {
  if (inTauri) return inOrder(() => invoke<ArrayBuffer>("scene_bin", { since: since ?? null }));
  if (inWasm) return ask<ArrayBuffer>({ op: "scene_bin", since: since ?? 0 });
  const token = (await readToken()).trim();
  const url = BRIDGE + "/scene.bin" + (since ? `?since=${since}` : "");
  let r = await fetch(url, { headers: { "X-Sketchcraft-Token": token } });
  if (r.status === 403) {
    bridgeToken = null; // restarted bridge: new token
    r = await fetch(url, { headers: { "X-Sketchcraft-Token": (await readToken()).trim() } });
  }
  return r.arrayBuffer();
}
/** the scene the page holds, which the next one is asked as a change from (#34) */
let held: Scene | null = null;
/**
 * The engine's scene. After the first, only what changed is asked for and sent when it can be (a move, a new shape: the
 * scene then has a `patch`); the engine sends the whole scene when it can't follow, and so does this when what it sent doesn't fit.
 */
export async function loadScene(): Promise<Scene> {
  // (localStorage "sketchcraft.noDelta" = "1": always the whole scene, for the benchmark's "before")
  const since = localStorage.getItem("sketchcraft.noDelta") === "1" ? undefined : held?.srev;
  let sc: Scene;
  try {
    const t0 = performance.now();
    const bytes = await sceneBytes(since);
    const t1 = performance.now();
    sc = decodeScene(bytes, held ?? undefined);
    // (dev builds: the benchmark reads how long each part took)
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__sceneTimes = { fetchMs: t1 - t0, decodeMs: performance.now() - t1, bytes: bytes.byteLength, delta: !!sc.patch };
  } catch (e) {
    if (since == null) throw e;
    held = null;
    sc = decodeScene(await sceneBytes());
  }
  held = sc;
  return sc;
}
/** whether another program changed the model; in a browser tab nothing else can */
// (the desktop poll is not in the commands' line: a slow answer to it must never hold a click back, #551)
export const sync = () => (inTauri ? invoke<boolean>("sync") : inWasm ? Promise.resolve(false) : http<boolean>("/sync"));

/** The built-in library. `figure`: a scale figure (people, cyclists, flat cars), listed on its own. */
export const ASSETS: readonly { key: string; name: string; figure?: boolean }[] = [
  { key: "door", name: "Door" },
  { key: "window", name: "Window" },
  { key: "garage_door", name: "Garage" },
  { key: "tree", name: "Tree" },
  { key: "palm", name: "Palm" },
  { key: "car", name: "Car" },
  { key: "streetlight", name: "Streetlight" },
  { key: "bench", name: "Bench" },
  { key: "hydrant", name: "Hydrant" },
  { key: "person", name: "Person", figure: true },
  { key: "walker", name: "Walker", figure: true },
  { key: "shopper", name: "Shopper", figure: true },
  { key: "jogger", name: "Jogger", figure: true },
  { key: "child", name: "Child", figure: true },
  { key: "dog_walker", name: "Dog walker", figure: true },
  { key: "stroller", name: "Stroller", figure: true },
  { key: "wheelchair", name: "Wheelchair user", figure: true },
  { key: "cyclist", name: "Cyclist", figure: true },
  { key: "car_flat", name: "Car (flat)", figure: true },
  { key: "suv_flat", name: "SUV (flat)", figure: true },
  { key: "beaver", name: "Beaver", figure: true },
];

export interface CamSpec {
  eye: Vec3;
  target: Vec3;
  fov: number;
}

/** A timeline clip: scenes, turntable, walk or sun study. */
export type Clip = { name?: string | null; seconds: number } & (
  | { kind: "scenes"; views: string[]; hold?: number }
  | { kind: "turntable"; turns?: number; from?: CamSpec | null }
  | { kind: "walk"; keys?: CamSpec[]; path?: Vec3[]; eye_height?: number }
  | { kind: "sun"; date?: string; from?: string; to?: string; camera?: CamSpec | null }
);

export interface TimelineFrame extends CamSpec {
  sun?: [number, number];
  clock?: string;
  clip: number;
}
