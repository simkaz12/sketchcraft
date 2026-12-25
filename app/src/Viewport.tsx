import { descendants } from "./grouptree";
import { glideOn, watchGlide } from "./glide";
import { translate, useLocale } from "./locale";
import { TEXTURING_SET } from "./texturing-set";
import { fileLabel, fixtureOf, wallSnap } from "./fixtures";
import { innermostPart, laidOutParts } from "./laidoutbar";
// The 3D view. Draws the engine's scene with three.js and turns mouse and
// keyboard input into engine commands. Z is up, units are meters.
import { useEffect, useRef, useState } from "react";
import { ask, confirm } from "./ask";
import { AxisGizmo } from "./gizmo";
import * as THREE from "three";
import type { Nav } from "./spacemouse";
import { isRotateState, orbitPivotEnabled, pivotShift } from "./viewport/pivot";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TouchGestures, touchMapping } from "./touch";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { setupAO, skipAO, syncAO } from "./viewport/ao";
import { cornerNear } from "./viewport/corner";
import { edgeHidden, pickAmongTies } from "./viewport/picktie";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { edgePens } from "./viewport/linepens";
import { isAxisView, VIEW_DIRECTIONS, type StandardView } from "./viewport/standardviews";
import { sectionCap, type CutAnswer } from "./viewport/sectioncap";
import { clearMesh, clearTriangles } from "./viewport/seethrough";
import { cleanLabel, type PreviewLine } from "./pluginclean";
import { spliceList } from "./scenedelta";
import { expansions, instancedBounds, instancedIds, instancedTriangles, restView } from "./instanced";
import { InstancedLayer } from "./viewport/instancing";
import { instancingFor, lodOn } from "./viewport/instancingmode";
import { modelRevision, exec, type Annotation, type FaceInfo, type Reply, type Scene, type Vec3 } from "./engine";
import { CageEditor, type CageData, type CageUi } from "./cage";
import { CageBar } from "./cagebar";
import { CurveEditor, type CurveNow, type CurveUi } from "./curveedit";
import { CurveBar } from "./curvebar";
import { guide, type Guide } from "./guide";
import { Icons } from "./icons";
import { snapLabel } from "./snaplabel";
import { pickDimension, pickDimensions, pickedDimensions, subscribeDimension } from "./dimsel";
import { pickGuide, pickedGuide, subscribeGuide } from "./guidesel";
import { AXES, AXIS_COLORS, closestOnLine, guideAt, guideSegments, infer, pruneRecent, rayFrom, setDrawingAxes, V, type Axis, type InferEnv, type Pick, type Snap } from "./inference";
import { combine, EMPTY, selIds, selMode, toggle, type Sel } from "./selection";
import { formatLength, parseLengths } from "./units";
import { anchorOf, axesOf, gripsOf, pull, typedFactor, type Grip, type Triple } from "./scalegrips";
import { limitTube, parseTorusTyped, torusCommand } from "./torus";
import { autoTagColor, ACCENT, SCALE_GREEN, WARN_RED, BACKGROUNDS, hasSky, skyDome, tintSky } from "./viewport/colors";
import { hexNumber, loadSelectionStyle, onSelectionStyle } from "./selectionstyle";
import { splitLocked } from "./viewport/lockedsel";
import { levelKey, selectable } from "./editcontext";
import { PresenceLayer } from "./viewport/presence";
import { cappedSelection, remoteSelectionKey } from "./group/remotesel";
import { closedPartOf, FACE_TOOLS } from "./viewport/closedpart";
import { FrameWatch } from "./viewport/framewatch";
import {
  ControlsHold,
  applyWorld,
  orthoExtents,
  orthoZoomFor,
  reseatedTarget,
  type Box,
  type CameraHost,
  type CameraSnapshot,
  type PivotMode,
} from "./viewport/navlibpose";
import { FrameGovernor, LIVE_BASE_EXPOSURE, LIVE_PRESETS, effectiveQuality, exposureOf, liveFill, liveStyles, qualityOf, type LiveStats } from "./viewport/live";
import { LiveRig, LiveSky } from "./viewport/liverig";
import { PANES, PANE_DIRS, isFlatView, paneAt, paneBox, paneLabel, type PaneName } from "./viewport/quad";
import { FACE_OFFSET, FACE_OFFSET_UNDER_PICTURES, PICTURE_OFFSET } from "./viewport/depth";
import { FIT_RADIUS_FLOOR, MAX_PERSPECTIVE_NEAR, MIN_ZOOM_DISTANCE, fitDistance, fitRadius, perspectiveNear } from "./viewport/fit";
import { makeLights, shadowCatcher, aimShadowCamera, groundGrid, studioEnvironment } from "./viewport/lightrig";
import { makeFigure, turnToCamera } from "./viewport/figures";
import { backEdgeLines, styledEdges, averagedNormals, smoothNormals, cornerColors } from "./viewport/edges";
import { adoptPainted, checkerTexture, forgetPainted, profileMaterial, pbrMaterial, pbrSetParams, setGpuMaxTexture, textureFor, beginTextures, trimTextures } from "./viewport/materials";
import { hdriRotation, loadHdriLight, type HdriLight } from "./viewport/hdri";
import { DEFAULT_TPAINT, decodePixels, Painter, sampleRgba, stroke3DCommand, trisOf, uvAt } from "./texturepaint";
import { UP, r4, r6, MIN_LEN, arr, circleThrough, bulgeThrough, basis, arcPoints, offsetOutline } from "./viewport/geometry";
import { DEFAULT_SPLINE_SEGMENTS, openingSpot, segmentCount, splinePoints } from "./viewmath";
import { selectMarquee } from "./viewport/marquee";
import { contextEventAction, isMenuKey, isRightClick } from "./viewport/rightclick";
import { isMac, isTypingTarget } from "./keymap";
import { previewOpen } from "./modelpreview";
import { pictureSize } from "./picturecost";
import { paintCommand, paintReach } from "./paintmods";
import { DEFAULT_VPAINT, effectiveRadius, extendStroke, ringPoints, sceneDiagonal, stepRadius, strokeCommand } from "./vertexpaint";
import type { ToolView } from "./pluginhost";
import type { Tool, BuildSettings, FaceStyle, Backdrop, Styles, Cam, ViewportApi, PluginPoint, Props, Op, LabelSpec, Last, WallPlan, RoomPreview, RoomRow, TPaintRun } from "./viewport/types";
import { stairRailingFields } from "./assemblies";
import { newWheelMemory, wheelKind } from "./viewport/wheel";
import { readWheelSeen, WHEEL_SEEN_KEY } from "./viewport/wheelpref";
import { buttonAction, defaultPrefs, dragFor, HINT_KEY, shouldShowHint, touchOnly, wheelGesture } from "./viewport/mouseprefs";
import { areaText, dragLabel, fillRects, gridStep, groundCorners, modeLabel, roomLabel, roomMode, roomModeKey, snapRoomPoint, type Rect, type RoomMode, type RoomSnap } from "./viewport/rooms";

/** The most copies one array may make (x / * / /): a typed slip (x2000) must not tie the model up for minutes */
const MAX_ARRAY_COPIES = 360;
/** Pieces in the outlines drawn while a ring is being sized. */
const TORUS_PREVIEW_SEGMENTS = 48;
/** The longest text a label in the view shows (more is in its tip) */
const MAX_LABEL_CHARS = 160;
/** How far (in screen pixels) Select's press must travel to be a drag box rather than a click */
const BOX_DRAG_PX = 4;
export { autoTagColor };
export type { Tool, BuildSettings, FaceStyle, Backdrop, Styles, Cam, ViewportApi, PluginPoint };

declare module "./viewport/types" {
  interface ViewportApi {
    /** the view as 3Dconnexion's Navigation Library drives it (viewport/navlibpose.ts) */
    cameraHost: CameraHost;
  }
}

/** how long the pointer or the camera rests before the rotation point is picked again (ms) */
const PIVOT_IDLE_MS = 150;

function pivotMarker(): THREE.Points {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      pixels.set(r > 1 ? [0, 0, 0, 0] : r > 0.65 ? [255, 255, 255, 255] : [107, 92, 255, 255], (y * size + x) * 4);
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;

  const geometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3()]);
  const material = new THREE.PointsMaterial({
    map,
    size: 14,
    sizeAttenuation: false,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const marker = new THREE.Points(geometry, material);
  marker.renderOrder = 999;
  marker.frustumCulled = false;
  skipAO(marker);
  return marker;
}








// display units come from the model; set whenever a scene arrives
let units = "m";
const fmt = (x: number) => formatLength(x, units);



/** The live props once the handlers have checked there is a scene. */
type Live = Props & { scene: Scene };

/** What the pointer handlers hand each tool's step: the event, the live props, the inference
 *  environment, the operation in progress and the current selection. */
interface DownArgs {
  e: PointerEvent;
  L: Live;
  E: InferEnv;
  op: Op | null;
  sel: Sel;
}
/** The same for a move, with the operation narrowed to the kind this step handles. */
interface MoveArgs<K extends Op["t"]> {
  e: PointerEvent;
  L: Live;
  E: InferEnv;
  op: Extract<Op, { t: K }>;
  lock: Axis | null;
}

/** Parallel to Edge and Edge Extension (#520): magenta, as in SketchUp */
const PARALLEL_COLOR = 0xd23fd2;

/** Build with friends: another builder's selection is a lighter tint than your own, with edges a little thinner. */
const REMOTE_TINT = 0.3;
const REMOTE_WIDTH = 4;
/** How often (ms) this person's pointer place is worked out and sent on */
const PRESENCE_POINTER_MS = 60;

export default function Viewport(props: Props) {
  const { language } = useLocale();
  const localeRef = useRef(language);
  localeRef.current = language;
  /** words for the current language, readable from the pointer handlers */
  const tl = (id: string) => translate(localeRef.current, id);
  const { scene, tool, placeAsset } = props;
  // Live render (#297) wears a look over the styles; everything below reads the worn one
  const styles = liveStyles(props.styles);
  const host = useRef<HTMLDivElement>(null);
  const labelLayer = useRef<HTMLDivElement>(null);
  /** how a selection looks, the person's choice (#513); a change redraws the overlay */
  const selLook = useRef(loadSelectionStyle());
  useEffect(() => {
    const off = onSelectionStyle((v) => {
      selLook.current = v;
      drawOverlay();
    });
    return off;
  }, []);
  const [hint, setHint] = useState<{ x: number; y: number; label: string; kind: string } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  const live = useRef(props);
  /** a standard view turned Parallel on by itself: the way it looks (camera direction), to go back to perspective
   *  once the camera turns away from it */
  const autoParallel = useRef<THREE.Vector3 | null>(null);
  /** a floor plan's cut (Plan, View › Plan, the Arch strip's floors): it lasts while the view looks straight down.
   *  "armed" until the camera gets there, then "on"; orbiting away removes the cut (#305) */
  const planWatch = useRef<{ phase: "armed" | "on"; at: number } | null>(null);
  /** How many quick presses in a row (1 single, 2 double, 3 triple) and the last press */
  const clicks = useRef(1);
  const lastDown = useRef<{ t: number; x: number; y: number; button: number } | null>(null);
  live.current = props.styles.live ? { ...props, styles } : props;

  const t = useRef<{
    renderer: THREE.WebGLRenderer;
    persp: THREE.PerspectiveCamera;
    ortho: THREE.OrthographicCamera;
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
    controls: OrbitControls;
    world: THREE.Scene;
    sun: THREE.DirectionalLight;
    model: THREE.Group;
    overlay: THREE.Group;
    preview: THREE.Group;
    /** the Scale tool's handles */
    grips: THREE.Group;
    /** what was just moved, turned or scaled, shown where it goes until the engine's answer is drawn */
    settling: THREE.Group;
    /** SubD mode's cage and live surface */
    cage: THREE.Group;
    ground: THREE.Group;
    /** the Classic look's sky over ground: a dome that follows the camera */
    sky: THREE.Mesh;
    catcher: THREE.Mesh;
    pickMesh: THREE.Mesh | null;
    /** components drawn as instances (#33), and the copy of each that picking tests */
    inst?: InstancedLayer | null;
    editMesh: THREE.Mesh | null;
    groundZ: number;
    /** face-me figures, turned toward the camera every frame */
    figures?: { id: number; obj: THREE.Group; mesh: THREE.Mesh; lines: THREE.LineSegments; facing: number }[];
  } | null>(null);

  /** camera tools: eye height, the drag in progress, keys held, view history */
  const camTool = useRef<{ eyeH: number; drag: { x: number; y: number; at: number } | null; keys: Set<string>; loop: number; history: Cam[]; at: number; box: HTMLDivElement | null }>({ eyeH: 1.68, drag: null, keys: new Set(), loop: 0, history: [], at: -1, box: null });
  /** the studio reflection for the physically based style (made the first time) */
  const envMap = useRef<THREE.Texture | null>(null);
  /** the red / green / blue lines at the drawing axes' origin */
  const axesGroup = useRef(new THREE.Group());
  /** the section plane last taken from the scene (id, place), so the cut follows it */
  const secKey = useRef("");
  /** point clouds on show: their group, and each one's points by id (with the version they're from) */
  const cloudGroup = useRef(new THREE.Group());
  const cloudObjs = useRef(new Map<number, { version: number; points: THREE.Points }>());
  /** SubD mode: the cage editor while a subdivision object is being shaped */
  const cageEd = useRef<CageEditor | null>(null);
  const lastPointer = useRef({ x: 0, y: 0 });
  /** Build with friends: the other builders' pins and name tags (null until the view is up) */
  const presence = useRef<PresenceLayer | null>(null);
  const remoteSelKey = useRef("");
  /** lights: the sky, where the sun sits around the model, and a sun-study angle */
  const rig = useRef<{ hemi: THREE.HemisphereLight | null; c: THREE.Vector3; r: number; sun: [number, number] | null }>({ hemi: null, c: new THREE.Vector3(), r: 20, sun: null });
  const [cageUi, setCageUi] = useState<CageUi | null>(null);
  /** the curve being edited by its points (#770) */
  const curveEd = useRef<CurveEditor | null>(null);
  const [curveUi, setCurveUi] = useState<CurveUi | null>(null);
  const curveOpened = useRef(0);
  /** newest section-fill request (older answers are dropped) */
  const sectionTicket = useRef(0);
  /** ambient occlusion post-processing, made the first time it's turned on */
  const ao = useRef<{ composer: EffectComposer; rp: RenderPass; gt: GTAOPass } | null>(null);
  const [backdrop, setBackdrop] = useState<string | null>(null);
  /** what the current tool wants next (shown top-left) */
  const [coach, setCoach] = useState<Guide | null>(null);
  const coachKey = useRef("");
  /** the tool's icon riding along with the cursor */
  const badge = useRef<HTMLDivElement>(null);
  const backdropOn = useRef(false);
  /** Live render: the drawing rig (made on first use), its sky, the frame-time governor and what to tell the panel */
  const liveRef = useRef<{ rig: LiveRig | null; sky: LiveSky; gov: FrameGovernor; lastMove: number; moving: boolean; tris: number; ratio: number }>(null as never);
  if (!liveRef.current) liveRef.current = { rig: null, sky: new LiveSky(), gov: new FrameGovernor(), lastMove: 0, moving: false, tris: 0, ratio: 0 };
  // the axis gizmo reads the live camera every frame (a stable function)
  const gizmoCamera = useRef(() => t.current?.camera ?? null).current;
  const st = useRef<{
    op: Op | null;
    last: Last;
    /** `modelRevision()` when `last` was done: it is repeated ("x5", a retyped value) only while nothing else ran since */
    lastAt: number;
    lock: Axis | null;
    /** the pointer last used is a finger: it hovers over nothing */
    finger?: boolean;
    hover: number | null;
    hoverEdge: number | null;
    /** Scale: the handle under the pointer */
    hoverGrip: Grip | null;
    /** the guide line under the cursor with Select or the Eraser (#732) */
    hoverGuide: number | null;
    /** Wall pull: the wall under the cursor (plan null: asking the engine, or it isn't a wall that can be pulled) */
    wall: { face: number; plan: WallPlan | null; scene: Scene; at: THREE.Vector3 } | null;
    /** Room mode: the rooms (for their labels), and the low-walls clip, a view setting that never reaches the model */
    rooms: RoomRow[];
    cutaway: THREE.Plane | null;
    /** last inference shown (Shift locks to it) */
    snap: Snap | null;
    /** the lock came from holding Shift (released with it) */
    shiftLock: boolean;
    /** Zoom tool drag */
    zoomY: number | null;
    /** where the Zoom tool's drag began: the point it zooms toward */
    zoomAt: { clientX: number; clientY: number } | null;
    space: boolean;
    spaceUsed: boolean;
    /** the meshes of the last plain build, which a delta can change in place (see `patchModel`) */
    built: { rev: number; key: string; geo: THREE.BufferGeometry; bgeo: THREE.BufferGeometry; outline: THREE.BufferGeometry | null; edge: THREE.BufferGeometry | null; pick: THREE.Mesh; core: number } | null;
    /** the `srev` of the scene the meshes were last built or patched from (a scene that says it draws the same needs no build, #559) */
    drawn: number | null;
    fitted: boolean;
    fitNext: boolean;
    section: THREE.Plane | null;
    /** every plane cutting now (the first is `section`): the model keeps what is on the keep side of all of them */
    sections: THREE.Plane[];
    segs: { circle: number; polygon: number; spline: number; loop: number; loopT: number | null };
    /** Insert Loop: the strip under the cursor (its ring of edges, in order) */
    loopRing: { edge: number; ring: number[]; closed: boolean } | null;
    rightDown: { x: number; y: number; t: number; held: boolean } | null;
    /** when our context menu last opened, and when a right-drag pan last ended (performance.now) */
    menuAt: number;
    panAt: number;
    selOverride: Sel | null;
    steppedOut?: boolean;
    level?: string;
    /** a paste waiting for the Move tool: these ids, held on the cursor as a copy */
    pendingGrab?: number[] | null;
    /** Tools › Solid Tools: waiting for clicks on two solids (the first one picked cuts, for Subtract and Trim) */
    /** the left button went down with a plugin tool: its release goes there too */
    pluginDown?: boolean;
    solidPick?: { op: string; label: string; first: number | null } | null;
    press: { x: number; y: number; fresh: boolean } | null;
    labels: LabelSpec[];
    liveLabels: LabelSpec[];
    labelEls: Map<string, HTMLDivElement>;
  }>({ press: null, labels: [], liveLabels: [], labelEls: new Map(), op: null, last: null, lastAt: -1, lock: null, hover: null, hoverEdge: null, hoverGrip: null, hoverGuide: null, wall: null, rooms: [], cutaway: null, snap: null, shiftLock: false, zoomY: null, zoomAt: null, space: false, spaceUsed: false, built: null, drawn: null, fitted: false, fitNext: false, section: null, sections: [], segs: { circle: 24, polygon: 6, spline: DEFAULT_SPLINE_SEGMENTS, loop: 1, loopT: null }, loopRing: null, rightDown: null, menuAt: -1e9, panAt: -1e9, selOverride: null });

  /** render on demand: decides each animation frame whether the view needs drawing */
  const frameWatch = useRef<FrameWatch | null>(null);
  /** Four Views: each pane's own camera and target (the active pane's live in t.camera and t.controls while it's active) */
  const quad = useRef<{ on: boolean; active: number; panes: { name: PaneName; cam: THREE.PerspectiveCamera | THREE.OrthographicCamera; target: THREE.Vector3 }[] }>({ on: false, active: 1, panes: [] });
  const [quadActive, setQuadActive] = useState(1);
  /** the camera move in progress (goTo): finished at once when Four Views changes pane */
  const camMove = useRef<(() => void) | null>(null);
  /** stops the goTo glide where it is */
  const camStop = useRef<(() => void) | null>(null);
  /** what the 3D mouse's camera host keeps between calls */
  const nav = useRef({
    hold: new ControlsHold(),
    listeners: new Set<() => void>(),
    seen: "",
    cursor: null as Vec3 | null,
    centre: null as Vec3 | null,
    idleTimer: 0,
    centreDue: false,
    modelBox: null as { scene: Scene | null; box: Box } | null,
    selectionBox: null as { scene: Scene | null; sel: Sel; box: Box | null } | null,
    marker: null as THREE.Points | null,
    dropOrbitPivot: () => {},
  });
  const [cameraHost] = useState(makeCameraHost);
  /** each pane's name, from where its camera looks (Top, Front, Perspective...): it follows the view, not the pane */
  const [paneNames, setPaneNames] = useState<string[]>(["menu.view.top", "menu.perspective", "menu.view.front", "menu.view.right"]);
  if (!frameWatch.current) frameWatch.current = new FrameWatch();

  // dev builds: inspect the tool state from the console (window.__sketchcraft); the UI tests count frames drawn and,
  // in __sketchcraftRender, the triangles the current scene draws (the benchmark of #35 waits for them)
  if (import.meta.env.DEV) Object.assign(window as unknown as Record<string, unknown>, { __sketchcraft: st, __sketchcraftView: t, __sketchcraftFrames: frameWatch.current, __sketchcraftLive: live, __sketchcraftRender: liveRef, __sketchcraftApi: props.api, __sketchcraftInstExpansions: expansions });

  // ---------------------------------------------------------------- setup
  // a dimension picked or let go: its label shows it
  useEffect(() => subscribeDimension(() => syncLabels()), []); // eslint-disable-line react-hooks/exhaustive-deps
  // a guide picked or let go: it is drawn highlighted while picked (#732)
  useEffect(() => subscribeGuide(() => drawOverlay()), []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = host.current!;
    // alpha: a matched photo can show through behind the model
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    setGpuMaxTexture(renderer.capabilities.maxTextureSize);
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setClearColor(0xf3f4f8);
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.localClippingEnabled = true;
    el.appendChild(renderer.domElement);
    const frames = frameWatch.current!;
    // Without preventDefault() on the loss event the browser never fires "restored",
    // so the canvas would stay blank after a GPU reset (#846/#51).
    renderer.domElement.addEventListener("webglcontextlost", (e) => e.preventDefault());
    renderer.domElement.addEventListener("webglcontextrestored", () => frames.invalidate());

    const persp = new THREE.PerspectiveCamera(40, 1, MAX_PERSPECTIVE_NEAR, 20000);
    persp.up.set(0, 0, 1);
    persp.position.set(30, -40, 28);
    const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, -10000, 10000);
    ortho.up.set(0, 0, 1);
    const controls = new OrbitControls(persp, renderer.domElement);
    // the glide after an orbit or pan: Camera > Smooth Camera (#251)
    controls.enableDamping = glideOn();
    controls.dampingFactor = 0.14;
    const unwatchGlide = watchGlide((on) => (controls.enableDamping = on));
    controls.screenSpacePanning = true;
    controls.zoomToCursor = true;
    controls.minDistance = MIN_ZOOM_DISTANCE;
    controls.enableZoom = false; // our own wheel handler: trackpads orbit, pinch zooms
    // Four Views: OrbitControls measures a drag against the whole canvas, and a pane is half as wide and high, so the
    // model would slide at half the pointer's speed
    const orbitPan = controls as unknown as { _pan: (dx: number, dy: number) => void };
    const panWhole = orbitPan._pan.bind(controls);
    orbitPan._pan = (dx, dy) => (quad.current.on ? panWhole(dx * 2, dy * 2) : panWhole(dx, dy));
    // Four Views: a click (any button) in a pane makes it the one the tools and the camera work in, as in Maya; a
    // scroll zooms the pane it's over. Not on hover: the way up to the view bar crosses the top panes, and the view
    // you then picked went to whichever one the pointer passed last
    const paneUnder = (e: PointerEvent | WheelEvent) => {
      if (!quad.current.on) return;
      // mid-operation (a line started in Top), the pane under the pointer follows it, so it can be finished in Front
      if (e.type === "pointermove" && !(st.current.op && !(e as PointerEvent).buttons)) return;
      const r = renderer.domElement.getBoundingClientRect();
      activatePane(paneAt(e.clientX - r.left, e.clientY - r.top, r.width, r.height));
    };
    for (const k of ["pointerdown", "pointermove", "wheel"] as const) el.addEventListener(k, paneUnder, { capture: true, passive: true });

    // Orbit about the surface point under the cursor when an orbit starts (SketchUp's way); off with sketchcraft.orbitPivot=off.
    // Nothing under the cursor: the view's centre, as before. The camera's eye never moves at the start, so the view does not jump.
    const pivotUnder = (cx: number, cy: number): THREE.Vector3 | null => {
      let on = true;
      try {
        on = orbitPivotEnabled((k) => localStorage.getItem(k));
      } catch {
        /* private window: on */
      }
      if (!on || !t.current) return null;
      return pickPoint({ clientX: cx, clientY: cy })?.point ?? null;
    };
    let swipePivot: THREE.Vector3 | null = null;
    let swipeAt = 0;
    let pivot: THREE.Vector3 | null = null;
    let pivotTimer = 0;
    let lastQuat = new THREE.Quaternion();
    let lastDown = { x: 0, y: 0 };
    window.addEventListener("pointerdown", (e) => (lastDown = { x: e.clientX, y: e.clientY }), true);

    // What a wheel event does (zoom, orbit or pan) comes from Mouse & trackpad settings (viewport/mouseprefs.ts, #402):
    // by default a mouse wheel zooms, a trackpad swipe orbits (Shift pans) and a pinch zooms, toward the cursor.
    // Which device sent it: viewport/wheel.ts (#232).
    const wheelMem = newWheelMemory(readWheelSeen());
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const T = t.current;
      if (!T) return;
      const cam = T.camera;
      const target = T.controls.target;
      const prefs = live.current.mousePrefs ?? defaultPrefs(live.current.wheelMode ?? "auto");
      const sureBefore = wheelMem.sure;
      const kind = wheelKind(e, prefs.device, performance.now(), wheelMem);
      if (wheelMem.sure !== sureBefore && wheelMem.sure) {
        try {
          localStorage.setItem(WHEEL_SEEN_KEY, wheelMem.sure);
        } catch {}
      }
      const g = wheelGesture(e, kind, prefs);
      if (!g) return;
      if (g.type === "orbit" && live.current.onMouseHint) {
        let seen = true;
        try {
          seen = localStorage.getItem(HINT_KEY) != null;
        } catch {}
        if (shouldShowHint({ prefs, kind, gesture: g, seen, touchOnly: touchOnly() })) {
          try {
            localStorage.setItem(HINT_KEY, "1");
          } catch {}
          live.current.onMouseHint();
        }
      }
      if (g.type === "pan") {
        const dist = cam.position.distanceTo(target);
        const k = dist * 0.0016;
        const right = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 1);
        const d = right.multiplyScalar(g.dx * k).add(up.multiplyScalar(-g.dy * k));
        cam.position.add(d);
        target.add(d);
      } else if (g.type === "orbit") {
        // orbit around the target, Z up
        if (nav.current.hold.held) cam.lookAt(target);
        const before = cam.quaternion.clone();
        const off = cam.position.clone().sub(target);
        const r = off.length();
        const az = Math.atan2(off.y, off.x) - g.dx * 0.006;
        let el = Math.asin(THREE.MathUtils.clamp(off.z / r, -1, 1)) + g.dy * 0.006;
        el = THREE.MathUtils.clamp(el, -1.5, 1.5);
        cam.position.set(target.x + r * Math.cos(el) * Math.cos(az), target.y + r * Math.cos(el) * Math.sin(az), target.z + r * Math.sin(el));
        cam.lookAt(target);
        // turn about the point under the cursor where the swipe began, not the view's centre
        const now = performance.now();
        if (now - swipeAt > 300) swipePivot = pivotUnder(e.clientX, e.clientY);
        swipeAt = now;
        if (swipePivot) {
          const d = pivotShift(swipePivot, target, before, cam.quaternion);
          cam.position.add(d);
          target.add(d);
        }
      } else {
        // zoom toward what's under the cursor (or the view's centre, if that is switched off)
        const f = Math.exp(g.amount);
        const rect = viewRect();
        const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ndcY = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        if (cam === T.ortho) {
          // toward the cursor too: the point under it stays put
          const ndc = new THREE.Vector3(prefs.zoomToCursor ? ndcX : 0, prefs.zoomToCursor ? ndcY : 0, 0);
          const before = ndc.clone().unproject(T.ortho);
          T.ortho.zoom = THREE.MathUtils.clamp(T.ortho.zoom / f, 0.02, 200);
          T.ortho.updateProjectionMatrix();
          const shift = before.sub(ndc.clone().unproject(T.ortho));
          T.ortho.position.add(shift);
          target.add(shift);
          T.ortho.updateMatrixWorld();
        } else {
          zoomPerspective(f, e, prefs.zoomToCursor);
        }
      }
      if (cam === T.ortho) T.persp.position.copy(cam.position);
      syncPerspectiveNear(T.camera.position.distanceTo(T.controls.target));
    };
    renderer.domElement.addEventListener("wheel", wheel, { passive: false });
    // the middle and right buttons do what Mouse & trackpad settings say, with or without Shift (#402)
    renderer.domElement.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType !== "mouse" || (e.button !== 1 && e.button !== 2)) return;
        const prefs = live.current.mousePrefs;
        if (!prefs) return;
        const keyDown = e.shiftKey || e.ctrlKey || e.metaKey; // OrbitControls swaps rotate and pan while one is down
        const m = dragFor(buttonAction(prefs, e.button, e.shiftKey), keyDown);
        const to = m === "rotate" ? THREE.MOUSE.ROTATE : m === "pan" ? THREE.MOUSE.PAN : (null as unknown as THREE.MOUSE);
        if (e.button === 1) controls.mouseButtons.MIDDLE = to;
        else controls.mouseButtons.RIGHT = to;
      },
      true,
    );
    // double-click the wheel (middle button): centre the view on the point clicked, keeping the angle (SketchUp)
    renderer.domElement.addEventListener("auxclick", (e) => {
      if (e.button !== 1 || e.detail !== 2) return;
      const T = t.current;
      const q = T && pickPoint({ clientX: e.clientX, clientY: e.clientY })?.point;
      if (!T || !q) return;
      const d = q.clone().sub(T.controls.target);
      T.camera.position.add(d);
      if (T.camera === T.ortho) T.persp.position.copy(T.camera.position);
      T.controls.target.copy(q);
      T.controls.update();
    });
    // moving the camera leaves a matched photo's view (as in SketchUp)
    nav.current.dropOrbitPivot = () => (pivot = null);
    controls.addEventListener("start", () => {
      window.clearTimeout(pivotTimer);
      lastQuat = controls.object.quaternion.clone();
      pivot = isRotateState((controls as unknown as { state: number }).state) ? pivotUnder(lastDown.x, lastDown.y) : null;
      if (backdropOn.current) showBackdrop(null);
      rememberView();
    });
    controls.addEventListener("end", () => {
      rememberView();
      // the turn eases out for a moment after the drag ends; after that, other camera moves are not about the pivot
      pivotTimer = window.setTimeout(() => (pivot = null), 2000);
    });
    // the first mouse drag after a 3D mouse motion levels the camera (a click alone leaves it as it is)
    const levelOnDrag = (e: PointerEvent) => {
      const dragging = e.buttons !== 0 && (controls as unknown as { state: number }).state !== -1;
      if (!dragging || !nav.current.hold.held) return;
      nav.current.hold.release();
      const keep = pivot;
      pivot = null;
      controls.update();
      pivot = keep;
    };
    // each step of a turn (and of its easing out) is made about the picked point instead of the target
    controls.addEventListener("change", () => {
      const cam = controls.object;
      if (pivot) {
        const d = pivotShift(pivot, controls.target, lastQuat, cam.quaternion);
        cam.position.add(d);
        controls.target.add(d);
      }
      lastQuat = cam.quaternion.clone();
    });
    renderer.domElement.addEventListener("wheel", () => backdropOn.current && showBackdrop(null));

    const world = new THREE.Scene();
    const { hemi, sun } = makeLights();
    rig.current.hemi = hemi;
    world.add(hemi, sun, sun.target);
    if (labelLayer.current) {
      presence.current = new PresenceLayer(labelLayer.current);
      world.add(presence.current.group);
    }

    const ground = new THREE.Group();
    const grid = groundGrid();
    ground.add(grid);
    // the drawing axes (moved and turned by the Axes tool)
    axesGroup.current.matrixAutoUpdate = false;
    for (const [to, c] of [[[300, 0, 0], AXIS_COLORS[0]], [[0, 300, 0], AXIS_COLORS[1]], [[0, 0, 300], AXIS_COLORS[2]]] as [Vec3, number][]) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), V(to)]);
      axesGroup.current.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.55 })));
    }
    world.add(axesGroup.current);
    const catcher = shadowCatcher();
    ground.add(catcher);
    world.add(ground);
    const sky = skyDome();
    skipAO(sky);
    skipAO(ground);
    world.add(sky);
    world.add(liveRef.current.sky.group, liveRef.current.sky.ground);

    const model = new THREE.Group();
    const overlay = new THREE.Group();
    const preview = new THREE.Group();
    const cage = new THREE.Group();
    const grips = new THREE.Group();
    const settling = new THREE.Group();
    world.add(model, overlay, preview, grips, settling, cage, cloudGroup.current);
    // only the model's own faces cast ambient occlusion
    for (const o of [overlay, preview, grips, settling, cage]) skipAO(o);

    t.current = { renderer, persp, ortho, camera: persp, controls, world, sun, model, overlay, preview, grips, settling, cage, ground, sky, catcher, pickMesh: null, editMesh: null, groundZ: 0 };
    const syncControlsNear = () => syncPerspectiveNear(t.current!.camera.position.distanceTo(controls.target));
    controls.addEventListener("change", syncControlsNear);
    const pointerMoves = (e: PointerEvent) => {
      levelOnDrag(e);
      schedulePivot(false);
    };
    renderer.domElement.addEventListener("pointermove", pointerMoves);

    const resize = () => {
      const { clientWidth: w, clientHeight: h } = el;
      renderer.setSize(w, h);
      frames.invalidate(); // a resized canvas starts blank, even at the same size
      ao.current?.composer.setSize(w, h); // sizes the AO pass too, in device pixels
      liveRef.current.rig?.resize();
      persp.aspect = w / Math.max(h, 1);
      persp.updateProjectionMatrix();
      syncOrtho(false);
      // Four Views: the panes waiting their turn take the new shape too
      for (const p of quad.current.panes) {
        const c = p.cam;
        if (c instanceof THREE.PerspectiveCamera) c.aspect = persp.aspect;
        else {
          c.left = -c.top * persp.aspect;
          c.right = c.top * persp.aspect;
        }
        c.updateProjectionMatrix();
      }
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0;
    let paneNamesNow: string[] = [];
    const loop = () => {
      // put away under the Layout workspace: nothing moves, nothing is drawn, until it shows again
      // (dev builds: a timing test stops the drawing, so software drawing of a big model doesn't hide what the page's own code costs)
      if (live.current.paused || (import.meta.env.DEV && (window as unknown as Record<string, unknown>).__pauseRender)) {
        frames.invalidate();
        raf = requestAnimationFrame(loop);
        return;
      }
      if (!nav.current.hold.suspended) controls.update();
      watchNavCamera();
      const cam = t.current!.camera;
      // orbited away from a standard view that turned Parallel on: back to perspective
      const ap = autoParallel.current;
      if (ap && !quad.current.on && cam.getWorldDirection(new THREE.Vector3()).dot(ap) < Math.cos(THREE.MathUtils.degToRad(1))) {
        autoParallel.current = null;
        live.current.onParallel?.(false);
      }
      // orbited out of a floor plan: its cut goes too, or everything above it stays hidden in 3D (#305)
      const pw = planWatch.current;
      if (pw) {
        const down = -cam.getWorldDirection(new THREE.Vector3()).z > Math.cos(THREE.MathUtils.degToRad(1));
        if (pw.phase === "armed") {
          if (down) pw.phase = "on";
          else if (performance.now() - pw.at > 3000) planWatch.current = null; // never went to the top view
        } else if (!down) {
          planWatch.current = null;
          const sc = live.current.scene;
          const plan = sc?.sections?.find((x) => x.id === sc.activeSection && x.name === "Floor plan");
          if (plan) {
            void live.current.run({ cmd: "section_off" });
            live.current.onToast(tl("vp.planRemoved"));
          }
        }
      }
      if (sky.visible) {
        sky.position.copy(cam.position);
        sky.scale.setScalar(Math.max(cam.near * 10, Math.min(cam.far * 0.5, 5000)));
      }
      turnFigures();
      // copies of a repeated component: each draws as much as its distance from the camera is worth (#33)
      if (t.current!.inst) {
        if (quad.current.on) t.current!.inst.showAll();
        else t.current!.inst.update(cam);
      }
      // render on demand: a frame only when the picture would change (see viewport/framewatch.ts)
      const q = quad.current;
      if (q.on) {
        // name each pane from where it looks; Top, Front, Right... stay square to their axis (pan and zoom only), as in
        // Maya and Blender, and any other view orbits
        const look = (c: THREE.Camera) => c.getWorldDirection(new THREE.Vector3()).toArray() as [number, number, number];
        const flat = (c: THREE.Camera) => (c as THREE.OrthographicCamera).isOrthographicCamera === true;
        const names = q.panes.map((p, i) => {
          const c = i === q.active ? cam : p.cam;
          return paneLabel(look(c), flat(c));
        });
        controls.enableRotate = !isFlatView(names[q.active], flat(cam));
        if (names.join() !== paneNamesNow.join()) {
          paneNamesNow = names;
          setPaneNames(names);
        }
      }
      const ls = live.current.styles;
      const liveOn = !!ls.live && !q.on && !backdropOn.current;
      const L = liveRef.current;
      const extra = [ls.ao ? 1 : 0, q.on ? q.active + 1 : 0, liveOn ? 1 : 0, ls.live ? ["draft", "good", "best"].indexOf(qualityOf(ls)) + 2 : 0, ls.liveExposure ?? 0];
      // Live refines a still picture over several frames, so the slow "draw anyway" beat would restart it
      frames.heartbeatMs = liveOn ? Infinity : 1000;
      const nowMs = performance.now();
      const draw = frames.shouldDraw(nowMs, renderer, world, cam, extra);
      const refining = liveOn && !draw && !!L.rig && L.rig.samples < LIVE_PRESETS[effectiveQuality(qualityOf(ls), L.tris)].samples;
      if (liveOn || L.moving) {
        if (draw) {
          // motion: the governor reads the gaps between frames and lowers the canvas scale when they run long
          if (L.moving && nowMs - L.lastMove < 250) {
            const want = L.gov.moved(nowMs - L.lastMove);
            const ratio = Math.min(window.devicePixelRatio, LIVE_PRESETS[effectiveQuality(qualityOf(ls), L.tris)].maxDpr) * want;
            if (liveOn && Math.abs(ratio - L.ratio) > 1e-3) {
              L.ratio = ratio;
              renderer.setPixelRatio(ratio);
              L.rig?.resize();
              frames.invalidate();
            }
          }
          L.lastMove = nowMs;
          L.moving = true;
        } else if (nowMs - L.lastMove > 250) L.moving = false;
      }
      if (liveOn && sky.visible) sky.visible = false; // Live draws its own sky
      // an HDRI is its own sky and ground: the drawn sky (never aimed at a sun then) and the flat ground stay out of it
      const ownSky = liveOn && !!world.background;
      L.sky.ground.visible = liveOn && !ownSky;
      if (liveOn && !ownSky) {
        L.sky.ground.position.set(rig.current.c.x, rig.current.c.y, t.current!.groundZ - 0.03);
        L.sky.group.visible = true;
        L.sky.follow(cam, Math.max(cam.near * 10, Math.min(cam.far * 0.5, 5000)));
      } else L.sky.group.visible = false;
      if (!draw && !refining) {
        // nothing to draw
      } else if (liveOn) {
        // Live render: a fast frame while the picture changes, then refined samples once it holds still
        const T2 = t.current!;
        if (!L.rig || L.rig.renderer !== renderer) {
          L.rig?.dispose();
          L.rig = new LiveRig(renderer, world, cam);
        }
        if (draw) {
          L.rig.reset();
          renderer.render(world, cam);
        } else {
          L.rig.sample({ cam, dist: cam.position.distanceTo(controls.target), ao: !!ls.ao, bloom: LIVE_PRESETS[effectiveQuality(qualityOf(ls), L.tris)].bloom, sun: T2.sun, sunAt: T2.sun.position.clone(), sunDist: rig.current.r * 2 });
        }
      } else if (q.on) {
        // Four Views: each pane with its own camera (the active one's is the live camera); no ambient occlusion here
        const size = renderer.getSize(new THREE.Vector2());
        renderer.setScissorTest(true);
        for (let i = 0; i < 4; i++) {
          const b = paneBox(i, size.x, size.y);
          const y = size.y - b.y - b.h; // WebGL counts from the bottom
          renderer.setViewport(b.x, y, b.w, b.h);
          renderer.setScissor(b.x, y, b.w, b.h);
          const c = i === q.active ? cam : q.panes[i].cam;
          if (sky.visible) {
            sky.position.copy(c.position);
            sky.scale.setScalar(Math.max(c.near * 10, Math.min(c.far * 0.5, 5000)));
          }
          if (L.sky.group.visible) L.sky.follow(c, Math.max(c.near * 10, Math.min(c.far * 0.5, 5000)));
          renderer.render(world, c);
        }
        renderer.setScissorTest(false);
        renderer.setViewport(0, 0, size.x, size.y);
      } else if (live.current.styles.ao) {
        // ambient occlusion: render through a post-processing chain (built on first use)
        if (ao.current && ao.current.composer.renderer !== renderer) {
          ao.current.composer.dispose();
          ao.current = null;
        }
        if (!ao.current) {
          const size = renderer.getSize(new THREE.Vector2());
          const composer = new EffectComposer(renderer);
          const rp = new RenderPass(world, cam);
          const gt = new GTAOPass(world, cam, size.x, size.y);
          gt.output = GTAOPass.OUTPUT.Default;
          setupAO(gt);
          composer.addPass(rp);
          composer.addPass(gt);
          composer.addPass(new OutputPass());
          composer.setPixelRatio(renderer.getPixelRatio());
          composer.setSize(size.x, size.y);
          ao.current = { composer, rp, gt };
        }
        ao.current.rp.camera = cam;
        syncAO(ao.current.gt, cam, cam.position.distanceTo(controls.target));
        ao.current.composer.render();
      } else renderer.render(world, cam);
      if (draw || refining) frames.drew(renderer, world, cam, extra);
      updateCoach();
      placeLabels();
      if (presence.current) {
        // a pin still gliding to its place is a picture that changes
        if (presence.current.tick(nowMs, cam)) frames.invalidate();
        const { x: px, y: py } = paneOffset();
        const pr = viewRect();
        presence.current.place(cam, { x: px, y: py, w: pr.width, h: pr.height });
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.removeEventListener("change", syncControlsNear);
      renderer.domElement.removeEventListener("pointermove", pointerMoves);
      window.clearTimeout(nav.current.idleTimer);
      disposePivotMarker();
      for (const k of ["pointerdown", "pointermove", "wheel"] as const) el.removeEventListener(k, paneUnder, { capture: true });
      unwatchGlide();
      controls.dispose();
      // the AO chain draws with this renderer: it goes with it (kept, the next view drew AO into a dead canvas)
      ao.current?.composer.dispose();
      ao.current = null;
      liveRef.current.rig?.dispose();
      liveRef.current.rig = null;
      liveRef.current.sky.dispose();
      presence.current?.dispose();
      presence.current = null;
      renderer.dispose();
      el.removeChild(renderer.domElement);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Frame the parallel camera like the perspective one at the same distance. */
  function syncOrtho(copyPose: boolean) {
    const T = t.current;
    if (!T) return;
    const el = host.current!;
    const aspect = el.clientWidth / Math.max(el.clientHeight, 1);
    if (copyPose) {
      T.ortho.position.copy(T.persp.position);
      T.ortho.quaternion.copy(T.persp.quaternion);
      T.ortho.zoom = 1;
    }
    const dist = T.ortho.position.distanceTo(T.controls.target);
    const h = Math.max(dist, FIT_RADIUS_FLOOR) * Math.tan(THREE.MathUtils.degToRad(T.persp.fov / 2));
    T.ortho.left = -h * aspect;
    T.ortho.right = h * aspect;
    T.ortho.top = h;
    T.ortho.bottom = -h;
    T.ortho.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- styles
  // Parallel on or off: only the camera changes (the model isn't rebuilt; Four Views switches it on every pane change)
  useEffect(() => {
    const T = t.current;
    if (!T) return;
    const want = styles.parallel ? T.ortho : T.persp;
    if (!styles.parallel) autoParallel.current = null;
    if (T.camera !== want) {
      if (styles.parallel) syncOrtho(true);
      else {
        // as close as parallel was zoomed: the same size on screen at the target
        const off = T.ortho.position.clone().sub(T.controls.target);
        T.persp.position.copy(T.controls.target).addScaledVector(off, 1 / Math.max(T.ortho.zoom, 1e-3));
        T.persp.quaternion.copy(T.ortho.quaternion);
      }
      T.camera = want;
      T.controls.object = want;
      if (!nav.current.hold.suspended) T.controls.update();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styles.parallel]);

  useEffect(() => {
    const T = t.current;
    if (!T) return;
    T.renderer.shadowMap.enabled = styles.shadows;
    T.sun.castShadow = styles.shadows;
    T.catcher.visible = styles.shadows && !styles.live; // Live's own ground takes the shadows
    buildModel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styles.xray, styles.shadows, styles.edges, styles.backEdges, styles.face, styles.profiles, styles.vertexColors, styles.checker, styles.sketchy, styles.extensions, styles.background, styles.byTag, styles.notes, styles.hideRest, styles.lineWeights, styles.showHidden]);

  // Live render (#297): tone mapping, the sun's shadow map, the canvas sharpness and the sky follow the switch and the quality
  useEffect(() => {
    const T = t.current;
    if (!T) return;
    const L = liveRef.current;
    const on = !!props.styles.live;
    const preset = LIVE_PRESETS[effectiveQuality(qualityOf(props.styles), L.tris)];
    T.renderer.toneMapping = on ? THREE.NeutralToneMapping : THREE.NoToneMapping;
    T.renderer.toneMappingExposure = on ? LIVE_BASE_EXPOSURE * exposureOf(props.styles) : 1;
    const wantMap = on ? preset.shadowMap : 2048;
    if (T.sun.shadow.mapSize.x !== wantMap) {
      T.sun.shadow.mapSize.set(wantMap, wantMap);
      T.sun.shadow.map?.dispose();
      T.sun.shadow.map = null;
    }
    L.gov.reset();
    L.ratio = on ? Math.min(window.devicePixelRatio, preset.maxDpr) : window.devicePixelRatio;
    T.renderer.setPixelRatio(L.ratio);
    L.rig?.resize();
    if (!on) {
      T.world.environment = null;
      L.sky.group.visible = false;
    }
    frameWatch.current?.invalidate();
    buildModel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.styles.live, props.styles.liveQuality, props.styles.liveEdges]);
  useEffect(() => {
    const T = t.current;
    if (!T || !props.styles.live) return;
    T.renderer.toneMappingExposure = LIVE_BASE_EXPOSURE * exposureOf(props.styles);
    liveRef.current.rig?.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.styles.liveExposure]);

  useEffect(() => {
    if (props.quad) enterQuad();
    else if (quad.current.on) leaveQuad();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.quad]);

  // ---------------------------------------------------------------- labels
  /** Keep one DOM label per spec; positions are updated every frame. */
  function syncLabels() {
    const layer = labelLayer.current;
    if (!layer) return;
    const specs = [...st.current.labels, ...st.current.liveLabels];
    const keep = new Set(specs.map((x) => x.key));
    for (const [k, el] of st.current.labelEls) {
      if (!keep.has(k)) {
        el.remove();
        st.current.labelEls.delete(k);
      }
    }
    for (const spec of specs) {
      let el = st.current.labelEls.get(spec.key);
      if (!el) {
        el = document.createElement("div");
        el.className = spec.live ? "label live" : "label";
        const span = document.createElement("span");
        el.appendChild(span);
        if (spec.dim && spec.id != null) {
          // a click on a dimension's number picks it: Entity Info shows its offset, extension lines and plane (#445)
          const did = spec.id;
          span.style.cursor = "pointer";
          span.onclick = (e) => {
            e.stopPropagation();
            live.current.setSel(EMPTY);
            pickDimension(did);
          };
        }
        if (spec.id != null) {
          const x = document.createElement("button");
          x.textContent = "×";
          x.title = "Delete";
          const id = spec.id;
          x.onclick = (e) => {
            e.stopPropagation();
            live.current.run({ cmd: "delete", ids: [id] });
          };
          el.appendChild(x);
        }
        layer.appendChild(el);
        st.current.labelEls.set(spec.key, el);
      }
      // words from a file or an agent: hidden and direction-turning characters out, one line, kept to a readable length
      // (the rest is in the tip); the label's width is capped too (_labels.scss), so a long note can't cover the view
      // a length being typed shows on the first live label, where the eye is, not only in the Value box (#512)
      const draft = spec.key === "live0" ? live.current.typedDraft?.trim() : "";
      el.classList.toggle("typed", !!draft);
      const words = cleanLabel(draft || spec.text, MAX_LABEL_CHARS);
      const span = el.firstChild as HTMLSpanElement;
      span.textContent = words.length < MAX_LABEL_CHARS ? words : `${words.slice(0, MAX_LABEL_CHARS - 1)}…`;
      el.classList.toggle("picked", spec.dim === true && spec.id != null && pickedDimensions().includes(spec.id));
      span.title = words.length >= MAX_LABEL_CHARS || span.textContent !== spec.text ? cleanLabel(spec.text, 2000) : "";
    }
  }

  function placeLabels() {
    const T = t.current;
    if (!T || !st.current.labelEls.size) return;
    const { x: ox, y: oy } = paneOffset();
    const r = viewRect();
    const w = r.width;
    const h = r.height;
    for (const spec of [...st.current.labels, ...st.current.liveLabels]) {
      const el = st.current.labelEls.get(spec.key);
      if (!el) continue;
      const q = spec.p.clone().project(T.camera);
      const hidden = q.z > 1 || (!spec.live && st.current.sections.some((p) => p.distanceToPoint(spec.p) < -0.01));
      el.style.display = hidden ? "none" : "";
      el.style.transform = `translate(${ox + (q.x * 0.5 + 0.5) * w}px, ${oy + (-q.y * 0.5 + 0.5) * h}px) translate(-50%, -50%)`;
    }
  }

  // the typed draft changes without the pointer moving: redraw the live labels with it
  useEffect(() => {
    if (st.current.liveLabels.length) syncLabels();
  }, [props.typedDraft]);

  function setLive(specs: { p: THREE.Vector3; text: string }[]) {
    st.current.liveLabels = specs.map((x, i) => ({ key: `live${i}`, p: x.p, text: x.text, live: true }));
    syncLabels();
  }

  /** Dimension lines (extension lines, dimension line, ticks) as line segments. */
  function dimSegments(a: THREE.Vector3, b: THREE.Vector3, off: THREE.Vector3, gap?: number, over?: number): number[] {
    const a2 = a.clone().add(off);
    const b2 = b.clone().add(off);
    const out: number[] = [];
    const seg = (p: THREE.Vector3, q: THREE.Vector3) => out.push(p.x, p.y, p.z, q.x, q.y, q.z);
    if (off.length() > 1e-6) {
      const o = off.clone().normalize();
      // the extension lines stop short by `gap` and run `over` past the dimension line (their own lengths, #445, else the defaults)
      const g = gap ?? Math.min(0.1, off.length() * 0.2);
      const v = over ?? 0.12;
      seg(a.clone().addScaledVector(o, g), a2.clone().addScaledVector(o, v));
      seg(b.clone().addScaledVector(o, g), b2.clone().addScaledVector(o, v));
    }
    seg(a2, b2);
    // architectural ticks
    const u = b2.clone().sub(a2).normalize();
    const o = off.length() > 1e-6 ? off.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const tick = u.clone().add(o).normalize().multiplyScalar(0.12);
    for (const p of [a2, b2]) seg(p.clone().sub(tick), p.clone().add(tick));
    return out;
  }

  /** Is a note shown? Not when notes are off; with a section, only what's on
   *  the kept side (a floor plan shows that floor's notes, not the ones above
   *  or a storey below). */
  function noteShown(an: Annotation): boolean {
    if (live.current.styles.notes === false) return false;
    const plane = st.current.section;
    if (!plane) return true;
    const p = V(an.kind === "dimension" ? an.a : an.kind === "text" ? an.at : an.hinge);
    if (plane.normal.z < -0.99) {
      const cut = plane.constant; // -z + c = 0
      return p.z <= cut + 0.05 && p.z >= cut - 2.6;
    }
    return plane.distanceToPoint(p) >= -0.05;
  }

  function annotationSpecs(): LabelSpec[] {
    const s = live.current.scene;
    if (!s) return [];
    return s.annotations.filter(noteShown).flatMap((an) =>
      an.kind === "dimension"
        ? [{ key: `a${an.id}`, id: an.id, dim: true, p: V(an.a).add(V(an.b)).multiplyScalar(0.5).add(V(an.offset)), text: fmt(V(an.a).distanceTo(V(an.b))) }]
        : an.kind === "text"
          ? [{ key: `a${an.id}`, id: an.id, p: V(an.at), text: an.text }]
          : [] // door swings are drawn, not labeled
    );
  }

  /** Room mode: each room's name and area, standing on its floor. */
  function roomSpecs(): LabelSpec[] {
    if (live.current.tool !== "room") return [];
    return st.current.rooms.map((r) => ({ key: `room${r.id}`, p: V(r.center).add(new THREE.Vector3(0, 0, 0.02)), text: roomLabel(r.name, r.area, units) }));
  }

  /** Per-triangle colors from each thing's tag (its own, or the nearest
   *  group it sits in that has one); untagged stays a quiet gray. */
  function tagColors(s: Scene): number[] {
    const parentOf = new Map(s.groups.map((g) => [g.id, g]));
    const tagOfGroup = (g: number | null): string | null => {
      for (let c = g, n = 0; c != null && n < 256; n++) {
        const x = parentOf.get(c);
        if (!x) break;
        if (x.tag) return x.tag;
        c = x.parent;
      }
      return null;
    };
    const faceGroup = new Map(s.faces.map((f) => [f.id, f.group]));
    const inst = new Map(s.instances.map((i) => [i.id, i]));
    const out: number[] = [];
    for (const owner of s.triFace) {
      const i = inst.get(owner);
      const tag = i ? i.tag ?? tagOfGroup(i.parent) : tagOfGroup(faceGroup.get(owner) ?? null);
      const c = (tag && s.tagColors?.[tag]) || (tag ? autoTagColor(tag) : [0.86, 0.86, 0.84]);
      out.push(c[0], c[1], c[2]);
    }
    return out;
  }

  // ---------------------------------------------------------------- SubD mode
  function enterCage(group: number) {
    const T = t.current;
    const s = live.current.scene;
    const d = s?.cages?.[String(group)];
    if (!T || !s || !d) return false;
    exitCurve();
    cageEd.current?.dispose();
    const colors = new Map(s.materials.map((m) => [m.name, m.color as [number, number, number]]));
    cageEd.current = new CageEditor({
      group,
      data: d as CageData,
      root: T.cage,
      host: host.current!,
      camera: () => t.current!.camera,
      colorOf: (m) => (m && colors.get(m)) || [0.82, 0.83, 0.85],
      run: live.current.run,
      onUi: setCageUi,
      toast: live.current.onToast,
    });
    if (import.meta.env.DEV) (window as unknown as { __cage: unknown }).__cage = cageEd.current;
    live.current.setSel(EMPTY);
    live.current.setTool("select");
    buildModel();
    drawOverlay();
    return true;
  }
  function exitCage() {
    cageEd.current?.dispose();
    cageEd.current = null;
    setCageUi(null);
    buildModel();
  }

  // ---------------------------------------------------------------- a curve by its points (#770)
  /** The points of the curve `edge` is part of, in the window's coordinates. */
  async function readCurve(edge: number): Promise<(CurveNow & { curve: number; drawn: boolean }) | { error: string }> {
    const r = await exec({ cmd: "curve_points", edge });
    if (!r.ok) return { error: String(r.error ?? "") };
    const s = sceneNow();
    const out = s.editing == null ? null : new THREE.Matrix4().fromArray(s.editTransform);
    const points = (r.points as Vec3[]).map((p) => (out ? (arr(V(p).applyMatrix4(out)) as Vec3) : p));
    return { points, closed: !!r.closed, corners: (r.corners as boolean[] | undefined) ?? points.map(() => false), segments: r.segments as number, curve: r.curve as number, drawn: !!r.drawn };
  }
  /** Show a curve's points to drag. `drawn`: only when it was drawn through points (not an arc, a circle or welded lines). */
  async function enterCurve(edge: number, drawn = false): Promise<boolean> {
    const now = await readCurve(edge);
    const T = t.current;
    if ("error" in now) {
      if (!drawn) live.current.onToast(now.error, true);
      return false;
    }
    if (!T || (drawn && !now.drawn)) return false;
    exitCurve();
    if (cageEd.current) exitCage();
    live.current.setSel(EMPTY);
    live.current.setTool("select");
    const mine = () => sceneNow().edgeList.filter((x) => x.curve === now.curve);
    curveOpened.current = performance.now();
    curveEd.current = new CurveEditor(
      {
        curve: now.curve,
        root: T.cage,
        host: host.current!,
        camera: () => t.current!.camera,
        edge: () => mine()[0]?.id,
        read: async (id) => {
          const r = await readCurve(id);
          return "error" in r ? null : r;
        },
        run,
        snap: (e) => {
          const sn = infer(env(), e, {});
          if (sn.kind !== "endpoint" && sn.kind !== "midpoint") return null;
          // (not to the curve itself, which is still drawn where it was)
          return mine().some((x) => new THREE.Line3(V(x.a), V(x.b)).closestPointToPoint(sn.p, true, new THREE.Vector3()).distanceTo(sn.p) < 1e-6) ? null : sn.p.clone();
        },
        onUi: setCurveUi,
        onGone: exitCurve,
      },
      now,
    );
    if (import.meta.env.DEV) (window as unknown as { __curve: unknown }).__curve = curveEd.current;
    return true;
  }
  function exitCurve() {
    curveEd.current?.dispose();
    curveEd.current = null;
    setCurveUi(null);
  }

  // ---------------------------------------------------------------- model
  /** Guides: long dashed lines and little crosses. */
  function addGuides(T: NonNullable<typeof t.current>, s: Scene) {
    for (const g of s.guides) {
      const pts = guideSegments(g);
      const line = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color: 0x3e63dd, dashSize: 0.3, gapSize: 0.2 }));
      line.computeLineDistances();
      T.model.add(line);
    }
  }

  /** Dimensions and text leaders, always on top. */
  function addAnnotationLines(T: NonNullable<typeof t.current>, s: Scene) {
    const ann: number[] = [];
    for (const an of s.annotations.filter(noteShown)) {
      if (an.kind === "dimension") ann.push(...dimSegments(V(an.a), V(an.b), V(an.offset), an.gap, an.over));
      else if (an.kind === "swing") {
        // the open leaf and the arc its edge sweeps
        const h = V(an.hinge), a = V(an.from).sub(h), b = V(an.to).sub(h);
        ann.push(...an.hinge, ...an.to);
        const ang = a.angleTo(b);
        const axis = a.clone().cross(b).normalize();
        let prev = V(an.from);
        for (let k = 1; k <= 16; k++) {
          const p = a.clone().applyAxisAngle(axis.lengthSq() ? axis : new THREE.Vector3(0, 0, 1), (ang * k) / 16).add(h);
          ann.push(prev.x, prev.y, prev.z, p.x, p.y, p.z);
          prev = p;
        }
      } else if (an.leader) ann.push(...an.leader, ...an.at);
    }
    if (ann.length) {
      const ag = new THREE.BufferGeometry();
      ag.setAttribute("position", new THREE.Float32BufferAttribute(ann, 3));
      const al = new THREE.LineSegments(ag, new THREE.LineBasicMaterial({ color: (live.current.styles.background ?? "default") === "default" ? 0x33384d : BACKGROUNDS[live.current.styles.background!].line, depthTest: false }));
      al.renderOrder = 10;
      T.model.add(al);
    }
  }

  /** Face-me figures (scale people): each its own object at its point. */
  function addFigures(T: NonNullable<typeof t.current>, s: Scene, clip: THREE.Plane[]) {
    T.figures = [];
    for (const f of s.figures ?? []) {
      const { obj, mesh, lines } = makeFigure(f, clip);
      T.model.add(obj);
      T.figures.push({ id: f.id, obj, mesh, lines, facing: f.facing });
    }
  }

  /** The invisible copy of what is being edited, for picking. */
  function addEditMesh(T: NonNullable<typeof t.current>, s: Scene) {
    T.editMesh = null;
    if (s.editing != null && selectable(s).positions.length) {
      const eg = new THREE.BufferGeometry();
      eg.setAttribute("position", new THREE.Float32BufferAttribute(selectable(s).positions, 3));
      T.editMesh = new THREE.Mesh(eg, new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide }));
      T.model.add(T.editMesh);
    }
  }

  /** Put the ground under the model and aim the camera rig and the sun at it. */
  function settleGround(T: NonNullable<typeof t.current>, s: Scene) {
    let minZ = Infinity;
    const bb = new THREE.Box3();
    const lists = s.rest ?? s;
    for (let i = 0; i < lists.positions.length; i += 3) {
      minZ = Math.min(minZ, lists.positions[i + 2]);
      bb.expandByPoint(new THREE.Vector3(lists.positions[i], lists.positions[i + 1], lists.positions[i + 2]));
    }
    // (repeated components: their boxes, not their triangles)
    const ib = s.instanced?.length ? instancedBounds(s.instanced) : null;
    if (ib) {
      minZ = Math.min(minZ, ib[2]);
      bb.expandByPoint(new THREE.Vector3(ib[0], ib[1], ib[2])).expandByPoint(new THREE.Vector3(ib[3], ib[4], ib[5]));
    }
    T.groundZ = Number.isFinite(minZ) ? Math.min(minZ, 0) : 0;
    T.ground.position.z = T.groundZ - 0.01;
    if (!bb.isEmpty()) {
      const c = bb.getCenter(new THREE.Vector3());
      const r = bb.getSize(new THREE.Vector3()).length() / 2 + 5;
      rig.current.c.copy(c);
      rig.current.r = r;
      placeSun();
      T.sun.target.position.copy(c);
      aimShadowCamera(T.sun, r);
    }
  }

  /** what a model's build or patch settles besides its meshes: clouds, the drawing axes, the section the scene cuts with */
  function modelHead(s: Scene) {
    syncClouds();
    // the drawing axes: the open group's or component's own, else the model's (the engine says which)
    {
      const a = s.axes;
      const x = a ? V(a[1]) : new THREE.Vector3(1, 0, 0);
      const y = a ? V(a[2]) : new THREE.Vector3(0, 1, 0);
      setDrawingAxes(x, y);
      const o = a ? V(a[0]) : new THREE.Vector3();
      axesGroup.current.matrix.makeBasis(AXES[0], AXES[1], AXES[2]).setPosition(o);
    }
    // the cut follows the scene's active section plane
    {
      const ids = s.activeSections ?? (s.activeSection != null ? [s.activeSection] : []);
      // the engine allows 12 cutting planes (MAX_ACTIVE_SECTIONS); never hand the card more
      const acts = ids.slice(0, 12).map((id) => s.sections?.find((x) => x.id === id)).filter((x): x is NonNullable<typeof x> => !!x);
      const key = acts.map((a) => `${a.id}:${a.origin}:${a.normal}`).join("|");
      if (key !== secKey.current) {
        secKey.current = key;
        st.current.sections = acts.map((a) => new THREE.Plane().setFromNormalAndCoplanarPoint(V(a.normal).normalize(), V(a.origin)));
        st.current.section = st.current.sections[0] ?? null;
        live.current.onSection(acts.length > 0);
      }
    }
  }

  function buildModel() {
    const T = t.current;
    const whole = live.current.scene;
    if (!T || !whole) return;
    st.current.drawn = whole.srev ?? null;
    // a scene with repeated components: they are drawn as instances (the lists below are the rest of the scene), unless the
    // look needs every triangle in one list; then the page expands them (instanced.ts) and draws them as before
    const instanced = instancingFor(whole, live.current.styles, cageEd.current?.o.group ?? null);
    const s = instanced ? restView(whole) : whole;
    modelHead(s);
    T.inst?.dispose();
    T.inst = null;
    T.model.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
    if (T.pickMesh && T.pickMesh.parent !== T.model) T.pickMesh.geometry.dispose(); // the undrawn pick copy
    T.model.clear();
    const xray = live.current.styles.xray;
    const clip = st.current.sections.length ? st.current.sections : st.current.cutaway ? [st.current.cutaway] : [];

    // in SubD mode the object being shaped is drawn by its cage editor instead
    const shaping = cageEd.current?.o.group ?? null;
    let positions = s.positions;
    // see-through reference images (and traced GIF boards) have no solid face under them: left out of the drawn
    // meshes below (shown), never out of positions, which picking uses too, so you can draw on them
    const ghost = new Set(s.textures.map((name, i) => ((s.materials.find((m) => m.name === name)?.opacity ?? 1) < 1 ? i : -1)).filter((i) => i >= 0));
    // see-through colours and glass: drawn on their own after everything solid (viewport/seethrough.ts)
    const clearStyle = ["textured", "shaded", "physical"].includes(live.current.styles.face ?? "textured");
    const ghostTri = (tri: number) => ghost.size > 0 && ghost.has(s.triTex?.[tri] ?? -1);
    let edgeSegs: ArrayLike<number> = s.edges;
    if (shaping != null) {
      const hide = new Set(s.faces.filter((f) => f.group === shaping).map((f) => f.id));
      positions = s.positions.slice();
      for (let t = 0; t < s.triFace.length; t++) if (hide.has(s.triFace[t])) for (let k = 3; k < 9; k++) positions[t * 9 + k] = positions[t * 9 + (k % 3)];
      edgeSegs = s.edgeList.filter((e) => !e.soft && e.group !== shaping).flatMap((e) => [...e.a, ...e.b]);
    }
    // Hide Rest of Model: while a group or component is open, only it shows
    if (live.current.styles.hideRest && (s.activeGroup != null || s.editing != null)) {
      const inside = new Set<number>();
      if (s.editing == null && s.activeGroup != null) for (const g of descendants(s.groups, [s.activeGroup])) inside.add(g);
      const faceIn = new Set(s.faces.filter((f) => f.group != null && inside.has(f.group)).map((f) => f.id));
      const opened = s.editPath?.[0]?.id;
      const instIn = new Set(s.instances.filter((i) => i.id === opened || (i.parent != null && inside.has(i.parent))).map((i) => i.id));
      positions = positions === s.positions ? s.positions.slice() : positions;
      for (let t = 0; t < s.triFace.length; t++) {
        const o = s.triFace[t];
        if (!faceIn.has(o) && !instIn.has(o)) for (let k = 3; k < 9; k++) positions[t * 9 + k] = positions[t * 9 + (k % 3)];
      }
      edgeSegs = s.edgeList.filter((e) => !e.soft && e.group != null && inside.has(e.group)).flatMap((e) => [...e.a, ...e.b]);
      if (s.editing != null) edgeSegs = s.edges; // a component's edges come with it
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    // colors come per triangle; each corner gets its triangle's color
    const corners = (c: ArrayLike<number>) => {
      return new THREE.BufferAttribute(cornerColors(c), 3);
    };
    // vertex colours (an rgb tint per vertex) multiply the face colour, so a white material shows them pure
    const vc = live.current.styles.vertexColors !== false && s.vcolors?.length === s.positions.length ? s.vcolors : null;
    const tinted = (c: ArrayLike<number>) => {
      const a = corners(c);
      if (vc) for (let i = 0; i < a.array.length; i++) (a.array as Float32Array)[i] *= vc[i];
      return a;
    };
    geo.setAttribute("color", tinted(live.current.styles.byTag ? tagColors(s) : s.colors));
    geo.setAttribute("normal", new THREE.BufferAttribute(smoothNormals(s.positions), 3));
    const bgeo = geo.clone();
    bgeo.setAttribute("color", tinted(s.backColors));
    const sty = live.current.styles;
    const faceStyle: FaceStyle = sty.face ?? "textured";
    const bg = BACKGROUNDS[sty.background ?? "default"];
    // pictures are drawn over the base mesh on the same plane: keep the base well behind them (see viewport/depth.ts)
    // Live render draws pictures (as lit, physically based surfaces) too; the physically based style alone does not
    const picturesOn = faceStyle === "textured" || (faceStyle === "physical" && !!sty.live);
    const pictures = picturesOn && !!s.triTex?.some((i) => i >= 0);
    // Live: glass is drawn on its own, see-through; glowing faces get light of their own
    const liveOn = !!sty.live && faceStyle === "physical";
    const matByFace = new Map<number, string>();
    if (liveOn) for (const f of s.faces) if (f.material) matByFace.set(f.id, f.material);
    const infoOf = new Map(s.materials.map((m) => [m.name, m]));
    const glassTri = new Uint8Array(liveOn ? s.triFace.length : 0);
    let glassCount = 0;
    if (liveOn) {
      for (let t = 0; t < s.triFace.length; t++) {
        const mi = infoOf.get(matByFace.get(s.triFace[t]) ?? "");
        if (mi?.glass && !mi.texture) {
          glassTri[t] = 1;
          glassCount++;
        }
      }
    }
    const baseOffset = pictures ? FACE_OFFSET_UNDER_PICTURES : FACE_OFFSET;
    const common = { side: THREE.FrontSide as THREE.Side, polygonOffset: true, polygonOffsetFactor: baseOffset.factor, polygonOffsetUnits: baseOffset.units, transparent: xray, opacity: xray ? 0.42 : 1, depthWrite: !xray, clippingPlanes: clip };
    // physically based: a soft studio around the model to reflect, made once
    const physical = faceStyle === "physical";
    if (physical && !envMap.current) envMap.current = studioEnvironment(T.renderer);
    T.world.environment = physical ? envMap.current : null;
    liveRef.current.tris = s.triFace.length;
    placeSun();
    if (physical) {
      // roughness and metalness per triangle, to every corner
      const pb = s.pbr && s.pbr.length * 3 === s.triFace.length * 6 ? s.pbr : null;
      const out = new Float32Array((s.positions.length / 3) * 2);
      for (let t = 0; t < s.triFace.length; t++) for (let k = 0; k < 3; k++) out.set(pb ? [pb[t * 2], pb[t * 2 + 1]] : [0.7, 0], (t * 3 + k) * 2);
      geo.setAttribute("pbr", new THREE.BufferAttribute(out, 2));
      bgeo.setAttribute("pbr", new THREE.BufferAttribute(out, 2));
      if (liveOn) {
        // a glowing material shines on its own (the engine's 0..100 scale, Glow being 3): how much, per corner; the bloom lets it glow
        const emit = new Float32Array(s.positions.length / 3);
        let any = false;
        for (let t = 0; t < s.triFace.length; t++) {
          const e = infoOf.get(matByFace.get(s.triFace[t]) ?? "")?.emission;
          if (e && e > 0) {
            any = true;
            emit.fill(Math.min(e, 30) * 0.7, t * 3, t * 3 + 3); // Glow is 3: about twice the colour's own brightness, so it blooms
          }
        }
        if (any) {
          geo.setAttribute("emit", new THREE.BufferAttribute(emit, 1));
          bgeo.setAttribute("emit", new THREE.BufferAttribute(emit, 1));
        }
      }
    }
    const mat = (side: THREE.Side): THREE.Material => {
      if (physical) return pbrMaterial({ ...common, side }, !!geo.getAttribute("emit"));
      if (faceStyle === "hiddenline" || faceStyle === "wireframe") {
        // flat background-colored faces hide what's behind (wireframe: invisible, still clickable)
        const m = new THREE.MeshBasicMaterial({ ...common, side, color: bg.face });
        if (faceStyle === "wireframe") m.visible = false;
        return m;
      }
      if (faceStyle === "monochrome") return new THREE.MeshLambertMaterial({ ...common, side, color: 0xeceef3 });
      return new THREE.MeshLambertMaterial({ ...common, side, vertexColors: true });
    };
    // Under a textured face only its picture is drawn (the textured meshes below): a plain copy under it, in the
    // same plane, fought it for depth, and the plain color flickered through in perspective (#222). Picking still
    // uses every face (pick, below).
    const texturedTri = (tri: number) => {
      const ti = s.triTex?.[tri] ?? -1;
      return ti >= 0 && !!s.materials.find((m) => m.name === s.textures[ti])?.texture;
    };
    const clear = clearStyle ? clearTriangles(s.solid, s.triFace.length, (tri) => !!glassTri[tri] || (s.triTex?.[tri] ?? -1) >= 0) : null;
    let shown = geo;
    let shownBack = bgeo;
    if ((picturesOn && s.triTex?.some((ti) => ti >= 0)) || glassCount || clear || ghost.size) {
      const collapse = (g: THREE.BufferGeometry) => {
        const c = g.clone();
        const a = c.getAttribute("position").array as Float32Array;
        for (let tri = 0; tri < s.triFace.length; tri++) if ((picturesOn && texturedTri(tri)) || glassTri[tri] || clear?.[tri] || ghostTri(tri)) for (let k = 3; k < 9; k++) a[tri * 9 + k] = a[tri * 9 + (k % 3)];
        return c;
      };
      shown = collapse(geo);
      shownBack = collapse(bgeo);
    }
    const front = new THREE.Mesh(shown, mat(THREE.FrontSide));
    const back = new THREE.Mesh(shownBack, mat(THREE.BackSide));
    front.castShadow = back.castShadow = live.current.styles.shadows;
    front.receiveShadow = live.current.styles.shadows;
    T.model.add(front, back);
    let layer: InstancedLayer | null = null;
    if (instanced) {
      const shown = sty.edges || faceStyle === "wireframe" || faceStyle === "hiddenline";
      layer = new InstancedLayer(whole.instanced!, {
        front: mat(THREE.FrontSide),
        back: mat(THREE.BackSide),
        edgeColor: shown ? bg.line : null,
        profileColor: sty.profiles && !xray && faceStyle !== "wireframe" ? bg.line : null,
        clip,
        lod: lodOn(),
        cull: !sty.shadows,
        shadows: sty.shadows,
        skipAO,
      });
      T.inst = layer;
      liveRef.current.tris += layer.triangles;
      T.model.add(layer.group);
      layer.update(T.camera, true);
    }
    // Live: glass, drawn clear with a little reflection, after everything solid; it takes light but throws no shadow
    if (glassCount) {
      const gp: number[] = [];
      const gc: number[] = [];
      const colArr = geo.getAttribute("color").array as Float32Array;
      for (let tri = 0; tri < glassTri.length; tri++) {
        if (!glassTri[tri]) continue;
        for (let k = 0; k < 9; k++) {
          gp.push(positions[tri * 9 + k]);
          gc.push(colArr[tri * 9 + k]);
        }
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute("position", new THREE.Float32BufferAttribute(gp, 3));
      gg.setAttribute("color", new THREE.Float32BufferAttribute(gc, 3));
      gg.setAttribute("normal", new THREE.BufferAttribute(smoothNormals(gp), 3));
      const gm = new THREE.Mesh(
        gg,
        new THREE.MeshPhysicalMaterial({ vertexColors: true, transparent: true, opacity: 0.3, roughness: 0.04, metalness: 0, envMapIntensity: 1.8, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: clip, polygonOffset: true, polygonOffsetFactor: baseOffset.factor, polygonOffsetUnits: baseOffset.units })
      );
      gm.renderOrder = 5;
      gm.receiveShadow = live.current.styles.shadows;
      skipAO(gm); // a pane is not a surface for occlusion
      T.model.add(gm);
    }
    if (clear) {
      const cm = clearMesh(positions, geo.getAttribute("color").array, s.solid!, clear, xray ? 0.42 : 1, { clippingPlanes: clip, polygonOffset: true, polygonOffsetFactor: baseOffset.factor, polygonOffsetUnits: baseOffset.units });
      cm.raycast = () => {};
      skipAO(cm); // what is behind it is darkened, not the pane
      T.model.add(cm);
    }
    // what clicks hit: every face (not drawn; the shown meshes may leave textured faces to their pictures)
    const pick = shown === geo ? front : new THREE.Mesh(geo, front.material);

    // profiles: an outline around every shape
    const box = new THREE.Box3().setFromBufferAttribute(geo.getAttribute("position") as THREE.BufferAttribute);
    const size = box.isEmpty() ? 10 : box.getSize(new THREE.Vector3()).length();
    let outlineGeo: THREE.BufferGeometry | null = null;
    let edgeGeo: THREE.BufferGeometry | null = null;
    if (sty.profiles && !xray && faceStyle !== "wireframe" && s.positions.length) {
      const pg = new THREE.BufferGeometry();
      outlineGeo = pg;
      // no profile around a see-through picture, as before it became pickable
      let op = positions;
      // (nor through a see-through face)
      if (ghost.size || clear) {
        op = positions.slice();
        for (let tri = 0; tri < s.triFace.length; tri++) if (ghostTri(tri) || clear?.[tri]) for (let k = 3; k < 9; k++) op[tri * 9 + k] = op[tri * 9 + (k % 3)];
      }
      pg.setAttribute("position", new THREE.Float32BufferAttribute(op, 3));
      pg.setAttribute("normal", new THREE.BufferAttribute(averagedNormals(s.positions), 3));
      const outline = new THREE.Mesh(pg, profileMaterial(bg.line, 2.2, clip, baseOffset));
      outline.raycast = () => {}; // not pickable
      skipAO(outline); // an outline is not a surface: in the AO pass it would speckle every profile
      T.model.add(outline);
    }

    // textured faces: drawn over the base mesh with their images
    beginTextures();
    if (picturesOn && s.triTex?.some((i) => i >= 0)) {
      const byTex = new Map<number, { pos: number[]; uv: number[]; col: number[]; tri: number }>();
      s.triTex.forEach((ti, tri) => {
        if (ti < 0) return;
        const g = byTex.get(ti) ?? { pos: [], uv: [], col: [], tri };
        for (let k = 0; k < 9; k++) g.pos.push(s.positions[tri * 9 + k]);
        for (let k = 0; k < 9; k++) g.col.push(vc ? vc[tri * 9 + k] : 1);
        for (let k = 0; k < 6; k++) g.uv.push(s.uvs[tri * 6 + k]);
        byTex.set(ti, g);
      });
      for (const [ti, g] of byTex) {
        const mat = s.materials.find((m) => m.name === s.textures[ti]);
        if (!mat?.texture) continue;
        const geo2 = new THREE.BufferGeometry();
        geo2.setAttribute("position", new THREE.Float32BufferAttribute(g.pos, 3));
        geo2.setAttribute("uv", new THREE.Float32BufferAttribute(g.uv, 2));
        if (vc) geo2.setAttribute("color", new THREE.Float32BufferAttribute(g.col, 3));
        geo2.setAttribute("normal", new THREE.BufferAttribute(smoothNormals(g.pos), 3));
        const pic = { map: textureFor(mat.name, mat.texture.data), vertexColors: !!vc, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: PICTURE_OFFSET.factor, polygonOffsetUnits: PICTURE_OFFSET.units, transparent: xray || (mat.opacity ?? 1) < 1, opacity: Math.min(xray ? 0.42 : 1, mat.opacity ?? 1), depthWrite: !xray && (mat.opacity ?? 1) >= 1, clippingPlanes: clip };
        const mesh = new THREE.Mesh(
          geo2,
          liveOn
            ? new THREE.MeshStandardMaterial({ ...pic, ...pbrSetParams(mat, Math.max(0.04, s.pbr?.[g.tri * 2] ?? mat.roughness ?? 0.7), s.pbr?.[g.tri * 2 + 1] ?? mat.metalness ?? 0), envMapIntensity: 1 })
            : new THREE.MeshLambertMaterial(pic)
        );
        mesh.receiveShadow = live.current.styles.shadows;
        mesh.castShadow = live.current.styles.shadows; // the plain faces under it are gone
        mesh.userData.texName = mat.name;
        T.model.add(mesh);
      }
    }
    trimTextures();

    // the UV editor's checker: faces with their own UVs wear a checker, so stretching shows in the model (never saved)
    if (sty.checker && faceStyle !== "wireframe" && s.triUv?.some((u) => u === 1)) {
      const pos: number[] = [];
      const uv: number[] = [];
      s.triUv.forEach((u, tri) => {
        if (u !== 1) return;
        for (let k = 0; k < 9; k++) pos.push(s.positions[tri * 9 + k]);
        for (let k = 0; k < 6; k++) uv.push(s.uvs[tri * 6 + k]);
      });
      const cg = new THREE.BufferGeometry();
      cg.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      cg.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      cg.setAttribute("normal", new THREE.BufferAttribute(smoothNormals(pos), 3));
      const cm = new THREE.Mesh(cg, new THREE.MeshLambertMaterial({ map: checkerTexture(), side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, clippingPlanes: clip }));
      cm.name = "uv-checker";
      T.model.add(cm);
    }

    // marked UV seams, in red
    if (s.seams?.length && faceStyle !== "hiddenline") {
      const sg = new THREE.BufferGeometry();
      sg.setAttribute("position", new THREE.Float32BufferAttribute(s.seams, 3));
      const seamLines = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: 0xe5383b, clippingPlanes: clip, depthTest: false }));
      seamLines.name = "uv-seams";
      seamLines.renderOrder = 5;
      seamLines.raycast = () => {};
      T.model.add(seamLines);
    }

    if (sty.edges || faceStyle === "wireframe" || faceStyle === "hiddenline") {
      const eg = new THREE.BufferGeometry();
      edgeGeo = eg;
      const segs = sty.sketchy || sty.extensions ? styledEdges(edgeSegs, size, !!sty.extensions || !!sty.sketchy, !!sty.sketchy) : edgeSegs;
      // line weights: segments with their own pen are drawn below, one thick line object per pen
      const pens = sty.lineWeights !== false && shaping == null ? edgePens(s) : null;
      const plain = pens ? pens.plain : segs;
      eg.setAttribute("position", new THREE.Float32BufferAttribute(plain, 3));
      T.model.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: bg.line, clippingPlanes: clip, transparent: !!sty.sketchy, opacity: sty.sketchy ? 0.8 : 1 })));
      if (pens) {
        const el = T.renderer.domElement;
        for (const b of pens.buckets) {
          const lg = new LineSegmentsGeometry();
          lg.setPositions(b.pos);
          const [r, g, bl] = b.color;
          const m = new LineMaterial({ color: new THREE.Color(r / 255, g / 255, bl / 255), linewidth: b.px, dashed: b.dash.length > 0, dashSize: b.dash[0] ?? 1, gapSize: b.dash[1] ?? 0, worldUnits: false });
          m.clipping = true;
          m.clippingPlanes = clip;
          m.resolution.set(el.clientWidth, el.clientHeight);
          const ls = new LineSegments2(lg, m);
          if (b.dash.length > 0) ls.computeLineDistances();
          ls.userData.pen = true;
          // a wide line is a mesh of quads: AO's depth pass would draw its bare quad at the origin, a black square (#514)
          skipAO(ls);
          T.model.add(ls);
        }
      }
    }
    // background and ground for the style (a matched photo overrides)
    if (!backdropOn.current) {
      T.renderer.setClearColor(bg.clear, 1);
      T.ground.visible = bg.grid;
      T.sky.visible = hasSky(sty.background) && !sty.live;
      if (hasSky(sty.background)) tintSky(T.sky, sty.background);
    }
    // section fill: the cut faces of walls and solids, dark, with a heavy outline
    if (st.current.section) {
      const plane = st.current.section;
      const o = plane.coplanarPoint(new THREE.Vector3());
      const ticket = ++sectionTicket.current;
      void exec({ cmd: "section", origin: [o.x, o.y, o.z], normal: [plane.normal.x, plane.normal.y, plane.normal.z] }).then((r) => {
        const T2 = t.current;
        if (!r.ok || !T2 || ticket !== sectionTicket.current) return;
        const el = T2.renderer.domElement;
        for (const o of sectionCap(r as CutAnswer, plane, { width: el.clientWidth, height: el.clientHeight })) T2.model.add(o);
      });
    }
    if (live.current.styles.backEdges && !xray && edgeSegs.length) {
      T.model.add(backEdgeLines(edgeSegs, clip));
    }
    if (xray && s.softEdges.length) {
      const sg = new THREE.BufferGeometry();
      sg.setAttribute("position", new THREE.Float32BufferAttribute(s.softEdges, 3));
      const soft = new THREE.LineSegments(sg, new THREE.LineDashedMaterial({ color: 0x8a8ea0, dashSize: 0.2, gapSize: 0.15 }));
      soft.computeLineDistances();
      T.model.add(soft);
    }
    if (live.current.styles.showHidden && s.ghostEdges?.length) {
      // what you've hidden, faint and dashed, through faces (View > Hidden Geometry)
      const gg = new THREE.BufferGeometry();
      gg.setAttribute("position", new THREE.Float32BufferAttribute(s.ghostEdges, 3));
      const ghost = new THREE.LineSegments(gg, new THREE.LineDashedMaterial({ color: 0x8a8ea0, dashSize: 0.1, gapSize: 0.08, depthTest: false, depthWrite: false, transparent: true, opacity: 0.6, clippingPlanes: clip }));
      ghost.computeLineDistances();
      ghost.renderOrder = 5;
      ghost.raycast = () => {};
      T.model.add(ghost);
    }
    // what a delta (`s.patch`) can change in place instead of building it all again (#34): the plain look, one mesh pair, no pictures
    const simple = !layer && shaping == null && !(live.current.styles.hideRest && (s.activeGroup != null || s.editing != null)) && !physical && !liveOn && !pictures && glassCount === 0 && ghost.size === 0 && shown === geo && !vc && !live.current.styles.byTag && !st.current.section && !st.current.cutaway && !sty.sketchy && !sty.extensions && !s.edgeStyle?.length && !s.seams?.length && !s.triTex.some((i) => i >= 0) && !live.current.styles.backEdges && !xray && !live.current.styles.showHidden && !s.ghostEdges?.length && !s.vcolors?.length && !(sty.checker && s.triUv?.some((u) => u === 1)) && s.positions.length > 0 && s.srev != null && edgeGeo != null === !!(sty.edges || faceStyle === "wireframe" || faceStyle === "hiddenline");
    st.current.built = simple ? { rev: s.srev!, key: JSON.stringify(live.current.styles), geo, bgeo, outline: outlineGeo, edge: edgeGeo, pick, core: T.model.children.length } : null;
    modelTail(T, s, pick, clip);
  }

  /** what is added to the model's meshes every time: guides, annotation lines, labels, figures, the edit mesh */
  function modelTail(T: NonNullable<typeof t.current>, s: Scene, pick: THREE.Mesh, clip: THREE.Plane[]) {
    addGuides(T, s);
    addAnnotationLines(T, s);
    st.current.labels = [...annotationSpecs(), ...roomSpecs()];
    syncLabels();
    T.pickMesh = pick;

    addFigures(T, s, clip);
    // turn them to the camera now, not after the next frame is drawn (a new figure flashed its
    // default side for a frame, which made it look like it was spinning)
    turnFigures();

    addEditMesh(T, s);

    settleGround(T, s);
  }

  /**
   * A scene that came as a delta (`scene.patch`): put the changes into the meshes that are there, in the same places, and
   * leave the rest (#34). Only when the last build was a plain one of the scene this follows; false: build it all.
   * The shading of a changed triangle is worked out among the changed ones (a smooth join with an untouched
   * neighbour is not re-smoothed until the next full build).
   */
  function patchModel(s: Scene): boolean {
    const T = t.current;
    const b = st.current.built;
    const p = s.patch;
    const no = (why: string) => {
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__patchWhy = why;
      return false;
    };
    if (!T || !b || !p || b.rev !== p.baseRev || b.key !== JSON.stringify(live.current.styles) || st.current.section || st.current.cutaway || s.srev == null) return no(!b ? "no plain build to follow" : !p ? "no patch" : b.rev !== p.baseRev ? `rev ${b.rev} vs base ${p?.baseRev}` : "style/section");
    // (a style that needs more than the plain meshes, or something that was not in the first build, builds it all)
    if (s.edgeStyle?.length || s.seams?.length || s.ghostEdges?.length || s.vcolors?.length || s.solid?.length || s.triTex.some((i) => i >= 0) || (s.activeGroup != null || s.editing != null) && live.current.styles.hideRest) return no("extras in scene");
    if (b.core > T.model.children.length) return no("core");
    modelHead(s);
    // the arrays of each mesh, changed as the scene's were
    const put = (g: THREE.BufferGeometry, name: string, ops: [number, number, number][], stride: number, add: Float32Array) => {
      const at = g.getAttribute(name) as THREE.BufferAttribute;
      const was = at.array as Float32Array;
      const now = spliceList(was, stride, ops, add);
      if (now === was) {
        at.clearUpdateRanges();
        let k = 0;
        for (const [pos, , n] of ops) {
          if (n) at.addUpdateRange(pos * stride, n * stride);
          k += n;
        }
        at.needsUpdate = true;
        return false;
      }
      g.setAttribute(name, new THREE.BufferAttribute(now, at.itemSize));
      return true;
    };
    const corners = (c: Float32Array) => {
      return cornerColors(c);
    };
    const a = p.added;
    const shade = smoothNormals(a.positions);
    const grew = [
      put(b.geo, "position", p.tris, 9, a.positions),
      put(b.geo, "color", p.tris, 9, corners(a.colors)),
      put(b.geo, "normal", p.tris, 9, shade),
      put(b.bgeo, "position", p.tris, 9, a.positions),
      put(b.bgeo, "color", p.tris, 9, corners(a.backColors)),
      put(b.bgeo, "normal", p.tris, 9, shade),
    ];
    const reshaped = [b.geo, b.bgeo];
    if (b.outline) {
      grew.push(put(b.outline, "position", p.tris, 9, a.positions), put(b.outline, "normal", p.tris, 9, averagedNormals(a.positions)));
      reshaped.push(b.outline);
    }
    if (b.edge) {
      grew.push(put(b.edge, "position", p.edges, 6, a.edges));
      reshaped.push(b.edge);
    }
    for (const g of reshaped) {
      g.boundingBox = null;
      g.boundingSphere = null;
    }
    // (a list that changed size is a new buffer on the card: the old one goes)
    if (grew.some(Boolean)) for (const g of reshaped) g.dispose();
    // the extras are made again: they come after the meshes
    while (T.model.children.length > b.core) {
      const c = T.model.children[T.model.children.length - 1] as THREE.Mesh;
      c.geometry?.dispose();
      T.model.remove(c);
    }
    liveRef.current.tris = s.triFace.length;
    b.rev = s.srev;
    st.current.drawn = s.srev;
    modelTail(T, s, b.pick, []);
    return true;
  }

  // picking up a tool puts the curve's points away
  useEffect(() => {
    if (tool !== "select" && curveEd.current) exitCurve();
  }, [tool]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!t.current || !scene) return;
    units = scene.units || "m";
    void curveEd.current?.refresh();
    const ed = cageEd.current;
    if (ed) {
      const d = scene.cages?.[String(ed.o.group)];
      if (d) ed.setData(d);
      else exitCage();
    }
    const tView = performance.now();
    // the engine says only the open group moved: the meshes are the ones drawn already (Hide Rest and an open component draw from it, so they build)
    const same = !!scene.same && scene.sameBase === st.current.drawn && scene.srev != null && !live.current.styles.hideRest && scene.editing == null && !cageEd.current;
    const level = levelKey(scene);
    if (level !== st.current.level) {
      st.current.level = level;
      st.current.hover = null;
      st.current.hoverEdge = null;
    }
    if (same) {
      modelHead(scene);
      st.current.drawn = scene.srev!;
      if (st.current.built) st.current.built.rev = scene.srev!;
    }
    const patched = !same && !!scene.patch && patchModel(scene);
    if (!same && !patched) buildModel();
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__viewTimes = { kind: same ? "same" : patched ? "patch" : "build", ms: performance.now() - tView };
    if (!st.current.fitted || st.current.fitNext) {
      st.current.fitted = true;
      st.current.fitNext = false;
      if ((scene.rest ?? scene).positions.length || scene.instanced?.length) {
        fit();
        frameFlatPanes(); // Four Views: Top, Front and Right on the new model too, not where the empty one was
      }
    }
    settled(); // what was moved is drawn in its new place now
    drawOverlay();
    // points to line up with that this model no longer has go (#516)
    pruneRecent(sceneNow());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene]);

  // a plugin tool's preview arrives after the move that asked for it: draw it then
  useEffect(() => {
    const P = props.pluginTool;
    if (props.tool !== "plugin" || !P || !t.current) return;
    clearPreview();
    drawPluginPreview(P.preview);
    const at = st.current.snap?.p;
    if (P.anchor && at) t.current.preview.add(polyline([V(P.anchor), at], 0x1d1e24));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pluginTool?.preview, props.pluginTool?.anchor, props.tool]);

  useEffect(() => {
    st.current.selOverride = null;
    drawOverlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.sel]);

  // Build with friends: the others' pins move with each update; their selections are part of the overlay
  useEffect(() => {
    const remotes = props.presence?.remotes ?? [];
    presence.current?.set(remotes);
    // a pointer that only moved leaves the overlay as it was
    const key = remoteSelectionKey(remotes);
    if (key !== remoteSelKey.current) {
      remoteSelKey.current = key;
      drawOverlay();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.presence?.remotes]);

  // Room mode: the rooms' labels follow the model (a pulled wall changes an area), and the walls can be shown low
  useEffect(() => {
    if (!t.current || !scene) return;
    if (tool !== "room") {
      if (st.current.rooms.length) {
        st.current.rooms = [];
        st.current.labels = annotationSpecs();
        syncLabels();
      }
      return;
    }
    let current = true;
    void exec({ cmd: "rooms" }).then((r) => {
      if (!current || !r.ok) return;
      st.current.rooms = ((r as unknown as { rooms: RoomRow[] }).rooms ?? []).map((x) => ({ id: x.id, name: x.name, area: x.area, center: x.center, centre_outline: x.centre_outline ?? [], thickness: x.thickness }));
      st.current.labels = [...annotationSpecs(), ...roomSpecs()];
      syncLabels();
      placeLabels();
    });
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, tool]);

  useEffect(() => {
    if (!t.current) return;
    const want = tool === "room" && !!props.build.wallsDown;
    if (want === (st.current.cutaway != null)) return;
    st.current.cutaway = want ? new THREE.Plane(new THREE.Vector3(0, 0, -1), 1.0) : null;
    if (live.current.scene) buildModel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, props.build.wallsDown]);

  useEffect(() => {
    if (!t.current) return;
    cancel();
    if (tool === "move") startGrab();
    st.current.solidPick = null;
    setOrbitButtons();
    drawOverlay(); // the hover preview depends on the tool (red for erase, paint color...)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool]);

  function setOrbitButtons() {
    const T = t.current!;
    T.controls.mouseButtons = {
      LEFT: st.current.space || live.current.tool === "orbit" ? THREE.MOUSE.ROTATE : live.current.tool === "pan" ? THREE.MOUSE.PAN : (null as unknown as THREE.MOUSE),
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: THREE.MOUSE.PAN,
    };
    // (a press of the middle or right button sets these again for the keys held and the settings: see "pointerdown" by the wheel handler)
    T.controls.touches = touchMapping(live.current.tool, THREE.TOUCH) as typeof T.controls.touches;
  }

  // ---------------------------------------------------------------- helpers
  const sceneNow = () => selectable(live.current.scene!);
  const selNow = () => st.current.selOverride ?? live.current.sel;
  // (by id from a table made once for each scene: a hover looks a face up at every move, and a big model has 200,000 of them, #559)
  const faceTable = useRef<{ scene: Scene; byId: Map<number, FaceInfo> } | null>(null);
  const faceById = (id: number) => {
    const s = sceneNow();
    if (faceTable.current?.scene !== s) faceTable.current = { scene: s, byId: new Map(s.faces.map((f) => [f.id, f])) };
    return faceTable.current.byId.get(id) ?? null;
  };
  const groupOfFace = (id: number) => faceById(id)?.group ?? null;

  function rect() {
    return viewRect();
  }

  /** Where the view the tools work in is on screen: the whole canvas, or with Four Views the active pane. */
  function viewRect(): DOMRect {
    const r = t.current!.renderer.domElement.getBoundingClientRect();
    const q = quad.current;
    if (!q.on) return r;
    const b = paneBox(q.active, r.width, r.height);
    return new DOMRect(r.left + b.x, r.top + b.y, b.w, b.h);
  }

  /** Is the pointer over the Four Views pane that's active? */
  function inActivePane(e: { clientX: number; clientY: number }) {
    const r = viewRect();
    return e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
  }

  /** The active pane's corner from the view's own corner (snap hints and the selection box are placed in the pane). */
  function paneOffset(): { x: number; y: number } {
    const el = host.current;
    if (!quad.current.on || !el) return { x: 0, y: 0 };
    const b = paneBox(quad.current.active, el.clientWidth, el.clientHeight);
    return { x: b.x, y: b.y };
  }

  /** Four Views: keep the active pane's camera, then make pane `i` the one the tools and the camera controls work in. */
  function activatePane(i: number) {
    const T = t.current;
    const q = quad.current;
    if (!T || !q.on || i === q.active || !q.panes[i]) return;
    camMove.current?.();
    const was = q.panes[q.active];
    was.cam = T.camera.clone();
    was.target.copy(T.controls.target);
    const p = q.panes[i];
    const flat = p.cam instanceof THREE.OrthographicCamera;
    if (flat) {
      T.ortho.copy(p.cam as THREE.OrthographicCamera);
      // the parallel camera is framed from the perspective one (syncOrtho): keep them together
      T.persp.position.copy(T.ortho.position);
      T.persp.quaternion.copy(T.ortho.quaternion);
    } else T.persp.copy(p.cam as THREE.PerspectiveCamera);
    T.camera = flat ? T.ortho : T.persp;
    T.controls.object = T.camera;
    T.controls.target.copy(p.target);
    nav.current.hold.release();
    T.controls.update();
    autoParallel.current = null;
    q.active = i;
    setQuadActive(i);
    if (!!live.current.styles.parallel !== flat) live.current.onParallel?.(flat);
    frameWatch.current?.invalidate();
  }

  /** Four Views on: Top, Front and Right framed on the whole model; the view as it was becomes the Perspective pane. */
  function enterQuad() {
    const T = t.current;
    const el = host.current;
    if (!T || !el) return;
    const q = quad.current;
    q.panes = PANES.map((name) => (name === "persp" ? { name, cam: T.camera.clone(), target: T.controls.target.clone() } : flatPane(name)));
    q.active = 1;
    q.on = true;
    setQuadActive(1);
    T.controls.enableRotate = true;
    frameWatch.current?.invalidate();
  }

  /** A flat pane (Top, Front, Right) square to its axis, framed on the whole model. */
  function flatPane(name: Exclude<PaneName, "persp">) {
    const el = host.current!;
    const b = modelBox();
    const c = b.getCenter(new THREE.Vector3());
    const dist = fitDistance(fitRadius(b.getSize(new THREE.Vector3())), 40);
    const h = Math.max(dist, FIT_RADIUS_FLOOR) * Math.tan(THREE.MathUtils.degToRad(20));
    const aspect = el.clientWidth / Math.max(el.clientHeight, 1);
    const o = new THREE.OrthographicCamera(-h * aspect, h * aspect, h, -h, -10000, 10000);
    o.up.set(0, 0, 1);
    o.position.copy(c).addScaledVector(V(PANE_DIRS[name]).normalize(), dist);
    o.lookAt(c);
    o.updateProjectionMatrix();
    return { name, cam: o as THREE.PerspectiveCamera | THREE.OrthographicCamera, target: c.clone() };
  }

  /** Four Views and a model just opened: the waiting Top, Front and Right panes frame it (the active one was just fitted). */
  function frameFlatPanes() {
    const q = quad.current;
    if (!q.on) return;
    q.panes = q.panes.map((p, i) => (i === q.active || p.name === "persp" ? p : flatPane(p.name as Exclude<PaneName, "persp">)));
    frameWatch.current?.invalidate();
  }

  /** Four Views off: the active pane fills the view. */
  function leaveQuad() {
    const T = t.current;
    quad.current.on = false;
    if (T) T.controls.enableRotate = true;
    frameWatch.current?.invalidate();
  }

  function env(): InferEnv {
    const T = t.current!;
    return { camera: T.camera, rect: rect(), scene: sceneNow(), pick: pickPoint, groundZ: T.groundZ, cloudPoint: cloudObjs.current.size ? cloudPoint : undefined };
  }

  /** the nearest shown scan point within a few pixels of the cursor */
  function cloudPoint(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    const T = t.current!;
    const shown = cloudGroup.current.children.filter((c) => c.visible);
    if (!shown.length) return null;
    const r = rect();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), T.camera);
    // ~6 px at the distance being looked at
    const dist = T.camera.position.distanceTo(T.controls.target);
    const px = T.camera === T.persp ? (2 * dist * Math.tan(THREE.MathUtils.degToRad(T.persp.fov / 2))) / r.height : (T.ortho.top - T.ortho.bottom) / T.ortho.zoom / r.height;
    rc.params.Points = { threshold: px * 6 };
    const hits = rc.intersectObjects(shown, false);
    if (!hits.length) return null;
    // the one closest to the ray, among the nearest few
    const near = hits.slice(0, 64).sort((a, b) => (a.distanceToRay ?? 0) - (b.distanceToRay ?? 0) || a.distance - b.distance)[0];
    return near.point.clone();
  }

  /** show the scene's clouds: fetch points for new or changed ones, drop deleted ones */
  function syncClouds() {
    const s = live.current.scene;
    const list = s?.clouds ?? [];
    const keep = new Set(list.map((c) => c.id));
    for (const [id, o] of cloudObjs.current) {
      if (!keep.has(id)) {
        cloudGroup.current.remove(o.points);
        o.points.geometry.dispose();
        (o.points.material as THREE.Material).dispose();
        cloudObjs.current.delete(id);
      }
    }
    for (const c of list) {
      const have = cloudObjs.current.get(c.id);
      if (have && have.version === c.version) {
        have.points.visible = !c.hidden;
        continue;
      }
      const version = c.version;
      exec({ cmd: "cloud_data", id: c.id }).then((r) => {
        if (!r.ok) return;
        const now = live.current.scene?.clouds?.find((x) => x.id === c.id);
        if (!now || now.version !== version) return;
        const bytes = (b64: string) => {
          const bin = atob(b64);
          const out = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
          return out;
        };
        const pos = new Float32Array(bytes(r.points as string).buffer);
        const col = bytes((r.colors as string) ?? "");
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
        const colored = col.length === pos.length;
        if (colored) g.setAttribute("color", new THREE.BufferAttribute(col, 3, true));
        g.computeBoundingSphere();
        const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 2, sizeAttenuation: false, vertexColors: colored, color: colored ? 0xffffff : 0x6e7f99 }));
        pts.userData.cloud = c.id;
        pts.visible = !now.hidden;
        const old = cloudObjs.current.get(c.id);
        if (old) {
          cloudGroup.current.remove(old.points);
          old.points.geometry.dispose();
          (old.points.material as THREE.Material).dispose();
        }
        cloudGroup.current.add(pts);
        cloudObjs.current.set(c.id, { version, points: pts });
        // a first cloud in an empty view: look at it
        if (!((live.current.scene?.rest ?? live.current.scene)?.positions.length || live.current.scene?.instanced?.length) && cloudObjs.current.size === 1) fit();
      });
    }
  }

  function ray(e: { clientX: number; clientY: number }): THREE.Ray {
    return rayFrom({ camera: t.current!.camera, rect: rect() }, e);
  }

  /** Turn the face-me figures toward the camera; a selected one is outlined. */
  function turnFigures() {
    const T = t.current;
    if (!T?.figures?.length) return;
    const sel = live.current.sel;
    for (const f of T.figures) {
      turnToCamera(f.obj, f.facing, T.camera.position);
      const on = live.current.scene?.editing == null && !!sel?.instances.includes(f.id);
      (f.lines.material as THREE.LineBasicMaterial).color.setHex(on ? 0x6b5cff : 0x1d1e24);
    }
  }

  /** The plane a shape starts on: the face clicked, else what the snap stood on (a see-through picture's plane, when
   *  the snap was a point of the tracing on it), else the ground. */
  const drawNormal = (sn: Snap) => (sn.face ? V(sn.face.normal) : sn.normal.clone());

  function pick(e: { clientX: number; clientY: number }, whole = false): Pick | null {
    const T = t.current!;
    if (!T.pickMesh || !live.current.scene) return null;
    const s = whole ? live.current.scene : sceneNow();
    const rc = new THREE.Raycaster();
    rc.ray.copy(ray(e));
    const mat = T.pickMesh.material as THREE.Material;
    const side = mat.side;
    mat.side = THREE.DoubleSide;
    const figs = (T.figures ?? []).map((f) => f.mesh);
    const around = [T.pickMesh, ...(T.inst?.pick ?? []), ...figs];
    let hits = rc.intersectObjects(whole || s.editing == null ? around : T.editMesh ? [T.editMesh] : [], false);
    mat.side = side;
    // ignore what the section plane cut away
    if (st.current.sections.length) hits = hits.filter((h) => st.current.sections.every((p) => p.distanceToPoint(h.point) >= -1e-4));
    else if (st.current.cutaway) hits = hits.filter((h) => st.current.cutaway!.distanceToPoint(h.point) >= -1e-4);
    hits = hits.filter((h) => h.faceIndex != null);
    if (!hits.length) return null;
    // (the pick mesh's triangles are the scene's lists less the instanced copies, or all of them when those are expanded)
    const lists = T.inst ? s.rest ?? s : s;
    const ownerOf = (h: THREE.Intersection) => (h.object.userData.instIds ? (h.object.userData.instIds as Uint32Array)[h.instanceId ?? 0] : h.object.userData.owner != null ? (h.object.userData.owner as number) : h.object === T.editMesh ? s.triFace[h.faceIndex!] : lists.triFace[h.faceIndex!]);
    // faces at the same depth (a shape drawn flat on a grouped one) go the same way every time (#598)
    const open = s.activeGroup ?? null;
    const owners = hits.map(ownerOf);
    const at = pickAmongTies(
      hits.map((h, i) => {
        const f = faceById(owners[i]);
        return { distance: h.distance, inOpen: !!f && (f.group ?? null) === open, area: f?.area ?? Infinity };
      })
    );
    const hit = hits[at];
    const owner = owners[at];
    const face = faceById(owner);
    // a see-through picture here, or just behind in the same plane (under what was traced on it)
    let sheet: Pick["sheet"];
    const seeThrough = (f: FaceInfo | null) => {
      const m = f?.material ? s.materials.find((x) => x.name === f.material) : undefined;
      return !!m?.texture && (m.opacity ?? 1) < 1;
    };
    for (const h of hits) {
      if (h.distance > hit.distance + 1e-3) break;
      if (h.object !== T.pickMesh || h.faceIndex == null) continue;
      const f = faceById(lists.triFace[h.faceIndex]);
      if (f && seeThrough(f)) {
        sheet = { origin: h.point.clone(), normal: V(f.normal) };
        break;
      }
    }
    return { face, owner, point: hit.point.clone(), distance: hit.distance, tri: hit.object === T.pickMesh ? hit.faceIndex! : undefined, sheet };
  }

  function pickPoint(e: { clientX: number; clientY: number }): Pick | null {
    const found = pick(e);
    const T = t.current!;
    if (found || live.current.scene?.editing == null || !T.pickMesh) return found;
    const rc = new THREE.Raycaster();
    rc.ray.copy(ray(e));
    const hit = rc.intersectObject(T.pickMesh, false)[0];
    return hit ? { face: null, owner: -1, point: hit.point.clone(), distance: hit.distance } : null;
  }

  function outsideOpen(e: { clientX: number; clientY: number }): boolean {
    const s = sceneNow();
    const box = new THREE.Box3();
    for (const list of [s.positions, s.edges]) for (let i = 0; i + 2 < list.length; i += 3) box.expandByPoint(new THREE.Vector3(list[i], list[i + 1], list[i + 2]));
    return !box.isEmpty() && !ray(e).intersectsBox(box.expandByScalar(0.01));
  }

  /** The words for a face tool that landed on a closed component (#562), or null when the pick is no such thing. */
  function closedPartNote(h: Pick | null): string | null {
    const s = h && live.current.scene;
    const part = s && closedPartOf(sceneNow(), h);
    if (!part) return null;
    return part.name ? tl("vp.closedPart").replace("{name}", () => part.name) : tl("vp.closedPartUnnamed");
  }

  /** A face tool's click that found no face: a closed component gets the way in, anything else the tool's own words (or silence). */
  function explainClosed(h: Pick | null, L: Live, otherwise?: string) {
    const note = closedPartNote(h);
    if (note) L.onToast(note, true);
    else if (otherwise) L.onToast(tl(otherwise), true);
  }

  /** A corner of loose geometry (or of the open group) under the cursor, for
   * Move: its vertex id, where it is, and the far ends of its edges. */
  /** pick, or failing that the nearest hit within a few pixels: a snapped corner sits on the silhouette, where the
   *  exact pixel can miss the object (SketchUp's pick aperture) */
  function pickNear(e: { clientX: number; clientY: number }): Pick | null {
    const h = pick(e);
    if (h) return h;
    for (const r of [3, 6]) {
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        const q = pick({ clientX: e.clientX + r * Math.cos(a), clientY: e.clientY + r * Math.sin(a) });
        if (q) return q;
      }
    }
    return null;
  }

  function vertexUnder(e: { clientX: number; clientY: number }): { id: number; p: THREE.Vector3; far: THREE.Vector3[] } | null {
    const s = sceneNow();
    if (s.editing != null) return null;
    const sn = infer(env(), e, {});
    if (sn.kind !== "endpoint") return null;
    // the nearest corner of the open group, not an exact match (#596: a freehand corner is micrometres off the snap)
    const c = cornerNear(s.edgeList, s.activeGroup ?? null, [sn.p.x, sn.p.y, sn.p.z]);
    return c && { id: c.id, p: V(c.at), far: c.far.map(V) };
  }

  /** The whole curve an edge belongs to (an arc, a circle, a welded run). */
  function curveOf(id: number): number[] {
    const s = sceneNow();
    const c = s.edgeList.find((x) => x.id === id)?.curve;
    return c == null ? [id] : s.edgeList.filter((x) => x.curve === c).map((x) => x.id);
  }

  /** Editable edge under the cursor (within 5 px, not hidden behind a face). */
  function pickEdge(e: { clientX: number; clientY: number }): number | null {
    const s = sceneNow();
    const T = t.current!;
    const r = rect();
    const m = new THREE.Vector2(e.clientX - r.left, e.clientY - r.top);
    const R = ray(e);
    let best: { id: number; d: number } | null = null;
    // (a model of a million lines: this runs on every mouse move and click, so the lines that are nowhere near the cursor are
    // turned down with plain numbers, no vectors made, and a group's answer is worked out once; #559)
    T.camera.updateMatrixWorld();
    const me = new THREE.Matrix4().multiplyMatrices(T.camera.projectionMatrix, T.camera.matrixWorldInverse).elements;
    const sx = (x: number, y: number, z: number) => ((me[0] * x + me[4] * y + me[8] * z + me[12]) / (me[3] * x + me[7] * y + me[11] * z + me[15]) * 0.5 + 0.5) * r.width;
    const sy = (x: number, y: number, z: number) => (-((me[1] * x + me[5] * y + me[9] * z + me[13]) / (me[3] * x + me[7] * y + me[11] * z + me[15])) * 0.5 + 0.5) * r.height;
    const closed = new Map<number | null, boolean>();
    const tool = live.current.tool;
    const xray = live.current.styles.xray;
    // X-Ray and Back-Edges show what is behind a face, so those lines stay pickable; otherwise a face in front hides them (#884)
    const seeThrough = xray || live.current.styles.backEdges;
    for (const ed of s.edgeList) {
      if (ed.soft && !xray && tool !== "flipedge" && tool !== "insertloop") continue;
      const ax = sx(ed.a[0], ed.a[1], ed.a[2]), ay = sy(ed.a[0], ed.a[1], ed.a[2]);
      const bx = sx(ed.b[0], ed.b[1], ed.b[2]), by = sy(ed.b[0], ed.b[1], ed.b[2]);
      // a line is no nearer than the box round its ends
      if ((ax < m.x - 5 && bx < m.x - 5) || (ax > m.x + 5 && bx > m.x + 5) || (ay < m.y - 5 && by < m.y - 5) || (ay > m.y + 5 && by > m.y + 5)) continue;
      // edges inside a closed group belong to the group: the click takes the group.
      // Flip edge is the exception: it works on terrain, which is always a group (like the other Sandbox tools)
      if (tool !== "flipedge") {
        let c = closed.get(ed.group);
        if (c === undefined) closed.set(ed.group, (c = selectableGroup(ed.group) != null));
        if (c) continue;
      }
      const a = new THREE.Vector2(ax, ay);
      const b = new THREE.Vector2(bx, by);
      const ab = b.clone().sub(a);
      const tt = Math.max(0, Math.min(1, m.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-9)));
      const d = a.clone().addScaledVector(ab, tt).distanceTo(m);
      if (d > 5 || (best && d >= best.d)) continue;
      if (!seeThrough) {
        // look along the ray through the line's own point nearest the cursor: a face nearer than that point hides the line
        const A = V(ed.a), AB = V(ed.b).sub(A);
        const q = closestOnLine(R, A, AB.clone().normalize());
        const u = Math.max(0, Math.min(1, q.sub(A).dot(AB) / Math.max(AB.lengthSq(), 1e-12)));
        const P = A.addScaledVector(AB, u);
        const face = pick({ clientX: r.left + sx(P.x, P.y, P.z), clientY: r.top + sy(P.x, P.y, P.z) });
        if (face && edgeHidden(P.clone().sub(R.origin).dot(R.direction), face.distance)) continue;
      }
      best = { id: ed.id, d };
    }
    return best ? (best as { id: number }).id : null;
  }

  /** Triangles owned by these faces / instances (for highlights and ghosts). */
  function trianglesOf(owners: Set<number>): number[] {
    const s = sceneNow();
    const out: number[] = [];
    const scan = (pos: ArrayLike<number>, tri: ArrayLike<number>) => {
      for (let i = 0; i < tri.length; i++) {
        if (owners.has(tri[i])) for (let k = 0; k < 9; k++) out.push(pos[i * 9 + k]);
      }
    };
    scan((s.rest ?? s).positions, (s.rest ?? s).triFace);
    if (s.instanced?.length) instancedTriangles(s.instanced, owners, out);
    return out;
  }

  // ---- the hierarchy: groups inside groups --------------------------------
  /** A group and everything nested in it. */
  function subtree(g: number): Set<number> {
    return descendants(sceneNow().groups, [g]);
  }
  /** What a click on something in group `g` selects: the group one level
   *  inside the one that's open (the top group when none is), or nothing
   *  when `g` is the open group itself (then you pick its faces). */
  function selectableGroup(g: number | null): number | null {
    const s = sceneNow();
    if (g == null) return null;
    const parentOf = new Map(s.groups.map((x) => [x.id, x.parent]));
    const chain: number[] = [];
    for (let c: number | null | undefined = g; c != null && chain.length < 256; c = parentOf.get(c)) chain.push(c);
    // laid out, the click takes the part itself, not a group around it
    const parts = laidOutParts(s.laid_out);
    const part = parts && innermostPart(chain, parts);
    if (part != null) return part;
    if (s.activeGroup == null) return chain[chain.length - 1];
    const i = chain.indexOf(s.activeGroup);
    if (i === 0) return null;
    if (i > 0) return chain[i - 1];
    return chain[chain.length - 1];
  }
  // one drawing of the overlay asks for the same group's faces several times: they are worked out once per drawing
  const faceMemo = useRef<Map<number, Set<number>> | null>(null);
  function groupFaces(g: number): Set<number> {
    const known = faceMemo.current?.get(g);
    if (known) return known;
    const out = scanGroupFaces(g);
    faceMemo.current?.set(g, out);
    return out;
  }
  function scanGroupFaces(g: number): Set<number> {
    const tree = subtree(g);
    const s = sceneNow();
    const out = new Set(s.faces.filter((f) => f.group != null && tree.has(f.group)).map((f) => f.id));
    // components placed inside it light up with it (laid out, a component is a part of its own, lying elsewhere)
    const parts = laidOutParts(s.laid_out);
    for (const i of s.instances) if (i.parent != null && tree.has(i.parent) && !parts?.has(i.id)) out.add(i.id);
    return out;
  }

  function ownersOf(sel: Sel): Set<number> {
    const o = new Set<number>([...sel.faces, ...sel.instances]);
    for (const g of sel.groups) groupFaces(g).forEach((f) => o.add(f));
    return o;
  }

  function selectionLines(sel: Sel): number[] {
    const s = sceneNow();
    const out: number[] = [];
    const ids = new Set(sel.edges);
    for (const e of s.edgeList) if (ids.has(e.id)) out.push(...e.a, ...e.b);
    if (sel.groups.length || sel.instances.length) {
      const lists = s.rest ?? s;
      const triangleOwners = new Set(lists.triFace);
      if (s.instanced?.length) for (const id of instancedIds(s.instanced)) triangleOwners.add(id);
      const closedOwners = new Set(sel.instances.filter((id) => !triangleOwners.has(id)));
      const wireGroups = new Set<number>();
      for (const group of sel.groups) {
        const descendants = subtree(group);
        const owners = groupFaces(group);
        if (![...owners].some((id) => triangleOwners.has(id))) descendants.forEach((id) => wireGroups.add(id));
        for (const inst of s.instances) {
          if (inst.parent != null && descendants.has(inst.parent) && !triangleOwners.has(inst.id)) closedOwners.add(inst.id);
        }
      }
      for (const edge of s.edgeList) if (edge.group != null && wireGroups.has(edge.group)) closedOwners.add(edge.id);
      lists.edgeIds.forEach((id, i) => {
        if (closedOwners.has(id) && !ids.has(id)) out.push(...lists.edges.slice(i * 6, i * 6 + 6));
      });
    }
    return out;
  }

  function overlayMesh(pos: number[], opacity: number, color: number = ACCENT): THREE.Mesh {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return new THREE.Mesh(
      g,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
    );
  }

  function lines(pos: number[], color = ACCENT, depthTest = true): THREE.LineSegments {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest }));
  }

  /** Segments (6 numbers each) as screen-wide lines drawn over everything: the selected edges. */
  function wideLines(pos: number[], color: number, px: number): LineSegments2 {
    const g = new LineSegmentsGeometry();
    g.setPositions(pos);
    const el = t.current!.renderer.domElement;
    const m = new LineMaterial({ color, linewidth: px, depthTest: false, worldUnits: false });
    m.resolution.set(el.clientWidth, el.clientHeight);
    const l = new LineSegments2(g, m);
    l.renderOrder = 21;
    return l;
  }

  /** A 2 px preview line that's easy to see (WebGL's own lines are 1 px). */
  function polyline(points: THREE.Vector3[], color = ACCENT, loop = false, dashed = false): Line2 {
    const pts = loop ? [...points, points[0]] : points;
    const g = new LineGeometry();
    g.setPositions(pts.flatMap((p) => [p.x, p.y, p.z]));
    const el = t.current!.renderer.domElement;
    const m = new LineMaterial({ color, linewidth: dashed ? 1.5 : 2.2, depthTest: false, dashed, dashSize: 0.25, gapSize: 0.18 });
    m.resolution.set(el.clientWidth, el.clientHeight);
    const l = new Line2(g, m);
    if (dashed) l.computeLineDistances();
    l.renderOrder = 20;
    return l;
  }

  /** Insert Loop: find the strip under the cursor (asks the engine for the edge's ring; read-only) */
  const loopAsk = useRef(0);
  function hoverLoop(he: number | null) {
    const cur = st.current.loopRing;
    if (he == null) {
      if (cur) (st.current.loopRing = null), drawOverlay();
      return;
    }
    if (cur?.edge === he) return;
    const ask = ++loopAsk.current;
    void exec({ cmd: "select_ring", edge: he }).then((r) => {
      if (ask !== loopAsk.current || st.current.hoverEdge !== he || live.current.tool !== "insertloop") return;
      st.current.loopRing = r.ok && Array.isArray(r.edges) && r.edges.length > 1 ? { edge: he, ring: r.edges as number[], closed: !!r.closed } : null;
      drawOverlay();
    });
  }

  /** Insert Loop's preview: the lines it would cut across the strip, at the typed count or fraction */
  function loopCuts(s: Scene, ring: number[], closed: boolean): number[] {
    const { loop, loopT } = st.current.segs;
    const ts = loopT != null ? [loopT] : Array.from({ length: loop }, (_, k) => (k + 1) / (loop + 1));
    const byId = new Map(s.edgeList.map((e) => [e.id, e]));
    const ends: [Vec3, Vec3][] = [];
    const d2 = (p: Vec3, q: Vec3) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
    for (const id of ring) {
      const e = byId.get(id);
      if (!e) return [];
      const prev = ends[ends.length - 1];
      // the same way round as the edge before it: its start nearer the previous start
      ends.push(prev && d2(e.b, prev[0]) < d2(e.a, prev[0]) ? [e.b, e.a] : [e.a, e.b]);
    }
    const at = ([a, b]: [Vec3, Vec3], t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const seg: number[] = [];
    const n = ends.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      for (const t of ts) seg.push(...at(ends[i], t), ...at(ends[(i + 1) % n], t));
    }
    return seg;
  }

  /** A selection drawn into the overlay: its faces tinted, its edges drawn wide, and a box round each whole group or component. */
  function addSelection(into: THREE.Group, part: Sel, color: number, tint: number, width: number) {
    const partOwners = ownersOf(part);
    if (partOwners.size) into.add(overlayMesh(trianglesOf(partOwners), tint, color));
    const sl = selectionLines(part);
    if (sl.length) into.add(width > 1 ? wideLines(sl, color, width) : lines(sl, color, false));
    // a box around whole groups / components
    for (const id of [...part.groups, ...part.instances]) {
      const pos = trianglesOf(part.groups.includes(id) ? groupFaces(id) : new Set([id]));
      if (!pos.length) continue;
      const b = new THREE.Box3().setFromBufferAttribute(new THREE.Float32BufferAttribute(pos, 3));
      into.add(new THREE.Box3Helper(b, new THREE.Color(color)));
    }
  }

  function drawOverlay() {
    const T = t.current;
    const s = live.current.scene;
    if (!T || !s) return;
    T.overlay.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
    T.overlay.clear();
    faceMemo.current = new Map();
    try {
      drawOverlayContents(T, s);
    } finally {
      faceMemo.current = null;
    }
    drawGrips();
  }

  function drawOverlayContents(T: NonNullable<typeof t.current>, s: NonNullable<typeof live.current.scene>) {
    const sel = selNow();
    const owners = ownersOf(sel);
    // the person's selection look (#513): a stronger tint, and edges drawn wide over the model's own line work
    // (a 1 px line in the accent was lost under Profiles and Line weights)
    const look = selLook.current;
    // what is on a locked tag is red (#558)
    const { free, locked } = splitLocked(sel, selectable(s));
    for (const [part, color] of [[free, hexNumber(look.color)], [locked, WARN_RED]] as const) addSelection(T.overlay, part, color, look.tint, look.width);
    // Build with friends: what each other builder has selected, in their colour
    for (const r of live.current.presence?.remotes ?? []) if (r.cursor?.sel) addSelection(T.overlay, cappedSelection(r.cursor.sel), hexNumber(r.color), REMOTE_TINT, REMOTE_WIDTH);
    // what a click would do, shown on what it would do it to
    const tool = live.current.tool;
    const h = st.current.hover;
    if (h != null && (!owners.has(h) || tool !== "select")) {
      const hp = trianglesOf(tool === "push" || tool === "offset" || tool === "inset" ? new Set([h]) : hoverOwners(h));
      if (hp.length) {
        if (tool === "erase") T.overlay.add(overlayMesh(hp, 0.35, WARN_RED));
        else if (tool === "paint") {
          const c = live.current.color;
          T.overlay.add(overlayMesh(hp, 0.7, new THREE.Color(c[0], c[1], c[2]).getHex()));
        } else if (tool === "push" || tool === "offset" || tool === "inset") T.overlay.add(overlayMesh(hp, 0.22));
        else if (tool === "select" && !st.current.finger) T.overlay.add(hoverOutline(hoverOwners(h), hp));
        else T.overlay.add(overlayMesh(hp, 0.1));
      }
    }
    // Wall pull: the whole wall under the cursor, both sides, caps, top and bottom
    const wl = st.current.wall;
    if ((tool === "wallpull" || tool === "room") && wl?.plan && wl.scene === s && !st.current.op) T.overlay.add(overlayMesh(wallTriangles(wl.plan), 0.3));
    const lr = st.current.loopRing;
    if (tool === "insertloop" && lr && lr.edge === st.current.hoverEdge) {
      const seg = loopCuts(s, lr.ring, lr.closed);
      if (seg.length) T.overlay.add(lines(seg, ACCENT, false));
    }
    // a guide line: the one picked, and the one a click would pick or erase (#732)
    const picked = pickedGuide();
    const hg = st.current.hoverGuide;
    for (const [id, color] of [[picked, ACCENT], [hg !== picked ? hg : null, tool === "erase" ? WARN_RED : ACCENT]] as const) {
      const g = id == null ? null : s.guides.find((x) => x.id === id);
      if (g) T.overlay.add(lines(guideSegments(g).flatMap((q) => [q.x, q.y, q.z]), color, false));
    }
    const he = st.current.hoverEdge;
    if (he != null) {
      const seg: number[] = [];
      for (const id of curveOf(he)) {
        const e = s.edgeList.find((x) => x.id === id);
        if (e) seg.push(...e.a, ...e.b);
      }
      if (seg.length) T.overlay.add(lines(seg, tool === "erase" ? WARN_RED : ACCENT, false));
    }
  }

  /** Work out the guidance for the tool and step in progress. */
  function updateCoach() {
    const L = live.current;
    const op = st.current.op;
    const stage = op?.t === "axes" ? (op.x ? 2 : 1) : op?.t === "arc" ? (op.b ? 2 : 1) : op?.t === "carc" ? (op.a ? 2 : 1) : op?.t === "arc3" ? (op.m ? 2 : 1) : op?.t === "rrect" ? (op.b ? 2 : 1) : op?.t === "rotate" ? (op.ref ? 2 : 1) : op?.t === "dim" ? (op.b ? 2 : 1) : op?.t === "torus" ? (op.minor == null ? 1 : 2) : op?.t === "spline" ? op.pts.length : undefined;
    const g =
      L.tool === "plugin" && L.pluginTool
        ? { title: L.pluginTool.name, step: L.pluginTool.hint || tl("vp.pluginClick"), keys: [["Esc", tl("vp.pluginLeave")]] as [string, string][] }
        : guide(L.tool, { op: op?.t ?? null, stage, selected: selIds(selNow()).length, placing: L.placeAsset }, localeRef.current);
    const key = `${g.title}|${g.step}|${g.keys.length}`;
    if (key !== coachKey.current) {
      coachKey.current = key;
      setCoach(g);
    }
  }

  /** The triangles of a wall: its faces, plus the top and bottom strips (a ring's top is one face shared with the other walls). */
  function wallTriangles(plan: WallPlan, offset?: THREE.Vector3): number[] {
    const out = trianglesOf(new Set(plan.faces));
    for (const q of plan.strips) for (const k of [0, 1, 2, 0, 2, 3]) out.push(...q[k]);
    if (offset) {
      for (let i = 0; i < out.length; i += 3) {
        out[i] += offset.x;
        out[i + 1] += offset.y;
        out[i + 2] += offset.z;
      }
    }
    return out;
  }

  /** Ask the engine what the wall under the cursor is (once per face; the answer is dropped when the model changes).
   *  Over a wall's top (a plan view) the answer depends on where on it the cursor is, so it is asked again as the cursor moves. */
  function lookAtWall(face: number | null, at?: THREE.Vector3) {
    const cur = st.current.wall;
    if (face == null || !at) {
      if (cur) {
        st.current.wall = null;
        drawOverlay();
      }
      return;
    }
    const scene = sceneNow();
    const top = Math.abs(faceById(face)?.normal[2] ?? 0) > 0.9;
    if (cur?.face === face && cur.scene === scene && (!top || cur.at.distanceTo(at) < 0.15)) return;
    st.current.wall = { face, plan: null, scene, at: at.clone() };
    void exec({ cmd: "wall_info", face, at: arr(at) }).then((r) => {
      const now = st.current.wall;
      if (!now || now.face !== face || now.scene !== scene || now.at.distanceTo(at) > 1e-9) return;
      st.current.wall = { ...now, plan: r.ok ? (r as unknown as WallPlan) : null };
      drawOverlay();
    });
  }

  /** Select's hover: a thin outline round what a click would take, the faces' edges (or a box round a component),
   *  never a fill, which read as already selected (#598). */
  function hoverOutline(owners: Set<number>, tris: number[]): THREE.Object3D {
    const seg: number[] = [];
    for (const id of owners) {
      const o = faceById(id)?.outer;
      if (!o) continue;
      o.forEach((a, i) => seg.push(...a, ...o[(i + 1) % o.length]));
    }
    if (seg.length) return lines(seg, ACCENT, false);
    return new THREE.Box3Helper(new THREE.Box3().setFromBufferAttribute(new THREE.Float32BufferAttribute(tris, 3)), new THREE.Color(ACCENT));
  }

  /** What hovering this owner would select (a whole group, unless it's open). */
  function hoverOwners(owner: number): Set<number> {
    const inst = sceneNow().instances.find((i) => i.id === owner);
    if (inst && laidOutParts(sceneNow().laid_out)?.has(inst.id)) return new Set([owner]);
    const g = selectableGroup(inst ? inst.parent : groupOfFace(owner));
    if (g != null) return groupFaces(g);
    return new Set([owner]);
  }

  /** The selectable thing for a pick: a component placement, a closed group, or a face. */
  function entityOf(p: Pick): { kind: keyof Sel; id: number } {
    const s = sceneNow();
    const inst = !p.face ? s.instances.find((i) => i.id === p.owner) : undefined;
    if (inst) {
      // laid out, a component is a part of its own: the click takes it
      if (laidOutParts(s.laid_out)?.has(inst.id)) return { kind: "instances", id: p.owner };
      // a component inside a closed group: the click takes the group
      const g = selectableGroup(inst.parent);
      return g != null ? { kind: "groups", id: g } : { kind: "instances", id: p.owner };
    }
    const g = selectableGroup(groupOfFace(p.owner));
    if (g != null) return { kind: "groups", id: g };
    return { kind: "faces", id: p.owner };
  }

  /** A snapped point, as a plugin tool gets it. */
  function pluginPoint(sn: Snap, e: { shiftKey: boolean; altKey: boolean }): PluginPoint {
    return { point: arr(sn.p) as [number, number, number], snap: sn.kind, face: sn.face?.id ?? null, normal: arr(sn.normal) as [number, number, number], shift: e.shiftKey, alt: e.altKey };
  }

  /** The camera and the pointer, for a plugin tool written for SketchUp. */
  function pluginView(e: { clientX: number; clientY: number }): ToolView {
    const T = t.current!;
    const cam = T.camera;
    const r = T.renderer.domElement.getBoundingClientRect();
    const flat = cam === T.ortho ? (T.ortho.top - T.ortho.bottom) / T.ortho.zoom : null;
    return { eye: arr(cam.position), target: arr(T.controls.target), up: [0, 1, 2].map((i) => cam.matrixWorld.elements[4 + i]), fov: T.persp.fov, height: flat, w: r.width, h: r.height, x: e.clientX - r.left, y: e.clientY - r.top };
  }

  /** Lines a plugin tool asked to show, one draw per colour (the accent unless it named one). */
  function drawPluginPreview(segs: PreviewLine[]) {
    const T = t.current;
    if (!T || !segs.length) return;
    const byColor = new Map<number, number[]>();
    for (const l of segs) {
      const c = l.color ?? ACCENT;
      const seg = byColor.get(c) ?? [];
      seg.push(...l.a, ...l.b);
      byColor.set(c, seg);
    }
    for (const [c, seg] of byColor) T.preview.add(lines(seg, c, false));
  }
  const T0 = () => t.current!;

  /** The Door or Window tool's size, from the build settings (a door stands on the floor). */
  function openingSize(kind: "door" | "window") {
    const b = live.current.build;
    return kind === "door" ? { w: b.doorWidth, h: b.doorHeight, sill: 0 } : { w: b.windowWidth, h: b.windowHeight, sill: b.windowSill };
  }

  /** Door and Window tools: where the opening would go on the hovered wall, or why it can't (#264). */
  function hoverOpening(e: { clientX: number; clientY: number }, kind: "door" | "window") {
    clearPreview();
    const T = t.current;
    const h = pick(e);
    if (!T || !h?.face) return live.current.onMeasure("", "");
    const z = openingSize(kind);
    const spot = openingSpot(kind, h.face.outer, h.face.normal, arr(h.point), z.w, z.h, z.sill);
    if (!spot.ok) {
      const wide = /^Wider than this wall \(([\d.]+) m\)$/.exec(spot.why);
      return live.current.onMeasure(wide ? tl("opening.wider").replace("{len}", () => String(wide[1])) : spot.why === "Hover the side of a wall" ? tl("opening.hover") : spot.why === "Doesn't fit under the top of the wall" ? tl("opening.tooHigh") : spot.why, "");
    }
    T.preview.add(polyline(spot.corners.map((c) => V(c)), ACCENT, true));
    live.current.onMeasure(tl(kind === "door" ? "room.opening.door" : "menu.window"), `${formatLength(z.w, units)} × ${formatLength(z.h, units)}`);
  }

  function clearPreview() {
    const T = t.current;
    if (!T) return;
    T.preview.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
    T.preview.clear();
    if (st.current.liveLabels.length) setLive([]);
  }

  /** the edges an Eraser drag has passed over, marked in red until it lets go */
  function drawEraseMarks() {
    const op = st.current.op;
    const T = t.current;
    if (op?.t !== "erase" || !T) return;
    clearPreview();
    const s = live.current.scene;
    const seg: number[] = [];
    for (const ed of s?.edgeList ?? []) if (op.marked.has(ed.id)) seg.push(...ed.a, ...ed.b);
    for (const g of s?.guides ?? []) if (op.marked.has(g.id)) seg.push(...guideSegments(g).flatMap((q) => [q.x, q.y, q.z]));
    if (seg.length) T.preview.add(lines(seg, 0xe5484d, false));
  }

  /** Paste: the copy rides on the cursor, held by its bounding box's corner, and one click puts it down (SketchUp) */
  function startGrab() {
    const ids = st.current.pendingGrab;
    st.current.pendingGrab = null;
    const s = live.current.scene && sceneNow();
    if (!ids?.length || !s) return;
    const has = (list: { id: number }[]) => ids.filter((i) => list.some((x) => x.id === i));
    const sel: Sel = { faces: has(s.faces), edges: has(s.edgeList), groups: has(s.groups), instances: has(s.instances) };
    const pos = trianglesOf(ownersOf(sel));
    const box = new THREE.Box3();
    for (let i = 0; i + 2 < pos.length; i += 3) box.expandByPoint(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]));
    for (const e of s.edgeList) if (sel.edges.includes(e.id)) (box.expandByPoint(V(e.a)), box.expandByPoint(V(e.b)));
    if (box.isEmpty()) return;
    st.current.selOverride = sel;
    st.current.op = { t: "move", base: box.min.clone(), ids, delta: new THREE.Vector3(), copy: true };
    live.current.onMeasure(tl("menu.copy"), fmt(0));
  }

  function cancel() {
    const was = st.current.op;
    if (was?.t === "tpaint") void was.run.ready.then(() => tpRestore(was.run));
    st.current.op = null;
    st.current.lock = null;
    clearPreview();
    drawGrips();
    setHint(null);
    setBox(null);
    live.current.onMeasure("", "");
  }

  function toScreen2(p: THREE.Vector3) {
    const r = rect();
    const q = p.clone().project(t.current!.camera);
    return { x: (q.x * 0.5 + 0.5) * r.width, y: (-q.y * 0.5 + 0.5) * r.height };
  }

  /**
   * Zoom the perspective camera by f (< 1 in, > 1 out) toward what is under the pointer: the surface point hit, else the
   * point at the target's depth under the pointer. The step is a fraction of the distance to that point, so it shrinks
   * as the view closes in and never stalls, and the orbit target is re-seated at that depth: the target (which the next
   * zoom and the near plane are measured from) can no longer sit far behind the thing being looked at (#557).
   */
  function zoomPerspective(f: number, at: { clientX: number; clientY: number } | null, toCursor = true) {
    const T = t.current;
    if (!T) return;
    const cam = T.persp;
    const target = T.controls.target;
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    let focus: THREE.Vector3;
    if (at && toCursor) {
      const r = ray(at);
      const hit = pickPoint(at);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(fwd.clone().negate(), target);
      focus = hit?.point ?? r.intersectPlane(plane, new THREE.Vector3()) ?? target.clone();
    } else {
      // no pointer (keys, the view's centre): the model under the middle of the view, else the target
      const hit = pickPoint(rect().width ? { clientX: rect().left + rect().width / 2, clientY: rect().top + rect().height / 2 } : { clientX: 0, clientY: 0 });
      focus = hit?.point ?? target.clone();
    }
    const dist = cam.position.distanceTo(focus);
    if (f < 1 && dist * f < MIN_ZOOM_DISTANCE) {
      // the last bit: land at the floor, rather than stop short of it
      if (dist <= MIN_ZOOM_DISTANCE * 1.0001) return;
      f = MIN_ZOOM_DISTANCE / dist;
    }
    cam.position.sub(focus).multiplyScalar(f).add(focus);
    // the target keeps its place on the view line, at the distance of what is looked at
    const depth = Math.max(focus.clone().sub(cam.position).dot(fwd), MIN_ZOOM_DISTANCE);
    target.copy(cam.position).addScaledVector(fwd, depth);
    cam.updateMatrixWorld();
  }

  /** Move the camera toward (f < 1) or away from the target. */
  function dolly(f: number, at?: { clientX: number; clientY: number }) {
    const T = t.current;
    if (!T) return;
    if (T.camera === T.ortho) {
      T.ortho.zoom = THREE.MathUtils.clamp(T.ortho.zoom / f, 0.02, 200);
      T.ortho.updateProjectionMatrix();
    } else {
      zoomPerspective(f, at ?? null, !!at);
      syncPerspectiveNear();
    }
    T.controls.update();
  }

  /** Match Photo backdrop: the photo behind a see-through canvas, no grid. */
  function showBackdrop(photo: string | null) {
    const T = t.current;
    if (!T) return;
    setBackdrop(photo);
    backdropOn.current = !!photo;
    T.renderer.setClearColor(0xf3f4f8, photo ? 0 : 1);
    T.ground.visible = !photo;
    T.sky.visible = !photo && hasSky(live.current.styles.background) && !live.current.styles.live;
  }

  function showSnap(sn: Snap) {
    st.current.snap = sn;
    if (sn.from) t.current!.preview.add(polyline([sn.from, sn.p], sn.axis != null ? AXIS_COLORS[sn.axis] : 0x8a8ea0, false, true));
    if (sn.from2) t.current!.preview.add(polyline([sn.from2, sn.p], sn.axis2 != null ? AXIS_COLORS[sn.axis2] : 0x8a8ea0, false, true));
    // the edge a Parallel or Extension snap follows (#520), in magenta like SketchUp's
    if (sn.ref) t.current!.preview.add(polyline(sn.ref, PARALLEL_COLOR));
    const r = rect();
    const q = sn.p.clone().project(t.current!.camera);
    setHint({ x: (q.x * 0.5 + 0.5) * r.width, y: (-q.y * 0.5 + 0.5) * r.height, label: sn.label, kind: sn.kind });
  }

  /**
   * Where a fixture or piece of furniture goes for this cursor: against a wall when one is within reach (turned to face
   * away from it, back flush), else where the cursor is. Shift places it freely. Null: not a fixture.
   */
  function fixtureSpot(key: string | null, sn: Snap, free: boolean): { at: THREE.Vector3; rot: number; wall: boolean } | null {
    const f = fixtureOf(key);
    if (!f) return null;
    const n = sn.face ? V(sn.face.normal) : UP;
    const at = sn.p.clone();
    // pointing at a wall itself: the floor at the foot of it, not up the wall
    if (sn.face && Math.abs(n.z) < 0.5) at.z = Math.min(...sn.face.outer.map((q) => q[2]));
    if (!free) {
      const w = wallSnap(arr(at) as Vec3, sceneNow().faces, f.w / 2);
      if (w) return { at: V(w.at), rot: w.rotate, wall: true };
    }
    return { at, rot: 0, wall: false };
  }

  function axisColor(sn: Snap): number {
    return sn.kind === "axis" && sn.axis != null ? AXIS_COLORS[sn.axis] : sn.kind === "parallel" ? PARALLEL_COLOR : 0x1d1e24;
  }

  async function run(cmd: Record<string, unknown>): Promise<Reply> {
    return live.current.run(cmd);
  }

  // ---------------------------------------------------------------- camera
  function fit(owners?: Set<number>) {
    fitTo(modelBox(owners));
  }

  /** What Zoom Extents frames: the model (or the things `owners` names), its loose lines and its scans. */
  function modelBox(owners?: Set<number>): THREE.Box3 {
    const s = live.current.scene;
    const b = new THREE.Box3();
    const shown = owners && s ? sceneNow() : s;
    const lists = shown?.rest ?? shown;
    const pos = owners ? trianglesOf(owners) : lists?.positions ?? [];
    for (let i = 0; i < pos.length; i += 3) b.expandByPoint(new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]));
    // repeated components: their boxes
    const ib = !owners && s?.instanced?.length ? instancedBounds(s.instanced) : null;
    if (ib) b.expandByPoint(new THREE.Vector3(ib[0], ib[1], ib[2])).expandByPoint(new THREE.Vector3(ib[3], ib[4], ib[5]));
    // lines count too: a loose line (a Follow Me path, a sketch) with no face near it stayed off-screen
    const ed = lists?.edges ?? [];
    const ids = lists?.edgeIds ?? [];
    for (let k = 0; k * 6 < ed.length; k++) {
      if (owners && !owners.has(ids[k])) continue;
      b.expandByPoint(new THREE.Vector3(ed[k * 6], ed[k * 6 + 1], ed[k * 6 + 2]));
      b.expandByPoint(new THREE.Vector3(ed[k * 6 + 3], ed[k * 6 + 4], ed[k * 6 + 5]));
    }
    // scans count too (when not fitting a selection)
    if (!owners) for (const c of s?.clouds ?? []) if (!c.hidden) b.expandByPoint(V(c.lo)).expandByPoint(V(c.hi));
    if (b.isEmpty()) b.set(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 3));
    return b;
  }

  function fitTo(b: THREE.Box3) {
    const T = t.current;
    if (!T) return;
    const c = b.getCenter(new THREE.Vector3());
    const rad = fitRadius(b.getSize(new THREE.Vector3()));
    const el = host.current!;
    const dist = fitDistance(rad, T.persp.fov, el.clientWidth / Math.max(el.clientHeight, 1));
    const dir = T.camera.position.clone().sub(T.controls.target).normalize();
    T.controls.target.copy(c);
    T.persp.position.copy(c.clone().addScaledVector(dir, dist));
    syncPerspectiveNear(dist);
    if (T.camera === T.ortho) syncOrtho(true);
  }

  function view(name: StandardView) {
    const T = t.current!;
    nav.current.hold.release();
    setFov(40);
    // Top, Front, Right...: straight along an axis, in parallel projection (zooming in perspective slides the eye
    // sideways, and tall parts lean as if the model turned, #232); orbiting away goes back to perspective
    const flat = isAxisView(name);
    const d = V(VIEW_DIRECTIONS[name]).normalize();
    const dist = T.camera.position.distanceTo(T.controls.target);
    // leave parallel first (if it was switched on for an earlier view), so the camera below is the one shown
    if (!flat && (autoParallel.current || (quad.current.on && T.camera === T.ortho))) {
      autoParallel.current = null;
      live.current.onParallel?.(false);
    }
    T.persp.position.copy(T.controls.target.clone().addScaledVector(d, dist));
    T.persp.lookAt(T.controls.target);
    // in parallel, the camera shown turns too: fit() aims along the shown camera (Top then Front did nothing in parallel)
    if (T.camera === T.ortho) syncOrtho(true);
    fit();
    if (flat && live.current.onParallel && (autoParallel.current || !live.current.styles.parallel)) {
      autoParallel.current = d.clone().negate();
      if (T.camera !== T.ortho) live.current.onParallel(true);
    }
  }

  /** Orbit around the target by a drag of (dx, dy) pixels (the axis gizmo). */
  function orbitBy(dx: number, dy: number) {
    orbitRad(dx * -0.009, dy * 0.009);
  }

  /** Orbit around the target: `yaw` radians counter-clockwise seen from above, `pitch` radians up over the model. */
  function orbitRad(yaw: number, pitch: number) {
    const T = t.current;
    if (!T) return;
    const target = T.controls.target;
    const off = T.camera.position.clone().sub(target);
    const r = off.length();
    if (r < 1e-9) return;
    let theta = Math.atan2(off.y, off.x) + yaw;
    let phi = Math.acos(THREE.MathUtils.clamp(off.z / r, -1, 1)) - pitch;
    phi = THREE.MathUtils.clamp(phi, 0.001, Math.PI - 0.001);
    off.set(r * Math.sin(phi) * Math.cos(theta), r * Math.sin(phi) * Math.sin(theta), r * Math.cos(phi));
    T.camera.position.copy(target).add(off);
    if (T.camera === T.ortho) T.persp.position.copy(T.camera.position);
    T.camera.lookAt(target);
    T.controls.update();
  }

  /** A 3D mouse's slice of motion (spacemouse.ts): orbit, pan and zoom, from where the camera is now. */
  function navigate(n: Nav) {
    const T = t.current;
    if (!T || live.current.paused) return;
    if (backdropOn.current) showBackdrop(null);
    if (n.yaw !== 0 || n.pitch !== 0) orbitRad(n.yaw, n.pitch);
    if (n.panRight !== 0 || n.panUp !== 0) {
      const cam = T.camera;
      // a share of what the view spans at the target: the distance away, or the height an orthographic view shows
      const span = cam === T.ortho ? (T.ortho.top - T.ortho.bottom) / T.ortho.zoom : cam.position.distanceTo(T.controls.target);
      const right = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 1);
      const d = right.multiplyScalar(n.panRight * span).add(up.multiplyScalar(n.panUp * span));
      cam.position.add(d);
      T.controls.target.add(d);
      if (cam === T.ortho) T.persp.position.copy(cam.position);
      T.controls.update();
    }
    if (n.dolly !== 1) dolly(n.dolly);
  }

  /** Look at the model along an axis: from +z is the top view, -y the front. */
  function lookAlong(dir: [number, number, number]) {
    const T = t.current;
    if (!T) return;
    if (backdropOn.current) showBackdrop(null);
    rememberView();
    // straight up or down: a hair off, so "up" on screen stays well defined
    const d = Math.abs(dir[2]) > 0.99 ? new THREE.Vector3(0, -0.001, dir[2]).normalize() : V(dir);
    const dist = T.camera.position.distanceTo(T.controls.target);
    goTo({ eye: arr(T.controls.target.clone().addScaledVector(d, dist)), target: arr(T.controls.target), fov: T.persp.fov });
  }

  function camera(): Cam {
    const T = t.current!;
    return { eye: arr(T.camera.position), target: arr(T.controls.target), fov: T.persp.fov };
  }

  function setFov(fov: number) {
    const T = t.current!;
    if (Math.abs(T.persp.fov - fov) < 1e-6) return;
    T.persp.fov = fov;
    T.persp.updateProjectionMatrix();
  }

  function syncPerspectiveNear(distance?: number) {
    const T = t.current;
    if (!T) return;
    const near = perspectiveNear(distance ?? T.persp.position.distanceTo(T.controls.target));
    if (Math.abs(T.persp.near - near) < 1e-9) return;
    T.persp.near = near;
    T.persp.updateProjectionMatrix();
  }

  function goTo(c: Cam & { photo?: string }) {
    const T = t.current!;
    nav.current.hold.release();
    showBackdrop(c.photo ?? null);
    setFov(c.fov || 40); // a saved view keeps its lens
    const from = { e: T.camera.position.clone(), t: T.controls.target.clone() };
    const to = { e: V(c.eye), t: V(c.target) };
    const t0 = performance.now();
    let done = false;
    const step = (now = performance.now()) => {
      if (done) return;
      const k = Math.min(1, (now - t0) / 450);
      const ease = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      T.camera.position.lerpVectors(from.e, to.e, ease);
      T.controls.target.lerpVectors(from.t, to.t, ease);
      syncPerspectiveNear(T.camera.position.distanceTo(T.controls.target));
      if (T.camera === T.ortho) {
        T.persp.position.copy(T.camera.position);
        T.ortho.lookAt(T.controls.target);
        syncOrtho(false); // frame the parallel view for the new distance
      }
      if (k < 1) requestAnimationFrame(() => step());
      else {
        done = true;
        if (camMove.current === finish) camMove.current = null;
      }
    };
    // Four Views: a pane change lands the move first, on the camera it started on (it went on steering the next pane's)
    const finish = () => step(t0 + 450);
    camMove.current = finish;
    camStop.current = () => {
      done = true;
      if (camMove.current === finish) camMove.current = null;
    };
    step();
  }

  // ---------------------------------------------------------------- lights and frames
  /** The model's HDRI, once it has been read: what Live render is lit by when the model has one. */
  const hdriLight = useRef<{ id: string; light: HdriLight; rotation: number; strength: number } | null>(null);
  const hdriWanted = props.scene?.hdri ?? null;
  useEffect(() => {
    const T = t.current;
    const have = hdriLight.current;
    if (!hdriWanted) {
      if (have) {
        have.light.dispose();
        hdriLight.current = null;
        T?.world && (T.world.background = null);
        placeSun();
        frameWatch.current?.invalidate();
      }
      return;
    }
    if (have?.id === hdriWanted.id) {
      // only turned or made stronger
      have.rotation = hdriWanted.rotation;
      have.strength = hdriWanted.strength;
      placeSun();
      frameWatch.current?.invalidate();
      return;
    }
    let stale = false;
    void (async () => {
      const r = await exec({ cmd: "hdri_info" });
      const data = (r.hdri as { data: string } | null)?.data;
      if (!data || !t.current || stale) return;
      try {
        const light = loadHdriLight(t.current.renderer, data);
        if (stale) return light.dispose();
        hdriLight.current?.light.dispose();
        hdriLight.current = { id: hdriWanted.id, light, rotation: hdriWanted.rotation, strength: hdriWanted.strength };
        placeSun();
        frameWatch.current?.invalidate();
      } catch {
        // a picture the window can't read leaves the plain sky; the engine's own renders say why
      }
    })();
    return () => {
      stale = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hdriWanted?.id, hdriWanted?.rotation, hdriWanted?.strength]);

  /** The sun where a sun study puts it (compass azimuth, altitude), or the usual light. */
  function placeSun() {
    const T = t.current!;
    const { c, r, sun, hemi } = rig.current;
    let dir = new THREE.Vector3(0.35, -0.55, 0.76);
    if (sun) {
      const [az, al] = sun.map(THREE.MathUtils.degToRad);
      // +Y north, +X east
      dir = new THREE.Vector3(Math.sin(az) * Math.cos(al), Math.cos(az) * Math.cos(al), Math.sin(al));
      const up = Math.max(0, Math.sin(al));
      // shadows read best when the sun carries most of the light; dusk fades it
      T.sun.intensity = up > 0 ? 1.2 + 1.8 * Math.min(1, up * 2.5) : 0;
      T.sun.color.setHSL(0.09, Math.max(0, 0.7 - up * 1.6), 0.5 + Math.min(0.5, up * 1.5));
      if (hemi) hemi.intensity = 0.7 + 1.2 * Math.min(1, up * 3);
    } else {
      T.sun.intensity = 1.3;
      T.sun.color.set(0xffffff);
      if (hemi) hemi.intensity = 2.7;
    }
    // physically based: the studio reflection carries the ambient light, not the sky dome
    if (hemi && live.current.styles.face === "physical") hemi.intensity *= 0.25;
    dir.normalize();
    T.sun.position.copy(c.clone().add(dir.clone().multiplyScalar(r * 2)));
    // Live: the sky for this sun lights the model, and is what the sun's light is balanced against
    if (live.current.styles.live && hdriLight.current) {
      // an HDRI is the light (the sun is in the picture) and the view behind the model
      const h = hdriLight.current;
      T.world.environment = h.light.light;
      T.world.background = h.light.sky;
      T.world.environmentIntensity = T.world.backgroundIntensity = h.strength;
      T.world.environmentRotation.copy(hdriRotation(h.rotation));
      T.world.backgroundRotation.copy(T.world.environmentRotation);
      T.sun.intensity = 0;
      if (hemi) hemi.intensity = 0;
    } else if (live.current.styles.live) {
      T.world.background = null;
      const up = Math.max(0, dir.z);
      T.world.environment = liveRef.current.sky.setSun(T.renderer, dir);
      // the sky is the soft fill; the sun is the key (about five to one, like a clear day), so walls have a lit and a shaded side.
      // A low sun's sky is far dimmer than its sun: without more fill then, the shaded sides of a winter afternoon go black.
      T.world.environmentIntensity = liveFill(up);
      if (hemi) hemi.intensity = 0.05;
      if (T.sun.intensity > 0) T.sun.intensity = 4.2 * Math.min(1, 0.2 + up * 2.2);
    } else T.world.environmentIntensity = 1;
  }
  function setSun(s: [number, number] | null) {
    rig.current.sun = s;
    placeSun();
  }
  /** Put the camera exactly here (no glide): timeline playback. */
  function setCamera(c: Cam) {
    const T = t.current!;
    nav.current.hold.release();
    setFov(c.fov || 40);
    T.camera.position.set(...c.eye);
    T.controls.target.set(...c.target);
    syncPerspectiveNear(T.camera.position.distanceTo(T.controls.target));
    if (T.camera === T.ortho) {
      T.persp.position.copy(T.camera.position);
      syncOrtho(false);
    }
    T.camera.lookAt(T.controls.target);
  }
  /** Render one frame at w × h and return it as a JPEG data URL (with a caption). */
  function captureFrame(w: number, h: number, caption?: string): string {
    const T = t.current!;
    const r = T.renderer;
    const prev = r.getSize(new THREE.Vector2());
    const ratio = r.getPixelRatio();
    r.setPixelRatio(1);
    r.setSize(w, h, false);
    const cam = T.camera as THREE.PerspectiveCamera;
    const aspect = cam.aspect;
    if (cam.isPerspectiveCamera) {
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
    }
    if (!nav.current.hold.suspended) T.controls.update();
    // a clean picture: no selection, snaps or SubD cage
    const hide = [T.overlay, T.preview, T.cage, ...(nav.current.marker ? [nav.current.marker] : [])];
    const was = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    r.render(T.world, T.camera);
    hide.forEach((o, i) => (o.visible = was[i]));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(r.domElement, 0, 0, w, h);
    if (caption) {
      const s = Math.round(h / 22);
      ctx.font = `600 ${s}px system-ui, sans-serif, "SketchCraft Fallback"`;
      const tw = ctx.measureText(caption).width;
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.roundRect(s * 0.8, h - s * 2.6, tw + s * 1.2, s * 1.7, s * 0.4);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.fillText(caption, s * 1.4, h - s * 1.35);
    }
    r.setPixelRatio(ratio);
    r.setSize(prev.x, prev.y, false);
    frameWatch.current!.invalidate(); // the view's own frame was drawn over and the canvas resized: draw it again
    if (cam.isPerspectiveCamera) {
      cam.aspect = aspect;
      cam.updateProjectionMatrix();
    }
    return c.toDataURL("image/jpeg", 0.92);
  }

  // ---------------------------------------------------------------- 3D mouse through the Navigation Library
  function makeCameraHost(): CameraHost {
    return {
      snapshot: navSnapshot,
      subscribe: (cb) => {
        nav.current.listeners.add(cb);
        return () => void nav.current.listeners.delete(cb);
      },
      motion: navMotion,
      apply: navApply,
      pivotFor,
      showPivot,
    };
  }

  function notifyNav() {
    nav.current.listeners.forEach((l) => l());
  }

  /** walking, playing and the Layout workspace keep the camera to themselves */
  function navBlocked(): boolean {
    const T = t.current;
    return !T || !!live.current.paused || !T.controls.enabled || live.current.tool === "walk";
  }

  function cameraSignature(): string {
    const T = t.current!;
    const c = T.camera;
    const lens = c === T.ortho ? [T.ortho.zoom, T.ortho.left, T.ortho.right, T.ortho.top, T.ortho.bottom] : [T.persp.fov, T.persp.aspect];
    const numbers = [...c.position.toArray(), ...c.quaternion.toArray(), ...lens];
    return [c === T.ortho, T.controls.enableRotate, quad.current.active, ...numbers.map((n) => n.toFixed(7))].join();
  }

  /** every frame: tell the listeners when something other than the 3D mouse moved the camera or changed its lens */
  function watchNavCamera() {
    if (!nav.current.listeners.size) return;
    const seen = cameraSignature();
    if (seen === nav.current.seen) return;
    nav.current.seen = seen;
    schedulePivot(true);
    notifyNav();
  }

  function schedulePivot(cameraMoved: boolean) {
    const n = nav.current;
    if (!n.listeners.size) return;
    n.centreDue ||= cameraMoved;
    window.clearTimeout(n.idleTimer);
    n.idleTimer = window.setTimeout(() => {
      if (n.hold.moving) return;
      n.cursor = null;
      if (n.centreDue) n.centre = null;
      n.centreDue = false;
      notifyNav();
    }, PIVOT_IDLE_MS);
  }

  function pickedPoint(at: { clientX: number; clientY: number }): Vec3 {
    const hit = live.current.scene ? pick(at, true)?.point : null;
    return arr(hit ?? t.current!.controls.target);
  }

  function cursorPivot(): Vec3 {
    const at = { clientX: lastPointer.current.x, clientY: lastPointer.current.y };
    return inActivePane(at) ? pickedPoint(at) : arr(t.current!.controls.target);
  }

  function centrePivot(): Vec3 {
    const r = rect();
    return pickedPoint({ clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
  }

  function pivotFor(mode: PivotMode): Vec3 {
    const n = nav.current;
    if (mode === "centre") return (n.centre ??= centrePivot());
    const box = mode === "selection" ? navSelectionBox() : null;
    if (box) return [0, 1, 2].map((i) => (box.min[i] + box.max[i]) / 2) as Vec3;
    return (n.cursor ??= cursorPivot());
  }

  function navModelBox(): Box {
    const scene = live.current.scene;
    const kept = nav.current.modelBox;
    if (kept && kept.scene === scene) return kept.box;
    const b = modelBox();
    const box = { min: arr(b.min), max: arr(b.max) };
    nav.current.modelBox = { scene, box };
    return box;
  }

  function navSelectionBox(): Box | null {
    const scene = live.current.scene;
    const sel = selNow();
    const kept = nav.current.selectionBox;
    if (kept && kept.scene === scene && kept.sel === sel) return kept.box;
    const box = scene ? (props.api.current?.selectionBox(sel) ?? null) : null;
    nav.current.selectionBox = { scene, sel, box };
    return box;
  }

  function navSnapshot(): CameraSnapshot {
    const T = t.current!;
    T.camera.updateMatrixWorld();
    return {
      world: T.camera.matrixWorld.toArray(),
      projection:
        T.camera === T.ortho
          ? { kind: "ortho", ...orthoExtents(T.ortho) }
          : { kind: "persp", fovY: THREE.MathUtils.degToRad(T.persp.fov), aspect: T.persp.aspect },
      modelBox: navModelBox(),
      selectionBox: navSelectionBox(),
      pivot: pivotFor("cursor"),
      canRotate: T.controls.enableRotate && !navBlocked(),
    };
  }

  function navMotion(active: boolean) {
    const n = nav.current;
    const T = t.current;
    if (!T || active === n.hold.moving) return;
    if (active) {
      if (navBlocked()) return;
      camStop.current?.();
      n.dropOrbitPivot();
      n.hold.begin(T.controls);
      n.cursor = null;
      n.centre = null;
      if (backdropOn.current) showBackdrop(null);
      rememberView();
      return;
    }
    n.hold.end();
    settleTarget();
    rememberView();
    schedulePivot(true);
    notifyNav();
  }

  function seatedTarget(): THREE.Vector3 {
    const T = t.current!;
    const forward = T.camera.getWorldDirection(new THREE.Vector3());
    return reseatedTarget(T.camera.position, forward, T.controls.target, MIN_ZOOM_DISTANCE);
  }

  /** the orbit target back on the view axis, and everything that follows the controls told */
  function settleTarget() {
    const T = t.current!;
    nav.current.dropOrbitPivot();
    T.controls.target.copy(seatedTarget());
    T.controls.dispatchEvent({ type: "change" });
  }

  function navApply(p: { world?: number[]; extents?: Box; fovY?: number }) {
    const T = t.current;
    if (!T || navBlocked()) return;
    if (p.fovY && Number.isFinite(p.fovY)) setFov(THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(p.fovY), 1, 170));
    if (p.world && applyWorld(T.camera, p.world)) nav.current.hold.pose();
    if (p.extents && T.camera === T.ortho) {
      T.ortho.zoom = orthoZoomFor(T.ortho, p.extents);
      T.ortho.updateProjectionMatrix();
    }
    if (T.camera === T.ortho) {
      T.persp.position.copy(T.ortho.position);
      T.persp.quaternion.copy(T.ortho.quaternion);
    }
    syncPerspectiveNear(T.camera.position.distanceTo(seatedTarget()));
    if (!nav.current.hold.moving) settleTarget();
    nav.current.seen = cameraSignature();
  }

  function showPivot(at: Vec3 | null) {
    const T = t.current;
    if (!T) return;
    if (at && !nav.current.marker) {
      nav.current.marker = pivotMarker();
      T.world.add(nav.current.marker);
    }
    const marker = nav.current.marker;
    if (!marker) return;
    marker.visible = !!at;
    if (at) marker.position.set(...at);
  }

  function disposePivotMarker() {
    const marker = nav.current.marker;
    if (!marker) return;
    marker.removeFromParent();
    marker.geometry.dispose();
    const material = marker.material as THREE.PointsMaterial;
    material.map?.dispose();
    material.dispose();
    nav.current.marker = null;
  }

  useEffect(() => {
    nav.current.cursor = null;
    nav.current.centre = null;
    notifyNav();
  }, [props.scene, props.sel]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- camera tools
  const CAMERA_TOOLS = ["position", "lookaround", "walk", "zoomwindow"];
  /** Remember where the camera was (for Previous / Next view). */
  function rememberView() {
    const c = camTool.current;
    const now = camera();
    const last = c.history[c.at];
    if (last && V(last.eye).distanceTo(V(now.eye)) < 1e-3 && V(last.target).distanceTo(V(now.target)) < 1e-3) return;
    c.history = c.history.slice(0, c.at + 1);
    c.history.push(now);
    if (c.history.length > 60) c.history.shift();
    c.at = c.history.length - 1;
  }
  function stepView(by: number) {
    const c = camTool.current;
    rememberView();
    const i = c.at + by;
    if (i < 0 || i >= c.history.length) return live.current.onToast(tl(by < 0 ? "vp.noEarlier" : "vp.noLater"));
    c.at = i;
    goTo(c.history[i]);
  }
  /** Where the floor is under a point (the model's faces, else the ground). */
  function floorBelow(p: THREE.Vector3): number {
    const T = t.current!;
    const rc = new THREE.Raycaster(p.clone().add(new THREE.Vector3(0, 0, 0.3)), new THREE.Vector3(0, 0, -1), 0, 60);
    const hit = T.pickMesh ? rc.intersectObject(T.pickMesh, false)[0] : undefined;
    return hit ? hit.point.z : T.groundZ;
  }
  /** Is something solid within `d` meters ahead (walls stop a walk)? */
  function blocked(from: THREE.Vector3, dir: THREE.Vector3, d: number): boolean {
    const T = t.current!;
    if (!T.pickMesh) return false;
    const rc = new THREE.Raycaster(from, dir.clone().normalize(), 0, d);
    return rc.intersectObject(T.pickMesh, false).length > 0;
  }
  /** Turn the eye: yaw (around blue) and pitch (up/down), standing still. */
  function look(dyaw: number, dpitch: number) {
    const T = t.current!;
    const eye = T.camera.position.clone();
    const dir = T.controls.target.clone().sub(eye).normalize();
    let yaw = Math.atan2(dir.y, dir.x) - dyaw;
    let pitch = Math.asin(Math.max(-1, Math.min(1, dir.z))) - dpitch;
    pitch = Math.max(-1.45, Math.min(1.45, pitch));
    const nd = new THREE.Vector3(Math.cos(pitch) * Math.cos(yaw), Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch));
    T.controls.target.copy(eye.clone().addScaledVector(nd, 2));
    T.camera.lookAt(T.controls.target);
  }
  /** One walking step: forward (m) and turn (radians), keeping eye height over the floor. */
  function walk(forward: number, turn: number, through: boolean) {
    const T = t.current!;
    if (turn) look(turn, 0);
    if (!forward) return;
    const eye = T.camera.position.clone();
    const dir = T.controls.target.clone().sub(eye);
    dir.z = 0;
    if (dir.lengthSq() < 1e-9) return;
    dir.normalize();
    const step = dir.clone().multiplyScalar(forward);
    // walls stop you (Option walks through), checked at knee and chest height
    if (!through) {
      const sign = Math.sign(forward);
      const probe = dir.clone().multiplyScalar(sign);
      const knee = eye.clone();
      knee.z -= camTool.current.eyeH * 0.7;
      if (blocked(eye, probe, Math.abs(forward) + 0.35) || blocked(knee, probe, Math.abs(forward) + 0.35)) return;
    }
    const next = eye.clone().add(step);
    // keep to eye height over what's underfoot (stairs climb, slopes follow)
    const floor = floorBelow(new THREE.Vector3(next.x, next.y, next.z - camTool.current.eyeH + 0.45));
    const want = floor + camTool.current.eyeH;
    next.z += (want - next.z) * 0.35;
    const d = next.clone().sub(T.camera.position);
    T.camera.position.copy(next);
    T.controls.target.add(d);
  }
  function walkLoop() {
    const c = camTool.current;
    if (c.loop) return;
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const k = c.keys;
      const run = k.has("Shift") ? 3 : 1;
      let fwd = 0, turn = 0;
      if (k.has("ArrowUp") || k.has("w")) fwd += 1.4 * run * dt;
      if (k.has("ArrowDown") || k.has("s")) fwd -= 1.4 * run * dt;
      if (k.has("ArrowLeft") || k.has("a")) turn -= 1.6 * dt;
      if (k.has("ArrowRight") || k.has("d")) turn += 1.6 * dt;
      // dragging: up/down walks, left/right turns, further from the press = faster
      if (c.drag && live.current.tool === "walk") {
        const p = c.drag;
        // above the press walks forward, below walks back
        fwd += ((p.y - lastPointer.current.y) / 80) * 1.4 * run * dt;
        turn += ((lastPointer.current.x - p.x) / 120) * 1.4 * dt;
      }
      if (fwd || turn) walk(fwd, turn, k.has("Alt"));
      if (k.size || c.drag) c.loop = requestAnimationFrame(tick);
      else c.loop = 0;
    };
    c.loop = requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------- typed values
  async function applyTyped(text: string) {
    const s = text.trim();
    if (!s) return;
    const op = st.current.op;
    const nums = s.split(/[ ,;]+/).map(Number).filter((x) => !Number.isNaN(x));
    // lengths understand units: 8, 8m, 250cm, 8', 10'6", 96"
    const lens = parseLengths(s, units);
    const sized = /[a-z'"]/i.test(s); // a size with its unit ("2m"), which for Scale is not a factor
    const L = live.current;
    // a tool written for SketchUp reads what was typed itself
    if (L.tool === "plugin" && L.pluginTool?.typed) return L.pluginTool.typed(s);

    // "[x, y, z]": to that point; "<x, y, z>": by that much (SketchUp), for Move and Line
    const coord = /^([[<])\s*(.*?)\s*([\]>])$/.exec(s);
    if (coord && (op?.t === "move" || op?.t === "line")) {
      const v = parseLengths(coord[2], units);
      if (v.length !== 3) return L.onToast("Type three values: [x, y, z] goes to that point, <x, y, z> goes by that much", true);
      const vec = new THREE.Vector3(v[0], v[1], v[2]);
      const from = op.t === "move" ? op.base : op.p0;
      const to = coord[1] === "[" ? vec : from.clone().add(vec);
      if (op.t === "line") return void (await commitLine(to));
      op.delta = to.clone().sub(op.base);
      return void (await commitMove());
    }

    // Insert Loop: "3" cuts three evenly spaced loops on the next click, "0.25" one loop a quarter of the way along
    if (L.tool === "insertloop") {
      const n = Number(s);
      if (Number.isInteger(n) && n >= 1 && n <= 64) {
        st.current.segs.loop = n;
        st.current.segs.loopT = null;
        L.onToast(tl("vp.loopCount").replace("{n}", () => String(n)));
      } else if (n > 0 && n < 1) {
        st.current.segs.loop = 1;
        st.current.segs.loopT = n;
        L.onToast(tl("vp.loopAt").replace("{t}", () => String(n)));
      }
      st.current.loopRing = null;
      drawOverlay();
      return;
    }
    // Curve: how many pieces between two clicked points ("24" or "24s")
    if (L.tool === "spline") {
      const m = /^(\d+)\s*s?$/i.exec(s);
      const k = m ? segmentCount(Number(m[1])) : null;
      if (k) {
        st.current.segs.spline = k;
        L.onToast(translate(localeRef.current, "spline.pieces").replace("{n}", () => String(String(k))));
      }
      return;
    }
    // Ring / Torus: "48s" or "48, 16s" pieces around (and around the tube), "270°" a partial ring; lengths go on below
    if (L.tool === "torus") {
      const typed = parseTorusTyped(s, units);
      if (typed.around != null || typed.sweep != null) {
        L.onBuild({ ...(typed.around != null && { torusAround: typed.around }), ...(typed.tube != null && { torusTube: typed.tube }), ...(typed.sweep != null && { torusSweep: typed.sweep }) });
        L.onToast(typed.sweep != null ? tl("vp.torusSweep").replace("{deg}", () => String(typed.sweep)) : tl("vp.torusPieces").replace("{n}", () => String(typed.around)).replace("{m}", () => String(typed.tube ?? L.build.torusTube)));
        return;
      }
    }
    // "24s": sides for circles and polygons
    const sides = /^(\d+)\s*s$/i.exec(s);
    if (sides) {
      const k = Math.max(3, Number(sides[1]));
      if (L.tool === "polygon") st.current.segs.polygon = k;
      else st.current.segs.circle = k;
      if (op?.t === "circle") op.seg = k;
      L.onToast(tl("vp.sides").replace("{n}", () => String(String(k))));
      return;
    }
    // "x5" / "5x" / "/5" right after a copy: an array
    const mult = /^(?:[x*]\s*(\d+)|(\d+)\s*[x*]|\/\s*(\d+))$/i.exec(s);
    // the step to repeat or retype: only while it is still the last thing done (an undo here takes it back; anything
    // else drawn since would be undone instead, and lost)
    const last = st.current.lastAt === modelRevision() ? st.current.last : null;
    const multN = mult ? Number(mult[1] ?? mult[2] ?? mult[3]) : 0;
    if (mult && (multN < 1 || multN > MAX_ARRAY_COPIES) && (last?.t === "rotate" || last?.t === "move")) {
      return L.onToast(`An array makes 1 to ${MAX_ARRAY_COPIES} copies`, true);
    }
    if (mult && last?.t === "rotate" && last.src) {
      // a radial array: x5 makes five copies a step apart, /5 fills the angle with five
      const n = multN;
      const step = mult[3] ? last.angle / n : last.angle;
      // only while the model is still as that step left it (the engine checks: an agent or another program may have
      // changed it since); refused, nothing is undone and nothing is made
      if (!(await L.run({ cmd: "undo", if_rev: st.current.lastAt })).ok) return;
      const ids = await rotatedCopies(last.src, last.center, last.n, step, n);
      if (ids) remember({ ...last, ids });
      return;
    }
    if (mult && last?.t === "move" && last.copy) {
      const n = multN;
      const by = mult[3] ? last.by.clone().divideScalar(n) : last.by.clone();
      // only while the model is still as that step left it (the engine checks: an agent or another program may have
      // changed it since); refused, nothing is undone and nothing is made
      if (!(await L.run({ cmd: "undo", if_rev: st.current.lastAt })).ok) return;
      const r = await run({ cmd: "array", ids: copyable(last.ids), by: arr(by), count: n });
      // retyping the count right away ("x3", then "x5") undoes this array and makes the new one
      if (r.ok) remember(last);
      return;
    }
    // camera tools: eye height (Position, Walk, Look Around), field of view (Zoom)
    if (["position", "walk", "lookaround"].includes(L.tool) && lens.length) {
      const h = lens[0];
      if (h > 0.1 && h < 100) {
        const T = t.current!;
        const d = h - camTool.current.eyeH;
        camTool.current.eyeH = h;
        T.camera.position.z += d;
        T.controls.target.z += d;
        L.onToast(tl("vp.eyeHeight").replace("{h}", () => String(formatLength(h, units))));
      }
      return;
    }
    if (L.tool === "zoom") {
      const mm = /^(\d+(?:\.\d+)?)\s*mm$/i.exec(s);
      const deg = mm ? (2 * Math.atan(12 / Number(mm[1])) * 180) / Math.PI : nums[0];
      if (deg > 1 && deg < 170) {
        setFov(deg);
        L.onToast(mm ? tl("vp.lens").replace("{mm}", () => String(mm[1])).replace("{deg}", () => String(deg.toFixed(0))) : tl("vp.fov").replace("{deg}", () => String(deg.toFixed(0))));
      }
      return;
    }
    // Tape Measure, just measured: typing the real length resizes the model
    if (!op && L.tool === "tape" && last?.t === "tape" && lens.length && lens[0] > 0) {
      const k = lens[0] / last.d;
      const scene = sceneNow();
      const what = tl(scene.editing != null ? "vp.what.component" : scene.activeGroup != null ? "vp.what.group" : "vp.what.model");
      if (!(await confirm(tl("vp.resizeQ").replace("{what}", () => String(what)), tl("vp.resizeBody").replace("{from}", () => String(fmt(last.d))).replace("{to}", () => String(fmt(lens[0]))).replace("{what}", () => String(what)).replace("{k}", () => String(k.toFixed(4))), tl("vp.resize")))) return;
      await run({ cmd: "resize", factor: k });
      remember({ t: "tape", d: lens[0] });
      L.onToast(tl("vp.resized").replace("{what}", () => String(what)).replace("{k}", () => String(k.toFixed(4))));
      return;
    }
    // plain numbers (angles, factors) or lengths with units (12', 8'6", 250cm)
    if (!nums.length && !lens.length) return;

    switch (op?.t) {
      case "wall": {
        const last = op.pts[op.pts.length - 1];
        const dir = op.cur.clone().sub(last);
        if (dir.length() > 1e-9 && lens.length) op.pts.push(last.clone().addScaledVector(dir.normalize(), lens[0]));
        return;
      }
      case "line": {
        const dir = op.cur.clone().sub(op.p0);
        if (dir.length() > 1e-9 && lens.length) await commitLine(op.p0.clone().addScaledVector(dir.normalize(), lens[0]));
        return;
      }
      case "rect":
        if (lens.length < 2) return L.onToast(tl("vp.typeWH"), true);
        op.a = Math.sign(op.a || 1) * Math.abs(lens[0]);
        op.b = Math.sign(op.b || 1) * Math.abs(lens[1]);
        return void (await commitRect());
      case "circle":
        if (!lens.length) return;
        op.r = Math.abs(lens[0]);
        return void (await commitCircle());
      case "torus":
        return void (await typeTorus(op, lens));
      case "carc":
        if (!op.a || !nums.length) return;
        // typed: the angle in degrees (a plain number, as Rotate takes it: a length would be read in the model's units)
        op.ang = THREE.MathUtils.degToRad(nums[0]) * Math.sign(op.ang || 1);
        return void (await commitCarc());
      case "rrect":
        if (!op.b || !lens.length) return;
        op.h = (op.h.lengthSq() > 1e-12 ? op.h.clone().normalize() : basis(op.b.clone().sub(op.a).normalize())[0]).multiplyScalar(Math.abs(lens[0]));
        return void (await commitRrect());
      case "arc":
        if (!op.b) return;
        if (!lens.length) return;
        op.bulge = Math.sign(op.bulge || 1) * Math.abs(lens[0]);
        return void (await commitArc());
      // a typed distance goes the way you dragged (in or out), as in SketchUp; a minus sign turns it round
      case "push": {
        if (!lens.length) return;
        // no clear drag either way (a face seen square on, from above): toward the viewer, as SketchUp does
        const toEye = t.current ? Math.sign(t.current.camera.position.clone().sub(op.origin).dot(op.n)) || 1 : 1;
        // seen nearly along the face's normal (a face on the ground from the Top view), the mouse can't say in or out:
        // a pixel's wobble reads as a big push either way, so a typed distance went up or down by chance (#350)
        const look = t.current ? t.current.camera.getWorldDirection(new THREE.Vector3()) : null;
        const squareOn = !!look && Math.abs(look.dot(op.n)) > Math.cos(THREE.MathUtils.degToRad(12));
        const way = !squareOn && Math.abs(op.d) > MIN_LEN ? Math.sign(op.d) : toEye;
        op.d = way * lens[0];
        return void (await commitPush());
      }
      case "offset":
        if (!lens.length) return;
        // the typed distance goes the side the mouse is on (in or out), as in SketchUp; a minus sign turns it round.
        // With no mouse side yet (typed before moving), a plain value goes out, a minus goes in.
        op.d = (op.d > 0 ? 1 : -1) * lens[0];
        return void (await commitOffset());
      // "0.1" insets by that much; "0.1, -0.05" also sinks the inset part (a second length: + out, - in)
      case "inset":
        if (!lens.length) return;
        op.d = Math.abs(lens[0]);
        return void (await commitInset(lens[1] ?? 0));
      case "wallpull":
        if (!lens.length) return;
        op.d = lens[0];
        return void (await commitWallPull());
      case "tape": {
        const dir = op.cur.clone().sub(op.p0);
        if (dir.length() > 1e-9 && lens.length) await commitTape(op.p0.clone().addScaledVector(dir.normalize(), lens[0]));
        return;
      }
      case "move":
        if (op.delta.length() < 1e-9 || !lens.length) return;
        op.delta = op.delta.clone().normalize().multiplyScalar(lens[0]);
        return void (await commitMove());
      case "rotate":
        if (!op.ref) return;
        op.angle = nums[0];
        return void (await commitRotate());
      case "scale": {
        const f = typedFactor(op.axes, arr(op.box.getSize(new THREE.Vector3())) as Triple, sized ? lens : nums, sized);
        if (!f) return;
        op.factor = f;
        return void (await commitScale());
      }
    }
    // nothing in progress: retype the last push / move / rotate / scale
    if (!last || (["push", "move"].includes(last.t) && !lens.length)) return;
    const again = last.t === "scale" ? typedFactor(last.axes, last.size, sized ? lens : nums, sized) : null;
    if (last.t === "scale" && !again) return;
    // only while the model is still as that step left it (the engine checks: an agent or another program may have
      // changed it since); refused, nothing is undone and nothing is made
      if (!(await L.run({ cmd: "undo", if_rev: st.current.lastAt })).ok) return;
    if (last.t === "push") {
      if (!lens.length) return;
      await run({ cmd: "pushpull", face: last.face, distance: lens[0] });
      remember({ ...last, d: lens[0] });
    } else if (last.t === "move") {
      if (!lens.length) return;
      const by = last.by.clone().normalize().multiplyScalar(lens[0]);
      await run({ cmd: last.copy ? "duplicate" : "move", ids: last.copy ? copyable(last.ids) : last.ids, by: arr(by) });
      remember({ ...last, by });
    } else if (last.t === "rotate" && last.src) {
      // retype the angle of a rotated copy: the copy again, at the new angle
      const ids = await rotatedCopies(last.src, last.center, last.n, nums[0], 1);
      if (ids) remember({ ...last, ids, angle: nums[0] });
    } else if (last.t === "rotate") {
      await run({ cmd: "rotate", ids: last.ids, center: arr(last.center), axis: arr(last.n), angle: nums[0] });
      remember({ ...last, angle: nums[0] });
    } else if (last.t === "scale") {
      await run({ cmd: "scale", ids: last.ids, center: arr(last.center), factor: scaleFactor(again!) });
    }
  }

  props.api.current = {
    applyTyped,
    grabCopy: (ids: number[]) => {
      st.current.pendingGrab = ids;
      if (live.current.tool === "move") {
        cancel();
        startGrab();
      }
    },
    pickSolids: (op: string, label: string) => {
      cancel();
      st.current.solidPick = { op, label, first: null };
      live.current.onToast(`${label}: click the first solid${op === "subtract" || op === "trim" ? " (the one that cuts)" : ""}, then the second`);
    },
    cancelOp: () => {
      if (st.current.op) cancel();
    },
    fit: () => fit(),
    fitSoon: () => void (st.current.fitNext = true),
    /** the box round what `sel` picks (world metres), or null when it has no geometry: the Model panel's Transform */
    selectionBox: (sel: Sel) => {
      // asked while the first scene is being drawn: this window doesn't have it yet
      if (!live.current.scene) return null;
      const pos = trianglesOf(ownersOf(sel));
      // picked edges count by their ends (a line, a ring of edges: no faces of their own)
      if (sel.edges.length) {
        const s = sceneNow();
        const want = new Set(sel.edges);
        const ids = s.edgeIds ?? [];
        for (let k = 0; k < ids.length; k++) if (want.has(ids[k])) for (let j = 0; j < 6; j++) pos.push(s.edges[k * 6 + j]);
      }
      if (!pos.length) return null;
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) (min[k] = Math.min(min[k], pos[i + k])), (max[k] = Math.max(max[k], pos[i + k]));
      return { min: min as Vec3, max: max as Vec3 };
    },
    fitBox: (lo, hi) => {
      st.current.fitNext = false;
      st.current.fitted = true;
      fitTo(new THREE.Box3(V(lo), V(hi)));
    },
    view,
    camera,
    playRig: () => {
      const T = t.current;
      if (!T || T.camera !== T.persp) return null;
      nav.current.hold.release();
      return { camera: T.persp, controls: T.controls, el: T.renderer.domElement, groundZ: () => T.groundZ };
    },
    goTo,
    clearSection: () => void live.current.run({ cmd: "section_off" }),
    setSection: (origin: Vec3, normal: Vec3) => {
      // a scene's cut: the same plane if there is one, else a new one
      const s = live.current.scene;
      const n = V(normal).normalize();
      const same = s?.sections?.find((x) => V(x.normal).normalize().distanceTo(n) < 1e-6 && Math.abs(V(x.origin).sub(V(origin)).dot(n)) < 1e-6);
      void live.current.run(same ? { cmd: "section_edit", id: same.id, active: true, exclusive: true } : { cmd: "section_plane", origin, normal: [n.x, n.y, n.z] });
    },
    sectionPlane: () => {
      const p = st.current.section;
      if (!p) return null;
      const o = p.coplanarPoint(new THREE.Vector3());
      return { origin: [o.x, o.y, o.z], normal: [p.normal.x, p.normal.y, p.normal.z] };
    },
    editCage: (id: number) => enterCage(id),
    editCurve: (edge: number) => enterCurve(edge),
    toClient: (p: Vec3) => {
      const T = t.current!;
      const r = rect();
      const q = V(p).project(T.camera);
      return q.z > 1 || !Number.isFinite(q.x) ? null : ([r.left + ((q.x + 1) / 2) * r.width, r.top + ((1 - q.y) / 2) * r.height] as [number, number]);
    },
    rayAt: (clientX: number, clientY: number) => {
      const o = ray({ clientX, clientY });
      return { origin: [o.origin.x, o.origin.y, o.origin.z] as Vec3, dir: [o.direction.x, o.direction.y, o.direction.z] as Vec3 };
    },
    navigate,
    cameraHost,
    watchCamera: (cb: () => void) => {
      const c = t.current!.controls;
      c.addEventListener("change", cb);
      return () => c.removeEventListener("change", cb);
    },
    previousView: () => stepView(-1),
    setCamera,
    setSun,
    captureFrame,
    pictureOf: (sel, w0, h0) => {
      const T = t.current;
      if (!T || !live.current.scene) return null;
      // a big model's picture is not made: it would freeze the page each time (picturecost.ts)
      const size = pictureSize(live.current.scene.positions.length / 9, w0, h0);
      if (!size) return null;
      const [w, h] = size;
      const owners = sel && ownersOf(sel);
      const b = modelBox(owners?.size ? owners : undefined);
      const c = b.getCenter(new THREE.Vector3());
      // the narrow side of the picture has to hold it too
      const fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(T.persp.fov) / 2) * Math.min(1, w / h)));
      const dist = fitDistance(fitRadius(b.getSize(new THREE.Vector3())), fov) * 0.82;
      const dir = T.camera.position.clone().sub(T.controls.target).normalize();
      const was = { camera: T.camera, object: T.controls.object, at: T.persp.position.clone(), turn: T.persp.quaternion.clone(), target: T.controls.target.clone() };
      try {
        T.camera = T.persp;
        T.controls.object = T.persp;
        T.controls.target.copy(c);
        T.persp.position.copy(c).addScaledVector(dir, dist);
        T.persp.lookAt(c);
        syncPerspectiveNear(dist);
        return captureFrame(w, h);
      } finally {
        T.camera = was.camera;
        T.controls.object = was.object;
        T.controls.target.copy(was.target);
        T.persp.position.copy(was.at);
        T.persp.quaternion.copy(was.turn);
        syncPerspectiveNear(was.at.distanceTo(was.target));
      }
    },
    liveStats: () => {
      const L = liveRef.current;
      const ls = live.current.styles;
      if (!ls.live) return null;
      const q = effectiveQuality(qualityOf(ls), L.tris);
      return { on: true, quality: q, samples: L.rig?.samples ?? 0, total: LIVE_PRESETS[q].samples, frameMs: L.gov.avg, scale: L.gov.scale, triangles: L.tris, moving: L.moving } satisfies LiveStats;
    },
    liveShot: () => {
      const T = t.current;
      if (!T || !live.current.styles.live) return null;
      // read the canvas in the same task as the draw: it is cleared once the page has been shown
      const L = liveRef.current;
      if (L.rig && L.rig.samples > 0) L.rig.present();
      else T.renderer.render(T.world, T.camera);
      return T.renderer.domElement.toDataURL("image/png");
    },
    nextView: () => stepView(1),
    exitCage: () => exitCage(),
    inCage: () => cageEd.current != null || curveEd.current != null,
    planCut: (height: number) => {
      // a new plan waits for the top view; changing the height of one being looked at keeps watching
      if (planWatch.current?.phase !== "on") planWatch.current = { phase: "armed", at: performance.now() };
      // keep what's below: normal points down, plane at z = height (one "Floor plan" plane, reused)
      const plan = live.current.scene?.sections?.find((x) => x.name === "Floor plan");
      const at = { origin: [0, 0, height], normal: [0, 0, -1] };
      void live.current.run(plan ? { cmd: "section_edit", id: plan.id, ...at, active: true, exclusive: true } : { cmd: "section_plane", name: "Floor plan", ...at });
    },
    moveSection: (by: number) => {
      const p = st.current.section;
      if (!p) return;
      // normal points into what's kept; moving "by" along it
      p.constant -= by;
      buildModel();
      live.current.onSection(true);
      const id = live.current.scene?.activeSection;
      if (id != null) {
        const o = p.coplanarPoint(new THREE.Vector3());
        secKey.current = ""; // let the scene's answer settle it
        void live.current.run({ cmd: "section_edit", id, origin: [o.x, o.y, o.z] });
      }
    },
  };

  // ---------------------------------------------------------------- commits
  async function commitLine(p: THREE.Vector3) {
    const op = st.current.op;
    if (op?.t !== "line" || p.distanceTo(op.p0) < 1e-6) return;
    const r = await run({ cmd: "line", points: [arr(op.p0), arr(p)] });
    const closed = p.distanceTo(op.start) < 1e-6 || ((r.faces as unknown[]) ?? []).length > 0;
    st.current.lock = null;
    if (!r.ok || closed) {
      st.current.op = null;
      clearPreview();
    } else st.current.op = { t: "line", p0: p.clone(), start: op.start, cur: p.clone() };
  }

  function rectCorners(r: Extract<Op, { t: "rect" }>): THREE.Vector3[] {
    return [r.p0.clone(), r.p0.clone().addScaledVector(r.u, r.a), r.p0.clone().addScaledVector(r.u, r.a).addScaledVector(r.v, r.b), r.p0.clone().addScaledVector(r.v, r.b)];
  }

  async function commitRect() {
    const op = st.current.op;
    if (op?.t !== "rect" || Math.abs(op.a) < MIN_LEN || Math.abs(op.b) < MIN_LEN) return;
    st.current.op = null;
    clearPreview();
    await run({ cmd: "polygon", points: rectCorners(op).map(arr) });
  }

  async function commitCircle() {
    const op = st.current.op;
    if (op?.t !== "circle" || op.r < MIN_LEN) return;
    st.current.op = null;
    clearPreview();
    await run({ cmd: "circle", center: arr(op.c), radius: r6(op.r), normal: arr(op.n), segments: op.seg });
  }

  /** Ring / Torus typed: the ring radius (then the tube radius, together or next); the tube radius, once the ring has one */
  async function typeTorus(op: Extract<Op, { t: "torus" }>, lens: number[]) {
    if (!lens.length) return;
    if (op.minor == null) {
      op.major = Math.abs(lens[0]);
      if (op.major < MIN_LEN) return;
      if (lens.length < 2) {
        op.minor = 0;
        return live.current.onToast(tl("vp.torusTubeNext"));
      }
      op.minor = Math.abs(lens[1]);
    } else {
      op.minor = Math.abs(lens[0]);
    }
    await commitTorus();
  }

  async function commitTorus() {
    const op = st.current.op;
    if (op?.t !== "torus" || op.minor == null || op.major < MIN_LEN || op.minor < MIN_LEN) return;
    if (op.minor >= op.major) return live.current.onToast(tl("vp.torusTubeTooBig"), true);
    st.current.op = null;
    clearPreview();
    await run(torusCommand({ c: arr(op.c), n: arr(op.n), major: r6(op.major), minor: r6(op.minor) }, live.current.build));
  }

  /** center Arc / Pie: the arc from the start, swung `ang` about the center */
  async function commitCarc() {
    const op = st.current.op;
    if (op?.t !== "carc" || !op.a || Math.abs(op.ang) < 1e-4) return;
    st.current.op = null;
    clearPreview();
    const r = op.a.distanceTo(op.c);
    const u = op.a.clone().sub(op.c).normalize();
    const v = op.n.clone().cross(u);
    const b = op.c.clone().addScaledVector(u, Math.cos(op.ang) * r).addScaledVector(v, Math.sin(op.ang) * r);
    const bulge = -Math.sign(op.ang) * r * (1 - Math.cos(op.ang / 2));
    await run({ cmd: "arc", start: arr(op.a), end: arr(b), bulge: r4(bulge), normal: arr(op.n) });
    // a pie closes back through the center into a face
    if (op.pie) await run({ cmd: "line", points: [arr(b), arr(op.c), arr(op.a)] });
  }

  async function commitArc3(end: THREE.Vector3) {
    const op = st.current.op;
    if (op?.t !== "arc3" || !op.m) return;
    const n = circleThrough(op.a, op.m, end)?.n;
    if (!n) return;
    if (n.dot(op.n) < 0) n.negate();
    const bulge = bulgeThrough(op.a, op.m, end, n);
    if (bulge == null) return;
    st.current.op = null;
    clearPreview();
    await run({ cmd: "arc", start: arr(op.a), end: arr(end), bulge: r4(bulge), normal: arr(n) });
  }

  async function commitRrect() {
    const op = st.current.op;
    if (op?.t !== "rrect" || !op.b || op.h.length() < 1e-4) return;
    st.current.op = null;
    clearPreview();
    await run({ cmd: "polygon", points: [op.a, op.b, op.b.clone().add(op.h), op.a.clone().add(op.h)].map(arr) });
  }

  /** The brush radius in use: the setting, or one worked out from the size of the model. */
  function brushRadius(): number {
    const L = live.current;
    return effectiveRadius(L.vpaint ?? DEFAULT_VPAINT, L.scene ? sceneDiagonal(L.scene) : 0);
  }

  /** Vertex Paint: the whole stroke goes as one command, so it is one undo step. */
  async function commitVPaint() {
    const op = st.current.op;
    if (op?.t !== "vpaint") return;
    st.current.op = null;
    clearPreview();
    const L = live.current;
    const cmd = strokeCommand({ targets: op.targets, points: op.pts, color: L.color, radius: op.radius, settings: L.vpaint ?? DEFAULT_VPAINT, erase: op.erase });
    if (cmd) await run(cmd);
  }

  /** The brush radius for Texture Paint (metres on the model). */
  function tpRadius(): number {
    const L = live.current;
    return effectiveRadius({ radius: (L.tpaint ?? DEFAULT_TPAINT).radius, strength: 1, falloff: "smooth" }, L.scene ? sceneDiagonal(L.scene) : 0);
  }

  /** The material a picked triangle wears, if it has a picture. */
  function tpMaterial(h: Pick): { name: string; tri: number } | null {
    const s = live.current.scene;
    if (!s?.triTex) return null;
    const tri = h.tri != null && h.tri < s.triTex.length ? h.tri : s.triFace.indexOf(h.owner);
    if (tri < 0 || s.triTex[tri] < 0) return null;
    return { name: s.textures[s.triTex[tri]], tri };
  }

  /** Put the preview picture on the meshes that wear the material, and remember what they wore. */
  function tpShow(run: TPaintRun, name: string) {
    const T = t.current;
    if (!T || !run.tex) return;
    T.model.traverse((o) => {
      if (o.userData.texName !== name) return;
      const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial;
      run.swapped.push({ m, map: m.map });
      m.map = run.tex;
      m.needsUpdate = true;
    });
  }

  /** Give the meshes their own pictures back (a cancelled stroke). */
  function tpRestore(run: TPaintRun) {
    cancelAnimationFrame(run.frame);
    for (const s of run.swapped) {
      s.m.map = s.map;
      s.m.needsUpdate = true;
    }
    run.swapped = [];
    run.tex?.dispose();
  }

  /** Draw what the stroke has added since the last frame (at most once a frame). */
  function tpFlush(run: TPaintRun) {
    if (run.frame) return;
    run.frame = requestAnimationFrame(() => {
      run.frame = 0;
      const p = run.painter;
      const d = p?.takeDirty();
      if (!p || !d || !run.canvas || !run.tex) return;
      run.canvas.getContext("2d")!.putImageData(new ImageData(p.cur, p.w, p.h), 0, 0, d[0], d[1], d[2], d[3]);
      run.tex.needsUpdate = true;
    });
  }

  /** Texture Paint: the stroke goes as one command, so it is one undo step. */
  async function commitTPaint() {
    const op = st.current.op;
    if (op?.t !== "tpaint") return;
    st.current.op = null;
    clearPreview();
    const L = live.current;
    const ok = await op.run.ready;
    const cmd = ok ? stroke3DCommand({ material: op.mat, points: op.pts, radius: op.radius, color: L.color, settings: L.tpaint ?? DEFAULT_TPAINT, erase: op.erase }) : null;
    if (!cmd) return void tpRestore(op.run);
    const m = L.scene?.materials.find((x) => x.name === op.mat);
    cancelAnimationFrame(op.run.frame);
    op.run.frame = 0;
    if (op.run.painter && op.run.canvas && op.run.tex) {
      const p = op.run.painter;
      op.run.canvas.getContext("2d")!.putImageData(new ImageData(p.cur, p.w, p.h), 0, 0);
      op.run.tex.needsUpdate = true;
      if (m?.texture) adoptPainted(op.mat, m.texture.data, op.run.tex);
    }
    const r = await run(cmd);
    if (!r.ok || r.texels === 0) {
      forgetPainted(op.mat);
      tpRestore(op.run);
    }
  }

  async function commitFree() {
    const op = st.current.op;
    if (op?.t !== "free") return;
    st.current.op = null;
    clearPreview();
    const pts = op.pts;
    if (pts.length < 2) return;
    // ending near the start closes it (and makes a face)
    const s0 = toScreen2(pts[0]);
    const s1 = toScreen2(pts[pts.length - 1]);
    const closed = pts.length > 3 && Math.hypot(s0.x - s1.x, s0.y - s1.y) < 14;
    // closed: one face straight away (the line tool's loop search stops at 14 edges)
    if (closed) await run({ cmd: "polygon", points: pts.slice(0, -1).map(arr) });
    else await run({ cmd: "line", points: pts.map(arr) });
  }

  async function commitArc() {
    const op = st.current.op;
    if (op?.t !== "arc" || !op.b) return;
    st.current.op = null;
    clearPreview();
    await run({ cmd: "arc", start: arr(op.a), end: arr(op.b), bulge: r4(op.bulge), normal: arr(op.n) });
  }

  async function commitPush() {
    const op = st.current.op;
    if (op?.t !== "push") return;
    st.current.op = null;
    clearPreview();
    if (Math.abs(op.d) < MIN_LEN) return;
    const d = r6(op.d);
    if (op.faces) {
      // Option (several faces picked): joint push/pull, along joined normals so the seams stay joined
      if (op.joint) {
        const r = await run({ cmd: "joint_pushpull", faces: op.faces, distance: d });
        if (r.ok) live.current.onToast(tl("joint.done").replace("{n}", () => String(op.faces!.length)).replace("{d}", () => fmt(d)));
      } else await run({ cmd: "extrude_faces", faces: op.faces, distance: d, mode: op.individual ? "individual" : "region" });
      return;
    }
    if (op.keep && d > 0) {
      // Option/Ctrl (SketchUp): the starting face stays, as a ring of edges round the sides, and a new face is pulled
      // out from it. One undo step: the pull, then the old outline drawn back where it was.
      const opened = await run({ cmd: "begin_batch" });
      const b = opened && opened.ok !== false ? opened : null;
      let r: Reply = { ok: false };
      try {
        r = await run({ cmd: "pushpull", face: op.face.id, distance: d });
        if (r.ok) {
          const o = op.face.outer;
          for (let i = 0; i < o.length; i++) await run({ cmd: "line", points: [o[i], o[(i + 1) % o.length]] });
        }
      } finally {
        // always closed, or Undo and saving stay off
        if (b) await run(typeof b.batch === "number" ? { cmd: "end_batch", id: b.batch } : { cmd: "end_batch" });
      }
      if (r.ok) remember({ t: "push", face: op.face.id, d });
      return;
    }
    const r = await run({ cmd: "pushpull", face: op.face.id, distance: d });
    if (r.ok) remember({ t: "push", face: op.face.id, d });
  }

  async function commitWallPull() {
    const op = st.current.op;
    if (op?.t !== "wallpull") return;
    st.current.op = null;
    st.current.wall = null;
    clearPreview();
    live.current.onMeasure("", "");
    if (Math.abs(op.d) < MIN_LEN) return;
    await run({ cmd: "wall_pull", face: op.face, by: r6(op.d) });
  }

  /** The dragged room: its wall lines, its inside, and its size and area (or why it can't go there). */
  function drawRoomPreview(op: Extract<Op, { t: "room" }>) {
    const T = t.current;
    if (!T) return;
    T.preview.children.forEach((c) => (c as THREE.Mesh).geometry?.dispose());
    T.preview.clear();
    const th = live.current.build.wallThickness;
    const p = op.preview;
    const bad = !!p && !p.ok;
    const r = p?.ok && p.rect ? p.rect : [Math.min(op.a.x, op.b.x), Math.min(op.a.y, op.b.y), Math.max(op.a.x, op.b.x), Math.max(op.a.y, op.b.y)];
    const ins = p?.ok && p.inside ? p.inside : [r[0] + th / 2, r[1] + th / 2, r[2] - th / 2, r[3] - th / 2];
    const z = 0.01;
    const color = bad ? 0xd64545 : ACCENT;
    const rectLoop: [number, number][] = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
    // a combine / subtract shows its result: the new outline and its floor (an L, a notch...), not the dragged box
    const result = p?.ok && p.target && p.mode && p.mode !== "new";
    const loop = p?.ok && p.centre_outline ? p.centre_outline : rectLoop;
    T.preview.add(polyline(loop.map(([x, y]) => new THREE.Vector3(x, y, z)), color, true));
    if (result) T.preview.add(polyline(rectLoop.map(([x, y]) => new THREE.Vector3(x, y, z + 0.005)), color, true, true));
    const q = (x: number, y: number) => [x, y, z];
    const fill: Rect[] = p?.ok && p.outline ? fillRects(p.outline) : ins[2] > ins[0] && ins[3] > ins[1] ? [[ins[0], ins[1], ins[2], ins[3]]] : [];
    for (const c of fill) T.preview.add(overlayMesh([...q(c[0], c[1]), ...q(c[2], c[1]), ...q(c[2], c[3]), ...q(c[0], c[1]), ...q(c[2], c[3]), ...q(c[0], c[3])], bad ? 0.35 : 0.25, color));
    const w = Math.max(0, ins[2] - ins[0]);
    const d = Math.max(0, ins[3] - ins[1]);
    const lp = p?.ok && p.label ? p.label : [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2];
    const mid = new THREE.Vector3(lp[0], lp[1], z);
    const loc = localeRef.current;
    if (result && p?.target) {
      const text = `${modeLabel(p.mode as RoomMode, p.target.name, translate(loc, roomModeKey(p.mode as RoomMode)))} · ${areaText(p.area ?? 0, units)}`;
      setLive([{ p: mid, text }]);
      live.current.onMeasure(tl("build.room"), `${text}. ${translate(loc, p.mode === "subtract" ? "room.hint.subtract" : "room.hint.combine")}`);
      return;
    }
    setLive([{ p: mid, text: dragLabel(w, d, units) }]);
    if (bad) live.current.onMeasure(tl("vp.m.cantRoom"), p?.error ?? "");
    else if (p?.shared?.length) live.current.onMeasure(tl("build.room"), `${dragLabel(w, d, units)}, ${tl("vp.m.sharesWall").replace("{names}", () => String(p.shared!.map((s) => s.name ?? tl("vp.m.aRoom")).filter((x, i, a) => a.indexOf(x) === i).join(", ")))}`);
    else live.current.onMeasure(tl("build.room"), `${dragLabel(w, d, units)}. ${translate(loc, "room.hint.over")}`);
  }

  /** The ground point under the mouse, snapped to the room grid (0.1 m, or 6 in). */
  /** A Room tool corner under the pointer: on a corner already there, in line with one, or on the grid. */
  function roomPoint(e: { clientX: number; clientY: number }): RoomSnap | null {
    const q = ray(e).intersectPlane(new THREE.Plane(UP, 0), new THREE.Vector3());
    if (!q) return null;
    const s = live.current.scene;
    // rooms are drawn along their walls' centre lines: those corners are what a new room lines up with (a wall's
    // faces are half a thickness either side, and a room snapped to them would sit off its neighbour)
    const rooms = st.current.rooms;
    const centre = rooms.flatMap((r) => r.centre_outline);
    const t = Math.max(0, ...rooms.map((r) => r.thickness));
    const other = (s ? groundCorners(s.edges) : []).filter((c) => !centre.some((k) => Math.abs(k[0] - c[0]) <= t && Math.abs(k[1] - c[1]) <= t));
    return snapRoomPoint(q, [...centre, ...other], (x, y) => toScreen2(new THREE.Vector3(x, y, 0)), gridStep(units));
  }
  function groundCorner(e: { clientX: number; clientY: number }): THREE.Vector3 | null {
    const p = roomPoint(e);
    return p ? new THREE.Vector3(p.x, p.y, 0) : null;
  }

  async function commitRoom() {
    const op = st.current.op;
    if (op?.t !== "room") return;
    st.current.op = null;
    clearPreview();
    live.current.onMeasure("", "");
    if (Math.abs(op.b.x - op.a.x) < 1e-6 && Math.abs(op.b.y - op.a.y) < 1e-6) return;
    const b = live.current.build;
    const r = await run({ cmd: "room_rect", from: arr(op.a), to: arr(op.b), thickness: b.wallThickness, height: b.wallHeight, mode: roomMode(op.alt) });
    const gone = r.ok ? Number((r as unknown as { removed_openings?: number }).removed_openings ?? 0) : 0;
    if (gone > 0) live.current.onToast(translate(localeRef.current, "room.openings_removed").replace("{n}", () => String(String(gone))), false);
  }

  /** A click on a wall in Room mode: a door or a window there (the same command the Place tool sends). */
  async function placeOpening(plan: WallPlan, point: THREE.Vector3) {
    const f = faceById(plan.face);
    if (!f) return;
    const n = V(plan.normal);
    const base = Math.min(...f.outer.map((q) => q[2]));
    const w = n.dot(V(f.outer[0]));
    const kind = live.current.build.roomOpening;
    const at = point.clone().addScaledVector(n, w - n.dot(point)); // onto the wall's face
    // a window (1.5 m tall) must fit under the wall's top: one poking through it would leave a gap in the wall
    const top = Math.max(...f.outer.map((q) => q[2]));
    const hi = Math.max(Math.min(base + 1.6, top - 1.6), base + 0.05);
    at.z = kind === "door" ? base : Math.min(Math.max(point.z, Math.min(base + 0.6, hi)), hi);
    if (kind === "window" && Math.abs(point.z - base) < 0.05) at.z = base + 1.0;
    const rot = THREE.MathUtils.radToDeg(Math.atan2(n.y, n.x)) + 90;
    const r = await run({ cmd: "insert", asset: kind, at: arr(at), rotate: r4(rot), host: plan.face });
    const op = r.ok ? (r.opening as { error?: string } | null | undefined) : null;
    if (op?.error) live.current.onToast(tl("vp.placedNoOpening").replace("{error}", () => String(op.error)), true);
  }

  /** Knife: cut along the points clicked; `through` also cuts every face behind, along the view */
  async function commitKnife(through: boolean) {
    const op = st.current.op;
    if (op?.t !== "knife") return;
    st.current.op = null;
    clearPreview();
    if (op.pts.length < 2) return;
    const dir = t.current ? t.current.camera.getWorldDirection(new THREE.Vector3()) : null;
    await run({ cmd: "knife", points: op.pts.map(arr), ...(through ? { through: true, ...(dir ? { direction: arr(dir) } : {}) } : {}) });
  }

  async function commitInset(depth = 0) {
    const op = st.current.op;
    if (op?.t !== "inset") return;
    st.current.op = null;
    clearPreview();
    if (op.d >= MIN_LEN) await run({ cmd: "inset", faces: op.faces, distance: r6(op.d), ...(depth ? { depth: r6(depth) } : {}), ...(op.individual ? { individual: true } : {}) });
  }

  async function commitOffset() {
    const op = st.current.op;
    if (op?.t !== "offset") return;
    st.current.op = null;
    clearPreview();
    if (Math.abs(op.d) >= MIN_LEN) await run({ cmd: "offset", face: op.face.id, distance: r6(op.d) });
  }

  async function commitMove() {
    const op = st.current.op;
    if (op?.t !== "move") return;
    st.current.op = null;
    if (op.delta.length() < 1e-6) return clearPreview();
    // a typed distance: the ghost goes there too
    if (!op.vertex) ghost(new THREE.Matrix4().makeTranslation(op.delta));
    const r = await runSettling({ cmd: op.copy ? "duplicate" : "move", ids: op.copy ? copyable(op.ids) : op.ids, by: arr(op.delta) });
    if (r.ok) {
      remember({ t: "move", ids: op.ids, by: op.delta.clone(), copy: op.copy });
      if (op.copy) live.current.onToast(tl("vp.copiedHint"));
    }
  }

  async function commitRotate() {
    const op = st.current.op;
    if (op?.t !== "rotate" || !op.ref) return;
    st.current.op = null;
    st.current.lock = null; // the axis lock was for this turn only (#818)
    if (live.current.tool === "protractor" || op.copy) clearPreview();
    if (live.current.tool === "protractor") {
      // an angled guide line through the center
      const dir = op.ref.clone().sub(op.center).normalize().applyAxisAngle(op.n, THREE.MathUtils.degToRad(op.angle));
      await run({ cmd: "guide", point: arr(op.center), direction: arr(dir) });
      return;
    }
    if (op.copy) {
      // Option / Ctrl: rotate a copy, leave the original (one undo step); "x5" right after makes a radial array
      const ids = await rotatedCopies(op.ids, op.center, op.n, op.angle, 1);
      if (ids) {
        remember({ t: "rotate", ids, center: op.center, n: op.n, angle: op.angle, src: op.ids });
        live.current.onToast("Copied. Type x5 for five copies round the centre, or /5 to fill the angle with five.");
      }
      return;
    }
    const ids = op.ids;
    ghost(about(op.center, new THREE.Matrix4().makeRotationAxis(op.n, THREE.MathUtils.degToRad(op.angle))));
    const r = await runSettling({ cmd: "rotate", ids, center: arr(op.center), axis: arr(op.n), angle: r4(op.angle) });
    if (r.ok) remember({ t: "rotate", ids, center: op.center, n: op.n, angle: op.angle });
  }

  /** what a copy is made of: a face's edges come with it, so with faces, groups or components picked the edges
   *  are left out (the engine copies faces, groups and components; a selection by double- or triple-click has edges) */
  function copyable(ids: number[]): number[] {
    const s = live.current.scene && sceneNow();
    if (!s) return ids;
    const edges = new Set(s.edgeList.map((e) => e.id));
    const solid = ids.filter((i) => !edges.has(i) || s.faces.some((f) => f.id === i) || s.groups.some((g) => g.id === i) || s.instances.some((x) => x.id === i));
    return solid.length ? solid : ids;
  }

  /** What a tool just did, to repeat or retype: remembered with the model's revision just after it (see `lastAt`) */
  function remember(l: Last) {
    st.current.last = l;
    st.current.lastAt = modelRevision();
  }

  /** `count` copies of `src`, the k-th turned k × `step` degrees about `center`, in one undo step; their ids */
  async function rotatedCopies(src: number[], center: THREE.Vector3, n: THREE.Vector3, step: number, count: number): Promise<number[] | null> {
    count = Math.min(Math.max(1, Math.floor(count)), MAX_ARRAY_COPIES);
    // one engine step (one undo step): the engine makes the copies, the k-th turned k × step
    const r = await run({ cmd: "rotate", ids: copyable(src), center: arr(center), axis: arr(n), angle: r4(step), copies: count });
    return r.ok ? ((r.ids as number[]) ?? []) : null;
  }

  async function commitScale() {
    const op = st.current.op;
    if (op?.t !== "scale") return;
    st.current.op = null;
    if (op.factor.every((f) => Math.abs(f - 1) < 1e-4) || op.factor.includes(0)) {
      clearPreview();
      return drawGrips();
    }
    ghost(about(op.center, new THREE.Matrix4().makeScale(...op.factor)));
    const r = await runSettling({ cmd: "scale", ids: op.ids, center: arr(op.center), factor: scaleFactor(op.factor) });
    if (r.ok) remember({ t: "scale", ids: op.ids, center: op.center, axes: op.axes, size: arr(op.box.getSize(new THREE.Vector3())) as Triple });
    else drawGrips();
  }
  /** one number when every way is scaled alike, else one for each axis */
  function scaleFactor(f: Triple): number | number[] {
    return f[0] === f[1] && f[1] === f[2] ? r6(f[0]) : f.map(r6);
  }
  /** `m`, done about the point `c` instead of the origin */
  function about(c: THREE.Vector3, m: THREE.Matrix4): THREE.Matrix4 {
    return new THREE.Matrix4().makeTranslation(c).multiply(m).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
  }

  async function commitWall(closed: boolean) {
    const op = st.current.op;
    if (op?.t !== "wall") return;
    st.current.op = null;
    clearPreview();
    if (op.pts.length < 2) return;
    const b = live.current.build;
    await run({ cmd: "wall", points: op.pts.map(arr), thickness: b.wallThickness, height: b.wallHeight, closed });
  }

  /** Curve: send the clicked points to the engine's `spline` command (one undo step). */
  async function commitSpline(closed: boolean) {
    const op = st.current.op;
    if (op?.t !== "spline") return;
    st.current.op = null;
    st.current.lock = null;
    clearPreview();
    live.current.onMeasure("", "");
    if (op.pts.length < 2 || (closed && op.pts.length < 3)) return;
    await run({ cmd: "spline", points: op.pts.map(arr), closed, segments: st.current.segs.spline });
  }

  /** Is the pointer on the first point of the curve in progress (so a click there closes it)? */
  function nearSplineStart(e: { clientX: number; clientY: number }, op: Extract<Op, { t: "spline" }>) {
    if (op.pts.length < 3) return false;
    const r = rect();
    const q = toScreen2(op.pts[0]);
    return Math.hypot(q.x - (e.clientX - r.left), q.y - (e.clientY - r.top)) < 12;
  }

  async function commitTape(p: THREE.Vector3) {
    const op = st.current.op;
    if (op?.t !== "tape") return;
    st.current.op = null;
    clearPreview();
    if (op.along) await run({ cmd: "guide", point: arr(p), direction: arr(op.along) });
    else if (p.distanceTo(op.p0) > 1e-4) await run({ cmd: "guide", point: arr(p) });
    live.current.onMeasure(tl("vp.m.length"), fmt(p.distanceTo(op.p0)));
    if (p.distanceTo(op.p0) > 1e-4) remember({ t: "tape", d: p.distanceTo(op.p0) });
  }

  /** A see-through copy of the selection under a transform (move/rotate/scale preview). */
  // Made once for each selection and only placed again as the pointer moves: finding its triangles goes over the whole
  // model, which at every move made a drag in a big model trail behind the pointer.
  const ghostKept = useRef<{ scene: Scene; sel: Sel; group: THREE.Group } | null>(null);
  function ghost(m: THREE.Matrix4) {
    const T = t.current!;
    const sel = selNow();
    const scene = sceneNow();
    let kept = ghostKept.current;
    if (!kept || kept.scene !== scene || kept.sel !== sel) {
      if (kept) freeGroup(kept.group);
      const group = new THREE.Group();
      group.matrixAutoUpdate = false;
      const pos = trianglesOf(ownersOf(sel));
      if (pos.length) group.add(overlayMesh(pos, 0.3));
      const sl = selectionLines(sel);
      if (sl.length) group.add(lines(sl, ACCENT, false));
      kept = ghostKept.current = { scene, sel, group };
    }
    kept.group.matrix.copy(m);
    kept.group.matrixWorldNeedsUpdate = true;
    T.preview.add(kept.group);
  }

  function freeGroup(g: THREE.Object3D) {
    g.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose();
    });
    g.removeFromParent();
  }

  /** Run what a drag ended with, its ghost staying where it was let go until the model is drawn with the change
   *  (taken away at once, the part was back in its old place until the engine answered, then jumped). */
  async function runSettling(cmd: Record<string, unknown>): Promise<Reply> {
    const T = t.current;
    const g = ghostKept.current?.group;
    if (T && g && g.parent === T.preview) {
      settled();
      T.settling.add(g); // (out of the preview: a pointer move clears that)
      ghostKept.current = null;
    }
    clearPreview();
    try {
      const r = await run(cmd);
      if (!r.ok) settled();
      return r;
    } catch (e) {
      settled();
      throw e;
    }
  }
  function settled() {
    const T = t.current;
    if (T) for (const g of [...T.settling.children]) freeGroup(g);
  }

  // ---- Scale's handles ------------------------------------------------------
  const gripBox = useRef<{ scene: Scene; sel: Sel; box: THREE.Box3; grips: Grip[] } | null>(null);
  /** the box round what is selected, and its grips (worked out once for each selection) */
  function scaleGrips() {
    const scene = sceneNow();
    const sel = selNow();
    let g = gripBox.current;
    if (!g || g.scene !== scene || g.sel !== sel) {
      const box = new THREE.Box3();
      const at = new THREE.Vector3();
      for (const list of [trianglesOf(ownersOf(sel)), selectionLines(sel)]) for (let i = 0; i + 2 < list.length; i += 3) box.expandByPoint(at.set(list[i], list[i + 1], list[i + 2]));
      g = gripBox.current = { scene, sel, box, grips: gripsOf(box) };
    }
    return g;
  }
  function gripDots(at: THREE.Vector3[], color: number, size: number): THREE.Object3D[] {
    // a dark square under each, so they show on any colour
    return ([[0x1d1e24, size + 3], [color, size]] as const).map(([c, px], i) => {
      const dots = new THREE.Points(new THREE.BufferGeometry().setFromPoints(at), new THREE.PointsMaterial({ color: c, size: px, sizeAttenuation: false, depthTest: false, depthWrite: false, transparent: true }));
      dots.renderOrder = 20 + i;
      return dots;
    });
  }
  function boxLines(box: THREE.Box3, m?: THREE.Matrix4): THREE.Object3D {
    const { min, max } = box;
    const c = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z));
    if (m) c.forEach((q) => q.applyMatrix4(m));
    return lines([0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7].flatMap((i) => arr(c[i])), SCALE_GREEN, false);
  }
  function drawGrips() {
    const T = t.current;
    if (!T) return;
    for (const g of [...T.grips.children]) freeGroup(g);
    if (live.current.tool !== "scale" || !live.current.scene || st.current.op || T.settling.children.length || !selIds(selNow()).length) return;
    const { box, grips } = scaleGrips();
    if (!grips.length) return;
    const hot = st.current.hoverGrip;
    T.grips.add(boxLines(box), ...gripDots(grips.filter((g) => g !== hot).map((g) => g.at), SCALE_GREEN, 8));
    // the one a press would pull, and what would stay put
    if (hot && grips.includes(hot)) T.grips.add(...gripDots([hot.at, anchorOf(hot, box)], WARN_RED, 10));
  }
  /** the grip under the pointer: the nearest on screen, and of ones on top of each other the one in front */
  function gripUnder(e: { clientX: number; clientY: number; pointerType?: string }): Grip | null {
    if (!selIds(selNow()).length) return null;
    const T = t.current!;
    const r = rect();
    const reach = e.pointerType === "touch" ? 24 : 12;
    const near = scaleGrips()
      .grips.map((grip) => {
        const q = grip.at.clone().project(T.camera);
        return { grip, z: q.z, d: Math.hypot(r.left + (q.x * 0.5 + 0.5) * r.width - e.clientX, r.top + (-q.y * 0.5 + 0.5) * r.height - e.clientY) };
      })
      .filter((x) => x.z <= 1 && x.d < reach);
    if (!near.length) return null;
    const best = Math.min(...near.map((x) => x.d));
    return near.filter((x) => x.d < best + 3).reduce((a, b) => (b.z < a.z ? b : a)).grip;
  }

  // ---------------------------------------------------------------- input
  useEffect(() => {
    const T = t.current!;
    const el = T.renderer.domElement;
    // touch: which events belong to a two-finger camera gesture (see touchDown below)
    const gestures = new TouchGestures();
    const gestureEvents = new WeakSet<Event>();

    const moveBox = ({ e, L, E, op }: MoveArgs<"box">) => {
      op.x1 = e.clientX;
      op.y1 = e.clientY;
      if (op.before && !boxDragged(op)) return;
      // the press became a drag: what the press selected goes back, the box decides
      if (op.before && !op.dragging) {
        op.dragging = true;
        L.setSel(op.before);
      }
      setBox({ x0: op.x0 - E.rect.left, y0: op.y0 - E.rect.top, x1: op.x1 - E.rect.left, y1: op.y1 - E.rect.top });
      return;
    };
    const moveLine = ({ e, L, E, op, lock }: MoveArgs<"line" | "tape">) => {
      const sn = infer(E, e, { anchor: op.p0, lock });
      op.cur = sn.p;
      T.preview.add(polyline([op.p0, sn.p], axisColor(sn), false, op.t === "tape"));
      showSnap(sn);
      setLive([{ p: op.p0.clone().add(sn.p).multiplyScalar(0.5), text: fmt(sn.p.distanceTo(op.p0)) }]);
      L.onMeasure(tl("vp.m.length"), fmt(sn.p.distanceTo(op.p0)));
      return;
    };
    const moveDim = ({ e, L, E, op, lock }: MoveArgs<"dim">) => {
      if (!op.b) {
        const sn = infer(E, e, { anchor: op.a, lock });
        op.cur = sn.p;
        T.preview.add(polyline([op.a, sn.p], axisColor(sn)));
        showSnap(sn);
        setLive([{ p: op.a.clone().add(sn.p).multiplyScalar(0.5), text: fmt(sn.p.distanceTo(op.a)) }]);
        return;
      }
      // pull the dimension out. It lies in the plane of the face under the cursor (like On Face), or the plane an arrow
      // key locked (that axis is the plane's normal); else, as before, the plane of the measured line that faces you.
      const u = op.b.clone().sub(op.a).normalize();
      const view = new THREE.Vector3();
      T.camera.getWorldDirection(view);
      let n = u.clone().cross(view).cross(u).normalize();
      let why = "dimView";
      let plane: THREE.Vector3 | null = null;
      const face = infer(E, e, {}).face;
      const want = lock != null ? AXES[lock].clone() : face ? V(face.normal) : null;
      if (want) {
        // a plane the line leaves is tilted to contain it
        const tilted = want.clone().addScaledVector(u, -want.dot(u));
        const r = ray(e);
        if (tilted.length() > 0.05 && Math.abs(r.direction.dot(tilted.normalize())) > 0.05) {
          n = tilted;
          plane = want.normalize();
          why = lock != null ? "dimAxis" : "dimFace";
        }
      }
      const q = ray(e).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n.lengthSq() > 0.5 ? n : UP, op.a), new THREE.Vector3());
      if (!q) return;
      const d = q.clone().sub(op.a);
      op.off = d.sub(u.clone().multiplyScalar(d.dot(u)));
      op.n = plane;
      const segs = dimSegments(op.a, op.b, op.off);
      for (let i = 0; i < segs.length; i += 6) T.preview.add(polyline([V(segs.slice(i, i + 3)), V(segs.slice(i + 3, i + 6))], 0x33384d));
      const mid = op.a.clone().add(op.b).multiplyScalar(0.5).add(op.off);
      setLive([{ p: mid, text: fmt(op.a.distanceTo(op.b)) }]);
      // which plane it is in
      setHint({ ...toScreen2(mid), label: tl(`vp.hint.${why}`).replace("{axis}", () => String(lock != null ? tl(`vp.axis.${["red", "green", "blue"][lock]}`) : "")), kind: plane ? "face" : "ground" });
      L.onMeasure(tl("vp.m.dimension"), fmt(op.a.distanceTo(op.b)));
      return;
    };
    const moveWall = ({ e, L, E, op, lock }: MoveArgs<"wall">) => {
      const last = op.pts[op.pts.length - 1];
      const sn = infer(E, e, { anchor: last, lock, plane: { origin: op.pts[0], normal: UP } });
      op.cur = sn.p;
      T.preview.add(polyline([...op.pts, sn.p], ACCENT));
      if (op.pts.length > 2 && sn.p.distanceTo(op.pts[0]) < 1e-6) setHint({ ...toScreen2(sn.p), label: tl("vp.hint.closeRoom"), kind: "endpoint" });
      else showSnap(sn);
      setLive([{ p: last.clone().add(sn.p).multiplyScalar(0.5), text: fmt(sn.p.distanceTo(last)) }]);
      L.onMeasure(tl("vp.m.length"), fmt(sn.p.distanceTo(last)));
      return;
    };
    const moveKnife = ({ e, L, E, op, lock }: MoveArgs<"knife">) => {
      const last = op.pts[op.pts.length - 1];
      const sn = infer(E, e, { anchor: last, lock });
      op.cur = sn.p;
      T.preview.add(polyline([...op.pts, op.cur], 0xe0453a));
      showSnap(sn);
      L.onMeasure(tl("vp.m.distance"), fmt(last.distanceTo(op.cur)));
      return;
    };
    const moveSpline = ({ e, L, E, op, lock }: MoveArgs<"spline">) => {
      const last = op.pts[op.pts.length - 1];
      const sn = infer(E, e, { anchor: last, lock, plane: { origin: op.pts[0], normal: op.n } });
      const closing = nearSplineStart(e, op);
      op.cur = closing ? op.pts[0].clone() : sn.p;
      const through = closing ? op.pts : [...op.pts, op.cur];
      const v = (p: [number, number, number]) => new THREE.Vector3(p[0], p[1], p[2]);
      const triples = through.map((p) => [p.x, p.y, p.z] as [number, number, number]);
      // what the engine will draw, and the points it goes through
      T.preview.add(polyline(splinePoints(triples, closing, st.current.segs.spline).map(v), ACCENT));
      if (through.length > 1) T.preview.add(polyline(through, 0x8a8ea0, false, true));
      if (closing) setHint({ ...toScreen2(op.pts[0]), label: translate(localeRef.current, "spline.close"), kind: "endpoint" });
      else showSnap(sn);
      L.onMeasure(translate(localeRef.current, "spline.measure"), `${through.length} · ${st.current.segs.spline}`);
      return;
    };
    const moveStairs = ({ e, L, E, op, lock }: MoveArgs<"stairs">) => {
      const sn = infer(E, e, { anchor: op.at, lock, plane: { origin: op.at, normal: UP } });
      op.cur = sn.p;
      T.preview.add(polyline([op.at, sn.p], ACCENT));
      showSnap(sn);
      L.onMeasure(tl("vp.m.direction"), tl("vp.m.clickClimb"));
      return;
    };
    const moveText = ({ e, E, op }: MoveArgs<"text">) => {
      const sn = infer(E, e, {});
      op.cur = sn.p;
      T.preview.add(polyline([op.leader, sn.p], 0x33384d));
      setHint(null);
      return;
    };
    const moveCarc = ({ e, L, E, op }: MoveArgs<"carc">) => {
      if (!op.a) {
        const sn = infer(E, e, { anchor: op.c, plane: { origin: op.c, normal: op.n } });
        const r = sn.p.distanceTo(op.c);
        const [u, v] = basis(op.n);
        T.preview.add(polyline(Array.from({ length: 48 }, (_, i) => op.c.clone().addScaledVector(u, Math.cos((i / 48) * Math.PI * 2) * r).addScaledVector(v, Math.sin((i / 48) * Math.PI * 2) * r)), 0x8a8ea0, true));
        T.preview.add(polyline([op.c, sn.p], axisColor(sn)));
        showSnap(sn);
        L.onMeasure(tl("vp.m.radius"), fmt(r));
        return;
      }
      const q = ray(e).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(op.n, op.c), new THREE.Vector3());
      if (!q) return;
      const r = op.a.distanceTo(op.c);
      const u = op.a.clone().sub(op.c).normalize();
      const v = op.n.clone().cross(u);
      const d = q.clone().sub(op.c);
      const phi = Math.atan2(d.dot(v), d.dot(u));
      // follow the swing past half a turn
      let step = phi - op.last;
      if (step > Math.PI) step -= Math.PI * 2;
      if (step < -Math.PI) step += Math.PI * 2;
      op.ang = Math.max(-Math.PI * 2 + 1e-3, Math.min(Math.PI * 2 - 1e-3, op.ang + step));
      op.last = phi;
      const k = Math.max(4, Math.ceil((Math.abs(op.ang) / (Math.PI * 2)) * 48));
      const pts = Array.from({ length: k + 1 }, (_, i) => op.c.clone().addScaledVector(u, Math.cos((op.ang * i) / k) * r).addScaledVector(v, Math.sin((op.ang * i) / k) * r));
      T.preview.add(polyline(op.pie ? [op.c, ...pts, op.c] : pts, ACCENT));
      if (!op.pie) T.preview.add(polyline([op.c, op.a], 0x8a8ea0));
      L.onMeasure(tl("uv.angle"), `${Math.abs(THREE.MathUtils.radToDeg(op.ang)).toFixed(1)}°`);
      return;
    };
    const moveArc3 = ({ e, L, E, op, lock }: MoveArgs<"arc3">) => {
      const sn = infer(E, e, { anchor: op.m ?? op.a, lock });
      op.cur = sn.p;
      showSnap(sn);
      if (!op.m) {
        T.preview.add(polyline([op.a, sn.p], axisColor(sn)));
        L.onMeasure(tl("vp.m.length"), fmt(sn.p.distanceTo(op.a)));
        return;
      }
      const k = circleThrough(op.a, op.m, sn.p);
      if (!k) {
        T.preview.add(polyline([op.a, op.m, sn.p], 0x8a8ea0));
        return;
      }
      const n = k.n.dot(op.n) < 0 ? k.n.clone().negate() : k.n;
      const b = bulgeThrough(op.a, op.m, sn.p, n) ?? 0;
      T.preview.add(polyline(arcPoints(op.a, sn.p, b, n, 32), ACCENT));
      L.onMeasure(tl("vp.m.radius"), fmt(k.r));
      return;
    };
    const moveRrect = ({ e, L, E, op, lock }: MoveArgs<"rrect">) => {
      if (!op.b) {
        const sn = infer(E, e, { anchor: op.a, lock });
        op.cur = sn.p;
        T.preview.add(polyline([op.a, sn.p], axisColor(sn)));
        showSnap(sn);
        L.onMeasure(tl("vp.m.length"), fmt(sn.p.distanceTo(op.a)));
        return;
      }
      const sn = infer(E, e, { anchor: op.b, lock });
      const along = op.b.clone().sub(op.a).normalize();
      const d = sn.p.clone().sub(op.b);
      op.h = d.sub(along.clone().multiplyScalar(d.dot(along)));
      const pts = [op.a, op.b, op.b.clone().add(op.h), op.a.clone().add(op.h)];
      T.preview.add(polyline(pts, ACCENT, true));
      showSnap(sn);
      setLive([
        { p: op.a.clone().add(op.b).multiplyScalar(0.5), text: fmt(op.a.distanceTo(op.b)) },
        { p: op.b.clone().add(pts[2]).multiplyScalar(0.5), text: fmt(op.h.length()) },
      ]);
      L.onMeasure(tl("vp.m.height"), fmt(op.h.length()));
      return;
    };
    const moveAxes = ({ e, L, E, op, lock }: MoveArgs<"axes">) => {
      const sn = infer(E, e, { anchor: op.x ?? op.o, lock });
      op.cur = sn.p;
      showSnap(sn);
      if (!op.x) {
        T.preview.add(polyline([op.o, sn.p], AXIS_COLORS[0]));
        L.onMeasure(tl("vp.m.redAxis"), tl("vp.m.clickDirection"));
        return;
      }
      const x = op.x.clone().sub(op.o).normalize();
      const d = sn.p.clone().sub(op.o);
      const y = d.sub(x.clone().multiplyScalar(d.dot(x)));
      const len = Math.max(1, op.x.distanceTo(op.o));
      T.preview.add(polyline([op.o, op.o.clone().addScaledVector(x, len)], AXIS_COLORS[0]));
      if (y.length() > 1e-6) T.preview.add(polyline([op.o, op.o.clone().addScaledVector(y.normalize(), len)], AXIS_COLORS[1]));
      return;
    };
    /** Texture Paint: as Vertex Paint's brush circle, and every new point of the stroke is painted on the preview picture. */
    const moveTPaint = ({ e, op }: { e: PointerEvent; op: Op | null }) => {
      if (st.current.hover != null || st.current.hoverEdge != null) {
        st.current.hover = null;
        st.current.hoverEdge = null;
        drawOverlay();
      }
      const h = pick(e);
      const stroke = op?.t === "tpaint" ? op : null;
      const radius = stroke ? stroke.radius : tpRadius();
      if (!h) return;
      if (stroke) {
        const added = extendStroke(stroke.pts, arr(h.point), radius);
        const p = stroke.run.painter;
        if (p) {
          p.dab3D(stroke.run.tris, added, radius);
          tpFlush(stroke.run);
        }
      }
      const erase = stroke ? stroke.erase : e.altKey;
      const color = erase ? 0xe5484d : new THREE.Color(live.current.color[0], live.current.color[1], live.current.color[2]).getHex();
      const toCam = t.current!.camera.position.clone().sub(h.point).normalize();
      T0().preview.add(polyline(ringPoints(arr(h.point), arr(toCam), radius).map((p) => V(p)), color, true));
    };
    /** Vertex Paint: the brush circle on the surface under the cursor; while dragging, the stroke grows by its points. */
    const moveVPaint = ({ e, op }: { e: PointerEvent; op: Op | null }) => {
      if (st.current.hover != null || st.current.hoverEdge != null) {
        st.current.hover = null;
        st.current.hoverEdge = null;
        drawOverlay();
      }
      const h = pick(e);
      const stroke = op?.t === "vpaint" ? op : null;
      const radius = stroke ? stroke.radius : brushRadius();
      if (!h) return;
      if (stroke) {
        stroke.erase = e.altKey;
        const ent = entityOf(h);
        if (!stroke.targets.includes(ent.id)) stroke.targets.push(ent.id);
        extendStroke(stroke.pts, arr(h.point), radius);
      }
      const erase = stroke ? stroke.erase : e.altKey;
      const color = erase ? 0xe5484d : new THREE.Color(live.current.color[0], live.current.color[1], live.current.color[2]).getHex();
      // the ring faces the camera, so it reads as a circle on any surface
      const toCam = t.current!.camera.position.clone().sub(h.point).normalize();
      T0().preview.add(polyline(ringPoints(arr(h.point), arr(toCam), radius).map((p) => V(p)), color, true));
      if (stroke && stroke.pts.length > 1) T0().preview.add(polyline(stroke.pts.map((p) => V(p)), color));
    };
    const moveFree = ({ e, op }: MoveArgs<"free">) => {
      const q = ray(e).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(op.n, op.o), new THREE.Vector3());
      if (!q) return;
      const last = op.pts[op.pts.length - 1];
      const a = toScreen2(last);
      const b = toScreen2(q);
      if (Math.hypot(a.x - b.x, a.y - b.y) >= 5) op.pts.push(q);
      T.preview.add(polyline([...op.pts, q], ACCENT));
      return;
    };
    const moveRect = ({ e, L, E, op, lock }: MoveArgs<"rect">) => {
      // no axis lock from the first corner: that would squash the rectangle flat
      const sn = infer(E, e, { plane: { origin: op.p0, normal: op.n } });
      const d = sn.p.clone().sub(op.p0);
      op.a = d.dot(op.u);
      op.b = d.dot(op.v);
      const pts = rectCorners(op);
      T.preview.add(polyline(pts, ACCENT, true));
      const fill = new THREE.BufferGeometry().setFromPoints([pts[0], pts[1], pts[2], pts[0], pts[2], pts[3]]);
      T.preview.add(new THREE.Mesh(fill, new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false })));
      showSnap(sn);
      setLive([
        { p: pts[0].clone().add(pts[1]).multiplyScalar(0.5), text: fmt(Math.abs(op.a)) },
        { p: pts[1].clone().add(pts[2]).multiplyScalar(0.5), text: fmt(Math.abs(op.b)) },
      ]);
      L.onMeasure(tl("vp.m.dimensions"), `${Math.abs(op.a).toFixed(2)}, ${Math.abs(op.b).toFixed(2)}`);
      return;
    };
    const moveCircle = ({ e, L, E, op }: MoveArgs<"circle">) => {
      const sn = infer(E, e, { anchor: op.c, plane: { origin: op.c, normal: op.n } });
      op.r = sn.p.distanceTo(op.c);
      const [u, v] = basis(op.n);
      const pts = Array.from({ length: op.seg }, (_, i) => {
        const a = (i / op.seg) * Math.PI * 2;
        return op.c.clone().addScaledVector(u, Math.cos(a) * op.r).addScaledVector(v, Math.sin(a) * op.r);
      });
      T.preview.add(polyline(pts, ACCENT, true));
      T.preview.add(polyline([op.c, sn.p], 0x8a8ea0));
      showSnap(sn);
      setLive([{ p: op.c.clone().add(sn.p).multiplyScalar(0.5), text: `r ${fmt(op.r)}` }]);
      L.onMeasure(tl("vp.m.radius"), fmt(op.r));
      return;
    };
    const moveTorus = ({ e, L, E, op }: MoveArgs<"torus">) => {
      const sn = infer(E, e, { anchor: op.c, plane: { origin: op.c, normal: op.n } });
      const reach = sn.p.distanceTo(op.c);
      const [u, v] = basis(op.n);
      const ring = (r: number) =>
        Array.from({ length: TORUS_PREVIEW_SEGMENTS }, (_, i) => {
          const a = (i / TORUS_PREVIEW_SEGMENTS) * Math.PI * 2;
          return op.c.clone().addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r);
        });
      if (op.minor == null) {
        op.major = reach;
        T.preview.add(polyline(ring(op.major), ACCENT, true));
        L.onMeasure(tl("vp.m.radius"), fmt(op.major));
        setLive([{ p: op.c.clone().add(sn.p).multiplyScalar(0.5), text: `R ${fmt(op.major)}` }]);
      } else {
        op.minor = limitTube(op.major, Math.abs(reach - op.major));
        T.preview.add(polyline(ring(op.major), 0x8a8ea0, true, true));
        T.preview.add(polyline(ring(op.major + op.minor), ACCENT, true));
        T.preview.add(polyline(ring(Math.max(op.major - op.minor, 0)), ACCENT, true));
        L.onMeasure(tl("vp.m.tube"), fmt(op.minor));
        setLive([{ p: sn.p.clone(), text: `r ${fmt(op.minor)}` }]);
      }
      T.preview.add(polyline([op.c, sn.p], 0x8a8ea0));
      showSnap(sn);
      return;
    };
    const moveArc = ({ e, L, E, op, lock }: MoveArgs<"arc">) => {
      if (!op.b) {
        const sn = infer(E, e, { anchor: op.a, lock });
        op.cur = sn.p;
        T.preview.add(polyline([op.a, sn.p], axisColor(sn)));
        showSnap(sn);
        L.onMeasure(tl("vp.m.length"), fmt(sn.p.distanceTo(op.a)));
        return;
      }
      const q = ray(e).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(op.n, op.a), new THREE.Vector3());
      if (!q) return;
      const side = op.n.clone().cross(op.b.clone().sub(op.a).normalize()).normalize();
      op.bulge = q.clone().sub(op.a.clone().add(op.b).multiplyScalar(0.5)).dot(side);
      T.preview.add(polyline(arcPoints(op.a, op.b, op.bulge, op.n)));
      L.onMeasure(tl("vp.m.bulge"), fmt(op.bulge));
      return;
    };
    const movePush = ({ e, L, E, op }: MoveArgs<"push">) => {
      op.d = closestOnLine(ray(e), op.origin, op.n).sub(op.origin).dot(op.n);
      // match the height of a point the cursor hovers (line up with the neighbour's roof)
      const sn = infer(E, e, {});
      if (sn.kind === "endpoint" || sn.kind === "midpoint") {
        op.d = sn.p.clone().sub(op.origin).dot(op.n);
        showSnap(sn);
      } else setHint(null);
      op.dragged = true;
      const base = op.face.outer.map(V);
      const off = op.n.clone().multiplyScalar(op.d);
      const top = base.map((p) => p.clone().add(off));
      T.preview.add(polyline(top, ACCENT, true));
      const seg: number[] = [];
      base.forEach((p, i) => seg.push(p.x, p.y, p.z, top[i].x, top[i].y, top[i].z));
      T.preview.add(lines(seg, ACCENT, false));
      if (op.faces && op.individual) {
        // each picked face along its own normal
        for (const f of L.scene.faces.filter((x) => op.faces!.includes(x.id))) {
          const m = overlayMesh(trianglesOf(new Set([f.id])), 0.2);
          m.position.copy(V(f.normal).multiplyScalar(op.d));
          T.preview.add(m);
        }
      } else {
        const cap = overlayMesh(trianglesOf(new Set(op.faces ?? [op.face.id])), 0.2);
        cap.position.copy(off);
        T.preview.add(cap);
      }
      const mid = top.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(top.length);
      setLive([{ p: mid, text: fmt(op.d) }]);
      L.onMeasure(tl("vp.m.distance"), fmt(op.d));
      return;
    };
    const moveWallPull = ({ e, L, op }: MoveArgs<"wallpull">) => {
      op.d = closestOnLine(ray(e), op.origin, op.n).sub(op.origin).dot(op.n);
      op.dragged = true;
      setHint(null);
      // the wall slides to where it would go, and every joined wall's corner shows where it stretches to
      const off = op.n.clone().multiplyScalar(op.d);
      T.preview.add(overlayMesh(wallTriangles(op.plan, off), 0.3));
      const seg: number[] = [];
      for (const m of op.plan.moves) {
        const a = V(m.at);
        const b = a.clone().add(V(m.per_m).multiplyScalar(op.d));
        seg.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
      T.preview.add(lines(seg, ACCENT, false));
      const first = op.plan.strips[0];
      const mid = first ? first.map(V).reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(first.length).add(off) : op.origin.clone().add(off);
      setLive([{ p: mid, text: fmt(op.d) }]);
      L.onMeasure(tl("vp.m.distance"), fmt(op.d));
      return;
    };
    const moveRoom = ({ e, L, op }: MoveArgs<"room">) => {
      const p = roomPoint(e);
      if (!p) return;
      const c = new THREE.Vector3(p.x, p.y, 0);
      op.b = c;
      // the far corner says what it snapped to, as the first one did
      if (p.kind === "grid") setHint(null);
      else setHint({ ...toScreen2(c), label: tl(p.kind === "corner" ? "vp.hint.corner" : "vp.hint.inline"), kind: p.kind === "corner" ? "endpoint" : "axis" });
      op.alt = e.altKey;
      const mode = roomMode(op.alt);
      const key = `${op.a.x},${op.a.y},${c.x},${c.y},${mode}`;
      // ask the engine what the room would be here (snapped to a neighbour's wall, or refused), once per grid step
      if (op.asked !== key && !op.pending) {
        op.asked = key;
        op.pending = true;
        const th = live.current.build.wallThickness;
        void exec({ cmd: "room_preview", from: arr(op.a), to: arr(c), thickness: th, mode }).then((r) => {
          op.pending = false;
          op.preview = r.ok ? (r as unknown as RoomPreview) : { ok: false, error: r.error };
          if (st.current.op === op) drawRoomPreview(op);
        });
      }
      drawRoomPreview(op);
      return;
    };
    const moveOffset = ({ e, L, op }: MoveArgs<"offset">) => {
      const n = V(op.face.normal);
      const q = ray(e).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, op.start), new THREE.Vector3());
      if (!q) return;
      const outer = op.face.outer.map(V);
      const c = outer.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(outer.length);
      op.d = q.clone().sub(op.start).dot(c.clone().sub(op.start).normalize());
      T.preview.add(polyline(offsetOutline(outer, n, op.d), ACCENT, true));
      L.onMeasure(tl("vp.m.distance"), fmt(op.d));
      return;
    };
    const moveInset = ({ e, L, op }: MoveArgs<"inset">) => {
      const n = V(op.face.normal);
      const q = ray(e).intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, op.start), new THREE.Vector3());
      if (!q) return;
      const outer = op.face.outer.map(V);
      const c = outer.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(outer.length);
      // toward the middle of the face is in; an inset only goes in
      op.d = Math.max(0, q.clone().sub(op.start).dot(c.clone().sub(op.start).normalize()));
      if (op.d > 0) T.preview.add(polyline(offsetOutline(outer, n, op.d), ACCENT, true));
      L.onMeasure(tl("vp.m.distance"), fmt(op.d));
      return;
    };
    const moveMove = ({ e, L, E, op, lock }: MoveArgs<"move">) => {
      const sn = infer(E, e, { anchor: op.base, lock });
      op.delta = sn.p.clone().sub(op.base);
      T.preview.add(polyline([op.base, sn.p], axisColor(sn)));
      if (op.vertex) {
        // the point's edges, stretched to where it's going
        for (const q of op.vertex.far) T.preview.add(polyline([q, sn.p], ACCENT));
      } else ghost(new THREE.Matrix4().makeTranslation(op.delta.x, op.delta.y, op.delta.z));
      showSnap(sn);
      setLive([{ p: op.base.clone().add(sn.p).multiplyScalar(0.5), text: fmt(op.delta.length()) }]);
      L.onMeasure(tl(op.copy ? "menu.copy" : "vp.m.distance"), fmt(op.delta.length()));
      return;
    };
    // The rotation plane's normal: the locked axis if an arrow key is held (the
    // protractor's axis lock, #818), else the face under the cursor, else up.
    const rotateNormal = (sn: Snap): THREE.Vector3 => (st.current.lock != null ? AXES[st.current.lock].clone() : sn.face ? V(sn.face.normal) : UP.clone());
    /** Which world axis (red/green/blue) a direction lies on, or null when it is off-axis. */
    const axisOfNormal = (n: THREE.Vector3): Axis | null => {
      for (let i = 0; i < 3; i++) if (Math.abs(n.dot(AXES[i])) > 0.999) return i as Axis;
      return null;
    };
    /** World length of one screen pixel at a point, so a gizmo holds its on-screen size as you zoom. */
    const worldPerPixel = (p: THREE.Vector3): number => {
      const cam = t.current!.camera;
      const h = rect().height || 1;
      if ((cam as THREE.OrthographicCamera).isOrthographicCamera) {
        const o = cam as THREE.OrthographicCamera;
        return (o.top - o.bottom) / o.zoom / h;
      }
      const pc = cam as THREE.PerspectiveCamera;
      return (2 * Math.tan(THREE.MathUtils.degToRad(pc.fov) / 2) * pc.position.distanceTo(p)) / h;
    };
    /** The Rotate/Protractor dial drawn in its turning plane: a graduated ring ticked every
     *  5°, longer every 15°, coloured by its axis when axis-aligned, neutral otherwise (#818). */
    const protractorDial = (center: THREE.Vector3, n: THREE.Vector3): void => {
      const [u, v] = basis(n);
      const axis = axisOfNormal(n);
      const col = axis != null ? AXIS_COLORS[axis] : 0x8a8ea0;
      const radius = Math.max(1e-3, worldPerPixel(center) * 96);
      const at = (deg: number, r: number) => center.clone().addScaledVector(u, Math.cos(THREE.MathUtils.degToRad(deg)) * r).addScaledVector(v, Math.sin(THREE.MathUtils.degToRad(deg)) * r);
      T.preview.add(polyline(Array.from({ length: 96 }, (_, i) => at((i / 96) * 360, radius)), col, true));
      const ticks: number[] = [];
      for (let d = 0; d < 360; d += 5) {
        const a = at(d, d % 15 === 0 ? radius * 0.86 : radius * 0.93);
        const b = at(d, radius);
        ticks.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
      T.preview.add(lines(ticks, col, false));
    };
    /** Rotate's start or end point: a snapped point (endpoint, midpoint, on an edge…) laid into the turning plane, or
     *  where the pointer meets that plane when nothing is near */
    const rotatePoint = (E: InferEnv, e: { clientX: number; clientY: number }, op: { center: THREE.Vector3; n: THREE.Vector3 }): { p: THREE.Vector3; snap: Snap | null } | null => {
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(op.n, op.center);
      const sn = infer(E, e, { anchor: op.center });
      if (sn.kind !== "face" && sn.kind !== "ground" && sn.kind !== "plane") {
        const p = plane.projectPoint(sn.p, new THREE.Vector3());
        if (p.distanceTo(op.center) > 1e-4) return { p, snap: sn };
      }
      const q = ray(e).intersectPlane(plane, new THREE.Vector3());
      return q ? { p: q, snap: null } : null;
    };
    const moveRotate = ({ e, L, E, op, lock }: MoveArgs<"rotate">) => {
      // before the reference arm is set, an arrow key still re-aims the turning plane (#818)
      if (op.ref == null && lock != null) op.n.copy(AXES[lock]);
      // the start and end points snap like any other point (#515), then lie flat in the turning plane
      const at = rotatePoint(E, e, op);
      if (!at) return;
      const q = at.p;
      const R = Math.max(0.5, q.distanceTo(op.center));
      protractorDial(op.center, op.n);
      if (at.snap) showSnap(at.snap);
      else setHint(null);
      if (!op.ref) {
        T.preview.add(polyline([op.center, q], 0x8a8ea0));
        setLive([]);
        L.onMeasure(tl("uv.angle"), tl("vp.m.clickStart"));
        return;
      }
      const a0 = op.ref.clone().sub(op.center);
      const a1 = q.clone().sub(op.center);
      let ang = THREE.MathUtils.radToDeg(Math.atan2(a0.clone().cross(a1).dot(op.n), a0.dot(a1)));
      // free pointing settles on the nearest 5° gradation; a snapped point keeps that point's exact angle (#818)
      if (!at.snap) ang = Math.round(ang / 5) * 5;
      op.angle = ang;
      T.preview.add(polyline([op.center, op.ref], 0x8a8ea0));
      T.preview.add(polyline([op.center, q], ACCENT));
      // the angle swept, as an arc between the two arms, with its size on a tag where you're looking
      const r0 = Math.min(a0.length(), a1.length(), R) * 0.4;
      const from = a0.clone().normalize();
      const side = op.n.clone().cross(from).normalize();
      const sweep = THREE.MathUtils.degToRad(ang);
      const steps = Math.max(2, Math.ceil(Math.abs(ang) / 5));
      const arc = Array.from({ length: steps + 1 }, (_, i) => {
        const t2 = (sweep * i) / steps;
        return op.center.clone().addScaledVector(from, Math.cos(t2) * r0).addScaledVector(side, Math.sin(t2) * r0);
      });
      if (r0 > 1e-6) T.preview.add(polyline(arc, ACCENT));
      const mid = op.center.clone().addScaledVector(from, Math.cos(sweep / 2) * r0 * 1.6).addScaledVector(side, Math.sin(sweep / 2) * r0 * 1.6);
      setLive([{ p: mid, text: `${ang.toFixed(1)}°` }]);
      const c = op.center;
      if (op.ids.length) ghost(new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(new THREE.Matrix4().makeRotationAxis(op.n, THREE.MathUtils.degToRad(ang))).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z)));
      // the protractor: the guide it will lay, long and dashed
      else {
        const d = q.clone().sub(c).normalize().multiplyScalar(200);
        T.preview.add(polyline([c.clone().sub(d), c.clone().add(d)], 0x8a8ea0));
      }
      L.onMeasure(tl("uv.angle"), `${ang.toFixed(1)}°`);
      return;
    };
    const moveScale = ({ e, L, op }: MoveArgs<"scale">) => {
      const to = pull(op.grip, op.box, ray(e), { keep: e.shiftKey, aboutCenter: e.altKey || e.ctrlKey });
      if (to) {
        op.center = to.anchor;
        op.factor = to.factor;
        op.axes = to.axes;
      }
      const m = about(op.center, new THREE.Matrix4().makeScale(...op.factor));
      ghost(m);
      T.preview.add(boxLines(op.box, m), ...gripDots([op.grip.at.clone().applyMatrix4(m), op.center], WARN_RED, 10));
      const all = op.axes.every(Boolean);
      L.onMeasure(tl("tool.scale"), all ? `${op.factor[0].toFixed(2)}×` : op.factor.filter((_, i) => op.axes[i]).map((f) => `${f.toFixed(2)}×`).join(", "));
      return;
    };

    /** Open our context menu at a point: select what's under it first if nothing is selected. */
    const openMenuAt = (clientX: number, clientY: number) => {
      const L = live.current;
      if (st.current.menuAt > performance.now() - 250) return; // never two menus for one click
      st.current.menuAt = performance.now();
      if (selIds(selNow()).length === 0) {
        const h = pick({ clientX, clientY });
        if (h) {
          const ent = entityOf(h);
          L.setSel(toggle(EMPTY, ent.kind, ent.id, false));
        }
      }
      const r = rect();
      L.onContext(clientX - r.left, clientY - r.top);
    };
    /** The right button came up (or the system cancelled the press): a click opens the menu, a drag was a pan. */
    const finishRight = (e: { clientX: number; clientY: number }) => {
      const rd = st.current.rightDown;
      st.current.rightDown = null;
      if (!rd) return;
      if (isRightClick(Math.hypot(e.clientX - rd.x, e.clientY - rd.y), performance.now() - rd.t)) openMenuAt(e.clientX, e.clientY);
      else st.current.panAt = performance.now();
    };
    /** A contextmenu event the browser raised: ours if no pointer events handled it. */
    const contextEvent = (e: MouseEvent) => {
      e.preventDefault();
      const rd = st.current.rightDown;
      const now = performance.now();
      const what = contextEventAction({ pressed: !!rd, sinceMenuMs: now - st.current.menuAt, sincePanMs: now - st.current.panAt });
      if (what === "open") {
        // the keyboard's menu key reports no position: use the pointer's last place over the view
        const from = e.clientX === 0 && e.clientY === 0 && lastPointer.current ? lastPointer.current : { x: e.clientX, y: e.clientY };
        openMenuAt(from.x, from.y);
      } else if (what === "wait" && rd) {
        // Linux/Chromium raises this at the press, before any movement: the release decides. Only if the release
        // never comes (a lost pointerup: no button held any more) decide from where the pointer is now.
        const settle = () => {
          if (st.current.rightDown !== rd) return;
          if (rd.held) {
            window.setTimeout(settle, 300);
            return;
          }
          const at = lastPointer.current ?? { x: rd.x, y: rd.y };
          finishRight({ clientX: at.x, clientY: at.y });
        };
        window.setTimeout(settle, 300);
      }
    };
    const move = (e: PointerEvent) => {
      if (gestureEvents.has(e)) return;
      lastPointer.current = { x: e.clientX, y: e.clientY };
      // Four Views: over a pane you haven't clicked, nothing snaps (it would be worked out through the clicked pane's
      // camera); a drag in progress keeps going (an orbit or a box that strays over the line)
      if (quad.current.on && !st.current.op && !e.buttons && !inActivePane(e)) {
        setHint(null);
        return;
      }
      if (st.current.rightDown) st.current.rightDown.held = (e.buttons & 2) !== 0;
      // camera tools
      {
        const c = camTool.current;
        const tool = live.current.tool;
        if (c.drag && tool === "lookaround") {
          look((e.clientX - c.drag.x) * 0.004, (e.clientY - c.drag.y) * 0.004);
          c.drag = { ...c.drag, x: e.clientX, y: e.clientY };
          return;
        }
        if (c.drag && (tool === "zoomwindow" || tool === "zoom") && c.box) {
          Object.assign(c.box.style, { left: Math.min(c.drag.x, e.clientX) + "px", top: Math.min(c.drag.y, e.clientY) + "px", width: Math.abs(e.clientX - c.drag.x) + "px", height: Math.abs(e.clientY - c.drag.y) + "px" });
          return;
        }
        if (c.drag && tool === "walk") return;
      }
      if (curveEd.current && !st.current.space && !(e.buttons & 6)) {
        curveEd.current.pointerMove(e);
        return;
      }
      if (cageEd.current && !st.current.space && !(e.buttons & 6)) {
        cageEd.current.pointerMove(e);
        return;
      }
      const b = badge.current;
      if (b) {
        const r = el.getBoundingClientRect();
        // below-left of the pointer, clear of the snap label on its right
        b.style.transform = `translate(${e.clientX - r.left - 30}px, ${e.clientY - r.top + 12}px)`;
        b.style.opacity = "1";
      }
      const L = live.current;
      if (st.current.space && e.buttons & 1) st.current.spaceUsed = true;
      if (L.tool === "zoom" && e.buttons & 1 && st.current.zoomY != null) {
        const dy = e.clientY - st.current.zoomY;
        st.current.zoomY = e.clientY;
        dolly(Math.exp(dy * 0.01), st.current.zoomAt ?? e);
        return;
      }
      if (!L.scene || st.current.space || L.tool === "orbit" || L.tool === "pan" || L.tool === "zoom" || (e.buttons & 6) !== 0) return;
      const op = st.current.op;
      const lock = st.current.lock;
      const E = env();
      clearPreview();

      // a plugin's tool: snap, draw what it asked for, and tell it where we are
      if (L.tool === "plugin" && L.pluginTool) {
        const P = L.pluginTool;
        const sn = infer(E, e, { anchor: P.anchor ? V(P.anchor) : null, lock });
        drawPluginPreview(P.preview);
        if (P.anchor) T0().preview.add(polyline([V(P.anchor), sn.p], axisColor(sn)));
        showSnap(sn);
        if (P.anchor) L.onMeasure(tl("vp.m.length"), fmt(sn.p.distanceTo(V(P.anchor))));
        if (P.measure) L.onMeasure(P.measure.label || tl("vp.m.length"), P.measure.value);
        P.move(pluginPoint(sn, e), pluginView(e));
        return;
      }

      if (L.tool === "vpaint") return moveVPaint({ e, op });
      if (L.tool === "tpaint") return moveTPaint({ e, op });

      switch (op?.t) {
        case "box":
          return moveBox({ e, L: L as Live, E, op, lock });
        case "line":
        case "tape":
          return moveLine({ e, L: L as Live, E, op, lock });
        case "dim":
          return moveDim({ e, L: L as Live, E, op, lock });
        case "wall":
          return moveWall({ e, L: L as Live, E, op, lock });
        case "spline":
          return moveSpline({ e, L: L as Live, E, op, lock });
        case "stairs":
          return moveStairs({ e, L: L as Live, E, op, lock });
        case "text":
          return moveText({ e, L: L as Live, E, op, lock });
        case "carc":
          return moveCarc({ e, L: L as Live, E, op, lock });
        case "arc3":
          return moveArc3({ e, L: L as Live, E, op, lock });
        case "rrect":
          return moveRrect({ e, L: L as Live, E, op, lock });
        case "axes":
          return moveAxes({ e, L: L as Live, E, op, lock });
        case "free":
          return moveFree({ e, L: L as Live, E, op, lock });
        case "rect":
          return moveRect({ e, L: L as Live, E, op, lock });
        case "knife":
          return moveKnife({ e, L: L as Live, E, op, lock });
        case "circle":
          return moveCircle({ e, L: L as Live, E, op, lock });
        case "torus":
          return moveTorus({ e, L: L as Live, E, op, lock });
        case "arc":
          return moveArc({ e, L: L as Live, E, op, lock });
        case "push":
          return movePush({ e, L: L as Live, E, op, lock });
        case "offset":
          return moveOffset({ e, L: L as Live, E, op, lock });
        case "inset":
          return moveInset({ e, L: L as Live, E, op, lock });
        case "wallpull":
          return moveWallPull({ e, L: L as Live, E, op, lock });
        case "room":
          return moveRoom({ e, L: L as Live, E, op, lock });
        case "move":
          return moveMove({ e, L: L as Live, E, op, lock });
        case "erase": {
          const he = pickEdge(e);
          if (he != null) for (const id of curveOf(he)) if (!op.marked.has(id)) (op.marked.add(id), op.ids.push(id));
          // a guide line the drag passes over goes too (not when hiding or softening, which don't apply to it)
          const hg = he == null && !op.shift && !op.soften ? guideAt(E, e) : null;
          if (hg != null && !op.marked.has(hg)) (op.marked.add(hg), op.ids.push(hg));
          return drawEraseMarks();
        }
        case "rotate":
          return moveRotate({ e, L: L as Live, E, op, lock });
        case "scale":
          return moveScale({ e, L: L as Live, E, op, lock });
      }

      // Door and Window tools: the opening's outline on the hovered wall (#264)
      if (L.tool === "door" || L.tool === "window") return hoverOpening(e, L.tool);

      // Scale with something selected: the handle a press would pull
      if (L.tool === "scale") {
        const g = gripUnder(e);
        if (g !== st.current.hoverGrip) {
          st.current.hoverGrip = g;
          drawGrips();
        }
        if (g) {
          if (st.current.hover != null) {
            st.current.hover = null;
            drawOverlay();
          }
          return setHint(null);
        }
      }

      // nothing in progress: show what a click would hit
      if (["axes", "line", "freehand", "spline", "arc", "arccenter", "arc3", "pie", "rect", "rrect", "circle", "polygon", "torus", "tape", "dimension", "text", "move", "rotate", "scale", "place", "wall", "stairs", "column", "protractor"].includes(L.tool)) {
        const sn = infer(E, e, {});
        showSnap(sn);
        // Rotate/Protractor: show the graduated dial where a click would drop the centre, so the
        // turning plane (and any axis lock) is visible before the first click (#818)
        if (L.tool === "rotate" || L.tool === "protractor") protractorDial(sn.p, rotateNormal(sn));
        // placing a fixture near a wall: say it will sit against it
        const spot = L.tool === "place" ? fixtureSpot(L.placeAsset, sn, e.shiftKey) : null;
        if (spot?.wall) {
          const r = rect();
          const q = spot.at.clone().project(t.current!.camera);
          setHint({ x: (q.x * 0.5 + 0.5) * r.width, y: (-q.y * 0.5 + 0.5) * r.height, label: translate(localeRef.current, "fixtures.snapHint"), kind: "face" });
        }
      } else setHint(null);
      if (["select", "erase", "paint", "push", "offset", "inset", "followme", "section", "move", "rotate", "scale", "roof", "wallpull", "room", "insertloop"].includes(L.tool)) {
        const he = ["select", "erase", "move", "insertloop"].includes(L.tool) || st.current.op?.t === "followme" ? pickEdge(e) : null;
        if (L.tool === "insertloop") hoverLoop(he);
        // Select and the Eraser also reach a guide line, when no edge is under the cursor (#732)
        const hg = he == null && (L.tool === "select" || L.tool === "erase") ? guideAt(E, e) : null;
        const h = he == null && hg == null ? pick(e) : null;
        const id = h ? h.owner : null;
        // a face tool over a closed component: say why a click does nothing, on the highlighted component
        const note = FACE_TOOLS.has(L.tool) ? closedPartNote(h) : null;
        if (note) setHint({ ...toScreen2(h!.point), label: note, kind: "face" });
        else if (FACE_TOOLS.has(L.tool) && !st.current.op) setHint(null);
        if (L.tool === "wallpull" || L.tool === "room") lookAtWall(h?.face ? h.owner : null, h?.point);
        if (L.tool === "room") {
          const p = roomPoint(e);
          if (p && !h?.face) setHint({ ...toScreen2(new THREE.Vector3(p.x, p.y, 0)), label: tl(p.kind === "corner" ? "vp.hint.corner" : p.kind === "inline" ? "vp.hint.inline" : "vp.hint.grid"), kind: p.kind === "corner" ? "endpoint" : "axis" });
          else setHint(null);
        }
        if (id !== st.current.hover || he !== st.current.hoverEdge || hg !== st.current.hoverGuide) {
          st.current.hover = id;
          st.current.hoverEdge = he;
          st.current.hoverGuide = hg;
          drawOverlay();
        }
      }
    };

    const downSelect = async ({ e, L, sel, E }: DownArgs) => {
      const he = pickEdge(e);
      // a guide line is picked like an edge: Delete then removes just it (#732). Geometry wins where they overlap.
      const hg = he == null && clicks.current < 2 ? guideAt(E, e) : null;
      if (hg != null) {
        L.setSel(EMPTY);
        pickGuide(hg);
        return;
      }
      pickGuide(null);
      const h = he == null ? pick(e) : null;
      if (clicks.current < 2) st.current.steppedOut = false;
      if (clicks.current >= 2) {
        // double-click: open a group or component; outside closes it
        if (st.current.steppedOut) return;
        if (h) {
          const ent = entityOf(h);
          if (ent.kind === "groups" && sceneNow().cages?.[String(ent.id)]) {
            enterCage(ent.id);
            L.onToast(tl("vp.subdMode"));
            return;
          }
          if (ent.kind === "groups" || ent.kind === "instances") {
            await run({ cmd: "edit", id: ent.id });
            L.setSel(EMPTY);
            L.onToast(tl(ent.kind === "groups" ? "vp.editingGroup" : "vp.editingComponent"));
            return;
          }
          // loose geometry: double-click takes the face and its edges,
          // triple-click everything connected (SketchUp's select)
          if (ent.kind === "faces") {
            const r = await exec({ cmd: "connected", id: ent.id, all: clicks.current >= 3 });
            if (r.ok) L.setSel(combine(sel, { ...EMPTY, faces: r.faces as number[], edges: r.edges as number[] }, selMode(e)));
            return;
          }
        } else if (he != null) {
          // a curve drawn through points opens by them; an arc, a circle or lines keep SketchUp's double-click
          if (clicks.current === 2 && !e.shiftKey && !e.ctrlKey && !e.metaKey && L.scene.edgeList.find((x) => x.id === he)?.curve != null && (await enterCurve(he, true))) return;
          const r = await exec({ cmd: "connected", id: he, all: clicks.current >= 3 });
          if (r.ok) L.setSel(combine(sel, { ...EMPTY, faces: r.faces as number[], edges: r.edges as number[] }, selMode(e)));
          return;
        } else {
          await L.run({ cmd: "close" });
          return;
        }
      }
      // Option/Alt+click on an edge adds its edge loop, with Shift its ring (as Alt adds anything else to the selection)
      if (he != null && e.altKey && !e.ctrlKey && !e.metaKey) {
        const r = await exec(e.shiftKey ? { cmd: "select_ring", edge: he } : { cmd: "select_loop", edge: he });
        if (r.ok) L.setSel(combine(sel, { ...EMPTY, edges: r.edges as number[] }, "add"));
        return;
      }
      // a press on something selects it at once; dragging on from there is still a box (SketchUp's select), which
      // replaces that click (#597: over a reference image, everything is on something)
      let before: Sel | undefined;
      if (he != null || h) {
        before = sel;
        if (he != null) L.setSel(combine(sel, { ...EMPTY, edges: curveOf(he) }, selMode(e)));
        else {
          const ent = entityOf(h!);
          L.setSel(toggle(sel, ent.kind, ent.id, selMode(e)));
        }
      }
      st.current.op = { t: "box", x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, mode: selMode(e), before };
      el.setPointerCapture(e.pointerId);
      return;
    };
    const downLine = async ({ e, E, op }: DownArgs) => {
      const sn = infer(E, e, op?.t === "line" ? { anchor: op.p0, lock: st.current.lock } : {});
      if (op?.t === "line") {
        if (clicks.current >= 2) return cancel();
        return void (await commitLine(sn.p));
      }
      st.current.op = { t: "line", p0: sn.p, start: sn.p, cur: sn.p };
      return;
    };
    const downRect = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "rect") return void (await commitRect());
      const sn = infer(E, e, {});
      const n = sn.face ? V(sn.face.normal) : UP.clone();
      const [u, v] = basis(n);
      st.current.op = { t: "rect", p0: sn.p, n, u, v, a: 0, b: 0 };
      return;
    };
    const downArccenter = async ({ e, L, E, op }: DownArgs) => {
      if (op?.t === "carc") {
        if (!op.a) {
          const sn = infer(E, e, { anchor: op.c, plane: { origin: op.c, normal: op.n } });
          if (sn.p.distanceTo(op.c) > 1e-4) {
            op.a = sn.p;
            op.ang = 0;
            op.last = 0;
          }
          return;
        }
        return void (await commitCarc());
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "carc", c: sn.p, n: drawNormal(sn), a: null, ang: 0, last: 0, pie: L.tool === "pie" };
      return;
    };
    const downArc3 = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "arc3") {
        const sn = infer(E, e, { anchor: op.m ?? op.a, lock: st.current.lock });
        if (!op.m) {
          if (sn.p.distanceTo(op.a) > 1e-4) op.m = sn.p;
          return;
        }
        return void (await commitArc3(sn.p));
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "arc3", a: sn.p, m: null, n: drawNormal(sn), cur: sn.p };
      return;
    };
    const downRrect = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "rrect") {
        if (!op.b) {
          if (op.cur.distanceTo(op.a) > 1e-4) op.b = op.cur.clone();
          return;
        }
        return void (await commitRrect());
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "rrect", a: sn.p, b: null, h: new THREE.Vector3(), cur: sn.p };
      return;
    };
    const downAxes = async ({ e, L, E, op }: DownArgs) => {
      const sn = infer(E, e, op?.t === "axes" ? { anchor: op.x ?? op.o, lock: st.current.lock } : {});
      if (op?.t !== "axes") {
        st.current.op = { t: "axes", o: sn.p, x: null, cur: sn.p };
        return;
      }
      if (!op.x) {
        if (sn.p.distanceTo(op.o) > 1e-4) op.x = sn.p;
        return;
      }
      const x = op.x.clone().sub(op.o).normalize();
      const y = sn.p.clone().sub(op.o);
      if (y.clone().sub(x.clone().multiplyScalar(y.dot(x))).length() < 1e-4) return;
      st.current.op = null;
      clearPreview();
      await run({ cmd: "set_axes", origin: arr(op.o), x: arr(x), y: arr(y) });
      L.onToast(tl("vp.axesMoved"));
      L.setTool("select");
      return;
    };
    const downFreehand = async ({ e, E }: DownArgs) => {
      const sn = infer(E, e, {});
      st.current.op = { t: "free", pts: [sn.p], n: drawNormal(sn), o: sn.p };
      el.setPointerCapture(e.pointerId);
      return;
    };
    const downCircle = async ({ e, L, E, op }: DownArgs) => {
      if (op?.t === "circle") return void (await commitCircle());
      const sn = infer(E, e, {});
      st.current.op = { t: "circle", c: sn.p, n: drawNormal(sn), r: 0, seg: L.tool === "polygon" ? st.current.segs.polygon : st.current.segs.circle };
      return;
    };
    const downTorus = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "torus") {
        if (op.minor == null) {
          // the ring's radius is set: the tube's thickness is next
          if (op.major >= MIN_LEN) op.minor = 0;
          return;
        }
        return void (await commitTorus());
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "torus", c: sn.p, n: drawNormal(sn), major: 0, minor: null };
      return;
    };
    const downArc = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "arc") {
        if (!op.b) {
          const sn = infer(E, e, { anchor: op.a, lock: st.current.lock });
          if (sn.p.distanceTo(op.a) > 1e-4) {
            op.b = sn.p;
            st.current.lock = null; // a lock for drawing the line is not the dimension's plane
          }
          return;
        }
        return void (await commitArc());
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "arc", a: sn.p, b: null, n: drawNormal(sn), bulge: 0, cur: sn.p };
      return;
    };
    const downPush = async ({ e, L, op, sel }: DownArgs) => {
      const again = st.current.last?.t === "push" ? st.current.last : null;
      // double-click: same distance as last time. The first press of it has already started a push (click-move-click),
      // so that one, still untouched, is dropped for the repeat.
      if (clicks.current >= 2 && again && (!op || (op.t === "push" && !op.dragged))) {
        const h = pick(e);
        if (h?.face) {
          cancel();
          await run({ cmd: "pushpull", face: h.face.id, distance: again.d });
          return;
        }
      }
      if (op?.t === "push") return void (await commitPush()); // click-move-click
      const h = pick(e);
      if (!h?.face) return explainClosed(h, L);
      // a face among several picked ones: they all go (#315); as one block, with Shift each along its own normal, with Option
      // joined along shared normals (#28)
      const several = sel.faces.length > 1 && sel.faces.includes(h.face.id);
      st.current.op = { t: "push", face: h.face, origin: h.point.clone(), n: V(h.face.normal), d: 0, dragged: false, keep: !several && (e.altKey || e.ctrlKey), ...(several ? { faces: [...sel.faces], individual: e.shiftKey && !e.altKey, joint: e.altKey } : {}) };
      el.setPointerCapture(e.pointerId);
      return;
    };
    const downWallPull = async ({ e, L, op }: DownArgs) => {
      if (op?.t === "wallpull") return void (await commitWallPull()); // click-move-click
      const h = pick(e);
      if (!h?.face) return explainClosed(h, L);
      const r = await exec({ cmd: "wall_info", face: h.face.id, at: arr(h.point) });
      if (!r.ok) return L.onToast(r.error ?? tl("vp.cantPullWall"), true);
      const plan = r as unknown as WallPlan;
      st.current.op = { t: "wallpull", face: plan.face, plan, origin: h.point.clone(), n: V(plan.normal), d: 0, dragged: false };
      el.setPointerCapture(e.pointerId);
      return;
    };
    const downRoom = async (args: DownArgs) => {
      const { e, L, op } = args;
      if (op?.t === "room") return void (await commitRoom()); // click, move, click
      if (op) return void (await downWallPull(args));
      // on a wall: drag it (Wall pull), or just click to add a door or window; on the ground: start a room
      const h = pick(e);
      if (h?.face) {
        const r = await exec({ cmd: "wall_info", face: h.face.id, at: arr(h.point) });
        if (r.ok) {
          const plan = r as unknown as WallPlan;
          if (!st.current.press) return void (await placeOpening(plan, h.point)); // already let go: it was a click
          st.current.op = { t: "wallpull", face: plan.face, plan, origin: h.point.clone(), n: V(plan.normal), d: 0, dragged: false };
          el.setPointerCapture(e.pointerId);
          return;
        }
      }
      const c = groundCorner(e);
      if (!c) return;
      st.current.op = { t: "room", a: c, b: c.clone(), preview: null, asked: "", pending: false, alt: e.altKey };
      L.onMeasure(tl("build.room"), tl("vp.m.dragSize"));
      return;
    };
    const downInset = async ({ e, L, op, sel }: DownArgs) => {
      if (op?.t === "inset") return void (await commitInset());
      const h = pick(e);
      if (!h?.face) return explainClosed(h, L, "vp.clickInsetFace");
      // the picked faces when the clicked one is among them, else just that face; Option/Alt: each face on its own
      const faces = sel.faces.includes(h.face.id) ? sel.faces : [h.face.id];
      st.current.op = { t: "inset", face: h.face, faces, start: h.point.clone(), d: 0, individual: e.altKey };
      return;
    };
    const downOffset = async ({ e, L, op }: DownArgs) => {
      if (op?.t === "offset") return void (await commitOffset());
      const h = pick(e);
      if (h?.face) st.current.op = { t: "offset", face: h.face, start: h.point.clone(), d: 0 };
      else explainClosed(h, L);
      return;
    };
    const downFollowme = async ({ e, L, sel, op }: DownArgs) => {
      // profile first (#319): the profile was clicked, now the path: a loose line takes every line joined to it, a
      // curve on a face just that curve; the profile is moved to the path's start, square to it
      if (op?.t === "followme") {
        const he = pickEdge(e);
        if (he == null) return L.onToast(tl("vp.followPath"), true);
        const on = await exec({ cmd: "connected", id: he });
        const loose = on.ok && Array.isArray(on.faces) && on.faces.length === 0;
        const whole = loose ? await exec({ cmd: "connected", id: he, all: true }) : null;
        const edges = whole?.ok ? (whole.edges as number[]) : curveOf(he);
        st.current.op = null;
        clearPreview();
        await run({ cmd: "follow_me", face: op.face.id, edges, align: true });
        L.setSel(EMPTY);
        return;
      }
      const h = pick(e);
      if (!h?.face) return explainClosed(h, L);
      if (sel.edges.length) await run({ cmd: "follow_me", face: h.face.id, edges: sel.edges });
      else if (sel.faces.length === 1 && sel.faces[0] !== h.face.id) await run({ cmd: "follow_me", face: h.face.id, around: sel.faces[0] });
      else {
        // nothing picked: this is the profile; the path comes next
        st.current.op = { t: "followme", face: h.face };
        return L.onToast(tl("vp.followPath"));
      }
      L.setSel(EMPTY);
      return;
    };
    const downProtractor = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "rotate") {
        if (op.ref) return void (await commitRotate());
        const q = rotatePoint(E, e, op)?.p;
        if (q && q.distanceTo(op.center) > 1e-4) op.ref = q;
        return;
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "rotate", center: sn.p, n: rotateNormal(sn), ref: null, angle: 0, ids: [] };
      return;
    };
    const downMove = async ({ e, L, E, op, sel }: DownArgs) => {
      if (op?.t === "move") return void (await commitMove());
      if (op?.t === "scale") return void (await commitScale());
      if (op?.t === "rotate") {
        if (op.ref) return void (await commitRotate());
        const q = rotatePoint(E, e, op)?.p;
        if (q && q.distanceTo(op.center) > 1e-4) op.ref = q;
        return;
      }
      if (L.tool === "scale") {
        const grip = gripUnder(e);
        if (grip) {
          const { box } = scaleGrips();
          st.current.op = { t: "scale", grip, box, center: anchorOf(grip, box), factor: [1, 1, 1], axes: axesOf(grip, box), ids: selIds(sel) };
          st.current.hoverGrip = null;
          drawGrips();
          L.onMeasure(tl("tool.scale"), "1.00×");
          return;
        }
        // not on a handle: what is there gets the handles (over nothing, the selection stays)
        const he = pickEdge(e);
        const h = he == null ? pickNear(e) : null;
        const ent = h && entityOf(h);
        if (he != null) L.setSel({ ...EMPTY, edges: curveOf(he) });
        else if (ent && !sel[ent.kind].includes(ent.id)) L.setSel(toggle(EMPTY, ent.kind, ent.id, false));
        return;
      }
      // nothing selected, Move on a corner: grab just that point (the faces around it follow)
      if (L.tool === "move" && selIds(sel).length === 0 && !e.altKey && !e.ctrlKey) {
        const v = vertexUnder(e);
        if (v) {
          st.current.op = { t: "move", base: v.p, ids: [v.id], delta: new THREE.Vector3(), copy: false, vertex: { far: v.far } };
          return;
        }
      }
      // nothing selected: grab what's under the cursor
      let s2 = sel;
      if (selIds(sel).length === 0) {
        const he = pickEdge(e);
        const h = he == null ? pickNear(e) : null;
        if (he != null) s2 = { ...EMPTY, edges: curveOf(he) };
        else if (h) {
          const ent = entityOf(h);
          s2 = toggle(EMPTY, ent.kind, ent.id, false);
        } else return;
        st.current.selOverride = s2;
        L.setSel(s2);
      }
      const ids = selIds(s2);
      const sn = infer(E, e, {});
      if (L.tool === "move") st.current.op = { t: "move", base: sn.p, ids, delta: new THREE.Vector3(), copy: e.altKey || e.ctrlKey };
      else st.current.op = { t: "rotate", center: sn.p, n: rotateNormal(sn), ref: null, angle: 0, ids, copy: e.altKey || e.ctrlKey };
      return;
    };
    const downTape = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "tape") return void (await commitTape(infer(E, e, { anchor: op.p0, lock: st.current.lock }).p));
      const sn = infer(E, e, {});
      st.current.op = { t: "tape", p0: sn.p, along: (sn.kind === "on-edge" || sn.kind === "on-guide") && sn.along ? sn.along : null, cur: sn.p };
      return;
    };
    const downDimension = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "dim") {
        if (!op.b) {
          const sn = infer(E, e, { anchor: op.a, lock: st.current.lock });
          if (sn.p.distanceTo(op.a) > 1e-4) op.b = sn.p;
          return;
        }
        st.current.op = null;
        clearPreview();
        await run({ cmd: "dimension", from: arr(op.a), to: arr(op.b), offset: arr(op.off), ...(op.n ? { plane: arr(op.n) } : {}) });
        return;
      }
      const sn = infer(E, e, {});
      // a click on an edge itself (not its ends): that edge's length, ready to pull out (SketchUp)
      const he = sn.kind === "on-edge" ? pickEdge(e) : null;
      const ed = he != null ? sceneNow().edgeList.find((x) => x.id === he) : undefined;
      if (ed) {
        st.current.lock = null;
        st.current.op = { t: "dim", a: V(ed.a), b: V(ed.b), off: new THREE.Vector3(), n: null, cur: sn.p };
        return;
      }
      st.current.op = { t: "dim", a: sn.p, b: null, off: new THREE.Vector3(), n: null, cur: sn.p };
      return;
    };
    const downText = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "text") {
        st.current.op = null;
        clearPreview();
        const text = await ask(tl("vp.ask.label"), "");
        if (text?.trim()) await run({ cmd: "text", at: arr(op.cur), text: text.trim(), leader: arr(op.leader) });
        return;
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "text", leader: sn.p, cur: sn.p };
      return;
    };
    const downWall = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "wall") {
        const last = op.pts[op.pts.length - 1];
        const sn = infer(E, e, { anchor: last, lock: st.current.lock, plane: { origin: op.pts[0], normal: UP } });
        if (op.pts.length > 2 && sn.p.distanceTo(op.pts[0]) < 1e-6) return void (await commitWall(true));
        if (clicks.current >= 2) return void (await commitWall(false));
        if (sn.p.distanceTo(last) > 1e-4) op.pts.push(sn.p);
        st.current.lock = null;
        return;
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "wall", pts: [sn.p], cur: sn.p };
      return;
    };
    const downKnife = async ({ e, L, E, op }: DownArgs) => {
      if (op?.t === "knife") {
        // a double-click ends the cut there
        if (clicks.current >= 2) return void (await commitKnife(e.shiftKey));
        const last = op.pts[op.pts.length - 1];
        const sn = infer(E, e, { anchor: last, lock: st.current.lock });
        if (sn.p.distanceTo(last) > 1e-4) op.pts.push(sn.p);
        st.current.lock = null;
        return;
      }
      const sn = infer(E, e, {});
      if (!sn.face && sn.kind !== "endpoint" && sn.kind !== "midpoint" && sn.kind !== "on-edge") return L.onToast(tl("vp.clickKnife"), true);
      st.current.op = { t: "knife", pts: [sn.p], cur: sn.p };
      return;
    };
    const downSpline = async ({ e, E, op }: DownArgs) => {
      if (op?.t === "spline") {
        // a click on the first point closes the curve; a double-click ends it where it is
        if (nearSplineStart(e, op)) return void (await commitSpline(true));
        if (clicks.current >= 2) return void (await commitSpline(false));
        const last = op.pts[op.pts.length - 1];
        const sn = infer(E, e, { anchor: last, lock: st.current.lock, plane: { origin: op.pts[0], normal: op.n } });
        if (sn.p.distanceTo(last) > 1e-4) op.pts.push(sn.p);
        st.current.lock = null;
        return;
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "spline", pts: [sn.p], n: drawNormal(sn), cur: sn.p };
      return;
    };
    const downStairs = async ({ e, L, E, op }: DownArgs) => {
      if (op?.t === "stairs") {
        const d = op.cur.clone().sub(op.at);
        if (d.length() < 1e-3) return;
        st.current.op = null;
        clearPreview();
        const b = L.build;
        const r = await run({ cmd: "stairs", at: arr(op.at), rise: b.stairRise, width: b.stairWidth, direction: r4(THREE.MathUtils.radToDeg(Math.atan2(d.y, d.x))), ...stairRailingFields(b) });
        if (r.ok) L.onToast(tl("vp.risers").replace("{n}", () => String(String(r.risers))).replace("{h}", () => String(fmt(r.riser_height as number))));
        return;
      }
      const sn = infer(E, e, {});
      st.current.op = { t: "stairs", at: sn.p, cur: sn.p };
      return;
    };
    const downRoof = async ({ e, L }: DownArgs) => {
      const h = pick(e);
      if (!h?.face) return explainClosed(h, L, "vp.clickFlatTop");
      const b = L.build;
      await run({ cmd: "roof", face: h.face.id, kind: b.roofKind, pitch: b.roofPitch, overhang: b.roofOverhang });
      return;
    };
    const downSmoove = async ({ e, L, sel }: DownArgs) => {
      const h = pick(e);
      const group = h?.face?.group;
      if (group == null) return L.onToast(tl("vp.clickTerrain"), true);
      const b = L.build;
      if (L.tool === "smoove") {
        // Shift digs instead of raising
        await run({ cmd: "smoove", group, at: arr(h!.point), radius: b.smooveRadius, height: e.shiftKey ? -b.smooveHeight : b.smooveHeight });
      } else if (L.tool === "stamp") {
        const fp = sel.faces.find((f) => faceById(f)?.group !== group);
        if (fp == null) return L.onToast(tl("vp.selectFootprint"), true);
        await run({ cmd: "stamp", group, face: fp, offset: b.stampOffset });
      } else {
        if (!sel.edges.length) return L.onToast(tl("vp.selectDrape"), true);
        await run({ cmd: "drape", group, ids: sel.edges });
      }
      return;
    };
    const downInsertLoop = async ({ e, L }: DownArgs) => {
      const he = pickEdge(e);
      if (he == null) return L.onToast(tl("vp.clickLoopEdge"), true);
      // "type a count first": a count typed and not yet entered counts for this click, as SketchUp's box takes it (#352)
      const draft = L.typedDraft?.trim();
      if (draft && Number(draft) > 0) {
        await applyTyped(draft);
        L.onTypedUsed?.();
      }
      const { loop, loopT } = st.current.segs;
      st.current.loopRing = null;
      await run(loopT != null ? { cmd: "insert_loop", edge: he, t: loopT } : { cmd: "insert_loop", edge: he, count: loop });
      return;
    };
    const downFlipedge = async ({ e, L }: DownArgs) => {
      const he = pickEdge(e);
      if (he == null) return L.onToast(tl("vp.clickTriEdge"), true);
      await run({ cmd: "flip_edge", edge: he });
      return;
    };
    const downOpening = async ({ e, L }: DownArgs) => {
      const kind = L.tool === "door" ? "door" : "window";
      const h = pick(e);
      if (!h?.face) return L.onToast(tl(`vp.clickWall.${kind}`), true);
      const z = openingSize(kind);
      await run({ cmd: "opening", kind, host: h.face.id, at: arr(h.point), width: z.w, height: z.h, sill: z.sill });
      clearPreview();
      return;
    };
    const downColumn = async ({ e, L, E }: DownArgs) => {
      const sn = infer(E, e, {});
      const b = L.build;
      await run({ cmd: "column", at: arr(sn.p), size: b.columnSize, height: b.columnHeight, round: b.columnRound });
      return;
    };
    const downVPaint = async ({ e }: DownArgs) => {
      const h = pick(e);
      if (!h) return;
      const radius = brushRadius();
      const pts: [number, number, number][] = [];
      extendStroke(pts, arr(h.point), radius);
      st.current.op = { t: "vpaint", targets: [entityOf(h).id], pts, radius, erase: e.altKey };
      el.setPointerCapture(e.pointerId);
    };
    /** Texture Paint: press on a face that wears a picture; Cmd/Ctrl-click picks up the colour under the cursor. */
    const downTPaint = async ({ e, L }: DownArgs) => {
      const h = pick(e);
      if (!h) return;
      const hit = tpMaterial(h);
      const m = hit ? L.scene.materials.find((x) => x.name === hit.name) : null;
      if (!hit || !m?.texture) return L.onToast(translate(localeRef.current, "tp.noPicture"), true);
      if (e.metaKey || e.ctrlKey) {
        // eyedropper: the colour of the picture where the cursor is
        const uv = uvAt(L.scene, hit.tri, arr(h.point));
        if (!uv) return;
        try {
          const px = await decodePixels(m.texture.data);
          L.setColor(sampleRgba(px.rgba, px.w, px.h, uv));
        } catch {
          L.onToast(translate(localeRef.current, "tp.noPicture"), true);
        }
        return;
      }
      const radius = tpRadius();
      const pts: [number, number, number][] = [];
      extendStroke(pts, arr(h.point), radius);
      const run: TPaintRun = { painter: null, tris: new Float64Array(), canvas: null, tex: null, swapped: [], ready: Promise.resolve(false), frame: 0 };
      const op: Extract<Op, { t: "tpaint" }> = { t: "tpaint", mat: hit.name, pts, radius, erase: e.altKey, run };
      st.current.op = op;
      el.setPointerCapture(e.pointerId);
      const set = L.tpaint ?? DEFAULT_TPAINT;
      const brush = { color: L.color, opacity: set.opacity, hardness: set.hardness, erase: e.altKey, base: m.color as [number, number, number] };
      run.ready = decodePixels(m.texture.data).then(
        (px) => {
          if (st.current.op !== op && !op.pts.length) return false;
          const painter = new Painter(px.rgba, px.w, px.h, brush);
          run.painter = painter;
          run.tris = trisOf(live.current.scene ?? L.scene, hit.name, px.w, px.h);
          run.canvas = document.createElement("canvas");
          run.canvas.width = px.w;
          run.canvas.height = px.h;
          run.canvas.getContext("2d")!.putImageData(new ImageData(painter.cur, px.w, px.h), 0, 0);
          run.tex = new THREE.CanvasTexture(run.canvas);
          run.tex.wrapS = run.tex.wrapT = THREE.RepeatWrapping;
          run.tex.colorSpace = THREE.SRGBColorSpace;
          run.tex.anisotropy = 8;
          tpShow(run, hit.name);
          // what was dragged while the picture was being read
          painter.dab3D(run.tris, op.pts, op.radius);
          tpFlush(run);
          return true;
        },
        () => false
      );
    };
    const downPaint = async ({ e, L }: DownArgs) => {
      const h = pick(e);
      if (!h) return;
      const reach = paintReach(e, isMac());
      if (reach === "sample") {
        // eyedropper (Alt on Windows and Linux, Cmd on Mac, as in SketchUp): a texture if the face has one, else its color
        const s = L.scene;
        const i = s.triFace.indexOf(h.owner);
        if (i >= 0 && s.triTex?.[i] >= 0) return L.setPaintMaterial(s.textures[s.triTex[i]]);
        if (i >= 0) {
          L.setPaintMaterial(null);
          L.setColor([s.colors[i * 3], s.colors[i * 3 + 1], s.colors[i * 3 + 2]]);
        }
        return;
      }
      const ent = entityOf(h);
      if (ent.kind === "instances") return L.onToast(tl("vp.paintInside"), true);
      // Ctrl/Option: connected faces, the picture running on across edges; Shift: every matching face; Ctrl+Shift: the whole object
      // (the engine works out the reach; it only applies to faces, a group is painted whole as before)
      await run(paintCommand(ent.kind === "faces" ? reach : "face", ent.id, { material: L.paintMaterial, color: L.color }));
      return;
    };
    // a click erases what's under it; a drag marks every edge it passes over and erases them all on release,
    // in one step (SketchUp). Shift hides instead, Option/Ctrl softens, both unsoften.
    const downErase = async ({ e, E }: DownArgs) => {
      const he = pickEdge(e);
      const soften = e.altKey || e.ctrlKey;
      // a click on a guide line erases just that guide (#732)
      const hg = he == null && !e.shiftKey && !soften ? guideAt(E, e) : null;
      const h = he == null && hg == null ? pick(e) : null;
      const ids = he != null ? curveOf(he) : hg != null ? [hg] : [];
      st.current.op = { t: "erase", ids, marked: new Set(ids), face: h && !soften ? entityOf(h).id : null, shift: e.shiftKey, soften };
      el.setPointerCapture(e.pointerId);
      drawEraseMarks();
      return;
    };
    const downSection = async ({ e, L }: DownArgs) => {
      const h = pick(e);
      if (!h?.face) return;
      const n = V(h.face.normal).negate();
      // 1 cm into the solid behind the clicked face, keeping the far side; a named plane
      const o = h.point.clone().addScaledVector(n, 0.01);
      await L.run({ cmd: "section_plane", origin: arr(o), normal: arr(n) });
      L.setTool("select");
      return;
    };
    const downPlugin = async ({ e, L, E }: DownArgs) => {
      if (!L.pluginTool) return;
      const P = L.pluginTool;
      const sn = infer(E, e, { anchor: P.anchor ? V(P.anchor) : null, lock: st.current.lock });
      st.current.pluginDown = true;
      P.click(pluginPoint(sn, e), pluginView(e));
      return;
    };
    const downPlace = async ({ e, L, E }: DownArgs) => {
      if (!L.placeAsset) return;
      const sn = infer(E, e, {});
      const n = sn.face ? V(sn.face.normal) : UP;
      // doors and windows face out of the wall they're dropped on
      const wall = Math.abs(n.z) < 0.5;
      let rot = wall ? THREE.MathUtils.radToDeg(Math.atan2(n.y, n.x)) + 90 : 0;
      let at = sn.p.clone();
      // doors stand on the bottom of the wall they're dropped on
      if (wall && sn.face && (L.placeAsset === "door" || L.placeAsset === "garage_door")) at.z = Math.min(...sn.face.outer.map((q) => q[2]));
      const k = L.placeAsset;
      // fixtures and furniture: back against the nearest wall, one insert, one undo step
      const spot = fixtureSpot(k, sn, e.shiftKey);
      if (spot) {
        at = spot.at;
        rot = spot.rot;
      }
      // a library file, a component already in the model, or a starter asset
      // dropped on a face: doors, windows (and components set to) cut their opening there
      const host = wall && sn.face && !spot ? sn.face.id : undefined;
      let r: Reply;
      if (k.startsWith("file:")) r = await run({ cmd: "insert_file", path: k.slice(5), at: arr(at), rotate: r4(rot) });
      else if (k.startsWith("component:")) r = await run({ cmd: "place", component: Number(k.slice(10)), at: arr(at), rotate: r4(rot), host });
      else r = await run({ cmd: "insert", asset: k, at: arr(at), rotate: r4(rot), host });
      // refused (for one, a component is open for editing): leave Place mode, as the message says what to do
      if (!r.ok) {
        L.setTool("select");
        return;
      }
      const op = r.opening as { error?: string } | null | undefined;
      if (op?.error) L.onToast(tl("vp.placedNoOpening").replace("{error}", () => String(op.error)), true);
      return;
    };

    const down = async (e: PointerEvent) => {
      if (gestureEvents.has(e)) return;
      // a finger has no hover: it lands where it clicks, so the tools first see it arrive there (as a mouse would
      // have moved there), then the press. Without this a rectangle's second tap used the first tap's place.
      if (e.pointerType === "touch") move(e);
      const L = live.current;
      // PointerEvent.detail is 0 in Chromium (and WebView2), so count clicks here: the same place, quickly
      const now = e.timeStamp;
      const prev = lastDown.current;
      clicks.current = prev && e.button === prev.button && now - prev.t < 450 && Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 6 ? clicks.current + 1 : 1;
      lastDown.current = { t: now, x: e.clientX, y: e.clientY, button: e.button };
      const sp = st.current.solidPick;
      if (sp && e.button === 0 && !st.current.space) {
        // Solid Tools (SketchUp): click one solid, then the other
        const h = pickNear(e);
        const ent = h ? entityOf(h) : null;
        if (!ent || (ent.kind !== "groups" && ent.kind !== "instances")) return L.onToast(`${sp.label}: click a solid group or component (Esc stops)`, true);
        if (sp.first == null) {
          sp.first = ent.id;
          L.setSel({ ...EMPTY, [ent.kind]: [ent.id] });
          return L.onToast(`${sp.label}: now click the second solid`);
        }
        if (ent.id === sp.first) return;
        st.current.solidPick = null;
        const r = await L.run({ cmd: "solid", op: sp.op, ids: [sp.first, ent.id] });
        L.setSel(r.ok ? { ...EMPTY, groups: (r.groups as number[]) ?? [] } : EMPTY);
        return;
      }
      if (e.button === 0 && !st.current.space && (CAMERA_TOOLS.includes(L.tool) || (L.tool === "zoom" && e.shiftKey))) {
        const c = camTool.current;
        el.setPointerCapture(e.pointerId);
        rememberView();
        if (L.tool === "position") {
          // stand where you click, at eye height, facing the way you were looking
          const h = pick(e);
          const T = t.current!;
          let p: THREE.Vector3 | null = h?.point ?? null;
          if (!p) p = ray(e).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -T.groundZ), new THREE.Vector3());
          if (!p) return;
          const dir = T.controls.target.clone().sub(T.camera.position);
          dir.z = 0;
          if (dir.lengthSq() < 1e-9) dir.set(0, 1, 0);
          dir.normalize();
          const eye = p.clone().add(new THREE.Vector3(0, 0, c.eyeH));
          goTo({ eye: arr(eye), target: arr(eye.clone().addScaledVector(dir, 2)), fov: T.persp.fov });
          L.setTool("lookaround");
          L.onToast(tl("vp.standing").replace("{h}", () => String(formatLength(c.eyeH, units))));
          return;
        }
        c.drag = { x: e.clientX, y: e.clientY, at: performance.now() };
        if (L.tool === "walk") walkLoop();
        if (L.tool === "zoomwindow" || L.tool === "zoom") {
          const b = document.createElement("div");
          b.className = "select-box";
          Object.assign(b.style, { position: "fixed", left: e.clientX + "px", top: e.clientY + "px", width: "0px", height: "0px", pointerEvents: "none", zIndex: "40" });
          document.body.appendChild(b);
          c.box = b;
        }
        return;
      }
      if (curveEd.current && !st.current.space && e.button === 0) {
        // (the third click of a triple-click on the curve is not a new point)
        if (performance.now() - curveOpened.current < 350) return;
        el.setPointerCapture(e.pointerId);
        curveEd.current.pointerDown(e);
        return;
      }
      if (cageEd.current && !st.current.space && e.button === 0) {
        el.setPointerCapture(e.pointerId);
        cageEd.current.pointerDown(e);
        return;
      }
      if (e.button === 2) {
        st.current.rightDown = { x: e.clientX, y: e.clientY, t: performance.now(), held: true };
        return;
      }
      if (L.tool === "zoom" && e.button === 0) {
        st.current.zoomY = e.clientY;
        st.current.zoomAt = { clientX: e.clientX, clientY: e.clientY };
        el.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0 || st.current.space || L.tool === "orbit" || L.tool === "pan" || !L.scene) return;
      const E = env();
      const op = st.current.op;
      const sel = selNow();
      // remember the press: dragging and releasing finishes the shape (click-drag drawing)
      st.current.press = { x: e.clientX, y: e.clientY, fresh: !op };
      if (["line", "rect", "circle", "polygon", "tape", "dimension", "move", "scale", "room"].includes(L.tool)) el.setPointerCapture(e.pointerId);

      switch (L.tool) {
        case "select":
          return downSelect({ e, L: L as Live, E, op, sel });
        case "line":
          return downLine({ e, L: L as Live, E, op, sel });
        case "rect":
          return downRect({ e, L: L as Live, E, op, sel });
        case "arccenter":
        case "pie":
          return downArccenter({ e, L: L as Live, E, op, sel });
        case "arc3":
          return downArc3({ e, L: L as Live, E, op, sel });
        case "rrect":
          return downRrect({ e, L: L as Live, E, op, sel });
        case "axes":
          return downAxes({ e, L: L as Live, E, op, sel });
        case "freehand":
          return downFreehand({ e, L: L as Live, E, op, sel });
        case "circle":
        case "polygon":
          return downCircle({ e, L: L as Live, E, op, sel });
        case "torus":
          return downTorus({ e, L: L as Live, E, op, sel });
        case "arc":
          return downArc({ e, L: L as Live, E, op, sel });
        case "push":
          return downPush({ e, L: L as Live, E, op, sel });
        case "offset":
          return downOffset({ e, L: L as Live, E, op, sel });
        case "inset":
          return downInset({ e, L: L as Live, E, op, sel });
        case "wallpull":
          return downWallPull({ e, L: L as Live, E, op, sel });
        case "room":
          return downRoom({ e, L: L as Live, E, op, sel });
        case "followme":
          return downFollowme({ e, L: L as Live, E, op, sel });
        case "protractor":
          return downProtractor({ e, L: L as Live, E, op, sel });
        case "move":
        case "rotate":
        case "scale":
          return downMove({ e, L: L as Live, E, op, sel });
        case "tape":
          return downTape({ e, L: L as Live, E, op, sel });
        case "dimension":
          return downDimension({ e, L: L as Live, E, op, sel });
        case "text":
          return downText({ e, L: L as Live, E, op, sel });
        case "wall":
          return downWall({ e, L: L as Live, E, op, sel });
        case "spline":
          return downSpline({ e, L: L as Live, E, op, sel });
        case "stairs":
          return downStairs({ e, L: L as Live, E, op, sel });
        case "roof":
          return downRoof({ e, L: L as Live, E, op, sel });
        case "smoove":
        case "stamp":
        case "drape":
          return downSmoove({ e, L: L as Live, E, op, sel });
        case "flipedge":
          return downFlipedge({ e, L: L as Live, E, op, sel });
        case "insertloop":
          return downInsertLoop({ e, L: L as Live, E, op, sel });
        case "knife":
          return downKnife({ e, L: L as Live, E, op, sel });
        case "column":
          return downColumn({ e, L: L as Live, E, op, sel });
        case "door":
        case "window":
          return downOpening({ e, L: L as Live, E, op, sel });
        case "paint":
          return downPaint({ e, L: L as Live, E, op, sel });
        case "vpaint":
          return downVPaint({ e, L: L as Live, E, op, sel });
        case "tpaint":
          return downTPaint({ e, L: L as Live, E, op, sel });
        case "erase":
          return downErase({ e, L: L as Live, E, op, sel });
        case "section":
          return downSection({ e, L: L as Live, E, op, sel });
        case "plugin":
          return downPlugin({ e, L: L as Live, E, op, sel });
        case "place":
          return downPlace({ e, L: L as Live, E, op, sel });
      }
    };

    const up = async (e: PointerEvent) => {
      if (gestureEvents.has(e)) return;
      const L = live.current;
      {
        const c = camTool.current;
        if (c.drag && e.button === 0) {
          const d = c.drag;
          c.drag = null;
          if ((L.tool === "zoomwindow" || L.tool === "zoom") && c.box) {
            c.box.remove();
            c.box = null;
            const r = rect();
            const [x0, x1] = [Math.min(d.x, e.clientX), Math.max(d.x, e.clientX)];
            const [y0, y1] = [Math.min(d.y, e.clientY), Math.max(d.y, e.clientY)];
            if (x1 - x0 > 6 && y1 - y0 > 6) {
              // the box's middle comes to the middle, and the box fills the view
              const T = t.current!;
              const mid = { clientX: (x0 + x1) / 2, clientY: (y0 + y1) / 2 };
              const h = pick(mid);
              const dist = T.camera.position.distanceTo(T.controls.target);
              const rr = ray(mid);
              const target = h?.point ?? rr.at(dist, new THREE.Vector3());
              const frac = Math.max((x1 - x0) / r.width, (y1 - y0) / r.height) * 1.15; // a little margin
              const eyeDist = target.distanceTo(T.camera.position) * frac;
              const eye = target.clone().addScaledVector(rr.direction, -eyeDist);
              goTo({ eye: arr(eye), target: arr(target), fov: T.persp.fov });
              window.setTimeout(rememberView, 500);
            }
          }
          rememberView();
          return;
        }
      }
      if (curveEd.current && e.button === 0) return void curveEd.current.pointerUp();
      if (cageEd.current && e.button === 0 && (await cageEd.current.pointerUp(e))) return;
      if (e.button === 2) return void finishRight(e);
      if (st.current.pluginDown && e.button === 0) {
        st.current.pluginDown = false;
        const P = L.tool === "plugin" ? L.pluginTool : null;
        if (P?.up) P.up(pluginPoint(infer(env(), e, { anchor: P.anchor ? V(P.anchor) : null, lock: st.current.lock }), e), pluginView(e));
        return;
      }
      const op = st.current.op;
      const press = st.current.press;
      st.current.press = null;
      if (op?.t === "free") {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        return void (await commitFree());
      }
      if (op?.t === "vpaint") {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        return void (await commitVPaint());
      }
      if (op?.t === "erase") {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        st.current.op = null;
        clearPreview();
        const ids = op.ids.length ? op.ids : op.face != null ? [op.face] : [];
        if (!ids.length) return;
        if (op.soften) return void (await run({ cmd: "soften", ids, soft: !op.shift }));
        return void (await run({ cmd: op.shift ? "hide" : "delete", ids }));
      }
      if (op?.t === "tpaint") {
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        return void (await commitTPaint());
      }
      if (el.hasPointerCapture(e.pointerId) && op?.t !== "push" && op?.t !== "wallpull" && op?.t !== "box") el.releasePointerCapture(e.pointerId);
      if (press?.fresh && op && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) {
        // a press-drag-release: finish where the mouse let go
        if (op.t === "line") return void (await commitLine(op.cur));
        if (op.t === "rect") return void (await commitRect());
        if (op.t === "circle") return void (await commitCircle());
        if (op.t === "tape") return void (await commitTape(op.cur));
        if (op.t === "move") return void (await commitMove());
        if (op.t === "scale") return void (await commitScale());
        if (op.t === "room") return void (await commitRoom());
        if (op.t === "dim" && !op.b && op.cur.distanceTo(op.a) > 1e-4) {
          op.b = op.cur;
          return;
        }
      }
      if (op?.t === "push" && !op.dragged && press?.fresh && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) {
        // a quick flick with no move events in between: measure from where it let go
        op.d = closestOnLine(ray(e), op.origin, op.n).sub(op.origin).dot(op.n);
        op.dragged = true;
      }
      if (op?.t === "push" && op.dragged) {
        el.releasePointerCapture(e.pointerId);
        if (Math.abs(op.d) > 1e-3) await commitPush(); // a drag shorter than this was a click, not a push
        else op.dragged = false;
        return;
      }
      if (op?.t === "wallpull" && !op.dragged && press?.fresh && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) {
        op.d = closestOnLine(ray(e), op.origin, op.n).sub(op.origin).dot(op.n);
        op.dragged = true;
      }
      if (op?.t === "wallpull" && op.dragged) {
        el.releasePointerCapture(e.pointerId);
        if (Math.abs(op.d) > 1e-3) await commitWallPull();
        else op.dragged = false;
        return;
      }
      if (op?.t === "wallpull" && L.tool === "room" && !op.dragged) {
        // in Room mode a click on a wall (no drag) adds a door or window, instead of the click-move-click pull
        st.current.op = null;
        st.current.wall = null;
        clearPreview();
        await placeOpening(op.plan, op.origin);
        return;
      }
      if (st.current.zoomY != null) {
        st.current.zoomY = null;
        return;
      }
      if (op?.t === "box") {
        el.releasePointerCapture(e.pointerId);
        st.current.op = null;
        setBox(null);
        if (!boxDragged(op)) {
          // a click: on something it has already selected it; on nothing it clears
          if (op.mode === "replace") pickDimension(null); // a plain click lets go of any picked dimension too
          if (!op.before && op.mode === "replace") {
            L.setSel(EMPTY);
            if (L.scene?.editing != null && clicks.current < 2 && outsideOpen(e)) {
              st.current.steppedOut = true;
              void L.run({ cmd: "close" });
            }
          }
          return;
        }
        const boxed = combine(op.before ?? selNow(), boxSelect(op), op.mode);
        L.setSel(boxed);
        // dimensions are notes beside the selection, not in it: the same rubber-band picks the ones it covers, so
        // Delete takes them along with whatever geometry it caught (#445)
        const hitDims = boxDimensions(op);
        const wasDims = pickedDimensions();
        const without = (a: number[], b: number[]) => a.filter((x) => !b.includes(x));
        pickDimensions(
          op.mode === "add" ? [...wasDims, ...hitDims]
            : op.mode === "subtract" ? without(wasDims, hitDims)
              : op.mode === "toggle" ? [...without(wasDims, hitDims), ...without(hitDims, wasDims)]
                : hitDims,
          boxed,
        );
      }
    };

    /** Whether the pointer went far enough for a box rather than a click */
    function boxDragged(op: Extract<Op, { t: "box" }>): boolean {
      return Math.hypot(op.x1 - op.x0, op.y1 - op.y0) >= BOX_DRAG_PX;
    }

    /** Left-to-right drag: things fully inside. Right-to-left: anything it touches. */
    function boxSelect(op: Extract<Op, { t: "box" }>): Sel {
      const s = sceneNow();
      const cam = t.current!.camera;
      const r = rect();
      if (!r.width || !r.height) return EMPTY;
      const x = (value: number) => 2 * (value - r.left) / r.width - 1;
      const y = (value: number) => 1 - 2 * (value - r.top) / r.height;
      const viewProjection = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      return selectMarquee(s, viewProjection, {
        left: x(Math.min(op.x0, op.x1)), right: x(Math.max(op.x0, op.x1)),
        bottom: y(Math.max(op.y0, op.y1)), top: y(Math.min(op.y0, op.y1)),
      }, op.x1 < op.x0);
    }

    /** The visible dimensions whose number falls inside the box. A label is a single point, so either drag direction
     *  (window or crossing) takes it when the point is inside. */
    function boxDimensions(op: Extract<Op, { t: "box" }>): number[] {
      const s = sceneNow();
      const cam = t.current!.camera;
      const r = rect();
      if (!r.width || !r.height) return [];
      const left = Math.min(op.x0, op.x1), right = Math.max(op.x0, op.x1);
      const top = Math.min(op.y0, op.y1), bottom = Math.max(op.y0, op.y1);
      const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      const out: number[] = [];
      for (const an of s.annotations.filter(noteShown)) {
        if (an.kind !== "dimension") continue;
        const ndc = V(an.a).add(V(an.b)).multiplyScalar(0.5).add(V(an.offset)).applyMatrix4(vp);
        if (ndc.z < -1 || ndc.z > 1) continue; // behind the camera or past the far plane
        const sx = r.left + (ndc.x * 0.5 + 0.5) * r.width;
        const sy = r.top + (0.5 - ndc.y * 0.5) * r.height;
        if (sx >= left && sx <= right && sy >= top && sy <= bottom) out.push(an.id);
      }
      return out;
    }

    const key = (e: KeyboardEvent) => {
      if (live.current.paused) return;
      const typing = isTypingTarget(e.target);
      // a key pressed in a window is that window's (Space presses its button), and while one shows a preview the model under it is left alone
      const elsewhere = previewOpen() || (e.target instanceof Element && !!e.target.closest(".sheet-backdrop"));
      // let go of in a window or a field, a key held since before is only let go of: walking stops, the locked direction and
      // the orbit end, and no tool is picked
      if (e.type === "keyup" && (elsewhere || typing)) {
        camTool.current.keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key);
        if (e.key === "Shift" && st.current.shiftLock) {
          st.current.lock = null;
          st.current.shiftLock = false;
        }
        if (e.code === "Space" && st.current.space) {
          st.current.space = false;
          setOrbitButtons();
        }
        return;
      }
      if (elsewhere) return;
      // the keyboard's way to the context menu: the Menu key or Shift+F10, for the current selection
      if (e.type === "keydown" && isMenuKey(e) && !typing) {
        e.preventDefault();
        const r = rect();
        const lp = lastPointer.current;
        const inside = lp && lp.x >= r.left && lp.x <= r.right && lp.y >= r.top && lp.y <= r.bottom;
        const at = inside ? lp : { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        openMenuAt(at.x, at.y);
        return;
      }
      if (e.code === "Space" && !typing) {
        const isDown = e.type === "keydown";
        e.preventDefault();
        if (st.current.space === isDown) return;
        st.current.space = isDown;
        if (isDown) st.current.spaceUsed = false;
        else if (!st.current.spaceUsed) live.current.setTool("select"); // tap Space = Select
        setOrbitButtons();
        return;
      }
      // hold Shift to lock the direction you're inferring (SketchUp)
      if (e.key === "Shift" && !typing) {
        if (e.type === "keydown" && !e.repeat && st.current.op && st.current.lock == null && st.current.snap?.axis != null) {
          st.current.lock = st.current.snap.axis;
          st.current.shiftLock = true;
        } else if (e.type === "keyup" && st.current.shiftLock) {
          st.current.lock = null;
          st.current.shiftLock = false;
        }
        return;
      }
      if (typing) return;
      // walking: arrow keys / WASD held (Shift runs, Option walks through walls)
      if (live.current.tool === "walk" && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d", "W", "A", "S", "D", "Shift", "Alt"].includes(e.key)) {
        const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
        const c = camTool.current;
        if (e.type === "keydown") {
          if (!e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            e.stopImmediatePropagation();
            c.keys.add(k);
            walkLoop();
          }
        } else c.keys.delete(k);
        if (!["Shift", "Alt"].includes(k)) return;
      }
      if (e.type !== "keydown") return;
      if ((e.metaKey || e.ctrlKey) && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        stepView(e.key === "[" ? -1 : 1);
        return;
      }
      if (live.current.tool === "tpaint" && !e.metaKey && !e.ctrlKey && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        const L = live.current;
        L.setTPaint?.({ ...(L.tpaint ?? DEFAULT_TPAINT), radius: stepRadius(tpRadius(), e.key === "[" ? -1 : 1) });
        return;
      }
      if (live.current.tool === "vpaint" && !e.metaKey && !e.ctrlKey && (e.key === "[" || e.key === "]")) {
        // [ and ] make the brush smaller and bigger
        e.preventDefault();
        const L = live.current;
        L.setVPaint?.({ ...(L.vpaint ?? DEFAULT_VPAINT), radius: stepRadius(brushRadius(), e.key === "[" ? -1 : 1) });
        return;
      }
      const cv = curveEd.current;
      if (cv) {
        if (e.key === "Escape") return void (cv.cancelDrag() || exitCurve());
        if (e.key === "Enter") return exitCurve();
        if (!e.metaKey && !e.ctrlKey && cv.key(e)) return;
      }
      const ed = cageEd.current;
      if (ed) {
        if (e.key === "Escape") {
          if (ed.tool !== "select") ed.setTool("select");
          else if (ed.sel.size) (ed.sel.clear(), ed.draw(), ed.ui());
          else exitCage();
          return;
        }
        if (e.key === "Enter") return exitCage();
        if (!e.metaKey && !e.ctrlKey && ed.key(e)) return;
      }
      // Knife: Enter cuts (Shift+Enter cuts through to the back), Backspace takes the last point back
      if (e.key === "Enter" && st.current.op?.t === "knife") {
        e.preventDefault();
        void commitKnife(e.shiftKey);
        return;
      }
      if (e.key === "Backspace" && st.current.op?.t === "knife") {
        e.preventDefault();
        const op = st.current.op;
        if (op.pts.length > 1) op.pts.pop();
        else cancel();
        return;
      }
      if (e.key === "Enter" && st.current.op?.t === "spline") {
        e.preventDefault();
        void commitSpline(false);
        return;
      }
      if (e.key === "Enter" && st.current.op?.t === "wall") {
        e.preventDefault();
        void commitWall(false);
        return;
      }
      // a tap of Option / Ctrl during Move or Rotate turns making a copy on and off (SketchUp); held at the
      // pick-up click it starts as a copy (above, in downMove)
      if ((e.key === "Alt" || e.key === "Control") && !e.repeat) {
        const op = st.current.op;
        if (op?.t === "push") {
          e.preventDefault();
          op.keep = !op.keep;
          live.current.onToast(op.keep ? "Keeps the starting face: a new face is pulled out" : "Push/Pull: no new face");
        } else if ((op?.t === "move" && !op.vertex) || op?.t === "rotate") {
          e.preventDefault();
          op.copy = !op.copy;
          live.current.onToast(tl(op.copy ? "vp.copyKeep" : "vp.moveNoCopy"));
          if (op.t === "move") live.current.onMeasure(tl(op.copy ? "menu.copy" : "vp.m.distance"), fmt(op.delta.length()));
        }
        return;
      }
      if (e.key === "Escape" && st.current.solidPick) {
        st.current.solidPick = null;
        live.current.onToast("Solid tool stopped");
        return;
      }
      if (e.key === "Escape") {
        if (st.current.op) cancel();
        else if (pickedDimensions().length) pickDimension(null);
        else if (pickedGuide() != null) pickGuide(null);
        else if (live.current.tool === "place" || live.current.tool === "door" || live.current.tool === "window" || live.current.tool === "plugin") live.current.setTool("select");
        else if (selIds(live.current.sel).length) live.current.setSel(EMPTY); // inside a group, the first Esc only clears the pick
        else if (live.current.scene?.editing != null || live.current.scene?.activeGroup != null) live.current.run({ cmd: "close" });
        return;
      }
      // arrow keys lock the direction to an axis (press again to unlock)
      const lockKey: Record<string, Axis | null> = { ArrowRight: 0, ArrowLeft: 1, ArrowUp: 2, ArrowDown: null };
      // before the first click too, for the tools that draw or move from a point (SketchUp)
      const anchored = ["line", "move", "rotate", "tape", "wall", "spline", "dimension", "protractor"].includes(live.current.tool);
      if (e.key in lockKey && (st.current.op || anchored)) {
        e.preventDefault();
        const want = lockKey[e.key];
        st.current.lock = st.current.lock === want ? null : want;
        live.current.onToast(st.current.lock == null ? tl("vp.lockOff") : tl("vp.lockedTo").replace("{axis}", () => String(tl(`vp.axis.${["red", "green", "blue"][st.current.lock!]}`))));
      }
    };

    const padCancel = (e: PointerEvent) => {
      if (e.button === 2 || st.current.rightDown) finishRight(e);
    };
    // Touch: a second finger makes a camera gesture (TouchGestures). These run first (capture) and mark the
    // gesture's events, which the tool's handlers skip; OrbitControls, on the same canvas, still gets them.
    // Pinch zoom is OrbitControls' while a finger is down; the mouse wheel keeps our own handler above.
    const touchDown = (e: PointerEvent) => {
      st.current.finger = e.pointerType === "touch";
      t.current!.controls.enableZoom = e.pointerType === "touch";
      if (gestures.down(e, st.current.op != null) === "gesture-start" && gestures.cancelsOperation()) cancel();
      if (gestures.ignore(e)) gestureEvents.add(e);
    };
    const touchMove = (e: PointerEvent) => {
      st.current.finger = e.pointerType === "touch";
      if (gestures.ignore(e)) gestureEvents.add(e);
    };
    const touchUp = (e: PointerEvent) => {
      if (gestures.ignore(e)) gestureEvents.add(e);
      gestures.up(e);
      if (e.pointerType === "touch" && !gestures.touching()) t.current!.controls.enableZoom = false;
    };
    const leave = () => {
      setHint(null);
      if (badge.current) badge.current.style.opacity = "0";
      live.current.presence?.onCursor(null);
    };
    // Build with friends: where the pointer is in the model (what it is over, else the ground), sent on a few times a second
    let sharedAt = 0;
    const shareCursor = (e: PointerEvent) => {
      const room = live.current.presence;
      const now = performance.now();
      if (!room || now - sharedAt < PRESENCE_POINTER_MS) return;
      sharedAt = now;
      const hit = pick(e)?.point ?? ray(e).intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
      room.onCursor(hit ? [hit.x, hit.y, hit.z] : null);
    };
    el.addEventListener("pointerdown", touchDown, true);
    el.addEventListener("pointermove", touchMove, true);
    el.addEventListener("pointerup", touchUp, true);
    el.addEventListener("pointercancel", touchUp, true);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointermove", shareCursor);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointerup", up);
    el.addEventListener("contextmenu", contextEvent);
    el.addEventListener("pointercancel", padCancel);
    el.addEventListener("pointerleave", leave);
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      el.removeEventListener("pointerdown", touchDown, true);
      el.removeEventListener("pointermove", touchMove, true);
      el.removeEventListener("pointerup", touchUp, true);
      el.removeEventListener("pointercancel", touchUp, true);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointermove", shareCursor);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("contextmenu", contextEvent);
      el.removeEventListener("pointercancel", padCancel);
      el.removeEventListener("pointerleave", leave);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cursor = tool === "orbit" ? "grab" : tool === "select" ? "default" : "crosshair";
  return (
    <div className="viewport" ref={host} style={{ cursor }}>
      {backdrop && <img className="backdrop" src={backdrop} alt="" />}
      <AxisGizmo
        camera={gizmoCamera}
        onOrbit={orbitBy}
        onLook={lookAlong}
        onDrag={(on) => {
          if (on && backdropOn.current) showBackdrop(null);
          rememberView();
        }}
      />
      {/* over the model, not in the top bar: there it had no room in longer languages, and ended up under the workspace tabs */}
      {!props.paused && (props.scene?.editing != null || props.scene?.activeGroup != null) && (
        <div className="editing-bar">
          <button className="editing-pill" onClick={() => void props.run({ cmd: "close" })}>
            {tl(props.scene.editing != null ? "app.editingComponent" : "app.editingGroup")}
          </button>
        </div>
      )}
      {coach && coach.step && !cageUi && !curveUi && props.styles.help !== false && (
        <div className="coach" aria-live="polite">
          <div className="coach-head">
            <span className="coach-icon">{(Icons as unknown as Record<string, () => React.ReactNode>)[tool]?.()}</span>
            <b>{coach.title}</b>
            {props.onHideHelp && (
              <button className="coach-hide" onClick={props.onHideHelp} aria-label={tl("vp.hideHelp")} title={tl("vp.hideHelpTip")}>
                ×
              </button>
            )}
          </div>
          <div className="coach-step">{coach.step}</div>
          {coach.keys.length > 0 && (
            <div className="coach-keys">
              {coach.keys.map(([k, what]) => (
                <span key={k}>
                  <kbd>{k}</kbd> {what}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
      {tool !== "select" && (
        <div className="cursor-badge" ref={badge}>
          {(Icons as unknown as Record<string, () => React.ReactNode>)[tool]?.()}
        </div>
      )}
      {props.quad && (
        <div className="quad-panes" aria-hidden>
          {PANES.map((name, i) => (
            <div key={name} className={`quad-pane${i === quadActive ? " active" : ""}`} data-pane={name}>
              <span>{tl(paneNames[i] ?? (name === "persp" ? "menu.perspective" : `menu.view.${name}`))}</span>
            </div>
          ))}
        </div>
      )}
      <div className="labels" ref={labelLayer} />
      {curveUi && curveEd.current && <CurveBar ui={curveUi} ed={curveEd.current} onDone={exitCurve} />}
      {cageUi && cageEd.current && <CageBar ui={cageUi} ed={cageEd.current} onDone={exitCage} />}
      {hint && (
        <div className="snap" style={{ left: hint.x + paneOffset().x, top: hint.y + paneOffset().y }}>
          <span className={`snap-dot ${hint.kind}`} />
          {hint.label && <span className="snap-label">{snapLabel(hint.label, tl)}</span>}
        </div>
      )}
      {box && (
        <div
          className={`select-box ${box.x1 < box.x0 ? "crossing" : ""}`}
          style={{ left: Math.min(box.x0, box.x1) + paneOffset().x, top: Math.min(box.y0, box.y1) + paneOffset().y, width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0) }}
        />
      )}
      {placeAsset && tool === "place" && <div className="mode-pill">{tl("vp.placing").replace("{name}", () => String(fixtureOf(placeAsset) ? translate(language, `fixture.${placeAsset}`) : TEXTURING_SET.some((m) => m.key === placeAsset) ? translate(language, `texset.${placeAsset}`) : placeAsset.startsWith("file:") ? fileLabel(placeAsset.slice(5)) : placeAsset.replace("_", " ")))}</div>}
    </div>
  );
}
