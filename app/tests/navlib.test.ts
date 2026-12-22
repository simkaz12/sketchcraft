import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { buildMenuActions, type MenuAction } from "../src/menuactions";
import { connectNavlib, type NavlibDeps } from "../src/navlib";
import { NAVLIB_COMMANDS } from "../src/navlibcommands";
import type { NavlibSettings } from "../src/navlibsettings";
import { applyWorld, worldFromPose, type CameraHost, type CameraSnapshot } from "../src/viewport/navlibpose";

vi.mock("../src/engine", () => ({ inTauri: false }));

const box = { min: [0, 0, 0], max: [1, 1, 1] } as CameraSnapshot["modelBox"];

function setup(start: { via?: string; settings?: Partial<NavlibSettings>; selectionBox?: CameraSnapshot["selectionBox"] } = {}) {
  const events = new Map<string, (payload: unknown) => void>();
  const sent: [string, Record<string, unknown>][] = [];
  const frames: (() => void)[] = [];
  let via = start.via ?? "navlib";
  let settings: NavlibSettings = { pivot: "cursor", showPivot: true, ...start.settings };
  let statusChanged = () => {};
  let settingsChanged = () => {};
  let viewChanged: (() => void) | null = null;

  const snapshot: CameraSnapshot = {
    world: worldFromPose({ eye: new THREE.Vector3(0, -10, 0), forward: new THREE.Vector3(0, 1, 0), up: new THREE.Vector3(0, 0, 1) }),
    projection: { kind: "persp", fovY: 0.7, aspect: 1.5 },
    modelBox: box,
    selectionBox: start.selectionBox ?? null,
    pivot: [1, 2, 3],
    canRotate: true,
  };
  const host = {
    snapshot: vi.fn(() => snapshot),
    subscribe: vi.fn((cb: () => void) => {
      viewChanged = cb;
      return () => void (viewChanged = null);
    }),
    motion: vi.fn(),
    apply: vi.fn(),
    pivotFor: vi.fn((): [number, number, number] => [7, 8, 9]),
    showPivot: vi.fn(),
  } satisfies CameraHost;
  const run = vi.fn();
  const actions: Record<string, MenuAction> = {
    "view.fit": { run, enabled: true },
    "edit.delete": { run, enabled: false },
    "file.new": { run, enabled: true },
  };
  const deps: NavlibDeps = {
    transport: {
      listen: (event, cb) => {
        events.set(event, cb);
        return () => void events.delete(event);
      },
      invoke: (command, args) => void sent.push([command, args]),
    },
    host: () => host,
    actions: () => actions,
    status: {
      status: () => ({ connected: via !== "", via }),
      subscribe: (cb) => ((statusChanged = cb), () => {}),
    },
    settings: {
      get: () => settings,
      subscribe: (cb) => ((settingsChanged = cb), () => {}),
    },
    schedule: (fn) => {
      frames.push(fn);
      return () => void frames.splice(frames.indexOf(fn), 1);
    },
  };
  const stop = connectNavlib(deps);

  return {
    host,
    run,
    sent,
    stop,
    events,
    emit: (event: string, payload: unknown) => events.get(event)!(payload),
    frame: () => frames.splice(0).forEach((f) => f()),
    states: () => sent.filter(([c]) => c === "navlib_state").map(([, a]) => a.snapshot as CameraSnapshot),
    viewChange: () => viewChanged?.(),
    watched: () => viewChanged !== null,
    connect(next: string) {
      via = next;
      statusChanged();
    },
    set(next: Partial<NavlibSettings>) {
      settings = { ...settings, ...next };
      settingsChanged();
    },
  };
}

describe("the 3D mouse adapter", () => {
  it("sends the command table once and the view it starts with", () => {
    const t = setup();
    expect(t.sent.filter(([c]) => c === "navlib_commands")).toEqual([["navlib_commands", { commands: NAVLIB_COMMANDS }]]);
    expect(t.states()).toHaveLength(1);
  });

  it("leaves the view alone until the driver is the one connected, and lets go when it is not", () => {
    const t = setup({ via: "hid" });
    expect(t.watched()).toBe(false);
    expect(t.states()).toEqual([]);
    t.connect("navlib");
    expect(t.watched()).toBe(true);
    expect(t.states()).toHaveLength(1);
    t.emit("navlib-motion", true);
    t.connect("");
    expect(t.watched()).toBe(false);
    expect(t.host.motion).toHaveBeenLastCalledWith(false);
    expect(t.host.showPivot).toHaveBeenLastCalledWith(null);
  });

  it("sends at most one view per frame", () => {
    const t = setup();
    t.viewChange();
    t.viewChange();
    expect(t.states()).toHaveLength(1);
    t.frame();
    expect(t.states()).toHaveLength(2);
  });

  it("applies the driver's matrix once, in motion or not", () => {
    const t = setup();
    const world = t.states()[0].world;
    t.emit("navlib-view", { world });
    expect(t.host.apply).toHaveBeenCalledTimes(1);
    expect(t.host.apply).toHaveBeenCalledWith({ world });
    t.frame();
    expect(t.states()).toHaveLength(2);
    t.emit("navlib-motion", true);
    t.emit("navlib-view", { world });
    expect(t.host.apply).toHaveBeenCalledTimes(2);
  });

  it("passes matrices in three's element order, as the shell's front view is written", () => {
    const t = setup();
    const world = t.states()[0].world;
    expect(world.map((v) => v + 0)).toEqual([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, -10, 0, 1]);
    const camera = new THREE.PerspectiveCamera();
    expect(applyWorld(camera, world)).toBe(true);
    camera.matrixWorld.toArray().forEach((v, i) => expect(v).toBeCloseTo(world[i], 12));
  });

  it("forwards motion and picks the rotation point again at its start", () => {
    const t = setup({ settings: { pivot: "centre" } });
    t.emit("navlib-motion", true);
    expect(t.host.motion).toHaveBeenLastCalledWith(true);
    expect(t.states()).toHaveLength(2);
    expect(t.states()[1].pivot).toEqual([7, 8, 9]);
    expect(t.host.motion.mock.invocationCallOrder[0]).toBeLessThan(t.host.pivotFor.mock.invocationCallOrder.at(-1)!);
    t.emit("navlib-motion", false);
    expect(t.host.motion).toHaveBeenLastCalledWith(false);
  });

  it("marks only the view sent in answer to a motion's start", () => {
    const t = setup();
    const marks = () => t.states().map((s) => (s as { motionStart?: boolean }).motionStart);
    t.viewChange();
    t.frame();
    t.emit("navlib-motion", true);
    t.viewChange();
    t.frame();
    t.emit("navlib-motion", false);
    expect(marks()).toEqual([undefined, undefined, true, undefined]);
  });

  it("sends the pivot the setting asks for, and the pointer's when nothing is selected", () => {
    const empty = setup({ settings: { pivot: "selection" } });
    expect(empty.states()[0].pivot).toEqual([1, 2, 3]);
    const selected = setup({ settings: { pivot: "selection" }, selectionBox: box });
    expect(selected.states()[0].pivot).toEqual([7, 8, 9]);
    expect(selected.host.pivotFor).toHaveBeenCalledWith("selection");
    empty.set({ pivot: "centre" });
    empty.frame();
    expect(empty.states()[1].pivot).toEqual([7, 8, 9]);
  });

  it("runs an enabled command from the table and nothing else", () => {
    const t = setup();
    t.emit("navlib-command", "view.fit");
    expect(t.run).toHaveBeenCalledTimes(1);
    for (const id of ["edit.delete", "file.new", "view.nothing", "", 7]) t.emit("navlib-command", id);
    expect(t.run).toHaveBeenCalledTimes(1);
  });

  it("draws the rotation point while the driver shows it and the setting allows", () => {
    const t = setup();
    t.emit("navlib-pivot", { visible: true, position: [4, 5, 6] });
    expect(t.host.showPivot).toHaveBeenLastCalledWith([4, 5, 6]);
    t.set({ showPivot: false });
    expect(t.host.showPivot).toHaveBeenLastCalledWith(null);
    t.set({ showPivot: true });
    expect(t.host.showPivot).toHaveBeenLastCalledWith([4, 5, 6]);
    t.emit("navlib-pivot", { visible: false, position: [4, 5, 6] });
    expect(t.host.showPivot).toHaveBeenLastCalledWith(null);
  });

  it("stops listening when disconnected", () => {
    const t = setup();
    t.stop();
    expect(t.events.size).toBe(0);
    expect(t.watched()).toBe(false);
  });
});

describe("the command table", () => {
  const actions = buildMenuActions({
    selection: { total: 0, faces: 0, edges: 0, groups: 0, instances: 0 },
    styles: {},
    leftTabs: [],
    file: {},
    edit: {},
    open: {},
    anim: {},
  } as never);

  it("names only menu actions that exist, each once", () => {
    for (const { id } of NAVLIB_COMMANDS) expect(actions[id], id).toBeTruthy();
    expect(new Set(NAVLIB_COMMANDS.map((c) => c.id)).size).toBe(NAVLIB_COMMANDS.length);
  });

  it("holds every command the SketchUp settings importer maps", () => {
    const tools = "select line freehand arc arccenter arc3 pie rect rrect circle polygon push offset followme move rotate scale tape dimension text paint erase section orbit pan zoom zoomwindow position lookaround walk";
    const views = "fit top front right left back iso prev next parallel perspective";
    const ids = [...views.split(" ").map((v) => `view.${v}`), "edit.undo", "edit.redo", "edit.delete", ...tools.split(" ").map((t) => `tool:${t}`)];
    expect(NAVLIB_COMMANDS.map((c) => c.id).sort()).toEqual(ids.sort());
  });
});
