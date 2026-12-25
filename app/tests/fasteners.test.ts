// The Bolts, nuts and washers download against the real engine: its plugin code runs here with the plugin API stood in
// (ctx.run goes to `sketchcraft serve`), so the solids are the real thing. A bolt and a nut are checked to fit by
// comparing the radius of the nut's thread with the bolt's at the same angle and height. Needs a built engine (see
// pluginharness.ts; skipped without).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine } from "./pluginharness";

const a = (o: object) => (f: any) => ({ ...defaults(f), ...o }); // eslint-disable-line @typescript-eslint/no-explicit-any
const mm = 0.001;
const SMOOTH = "None (smooth)";
const REAL = "Real thread (helical)";
const SIMPLE = "Simple (rings)";

describe.skipIf(!bin)("Bolts, nuts and washers", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const make = async (command: string, ...answers: object[]) => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("fasteners", engine);
    await p.commands[command](p.ctx(answers.map(a)));
    return p;
  };
  const groups = async () => (await engine.run({ cmd: "info" })).groups as { id: number; name: string }[];
  const faces = async () => (await engine.run({ cmd: "info" })).faces as number;
  const solid = async (id: number) => (await engine.run({ cmd: "check_solid", ids: [id] })).solid;
  const tris = async (id: number) => (await engine.run({ cmd: "triangles", ids: [id] })).triangles as number[][];
  const verts = async (id: number) => (await tris(id)).flatMap((t) => [[t[0], t[1], t[2]], [t[3], t[4], t[5]], [t[6], t[7], t[8]]]);
  const box = (v: number[][]) => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const p of v) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], p[i]); hi[i] = Math.max(hi[i], p[i]); }
    return { lo, hi, size: hi.map((h, i) => h - lo[i]) };
  };
  const near = (x: number, want: number, tol = 2e-6) => expect(Math.abs(x - want), `${x} vs ${want}`).toBeLessThan(tol);
  const row = (p: ReturnType<typeof loadPlugin>, name: string) => p.out.shown!.table!.rows.find((r) => r[0] === name)?.[1] as string;
  const only = async () => (await groups())[0].id;

  it("makes every head in every size it is made in, each a solid", async () => {
    const metric = ["M3", "M4", "M5", "M6", "M8", "M10", "M12", "M16", "M20", "M24"];
    const inch = ["1/4-20 UNC", "5/16-18 UNC", "3/8-16 UNC", "1/2-13 UNC", "5/8-11 UNC", "3/4-10 UNC"];
    for (const size of [...metric, ...inch]) {
      for (const head of ["Hex", "Socket cap", "Countersunk", "Button"]) {
        const none = (head === "Countersunk" && size === "M24") || (head === "Button" && (size === "M20" || size === "M24" || size === "3/4-10 UNC"));
        const p = await make("bolt", { size, head, length: 0.03, thread: SMOOTH });
        if (none) {
          expect(p.toasts.at(-1), `${size} ${head}`).toMatch(/^Couldn't make the screw: There is no/);
          expect(await faces()).toBe(0);
          continue;
        }
        expect(p.toasts.at(-1), `${size} ${head}`).toMatch(/^Made a /);
        expect(await solid(await only()), `${size} ${head}`).toBe(true);
      }
    }
  }, 120000);

  it("a hex bolt has the standard head and the nominal thread", async () => {
    const p = await make("bolt", { size: "M6", head: "Hex", length: 0.02, thread: REAL });
    const id = await only();
    expect(await solid(id)).toBe(true);
    const v = await verts(id);
    const b = box(v);
    // 20 under the head and a 4 mm head, standing on the ground
    near(b.size[2], 24 * mm);
    near(b.lo[2], 0);
    // across flats 10 (y) and across corners 11.547 (x)
    const head = v.filter((q) => q[2] > 20 * mm + 1e-7);
    const hb = box(head);
    near(hb.size[1], 10 * mm);
    near(hb.size[0], 10 * mm / Math.cos(Math.PI / 6), 2e-6);
    // the thread: crest radius 3 mm, root radius (6 - 1.2269) / 2 mm
    const shank = v.filter((q) => q[2] < 19 * mm);
    const radii = shank.map((q) => Math.hypot(q[0], q[1]));
    near(Math.max(...radii), 3 * mm);
    near(Math.min(...radii), ((6 - 1.2269) / 2) * mm, 1e-5);
    expect(row(p, "Tapped hole (drill)")).toBe("5 mm");
    expect(row(p, "Clearance hole: normal (medium)")).toBe("6.6 mm");
  });

  it("the other heads have their standard sizes", async () => {
    const dims = async (size: string, head: string, length: number) => {
      await make("bolt", { size, head, length, thread: SMOOTH });
      const v = await verts(await only());
      const b = box(v);
      const top = v.filter((q) => q[2] > b.hi[2] - 1e-7);
      return { height: b.size[2] - length, dia: Math.max(...v.map((q) => Math.hypot(q[0], q[1]))) * 2, top: box(top) };
    };
    // ISO 4762: M8 cap head 13 across, 8 high
    let d = await dims("M8", "Socket cap", 0.025);
    near(d.height, 8 * mm);
    near(d.dia, 13 * mm, 5e-5);
    // ISO 10642: M6 countersunk 13.44 across, 3.72 high
    d = await dims("M6", "Countersunk", 0.02);
    near(d.height, 3.72 * mm);
    near(d.dia, 13.44 * mm, 5e-5);
    // ISO 7380-1: M5 button 9.5 across, 2.75 high
    d = await dims("M5", "Button", 0.02);
    near(d.height, 2.75 * mm);
    near(d.dia, 9.5 * mm, 5e-5);
    // an inch bolt: 3/8-16 hex cap screw is 9/16 across the flats
    await make("bolt", { size: "3/8-16 UNC", head: "Hex", length: 0.0254, thread: SMOOTH });
    const hb = box((await verts(await only())).filter((q) => q[2] > 0.0254 + 1e-7));
    near(hb.size[1], (9 / 16) * 0.0254);
  });

  it("a countersunk screw's length includes its head", async () => {
    await make("bolt", { size: "M6", head: "Countersunk", length: 0.02, thread: SMOOTH });
    const b = box(await verts(await only()));
    near(b.size[2], 20 * mm + 3.72 * mm);
    // the head's top is flat and has its socket
    expect(await faces()).toBeGreaterThan(10);
  });

  it("makes the three thread choices, the simple one lighter", async () => {
    const counts: number[] = [];
    for (const thread of [REAL, SIMPLE, SMOOTH]) {
      await make("bolt", { size: "M8", head: "Socket cap", length: 0.03, thread });
      expect(await solid(await only())).toBe(true);
      counts.push(await faces());
    }
    expect(counts[1]).toBeLessThan(counts[0] / 3);
    expect(counts[2]).toBeLessThan(counts[1]);
  });

  it("a partial thread leaves a plain shank under the head", async () => {
    await make("bolt", { size: "M6", head: "Socket cap", length: 0.04, thread: REAL, full: false });
    const id = await only();
    expect(await solid(id)).toBe(true);
    const v = await verts(id);
    // thread length 2d + 6 = 18 mm from the tip: above it the shank is round at full diameter
    const upper = v.filter((q) => q[2] > 0.025 && q[2] < 0.039);
    for (const q of upper) near(Math.hypot(q[0], q[1]), 3 * mm, 3e-6);
  });

  it("makes a nut, hex or jam, and a washer, to the standard sizes", async () => {
    let p = await make("nut", { size: "M10", thread: REAL });
    let id = await only();
    expect(await solid(id)).toBe(true);
    let b = box(await verts(id));
    near(b.size[2], 8.4 * mm);
    near(b.size[1], 16 * mm);
    expect(row(p, "Thickness")).toBe("8.4 mm");
    p = await make("nut", { size: "M10", kind: "Thin (jam) nut", thread: SIMPLE });
    id = await only();
    expect(await solid(id)).toBe(true);
    near(box(await verts(id)).size[2], 4.2 * mm);
    await make("nut", { size: "1/2-13 UNC", thread: REAL });
    b = box(await verts(await only()));
    near(b.size[1], 0.75 * 0.0254);
    near(b.size[2], (7 / 16) * 0.0254);
    p = await make("washer", { size: "M8" });
    id = await only();
    expect(await solid(id)).toBe(true);
    b = box(await verts(id));
    near(b.size[0], 16 * mm, 2e-5);
    near(b.size[2], 1.6 * mm);
    const hole = (await verts(id)).map((q) => Math.hypot(q[0], q[1]));
    near(Math.min(...hole), 4.2 * mm, 2e-5);
    expect(row(p, "Hole")).toBe("8.4 mm");
  });

  /** the least gap between a nut's thread and a bolt's at the nut's thread points, found along the bolt's own columns */
  const gap = async (boltId: number, nutId: number, dz = 0) => {
    const bv = await verts(boltId);
    const nv = await verts(nutId);
    const key = (q: number[]) => Math.round((Math.atan2(q[1], q[0]) / (2 * Math.PI)) * 24 + 24) % 24;
    const cols: number[][][] = Array.from({ length: 24 }, () => []);
    for (const q of bv) if (Math.hypot(q[0], q[1]) < 0.0124 && q[2] < box(bv).hi[2] - 0.0045) cols[key(q)].push([q[2], Math.hypot(q[0], q[1])]);
    for (const c of cols) c.sort((x, y) => x[0] - y[0]);
    let least = Infinity;
    for (const q of nv) {
      const r = Math.hypot(q[0], q[1]);
      if (r > 0.0085) continue; // the cavity only
      const c = cols[key(q)];
      const z = q[2] + dz;
      let i = c.findIndex((x) => x[0] >= z - 1e-9);
      if (i <= 0) continue; // above or below the bolt's threaded part
      const [z0, r0] = c[i - 1];
      const [z1, r1] = c[i];
      if (z1 - z0 < 1e-9) continue;
      least = Math.min(least, r - (r0 + ((r1 - r0) * (z - z0)) / (z1 - z0)));
    }
    return least;
  };

  it("a nut's thread fits its bolt's: touching at no clearance, a gap with it, and a half turn off collides", async () => {
    const set = async (thread: string, clearance: number) => {
      await make("bolt-set", { size: "M6", head: "Hex", grip: 0.005, washers: false, thread, clearance });
      const g = await groups();
      expect(g.length).toBe(3);
      return { outer: g[0].id, bolt: g[1].id, nut: g[2].id };
    };
    for (const thread of [REAL, SIMPLE]) {
      let s = await set(thread, 0);
      expect(await solid(s.bolt)).toBe(true);
      expect(await solid(s.nut)).toBe(true);
      const touching = await gap(s.bolt, s.nut);
      expect(touching, `${thread} touching`).toBeGreaterThan(-3e-6);
      expect(touching, `${thread} touching`).toBeLessThan(8e-5); // the nut's thread follows the bolt's closely
      s = await set(thread, 0.0003);
      const open = await gap(s.bolt, s.nut);
      expect(open, `${thread} clearance`).toBeGreaterThan(0.0002); // measured at the nut's points along the bolt's columns, a little under 0.3 mm
      expect(open, `${thread} clearance`).toBeLessThan(0.0004);
      // the same nut slid half a pitch along the bolt: its thread runs into the bolt's
      const pitch = 1 * mm;
      s = await set(thread, 0);
      const off = await gap(s.bolt, s.nut, pitch / 2);
      expect(off, `${thread} half a pitch off`).toBeLessThan(-0.0004);
    }
  }, 120000);

  it("a bolt set has the bolt, two washers and the nut, put together to the thickness it clamps", async () => {
    const p = await make("bolt-set", { size: "M8", head: "Socket cap", grip: 0.012, washers: true, thread: SIMPLE });
    const g = await groups();
    expect(g.map((x) => x.name)).toEqual(["M8 bolt set", "Socket cap screw M8 x 25", "Washer M8", "Hex nut M8", "Washer M8"]);
    for (const x of g.slice(1)) expect(await solid(x.id)).toBe(true);
    // 2 x 1.6 for washers + 12 + 6.8 nut + 2 pitches = 24.5: the next standard length is 25
    const bolt = box(await verts(g[1].id));
    // washers and nut sit between the head's underside (z = 35) and the thread
    const w1 = box(await verts(g[2].id));
    near(w1.hi[2], bolt.hi[2] - 8 * mm, 1e-5); // under the head
    const nut = box(await verts(g[3].id));
    const w2 = box(await verts(g[4].id));
    near(w1.lo[2] - nut.hi[2], 12 * mm + 1.6 * mm, 1e-5); // washer, 12 mm, washer
    near(w2.lo[2] - nut.hi[2], 0, 1e-5); // the second washer sits on the nut
    near(w1.lo[2] - w2.hi[2], 12 * mm, 1e-5);
    expect(row(p, "Clamps")).toBe("12 mm");
    // nothing crosses: washers and nut are clear of each other and of the head
    for (const [i, j] of [[2, 3], [2, 4], [3, 4]]) {
      const A = box(await verts(g[i].id));
      const B = box(await verts(g[j].id));
      expect(Math.min(A.hi[2], B.hi[2]) - Math.max(A.lo[2], B.lo[2])).toBeLessThanOrEqual(1e-6);
    }
  }, 60000);
  it("shows the hole sizes of a size", async () => {
    let p = await make("hole-sizes", { size: "M8" });
    expect(row(p, "Tapped hole (drill)")).toBe("6.75 mm");
    expect(row(p, "Clearance hole: close (fine)")).toBe("8.4 mm");
    expect(row(p, "Clearance hole: normal (medium)")).toBe("9 mm");
    expect(row(p, "Clearance hole: loose (coarse)")).toBe("10 mm");
    expect(await faces()).toBe(0);
    p = await make("hole-sizes", { size: "1/4-20 UNC" });
    expect(row(p, "Tapped hole (drill)")).toBe("5.11 mm");
  });

  it("the inch head and hole tables stay as published (ASME B18.3 heads, drill chart clearance holes)", async () => {
    const IN = 0.0254;
    // [countersunk head diameter, height], [button head diameter, height] (null: none), [close fit, free fit] clearance holes, all inches
    const table: Record<string, [number[], number[] | null, number[]]> = {
      "1/4-20": [[0.531, 0.161], [0.437, 0.132], [0.257, 0.266]],
      "5/16-18": [[0.656, 0.198], [0.547, 0.166], [0.323, 0.332]],
      "3/8-16": [[0.781, 0.234], [0.656, 0.199], [0.386, 0.397]],
      "1/2-13": [[0.938, 0.251], [0.875, 0.265], [0.5156, 0.5312]],
      "5/8-11": [[1.188, 0.324], [1.0, 0.331], [0.6406, 0.6562]],
      "3/4-10": [[1.438, 0.396], null, [0.7656, 0.7812]],
    };
    const dims = async (size: string, head: string) => {
      await make("bolt", { size, head, length: 0.03, thread: SMOOTH });
      const v = await verts(await only());
      return { height: box(v).size[2] - 0.03, dia: Math.max(...v.map((q) => Math.hypot(q[0], q[1]))) * 2 };
    };
    for (const [size, [csk, btn, clr]] of Object.entries(table)) {
      const name = `${size} UNC`;
      let d = await dims(name, "Countersunk");
      near(d.dia, csk[0] * IN, 5e-5);
      near(d.height, csk[1] * IN, 5e-5);
      if (btn) {
        d = await dims(name, "Button");
        near(d.dia, btn[0] * IN, 5e-5);
        near(d.height, btn[1] * IN, 5e-5);
      } else {
        const p = await make("bolt", { size: name, head: "Button" });
        expect(p.toasts.at(-1)).toMatch(/no button head screw/);
      }
      const p = await make("hole-sizes", { size: name });
      expect(row(p, "Clearance hole: close fit")).toBe(`${+(clr[0] * 25.4).toFixed(2)} mm`);
      expect(row(p, "Clearance hole: free fit")).toBe(`${+(clr[1] * 25.4).toFixed(2)} mm`);
      expect(p.out.shown!.text).toMatch(/check the maker's data/);
    }
  }, 120000);

  it("refuses bad input with a clear message and leaves the model alone", async () => {
    const bad: [string, object, RegExp][] = [
      ["bolt", { size: "M24", head: "Countersunk" }, /no countersunk screw in M24/],
      ["bolt", { size: "M20", head: "Button" }, /no button head screw in M20/],
      ["bolt", { size: "M10", length: 0.002 }, /too short for the thread/],
      ["bolt", { size: "M10", length: 0.6 }, /longest screw/],
      ["bolt", { size: "M6", clearance: 0.003 }, /between 0 and 2 mm/],
      ["bolt", { size: "M3", clearance: 0.0015 }, /too big for this thread/],
      ["bolt", { size: "M6", length: NaN }, /not a number/],
      ["nut", { size: "M3", clearance: 0.0015 }, /too big for this thread/],
      ["nut", { size: "M6", clearance: -0.001 }, /between 0 and 2 mm/],
      ["washer", { size: "M6", clearance: 0.01 }, /between 0 and 2 mm/],
      ["bolt-set", { size: "M6", grip: 0.4 }, /too thick for a standard bolt/],
    ];
    for (const [cmd, o, re] of bad) {
      const p = await make(cmd, o);
      expect(p.toasts.at(-1), JSON.stringify(o)).toMatch(re);
      expect(await faces(), JSON.stringify(o)).toBe(0);
    }
  }, 60000);
});
