// The Panels and lattices download against the real engine (see pluginharness.ts; skipped without one): every pattern makes one
// closed solid of the depth asked, the bars are as thick as asked everywhere, the openings stay clear of the border and of
// the face's holes, the numbers it shows are true, and a run is one Undo.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine } from "./pluginharness";

/* eslint-disable @typescript-eslint/no-explicit-any */
const src = fs.readFileSync(path.resolve(__dirname, "../../core/plugins/panels-lattices/main.js"), "utf8");
const lib: Record<string, (...a: any[]) => any> = new Function("sketchcraft", `${src}\nreturn { planPanel, checkOptions, openingsOf, insideAll, faceFrame, insetPoly, slatFaces };`)({ command: () => {} });

const PATTERNS = ["Honeycomb", "Voronoi", "Louvres", "Slats", "Round holes", "Slot holes", "Diamond lattice", "Moorish star"];
const base = { pattern: "Honeycomb", size: 0, bar: 0.006, border: 0.02, depth: 0.01, length: 0, angle: 40, star: 0.55, layout: "Staggered", rotation: 0, direction: "Out of the face", seed: 1, material: "Birch plywood", colour: "", removeFace: false, name: "" };
const rectShape = { outer: [[0, 0, 0], [0.9, 0, 0], [0.9, 0.6, 0], [0, 0.6, 0]], holes: [] as number[][][] };
const lShape = { outer: [[0, 0, 0], [0.9, 0, 0], [0.9, 0.4, 0], [0.5, 0.4, 0], [0.5, 0.9, 0], [0, 0.9, 0]], holes: [] as number[][][] };
const holed = { outer: rectShape.outer, holes: [Array.from({ length: 20 }, (_, i) => [0.45 + 0.12 * Math.cos((i / 20) * 2 * Math.PI), 0.3 + 0.12 * Math.sin((i / 20) * 2 * Math.PI), 0])] };
const sizes: Record<string, number> = { Honeycomb: 0.06, Voronoi: 0.07, Louvres: 0.05, Slats: 0.04, "Round holes": 0.04, "Slot holes": 0.03, "Diamond lattice": 0.06, "Moorish star": 0.2 };

const segDist = (p: number[], a: number[], b: number[]) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]);
};
/** Closest two polygons come (vertex to edge, both ways; they never cross). */
const gap = (A: number[][], B: number[][]) => {
  let m = Infinity;
  for (const p of A) for (let i = 0; i < B.length; i++) m = Math.min(m, segDist(p, B[i], B[(i + 1) % B.length]));
  for (const p of B) for (let i = 0; i < A.length; i++) m = Math.min(m, segDist(p, A[i], A[(i + 1) % A.length]));
  return m;
};

describe.skipIf(!bin)("Panels and lattices in the engine", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const makeFace = async (shape = rectShape) => {
    await engine.run({ cmd: "new" });
    const f = await engine.run({ cmd: "polygon", points: shape.outer });
    for (const h of shape.holes) {
      const hole = await engine.run({ cmd: "polygon", points: h });
      await engine.run({ cmd: "delete", ids: [hole.face] });
    }
    return f.face as number;
  };
  const run = async (faceId: number, answers: Record<string, unknown>, back = false) => {
    const p = loadPlugin("panels-lattices", engine);
    let confirm = "";
    await p.commands["panel-lattice"](p.ctx([(f: any) => ({ ...defaults(f), ...answers }), (f: any) => ((confirm = f.text), { back })], { faces: [faceId] }));
    return { p, confirm };
  };
  const planOf = async (faceId: number, o: Record<string, unknown>) => {
    const faces = (await engine.run({ cmd: "faces", outlines: true })).faces;
    const f = faces.find((x: any) => x.id === faceId);
    return lib.planPanel({ run: (c: any) => engine.run(c) }, f, { ...base, ...o });
  };
  const volumeOf = async (name: string) => ((await engine.run({ cmd: "quantities" })).objects as any[]).find((o) => o.name === name)?.volume as number;

  for (const pattern of PATTERNS) {
    it(`${pattern}: one closed solid, the depth asked, the numbers true`, async () => {
      const id = await makeFace();
      const o = { pattern, size: sizes[pattern], depth: 0.012, bar: 0.007, border: 0.025, ...(pattern === "Louvres" ? { bar: 0.01, depth: 0.03 } : {}) };
      const { p, confirm } = await run(id, o);
      expect(confirm).toMatch(/opening/);
      const check = await engine.run({ cmd: "check" });
      expect(check.groups).toHaveLength(1);
      expect(check.groups[0]).toMatchObject({ name: `${pattern} panel`, closed: true });
      const b = (await engine.run({ cmd: "info" })).bounds;
      expect(b.min[2]).toBeCloseTo(0, 6);
      expect(b.max[2]).toBeCloseTo(o.depth, 6);
      expect(b.max[0]).toBeCloseTo(0.9, 6);
      expect(b.max[1]).toBeCloseTo(0.6, 6);
      // what the window says matches what was built
      const rows = p.out.shown!.table!.rows as [string, string | number][];
      const openings = Number(rows.find((r) => r[0] === "Openings")![1]);
      const open = parseFloat(String(rows.find((r) => r[0] === "Open area")![1]));
      expect(p.toasts.at(-1)).toBe(`${pattern}: ${openings} ${openings === 1 ? "opening" : "openings"}, ${open}% open.`);
      expect(p.out.selected!.groups).toHaveLength(1);
      if (pattern !== "Louvres") {
        // the solid is the face less the openings, a depth thick
        const vol = await volumeOf(`${pattern} panel`);
        expect(vol / o.depth).toBeCloseTo(0.54 * (1 - open / 100), 2);
      }
    });
  }

  it("keeps every opening clear of the border and of each other, by at least the bar thickness", async () => {
    for (const pattern of PATTERNS.filter((x) => x !== "Louvres")) {
      const id = await makeFace();
      const bar = 0.007, border = 0.025;
      const plan = await planOf(id, { pattern, size: sizes[pattern], bar, border });
      expect(plan.error, pattern).toBeUndefined();
      expect(plan.openings.length, pattern).toBe(plan.stats.openings);
      for (const r of plan.openings) for (const q of r) {
        expect(Math.min(q[0], 0.9 - q[0], q[1], 0.6 - q[1]), pattern).toBeGreaterThan(border - 1e-6);
      }
      // bars: neighbours are never closer than the bar thickness (and never overlap)
      for (let i = 0; i < plan.openings.length; i++) for (let j = i + 1; j < plan.openings.length; j++) {
        const A = plan.openings[i], B = plan.openings[j];
        const near = (a: number[][], b: number[][]) => {
          const xs = (r: number[][]) => [Math.min(...r.map((p) => p[0])), Math.max(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[1]))];
          const [a0, a1, a2, a3] = xs(a), [b0, b1, b2, b3] = xs(b);
          return a1 > b0 - 0.05 && b1 > a0 - 0.05 && a3 > b2 - 0.05 && b3 > a2 - 0.05;
        };
        if (!near(A, B)) continue;
        expect(gap(A, B), `${pattern} ${i} ${j}`).toBeGreaterThan(bar - 1e-6);
      }
    }
  });

  it("works on an L shape and round a hole in the face, leaving the hole as it was and a border round it", async () => {
    for (const shape of [lShape, holed]) {
      for (const pattern of ["Honeycomb", "Voronoi", "Round holes", "Moorish star", "Diamond lattice", "Slats"]) {
        const id = await makeFace(shape);
        const { p } = await run(id, { pattern, size: sizes[pattern], border: 0.02 });
        expect(p.toasts.at(-1), pattern).toMatch(/opening/);
        const check = await engine.run({ cmd: "check" });
        expect(check.groups.every((g: any) => g.closed), pattern).toBe(true);
        const faceArea = shape === lShape ? 0.9 * 0.4 + 0.5 * 0.5 : 0.54 - Math.PI * 0.12 * 0.12 * 0.9877;
        const rows = p.out.shown!.table!.rows as [string, string | number][];
        const open = parseFloat(String(rows.find((r) => r[0] === "Open area")![1]));
        expect((await volumeOf(`${pattern} panel`)) / 0.01, pattern).toBeCloseTo(faceArea * (1 - open / 100), 2);
      }
    }
    // nothing is cut in the hole's border: every opening stays away from the hole
    const id = await makeFace(holed);
    const plan = await planOf(id, { pattern: "Round holes", size: 0.04, border: 0.02 });
    for (const r of plan.openings) for (const q of r) expect(Math.hypot(q[0] - 0.45, q[1] - 0.3)).toBeGreaterThan(0.12 + 0.02 - 1e-3);
  });

  it("louvres are a frame with real slats at the angle asked", async () => {
    const id = await makeFace();
    const plan = await planOf(id, { pattern: "Louvres", size: 0.05, bar: 0.01, depth: 0.03, angle: 45, border: 0.025 });
    // 0.55 m of opening, each slat 0.01/cos45 wide and sheared by 0.03: they fit (0.55 - 0.0141 - 0.03) / 0.05 + 1 = 11 times
    expect(plan.stats.slats).toBe(11);
    expect(plan.slatList).toHaveLength(11);
    const sheared = plan.slatList[0];
    expect(sheared.shift).toBeCloseTo(0.03, 9);
    expect(sheared.s).toBeCloseTo(0.01 / Math.cos(Math.PI / 4), 9);
    // every slat is a closed solid pointing outwards
    for (const sl of plan.slatList) {
      const faces = lib.slatFaces(plan.frame, plan, sl, 0.03, 1);
      const edges = new Map<string, number>();
      let vol = 0;
      for (const f of faces) {
        for (let i = 0; i < f.length; i++) edges.set(f[i].join() + ">" + f[(i + 1) % f.length].join(), 1);
        for (let i = 1; i + 1 < f.length; i++) vol += (f[0][0] * (f[i][1] * f[i + 1][2] - f[i][2] * f[i + 1][1]) - f[0][1] * (f[i][0] * f[i + 1][2] - f[i][2] * f[i + 1][0]) + f[0][2] * (f[i][0] * f[i + 1][1] - f[i][1] * f[i + 1][0])) / 6;
      }
      expect(vol).toBeGreaterThan(0);
      for (const e of edges.keys()) {
        const [a, b] = e.split(">");
        expect(edges.has(b + ">" + a)).toBe(true);
      }
    }
    // built: slats stay within the depth and the frame
    await run(id, { pattern: "Louvres", size: 0.05, bar: 0.01, depth: 0.03, angle: 45, border: 0.025 });
    const b = (await engine.run({ cmd: "info" })).bounds;
    expect(b.max[2]).toBeCloseTo(0.03, 6);
    expect(b.min[2]).toBeCloseTo(0, 6);
    expect(b.max[0]).toBeCloseTo(0.9, 6);
    const solid = (await engine.run({ cmd: "check" })).groups[0];
    expect(solid.closed).toBe(true);
  });

  it("louvres turned to run up and down", async () => {
    const id = await makeFace();
    const plan = await planOf(id, { pattern: "Louvres", size: 0.06, bar: 0.01, depth: 0.03, angle: 30, rotation: 90, border: 0.025 });
    expect(plan.error).toBeUndefined();
    // along 0.9 m, so fewer than the 0.6 m high face
    expect(plan.stats.slats).toBe(Math.floor((0.85 - 0.01 / Math.cos(Math.PI / 6) - 0.03 * Math.tan(Math.PI / 6)) / 0.06) + 1);
  });

  it("puts the panel into the face, or on a wall, and can remove the face", async () => {
    let id = await makeFace();
    await run(id, { pattern: "Slats", size: 0.05, direction: "Into the face", depth: 0.02, removeFace: true });
    let b = (await engine.run({ cmd: "info" })).bounds;
    expect(b.min[2]).toBeCloseTo(-0.02, 6);
    expect(b.max[2]).toBeCloseTo(0, 6);
    expect((await engine.run({ cmd: "info" })).faces).toBeGreaterThan(0);
    expect((await engine.run({ cmd: "faces" })).faces.some((f: any) => f.id === id)).toBe(false);
    // a wall facing -y: the panel stands out of it that way
    await engine.run({ cmd: "new" });
    const w = await engine.run({ cmd: "polygon", points: [[0, 0, 0], [0.9, 0, 0], [0.9, 0, 0.6], [0, 0, 0.6]] });
    id = w.face;
    await run(id, { pattern: "Honeycomb", size: 0.06 });
    b = (await engine.run({ cmd: "info" })).bounds;
    expect(b.min[1]).toBeCloseTo(-0.01, 6);
    expect(b.max[1]).toBeCloseTo(0, 6);
    expect(b.max[2]).toBeCloseTo(0.6, 6);
    expect((await engine.run({ cmd: "check" })).groups[0].closed).toBe(true);
  });

  it("is one Undo", async () => {
    const id = await makeFace();
    const batch = await engine.run({ cmd: "begin_batch" });
    await run(id, { pattern: "Voronoi", size: 0.07 });
    await engine.run({ cmd: "end_batch", id: batch.id });
    expect((await engine.run({ cmd: "info" })).groups.length).toBe(1);
    await engine.run({ cmd: "undo" });
    const info = await engine.run({ cmd: "info" });
    expect(info.groups).toHaveLength(0);
    expect(info.faces).toBe(1);
  });

  it("refuses what makes no sense, in plain words, and builds nothing", async () => {
    const id = await makeFace();
    expect(lib.checkOptions({ ...base, bar: 0.0001 })).toMatch(/0\.5 mm/);
    expect(lib.checkOptions({ ...base, depth: 0 })).toMatch(/at least 0\.5 mm/);
    expect(lib.checkOptions({ ...base, colour: "red" })).toMatch(/not a colour/);
    expect(lib.checkOptions({ ...base, size: 0.005, bar: 0.006 })).toMatch(/repeat is too small/);
    expect(lib.checkOptions({ ...base, pattern: "Louvres", size: 0.016, bar: 0.01, angle: 60 })).toMatch(/slats would touch/);
    expect(lib.checkOptions({ ...base, pattern: "Lace" })).toMatch(/Pick a pattern/);
    expect(lib.checkOptions({ ...base })).toBe("");
    expect((await planOf(id, { border: 0.4 })).error).toMatch(/border is too wide/);
    expect((await planOf(id, { size: 0.003, bar: 0.0005 })).error).toMatch(/the most is 2,500/);
    expect((await planOf(id, { pattern: "Louvres", border: 0 })).error).toMatch(/border of at least 1 mm/);
    expect((await planOf(id, { pattern: "Moorish star", size: 2 })).error).toMatch(/No openings fit/);
    const l = await makeFace(lShape);
    expect((await planOf(l, { pattern: "Louvres" })).error).toMatch(/plain face/);
    const h = await makeFace(holed);
    expect((await planOf(h, { pattern: "Louvres" })).error).toMatch(/plain face/);
    // through the form: a bad answer asks again, no panel
    const face = await makeFace();
    const p = loadPlugin("panels-lattices", engine);
    let forms = 0;
    await p.commands["panel-lattice"](p.ctx([(f: any) => (forms++, { ...defaults(f), border: 0.4 }), { back: false }, (f: any) => (forms++, { ...defaults(f), border: 0.02 }), { back: false }], { faces: [face] }));
    expect(forms).toBe(2);
    expect((await engine.run({ cmd: "info" })).groups).toHaveLength(1);
  });

  it("fills a many-cornered concave face in a bounded time, whatever the settings", async () => {
    const star = (n: number) => ({ outer: Array.from({ length: n }, (_, i) => { const r = i % 2 ? 1 : 6, a = (2 * Math.PI * i) / n; return [r * Math.cos(a), r * Math.sin(a), 0]; }), holes: [] as number[][][] });
    for (const n of [200, 400]) {
      const id = await makeFace(star(n));
      // the biggest settings the form allows took 84 seconds on 200 corners before the clipping was made linear; the limit is generous for a slow CI machine
      const t0 = Date.now();
      const plan = await planOf(id, { size: 5, bar: 0.2, border: 1, depth: 1, length: 5 });
      expect(Date.now() - t0, `${n} corners`).toBeLessThan(25000);
      expect(plan.error ?? "", `${n} corners`).toMatch(/^(No openings fit|That face has too many corners|$)/);
      const t1 = Date.now();
      const normal = await planOf(id, {});
      expect(Date.now() - t1, `${n} corners`).toBeLessThan(25000);
      expect(normal.error ?? "", `${n} corners`).toMatch(/^(That would be about [\d,]+ openings; the most is 2,500|That face has too many corners|$)/);
    }
  }, 120000);

  it("is the same for the same seed and the openings follow the turn and the size", async () => {
    const id = await makeFace();
    const a = await planOf(id, { pattern: "Voronoi", size: 0.07, seed: 3 });
    const b = await planOf(id, { pattern: "Voronoi", size: 0.07, seed: 3 });
    const c = await planOf(id, { pattern: "Voronoi", size: 0.07, seed: 4 });
    expect(JSON.stringify(a.openings)).toBe(JSON.stringify(b.openings));
    expect(JSON.stringify(a.openings)).not.toBe(JSON.stringify(c.openings));
    const small = await planOf(id, { pattern: "Round holes", size: 0.03 });
    const big = await planOf(id, { pattern: "Round holes", size: 0.06 });
    expect(small.stats.openings).toBeGreaterThan(big.stats.openings * 3);
    const turned = await planOf(id, { pattern: "Honeycomb", size: 0.06, rotation: 30 });
    expect(turned.error).toBeUndefined();
    // a hole is the repeat less a bar across, however it is staggered
    const dia = small.openings[0];
    const w = Math.max(...dia.map((q: number[]) => q[0])) - Math.min(...dia.map((q: number[]) => q[0]));
    expect(w).toBeGreaterThan((0.03 * 0.78 - 0.006) * 0.95);
    expect(w).toBeLessThan(0.03 * 0.99);
  });

  it("shows square feet in a model in feet, and says what to select", async () => {
    const id = await makeFace();
    const p = loadPlugin("panels-lattices", engine);
    let first = "";
    await p.commands["panel-lattice"]({ ...p.ctx([(f: any) => ((first = f.text), null)], { faces: [id] }), units: "ft" });
    expect(first).toMatch(/Face: 5\.81 ft²/);
    await engine.run({ cmd: "new" });
    const q = loadPlugin("panels-lattices", engine);
    await q.commands["panel-lattice"](q.ctx([], {}));
    expect(q.toasts[0]).toBe("Select the flat face to fill with a panel first.");
  });

  it("builds the sample screens, all closed", async () => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("panels-lattices", engine);
    await p.commands["panel-sample"](p.ctx());
    expect(p.toasts.at(-1)).toMatch(/^Four sample panels/);
    const g = (await engine.run({ cmd: "check" })).groups;
    expect(g.map((x: any) => x.name)).toEqual(["Honeycomb panel", "Voronoi panel", "Moorish star panel", "Louvres panel"]);
    expect(g.every((x: any) => x.closed)).toBe(true);
  });
});
