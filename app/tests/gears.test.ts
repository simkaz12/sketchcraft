// The Gears download (#865) against the real engine: its plugin code runs here with the plugin API stood in (ctx.run goes
// to `sketchcraft serve`), so the solids are the real thing. A meshing pair is checked by turning it through a tooth and
// asking that no two triangles of the two gears overlap. Needs a built engine (see pluginharness.ts; skipped without).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine } from "./pluginharness";

type Tri = number[][];
const a = (o: object) => (f: any) => ({ ...defaults(f), ...o }); // eslint-disable-line @typescript-eslint/no-explicit-any

vi.setConfig({ testTimeout: 120000 }); // the pair checks turn two gears through many steps

describe.skipIf(!bin)("Gears", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const gear = async (first: object, second: object = {}) => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("gears", engine);
    await p.commands["gear"](p.ctx([a(first), a(second)]));
    return p;
  };
  const pair = async (first: object, second: object = {}) => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("gears", engine);
    await p.commands["gear-pair"](p.ctx([a(first), a(second)]));
    return p;
  };
  const solid = async (id: number) => (await engine.run({ cmd: "check_solid", ids: [id] })).solid;
  const faces = async () => (await engine.run({ cmd: "info" })).faces as number;
  const row = (p: ReturnType<typeof loadPlugin>, name: string) => p.out.shown!.table!.rows.find((r) => r[0] === name)![1] as string;

  /** the triangles of a gear's flat end at height z, as 2D triangles */
  const cap = async (group: number, z: number): Promise<Tri[]> => {
    const t = (await engine.run({ cmd: "triangles", ids: [group] })).triangles as number[][];
    return t.filter((q) => [2, 5, 8].every((i) => Math.abs(q[i] - z) < 1e-7)).map((q) => [[q[0], q[1]], [q[3], q[4]], [q[6], q[7]]]);
  };
  const turn = (ts: Tri[], c: number[], t: number): Tri[] => ts.map((T) => T.map((p) => [c[0] + (p[0] - c[0]) * Math.cos(t) - (p[1] - c[1]) * Math.sin(t), c[1] + (p[0] - c[0]) * Math.sin(t) + (p[1] - c[1]) * Math.cos(t)]));
  const move = (ts: Tri[], dx: number, dy: number): Tri[] => ts.map((T) => T.map((p) => [p[0] + dx, p[1] + dy]));
  const proj = (T: Tri, ax: number[]) => {
    const d = T.map((p) => p[0] * ax[0] + p[1] * ax[1]);
    return [Math.min(...d), Math.max(...d)];
  };
  /** how far two triangles overlap (0: apart or touching): the least overlap over the triangles' edge normals */
  const depth = (A: Tri, B: Tri) => {
    let best = Infinity;
    for (const T of [A, B]) {
      for (let i = 0; i < 3; i++) {
        const p = T[i];
        const q = T[(i + 1) % 3];
        const ax = [q[1] - p[1], p[0] - q[0]];
        const l = Math.hypot(ax[0], ax[1]);
        if (l < 1e-12) continue;
        const u = [ax[0] / l, ax[1] / l];
        const [a0, a1] = proj(A, u);
        const [b0, b1] = proj(B, u);
        const ov = Math.min(a1, b1) - Math.max(a0, b0);
        if (ov <= 0) return 0;
        best = Math.min(best, ov);
      }
    }
    return best;
  };
  const worst = (A: Tri[], B: Tri[]) => {
    const box = (T: Tri) => [Math.min(...T.map((p) => p[0])), Math.max(...T.map((p) => p[0])), Math.min(...T.map((p) => p[1])), Math.max(...T.map((p) => p[1]))];
    const bb = B.map(box);
    let w = 0;
    A.forEach((T) => {
      const x = box(T);
      B.forEach((U, j) => {
        const y = bb[j];
        if (x[1] < y[0] || y[1] < x[0] || x[3] < y[2] || y[3] < x[2]) return;
        w = Math.max(w, depth(T, U));
      });
    });
    return w;
  };
  /** turn gear 1 through a tooth in steps, gear 2 the way a mesh turns it, and give the deepest overlap in meters */
  const meshOverlap = (t1: Tri[], t2: Tri[], z1: number, z2: number, place: (t: number) => [Tri[], Tri[]]) => {
    let w = 0;
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const [A, B] = place(((2 * Math.PI) / z1) * (i / steps));
      w = Math.max(w, worst(A, B));
    }
    void t1;
    void t2;
    void z2;
    return w;
  };

  it("a spur gear is a solid with the right diameters, bore and keyway", async () => {
    const p = await gear({ type: "Spur", system: "Module (mm)", size: 2, teeth: 20, width: 0.01, bore: 0.008 }, { key: true, backlash: 0.0001 });
    expect(p.toasts.at(-1)).toBe("Made a spur gear 20t m2.");
    const [id] = p.out.selected!.groups!;
    expect(await solid(id)).toBe(true);
    const { parts } = await engine.run({ cmd: "parts", ids: [id] });
    // 20 teeth of module 2: tip diameter 44 mm, 10 mm wide
    expect(Math.max(parts[0].size[0], parts[0].size[1])).toBeCloseTo(0.044, 3);
    expect(Math.min(...parts[0].size)).toBeCloseTo(0.01, 4);
    expect(row(p, "Pitch diameter")).toBe("0.04 m");
    expect(row(p, "Root diameter")).toBe("0.035 m");
    expect(row(p, "Bore")).toMatch(/keyway 2 mm wide/); // ISO 773: 2 mm for a bore over 6 up to 8
    // the volume is near a ring of the pitch circle's area, less the bore (the teeth and gaps nearly cancel)
    const vol = (await engine.run({ cmd: "quantities", ids: [id] })).objects[0].volume as number;
    const ring = Math.PI * (0.02 ** 2 - 0.004 ** 2) * 0.01;
    expect(vol).toBeGreaterThan(ring * 0.9);
    expect(vol).toBeLessThan(ring * 1.1);
  });

  it("diametral pitch is the same gear: 12.7 teeth per inch is module 2", async () => {
    const p = await gear({ type: "Spur", system: "Diametral pitch (teeth per inch)", size: 12.7, teeth: 20, width: 0.01, bore: 0 });
    expect(row(p, "Pitch diameter")).toBe("0.04 m");
    expect(p.toasts.at(-1)).toMatch(/12\.7 dp/i);
  });

  it("makes every kind as a solid", async () => {
    const kinds: [string, object, object][] = [
      ["Helical", { type: "Helical", teeth: 24, width: 0.015 }, { helix: 20 }],
      ["herringbone", { type: "Helical", teeth: 20, width: 0.02 }, { helix: 25, herring: true }],
      ["ring", { type: "Internal (ring gear)", teeth: 48, width: 0.012, bore: 0 }, {}],
      ["rack", { type: "Rack", teeth: 8, width: 0.01 }, {}],
      ["bevel", { type: "Bevel", teeth: 20, width: 0.008 }, { mate: 30 }],
      ["hub on both sides", { type: "Spur", teeth: 30, width: 0.01, bore: 0.01 }, { hubSide: "Both sides" }],
      ["on the red axis", { type: "Spur", teeth: 20, width: 0.01 }, { axis: "Red" }],
    ];
    for (const [name, first, second] of kinds) {
      const p = await gear(first, second);
      expect(p.toasts.at(-1), name).toMatch(/^Made a/);
      const [id] = p.out.selected!.groups!;
      expect(await solid(id), name).toBe(true);
    }
  });

  it("a helical gear is as long as its width and twists by the helix angle", async () => {
    const p = await gear({ type: "Helical", teeth: 24, width: 0.02, bore: 0 }, { helix: 20 });
    const [id] = p.out.selected!.groups!;
    // the two ends are the same outline turned by tan(beta) * width / r: here tan(20) * 20 mm / 24.4 mm = 0.2983 rad
    const lo = await cap(id, 0);
    const hi = await cap(id, 0.02);
    expect(lo.length).toBeGreaterThan(100);
    expect(hi.length).toBe(lo.length);
    // the high end is the low end turned by tan(beta) * width / r (modulo one tooth): turn it back and its outline lands
    // on the low end's, and turn it any other way and it does not
    const rim = (ts: Tri[]) => ts.flatMap((T) => T).filter((q) => Math.hypot(q[0], q[1]) > 0.0225);
    const lowRim = rim(lo);
    const matches = (turnBy: number) => {
      const c = Math.cos(turnBy);
      const s = Math.sin(turnBy);
      const back = rim(hi).map((q) => [q[0] * c - q[1] * s, q[0] * s + q[1] * c]);
      return back.filter((q) => lowRim.some((l) => Math.hypot(l[0] - q[0], l[1] - q[1]) < 5e-6)).length / back.length;
    };
    const r = ((0.002 / Math.cos((20 * Math.PI) / 180)) * 24) / 2;
    const want = (Math.tan((20 * Math.PI) / 180) * 0.02) / r;
    expect(matches(-want)).toBeGreaterThan(0.99);
    expect(matches(-want + 0.03)).toBeLessThan(0.5);
    expect(matches(0)).toBeLessThan(0.5);
    expect(row(p, "Helix angle")).toMatch(/^20 degrees, right hand/);
  });

  it("too few teeth are shifted, or kept cut under, and said so", async () => {
    const shifted = await gear({ type: "Spur", teeth: 9, width: 0.01, bore: 0 });
    expect(shifted.out.shown!.text).toMatch(/9 teeth is under the 18.*shifted outwards/);
    expect(await solid(shifted.out.selected!.groups![0])).toBe(true);
    const under = await gear({ type: "Spur", teeth: 9, width: 0.01, bore: 0 }, { undercut: "Allow it" });
    expect(under.out.shown!.text).toMatch(/cut under/);
    expect(await solid(under.out.selected!.groups![0])).toBe(true);
    // enough teeth: nothing to say
    const fine = await gear({ type: "Spur", teeth: 30, width: 0.01, bore: 0 });
    expect(fine.out.shown!.text).not.toMatch(/undercut/);
  });

  it("explains bad numbers and leaves the model alone", async () => {
    const bad: [object, object, RegExp][] = [
      [{ type: "Spur", teeth: 3 }, {}, /needs 6 to 300 teeth/],
      [{ type: "Spur", teeth: 20.5 }, {}, /whole number/],
      [{ type: "Spur", system: "Module (mm)", size: 0.01, teeth: 20 }, {}, /module must be between/],
      [{ type: "Spur", teeth: 20, bore: 0.05 }, {}, /too big for a gear this size/],
      [{ type: "Spur", teeth: 20, bore: 0.004 }, { key: true }, /keyway is standard for bores over 6 mm/],
      [{ type: "Spur", teeth: 20, bore: 0.008 }, { hubSide: "One side", hubDia: 0.06 }, /hub is too wide/],
      [{ type: "Spur", teeth: 20, bore: 0 }, { hubSide: "One side" }, /hub needs a bore/],
      [{ type: "Internal (ring gear)", teeth: 10 }, {}, /ring gear needs 20 to 300/],
      [{ type: "Bevel", teeth: 20, width: 0.05 }, { mate: 30 }, /at most .* wide/],
      [{ type: "Spur", teeth: 20, width: 0.01, angle: "20" }, { backlash: 0.009 }, /backlash must be between 0 and 3.142 mm/],
    ];
    for (const [first, second, want] of bad) {
      const p = await gear(first, second);
      expect(p.toasts.at(-1), JSON.stringify(first)).toMatch(want);
      expect(await faces(), JSON.stringify(first)).toBe(0);
    }
  });

  it("a meshing spur pair does not overlap as it turns, and a wrong centre distance would", async () => {
    for (const [z1, z2, backlash] of [[16, 40, 0.00005], [20, 20, 0], [10, 25, 0.0001], [30, 31, 0.0001]]) {
      const p = await pair({ kind: "Spur", z1, z2 }, { backlash });
      expect(p.toasts.at(-1)).toMatch(/^Made a spur gear pair/);
      const cd = parseFloat(row(p, "Centre distance"));
      const groups = (await engine.run({ cmd: "info" })).groups as { id: number }[];
      const t1 = await cap(groups[1].id, 0);
      const t2 = await cap(groups[2].id, 0);
      for (const g of groups.slice(1)) expect(await solid(g.id)).toBe(true);
      const at = (d: number) => meshOverlap(t1, t2, z1, z2, (t) => [turn(t1, [0, 0], t), turn(t2, [cd + d, 0], (-t * z1) / z2)]);
      expect(at(0), `${z1}:${z2}`).toBeLessThan(3e-6);
      if (backlash === 0) expect(at(-0.0001)).toBeGreaterThan(1e-5); // the check can see an overlap
    }
  });

  it("a helical pair meshes at both ends, and the second gear has the other hand", async () => {
    const p = await pair({ kind: "Helical", z1: 20, z2: 35, width: 0.02 }, { backlash: 0.0001, helix: 20 });
    const cd = parseFloat(row(p, "Centre distance"));
    const groups = (await engine.run({ cmd: "info" })).groups as { id: number; name: string }[];
    expect(groups.slice(1).map((g) => g.name)).toEqual(["Helical gear 20T m2", "Helical gear 35T m2"]);
    for (const z of [0, 0.02]) {
      const t1 = await cap(groups[1].id, z);
      const t2 = await cap(groups[2].id, z);
      const w = meshOverlap(t1, t2, 20, 35, (t) => [turn(t1, [0, 0], t), turn(t2, [cd, 0], (-t * 20) / 35)]);
      expect(w, `z=${z}`).toBeLessThan(3e-6);
    }
  });

  it("a pinion in a ring gear and a pinion on a rack mesh without overlap", async () => {
    const ring = await pair({ kind: "Pinion in a ring gear", z1: 16, z2: 48 }, { backlash: 0.0001 });
    const cd = parseFloat(row(ring, "Centre distance"));
    expect(cd).toBeCloseTo(0.032, 5); // (48 - 16) teeth * 2 mm / 2
    let groups = (await engine.run({ cmd: "info" })).groups as { id: number }[];
    const p1 = await cap(groups[1].id, 0);
    const r1 = await cap(groups[2].id, 0);
    const w1 = meshOverlap(p1, r1, 16, 48, (t) => [turn(p1, [cd, 0], t), turn(r1, [0, 0], (t * 16) / 48)]);
    expect(w1).toBeLessThan(3e-6);
    expect(turn(p1, [cd, 0], 0.01).length).toBe(p1.length);

    const rack = await pair({ kind: "Pinion and rack", z1: 15, z2: 9 }, { backlash: 0.0001 });
    const line = parseFloat(row(rack, "Pinion axis to the rack's pitch line"));
    groups = (await engine.run({ cmd: "info" })).groups as { id: number }[];
    const p2 = await cap(groups[1].id, 0);
    const k2 = await cap(groups[2].id, 0);
    const r = parseFloat(row(rack, "Pinion pitch diameter")) / 2;
    const w2 = meshOverlap(p2, k2, 15, 9, (t) => [turn(p2, [0, 0], t), move(k2, r * t, -line)]);
    expect(w2).toBeLessThan(3e-6);
  });

  it("a bevel pair has the right cone angles and meshes without interference", async () => {
    const p = await pair({ kind: "Bevel (90 degrees)", z1: 16, z2: 24, width: 0.008 }, { backlash: 0.00015 });
    expect(row(p, "Cone angles")).toBe("33.69 and 56.31 degrees");
    const groups = (await engine.run({ cmd: "info" })).groups as { id: number }[];
    for (const g of groups.slice(1)) expect(await solid(g.id)).toBe(true);
    const [g1, g2] = [groups[1].id, groups[2].id];
    for (let i = 0; i < 4; i++) {
      const r = await engine.run({ cmd: "lint_clearance", ids: [g1, g2], min_clearance: 0 });
      expect(r.interferences, `step ${i}`).toEqual([]);
      expect(r.approximate).toEqual([]);
      const d = 360 / 16 / 4;
      await engine.run({ cmd: "rotate", ids: [g1], center: [0, 0, 0], axis: [0, 0, 1], angle: d });
      await engine.run({ cmd: "rotate", ids: [g2], center: [0, 0, 0], axis: [1, 0, 0], angle: (-d * 16) / 24 });
    }
    // turned a half tooth too far, the teeth collide
    await engine.run({ cmd: "rotate", ids: [g2], center: [0, 0, 0], axis: [1, 0, 0], angle: 7.5 });
    expect((await engine.run({ cmd: "lint_clearance", ids: [g1, g2], min_clearance: 0 })).interferences.length).toBeGreaterThan(0);
  });

  it("the sample pair builds", async () => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("gears", engine);
    await p.commands["gear-sample"](p.ctx());
    expect(p.toasts.at(-1)).toMatch(/^Made a helical gear pair 16:40/);
    for (const g of (await engine.run({ cmd: "info" })).groups.slice(1)) expect(await solid(g.id)).toBe(true);
  });
});
