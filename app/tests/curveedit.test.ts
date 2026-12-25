import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { CurveEditor, planeOf, type CurveNow } from "../src/curveedit";

const g = globalThis as Record<string, unknown>;
g.window ??= globalThis;
const { contextItems } = await import("../src/contextmenu");

const now = (n = 4): CurveNow => ({ points: Array.from({ length: n }, (_, i) => [i, i % 2, 0] as [number, number, number]), closed: false, segments: 4, corners: Array(n).fill(false) });
function editor(read: (edge: number) => Promise<CurveNow | null>, ok = true) {
  const onGone = vi.fn();
  const sent: Record<string, unknown>[] = [];
  const ed = new CurveEditor(
    { curve: 9, root: new THREE.Group(), host: {} as HTMLElement, camera: () => new THREE.OrthographicCamera(), edge: () => 1, read, run: async (c) => (sent.push(c), { ok }) as never, snap: () => null, onUi: () => {}, onGone },
    now(),
  );
  return { ed, onGone, sent };
}

describe("editing a curve by its points (#770)", () => {
  it("drags in the curve's own plane when it has one", () => {
    expect(planeOf(now().points)!.normal.toArray().map(Math.abs)).toEqual([0, 0, 1]);
    expect(planeOf([[0, 0, 0], [1, 0, 0], [2, 0, 0]])).toBeNull();
    expect(planeOf([[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 2]])).toBeNull();
  });

  it("stays open when an undo replaced the edge it asked about, and closes when the curve is gone", async () => {
    let calls = 0;
    const a = editor(async () => (++calls === 1 ? null : now(5)));
    await a.ed.refresh();
    expect(a.onGone).not.toHaveBeenCalled();
    expect(a.ed.pts.length).toBe(5);
    const b = editor(async () => null);
    await b.ed.refresh();
    expect(b.onGone).toHaveBeenCalledOnce();
  });

  it("removes the picked point, but never below what a curve needs, and puts it back when refused", async () => {
    const { ed, sent } = editor(async () => now());
    for (let i = 0; i < 4; i++) {
      ed.sel = 0;
      await ed.remove();
    }
    expect(sent.length).toBe(2);
    expect(ed.pts).toEqual(now().points.slice(2));
    const no = editor(async () => now(), false);
    no.ed.sel = 1;
    await no.ed.remove();
    expect(no.ed.pts).toEqual(now().points);
  });

  it("is in the right-click menu for one curve, not for lines or two curves", () => {
    const edge = (id: number, curve: number | null) => ({ id, curve, a: [0, 0, 0], b: [1, 0, 0], soft: false, group: null });
    const scene = { faces: [], edgeList: [edge(1, null), edge(2, 7), edge(3, 7), edge(4, 8)], groups: [], instances: [], views: [], materials: [], cages: {}, editing: null, activeGroup: null, units: "m", tags: {} } as never;
    const editCurve = vi.fn();
    const item = (edges: number[]) => contextItems(scene, { faces: [], edges, groups: [], instances: [] }, (async () => ({ ok: true })) as never, () => {}, () => {}, null, undefined, undefined, { subdivide: () => {}, subdBox: () => {}, editCurve }).find((x) => x.labelId === "context.editCurve");
    item([2, 3])!.run();
    expect(editCurve).toHaveBeenCalledWith(2);
    expect(item([1])).toBeUndefined();
    expect(item([2, 4])).toBeUndefined();
  });
});
