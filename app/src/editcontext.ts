import { Matrix4, Vector3 } from "three";
import type { Scene } from "./engine";

export type Selectable = Pick<
  Scene,
  | "editing" | "inside" | "editPath" | "activeGroup" | "groups" | "instances" | "cages"
  | "positions" | "triFace" | "edges" | "edgeIds" | "edgeList" | "instanced" | "rest"
  | "editPositions" | "editTriFace" | "insidePositions" | "insideTriOwner" | "insideEdges" | "insideEdgeIds"
>;

const views = new WeakMap<object, unknown>();

export function selectable<S extends Partial<Selectable>>(scene: S): S {
  if (scene.editing == null) return scene;
  const known = views.get(scene);
  if (known) return known as S;

  const hard = (scene.edgeList ?? []).filter((e) => !e.soft);
  const own = hard.flatMap((e) => [...e.a, ...e.b]);
  const view: S = {
    ...scene,
    groups: scene.inside?.groups ?? [],
    instances: scene.inside?.instances ?? [],
    activeGroup: scene.inside?.activeGroup ?? null,
    positions: joined(Float32Array, scene.editPositions, scene.insidePositions),
    triFace: joined(Uint32Array, scene.editTriFace, scene.insideTriOwner),
    edges: joined(Float32Array, own, scene.insideEdges),
    edgeIds: joined(Uint32Array, hard.map((e) => e.id), scene.insideEdgeIds),
    instanced: undefined,
    rest: undefined,
    cages: undefined,
  };
  views.set(scene, view);
  return view;
}

function joined<T extends Float32Array | Uint32Array>(List: new (n: number) => T, a?: ArrayLike<number>, b?: ArrayLike<number>): T {
  const out = new List((a?.length ?? 0) + (b?.length ?? 0));
  if (a) out.set(a);
  if (b) out.set(b, a?.length ?? 0);
  return out;
}

export function levelKey(scene: Partial<Pick<Scene, "editPath" | "inside" | "editing" | "activeGroup">>): string {
  const path = (scene.editPath ?? []).map((step) => step.id).join(".");
  const group = scene.editing == null ? scene.activeGroup : scene.inside?.activeGroup;
  return `${path}:${group ?? ""}`;
}

export function rootPlacements<T>(scene: { editing: number | null; instances: T[] } | null | undefined): T[] {
  return scene && scene.editing == null ? scene.instances : [];
}

const AS_GIVEN = new Set(["place", "place_many", "insert", "insert_file", "section_plane", "section_edit"]);

/** Inside a component, the engine works in the component's own coordinates. */
export function toLocal(cmd: Record<string, unknown>, scene: Pick<Scene, "editing" | "editTransform">): Record<string, unknown> {
  if (scene.editing == null || AS_GIVEN.has(String(cmd.cmd))) return cmd;
  const inv = new Matrix4().fromArray(scene.editTransform).invert();
  const isV = (a: unknown): a is [number, number, number] => Array.isArray(a) && a.length === 3 && typeof a[0] === "number";
  const vector = (a: [number, number, number]) => new Vector3(...a);
  const pt = (a: unknown) => (isV(a) ? vector(a).applyMatrix4(inv).toArray() : a);
  const dir = (a: unknown) => (isV(a) ? vector(a).transformDirection(inv).toArray() : a);
  const vec = (a: unknown) => (isV(a) ? vector(a).applyMatrix4(inv).sub(new Vector3().applyMatrix4(inv)).toArray() : a);

  const out: Record<string, unknown> = { ...cmd };
  for (const k of ["from", "to", "center", "start", "end", "at", "point"]) if (k in out) out[k] = pt(out[k]);
  for (const k of ["normal", "axis", "direction"]) if (k in out) out[k] = dir(out[k]);
  if ("by" in out) out.by = vec(out.by);
  if (Array.isArray(out.points)) out.points = (out.points as unknown[]).map(pt);
  // the Axes tool inside a component sets the component's own axes, kept in its coordinates (#266)
  if ((out.cmd === "set_axes" || out.cmd === "slice") && "origin" in out) out.origin = pt(out.origin);
  if (out.cmd === "set_axes") {
    for (const k of ["x", "y"]) if (k in out) out[k] = dir(out[k]);
  }
  return out;
}

export function inContext<R>(
  scene: () => Pick<Scene, "editing" | "editTransform"> | null,
  send: (cmd: Record<string, unknown>) => R,
): (cmd: Record<string, unknown>) => R {
  return (cmd) => {
    const now = scene();
    return send(now ? toLocal(cmd, now) : cmd);
  };
}
