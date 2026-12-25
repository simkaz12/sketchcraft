// The view's per-move maths, which is Rust (viewmath/, #729): the engine uses the same code, so what is previewed is what
// is made. It runs here as a small WebAssembly module, called directly, because an engine command is a round trip and a
// drag can't wait for one. This file only carries numbers across: new maths goes in viewmath/src, not here.
//
// The module doesn't allocate: the page writes the numbers past `__heap_base`, and reads the answer from the room it left.
import { VIEWMATH } from "./viewmath.wasm";

export type P3 = [number, number, number];

interface Exports {
  memory: WebAssembly.Memory;
  __heap_base: WebAssembly.Global;
  spline(pts: number, n: number, closed: number, segments: number, out: number, room: number): number;
  opening(outer: number, n: number, given: number, out: number): number;
  snap_given(): number;
  snap_found(): number;
  snap_scene(edges: number, nEdges: number, guides: number, nGuides: number, points: number, nPoints: number, counts: number, nCounts: number, out: number, room: number): void;
  snap_crossings(): number;
  snap(): number;
  snap_guide(half: number): number;
  snap_forget(all: number): void;
  snap_remembers(): number;
  marquee(given: number, crossing: number, xyz: number, corners: number, owners: number, n: number, marks: number, nMarks: number): void;
  dabs(tris: number, nTris: number, dabs: number, nDabs: number, radius: number, hardness: number, w: number, h: number, out: number, room: number, reached: number): number;
  smooth_room(n: number, f: number, c: number, levels: number): number;
  smooth(points: number, n: number, sizes: number, f: number, corners: number, creased: number, c: number, levels: number, out: number): number;
  paper_arc(given: number, out: number): number;
  paper_dim(points: number, n: number, along: number, baseline: number, offset: number, out: number): void;
  paper_dim_offset(points: number, n: number, along: number, x: number, y: number): number;
  paper_title_block(w: number, h: number, out: number): void;
  photo_sizes(given: number, lines: number, n: number, lengths: number, out: number): number;
  turn_between(at: number): number;
  turn_split(matrix: number, out: number): void;
  turn_keyed(pose: number, given: number, edit: number, by: number): void;
  length_label(m: number, units: number, out: number): number;
  length_typed(text: number, n: number, units: number): number;
  lengths_typed(text: number, n: number, units: number, out: number, room: number): number;
  paper_snap(r: number, handle: number, px: number, py: number, lines: number, nx: number, ny: number, grid: number, near: number, out: number): void;
  paper_snap_point(px: number, py: number, points: number, n: number, near: number): number;
  paper_straight(ax: number, ay: number, px: number, py: number, out: number): void;
  lay_after(m: number, first: number): void;
  lay_apply(m: number, points: number, n: number): void;
  lay_turn(x: number, y: number, degrees: number, sx: number, sy: number, out: number): void;
  lay_flat(m: number): number;
  lay_plane(normal: number, points: number, picture: number, n: number, out: number): number;
  lay_pins(plane: number, picture: number, n: number, w: number, h: number, out: number): number;
  lay_hit(plane: number, ray: number, out: number): number;
  lay_world(plane: number, x: number, y: number, out: number): void;
  lay_drag(pins: number, pin: number, dx: number, dy: number, out: number): void;
  lay_op(pins: number, op: number, degrees: number, out: number): number;
  lay_picture(plane: number, m: number): number;
  lay_perspective(w: number, h: number, to: number, out: number): number;
  closest(ox: number, oy: number, oz: number, rx: number, ry: number, rz: number, x: number, y: number, z: number, dx: number, dy: number, dz: number): number;
}

let wasm: Exports | null = null;

/** Start it. Where the web view blocks WebAssembly (macOS 10.15's doesn't know the policy word that allows it, #665), the
 *  same module as plain JavaScript, made from the same Rust; `plain` asks for that one (the tests). */
export async function loadViewMath(plain = false): Promise<void> {
  if (wasm && !plain) return;
  loaded = null;
  kept = 0;
  if (!plain) {
    try {
      const bytes = Uint8Array.from(atob(VIEWMATH), (c) => c.charCodeAt(0));
      wasm = (await WebAssembly.instantiate(bytes)).instance.exports as unknown as Exports;
      return;
    } catch {
      /* blocked, or no WebAssembly */
    }
  }
  wasm = (await import("./viewmath.plain")) as unknown as Exports;
}

const PAGE = 65536;
const POINT = 24; // three f64
/** the scene to snap to stays in the memory, below what a call writes: it takes this many bytes */
let kept = 0;

const start = (w: Exports) => Math.ceil((w.__heap_base.value as number) / 8) * 8;
function grow(w: Exports, end: number) {
  const short = end - w.memory.buffer.byteLength;
  if (short > 0) w.memory.grow(Math.ceil(short / PAGE));
}
/** Room for `points` points: where it starts, and the memory as numbers (`at` says where a place is in them). */
function room(w: Exports, points: number): { base: number; f64: Float64Array } {
  const base = start(w) + kept;
  grow(w, base + points * POINT);
  return { base, f64: new Float64Array(w.memory.buffer) };
}
// (plain loops: `Array.from` and `set` here took longer than the maths)
function put(f64: Float64Array, ptr: number, pts: readonly ArrayLike<number>[]) {
  let j = ptr / 8;
  for (const p of pts) {
    f64[j++] = p[0];
    f64[j++] = p[1];
    f64[j++] = p[2];
  }
}
function take(f64: Float64Array, ptr: number, n: number): P3[] {
  const out: P3[] = new Array(n);
  for (let i = 0, j = ptr / 8; i < n; i++, j += 3) out[i] = [f64[j], f64[j + 1], f64[j + 2]];
  return out;
}

// ---- the Curve tool (viewmath/src/curve.rs) ---------------------------------

/** What the Curve tool uses until a number is typed (pieces between each two clicked points). */
export const DEFAULT_SPLINE_SEGMENTS = 12;
/** The engine's cap on pieces per span; typed numbers are held to it. */
export const MAX_SPAN_SEGMENTS = 256;

/** A typed segment count, as the engine will take it (whole number, 1 to 256); null when it is not one. */
export function segmentCount(raw: number): number | null {
  if (!Number.isFinite(raw)) return null;
  return Math.min(MAX_SPAN_SEGMENTS, Math.max(1, Math.round(raw)));
}

/** Points along the curve through `points`: `segments` pieces a span, the clicked points exactly. `closed` ends on the first
 *  point. Too few points for a curve: those there are. */
export function splinePoints(points: P3[], closed: boolean, segments: number): P3[] {
  const k = segmentCount(segments);
  if (!wasm || k == null) return points;
  const n = points.length;
  const most = n * k + 1;
  const { base, f64 } = room(wasm, n + most);
  put(f64, base, points);
  const out = base + n * POINT;
  const made = wasm.spline(base, n, closed ? 1 : 0, k, out, most);
  return made > 0 ? take(f64, out, made) : take(f64, base, -made);
}

/** `splinePoints` for a curve with sharp corners (#939), as the engine draws it (core/src/curveedit.rs `through`): it stops at
 *  each corner and starts afresh, and is one straight edge between two of them. `spans`: which stretch each edge is in. */
export function corneredPoints(points: P3[], corners: boolean[], closed: boolean, segments: number): { line: P3[]; spans: number[] } {
  const n = points.length;
  const bends = points.map((_, i) => i).filter((i) => corners[i] && (closed || (i > 0 && i < n - 1)));
  if (!bends.length) {
    const line = splinePoints(points, closed, segments);
    return { line, spans: line.slice(1).map((_, i) => Math.floor(i / segments)) };
  }
  const stops = closed ? [...bends, bends[0] + n] : [0, ...bends, n - 1];
  const each: P3[][] = Array.from({ length: closed ? n : n - 1 }, () => []);
  for (let s = 0; s + 1 < stops.length; s++) {
    const [from, to] = [stops[s], stops[s + 1]];
    const part = Array.from({ length: to - from + 1 }, (_, i) => points[(from + i) % n]);
    const line = part.length === 2 ? part : splinePoints(part, false, segments);
    const k = Math.max(1, Math.round((line.length - 1) / (to - from)));
    line.slice(0, -1).forEach((p, i) => each[(from + Math.min(to - from - 1, Math.floor(i / k))) % n].push(p));
  }
  const line = each.flat();
  line.push(points[closed ? 0 : n - 1]);
  return { line, spans: each.flatMap((e, i) => e.map(() => i)) };
}

// ---- the Door and Window tools (viewmath/src/opening.rs) --------------------

export type OpeningSpot = { ok: true; corners: [P3, P3, P3, P3] } | { ok: false; why: string };

/** Where a `w` x `h` door or window goes on an upright face `outer` (outward `normal`), near `point`. */
export function openingSpot(kind: "door" | "window", outer: P3[], normal: P3, point: P3, w: number, h: number, sill: number): OpeningSpot {
  const no = (why: string): OpeningSpot => ({ ok: false, why });
  if (!wasm) return no("Hover the side of a wall");
  const n = outer.length;
  const { base, f64 } = room(wasm, n + 3 + 4);
  put(f64, base, outer);
  const given = base + n * POINT;
  put(f64, given, [normal, point, [w, h, kind === "door" ? 0 : sill]]);
  const out = given + 3 * POINT;
  const said = wasm.opening(base, n, given, out);
  if (said === 0) return { ok: true, corners: take(f64, out, 4) as [P3, P3, P3, P3] };
  return no(said === 1 ? "Hover the side of a wall" : said === 2 ? `Wider than this wall (${f64[out / 8].toFixed(2)} m)` : "Doesn't fit under the top of the wall");
}

// ---- snapping (viewmath/src/snap.rs) ----------------------------------------

/** What there is to snap to: the parts of the engine's scene that count. */
export interface SnapScene {
  edges: ArrayLike<number>;
  edgeList?: readonly { curve?: number | null; a: ArrayLike<number>; b: ArrayLike<number> }[];
  guides?: readonly { p: ArrayLike<number>; dir: ArrayLike<number> | null }[];
  axes?: readonly ArrayLike<number>[] | null;
}
/** most guide crossings kept for a scene (many edges under many guides must not make a move slow) */
export const MAX_GUIDE_CROSSINGS = 2000;

/** the scene that is in the memory now */
let loaded: { scene: SnapScene; crossings: number } | null = null;

/** Put a scene in the memory, unless it is there. `origin` and `axes` are the drawing axes, for the guides' crossings. */
function load(w: Exports, s: SnapScene, origin: ArrayLike<number>, axes: readonly ArrayLike<number>[]) {
  if (loaded?.scene === s) return;
  const guides = s.guides ?? [];
  const curves = new Map<number, ArrayLike<number>[]>();
  for (const e of s.edgeList ?? []) {
    if (e.curve == null) continue;
    const pts = curves.get(e.curve);
    if (pts) pts.push(e.a, e.b);
    else curves.set(e.curve, [e.a, e.b]);
  }
  let points = 0;
  for (const c of curves.values()) points += c.length;
  const crossings = guides.some((g) => g.dir) ? MAX_GUIDE_CROSSINGS : 0;
  const nEdges = Math.floor(s.edges.length / 6);
  const edgesAt = start(w);
  const guidesAt = edgesAt + nEdges * 24;
  const pointsAt = guidesAt + guides.length * 2 * POINT;
  const crossingsAt = pointsAt + points * POINT;
  const countsAt = crossingsAt + crossings * POINT; // only needed here, so a call may write over it
  grow(w, countsAt + curves.size * 4);
  new Float32Array(w.memory.buffer, edgesAt, nEdges * 6).set(s.edges.length === nEdges * 6 ? s.edges : Array.from(s.edges).slice(0, nEdges * 6));
  const f64 = new Float64Array(w.memory.buffer);
  put(f64, guidesAt, guides.flatMap((g) => [g.p, g.dir ?? [0, 0, 0]]));
  const counts = new Uint32Array(w.memory.buffer, countsAt, curves.size);
  let at = pointsAt, i = 0;
  for (const c of curves.values()) {
    put(f64, at, c);
    at += c.length * POINT;
    counts[i++] = c.length;
  }
  put(f64, w.snap_given() + GIVEN.origin * 8, [origin, ...axes]);
  w.snap_scene(edgesAt, nEdges, guidesAt, guides.length, pointsAt, points, countsAt, curves.size, crossingsAt, crossings);
  kept = countsAt - edgesAt;
  loaded = { scene: s, crossings: crossingsAt };
}

// where things are in Given and Found (viewmath/src/wasm.rs), in numbers of 8 bytes
const GIVEN = { matrix: 0, size: 16, cursor: 18, ray: 20, origin: 26, axes: 29, ground: 38, lock: 39, anchor: 40, plane: 43, distance: 49, at: 50, normal: 53, sheet: 56, scans: 62, scan: 63 };
const FOUND = { kind: 0, word: 1, named: 2, axis: 3, axis2: 4, face: 5, p: 6, normal: 9, from: 12, from2: 15, along: 18, edge: 21 };

/** The view and the cursor in it. `matrix` is the camera's projection times its view matrix. */
export interface SnapView {
  matrix: ArrayLike<number>;
  size: [number, number];
  cursor: [number, number];
  ray: [P3, P3];
  origin: ArrayLike<number>;
  axes: readonly ArrayLike<number>[];
}
/** A plane: a point on it and its normal. */
type PlaneAt = [ArrayLike<number>, ArrayLike<number>];
export interface SnapAsk {
  ground: number;
  anchor?: ArrayLike<number> | null;
  lock?: number | null;
  plane?: PlaneAt | null;
  hit?: { at: ArrayLike<number>; distance: number; normal: ArrayLike<number> | null; sheet: PlaneAt | null } | null;
  /** the point of a scan under the cursor: only looked for when it is needed */
  scan?: () => ArrayLike<number> | null;
}
export interface SnapFound {
  kind: number;
  word: number;
  /** the axis the label names */
  named: number | null;
  axis: number | null;
  axis2: number | null;
  /** on the face under the cursor */
  face: boolean;
  p: P3;
  normal: P3;
  from: P3 | null;
  from2: P3 | null;
  along: P3 | null;
  edge: [P3, P3] | null;
}
const NONE = [NaN, NaN, NaN];

/** Write the view, with the scene in place: where Given starts, in numbers. */
function look(w: Exports, s: SnapScene, v: SnapView): { f64: Float64Array; g: number } {
  load(w, s, v.origin, v.axes);
  const f64 = new Float64Array(w.memory.buffer);
  const g = w.snap_given() / 8;
  for (let i = 0; i < 16; i++) f64[g + i] = v.matrix[i];
  f64[g + GIVEN.size] = v.size[0];
  f64[g + GIVEN.size + 1] = v.size[1];
  f64[g + GIVEN.cursor] = v.cursor[0];
  f64[g + GIVEN.cursor + 1] = v.cursor[1];
  put(f64, (g + GIVEN.ray) * 8, [v.ray[0], v.ray[1], v.origin, v.axes[0], v.axes[1], v.axes[2]]);
  return { f64, g };
}

/** What the cursor means in the scene. It remembers what the cursor rested on, to line up with later. */
export function snap(s: SnapScene, v: SnapView, ask: SnapAsk): SnapFound | null {
  if (!wasm) return null;
  const { f64, g } = look(wasm, s, v);
  const { hit, plane } = ask;
  f64[g + GIVEN.ground] = ask.ground;
  f64[g + GIVEN.lock] = ask.lock ?? -1;
  put(f64, (g + GIVEN.anchor) * 8, [ask.anchor ?? NONE, plane?.[0] ?? NONE, plane?.[1] ?? NONE]);
  f64[g + GIVEN.distance] = hit ? hit.distance : NaN;
  if (hit) put(f64, (g + GIVEN.at) * 8, [hit.at, hit.normal ?? NONE, hit.sheet?.[0] ?? NONE, hit.sheet?.[1] ?? NONE]);
  f64[g + GIVEN.scans] = ask.scan ? 1 : 0;
  if (!wasm.snap()) {
    const q = ask.scan?.() ?? null;
    f64[g + GIVEN.scans] = q ? 2 : 0;
    if (q) put(f64, (g + GIVEN.scan) * 8, [q]);
    wasm.snap();
  }
  const o = wasm.snap_found() / 8;
  const point = (i: number): P3 => [f64[o + i], f64[o + i + 1], f64[o + i + 2]];
  const maybe = (i: number) => (Number.isNaN(f64[o + i]) ? null : point(i));
  const axis = (i: number) => (f64[o + i] < 0 ? null : f64[o + i]);
  const edge = maybe(FOUND.edge);
  return {
    kind: f64[o + FOUND.kind],
    word: f64[o + FOUND.word],
    named: axis(FOUND.named),
    axis: axis(FOUND.axis),
    axis2: axis(FOUND.axis2),
    face: f64[o + FOUND.face] === 1,
    p: point(FOUND.p),
    normal: point(FOUND.normal),
    from: maybe(FOUND.from),
    from2: maybe(FOUND.from2),
    along: maybe(FOUND.along),
    edge: edge && [edge, point(FOUND.edge + 3)],
  };
}

/** Which of the scene's guides is under the cursor, or -1. `half`: how far each way a guide line is drawn (m). */
export function guideUnder(s: SnapScene, v: SnapView, half: number): number {
  if (!wasm) return -1;
  look(wasm, s, v);
  return wasm.snap_guide(half);
}

/** The points where the scene's guide lines cross each other, an edge or a drawing axis (#732). */
export function crossingsOf(s: SnapScene, origin: ArrayLike<number>, axes: readonly ArrayLike<number>[]): P3[] {
  if (!wasm) return [];
  load(wasm, s, origin, axes);
  return take(new Float64Array(wasm.memory.buffer), loaded!.crossings, wasm.snap_crossings());
}

/** Forget every point and edge the cursor rested on, or (given a scene) those it no longer has. */
export function forgetRested(s?: SnapScene, origin?: ArrayLike<number>, axes?: readonly ArrayLike<number>[]) {
  if (!wasm?.snap_remembers()) return;
  if (s && origin && axes) load(wasm, s, origin, axes);
  wasm.snap_forget(s ? 0 : 1);
}

/** How far along `d` from `o` that line comes closest to the ray (`ro`, `rd`). */
export function closestAlong(ro: XYZ, rd: XYZ, o: XYZ, d: XYZ): number {
  return wasm ? wasm.closest(ro.x, ro.y, ro.z, rd.x, rd.y, rd.z, o.x, o.y, o.z, d.x, d.y, d.z) : 0;
}
interface XYZ { x: number; y: number; z: number }

// ---- lengths in words (viewmath/src/units.rs) -------------------------------

/** the units by name, in the order the Rust has them */
const UNIT_ORDER = ["m", "cm", "mm", "ft", "in"];
const unitNumber = (units: string) => Math.max(0, UNIT_ORDER.indexOf(units));
/** most letters of a typed value that are read, and the bytes one can take */
const MOST_TYPED = 200;

/** The text in the memory: where it is and how long. Null: too long to be a typed length. */
function letters(w: Exports, text: string): { base: number; n: number; out: number } | null {
  if (text.length > MOST_TYPED) return null;
  const bytes = new TextEncoder().encode(text);
  // and after it, room for a length from every letter
  const out = Math.ceil(bytes.length / 8) * 8;
  const { base } = room(w, Math.ceil((out + MOST_TYPED * 8) / POINT));
  new Uint8Array(w.memory.buffer).set(bytes, base);
  return { base, n: bytes.length, out: base + out };
}

export function lengthLabel(m: number, units: string): string {
  if (!wasm) return "";
  const { base } = room(wasm, 3);
  const n = wasm.length_label(m, unitNumber(units), base);
  return String.fromCharCode(...new Uint8Array(wasm.memory.buffer, base, n));
}

/** One typed length in meters, or NaN. */
export function typedLength(text: string, units: string): number {
  const t = wasm && letters(wasm, text);
  return t ? wasm!.length_typed(t.base, t.n, unitNumber(units)) : NaN;
}

export function typedLengths(text: string, units: string): number[] {
  const t = wasm && letters(wasm, text);
  if (!t) return [];
  const n = wasm!.lengths_typed(t.base, t.n, unitNumber(units), t.out, MOST_TYPED);
  return Array.from(new Float64Array(wasm!.memory.buffer, t.out, n));
}

// ---- the selection rectangle (viewmath/src/marquee.rs) ----------------------

/** Triangles (`corners` 3) or lines (2), their corners' coordinates in a row, and whose each is: a place in the list of
 *  things that may be selected, or NOBODY. */
export interface Pieces {
  corners: 2 | 3;
  xyz: ArrayLike<number>;
  owners: Uint32Array;
}
export const NOBODY = 0xffffffff;
/** pieces copied over at a time, so that a big model doesn't have to be in the memory twice */
const AT_A_TIME = 16384;

/** Which of `things` things the rectangle takes: those wholly inside it or (`crossing`) those it touches. `matrix` is the
 *  camera's projection times its view matrix; the rectangle is in the view, -1 to 1 each way. */
export function marqueeTakes(matrix: ArrayLike<number>, rect: { left: number; right: number; bottom: number; top: number }, crossing: boolean, things: number, all: Pieces[]): boolean[] {
  if (!wasm || !things) return [];
  const bytes = 160 + AT_A_TIME * (36 + 4) + things;
  const { base, f64 } = room(wasm, Math.ceil(bytes / POINT));
  for (let i = 0; i < 16; i++) f64[base / 8 + i] = matrix[i];
  f64.set([rect.left, rect.right, rect.bottom, rect.top], base / 8 + 16);
  const ownersAt = base + 160, xyzAt = ownersAt + AT_A_TIME * 4, marksAt = xyzAt + AT_A_TIME * 36;
  const buffer = wasm.memory.buffer;
  const marks = new Uint8Array(buffer, marksAt, things).fill(0);
  const ownersTo = new Uint32Array(buffer, ownersAt, AT_A_TIME);
  const xyzTo = new Float32Array(buffer, xyzAt, AT_A_TIME * 9);
  for (const { corners, xyz, owners } of all) {
    const each = corners * 3;
    const pieces = Math.min(owners.length, Math.floor(xyz.length / each));
    for (let from = 0; from < pieces; from += AT_A_TIME) {
      const n = Math.min(AT_A_TIME, pieces - from);
      ownersTo.set(owners.subarray(from, from + n));
      if (xyz instanceof Float32Array) xyzTo.set(xyz.subarray(from * each, (from + n) * each));
      else for (let i = 0; i < n * each; i++) xyzTo[i] = xyz[from * each + i];
      wasm.marquee(base, crossing ? 1 : 0, xyzAt, corners, ownersAt, n, marksAt, things);
    }
  }
  return Array.from(marks, (m) => m === 1);
}

// ---- the Texture Paint brush (viewmath/src/brush.rs) ------------------------

/** numbers a triangle takes: its corners in metres, then where each lands on the picture, in pixels */
export const PAINT_TRI = 15;
const TRIS_AT_A_TIME = 4096;
const TEXELS_AT_A_TIME = 65536;

/** The texels dabs reach on a `w` x `h` picture, each with its weight (0 to 1): `each(place in the picture, weight)`. With
 *  `tris` (PAINT_TRI numbers each), dabs on the model and a radius in metres; with null, straight on the picture: texture
 *  coordinates, and a radius in tiles of its width. */
export function brushTexels(tris: Float64Array | null, dabs: readonly ArrayLike<number>[], radius: number, hardness: number, w: number, h: number, each: (at: number, weight: number) => void): void {
  if (!wasm || !dabs.length || !(radius > 0)) return;
  const texels = Math.max(TEXELS_AT_A_TIME, w);
  const size = tris ? 3 : 2;
  const nTris = tris ? tris.length / PAINT_TRI : 0;
  const trisRoom = Math.min(nTris, TRIS_AT_A_TIME) * PAINT_TRI * 8;
  const { base, f64 } = room(wasm, Math.ceil((16 + trisRoom + dabs.length * size * 8 + texels * 8) / POINT));
  const trisAt = base + 16, dabsAt = trisAt + trisRoom, outAt = dabsAt + dabs.length * size * 8;
  dabs.forEach((d, i) => {
    for (let k = 0; k < size; k++) f64[dabsAt / 8 + i * size + k] = d[k];
  });
  const reached = new Int32Array(wasm.memory.buffer, base, 4);
  const at = new Uint32Array(wasm.memory.buffer, outAt, texels * 2);
  const weight = new Float32Array(wasm.memory.buffer, outAt, texels * 2);
  for (let from = 0; from === 0 || from < nTris; from += TRIS_AT_A_TIME) {
    const part = tris?.subarray(from * PAINT_TRI, (from + TRIS_AT_A_TIME) * PAINT_TRI);
    if (tris && !part?.length) return;
    if (part) f64.set(part, trisAt / 8);
    reached.set([0, 0, -1, 0]);
    while (!reached[3]) {
      const n = wasm.dabs(trisAt, part ? part.length / PAINT_TRI : 0, dabsAt, dabs.length, radius, hardness, w, h, outAt, texels, base);
      for (let i = 0; i < n; i++) each(at[i * 2], weight[i * 2 + 1]);
    }
  }
}

// ---- smoothing a cage (viewmath/src/smooth.rs) ------------------------------

/** A cage smoothed `levels` times, as the engine builds it: triangles, two for each quad, nine numbers each, in the order
 *  of the cage's faces. A face of k corners gives k quads, and four times as many for each level past the first.
 *  `creased`: the point pairs of the edges that stay sharp. */
export function smoothCage(points: readonly ArrayLike<number>[], faces: readonly (readonly number[])[], creased: readonly (readonly number[])[], levels: number): Float32Array<ArrayBuffer> {
  const corners = faces.reduce((sum, f) => sum + f.length, 0);
  if (!wasm || !corners || levels < 1) return new Float32Array();
  const n = points.length;
  const quads = corners * 4 ** (levels - 1);
  const given = n * POINT + (faces.length + corners) * 4 + corners;
  const outIn = Math.ceil(given / 8) * 8;
  const { base, f64 } = room(wasm, Math.ceil((outIn + quads * 72 + wasm.smooth_room(n, faces.length, corners, levels)) / POINT));
  put(f64, base, points);
  const sizesAt = base + n * POINT, cornersAt = sizesAt + faces.length * 4, creasedAt = cornersAt + corners * 4, out = base + outIn;
  const u32 = new Uint32Array(wasm.memory.buffer);
  const sharp = new Set(creased.map(([a, b]) => Math.min(a, b) * n + Math.max(a, b)));
  const marks = new Uint8Array(wasm.memory.buffer, creasedAt, corners);
  let at = 0;
  faces.forEach((f, i) => {
    u32[sizesAt / 4 + i] = f.length;
    f.forEach((a, k) => {
      const b = f[(k + 1) % f.length];
      marks[at] = sharp.has(Math.min(a, b) * n + Math.max(a, b)) ? 1 : 0;
      u32[cornersAt / 4 + at++] = a;
    });
  });
  const made = wasm.smooth(base, n, sizesAt, faces.length, cornersAt, creasedAt, corners, levels, out);
  return new Float32Array(wasm.memory.buffer, out, made * 18).slice();
}

// ---- sheets of paper (viewmath/src/paper.rs): millimetres from the top left -

export type P2 = [number, number];
function put2(f64: Float64Array, ptr: number, pts: readonly P2[]) {
  pts.forEach((p, i) => {
    f64[ptr / 8 + i * 2] = p[0];
    f64[ptr / 8 + i * 2 + 1] = p[1];
  });
}

/** The arc through three points (its start, a point on it, its end): centre, radius, start angle, signed sweep. Null when
 *  they are in a line or two are the same. */
export function arcThrough(a: P2, m: P2, b: P2): { c: P2; r: number; a0: number; sweep: number } | null {
  if (!wasm) return null;
  const { base, f64 } = room(wasm, 4);
  put2(f64, base, [a, m, b]);
  const out = base + 48;
  if (!wasm.paper_arc(base, out)) return null;
  const [x, y, r, a0, sweep] = f64.subarray(out / 8, out / 8 + 5);
  return { c: [x, y], r, a0, sweep };
}

const way = (mode: string | undefined) => (mode === "horizontal" ? 0 : mode === "vertical" ? 1 : 2);

/** A dimension's line for each span, as the sheet draws them: from point to point, or ("baseline") all from the first. */
export function dimSpans(pts: readonly P2[], mode: string | undefined, offset: number): [P2, P2][] {
  const n = pts.length;
  if (!wasm || n < 2) return [];
  const { base, f64 } = room(wasm, n * 2);
  put2(f64, base, pts);
  const out = base + n * 16;
  wasm.paper_dim(base, n, way(mode), mode === "baseline" ? 1 : 0, offset, out);
  return Array.from({ length: n - 1 }, (_, i) => {
    const [x0, y0, x1, y1] = f64.subarray(out / 8 + i * 4, out / 8 + i * 4 + 4);
    return [[x0, y0], [x1, y1]];
  });
}

/** The `offset_mm` that puts a dimension's line through the paper point `at`. */
export function dimOffsetAt(pts: readonly P2[], mode: string | undefined, at: P2): number {
  if (!wasm) return 8;
  const { base, f64 } = room(wasm, pts.length);
  put2(f64, base, pts);
  return wasm.paper_dim_offset(base, pts.length, way(mode), at[0], at[1]);
}

/** Where the title block is on a page: its frame, and the project and page-name rows (x, y, width, height). */
export function titleBlock(w: number, h: number): Record<"rect" | "project" | "title", [number, number, number, number]> {
  if (!wasm) return { rect: [0, 0, 0, 0], project: [0, 0, 0, 0], title: [0, 0, 0, 0] };
  const { base, f64 } = room(wasm, 2);
  wasm.paper_title_block(w, h, base);
  const [x, y, tw, th, row] = f64.subarray(base / 8, base / 8 + 5);
  return { rect: [x, y, tw, th], project: [x, y, tw, row], title: [x, y + row, tw, th - row] };
}

// ---- turns (viewmath/src/turn.rs): degrees about X, then Y, then Z ----------

export interface Pose {
  position: P3;
  rotation: P3;
  scale: P3;
}

/** The one turn that takes something turned `from` to turned `to` (what the Rotate command takes). */
export function turnBetween(from: P3, to: P3): { axis: P3; angle: number } {
  if (!wasm) return { axis: [0, 0, 1], angle: 0 };
  const { base, f64 } = room(wasm, 2);
  put(f64, base, [from, to]);
  const angle = wasm.turn_between(base);
  return { axis: take(f64, base, 1)[0], angle };
}

const pose = (f64: Float64Array, at: number): Pose => {
  const [position, rotation, scale] = take(f64, at, 3);
  return { position, rotation, scale };
};

/** A component's transform (16 numbers by columns) as its position, turn and size along its own axes. */
export function splitTransform(t: readonly number[]): Pose {
  if (!wasm) return { position: [t[12], t[13], t[14]], rotation: [0, 0, 0], scale: [1, 1, 1] };
  const { base, f64 } = room(wasm, 9);
  f64.set(t, base / 8);
  wasm.turn_split(base, base + 128);
  return pose(f64, base + 128);
}

export type Edit = { cmd: "move"; by: P3 } | { cmd: "rotate"; center: P3; axis: P3; angle: number } | { cmd: "scale"; center: P3; factor: P3 };

/** An animated object's pose after a move, turn or stretch made on top of it: what to key for it to hold there. `now` is
 *  what `anim_eval` gave at the playhead, the animation's changes on the model about its pivot. */
export function poseAfter(now: Pose & { pivot: P3 }, e: Edit): Pose {
  if (!wasm) return now;
  const { base, f64 } = room(wasm, 6);
  put(f64, base, [now.position, now.rotation, now.scale, now.pivot, ...(e.cmd === "move" ? [e.by, e.by] : [e.center, e.cmd === "rotate" ? e.axis : e.factor])]);
  wasm.turn_keyed(base, base + 3 * POINT, e.cmd === "move" ? 0 : e.cmd === "rotate" ? 1 : 2, e.cmd === "rotate" ? e.angle : 0);
  return pose(f64, base);
}

export type PhotoLine = [number, number, number, number];
/** The faces that meet at a matched photo's yellow dot: red and blue, green and blue, red and green. */
export const PHOTO_FACES = ["front", "side", "flat"] as const;
export type PhotoFace = (typeof PHOTO_FACES)[number];
export interface PhotoSize {
  line: PhotoLine;
  face: PhotoFace;
}
/** The sizes of lines drawn on a matched photo (0: not on its face), and how far the camera was; or why there are none. */
export function photoSizes(p: { width: number; height: number; red: [PhotoLine, PhotoLine]; green: [PhotoLine, PhotoLine]; blue?: [PhotoLine, PhotoLine] | null; origin: [number, number]; distance: number; known: (PhotoSize & { length: number }) | null }, lines: readonly PhotoSize[]): { distance: number; lengths: number[] } | "parallel" | "flat" | "offFace" {
  if (!wasm) return { distance: p.distance, lengths: lines.map(() => 0) };
  const n = lines.length;
  // 35 numbers, five for each line, one length each, and the distance
  const { base, f64 } = room(wasm, Math.ceil((36 + 6 * n) / 3));
  const at = base / 8;
  const k = p.known;
  f64.set([p.width, p.height, ...p.red[0], ...p.red[1], ...p.green[0], ...p.green[1], ...(p.blue ? [...p.blue[0], ...p.blue[1]] : [0, 0, 0, 0, 0, 0, 0, 0]), ...p.origin, p.distance, ...(k?.line ?? [0, 0, 0, 0]), k ? PHOTO_FACES.indexOf(k.face) : 0, k?.length ?? 0], at);
  lines.forEach((l, i) => f64.set([...l.line, PHOTO_FACES.indexOf(l.face)], at + 35 + 5 * i));
  const [from, out] = [at + 35 + 5 * n, at + 35 + 6 * n];
  const why = wasm.photo_sizes(base, base + 35 * 8, n, from * 8, out * 8);
  if (why) return why === 1 ? "parallel" : why === 2 ? "flat" : "offFace";
  return { distance: f64[out], lengths: Array.from(f64.subarray(from, from + n)) };
}

// ---- how a picture lies on a face (viewmath/src/lay.rs): the UV editor's and Position Texture's changes ----------------

/** p' = [a c; b d] p + [e f], the engine's matrix order */
export type Aff = [number, number, number, number, number, number];
export const IDENT: Aff = [1, 0, 0, 1, 0, 0];
const MAP = 48; // six f64

const takeMap = (f64: Float64Array, ptr: number): Aff => {
  const [a, b, c, d, e, f] = f64.subarray(ptr / 8, ptr / 8 + 6);
  return [a, b, c, d, e, f];
};
const take2 = (f64: Float64Array, ptr: number, n: number): P2[] => Array.from({ length: n }, (_, i) => [f64[ptr / 8 + i * 2], f64[ptr / 8 + i * 2 + 1]]);

/** `m` after `first` */
export function mapAfter(m: Aff, first: Aff): Aff {
  if (!wasm) return m;
  const { base, f64 } = room(wasm, 4);
  f64.set([...m, ...first], base / 8);
  wasm.lay_after(base, base + MAP);
  return takeMap(f64, base);
}

/** The points, each through `m` */
export function mapPoints(m: Aff, pts: readonly P2[]): P2[] {
  if (!wasm) return [...pts];
  const { base, f64 } = room(wasm, 2 + pts.length);
  f64.set(m, base / 8);
  put2(f64, base + MAP, pts);
  wasm.lay_apply(base, base + MAP, pts.length);
  return take2(f64, base + MAP, pts.length);
}

/** Turn by `degrees` (counter-clockwise where v is up) and scale by (sx, sy), about `pivot` */
export function turnMap(pivot: P2, degrees: number, sx = 1, sy = sx): Aff {
  if (!wasm) return IDENT;
  const { base, f64 } = room(wasm, 2);
  wasm.lay_turn(pivot[0], pivot[1], degrees, sx, sy, base);
  return takeMap(f64, base);
}

/** True when the engine would refuse it: it squashes the picture flat, or isn't all numbers */
export function mapIsFlat(m: Aff): boolean {
  if (!wasm) return true;
  const { base, f64 } = room(wasm, 2);
  f64.set(m, base / 8);
  return wasm.lay_flat(base) !== 0;
}

/** What `texture_frame` gives: the tile's width and height in metres and, per loop (outer first), the corners' points and
 *  their places in picture space (texture coordinates times the tile). */
export interface Frame {
  tile: P2;
  normal: P3;
  points: P3[][];
  picture: P2[][];
}
/** The face's plane, with two axes on it, and the map from metres along those to picture space */
export interface FacePlane {
  origin: P3;
  e1: P3;
  e2: P3;
  l: Aff;
}
const PLANE = 3 * POINT + MAP;
const putPlane = (f64: Float64Array, ptr: number, p: FacePlane) => f64.set([...p.origin, ...p.e1, ...p.e2, ...p.l], ptr / 8);

/** Null when the corners don't fix one (all on a line). */
export function facePlane(f: Frame): FacePlane | null {
  const [pts, pic] = [f.points[0] ?? [], f.picture[0] ?? []];
  const n = pts.length;
  if (!wasm || n < 3 || pic.length !== n) return null;
  const { base, f64 } = room(wasm, 6 + 2 * n);
  const [points, picture] = [base + PLANE + POINT, base + PLANE + POINT + n * POINT];
  put(f64, base + PLANE, [f.normal, ...pts]);
  put2(f64, picture, pic);
  if (!wasm.lay_plane(base + PLANE, points, picture, n, base)) return null;
  const [origin, e1, e2] = take(f64, base, 3);
  return { origin, e1, e2, l: takeMap(f64, base + 3 * POINT) };
}

/** The four pins, on the face: red (the picture's corner), green (along its width), blue (up its height), yellow (the far corner) */
export interface Pins {
  red: P2;
  green: P2;
  blue: P2;
  yellow: P2;
}
const pinsOf = ([red, green, blue, yellow]: P2[]): Pins => ({ red, green, blue, yellow });
const pinList = (p: Pins) => [p.red, p.green, p.blue, p.yellow];

/** The whole picture (one tile) that lies under the middle of the face, with the pins on its corners */
export function pinsFor(plane: FacePlane, f: Frame): Pins | null {
  if (!wasm) return null;
  const pic = f.picture.flat();
  const { base, f64 } = room(wasm, 5 + 3 + pic.length);
  putPlane(f64, base, plane);
  const at = base + PLANE;
  put2(f64, at + 64, pic);
  return wasm.lay_pins(base, at + 64, pic.length, f.tile[0], f.tile[1], at) ? pinsOf(take2(f64, at, 4)) : null;
}

export const mapPins = (m: Aff, p: Pins): Pins => pinsOf(mapPoints(m, pinList(p)));

/** Where a ray meets the face's plane, as a point on it (null: along it, or behind) */
export function hitPlane(plane: FacePlane, from: P3, way: P3): P2 | null {
  if (!wasm) return null;
  const { base, f64 } = room(wasm, 8);
  putPlane(f64, base, plane);
  put(f64, base + PLANE, [from, way]);
  return wasm.lay_hit(base, base + PLANE, base) ? take2(f64, base, 1)[0] : null;
}

/** A point of the face's plane, in the model */
export function toWorld(plane: FacePlane, s: P2): P3 {
  if (!wasm) return plane.origin;
  const { base, f64 } = room(wasm, 6);
  putPlane(f64, base, plane);
  wasm.lay_world(base, s[0], s[1], base + PLANE);
  return take(f64, base + PLANE, 1)[0];
}

export type PinKind = keyof Pins | "move";
const PINS: PinKind[] = ["red", "green", "blue", "yellow"];
/** The change of the picture, on the face, for a pin grabbed at `from` and now at `to` (`move`: the picture itself). Red
 *  moves it, green turns and scales it, blue stretches or leans its height, yellow skews it. */
export function dragPin(kind: PinKind, pins: Pins, from: P2, to: P2): Aff {
  if (!wasm) return IDENT;
  const { base, f64 } = room(wasm, 3);
  put2(f64, base, pinList(pins));
  wasm.lay_drag(base, kind === "move" ? 0 : PINS.indexOf(kind), to[0] - from[0], to[1] - from[1], base);
  return takeMap(f64, base);
}

export type PictureOp = "flipH" | "flipV" | "rot90" | "rot180" | "rot270";
/** The change a right-click item makes, about the middle of the picture */
export function pictureOp(op: PictureOp, pins: Pins): Aff | null {
  if (!wasm) return null;
  const { base, f64 } = room(wasm, 3);
  put2(f64, base, pinList(pins));
  const kind = op === "flipH" ? 0 : op === "flipV" ? 1 : 2;
  return wasm.lay_op(base, kind, kind === 2 ? Number(op.slice(3)) : 0, base) ? takeMap(f64, base) : null;
}

/** A change of the picture on the face, as `texture_position` takes it (in picture space) */
export function mapInPicture(plane: FacePlane, change: Aff): Aff | null {
  if (!wasm) return null;
  const { base, f64 } = room(wasm, 7);
  putPlane(f64, base, plane);
  f64.set(change, (base + PLANE) / 8);
  return wasm.lay_picture(base, base + PLANE) ? takeMap(f64, base + PLANE) : null;
}

/** The CSS `matrix3d` that puts a w x h box (x right, y down) on four screen points: where its corners (0, 0), (w, 0),
 *  (w, h) and (0, h) go */
export function boxOnScreen(w: number, h: number, to: [P2, P2, P2, P2]): number[] | null {
  if (!wasm) return null;
  const { base, f64 } = room(wasm, 9);
  put2(f64, base, to);
  const out = base + 64;
  return wasm.lay_perspective(w, h, base, out) ? Array.from(f64.subarray(out / 8, out / 8 + 16)) : null;
}

// ---- snapping on a sheet (viewmath/src/papersnap.rs): paper millimetres, y down -----------------------------------------

/** x, y, width, height */
export type PaperRect = [number, number, number, number];
/** Where the upright and the level lines are, the grid's spacing (0: no grid), and how near counts */
export interface PaperLines {
  xs: readonly number[];
  ys: readonly number[];
  grid: number;
  near: number;
}
const MOVED = 8;
const POINTED = 9;
function paperSnap(r: PaperRect, how: number, p: P2, l: PaperLines): { at: PaperRect; x: number; y: number } {
  if (!wasm) return { at: r, x: -1, y: -1 };
  const [nx, ny] = [l.xs.length, l.ys.length];
  const { base, f64 } = room(wasm, Math.ceil((10 + nx + ny) / 3));
  const at = base / 8;
  f64.set(r, at);
  f64.set(l.xs, at + 10);
  f64.set(l.ys, at + 10 + nx);
  wasm.paper_snap(base, how, p[0], p[1], base + 80, nx, ny, l.grid, l.near, base + 32);
  const [x, y, w, h, i, j] = f64.subarray(at + 4, at + 10);
  return { at: [x, y, w, h], x: i, y: j };
}
/** A frame moved to `r`, snapped, and which lines it took (their places in the lists, or -1) */
export const paperFrame = (r: PaperRect, l: PaperLines) => paperSnap(r, MOVED, [0, 0], l);
/** A frame with handle `handle` (0 top left, clockwise to 7 left) dragged to `p` */
export const paperHandle = (r: PaperRect, handle: number, p: P2, l: PaperLines) => paperSnap(r, handle, p, l);
/** A point on its own */
export function paperPoint(p: P2, l: PaperLines): { at: P2; x: number; y: number } {
  const s = paperSnap([p[0], p[1], 0, 0], POINTED, p, l);
  return { at: [s.at[0], s.at[1]], x: s.x, y: s.y };
}
/** Which of `points` is nearest `p`, within `near`; -1 for none */
export function paperNearest(p: P2, points: readonly P2[], near: number): number {
  if (!wasm || !points.length) return -1;
  const { base, f64 } = room(wasm, points.length);
  put2(f64, base, points);
  return wasm.paper_snap_point(p[0], p[1], base, points.length, near);
}
/** `p` moved so that its line from `a` is level, upright or at 45°, whichever is nearest */
export function paperStraight(a: P2, p: P2): P2 {
  if (!wasm) return p;
  const { base, f64 } = room(wasm, 1);
  wasm.paper_straight(a[0], a[1], p[0], p[1], base);
  return take2(f64, base, 1)[0];
}
