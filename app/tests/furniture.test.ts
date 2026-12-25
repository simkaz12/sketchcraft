// The Furniture download against the real engine (see pluginharness.ts; skipped without one): sizes that suit people,
// every type in every style a solid, named, floor-standing piece, drawers and boards counted by hand, a bed that fits its
// mattress, bad input refused with a message, one Undo.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine, type Reply } from "./pluginharness";

type Part = { id: number; name: string; kind: string; size: number[]; origin: number[]; axes: { u: number[]; w: number[]; n: number[] }; extent: number[] };

function box(p: Part) {
  const lo = [...p.origin];
  const hi = [...p.origin];
  [p.axes.u, p.axes.w, p.axes.n].forEach((d, i) => {
    for (let k = 0; k < 3; k++) {
      const v = d[k] * p.extent[i];
      if (v < 0) lo[k] += v;
      else hi[k] += v;
    }
  });
  return { lo, hi };
}

describe.skipIf(!bin)("Furniture", { timeout: 90000 }, () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const parts = async () => (await engine.run({ cmd: "parts" })).parts as Part[];
  const named = (ps: Part[], name: string) => ps.filter((p) => p.name === name);
  const build = async (answers: Record<string, unknown>, selection: Record<string, number[]> = {}) => {
    const p = loadPlugin("furniture", engine);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const form = (f: any) => ({ ...defaults(f), ...answers });
    await p.commands["furniture-build"](p.ctx([form, form], selection));
    return p;
  };
  const solid = async () => {
    const q = (await engine.run({ cmd: "quantities" })).objects as Reply[];
    expect(q.length).toBeGreaterThan(0);
    expect(q.every((o) => o.solid === true && o.volume > 0)).toBe(true);
  };
  const bounds = async () => {
    const b = (await engine.run({ cmd: "info" })).bounds as { min: number[]; max: number[] };
    return { lo: b.min, hi: b.max };
  };

  it("builds a shaker dining table at 75 cm with planks, breadboard ends, tapered legs and aprons", async () => {
    await engine.run({ cmd: "new" });
    const p = await build({ type: "Dining table", style: "Shaker", wood: "Oak", breadboard: true });
    expect(p.toasts.at(-1)).toMatch(/^Built a shaker dining table in oak: \d+ parts\./);
    const ps = await parts();
    // 0.9 m wide in boards of about 16 cm: 6 boards; two breadboard ends; four legs; four aprons
    expect(named(ps, "Top board")).toHaveLength(6);
    expect(named(ps, "Breadboard end")).toHaveLength(2);
    expect(named(ps, "Leg")).toHaveLength(4);
    expect(named(ps, "Apron")).toHaveLength(4);
    const b = await bounds();
    expect(b.lo[2]).toBeCloseTo(0, 3);
    expect(b.hi[2]).toBeCloseTo(0.75, 3);
    expect(b.hi[0] - b.lo[0]).toBeCloseTo(1.8, 2);
    expect(b.hi[1] - b.lo[1]).toBeCloseTo(0.9, 2);
    // the top is 30 mm thick, on top of the legs
    const board = box(named(ps, "Top board")[0]);
    expect(board.hi[2] - board.lo[2]).toBeCloseTo(0.03, 3);
    await solid();
    const cut = loadPlugin("cutlist", engine);
    await cut.commands["cut-list"](cut.ctx());
    const rows = cut.out.shown!.table!.rows.map((r) => String(r[0]));
    expect(rows.some((r) => r.startsWith("Top board"))).toBe(true);
    expect(rows.some((r) => r.startsWith("Apron"))).toBe(true);
  });

  it("builds every type in every style as a solid piece that stands on the floor", async () => {
    const types = ["Dining table", "Coffee table", "Side table", "Desk", "Bench", "Chair", "Bed"];
    const heights: Record<string, [number, number]> = { "Dining table": [0.75, 0.75], "Coffee table": [0.43, 0.43], "Side table": [0.55, 0.55], Desk: [0.74, 0.74], Bench: [0.46, 0.46], Chair: [0.8, 1.0], Bed: [0.9, 1.7] };
    for (const type of types) {
      for (const style of ["Shaker", "Mid-century", "Modern"]) {
        await engine.run({ cmd: "new" });
        const p = await build({ type, style });
        expect(p.toasts.at(-1), `${type} ${style}`).toMatch(/^Built a /);
        const b = await bounds();
        expect(b.lo[2], `${type} ${style} floor`).toBeGreaterThanOrEqual(-1e-3);
        expect(b.lo[2], `${type} ${style} floor`).toBeLessThan(0.02);
        expect(b.hi[2], `${type} ${style} height`).toBeGreaterThanOrEqual(heights[type][0] - 1e-3);
        expect(b.hi[2], `${type} ${style} height`).toBeLessThanOrEqual(heights[type][1] + 0.1);
        await solid();
      }
    }
  });

  it("makes a chair with a 46 cm seat, optionally upholstered", async () => {
    await engine.run({ cmd: "new" });
    const p = await build({ type: "Chair", style: "Mid-century", upholstered: true, seat: 0.5, width: 0.5 });
    expect(p.toasts.at(-1)).toMatch(/mid-century chair/);
    const ps = await parts();
    const seat = box(named(ps, "Seat")[0]);
    expect(seat.hi[2]).toBeCloseTo(0.5, 3);
    expect(seat.hi[0] - seat.lo[0]).toBeCloseTo(0.5, 3);
    expect(named(ps, "Seat cushion")).toHaveLength(1);
    expect(named(ps, "Front leg")).toHaveLength(2);
    expect(named(ps, "Back leg")).toHaveLength(2);
  });

  it("fits a bed to its mattress, with slats, a centre rail on wide beds, pillows and a blanket", async () => {
    await engine.run({ cmd: "new" });
    await build({ type: "Bed", style: "Shaker", size: "Queen (152 × 203 cm)" });
    let ps = await parts();
    const m = box(named(ps, "Mattress")[0]);
    expect(m.hi[0] - m.lo[0]).toBeCloseTo(1.52, 2);
    expect(m.hi[1] - m.lo[1]).toBeCloseTo(2.025, 2);
    expect(named(ps, "Pillow")).toHaveLength(2);
    expect(named(ps, "Blanket")).toHaveLength(1);
    expect(named(ps, "Centre rail")).toHaveLength(1);
    expect(named(ps, "Side rail")).toHaveLength(2);
    // slats: about every 10 cm along the mattress, none beyond the rails
    const slats = named(ps, "Slat");
    expect(slats.length).toBeGreaterThanOrEqual(18);
    for (const s of slats) {
      const b = box(s);
      expect(Math.abs(b.lo[0])).toBeLessThan(0.8);
    }
    await engine.run({ cmd: "new" });
    await build({ type: "Bed", style: "Modern", size: "Twin (97 × 191 cm)", bedding: false });
    ps = await parts();
    expect(named(ps, "Pillow")).toHaveLength(0);
    expect(named(ps, "Blanket")).toHaveLength(0);
    expect(named(ps, "Centre rail")).toHaveLength(0);
    const m2 = box(named(ps, "Mattress")[0]);
    expect(m2.hi[0] - m2.lo[0]).toBeCloseTo(0.97, 2);
    await solid();
  });

  it("puts drawers in a desk, with a front, sides, back, bottom and a pull each", async () => {
    await engine.run({ cmd: "new" });
    await build({ type: "Desk", style: "Shaker", drawers: 2 });
    const ps = await parts();
    expect(named(ps, "Drawer front")).toHaveLength(2);
    expect(named(ps, "Drawer side")).toHaveLength(4);
    expect(named(ps, "Drawer back")).toHaveLength(2);
    expect(named(ps, "Drawer bottom")).toHaveLength(2);
    expect(named(ps, "Drawer pull")).toHaveLength(2);
    // the drawers sit under the top, in front of the back apron
    const top = Math.min(...[...named(ps, "Top board")].map((p) => box(p).lo[2]));
    for (const f of named(ps, "Drawer front")) expect(box(f).hi[2]).toBeLessThanOrEqual(top + 1e-3);
    await solid();
    await engine.run({ cmd: "new" });
    await build({ type: "Desk", style: "Modern", drawers: 0 });
    expect(named(await parts(), "Drawer front")).toHaveLength(0);
  });

  it("takes sizes you type, in other shapes, and builds on a level floor face", async () => {
    await engine.run({ cmd: "new" });
    await build({ type: "Coffee table", style: "Modern", length: 1.4, width: 0.7, height: 0.4, shelf: true, shape: "Round or oval" });
    const b = await bounds();
    expect(b.hi[2]).toBeCloseTo(0.4, 3);
    expect(b.hi[0] - b.lo[0]).toBeCloseTo(1.4, 1);
    expect(named(await parts(), "Lower shelf")).toHaveLength(1);
    await engine.run({ cmd: "new" });
    const sq = await engine.run({ cmd: "polygon", points: [[2, 2, 0.3], [4, 2, 0.3], [4, 4, 0.3], [2, 4, 0.3]] });
    const face = sq.face as number;
    await build({ type: "Side table", style: "Modern" }, { faces: [face] });
    // centred on the face (3, 3), standing on it (0.3 m up)
    const top = box(named(await parts(), "Top")[0]);
    expect((top.lo[0] + top.hi[0]) / 2).toBeCloseTo(3, 2);
    expect((top.lo[1] + top.hi[1]) / 2).toBeCloseTo(3, 2);
    expect(top.hi[2]).toBeCloseTo(0.3 + 0.55, 3);
  });

  it("refuses bad input with a message and builds nothing", async () => {
    await engine.run({ cmd: "new" });
    let p = await build({ type: "Dining table", length: 0.1 });
    expect(p.toasts.at(-1)).toMatch(/^The length must be between/);
    p = await build({ type: "Dining table", length: "wide" });
    expect(p.toasts.at(-1)).toMatch(/^The length isn't a number/);
    p = await build({ type: "Desk", length: 0.9, width: 1.0 });
    expect(p.toasts.at(-1)).toMatch(/^The length must be at least the width/);
    p = await build({ type: "Chair", seat: 0.9 });
    expect(p.toasts.at(-1)).toMatch(/^The seat height must be between/);
    p = await build({ type: "Bed", headboard: 3 });
    expect(p.toasts.at(-1)).toMatch(/^The headboard height must be between/);
    const info = await engine.run({ cmd: "info" });
    expect(info.groups).toHaveLength(0);
    // two faces picked
    const q = loadPlugin("furniture", engine);
    await q.commands["furniture-build"](q.ctx([], { faces: [1, 2] }));
    expect(q.toasts.at(-1)).toMatch(/^Pick one floor face/);
  });

  it("is one Undo, and builds its sample", async () => {
    await engine.run({ cmd: "new" });
    const batch = await engine.run({ cmd: "begin_batch" });
    const p = loadPlugin("furniture", engine);
    await p.commands["furniture-sample"](p.ctx());
    await engine.run({ cmd: "end_batch", id: batch.id });
    expect(p.toasts.at(-1)).toMatch(/^Built six sample pieces/);
    const ps = await parts();
    expect(named(ps, "Mattress")).toHaveLength(1);
    expect(named(ps, "Drawer front").length).toBeGreaterThanOrEqual(2);
    await engine.run({ cmd: "undo" });
    const info = await engine.run({ cmd: "info" });
    expect(info.groups).toHaveLength(0);
    expect(info.instances).toHaveLength(0);
  });
});
