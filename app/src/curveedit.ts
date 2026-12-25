// Edit a curve by its points (#770): its points show as dots over the drawing, and the curve they make is drawn here while
// one is dragged (viewmath's spline, the engine's own maths). Letting go sends curve_edit, so each change is one undo step.
// The points are read from the engine again after every change to the model, so undo, redo and other tools are followed.

import * as THREE from "three";
import type { Reply } from "./engine";
import { corneredPoints, segmentCount } from "./viewmath";

type P3 = [number, number, number];
export interface CurveUi {
  points: number;
  selected: number | null;
  closed: boolean;
  segments: number;
  lock: number | null;
  /** is the selected point a sharp corner? null: none is selected, or it is an open curve's end, which has no two sides */
  corner: boolean | null;
}

export interface CurveOpts {
  /** the curve's id (kept by every edit), and an edge of it */
  curve: number;
  root: THREE.Group;
  host: HTMLElement;
  camera: () => THREE.Camera;
  /** an edge of the curve as the model is now (undefined: it is gone) */
  edge: () => number | undefined;
  /** the curve's points, in the window's coordinates */
  read: (edge: number) => Promise<CurveNow | null>;
  run: (cmd: Record<string, unknown>) => Promise<Reply>;
  /** a corner or middle of something else under the pointer */
  snap: (e: PointerEvent) => THREE.Vector3 | null;
  onUi: (ui: CurveUi) => void;
  onGone: () => void;
}
export interface CurveNow {
  points: P3[];
  closed: boolean;
  segments: number;
  /** which points are sharp corners */
  corners: boolean[];
}

const ACCENT = 0x6f4df0;
const SELECT = 0xf2c230;
/** a sharp corner's dot */
const CORNER = 0x1c1a27;
const AXIS = [0xe5484d, 0x30a46c, 0x3e63dd];
/** How near (pixels) the pointer has to be to a point, and to the line. */
const POINT_PX = 11;
const LINE_PX = 8;
/** A press that moves less than this (pixels) is a click. */
const CLICK_PX = 3;

/** The plane points lie in, or null when they are in a line or not flat. */
export function planeOf(points: P3[]): THREE.Plane | null {
  const v = points.map((p) => new THREE.Vector3(...p));
  const size = new THREE.Box3().setFromPoints(v).getSize(new THREE.Vector3()).length();
  let n = new THREE.Vector3();
  for (let i = 1; i + 1 < v.length; i++) {
    const c = v[i].clone().sub(v[0]).cross(v[i + 1].clone().sub(v[0]));
    if (c.lengthSq() > n.lengthSq()) n = c;
  }
  if (n.length() <= size * size * 1e-6) return null;
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), v[0]);
  return v.every((p) => Math.abs(plane.distanceToPoint(p)) <= size * 1e-4) ? plane : null;
}

export class CurveEditor {
  o: CurveOpts;
  now: CurveNow;
  pts: P3[];
  /** which of `pts` are sharp corners */
  corners: boolean[];
  sel: number | null = null;
  lock: number | null = null;
  private hover: { point?: number; line?: { span: number; at: P3 } } | null = null;
  private drag: { i: number; from: P3[]; plane: THREE.Plane; off: THREE.Vector3; x: number; y: number; moved: boolean; added: boolean } | null = null;
  private sending = false;
  private gone = false;
  private asked = 0;

  constructor(o: CurveOpts, now: CurveNow) {
    this.o = o;
    this.now = now;
    this.pts = now.points;
    this.corners = now.corners;
    this.draw();
    this.ui();
  }

  dispose() {
    this.gone = true;
    this.clear();
  }
  private clear() {
    this.o.root.traverse((c) => {
      const m = c as THREE.Mesh;
      m.geometry?.dispose();
      (m.material as THREE.Material | undefined)?.dispose();
    });
    this.o.root.clear();
  }
  private ui() {
    this.o.onUi({ points: this.pts.length, selected: this.sel, closed: this.now.closed, segments: this.now.segments, lock: this.lock, corner: this.sel !== null && this.canTurn(this.sel) ? this.corners[this.sel] : null });
  }
  /** Can this point be a corner? An open curve's ends can't. */
  private canTurn(i: number) {
    return this.now.closed || (i > 0 && i < this.pts.length - 1);
  }
  get least() {
    return this.now.closed ? 3 : 2;
  }

  /** The model changed (an edit of ours, undo, another tool): show the curve as it is now. */
  async refresh(): Promise<void> {
    const mine = ++this.asked;
    for (let tries = 0; ; tries++) {
      if (this.gone || this.drag || this.sending) return;
      const edge = this.o.edge();
      const now = edge === undefined ? null : await this.o.read(edge);
      // (a newer change is being read, or this curve is being edited again)
      if (mine !== this.asked || this.gone || this.drag || this.sending) return;
      if (now) return this.show(now);
      // the edge asked about can be one an undo has just replaced: ask again while the window catches up
      if (edge === undefined || tries === 4) return this.o.onGone();
      await new Promise((r) => setTimeout(r, 200));
      if (mine !== this.asked) return;
    }
  }
  private show(now: CurveNow) {
    this.now = now;
    this.pts = now.points;
    this.corners = now.corners;
    if (this.sel !== null && this.sel >= this.pts.length) this.sel = null;
    this.hover = null;
    this.draw();
    this.ui();
  }

  // ---- drawing ----
  private shape() {
    return corneredPoints(this.pts, this.corners, this.now.closed, this.now.segments) as { line: P3[]; spans: number[] };
  }
  draw() {
    this.clear();
    const add = (o: THREE.Object3D, order: number) => ((o.renderOrder = order), this.o.root.add(o));
    const geometry = (p: P3[]) => new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(p.flat(), 3));
    const dots = (p: P3[], color: number, size: number, order: number) => p.length && add(new THREE.Points(geometry(p), new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false, transparent: true })), order);
    add(new THREE.Line(geometry(this.shape().line), new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true })), 15);
    dots(this.pts, 0xffffff, 12, 19);
    dots(this.pts.filter((_, i) => !this.corners[i]), ACCENT, 8, 20);
    dots(this.pts.filter((_, i) => this.corners[i]), CORNER, 8, 20);
    if (this.sel !== null && this.pts[this.sel]) {
      dots([this.pts[this.sel]], SELECT, 12, 21);
      if (this.lock !== null && this.drag) {
        const a = new THREE.Vector3(...this.drag.from[this.drag.i]), d = new THREE.Vector3().setComponent(this.lock, 1e3);
        add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([a.clone().sub(d), a.clone().add(d)]), new THREE.LineBasicMaterial({ color: AXIS[this.lock], depthTest: false, transparent: true, opacity: 0.7 })), 14);
      }
    }
    if (!this.drag && this.hover?.point !== undefined && this.pts[this.hover.point]) dots([this.pts[this.hover.point]], SELECT, 10, 22);
    if (!this.drag && this.hover?.line) dots([this.hover.line.at], 0x30a46c, 10, 22);
  }

  // ---- picking ----
  private screen(p: P3) {
    const r = this.o.host.getBoundingClientRect();
    const v = new THREE.Vector3(...p).project(this.o.camera());
    return { x: r.left + (v.x * 0.5 + 0.5) * r.width, y: r.top + (-v.y * 0.5 + 0.5) * r.height, z: v.z };
  }
  private ray(e: { clientX: number; clientY: number }): THREE.Ray {
    const r = this.o.host.getBoundingClientRect();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.o.camera());
    return rc.ray;
  }
  private find(e: PointerEvent): CurveEditor["hover"] {
    let best = POINT_PX, point: number | undefined;
    this.pts.forEach((p, i) => {
      const s = this.screen(p);
      const d = Math.hypot(s.x - e.clientX, s.y - e.clientY);
      if (s.z <= 1 && d < best) (best = d), (point = i);
    });
    if (point !== undefined) return { point };
    let near = LINE_PX;
    let hit: { span: number; at: P3 } | null = null;
    const { line, spans } = this.shape();
    const seen = line.map((p) => this.screen(p));
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [seen[i], seen[i + 1]];
      if (a.z > 1 || b.z > 1) continue;
      const [dx, dy] = [b.x - a.x, b.y - a.y];
      const t = Math.max(0, Math.min(1, ((e.clientX - a.x) * dx + (e.clientY - a.y) * dy) / (dx * dx + dy * dy || 1e-9)));
      const d = Math.hypot(a.x + dx * t - e.clientX, a.y + dy * t - e.clientY);
      if (d < near) (near = d), (hit = { span: spans[i], at: [0, 1, 2].map((k) => line[i][k] + (line[i + 1][k] - line[i][k]) * t) as P3 });
    }
    return hit && { line: hit };
  }

  // ---- input ----
  pointerDown(e: PointerEvent) {
    if (this.sending) return;
    const h = this.find(e);
    const from = this.pts.map((p) => [...p] as P3);
    let i = h?.point;
    if (h?.line) {
      // a press on the line puts a point there, and it can be dragged on
      i = h.line.span + 1;
      this.pts = [...this.pts.slice(0, i), h.line.at, ...this.pts.slice(i)];
      this.corners = [...this.corners.slice(0, i), false, ...this.corners.slice(i)];
    }
    this.sel = i ?? null;
    if (i !== undefined) {
      const at = new THREE.Vector3(...this.pts[i]);
      const look = this.o.camera().getWorldDirection(new THREE.Vector3());
      // in the curve's own plane, unless that is seen nearly edge-on
      const own = planeOf(from);
      const plane = own && Math.abs(own.normal.dot(look)) > 0.15 ? own : new THREE.Plane().setFromNormalAndCoplanarPoint(look, at);
      const hit = this.ray(e).intersectPlane(plane, new THREE.Vector3()) ?? at;
      this.drag = { i, from: h?.line ? this.pts.map((p) => [...p] as P3) : from, plane, off: at.clone().sub(hit), x: e.clientX, y: e.clientY, moved: false, added: !!h?.line };
    }
    this.draw();
    this.ui();
  }

  pointerMove(e: PointerEvent) {
    const D = this.drag;
    if (!D) {
      const h = this.find(e);
      if (!h && !this.hover) return;
      this.hover = h;
      return this.draw();
    }
    if (!D.moved && Math.hypot(e.clientX - D.x, e.clientY - D.y) < CLICK_PX) return;
    D.moved = true;
    const p = this.where(e, D);
    if (!p) return;
    this.pts = this.pts.map((q, i) => (i === D.i ? (p.toArray() as P3) : q));
    this.draw();
  }

  private where(e: PointerEvent, D: NonNullable<CurveEditor["drag"]>): THREE.Vector3 | null {
    const from = new THREE.Vector3(...D.from[D.i]);
    const snap = this.o.snap(e);
    if (this.lock !== null) {
      const axis = new THREE.Vector3().setComponent(this.lock, 1);
      if (snap) return from.clone().addScaledVector(axis, snap.sub(from).dot(axis));
      // the place on the axis nearest the pointer's line of sight
      const { origin, direction } = this.ray(e);
      const w = origin.clone().sub(from), b = axis.dot(direction), d = 1 - b * b;
      return d < 1e-6 ? null : from.addScaledVector(axis, (w.dot(axis) - b * w.dot(direction)) / d);
    }
    if (snap) return snap;
    return this.ray(e).intersectPlane(D.plane, new THREE.Vector3())?.add(D.off) ?? null;
  }

  async pointerUp() {
    const D = this.drag;
    this.drag = null;
    if (!D) return;
    if (D.moved || D.added) await this.send();
    else this.draw();
  }

  /** Put the drag back as it was. False: nothing was being dragged. */
  cancelDrag(): boolean {
    if (!this.drag) return false;
    this.drag = null;
    this.pts = this.now.points;
    this.corners = this.now.corners;
    this.sel = null;
    this.draw();
    this.ui();
    return true;
  }

  // ---- changes ----
  private async send(segments = this.now.segments) {
    const edge = this.o.edge();
    if (edge === undefined) return this.o.onGone();
    this.sending = true;
    this.draw();
    const r = await this.o.run({ cmd: "curve_edit", edge, points: this.pts, corners: this.corners, segments });
    this.sending = false;
    if (this.gone) return;
    if (r.ok) this.now = { ...this.now, points: this.pts, corners: this.corners, segments };
    // (refused: the app has said why)
    else {
      this.pts = this.now.points;
      this.corners = this.now.corners;
      this.sel = null;
    }
    this.draw();
    this.ui();
  }
  async remove() {
    if (this.sel === null || this.sending || this.drag || this.pts.length <= this.least) return;
    const i = this.sel;
    this.sel = null;
    this.pts = this.pts.filter((_, k) => k !== i);
    this.corners = this.corners.filter((_, k) => k !== i);
    await this.send();
  }
  /** Make the selected point a sharp corner, or smooth again. */
  async turnCorner() {
    const i = this.sel;
    if (i === null || this.sending || this.drag || !this.canTurn(i)) return;
    this.corners = this.corners.map((c, k) => (k === i ? !c : c));
    await this.send();
  }
  async setSegments(text: string) {
    const k = segmentCount(Number(text));
    if (!this.sending && k != null && k !== this.now.segments) await this.send(k);
  }

  /** A key while a curve is being edited: true when it was one of ours. */
  key(e: KeyboardEvent): boolean {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      void this.remove();
      return true;
    }
    const locks: Record<string, number | null> = { ArrowRight: 0, ArrowLeft: 1, ArrowUp: 2, ArrowDown: null };
    if (!(e.key in locks)) return false;
    e.preventDefault();
    this.lock = this.lock === locks[e.key] ? null : locks[e.key];
    this.draw();
    this.ui();
    return true;
  }
}
