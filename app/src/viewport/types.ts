// The 3D view's shared types: tools, styles, the camera and the operation in progress.
import type { ToolView } from "../pluginhost";
import type * as THREE from "three";
import type { RemoteView } from "./presence";
import type { FaceInfo, Reply, Scene, Vec3 } from "../engine";
import type { PreviewLine } from "../pluginclean";
import type { Axes3, Grip, Triple } from "../scalegrips";
import type { Sel, SelMode } from "../selection";
import type { VPaintSettings } from "../vertexpaint";
import type { Painter, TPaintSettings } from "../texturepaint";

export type Tool =
  | "select" | "axes" | "line" | "freehand" | "spline" | "arc" | "arccenter" | "arc3" | "pie" | "rect" | "rrect" | "circle" | "polygon" | "torus"
  | "push" | "offset" | "followme" | "move" | "rotate" | "scale"
  | "tape" | "dimension" | "text" | "paint" | "vpaint" | "tpaint" | "erase" | "orbit" | "pan" | "zoom" | "section" | "place"
  | "position" | "lookaround" | "walk" | "zoomwindow" | "protractor"
  | "wall" | "wallpull" | "room" | "stairs" | "roof" | "column" | "door" | "window"
  | "smoove" | "stamp" | "drape" | "flipedge"
  | "insertloop" | "inset" | "knife"
  | "plugin";

/** Settings for the building-block tools (lengths in meters). */
export interface BuildSettings {
  /** Room mode: what a click on a wall adds, and whether the walls are shown low (a view setting only) */
  roomOpening: "door" | "window";
  wallsDown: boolean;
  wallThickness: number;
  wallHeight: number;
  stairWidth: number;
  stairRise: number;
  /** a railing up the stair, and the Railing tool's settings (#30) */
  stairRailing: "none" | "left" | "right" | "both";
  railHeight: number;
  railPostSpacing: number;
  railBalSpacing: number;
  railPostSize: number;
  railBalSize: number;
  railProfile: string;
  railBottom: boolean;
  /** the Profile sweep tool: which built-in profile, and how big */
  sweepProfile: string;
  sweepScale: number;
  roofKind: "gable" | "hip" | "shed";
  roofPitch: number;
  roofOverhang: number;
  columnSize: number;
  columnHeight: number;
  columnRound: boolean;
  /** the Ring / Torus tool (#358): pieces around the ring and around the tube, and the sweep in degrees */
  torusAround: number;
  torusTube: number;
  torusSweep: number;
  /** Door and Window tools (#264) */
  doorWidth: number;
  doorHeight: number;
  windowWidth: number;
  windowHeight: number;
  windowSill: number;
  /** Sandbox */
  smooveRadius: number;
  smooveHeight: number;
  stampOffset: number;
  gridSize: number;
  gridSpacing: number;
  contourSpacing: number;
}

export type FaceStyle = "textured" | "shaded" | "monochrome" | "hiddenline" | "wireframe" | "physical";
export type Backdrop = "sky" | "daylight" | "default" | "grey" | "paper" | "blueprint" | "night";

export interface Styles {
  xray: boolean;
  /** while a group or component is open: everything else hidden */
  hideRest?: boolean;
  /** faces in their tag's color */
  byTag?: boolean;
  /** dimensions, labels and door swings (on unless turned off) */
  notes?: boolean;
  /** the tool coach, top-left: what to do next (on unless turned off) */
  help?: boolean;
  /** SketchUp's face styles */
  face?: FaceStyle;
  /** bold outlines around shapes */
  profiles?: boolean;
  /** hand-drawn, doubled edges */
  sketchy?: boolean;
  /** edges run a little past their ends */
  extensions?: boolean;
  /** ambient occlusion: soft shading where surfaces meet */
  ao?: boolean;
  background?: Backdrop;
  /** vertex colours shown (default on) */
  vertexColors?: boolean;
  /** a checker over every face that has its own UVs, to see how a picture stretches (the UV editor's Checker) */
  checker?: boolean;
  /** things you have hidden drawn as faint dashed lines (View > Hidden Geometry, Shift+H); off by default */
  showHidden?: boolean;
  /** hidden edges shown dashed (SketchUp's Back Edges, K) */
  backEdges: boolean;
  /** draw tag and edge line weights and styles (default on) */
  lineWeights?: boolean;
  shadows: boolean;
  edges: boolean;
  parallel: boolean;
  /** Live render (#297): a real-time, good-looking view that refines while the camera is still. Worn over the other styles, never saved. */
  live?: boolean;
  /** Live render's quality (default Good) */
  liveQuality?: "draft" | "good" | "best";
  /** Live render's exposure, in stops (-3..3, default 0) */
  liveExposure?: number;
  /** edges drawn over a Live picture (off by default) */
  liveEdges?: boolean;
}

export interface Cam {
  eye: Vec3;
  target: Vec3;
  fov: number;
}

export interface ViewportApi {
  applyTyped: (text: string) => void;
  /** Esc from the Value box: drop the operation in progress, as Esc in the view does */
  cancelOp: () => void;
  /** Tools › Solid Tools: the next two clicks on solids run `op` on them */
  pickSolids: (op: string, label: string) => void;
  /** Paste: hold a copy of these on the cursor with Move; a click puts it down */
  grabCopy: (ids: number[]) => void;
  fit: () => void;
  fitSoon: () => void;
  /** the box round what a selection picks (world metres), or null: the Model panel's Transform */
  selectionBox: (sel: Sel) => { min: Vec3; max: Vec3 } | null;
  /** frame this box (world corners), e.g. where most of an imported drawing is */
  fitBox: (lo: Vec3, hi: Vec3) => void;
  view: (name: "iso" | "top" | "front" | "right" | "back" | "left") => void;
  camera: () => Cam;
  /** Play mode (#413): the camera, controls and picture to borrow, or null while the view is parallel (it needs perspective) */
  playRig: () => import("../play/session").PlayRig | null;
  goTo: (c: Cam & { photo?: string }) => void;
  clearSection: () => void;
  /** a section cut through `origin`, keeping the side `normal` points to */
  setSection: (origin: Vec3, normal: Vec3) => void;
  /** the active section plane (a point on it and its normal), if any */
  sectionPlane: () => { origin: Vec3; normal: Vec3 } | null;
  previousView: () => void;
  /** timeline playback: the camera exactly here */
  setCamera: (c: Cam) => void;
  /** a sun-study angle [azimuth, altitude] in degrees, or null for the usual light */
  setSun: (s: [number, number] | null) => void;
  /** render one frame at this size, as a JPEG data URL */
  captureFrame: (w: number, h: number, caption?: string) => string;
  /** a picture for a window: the picked things (the whole model for null), filling the frame, seen from where the camera is.
   *  The camera itself stays put. null before the first scene is drawn. */
  pictureOf: (sel: Sel | null, w: number, h: number) => string | null;
  nextView: () => void;
  /** SubD mode on a subdivision object (false when it isn't one) */
  editCage: (id: number) => boolean;
  exitCage: () => void;
  /** show the points of the curve this edge is part of, to drag (#770) */
  editCurve: (edge: number) => Promise<boolean>;
  inCage: () => boolean;
  /** a floor-plan cut: everything above `height` (m) taken away */
  planCut: (height: number) => void;
  /** slide the cut along its direction (m; + moves it deeper into what's kept) */
  moveSection: (by: number) => void;
  /** a world point on the screen (client pixels); null when it is behind the camera */
  toClient: (p: Vec3) => [number, number] | null;
  /** the ray through a client pixel */
  rayAt: (clientX: number, clientY: number) => { origin: Vec3; dir: Vec3 };
  /** a 3D mouse's slice of camera motion: orbit, pan and zoom (see spacemouse.ts) */
  navigate: (n: import("../spacemouse").Nav) => void;
  /** call `cb` whenever the camera moves; returns the way to stop */
  watchCamera: (cb: () => void) => () => void;
  /** Live render: where the picture is in its refinement, and what it costs (null when it is off) */
  liveStats: () => import("./live").LiveStats | null;
  /** Live render: the picture the view has now, as a PNG data URL, at the size it is drawn */
  liveShot: () => string | null;
}

export interface Props {
  scene: Scene | null;
  tool: Tool;
  setTool: (t: Tool) => void;
  sel: Sel;
  setSel: (s: Sel) => void;
  color: [number, number, number];
  setColor: (c: [number, number, number]) => void;
  /** an image material to paint with (instead of the color) */
  paintMaterial: string | null;
  setPaintMaterial: (m: string | null) => void;
  styles: Styles;
  placeAsset: string | null;
  build: BuildSettings;
  /** a build setting the measurements box changed (the Ring / Torus tool's pieces and sweep) */
  onBuild: (patch: Partial<BuildSettings>) => void;
  /** Vertex Paint's brush: size, strength and falloff */
  vpaint?: VPaintSettings;
  setVPaint?: (v: VPaintSettings) => void;
  /** Texture Paint's brush: size, hardness and opacity */
  tpaint?: TPaintSettings;
  setTPaint?: (v: TPaintSettings) => void;
  run: (cmd: Record<string, unknown>) => Promise<Reply>;
  onMeasure: (label: string, value: string) => void;
  onContext: (x: number, y: number) => void;
  onToast: (t: string, bad?: boolean) => void;
  /** Build with friends: the others in the room (their pins and selections), and where this person's pointer is. Absent outside a room. */
  presence?: PresenceProps;
  onSection: (on: boolean) => void;
  /** turn Parallel Projection on or off from the view: standard views (Top, Front...) switch to it and orbiting
   *  away switches back, as Blender's Auto Perspective does (#232) */
  onParallel?: (on: boolean) => void;
  /** the coach's × */
  onHideHelp?: () => void;
  /** the view is put away (the Layout workspace covers it): it keeps everything but draws nothing and takes no keys */
  paused?: boolean;
  /** View › Four Views: Top, Perspective, Front and Right side by side (viewport/quad.ts) */
  quad?: boolean;
  /** what's typed in the Value box and not yet entered: Insert Loop takes a count from it on the next click (#352) */
  typedDraft?: string;
  /** the draft was used: empty the Value box */
  onTypedUsed?: () => void;
  /** View › Scroll wheel: what a wheel event is (auto: worked out from the events, viewport/wheel.ts) */
  wheelMode?: import("./wheel").WheelMode;
  /** View › Scroll wheel › Customize…: what each wheel, trackpad and mouse-button gesture does (viewport/mouseprefs.ts, #402) */
  mousePrefs?: import("./mouseprefs").MousePrefs;
  /** Auto read the scroll as a trackpad's and it orbited, for the first time: offer the settings */
  onMouseHint?: () => void;
  api: React.MutableRefObject<ViewportApi | null>;
  /** a plugin's tool in use (tool "plugin"): where its moves and clicks go,
   * what it draws, its hint, and the point its rubber band starts from */
  pluginTool?: {
    name: string;
    hint: string;
    preview: PreviewLine[];
    anchor: [number, number, number] | null;
    /** what a SketchUp Ruby tool shows in the Measurements box */
    measure?: { label: string; value: string } | null;
    move: (at: PluginPoint, view?: ToolView) => void;
    click: (at: PluginPoint, view?: ToolView) => void;
    up?: (at: PluginPoint, view?: ToolView) => void;
    typed?: (text: string) => void;
  } | null;
}

/** A snapped point for a plugin tool (see plugins.tsx ToolPoint). */
export interface PluginPoint {
  point: [number, number, number];
  snap: string;
  face: number | null;
  normal: [number, number, number];
  shift: boolean;
  alt: boolean;
}

/** What `wall_info` tells the app about a wall: its faces, which way a positive pull goes, and every moving point's travel per metre. */
export interface WallPlan {
  face: number;
  normal: [number, number, number];
  thickness: number;
  faces: number[];
  strips: [number, number, number][][];
  moves: { v: number; at: [number, number, number]; per_m: [number, number, number] }[];
}

/** What `room_preview` tells the app about a dragged room (or why it can't be there). */
export interface RoomPreview {
  ok: boolean;
  error?: string;
  rect?: [number, number, number, number];
  inside?: [number, number, number, number];
  width?: number;
  depth?: number;
  area?: number;
  thickness?: number;
  shared?: { room: number; name: string | null; side: string }[];
  snapped?: boolean;
  /** what really happens: a new room, or a combine / subtract on `target` */
  mode?: "new" | "combine" | "subtract";
  target?: { room: number; name: string } | null;
  /** the inside outline and the wall centre-line outline (counter-clockwise), and a point inside to label */
  outline?: [number, number][];
  centre_outline?: [number, number][];
  label?: [number, number];
}

/** A room as `rooms` lists it. */
export interface RoomRow {
  id: number;
  name: string;
  area: number;
  center: [number, number, number];
  /** the corners of its walls' centre lines, and the walls' thickness */
  centre_outline: [number, number][];
  thickness: number;
}

export type Op =
  | { t: "line"; p0: THREE.Vector3; start: THREE.Vector3; cur: THREE.Vector3 }
  | { t: "rect"; p0: THREE.Vector3; n: THREE.Vector3; u: THREE.Vector3; v: THREE.Vector3; a: number; b: number }
  | { t: "circle"; c: THREE.Vector3; n: THREE.Vector3; r: number; seg: number }
  /** Ring / Torus: the center, then the ring's radius (minor null), then the tube's radius */
  | { t: "torus"; c: THREE.Vector3; n: THREE.Vector3; major: number; minor: number | null }
  | { t: "arc"; a: THREE.Vector3; b: THREE.Vector3 | null; n: THREE.Vector3; bulge: number; cur: THREE.Vector3 }
  /** center Arc and Pie: center, then the start (radius), then swing round */
  | { t: "carc"; c: THREE.Vector3; n: THREE.Vector3; a: THREE.Vector3 | null; ang: number; last: number; pie: boolean }
  /** 3-Point Arc: start, a point on it, end */
  | { t: "arc3"; a: THREE.Vector3; m: THREE.Vector3 | null; n: THREE.Vector3; cur: THREE.Vector3 }
  /** Rotated Rectangle: one side (any direction), then how far the other goes */
  | { t: "rrect"; a: THREE.Vector3; b: THREE.Vector3 | null; h: THREE.Vector3; cur: THREE.Vector3 }
  /** Freehand: the points dragged through, on the plane it started on */
  | { t: "free"; pts: THREE.Vector3[]; n: THREE.Vector3; o: THREE.Vector3 }
  /** Axes: the new origin, then the red direction, then green */
  | { t: "axes"; o: THREE.Vector3; x: THREE.Vector3 | null; cur: THREE.Vector3 }
  | { t: "push"; face: FaceInfo; origin: THREE.Vector3; n: THREE.Vector3; d: number; dragged: boolean; /** Option/Ctrl: keep the starting face (a new one is pulled out) */ keep?: boolean; /** several picked faces pushed together (#315), and whether each goes its own way */ faces?: number[]; individual?: boolean; /** Option with several faces: joint push/pull (#28), along joined normals */ joint?: boolean }
  | { t: "offset"; face: FaceInfo; start: THREE.Vector3; d: number }
  | { t: "inset"; face: FaceInfo; faces: number[]; start: THREE.Vector3; d: number; individual: boolean }
  /** Wall pull: the wall the picked face belongs to, and what the engine says moves with it */
  /** Room mode: dragging a room out between two ground corners (a, b); what the engine says about it (null: not asked yet) */
  | { t: "room"; a: THREE.Vector3; b: THREE.Vector3; preview: RoomPreview | null; asked: string; pending: boolean; alt: boolean }
  | { t: "wallpull"; face: number; plan: WallPlan; origin: THREE.Vector3; n: THREE.Vector3; d: number; dragged: boolean }
  /** Vertex Paint: the entities the brush went over, the stroke's points so far, and whether Alt (erase) was held */
  /** Texture Paint: the material's picture being painted, the stroke's points so far, and the preview copy of the pixels */
  | { t: "tpaint"; mat: string; pts: [number, number, number][]; radius: number; erase: boolean; run: TPaintRun }
  | { t: "vpaint"; targets: number[]; pts: [number, number, number][]; radius: number; erase: boolean }
  /** Eraser: press, drag over edges (each one marked), let go: all of them in one step */
  | { t: "erase"; ids: number[]; marked: Set<number>; face: number | null; shift: boolean; soften: boolean }
  | { t: "move"; base: THREE.Vector3; ids: number[]; delta: THREE.Vector3; copy: boolean; vertex?: { far: THREE.Vector3[] } }
  | { t: "rotate"; center: THREE.Vector3; n: THREE.Vector3; ref: THREE.Vector3 | null; angle: number; ids: number[]; copy?: boolean }
  /** Scale: the grip being pulled on the selection's box, what stays put (`center`), and the axes a typed factor goes to */
  | { t: "scale"; grip: Grip; box: THREE.Box3; center: THREE.Vector3; factor: Triple; axes: Axes3; ids: number[] }
  | { t: "tape"; p0: THREE.Vector3; along: THREE.Vector3 | null; cur: THREE.Vector3 }
  /** Select's drag box. `before`: the selection before the press, when the press itself selected something (a drag
   *  from on top of a thing, a reference image say, is still a box, which then replaces that click: #597) */
  | { t: "box"; x0: number; y0: number; x1: number; y1: number; mode: SelMode; before?: Sel; dragging?: boolean }
  | { t: "dim"; a: THREE.Vector3; b: THREE.Vector3 | null; off: THREE.Vector3; /** the face's or locked axis's plane normal, when the dimension lies in one (#445) */ n: THREE.Vector3 | null; cur: THREE.Vector3 }
  | { t: "text"; leader: THREE.Vector3; cur: THREE.Vector3 }
  | { t: "wall"; pts: THREE.Vector3[]; cur: THREE.Vector3 }
  /** Curve: the points clicked so far (a smooth curve goes through them) and the plane they are on */
  | { t: "spline"; pts: THREE.Vector3[]; n: THREE.Vector3; cur: THREE.Vector3 }
  | { t: "knife"; pts: THREE.Vector3[]; cur: THREE.Vector3 }
  | { t: "followme"; face: FaceInfo }
  | { t: "stairs"; at: THREE.Vector3; cur: THREE.Vector3 };

export interface LabelSpec {
  key: string;
  p: THREE.Vector3;
  text: string;
  live?: boolean;
  /** annotation id, for the delete button */
  id?: number;
  /** a model dimension: a click on it picks it, for Entity Info (#445) */
  dim?: boolean;
}

export type Last =
  | { t: "push"; face: number; d: number }
  | { t: "move"; ids: number[]; by: THREE.Vector3; copy: boolean }
  | { t: "rotate"; ids: number[]; center: THREE.Vector3; n: THREE.Vector3; angle: number; /** a copy was turned: the originals it was made from */ src?: number[] }
  | { t: "scale"; ids: number[]; center: THREE.Vector3; axes: Axes3; /** the box's size before */ size: Triple }
  /** a Tape Measure reading (typing its real length then resizes the model) */
  | { t: "tape"; d: number }
  | null;

/** What a Texture Paint stroke holds while it is dragged (the pixels are decoded a moment after the press). */
export interface TPaintRun {
  painter: Painter | null;
  /** see `trisOf` */
  tris: Float64Array;
  canvas: HTMLCanvasElement | null;
  tex: THREE.CanvasTexture | null;
  /** the materials of the meshes that wear the preview, and what they wore before */
  swapped: { m: THREE.MeshLambertMaterial; map: THREE.Texture | null }[];
  /** settles once the picture is decoded and the preview is up (false: it could not be) */
  ready: Promise<boolean>;
  frame: number;
}

/** The room, as the view shows it (group/session.ts holds the room itself). */
export interface PresenceProps {
  remotes: RemoteView[];
  /** where the pointer is over the model, in metres (null: it left); the page sends it on, a few times a second */
  onCursor: (at: Vec3 | null) => void;
}
