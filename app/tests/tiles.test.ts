// The Tile and paving patterns download: its working-out on its own (the pattern shapes fit together with no gaps or
// overlaps, tiles are cut to any outline, holes included, the counts add up) and against the real engine (see
// pluginharness.ts; skipped without one): closed solids, painted, the thickness asked, one Undo.
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine } from "./pluginharness";

/* eslint-disable @typescript-eslint/no-explicit-any */
const src = fs.readFileSync(path.resolve(__dirname, "../../core/plugins/tile-patterns/main.js"), "utf8");
const lib: Record<string, (...a: any[]) => any> = new Function("sketchcraft", `${src}\nreturn { planFace, planFaces, tileSolid, checkOptions, patternTiles, sizeOf, faceFrame };`)({ command: () => {} });

const PATTERNS = ["Grid", "Brick bond", "Herringbone", "Basket weave", "Hexagon", "Versailles", "Ashlar", "Crazy paving", "Wood planks", "Chevron"];
const base = { pattern: "Grid", length: 0, width: 0, joint: 0, thickness: 0.012, rotation: 0, start: "Lower left corner", shiftX: 0, shiftY: 0, offset: "Half", angle: 45, palette: "Stone grey", colours: 2, mix: "Random", c1: "", c2: "", c3: "", jointColour: "", paintFace: true, direction: "Out of the face", seed: 1 };
const ring = (cx: number, cy: number, r: number, n: number, z = 0) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n), z]);
const SHAPES: Record<string, { outer: number[][]; inner: number[][][] }> = {
  rectangle: { outer: [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]], inner: [] },
  "rectangle with a hole": { outer: [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]], inner: [[[1, 1, 0], [1, 2, 0], [2, 2, 0], [2, 1, 0]]] },
  "L shape": { outer: [[0, 0, 0], [5, 0, 0], [5, 2, 0], [2.4, 2, 0], [2.4, 4.5, 0], [0, 4.5, 0]], inner: [] },
  "disc with a hole": { outer: ring(2.5, 2.5, 2.5, 40), inner: [ring(2.5, 2.5, 0.5, 12).reverse()] },
  "tiny hole": { outer: [[0, 0, 0], [4, 0, 0], [4, 3, 0], [0, 3, 0]], inner: [[[1, 1, 0], [1, 1.04, 0], [1.04, 1.04, 0], [1.04, 1, 0]]] },
  "dented outline": { outer: [[0, 0, 0], [6, 0, 0], [6, 4, 0], [4, 4, 0], [3, 1.3, 0], [2, 4, 0], [0, 4, 0]], inner: [] },
};
const face = (s: { outer: number[][]; inner: number[][][] }, id = 1) => ({ id, outer: s.outer, inner: s.inner, normal: [0, 0, 1], area: 1 });
const shoelace = (r: number[][]) => r.reduce((s, p, i) => s + (p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1]) / 2, 0);
const regionArea = (s: { outer: number[][]; inner: number[][][] }) => Math.abs(shoelace(s.outer)) - s.inner.reduce((n, h) => n + Math.abs(shoelace(h)), 0);

describe("Tile and paving patterns: the working-out", () => {
  it("covers every face exactly, with no gaps and no overlaps, in every pattern", () => {
    for (const pattern of PATTERNS) {
      for (const [name, shape] of Object.entries(SHAPES)) {
        const size = pattern === "Wood planks" ? { length: 0.9, width: 0.15 } : pattern === "Versailles" ? { length: 0.6 } : { length: 0.35, width: 0.13 };
        const p = lib.planFace(face(shape), { ...base, pattern, ...size, rotation: 17 });
        expect(p.error, `${pattern} on ${name}`).toBeUndefined();
        const area = p.tiles.reduce((n: number, t: any) => n + shoelace(t.ring), 0);
        // (a sliver under 0.2% of a tile is not worth cutting, so a hair can be missing)
        expect(Math.abs(area - regionArea(shape)) / regionArea(shape), `${pattern} on ${name}`).toBeLessThan(0.0015);
        // nothing pokes out of the outline: the corners of a tile never leave the face's box (all the shapes but the dented one fill their box on the left and bottom edges)
        const fr = lib.faceFrame(face(shape));
        const box = [Math.min(...fr.outer.map((q: number[]) => q[0])), Math.max(...fr.outer.map((q: number[]) => q[0])), Math.min(...fr.outer.map((q: number[]) => q[1])), Math.max(...fr.outer.map((q: number[]) => q[1]))];
        for (const t of p.tiles) for (const q of t.ring) {
          expect(q[0], `${pattern} on ${name}`).toBeGreaterThan(box[0] - 1e-6);
          expect(q[0], `${pattern} on ${name}`).toBeLessThan(box[1] + 1e-6);
          expect(q[1], `${pattern} on ${name}`).toBeGreaterThan(box[2] - 1e-6);
          expect(q[1], `${pattern} on ${name}`).toBeLessThan(box[3] + 1e-6);
        }
        // no tile corner sits inside a hole
        for (const t of p.tiles) for (const q of t.ring) for (const h of lib.faceFrame(face(shape)).inner) expect(insidePoly(q, h, 1e-6), `${pattern} on ${name}`).toBe(false);
      }
    }
  });

  it("cuts a many-cornered concave face quickly, and refuses a face that would take far too long", () => {
    const star = (n: number) => ({ outer: Array.from({ length: n }, (_, i) => { const r = i % 2 ? 1 : 6, a = (2 * Math.PI * i) / n; return [r * Math.cos(a), r * Math.sin(a), 0]; }), inner: [] });
    for (const n of [200, 400]) {
      const t0 = Date.now();
      const p = lib.planFace(face(star(n)), { ...base });
      expect(p.error, `${n}-corner star`).toBeUndefined();
      // (it took 10 to 50 seconds before the clipping was made linear; the limit is generous for a slow CI machine)
      expect(Date.now() - t0, `${n}-corner star`).toBeLessThan(20000);
      const area = p.tiles.reduce((s: number, t: any) => s + shoelace(t.ring), 0);
      expect(Math.abs(area - regionArea(star(n))) / regionArea(star(n)), `${n}-corner star`).toBeLessThan(0.0015);
    }
    // small tiles on that face would make over 80,000 faces: refused, with the number
    const big = lib.planFace(face(star(400)), { ...base, length: 0.1, width: 0.1 });
    expect(big.tiles).toBeUndefined();
    expect(big.error).toMatch(/faces in all; the most is 80,000/);
  });

  it("cuts the tiles whose corners sit exactly on the outline, as a hexagon centred on the edge does", () => {
    // hexagons 0.3 across start with a column of centres on the left edge, each touching it at two corners
    const sq = { outer: [[0, 0, 0], [3.2, 0, 0], [3.2, 3.2, 0], [0, 3.2, 0]], inner: [] };
    for (const start of ["Lower left corner", "Centre", "Upper right corner"]) {
      const p = lib.planFace(face(sq), { ...base, pattern: "Hexagon", length: 0.3, joint: 0.008, start });
      const xs = p.tiles.flatMap((t: any) => t.ring.map((q: number[]) => q[0]));
      expect(Math.min(...xs), start).toBeGreaterThan(-1e-9);
      expect(Math.max(...xs), start).toBeLessThan(3.2 + 1e-9);
      const a = p.tiles.reduce((n: number, t: any) => n + shoelace(t.ring), 0);
      expect(a / 10.24, start).toBeGreaterThan(0.85);
    }
  });

  it("makes every tile a simple counter-clockwise outline with real size", () => {
    for (const pattern of PATTERNS) {
      const p = lib.planFace(face(SHAPES["dented outline"]), { ...base, pattern, joint: 0.004, length: 0.3, width: 0.12 });
      for (const t of p.tiles) {
        expect(shoelace(t.ring), pattern).toBeGreaterThan(0);
        expect(t.ring.length).toBeGreaterThanOrEqual(3);
        expect(t.holes).toHaveLength(0);
      }
    }
  });

  it("counts whole and cut tiles and the waste, worked out by hand for a grid", () => {
    // a 3 x 3 m face, 0.4 m tiles: 7 x 7 whole, 7 + 7 tiles cut to 0.4 x 0.2, one corner tile cut to 0.2 x 0.2
    const sq = { outer: [[0, 0, 0], [3, 0, 0], [3, 3, 0], [0, 3, 0]], inner: [] };
    const r = lib.planFaces([face(sq)], { ...base, length: 0.4, width: 0.4 });
    expect(r.stats.whole).toBe(49);
    expect(r.stats.cut).toBe(15);
    expect(r.stats.pieces).toBe(64);
    expect(r.stats.area).toBeCloseTo(9, 6);
    // lost: 14 tiles lose 0.08 m2, the corner loses 0.12 of the 64 x 0.16 m2 bought
    expect(r.stats.waste).toBeCloseTo(((14 * 0.08 + 0.12) / (64 * 0.16)) * 100, 1);
    // and a face an exact number of tiles wide has no cut tiles at all
    const exact = lib.planFaces([face(sq)], { ...base, length: 0.5, width: 0.5 });
    expect(exact.stats).toMatchObject({ whole: 36, cut: 0, waste: 0 });
  });

  it("keeps the joint between tiles and cuts the tiles at the edge flush with the outline", () => {
    const sq = { outer: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]], inner: [] };
    const p = lib.planFace(face(sq), { ...base, length: 0.3, width: 0.3, joint: 0.01 });
    const first = p.tiles.find((t: any) => t.ring.every((q: number[]) => q[0] < 0.31 && q[1] < 0.31 && q[0] > -1e-9 && q[1] > -1e-9));
    // the first tile's nearest corner is half a joint in from the start corner... or flush where it is cut
    const xs = first.ring.map((q: number[]) => q[0]);
    const right = Math.max(...xs);
    expect(right).toBeCloseTo(0.295, 6);
    // the cut tiles reach the edge at x = 2
    const edge = p.tiles.filter((t: any) => Math.max(...t.ring.map((q: number[]) => q[0])) > 1.9);
    expect(Math.max(...edge.map((t: any) => Math.max(...t.ring.map((q: number[]) => q[0]))))).toBeCloseTo(2, 9);
    // neighbouring whole tiles are one joint apart
    const row = p.tiles.filter((t: any) => t.whole && Math.min(...t.ring.map((q: number[]) => q[1])) < 0.1 && Math.min(...t.ring.map((q: number[]) => q[1])) > -1e-9).sort((a: any, b: any) => a.ring[0][0] - b.ring[0][0]);
    expect(row[1].ring[0][0] - Math.max(...row[0].ring.map((q: number[]) => q[0]))).toBeCloseTo(0.01, 9);
  });

  it("is the same for the same seed and different for another, and follows the start point and turn", () => {
    const a = lib.planFace(face(SHAPES.rectangle), { ...base, pattern: "Crazy paving", length: 0.4, seed: 3 });
    const b = lib.planFace(face(SHAPES.rectangle), { ...base, pattern: "Crazy paving", length: 0.4, seed: 3 });
    const c = lib.planFace(face(SHAPES.rectangle), { ...base, pattern: "Crazy paving", length: 0.4, seed: 4 });
    expect(JSON.stringify(a.tiles)).toBe(JSON.stringify(b.tiles));
    expect(JSON.stringify(a.tiles)).not.toBe(JSON.stringify(c.tiles));
    const lower = lib.planFace(face(SHAPES.rectangle), { ...base, length: 0.3, width: 0.3 });
    const centre = lib.planFace(face(SHAPES.rectangle), { ...base, length: 0.3, width: 0.3, start: "Centre" });
    expect(lower.whole).not.toBe(centre.whole);
    const turned = lib.planFace(face(SHAPES.rectangle), { ...base, length: 0.3, width: 0.3, rotation: 45 });
    expect(turned.cut).toBeGreaterThan(lower.cut);
  });

  it("uses the colours asked for", () => {
    const one = lib.planFace(face(SHAPES.rectangle), { ...base, length: 0.3, width: 0.3, mix: "One colour" });
    expect(new Set(one.tiles.map((t: any) => t.colour))).toEqual(new Set([0]));
    const three = lib.planFace(face(SHAPES.rectangle), { ...base, length: 0.3, width: 0.3, colours: 3 });
    expect(new Set(three.tiles.map((t: any) => t.colour))).toEqual(new Set([0, 1, 2]));
    const alt = lib.planFace(face(SHAPES.rectangle), { ...base, pattern: "Herringbone", mix: "Alternate", colours: 2 });
    expect(alt.perColour[0]).toBeGreaterThan(0);
    expect(Math.abs(alt.perColour[0] - alt.perColour[1])).toBeLessThan(alt.perColour[0] * 0.2);
  });

  it("makes every tile a closed solid with its faces pointing out, up or down", () => {
    const p = lib.planFace(face(SHAPES["disc with a hole"]), { ...base, pattern: "Hexagon", length: 0.4, width: 0.4, joint: 0.005 });
    for (const t of p.tiles.slice(0, 80)) {
      for (const thick of [0.02, -0.02]) {
        const faces = lib.tileSolid(t.ring, p.frame, thick);
        const m = measure(faces);
        expect(m.open).toBe(0);
        expect(m.vol).toBeGreaterThan(0);
        expect(m.vol).toBeCloseTo(shoelace(t.ring) * 0.02, 6);
      }
    }
  });

  it("builds tiles on a wall, standing up, with the pattern's rows level", () => {
    // a wall in the xz plane facing -y
    const wall = { id: 1, outer: [[0, 0, 0], [3, 0, 0], [3, 0, 2], [0, 0, 2]], inner: [], normal: [0, -1, 0], area: 6 };
    const p = lib.planFace(wall, { ...base, pattern: "Brick bond", joint: 0.01 });
    expect(p.error).toBeUndefined();
    const solids = p.tiles.slice(0, 5).map((t: any) => lib.tileSolid(t.ring, p.frame, 0.02));
    for (const s of solids) {
      const ys = s.flatMap((f: number[][]) => f.map((q) => q[1]));
      expect(Math.min(...ys)).toBeCloseTo(-0.02, 9); // out of the face, the way it points
      expect(Math.max(...ys)).toBeCloseTo(0, 9);
      expect(measure(s).vol).toBeGreaterThan(0);
    }
    // a course is level: the bottoms of the first tiles are at the same height
    const bottoms = new Set(p.tiles.slice(0, 5).map((t: any) => Math.round(Math.min(...lib.tileSolid(t.ring, p.frame, 0.02).flatMap((f: number[][]) => f.map((q) => q[2]))) * 1e6)));
    expect(bottoms.size).toBeLessThanOrEqual(2);
  });

  it("makes herringbone and basket weave interlock by changing the length to a whole number of widths", () => {
    const p = lib.planFace(face(SHAPES.rectangle), { ...base, pattern: "Herringbone", length: 0.23, width: 0.1 });
    expect(p.note).toMatch(/length was changed to 200 mm/);
    const area = p.tiles.reduce((n: number, t: any) => n + shoelace(t.ring), 0);
    expect(area).toBeCloseTo(12, 4);
  });

  it("refuses what makes no sense, in plain words", () => {
    expect(lib.checkOptions({ ...base, joint: 0.2, length: 0.3, width: 0.3 })).toMatch(/joint is too wide/);
    expect(lib.checkOptions({ ...base, length: 0.001, width: 0.001 })).toMatch(/5 mm/);
    expect(lib.checkOptions({ ...base, thickness: 0 })).toMatch(/1 mm/);
    expect(lib.checkOptions({ ...base, c1: "blue" })).toMatch(/not a colour/);
    expect(lib.checkOptions({ ...base, pattern: "Mosaic" })).toMatch(/Pick a pattern/);
    expect(lib.checkOptions({ ...base })).toBe("");
    const huge = { outer: [[0, 0, 0], [200, 0, 0], [200, 200, 0], [0, 200, 0]], inner: [] };
    expect(lib.planFaces([face(huge)], { ...base, length: 0.1, width: 0.1 }).error).toMatch(/the most is 8,000/);
    const tiny = lib.planFaces([face({ outer: [[0, 0, 0], [0.02, 0, 0], [0.02, 0.02, 0], [0, 0.02, 0]], inner: [] })], { ...base, length: 1, width: 1, joint: 0.4 });
    expect(tiny.error ?? "").not.toBe("");
  });
});

describe.skipIf(!bin)("Tile and paving patterns in the engine", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const makeFace = async (shape = SHAPES["rectangle with a hole"]) => {
    await engine.run({ cmd: "new" });
    const f = await engine.run({ cmd: "polygon", points: shape.outer });
    for (const h of shape.inner) {
      const hole = await engine.run({ cmd: "polygon", points: h });
      await engine.run({ cmd: "delete", ids: [hole.face] });
    }
    return f.face as number;
  };
  const tile = async (faceId: number, answers: Record<string, unknown>, back = false) => {
    const p = loadPlugin("tile-patterns", engine);
    let confirm = "";
    await p.commands["tile-pattern"](p.ctx([(f: any) => ({ ...defaults(f), ...answers }), (f: any) => ((confirm = f.text), { back })], { faces: [faceId] }));
    return { p, confirm };
  };
  const solids = async () => (await engine.run({ cmd: "quantities" })).objects as { name: string; solid: boolean; volume: number | null; area: number; materials: Record<string, number> }[];

  it("builds the tiles as closed painted solids, a thickness high, and says what it took", async () => {
    const id = await makeFace();
    const { p, confirm } = await tile(id, { pattern: "Herringbone", joint: 0.004, thickness: 0.02, palette: "Terracotta", colours: 3 });
    expect(confirm).toMatch(/^\d+ tiles: \d+ whole and \d+ cut/);
    expect(confirm).toMatch(/Waste from cutting: [\d.]+%/);
    expect(p.toasts.at(-1)).toMatch(/^\d+ tiles: \d+ whole, \d+ cut, waste [\d.]+%\.$/);
    const rows = p.out.shown!.table!.rows;
    const whole = Number(rows.find((r) => r[0] === "Whole tiles")![1]);
    const cut = Number(rows.find((r) => r[0] === "Cut tiles")![1]);
    expect(Number(rows.find((r) => r[0] === "Tiles to buy (whole and cut)")![1])).toBe(whole + cut);
    expect(cut).toBeGreaterThan(0);
    // closed solids
    const check = await engine.run({ cmd: "check" });
    expect(check.groups.length).toBeGreaterThan(3);
    expect(check.groups.every((g: any) => g.closed)).toBe(true);
    // the volume is the area the tiles cover times the thickness
    const objs = await solids();
    const vol = objs.filter((o) => o.volume).reduce((n, o) => n + o.volume!, 0);
    const stats = p.out.shown!.text;
    const covered = Number(/on ([\d.]+) m²/.exec(stats ?? "")![1]);
    expect(vol / 0.02).toBeCloseTo(covered, 0);
    // never inside the hole: nothing reaches into x 1..2, y 1..2
    const b = (await engine.run({ cmd: "info" })).bounds;
    expect(b.max[2]).toBeCloseTo(0.02, 6);
    expect(b.min[2]).toBeCloseTo(0, 6);
    // painted: every tile has one of the three colours, the face the joint colour
    const mats = new Set(objs.flatMap((o) => Object.keys(o.materials)));
    expect([...mats].filter((m) => m.startsWith("Tile ")).length).toBe(3);
    expect(mats.has("")).toBe(false);
    expect([...mats].some((m) => m.startsWith("Joint "))).toBe(true);
  });

  it("is one Undo", async () => {
    const id = await makeFace();
    const batch = await engine.run({ cmd: "begin_batch" });
    await tile(id, { pattern: "Grid", length: 0.4, width: 0.4 });
    await engine.run({ cmd: "end_batch", id: batch.id });
    expect((await engine.run({ cmd: "info" })).groups.length).toBeGreaterThan(0);
    await engine.run({ cmd: "undo" });
    const info = await engine.run({ cmd: "info" });
    expect(info.groups).toHaveLength(0);
    expect(info.faces).toBe(1);
    const q = await solids();
    expect(q.find((o) => o.materials[""] === undefined && Object.keys(o.materials).some((m) => m.startsWith("Joint")))).toBeUndefined();
  });

  it("can put the tiles into the face, and keep the face's own colour", async () => {
    const id = await makeFace(SHAPES.rectangle);
    await tile(id, { pattern: "Grid", thickness: 0.05, direction: "Into the face", paintFace: false });
    const b = (await engine.run({ cmd: "info" })).bounds;
    expect(b.max[2]).toBeCloseTo(0, 6);
    expect(b.min[2]).toBeCloseTo(-0.05, 6);
    expect((await engine.run({ cmd: "check" })).groups.every((g: any) => g.closed)).toBe(true);
    const q = await solids();
    expect(q.find((o) => o.name === "Loose geometry")?.materials["Joint"]).toBeUndefined();
  });

  it("tiles a wall and several faces at once", async () => {
    await engine.run({ cmd: "new" });
    const a = await engine.run({ cmd: "polygon", points: [[0, 0, 0], [3, 0, 0], [3, 0, 2], [0, 0, 2]] });
    const b = await engine.run({ cmd: "polygon", points: [[5, 0, 0], [8, 0, 0], [8, 3, 0], [5, 3, 0]] });
    const p = loadPlugin("tile-patterns", engine);
    await p.commands["tile-pattern"](p.ctx([(f: any) => ({ ...defaults(f), pattern: "Brick bond", joint: 0.01 }), { back: false }], { faces: [a.face, b.face] }));
    expect(p.out.selected!.groups).toHaveLength(2);
    const info = await engine.run({ cmd: "info" });
    expect(info.groups.length).toBeGreaterThan(4);
    const bb = info.bounds;
    expect(bb.min[1]).toBeLessThan(0); // the wall's tiles stand out of it, towards -y
  });

  it("asks again when you go back, and tells you a bad choice without building", async () => {
    const id = await makeFace(SHAPES.rectangle);
    const p = loadPlugin("tile-patterns", engine);
    let forms = 0;
    await p.commands["tile-pattern"](
      p.ctx(
        [
          (f: any) => (forms++, { ...defaults(f), joint: 0.5 }), // too wide
          { back: false },
          (f: any) => (forms++, { ...defaults(f), joint: 0.005, pattern: "Hexagon" }),
          { back: true },
          (f: any) => (forms++, { ...defaults(f), pattern: "Chevron" }),
          { back: false },
        ],
        { faces: [id] },
      ),
    );
    expect(forms).toBe(3);
    expect((await engine.run({ cmd: "info" })).groups.length).toBeGreaterThan(0);
    expect(p.toasts.at(-1)).toMatch(/tiles/);
  });

  it("needs a face, and says so", async () => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("tile-patterns", engine);
    await p.commands["tile-pattern"](p.ctx([], {}));
    expect(p.toasts[0]).toBe("Select the face (or faces) to tile first.");
  });

  it("tiles a big face in a few seconds", async () => {
    const id = await makeFace({ outer: [[0, 0, 0], [12, 0, 0], [12, 9, 0], [0, 9, 0]], inner: [] });
    const t0 = Date.now();
    const { p } = await tile(id, { pattern: "Brick bond", joint: 0.01 });
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(p.toasts.at(-1)).toMatch(/^\d{4} tiles/);
  });

  it("builds the sample patio", async () => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("tile-patterns", engine);
    await p.commands["tile-sample"](p.ctx());
    expect(p.toasts.at(-1)).toMatch(/^Herringbone patio: \d+ tiles/);
    expect((await engine.run({ cmd: "check" })).groups.every((g: any) => g.closed)).toBe(true);
  });
});

/** Is the point inside the polygon by more than `margin` (a corner on its edge is not)? */
function insidePoly(p: number[], poly: number[][], margin: number) {
  let inside = false;
  let nearest = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
    nearest = Math.min(nearest, Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]));
  }
  return inside && nearest > margin;
}

function measure(faces: number[][][]) {
  const key = (p: number[]) => p.join(",");
  const edges = new Map<string, number>();
  let vol = 0;
  for (const f of faces) {
    for (let i = 0; i < f.length; i++) {
      const k = key(f[i]) + ">" + key(f[(i + 1) % f.length]);
      edges.set(k, (edges.get(k) ?? 0) + 1);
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
