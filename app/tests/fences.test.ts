// The Fences and gates download against the real engine (see pluginharness.ts; skipped without one): posts at the ends,
// corners and equal spacing; picket gaps even; sloping ground followed raked or stepped; a gate with heavier posts, a
// framed and braced leaf, hinges and a latch; bad input refused with a message; one Undo.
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

describe.skipIf(!bin)("Fences and gates", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const parts = async () => (await engine.run({ cmd: "parts" })).parts as Part[];
  const named = (ps: Part[], name: string) => ps.filter((p) => p.name === name);
  const build = async (answers: Record<string, unknown>, selection: Record<string, number[]> = {}) => {
    const p = loadPlugin("fences", engine);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const form = (f: any) => ({ ...defaults(f), ...answers });
    await p.commands["fence-build"](p.ctx([form, form], selection));
    return p;
  };
  const path = async (points: number[][]) => (await engine.run({ cmd: "line", points })).edges as number[];

  it("puts posts at the ends and equally between, pickets with even gaps, and every part named and solid", async () => {
    await engine.run({ cmd: "new" });
    const p = await build({ style: "Picket", length: 6, gap: 0.05 });
    expect(p.toasts.at(-1)).toMatch(/^Built 6 m of picket fence: 4 posts, \d+ parts\./);
    expect(p.toasts.at(-1)).toMatch(/drawing aid.*permits/);
    const ps = await parts();
    const posts = named(ps, "Fence post 4×4").map(box).sort((a, b) => a.lo[0] - b.lo[0]);
    expect(posts).toHaveLength(4);
    // 6 m at most 2.4 m a bay is 3 bays of 2 m, post centres 2 m apart, first at the start
    const centres = posts.map((b) => (b.lo[0] + b.hi[0]) / 2);
    expect(centres[0]).toBeCloseTo(0, 3);
    for (let i = 1; i < 4; i++) expect(centres[i] - centres[i - 1]).toBeCloseTo(2, 3);
    // posts go 0.5 m into the ground and stand 50 mm over the 1 m fence
    expect(posts[0].lo[2]).toBeCloseTo(-0.5, 3);
    expect(posts[0].hi[2]).toBeCloseTo(1.05, 3);
    // pickets: even gaps in a bay (13 pickets between the posts)
    const pk = named(ps, "Picket 1×4").map(box).sort((a, b) => a.lo[0] - b.lo[0]);
    expect(pk.length).toBe(3 * 13);
    const first = pk.slice(0, 13);
    const gaps = first.slice(1).map((b, i) => b.lo[0] - first[i].hi[0]);
    for (const g of gaps) expect(g).toBeCloseTo(gaps[0], 3);
    expect(gaps[0]).toBeGreaterThan(0.045);
    expect(gaps[0]).toBeLessThan(0.065);
    expect(pk[0].hi[2]).toBeCloseTo(1, 3); // pointed? no: default top is flat here
    // all solid, nothing floating
    const q = (await engine.run({ cmd: "quantities" })).objects as Reply[];
    expect(q.every((o) => o.solid === true && o.volume > 0)).toBe(true);
    const cut = loadPlugin("cutlist", engine);
    await cut.commands["cut-list"](cut.ctx());
    expect(cut.out.shown!.table!.rows.find((r) => String(r[0]).startsWith("Fence post"))![5]).toBe("4×4");
  });

  it("follows sloping ground raked, and stepped", async () => {
    await engine.run({ cmd: "new" });
    await build({ style: "Privacy", length: 6, rise: 1.2, follow: "Raked (panels follow the slope)" });
    const raked = await parts();
    const posts = named(raked, "Fence post 4×4").map(box).sort((a, b) => a.lo[0] - b.lo[0]);
    // the foot of each post is 0.5 m under the ground there (0, 0.4, 0.8, 1.2 m), the top 1.85 m over it
    posts.forEach((b, i) => {
      const g = (1.2 * i) / 3;
      expect(b.lo[2]).toBeCloseTo(g - 0.5, 3);
      expect(b.hi[2]).toBeCloseTo(g + 1.85, 3);
    });
    // boards stay plumb and all one length
    const boards = named(raked, "Fence board 1×6");
    expect(new Set(boards.map((b) => b.size[0].toFixed(3))).size).toBe(1);
    expect(boards[0].axes.u[2]).toBeCloseTo(1, 4);
    // the lowest board stands about 50 mm over the ground at its place (0.4 m rise in 2 m)
    const low = Math.min(...boards.map((b) => box(b).lo[2]));
    expect(low).toBeGreaterThan(0.05);
    expect(low).toBeLessThan(0.08);

    await engine.run({ cmd: "new" });
    await build({ style: "Privacy", length: 6, rise: 1.2, follow: "Stepped (panels stay level)" });
    const stepped = await parts();
    const bx = named(stepped, "Fence board 1×6").map(box);
    // each bay's boards start at the same height: its higher post's ground + 50 mm, so three levels
    const levels = [...new Set(bx.map((b) => b.lo[2].toFixed(3)))].sort();
    expect(levels).toEqual(["0.450", "0.850", "1.250"]);
  });

  it("puts a post at each corner of a picked path and counts them", async () => {
    await engine.run({ cmd: "new" });
    const edges = await path([[0, 0, 0], [4, 0, 0], [4, 3, 0]]);
    const p = await build({ style: "Post and rail", spacing: 2.4 }, { edges });
    expect(p.toasts.at(-1)).toMatch(/^Built 7 m of post and rail fence: 5 posts/);
    const posts = named(await parts(), "Fence post 4×4").map(box);
    expect(posts.some((b) => Math.abs((b.lo[0] + b.hi[0]) / 2 - 4) < 0.01 && Math.abs((b.lo[1] + b.hi[1]) / 2) < 0.01)).toBe(true);
    // a closed square has four corner posts and no doubled start
    await engine.run({ cmd: "new" });
    const loop = await path([[0, 0, 0], [3, 0, 0], [3, 3, 0], [0, 3, 0], [0, 0, 0]]);
    const q = await build({ style: "Wrought iron", spacing: 4 }, { edges: loop });
    expect(q.toasts.at(-1)).toMatch(/^Built 12 m of wrought iron fence: 4 posts/);
    // a curve (many short edges turning a few degrees each) takes posts only by spacing
    await engine.run({ cmd: "new" });
    const arc = await path(Array.from({ length: 13 }, (_, i) => [3 * Math.cos((i * 90 * Math.PI) / 180 / 12), 3 * Math.sin((i * 90 * Math.PI) / 180 / 12), 0]));
    const c = await build({ style: "Mesh", spacing: 3 }, { edges: arc });
    expect(c.toasts.at(-1)).toMatch(/^Built 4\.709 m of mesh fence: 3 posts/);
  });

  it("hangs a single gate with heavier posts, a braced frame, hinges and a latch", async () => {
    await engine.run({ cmd: "new" });
    const p = await build({ style: "Privacy", length: 8, gate: "In the middle", gateWidth: 1.0 });
    expect(p.toasts.at(-1)).toMatch(/with a gate\./);
    const ps = await parts();
    const gp = named(ps, "Gate post 6×6").map(box).sort((a, b) => a.lo[0] - b.lo[0]);
    expect(gp).toHaveLength(2);
    // the clear opening between the gate posts is 1.0 m, in the middle of the 8 m
    expect(gp[1].lo[0] - gp[0].hi[0]).toBeCloseTo(1, 3);
    expect((gp[0].hi[0] + gp[1].lo[0]) / 2).toBeCloseTo(4, 3);
    expect(named(ps, "Gate stile 2×4")).toHaveLength(2);
    expect(named(ps, "Gate rail 2×4")).toHaveLength(2);
    expect(named(ps, "Gate brace 2×4")).toHaveLength(1);
    // a 1.8 m leaf has three hinges
    expect(named(ps, "Gate hinge strap")).toHaveLength(3);
    expect(named(ps, "Gate hinge pin")).toHaveLength(3);
    expect(named(ps, "Gate latch")).toHaveLength(1);
    // the leaf clears the posts by 12 mm and the ground by 70 mm
    const leaf = named(ps, "Gate stile 2×4").map(box);
    expect(Math.min(...leaf.map((b) => b.lo[0]))).toBeCloseTo(gp[0].hi[0] + 0.012, 3);
    expect(Math.max(...leaf.map((b) => b.hi[0]))).toBeCloseTo(gp[1].lo[0] - 0.012, 3);
    expect(Math.min(...leaf.map((b) => b.lo[2]))).toBeCloseTo(0.07, 3);
    expect(Math.max(...leaf.map((b) => b.hi[2]))).toBeCloseTo(1.8, 3);
    // the brace climbs from the hinge side (the start: left) to the latch
    const brace = box(named(ps, "Gate brace 2×4")[0]);
    expect(brace.hi[0] - brace.lo[0]).toBeGreaterThan(0.5);
    // a double gate: two leaves, six hinges, a latch and a drop bolt
    await engine.run({ cmd: "new" });
    await build({ style: "Wrought iron", length: 8, gate: "At a distance from the start", gateAt: 3, gateWidth: 2.4, gateType: "Double" });
    const d = await parts();
    expect(named(d, "Gate stile")).toHaveLength(4);
    expect(named(d, "Gate hinge strap")).toHaveLength(6); // three to a 1.5 m leaf
    expect(named(d, "Gate latch")).toHaveLength(1);
    expect(named(d, "Gate drop bolt")).toHaveLength(1);
    expect(named(d, "Gate post 80 mm")).toHaveLength(2);
  });

  it("refuses what cannot be built, with a message, and builds nothing", async () => {
    await engine.run({ cmd: "new" });
    let p = await build({ style: "Picket", length: 6, gate: "At a distance from the start", gateAt: 5.6, gateWidth: 1 });
    expect(p.toasts.at(-1)).toMatch(/^The gate doesn't fit on the fence/);
    p = await build({ style: "Picket", length: 6, gate: "At a distance from the start", gateAt: 0.3, gateWidth: 1 });
    expect(p.toasts.at(-1)).toMatch(/^The gate is too close to a corner or an end/);
    const apart = [...(await path([[0, 0, 0], [2, 0, 0]])), ...(await path([[5, 5, 0], [7, 5, 0]]))];
    p = await build({}, { edges: apart });
    expect(p.toasts.at(-1)).toMatch(/^Those edges aren't one connected path/);
    // a gate on a corner
    const corner = await path([[10, 0, 0], [14, 0, 0], [14, 4, 0]]);
    p = await build({ style: "Picket", gate: "At a distance from the start", gateAt: 3.2, gateWidth: 1.2 }, { edges: corner });
    expect(p.toasts.at(-1)).toMatch(/^The gate has to sit on one straight stretch/);
    expect(((await engine.run({ cmd: "info" })).groups as Reply[]).length).toBe(0);
    // text where a number goes uses the default
    p = await build({ style: "Picket", length: "abc" });
    expect(p.toasts.at(-1)).toMatch(/^Built 10 m of picket fence/);
  });

  it("is one Undo, and builds its sample", async () => {
    await engine.run({ cmd: "new" });
    const batch = await engine.run({ cmd: "begin_batch" });
    const p = loadPlugin("fences", engine);
    await p.commands["fence-sample"](p.ctx());
    await engine.run({ cmd: "end_batch", id: batch.id });
    expect(p.toasts.at(-1)).toMatch(/^Built four sample fences/);
    expect(named(await parts(), "Gate hinge strap").length).toBeGreaterThanOrEqual(6);
    await engine.run({ cmd: "undo" });
    const info = await engine.run({ cmd: "info" });
    expect(info.groups).toHaveLength(0);
    expect(info.instances).toHaveLength(0);
  });
  it("follows a path of two thousand connected edges, and says so plainly when there are more", async () => {
    await engine.run({ cmd: "new" });
    const wave = (n: number) => Array.from({ length: n + 1 }, (_, i) => [i * 0.05, 0.3 * Math.sin(i / 7), 0]);
    const long = await path(wave(2000));
    const t0 = Date.now();
    const p = await build({ style: "Picket" }, { edges: long });
    expect(Date.now() - t0).toBeLessThan(60000); // (two seconds on a quiet machine)
    expect(p.toasts.at(-1)).toMatch(/^Built /);
    const more = await path(wave(2100).map((q) => [q[0], q[1] + 5, 0]));
    const r = await build({ style: "Picket" }, { edges: more });
    expect(r.toasts.at(-1)).toMatch(/^That path has too many edges \(the most is 2,000\)/);
  }, 120000);
});
