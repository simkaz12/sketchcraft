// The Trees and plants download against the real engine (see pluginharness.ts; the engine suites are skipped without one),
// and its working-out on its own: every plant is the size asked for, a closed outward-facing solid where it is a solid,
// the same for the same seed, finer at a higher detail, and one Undo.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine } from "./pluginharness";

/* eslint-disable @typescript-eslint/no-explicit-any */
const src = fs.readFileSync(path.resolve(__dirname, "../../core/plugins/plants/main.js"), "utf8");
const lib: { growPlant: (o: any) => any; checkOptions: (o: any) => string } = new Function("sketchcraft", `${src}\nreturn { growPlant, checkOptions };`)({ command: () => {}, tool: () => {} });

const KINDS = ["Broadleaf tree", "Conifer", "Palm", "Birch", "Willow", "Shrub", "Hedge", "Grass clump", "Potted plant"];
const DETAILS = ["Low poly", "Medium", "Detailed"];
const base = { kind: "Broadleaf tree", seed: 1, height: 0, spread: 0, hedgeLength: 4, season: "Summer", leaf: "Natural", flowers: "None", detail: "Medium", style: "Spruce", potPlant: "Bushy", pot: "Terracotta", count: 1, name: "" };
const grow = (o: object) => lib.growPlant({ ...base, ...o });

type P3 = number[];
/** a part's faces as triangles' edges: every directed edge, and the volume it encloses (positive: faces point out) */
function measure(faces: P3[][]) {
  const key = (p: P3) => p.join(",");
  const edges = new Map<string, number>();
  let vol = 0;
  for (const f of faces) {
    for (let i = 0; i < f.length; i++) {
      const a = key(f[i]), b = key(f[(i + 1) % f.length]);
      edges.set(a + ">" + b, (edges.get(a + ">" + b) ?? 0) + 1);
    }
    for (let i = 1; i + 1 < f.length; i++) {
      const [p, q, r] = [f[0], f[i], f[i + 1]];
      vol += (p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0])) / 6;
    }
  }
  let open = 0;
  for (const [e, n] of edges) {
    const [a, b] = e.split(">");
    if (n !== 1 || edges.get(b + ">" + a) !== 1) open++;
  }
  return { open, vol };
}

describe("Trees and plants: the working-out", () => {
  it("grows the same plant from the same seed, and another from another", () => {
    for (const kind of KINDS) {
      const a = JSON.stringify(grow({ kind, seed: 5 }).parts);
      expect(JSON.stringify(grow({ kind, seed: 5 }).parts), kind).toBe(a);
      expect(JSON.stringify(grow({ kind, seed: 6 }).parts), kind).not.toBe(a);
    }
  });

  it("is as tall and as wide as asked, at every detail", () => {
    for (const kind of KINDS) {
      for (const detail of DETAILS) {
        const p = grow({ kind, detail, height: kind === "Hedge" ? 1.2 : 0, spread: 0 });
        const typical = { "Broadleaf tree": [9, 7], Conifer: [12, 5], Palm: [8, 5], Birch: [10, 4.5], Willow: [9, 9], Shrub: [1.2, 1.5], Hedge: [1.2, 0.7], "Grass clump": [0.9, 0.7], "Potted plant": [1.2, 0.6] }[kind]!;
        expect(Math.abs(p.height / typical[0] - 1), `${kind} ${detail} height ${p.height}`).toBeLessThan(0.12);
        if (kind !== "Hedge") expect(Math.abs(p.spread / typical[1] - 1), `${kind} ${detail} spread ${p.spread}`).toBeLessThan(0.45);
      }
    }
    const big = grow({ kind: "Broadleaf tree", height: 15, spread: 12 });
    expect(big.height).toBeCloseTo(15, 0);
    expect(big.spread).toBeGreaterThan(11);
    expect(big.spread).toBeLessThan(13);
    const hedge = grow({ kind: "Hedge", height: 2, spread: 1, hedgeLength: 10, detail: "Low poly" });
    expect(hedge.height).toBeGreaterThan(1.99);
    expect(hedge.height).toBeLessThan(2.05);
  });

  it("makes Medium and Detailed crowns of many small leaf cards you can see through, and a willow of thin hanging strands", () => {
    for (const kind of ["Broadleaf tree", "Birch", "Willow"]) {
      for (const detail of ["Medium", "Detailed"]) {
        const plant = grow({ kind, detail, height: 8, spread: 6 });
        const leaves = plant.parts.filter((p: any) => /^Leaves/.test(p.name));
        const cards = leaves.reduce((n: number, p: any) => n + p.faces.length / 2, 0);
        expect(leaves.every((p: any) => p.twoSided), `${kind} ${detail}`).toBe(true);
        expect(cards, `${kind} ${detail}`).toBeGreaterThan(detail === "Medium" ? 200 : 1000);
        // a card is small: nothing like a solid clump (under a metre across on an 8 m tree)
        for (const p of leaves) for (const f of p.faces) {
          const xs = f.map((q: number[]) => q[0]), ys = f.map((q: number[]) => q[1]), zs = f.map((q: number[]) => q[2]);
          expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs))).toBeLessThan(1.0);
        }
        // the branches reach well into the crown
        const bark = plant.parts.find((p: any) => p.name === "Trunk and branches");
        const near = bark.faces.flat().filter((q: number[]) => q[2] > 4 && Math.hypot(q[0], q[1]) > 1).length;
        expect(near, `${kind} ${detail}`).toBeGreaterThan(40);
      }
    }
    const willow = grow({ kind: "Willow", detail: "Medium", height: 8, spread: 8 });
    const strands = willow.parts.find((p: any) => p.name === "Hanging strands");
    expect(strands.twoSided).toBe(true);
    // strands hang a long way and are narrow, and they start up in the crown
    const zs = strands.faces.flat().map((q: number[]) => q[2]);
    expect(Math.max(...zs)).toBeGreaterThan(4);
    expect(Math.min(...zs)).toBeLessThan(1.5);
    for (const f of strands.faces.slice(0, 200)) {
      const xs = f.map((q: number[]) => q[0]), ys = f.map((q: number[]) => q[1]);
      expect(Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeLessThan(0.5);
    }
  });

  it("makes pines, spruces, cypresses, shrubs and hedges from needle tufts and leaf cards at Medium and Detailed", () => {
    for (const detail of ["Medium", "Detailed"]) {
      for (const style of ["Pine", "Spruce", "Cypress"]) {
        const plant = grow({ kind: "Conifer", style, detail, height: 10, spread: 5 });
        const needles = plant.parts.filter((p: any) => /^Needles/.test(p.name));
        expect(needles.every((p: any) => p.twoSided), `${style} ${detail}`).toBe(true);
        // thin triangles, not stacked cones: lots of them, each small
        const n = needles.reduce((c: number, p: any) => c + p.faces.length, 0);
        expect(n, `${style} ${detail}`).toBeGreaterThan(detail === "Medium" ? 600 : 1500);
        for (const p of needles) for (const f of p.faces.slice(0, 300)) {
          const xs = f.map((q: number[]) => q[0]), ys = f.map((q: number[]) => q[1]), zs = f.map((q: number[]) => q[2]);
          expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs))).toBeLessThan(1.2);
        }
      }
      // a pine: a bare reddish lower trunk, the branches start high
      const pine = grow({ kind: "Conifer", style: "Pine", detail, height: 12, spread: 7 });
      const bark = pine.parts.find((p: any) => p.name === "Trunk and branches");
      expect(bark.material.color[0]).toBeGreaterThan(bark.material.color[2] * 1.8);
      const lowReach = pine.parts.filter((p: any) => /^Needles/.test(p.name)).flatMap((p: any) => p.faces.flat()).filter((q: number[]) => q[2] < 12 * 0.33).length;
      expect(lowReach).toBe(0);
      // shrub and hedge: leaf cards
      for (const kind of ["Shrub", "Hedge"]) {
        const plant = grow({ kind, detail, height: 1.5, spread: kind === "Hedge" ? 0 : 1.8 });
        const leaves = plant.parts.filter((p: any) => /^Leaves/.test(p.name));
        expect(leaves.length, `${kind} ${detail}`).toBeGreaterThan(0);
        expect(leaves.every((p: any) => p.twoSided), `${kind} ${detail}`).toBe(true);
        expect(leaves.reduce((c: number, p: any) => c + p.faces.length / 2, 0), `${kind} ${detail}`).toBeGreaterThan(detail === "Medium" ? 400 : 1200);
      }
    }
    // flowers come as small clusters
    const fl = grow({ kind: "Shrub", detail: "Medium", flowers: "Pink", season: "Spring", height: 1.5, spread: 1.8 }).parts.find((p: any) => p.name === "Flowers");
    expect(fl.faces.length).toBeGreaterThan(8 * 20);
  });

  it("is finer at a higher detail, with the triangle count kept sensible", () => {
    const limits: Record<string, number[]> = { "Broadleaf tree": [1500, 6500, 25000], Conifer: [300, 6500, 25000], Palm: [1500, 4000, 8000], Birch: [2000, 6500, 25000], Willow: [2500, 6500, 25000], Shrub: [1600, 6500, 18000], Hedge: [400, 6500, 14000], "Grass clump": [200, 1500, 4000], "Potted plant": [1800, 5000, 12000] };
    for (const kind of KINDS) {
      const n = DETAILS.map((detail) => grow({ kind, detail }).triangles);
      expect(n[0], kind).toBeLessThan(n[1]);
      expect(n[1], kind).toBeLessThan(n[2]);
      n.forEach((t, i) => expect(t, `${kind} ${DETAILS[i]}`).toBeLessThanOrEqual(limits[kind][i]));
    }
  });

  it("makes every solid part closed, with its faces pointing out", () => {
    for (const kind of KINDS) {
      for (const detail of ["Low poly", "Detailed"]) {
        for (const style of kind === "Conifer" ? ["Spruce", "Pine", "Cypress"] : ["Spruce"]) {
          for (const potPlant of kind === "Potted plant" ? ["Bushy", "Fern", "Spiky leaves", "Small tree"] : ["Bushy"]) {
            const p = grow({ kind, detail, style, potPlant, flowers: "Pink" });
            for (const part of p.parts) {
              if (part.twoSided) continue; // leaves and blades are sheets, painted on both sides
              const m = measure(part.faces);
              const what = `${kind} ${detail} ${style} ${potPlant}: ${part.name}`;
              expect(m.open, `${what} has open or doubled edges`).toBe(0);
              expect(m.vol, `${what} faces point inwards`).toBeGreaterThan(0);
            }
          }
        }
      }
    }
  });

  it("changes colour with the season: deciduous trees are bare in winter, evergreens are not", () => {
    const names = (o: object) => grow(o).parts.map((p: any) => p.name).join("|");
    expect(names({ kind: "Broadleaf tree", season: "Winter" })).not.toMatch(/Leaves/);
    expect(names({ kind: "Broadleaf tree", season: "Summer" })).toMatch(/Leaves/);
    expect(names({ kind: "Conifer", season: "Winter" })).toMatch(/Needles/);
    const colour = (o: object) => grow(o).parts.find((p: any) => /^Leaves$/.test(p.name)).material.color.join();
    expect(colour({ kind: "Broadleaf tree", season: "Autumn" })).not.toBe(colour({ kind: "Broadleaf tree", season: "Summer" }));
    expect(colour({ kind: "Broadleaf tree", season: "Summer", leaf: "Purple" })).not.toBe(colour({ kind: "Broadleaf tree", season: "Summer" }));
  });

  it("adds flowers when asked", () => {
    expect(grow({ kind: "Shrub" }).parts.some((p: any) => p.name === "Flowers")).toBe(false);
    expect(grow({ kind: "Shrub", flowers: "Yellow" }).parts.some((p: any) => p.name === "Flowers")).toBe(true);
  });

  it("refuses sizes that make no sense, in plain words", () => {
    expect(lib.checkOptions({ ...base, height: 400 })).toMatch(/can be 1 to 40 m tall/);
    expect(lib.checkOptions({ ...base, kind: "Hedge", hedgeLength: 0.05 })).toMatch(/0\.2 to 60 m long/);
    expect(lib.checkOptions({ ...base, seed: -1 })).toMatch(/seed/);
    expect(lib.checkOptions({ ...base, kind: "Rose" })).toMatch(/Pick a plant/);
    expect(lib.checkOptions({ ...base })).toBe("");
  });
});

describe.skipIf(!bin)("Trees and plants in the engine", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const plant = async (answers: Record<string, unknown>, selection: Record<string, number[]> = {}, units = "m") => {
    const p = loadPlugin("plants", engine);
    await p.commands.plants({ ...p.ctx([(f: any) => ({ ...defaults(f), ...answers })], selection), units });
    return p;
  };
  const instances = async () => (await engine.run({ cmd: "info" })).instances as { id: number; name: string; component: number }[];

  it("grows each kind as one solid component with a name, and says how many triangles", async () => {
    for (const kind of KINDS) {
      await engine.run({ cmd: "new" });
      const p = await plant({ kind, detail: "Low poly", potPlant: "Fern" });
      const inst = await instances();
      expect(inst, kind).toHaveLength(1);
      expect(inst[0].name).toMatch(new RegExp(`^${kind === "Grass clump" ? "Grass" : kind} 1$`));
      expect(p.toasts.at(-1)).toMatch(/triangles\.$/);
      expect(p.out.selected).toEqual({ instances: [inst[0].id] });
      expect(p.out.shown!.table!.columns).toEqual(["Part", "Triangles"]);
      const q = (await engine.run({ cmd: "quantities", ids: [inst[0].id] })).objects[0];
      // leaves and blades are sheets, so a plant made of them is not one solid; the rest are
      if (["Broadleaf tree", "Conifer", "Birch", "Shrub", "Hedge"].includes(kind)) expect(q.solid, `${kind} is a solid`).toBe(true);
      expect(q.faces).toBeGreaterThan(50);
      // painted: more than one material, and none left plain
      expect(Object.keys(q.materials).filter((m) => m !== "")).not.toHaveLength(0);
      expect(q.materials[""] ?? 0, `${kind} has unpainted faces`).toBe(0);
    }
  });

  it("stands on the ground at the model's origin, as tall as asked, in one Undo", async () => {
    await engine.run({ cmd: "new" });
    const batch = await engine.run({ cmd: "begin_batch" });
    await plant({ kind: "Broadleaf tree", height: 6, spread: 5, detail: "Low poly" });
    await engine.run({ cmd: "end_batch", id: batch.id });
    const b = (await engine.run({ cmd: "info" })).bounds;
    expect(b.min[2]).toBeGreaterThanOrEqual(-0.01);
    expect(b.max[2]).toBeCloseTo(6, 0);
    expect(b.max[0] - b.min[0]).toBeLessThan(5.6);
    await engine.run({ cmd: "undo" });
    const info = await engine.run({ cmd: "info" });
    expect(info.instances).toHaveLength(0);
    expect(info.bounds).toBeNull();
  });

  it("puts it on the middle of a picked face", async () => {
    await engine.run({ cmd: "new" });
    const f = await engine.run({ cmd: "polygon", points: [[10, 10, 2], [14, 10, 2], [14, 14, 2], [10, 14, 2]] });
    const p = await plant({ kind: "Shrub", detail: "Low poly" }, { faces: [f.face] });
    expect(p.out.shown!.text).toMatch(/on the picked face/);
    const inst = (await instances())[0];
    const q = (await engine.run({ cmd: "parts", ids: [inst.id] })).parts[0];
    expect(q.origin[0]).toBeGreaterThan(8);
    expect(q.origin[0]).toBeLessThan(15);
    const b = (await engine.run({ cmd: "info" })).bounds;
    expect(b.min[2]).toBeGreaterThanOrEqual(1.98);
  });

  it("grows several different ones side by side that do not overlap", async () => {
    await engine.run({ cmd: "new" });
    const p = await plant({ kind: "Conifer", detail: "Low poly", count: 3 });
    const inst = await instances();
    expect(inst).toHaveLength(3);
    expect(new Set(inst.map((i) => i.component)).size).toBe(3);
    expect(inst.map((i) => i.name)).toEqual(["Conifer 1", "Conifer 2", "Conifer 3"]);
    const boxes = (await engine.run({ cmd: "parts", ids: inst.map((i) => i.id) })).parts.map((q: any) => q.origin[0]).sort((a: number, b: number) => a - b);
    expect(boxes[1] - boxes[0]).toBeGreaterThan(2);
    expect(p.toasts.at(-1)).toMatch(/^3 conifers/);
  });

  it("says no, and builds nothing, for a bad size", async () => {
    await engine.run({ cmd: "new" });
    const p = await plant({ kind: "Palm", height: 99 });
    expect(p.toasts[0]).toMatch(/can be 1\.5 to 30 m tall/);
    expect(await instances()).toHaveLength(0);
    const q = await plant({ kind: "Hedge", hedgeLength: 99 });
    expect(q.toasts[0]).toMatch(/0\.2 to 60 m long/);
    expect(await instances()).toHaveLength(0);
  });

  it("writes sizes in feet for a model in feet", async () => {
    await engine.run({ cmd: "new" });
    const p = await plant({ kind: "Hedge", detail: "Low poly", height: 1.5 }, {}, "ft");
    expect(p.out.shown!.text).toMatch(/\b(4\.9|5) ft tall/);
  });

  it("makes a component Scatter can spread", async () => {
    await engine.run({ cmd: "new" });
    const ground = await engine.run({ cmd: "polygon", points: [[-30, 20, 0], [30, 20, 0], [30, 60, 0], [-30, 60, 0]] });
    await plant({ kind: "Birch", detail: "Low poly", count: 2 });
    const inst = await instances();
    const sc = loadPlugin("scatter", engine);
    await sc.commands.scatter(sc.ctx([(f: any) => ({ ...defaults(f), count: 12, seed: 2 }), (f: any) => ({ ...defaults(f), back: false })], { instances: inst.map((i) => i.id), faces: [ground.face] }));
    expect(sc.toasts.at(-1)).toBe("Scattered 12 copies.");
    expect((await instances()).length).toBeGreaterThanOrEqual(14);
  });

  it("builds the sample garden: one of each kind in a row", async () => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("plants", engine);
    await p.commands["plants-sample"](p.ctx());
    expect(p.toasts.at(-1)).toMatch(/^9 plants, [\d,]+ triangles/);
    expect(await instances()).toHaveLength(9);
  }, 120000);
});
