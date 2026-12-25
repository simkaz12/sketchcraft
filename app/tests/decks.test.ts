// The Deck builder download against the real engine (see pluginharness.ts; skipped without one): the size it is asked for,
// boards counted by hand, parts named for Cut list, stairs with even risers, railings with gaps under 4 in, a deck
// built on a turned face, bad input refused with a message, and one Undo for the whole run.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine, type Reply } from "./pluginharness";

type Part = { id: number; name: string; kind: string; size: number[]; origin: number[]; axes: { u: number[]; w: number[]; n: number[] }; extent: number[] };

/** the axis-aligned box a part fills */
function box(p: Part) {
  const lo = [...p.origin];
  const hi = [...p.origin];
  const dirs = [p.axes.u, p.axes.w, p.axes.n];
  dirs.forEach((d, i) => {
    for (let k = 0; k < 3; k++) {
      const v = d[k] * p.extent[i];
      if (v < 0) lo[k] += v;
      else hi[k] += v;
    }
  });
  return { lo, hi };
}

describe.skipIf(!bin)("Deck builder", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const parts = async () => (await engine.run({ cmd: "parts" })).parts as Part[];
  const named = (ps: Part[], name: string) => ps.filter((p) => p.name === name);
  const build = async (answers: Record<string, unknown>, selection: Record<string, number[]> = {}) => {
    const p = loadPlugin("decks", engine);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const form = (f: any) => ({ ...defaults(f), ...answers });
    await p.commands["deck-build"](p.ctx([form, form], selection));
    return p;
  };

  it("builds the size asked for, its boards counted by hand, every part named and solid", async () => {
    await engine.run({ cmd: "new" });
    const p = await build({ length: 4.2, width: 3, height: 0.6 });
    expect(p.toasts.at(-1)).toMatch(/^Built a 4\.2 m by 3 m deck, 0\.6 m up: \d+ parts/);
    expect(p.toasts.at(-1)).toMatch(/drawing aid.*building code/);
    const ps = await parts();
    // boards run along the length (4.2 m, under the 16 ft stock): 3 m across at 140 mm + 6 mm gaps is 20 boards
    const boards = named(ps, "Deck board 5/4×6");
    expect(boards).toHaveLength(20);
    for (const b of boards) {
      expect(b.size[0]).toBeCloseTo(4.2, 6);
      expect(b.size[2]).toBeCloseTo(0.0254, 6);
    }
    // the walking surface is 0.6 m up, and the deck stays inside its footprint (origin 1 m along red)
    const tops = boards.map((b) => box(b).hi[2]);
    expect(Math.max(...tops)).toBeCloseTo(0.6, 6);
    const all = ps.filter((p) => p.name !== "Footing").map(box); // a footing is round: its box is only roughly its size
    expect(Math.min(...all.map((b) => b.lo[0]))).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(Math.max(...all.map((b) => b.hi[0]))).toBeLessThanOrEqual(5.2 + 1e-6);
    expect(Math.min(...all.map((b) => b.lo[1]))).toBeGreaterThanOrEqual(-1e-6);
    expect(Math.max(...all.map((b) => b.hi[1]))).toBeLessThanOrEqual(3 + 1e-6);
    // joists run across the 3 m width
    const joists = named(ps, "Joist 2×8");
    // 11 joists: centres at 39 mm, then every 406 mm to 3.69 m, then the last at the far edge (4.2 m - 39 mm)
    expect(joists).toHaveLength(11);
    expect(named(ps, "Rim joist 2×8")).toHaveLength(2);
    expect(named(ps, "Post 4×4").length).toBe(named(ps, "Footing").length);
    expect(named(ps, "Beam ply 2×10")).toHaveLength(4); // two beams of two plies
    // a lumber name Cut list knows: 2×8 is 1.5 x 7.25 in
    expect(joists[0].size[1]).toBeCloseTo(7.25 * 0.0254, 3); // sizes are read to 0.1 mm
    // every group is a closed solid
    const check = await engine.run({ cmd: "check" });
    expect(check.parts.count).toBeGreaterThan(60);
    const q = (await engine.run({ cmd: "quantities" })).objects as Reply[];
    expect(q.length).toBeGreaterThan(60);
    expect(q.every((o) => o.solid === true && o.volume > 0)).toBe(true);
    expect(check.floating.count).toBe(0);
    // the cut list reads them
    const cut = loadPlugin("cutlist", engine);
    await cut.commands["cut-list"](cut.ctx());
    expect(cut.out.shown!.table!.rows.length).toBeGreaterThan(4);
    const joistRow = cut.out.shown!.table!.rows.find((r) => String(r[0]).startsWith("Joist"))!;
    expect(joistRow[1]).toBe(joists.length);
    // thick timber is bought as boards, by its lumber name
    expect(cut.out.shown!.table!.rows.find((r) => String(r[0]).startsWith("Post"))![5]).toBe("4×4");
  });

  it("builds on a face turned 30 degrees: its rectangle, its height, boards along the long side", async () => {
    await engine.run({ cmd: "new" });
    const a = (30 * Math.PI) / 180;
    const rot = ([x, y]: number[]) => [2 + x * Math.cos(a) - y * Math.sin(a), 1 + x * Math.sin(a) + y * Math.cos(a), 0.5];
    const f = await engine.run({ cmd: "polygon", points: [[0, 0], [4.6, 0], [4.6, 3.2], [0, 3.2]].map(rot) });
    const p = await build({ height: 0.8 }, { faces: [f.face] });
    expect(p.toasts.at(-1)).toMatch(/^Built a 4\.6 m by 3\.2 m deck, 0\.8 m up/);
    const boards = named(await parts(), "Deck board 5/4×6");
    // the top of the boards is 0.8 m above the face
    expect(Math.max(...boards.map((b) => box(b).hi[2]))).toBeCloseTo(1.3, 6);
    // each board lies along the face's long edge (30 degrees from red)
    const u = boards[0].axes.u;
    expect(Math.abs(u[0])).toBeCloseTo(Math.cos(a), 4);
    expect(Math.abs(u[1])).toBeCloseTo(Math.sin(a), 4);
    expect(boards[0].size[0]).toBeCloseTo(4.6, 2);
    // every part's corner lies inside the face's rectangle (turned back to the deck's own frame)
    for (const q of await parts()) {
      const [dx, dy] = [q.origin[0] - 2, q.origin[1] - 1];
      const [lx, ly] = [dx * Math.cos(a) + dy * Math.sin(a), -dx * Math.sin(a) + dy * Math.cos(a)];
      expect(lx).toBeGreaterThan(-0.02);
      expect(lx).toBeLessThan(4.6 + 0.02);
      expect(ly).toBeGreaterThan(-0.02);
      expect(ly).toBeLessThan(3.2 + 0.02);
    }
  });

  it("makes stairs with even risers under 190 mm, a stringer for every 450 mm, and a railing with gaps under 90 mm", async () => {
    await engine.run({ cmd: "new" });
    const p = await build({ length: 4, width: 3, height: 1, stairs: "South", stairWidth: 1.2, railing: "Balusters" });
    expect(p.toasts.at(-1)).toContain("Stairs: 6 risers of 0.167 m");
    const ps = await parts();
    expect(named(ps, "Stair tread 2×6")).toHaveLength(5 * 2);
    expect(named(ps, "Stringer 2×12")).toHaveLength(4);
    // the stairs go out from the south edge (y = 0) and down to the ground
    const treads = named(ps, "Stair tread 2×6").map(box);
    expect(Math.min(...treads.map((b) => b.lo[1]))).toBeCloseTo(-5 * 0.29 - 0 + 0.0, 1);
    expect(Math.max(...treads.map((b) => b.hi[2]))).toBeCloseTo(1 - 1 / 6, 6);
    expect(Math.min(...treads.map((b) => b.lo[2]))).toBeGreaterThan(0.1);
    // the rail on the north side: balusters 38 mm, clear gaps all under 90 mm
    const bals = named(ps, "Baluster 2×2").map(box).filter((b) => b.lo[1] > 2.9 && b.lo[0] > 1.3 && b.hi[0] < 4.7);
    expect(bals.length).toBeGreaterThan(20);
    const xs = bals.map((b) => [b.lo[0], b.hi[0]]).sort((a, b) => a[0] - b[0]);
    const gaps = xs.slice(1).map((x, i) => x[0] - xs[i][1]);
    // between two posts the gaps are all under 90 mm; across a post the gap is the post and a gap each side
    expect(gaps.filter((g) => g < 0.15).every((g) => g < 0.09 + 1e-6)).toBe(true);
    expect(gaps.filter((g) => g >= 0.15)).toHaveLength(2);
    // the guard is 914 mm tall above the deck
    const tops = named(ps, "Top rail 2×6").map((r) => box(r).hi[2]);
    expect(Math.max(...tops)).toBeCloseTo(1.914, 6);
  });

  it("hangs joists from the beam on a low deck, with a house wall and a diagonal border", async () => {
    await engine.run({ cmd: "new" });
    const p = await build({ length: 3.6, width: 3.6, height: 0.4, house: "North", mount: "Hung from the beam", beam: "Double 2×8", dir: "Diagonal", border: "Two boards" });
    expect(p.toasts.at(-1)).toMatch(/^Built a 3\.6 m by 3\.6 m deck, 0\.4 m up/);
    const ps = await parts();
    expect(named(ps, "Ledger 2×8")).toHaveLength(1);
    expect(named(ps, "Rim joist 2×8")).toHaveLength(0);
    expect(named(ps, "Border board 5/4×6").length).toBe(2 * 3); // two rings, three free sides
    expect(named(ps, "Deck board 5/4×6").length).toBeGreaterThan(10);
    // the framing sits under the boards and the beam is flush with the joists' tops
    const joist = box(named(ps, "Joist 2×8")[0]);
    const beam = box(named(ps, "Beam ply 2×8")[0]);
    expect(beam.hi[2]).toBeCloseTo(joist.hi[2], 6);
  });

  it("makes cable railings and splits long boards on a joist", async () => {
    await engine.run({ cmd: "new" });
    await build({ length: 7.5, width: 3, height: 0.7, railing: "Cable" });
    const ps = await parts();
    expect(named(ps, "Cable").length).toBeGreaterThan(8);
    // 7.5 m is longer than 16 ft stock, so each row has a butt joint
    const boards = named(ps, "Deck board 5/4×6");
    expect(boards.length).toBeGreaterThan(20);
    expect(Math.max(...boards.map((b) => b.size[0]))).toBeLessThanOrEqual(4.88 + 1e-6);
    expect(boards.reduce((n, b) => n + b.size[0], 0) / 20).toBeGreaterThan(7.3);
  });

  it("refuses what cannot be built, with a message, and leaves the model alone", async () => {
    await engine.run({ cmd: "new" });
    let p = await build({ length: 4, width: 3, height: 0.2 });
    expect(p.toasts.at(-1)).toMatch(/^The deck is too low for those timbers: .* at least 0\.\d+ m above the ground/);
    p = await build({ house: "North", stairs: "North", height: 1 });
    expect(p.toasts.at(-1)).toMatch(/^The stairs can't go on the house wall/);
    p = await build({ length: 2, width: 1.5, height: 1, stairs: "East", stairWidth: 1.4 });
    expect(p.toasts.at(-1)).toMatch(/^The stairs .* don't fit on a side/);
    // a sloped face
    const f = await engine.run({ cmd: "polygon", points: [[0, 0, 0], [4, 0, 0], [4, 3, 1], [0, 3, 1]] });
    p = await build({}, { faces: [f.face] });
    expect(p.toasts.at(-1)).toMatch(/^That face isn't level/);
    expect(((await engine.run({ cmd: "info" })).groups as Reply[]).length).toBe(0);
    // text where a number goes uses the defaults
    await engine.run({ cmd: "new" });
    p = await build({ length: "abc", width: null, height: "" });
    expect(p.toasts.at(-1)).toMatch(/^Built a 4\.2 m by 3 m deck, 0\.6 m up/);
  });

  it("is one Undo", async () => {
    await engine.run({ cmd: "new" });
    const batch = await engine.run({ cmd: "begin_batch" });
    await build({ height: 0.9, railing: "Balusters", stairs: "East" });
    await engine.run({ cmd: "end_batch", id: batch.id });
    expect(((await engine.run({ cmd: "info" })).groups as Reply[]).length).toBeGreaterThan(5);
    await engine.run({ cmd: "undo" });
    const info = await engine.run({ cmd: "info" });
    expect(info.groups).toHaveLength(0);
    expect(info.instances).toHaveLength(0);
  });

  it("builds its sample", async () => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("decks", engine);
    await p.commands["deck-sample"](p.ctx());
    expect(p.toasts.at(-1)).toMatch(/^Built a sample deck against a house wall/);
    expect(named(await parts(), "Ledger 2×8")).toHaveLength(1);
  });
});
