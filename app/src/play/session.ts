// Play mode (#413): walking the model in the view. It takes the camera and the keyboard and the mouse, and gives
// them back when it stops; the model is never edited (animation poses are only shown, `anim_show`).
//
// The controls (pointer lock to look, drag to look where it isn't available, WASD and the arrows, Shift to run, F to
// fly, Esc to leave, held keys cleared when the window loses focus) are from Openworld's src/player.ts and src/main.ts
// (Jason's own project, ~/Documents/Companies/openworld).
import type * as THREE from "three";
import type { Scene } from "../engine";
import { PlayBody, type PlayInput, type PlayMode } from "./body";
import { NOTICE_MS, PlayGoals, type PlayGame, type PlayNotice } from "./goals";
import { findMarkers, noMarkers, triggersAt, type Markers } from "./markers";
import { EYE, PlayWorld, STEP } from "./world";

/** the view the session borrows */
export interface PlayRig {
  camera: THREE.PerspectiveCamera;
  controls: { target: THREE.Vector3; enabled: boolean; update(): unknown };
  /** what the mouse is over: the picture of the model */
  el: HTMLElement;
  /** the height of the ground plane */
  groundZ(): number;
}

export interface PlayHud {
  mode: PlayMode;
  /** a message from a trigger, for a few seconds */
  message: string | null;
  /** the mouse is captured (else dragging looks) */
  locked: boolean;
  /** the model's animation is playing */
  animating: boolean;
  /** the model has a spawn point */
  spawned: boolean;
  /** the model has collectibles or a finish: what's been picked up and the time (null: it has neither) */
  game: PlayGame | null;
  /** a moment in the game (picked up, a checkpoint, the finish), for a few seconds */
  notice: PlayNotice | null;
}

export interface PlayOptions {
  rig: PlayRig;
  scene: Scene;
  onHud(h: PlayHud): void;
  /** Play has ended (Esc, or stop()) and the view is back */
  onEnd(): void;
  /** the model's animation: its range in seconds, and a way to show it posed at a time (null: as it is) */
  anim?: { range: [number, number]; show(t: number | null): Promise<void> };
}

/** the least gap between two poses asked of the engine while an animation plays */
const POSE_GAP_MS = 50;

/** how far a finger's drag turns the view, against a mouse's: a thumb covers less of the screen than a hand does of a desk */
const TOUCH_LOOK = 1.6;

export class PlaySession {
  readonly body = new PlayBody();
  world: PlayWorld | null = null;
  markers: Markers = noMarkers();
  /** collectibles, checkpoints, the finish and the time */
  readonly goals = new PlayGoals(() => this.markers);
  /** the messages shown so far, newest last (the tests read this) */
  log: string[] = [];
  /** how many times the collision world was built */
  builds = 0;
  active = false;
  locked = false;
  /** a test drives the clock by calling tick() itself */
  manual = false;
  private keys = new Set<string>();
  private jumpTap = false;
  private inside = new Set<number>();
  private message: string | null = null;
  private messageUntil = 0;
  private raf = 0;
  private last = 0;
  private saved: { pos: THREE.Vector3; target: THREE.Vector3; up: THREE.Vector3; fov: number } | null = null;
  private wasLocked = false;
  private lastHud = "";
  private builtFrom: unknown = null;
  private pending: Scene | null = null;
  private builtAt = 0;
  /** how long the last collision world took to make (ms) */
  buildMs = 0;
  private clock = { t0: 0, inflight: false, lastShow: -1e9 };
  private off: (() => void)[] = [];

  constructor(private o: PlayOptions) {}

  get scene() {
    return this.o.scene;
  }

  start() {
    const { rig } = this.o;
    const cam = rig.camera;
    this.saved = { pos: cam.position.clone(), target: rig.controls.target.clone(), up: cam.up.clone(), fov: cam.fov };
    this.active = true;
    this.build(this.o.scene);
    this.markers = findMarkers(this.o.scene);
    const b = this.body;
    const ground = rig.groundZ();
    const sp = this.markers.spawn;
    if (sp) {
      b.place(sp.at[0], sp.at[1], Math.max(sp.at[2], ground), sp.yaw);
      b.pitch = 0;
    } else {
      // where the camera is, looking where it looks
      const p = cam.position;
      const d = rig.controls.target.clone().sub(p).normalize();
      b.place(p.x, p.y, Math.max(ground, this.world?.floorAt(p.x, p.y, p.z - EYE + STEP) ?? -Infinity, p.z - EYE));
      if (Number.isFinite(d.x) && d.lengthSq() > 0) {
        b.yaw = Math.atan2(d.y, d.x);
        b.pitch = Math.max(-1.2, Math.min(1.2, Math.asin(Math.max(-1, Math.min(1, d.z)))));
      }
    }
    // standing in a trigger when Play starts does not count as walking into it
    this.inside = new Set(triggersAt(this.markers.triggers, b.x, b.y, b.z).map((t) => t.group));
    this.goals.start([b.x, b.y, b.z], b.yaw);
    rig.controls.enabled = false;
    cam.up.set(0, 0, 1);
    cam.fov = 72;
    cam.updateProjectionMatrix();
    this.aim();
    this.listen();
    this.last = performance.now();
    this.clock.t0 = this.last;
    if (!this.manual) this.raf = requestAnimationFrame(this.frame);
    this.hud(true);
    this.lock();
  }

  /** leave: the camera, the view and the model come back */
  stop() {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.raf);
    for (const f of this.off.splice(0)) f();
    if (document.pointerLockElement === this.o.rig.el) document.exitPointerLock?.();
    const { rig } = this.o;
    const s = this.saved;
    if (s) {
      rig.camera.position.copy(s.pos);
      rig.camera.up.copy(s.up);
      rig.camera.fov = s.fov;
      rig.camera.updateProjectionMatrix();
      rig.controls.target.copy(s.target);
    }
    rig.controls.enabled = true;
    rig.controls.update();
    const done = () => this.o.onEnd();
    // after the pose still on its way, or that one lands last and the model stays posed
    const a = this.o.anim;
    if (a) void this.posing.then(() => a.show(null)).then(done, done);
    else done();
  }

  /** a newer picture of the model (an animation pose, or an edit made while playing): the world follows it */
  setScene(scene: Scene) {
    this.o.scene = scene;
    this.markers = findMarkers(scene);
    this.pending = scene;
    this.maybeBuild();
  }

  private maybeBuild(force = false) {
    const s = this.pending;
    if (!s) return;
    const now = performance.now();
    // a big model that moves is rebuilt at most about every tenth of its own build time
    if (!force && now - this.builtAt < Math.max(100, this.buildMs * 4)) return;
    this.pending = null;
    this.build(s);
  }

  private build(scene: Scene) {
    const t0 = performance.now();
    const pos = scene.positions;
    if (pos === this.builtFrom && this.world) return;
    this.builtFrom = pos;
    let ignore: Uint8Array | null = null;
    const ids = findMarkers(scene).ids;
    if (ids.size) {
      const g = new Map<number, number>();
      for (const f of scene.faces) if (f.group != null && ids.has(f.group)) g.set(f.id, f.group);
      ignore = new Uint8Array(scene.triFace.length);
      for (let i = 0; i < ignore.length; i++) if (g.has(scene.triFace[i])) ignore[i] = 1;
    }
    this.world = new PlayWorld(pos, ignore);
    this.builds++;
    this.builtAt = performance.now();
    this.buildMs = this.builtAt - t0;
  }

  // ---- input
  private listen() {
    const { el } = this.o.rig;
    const on = <E extends Event>(t: EventTarget, type: string, f: (e: E) => void, capture = false) => {
      t.addEventListener(type, f as EventListener, capture);
      this.off.push(() => t.removeEventListener(type, f as EventListener, capture));
    };
    // the keys are Play's: the tools' shortcuts never see them
    on<KeyboardEvent>(
      window,
      "keydown",
      (e) => {
        if (e.ctrlKey || e.metaKey) return; // the browser's own shortcuts
        e.stopImmediatePropagation();
        e.preventDefault();
        if (e.code === "Escape") return void this.stop();
        this.keys.add(e.code);
        // a tap on Space is a jump even when it is up again before the next frame
        if (e.code === "Space" && !e.repeat) this.jumpTap = true;
        if (e.code === "KeyF" && !e.repeat) this.toggle();
        if (e.code === "KeyR" && !e.repeat) this.goBack();
      },
      true,
    );
    on<KeyboardEvent>(
      window,
      "keyup",
      (e) => {
        this.keys.delete(e.code);
        if (!e.ctrlKey && !e.metaKey) e.stopImmediatePropagation();
      },
      true,
    );
    on(window, "blur", () => this.keys.clear());
    // a finger looks around by dragging (a touch drag sends no mouse moves); the pad in the overlay walks. Before the mouse
    // swallower below, which would stop these events; the overlay's own buttons are left alone.
    let finger: { id: number; x: number; y: number } | null = null;
    const onPad = (e: Event) => !!(e.target as Element | null)?.closest?.(".play-hud");
    on<PointerEvent>(window, "pointerdown", (e) => {
      if (e.pointerType === "touch" && !finger && !onPad(e)) finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
    }, true);
    on<PointerEvent>(window, "pointermove", (e) => {
      if (!finger || finger.id !== e.pointerId) return;
      this.body.turn((e.clientX - finger.x) * TOUCH_LOOK, (e.clientY - finger.y) * TOUCH_LOOK);
      finger.x = e.clientX;
      finger.y = e.clientY;
    }, true);
    for (const type of ["pointerup", "pointercancel"]) {
      on<PointerEvent>(window, type, (e) => {
        if (finger?.id === e.pointerId) finger = null;
      }, true);
    }
    // the mouse is Play's too, except on its own buttons
    for (const type of ["pointerdown", "pointerup", "pointermove", "mousedown", "mouseup", "click", "dblclick", "auxclick", "wheel", "contextmenu"]) {
      on<Event>(
        window,
        type,
        (e) => {
          if ((e.target as Element | null)?.closest?.(".play-hud")) return;
          e.stopImmediatePropagation();
          if (type === "contextmenu" || type === "wheel") e.preventDefault();
          if (type === "click" && !this.locked) this.lock();
        },
        true,
      );
    }
    let last: [number, number] | null = null;
    on<MouseEvent>(window, "mousemove", (e) => {
      const was = last;
      last = [e.clientX, e.clientY];
      if (!this.locked && !(e.buttons & 1)) return; // pointer lock, or drag when it isn't available
      // dragging has no pointer lock, and some browsers (headless Chromium on Linux) report movementX as 0 for it: the pointer's own travel does
      const drag = !this.locked && was != null;
      this.body.turn(drag ? e.clientX - was[0] : e.movementX || 0, drag ? e.clientY - was[1] : e.movementY || 0);
    });
    on(document, "pointerlockchange", () => {
      this.locked = document.pointerLockElement === el;
      // Esc while the mouse is captured gives it back first; that is leaving
      if (this.wasLocked && !this.locked) this.stop();
      this.wasLocked = this.locked;
      this.hud();
    });
  }

  lock() {
    try {
      const r = this.o.rig.el.requestPointerLock?.() as Promise<void> | undefined;
      r?.catch?.(() => {});
    } catch {
      /* not available: dragging still looks around */
    }
  }

  /** back to the last checkpoint reached (or where Play started), facing the way you faced there */
  goBack() {
    const { at, yaw } = this.goals.back;
    this.body.place(at[0], at[1], at[2], yaw);
    this.body.pitch = 0;
    this.goals.cameBack(at);
    this.inside = new Set(triggersAt(this.markers.triggers, ...at).map((t) => t.group));
    this.aim();
    this.hud();
  }

  /** the marker groups the view leaves out (all but the collectibles not yet picked up) */
  hiddenGroups(): Set<number> {
    return this.goals.hidden();
  }

  toggle(mode?: PlayMode) {
    this.body.setMode(mode ?? (this.body.mode === "walk" ? "fly" : "walk"));
    this.hud();
  }

  /** hold or let go of a key, as a test would (the real keys do the same through the window) */
  press(code: string, down = true) {
    if (down) {
      this.keys.add(code);
      if (code === "Space") this.jumpTap = true;
      // the keys that act once, not while held (the window's key handler does the same)
      if (code === "KeyF") this.toggle();
      if (code === "KeyR") this.goBack();
    } else this.keys.delete(code);
  }

  private input(): PlayInput {
    const k = this.keys;
    const axis = (plus: string[], minus: string[]) => (plus.some((c) => k.has(c)) ? 1 : 0) - (minus.some((c) => k.has(c)) ? 1 : 0);
    return {
      fwd: axis(["KeyW", "ArrowUp"], ["KeyS", "ArrowDown"]),
      side: axis(["KeyD", "ArrowRight"], ["KeyA", "ArrowLeft"]),
      up: axis(["Space"], ["KeyC", "ControlLeft"]),
      run: k.has("ShiftLeft") || k.has("ShiftRight"),
      jump: k.has("Space") || this.jumpTap,
    };
  }

  // ---- the loop
  private frame = (now: number) => {
    if (!this.active) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.tick(dt, now);
  };

  /** one step of `dt` seconds */
  tick(dt: number, now = performance.now()) {
    if (!this.active) return;
    this.maybeBuild();
    this.body.step(this.input(), dt, this.world, this.o.rig.groundZ());
    this.jumpTap = false;
    this.aim();
    this.triggers(now);
    const b = this.body;
    this.goals.step([b.x, b.y, b.z], b.yaw, dt, now);
    this.animate(now);
    if (this.message && now > this.messageUntil) this.message = null;
    this.hud();
  }

  private aim() {
    const { camera, controls } = this.o.rig;
    const [x, y, z] = this.body.eye;
    const [dx, dy, dz] = this.body.look;
    camera.position.set(x, y, z);
    controls.target.set(x + dx * 2, y + dy * 2, z + dz * 2);
    controls.update();
  }

  private triggers(now: number) {
    const b = this.body;
    const now_ = new Set(triggersAt(this.markers.triggers, b.x, b.y, b.z).map((t) => t.group));
    for (const t of this.markers.triggers)
      if (now_.has(t.group) && !this.inside.has(t.group)) {
        this.message = t.message;
        this.messageUntil = now + NOTICE_MS;
        this.log.push(t.message);
      }
    this.inside = now_;
  }

  /** the pose asked for last: settled once it is shown (never rejects) */
  private posing: Promise<void> = Promise.resolve();
  private animate(now: number) {
    const a = this.o.anim;
    if (!a || this.clock.inflight || now - this.clock.lastShow < POSE_GAP_MS) return;
    const [lo, hi] = a.range;
    const span = Math.max(1e-3, hi - lo);
    const t = lo + (((now - this.clock.t0) / 1000) % span);
    this.clock.inflight = true;
    this.clock.lastShow = now;
    this.posing = a.show(t).then(
      () => void (this.clock.inflight = false),
      () => void (this.clock.inflight = false),
    );
  }

  private hud(force = false) {
    const g = this.goals;
    const h: PlayHud = { mode: this.body.mode, message: this.message, locked: this.locked, animating: !!this.o.anim, spawned: !!this.markers.spawn, game: g.game(), notice: g.notice };
    const key = JSON.stringify(h);
    if (!force && key === this.lastHud) return;
    this.lastHud = key;
    this.o.onHud(h);
  }
}
