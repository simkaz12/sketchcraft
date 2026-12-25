// The Finger-joint boxes download against the real engine: its plugin code runs here with the plugin API stood in
// (ctx.run goes to `sketchcraft serve`), so the solids are the real thing. A box is checked by taking points all through
// the space it fills: where the box has material every point must be inside exactly one part (the fingers fit, nothing
// overlaps) and in the box's empty places in none (no gaps). Needs a built engine (see pluginharness.ts; skipped without).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bin, defaults, loadPlugin, startEngine, type Engine } from "./pluginharness";

const a = (o: object) => (f: any) => ({ ...defaults(f), ...o }); // eslint-disable-line @typescript-eslint/no-explicit-any
const mm = 0.001;
type Tri = number[];
const PLAY = 0.0003;

describe.skipIf(!bin)("Finger-joint boxes", () => {
  let engine: Engine;
  beforeAll(() => {
    engine = startEngine();
  });
  afterAll(() => engine.stop());

  const make = async (o: object) => {
    await engine.run({ cmd: "new" });
    const p = loadPlugin("fingerbox", engine);
    await p.commands["box"](p.ctx([a(o)]));
    return p;
  };
  const groups = async () => (await engine.run({ cmd: "info" })).groups as { id: number; name: string }[];
  const parts = async () => (await groups()).filter((g) => !/^Finger-joint box/.test(g.name));
  const tris = async (id: number) => (await engine.run({ cmd: "triangles", ids: [id] })).triangles as Tri[];
  const volume = async (ids: number[]) => ((await engine.run({ cmd: "quantities", ids })).objects as { volume: number }[]).reduce((s, x) => s + x.volume, 0);
  const box = (ts: Tri[]) => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const t of ts) for (let v = 0; v < 3; v++) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], t[3 * v + i]); hi[i] = Math.max(hi[i], t[3 * v + i]); }
    return { lo, hi, size: hi.map((h, i) => h - lo[i]) };
  };
  const row = (p: ReturnType<typeof loadPlugin>, name: string) => p.out.shown!.table!.rows.find((r) => r[0] === name)?.[1] as string;
  const near = (x: number, want: number, tol = 2e-6) => expect(Math.abs(x - want), `${x} vs ${want}`).toBeLessThan(tol);

  /** a ray along +x (a hair off axis) counts the triangles it crosses: odd means the point is inside the part */
  const inside = (T: Tri[], bb: number[][][], p: number[]) => {
    const d = [1, 0.00131, 0.00071];
    let n = 0;
    for (let k = 0; k < T.length; k++) {
      const b = bb[k];
      // quick reject on the y and z the ray can reach
      if (p[1] < b[0][1] - 5e-4 || p[1] > b[1][1] + 5e-4 || p[2] < b[0][2] - 5e-4 || p[2] > b[1][2] + 5e-4 || b[1][0] < p[0] - 1e-9) continue;
      const t = T[k];
      const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]];
      const e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
      const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
      if (Math.abs(det) < 1e-18) continue;
      const s = [p[0] - t[0], p[1] - t[1], p[2] - t[2]];
      const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
      if (u < 0 || u > 1) continue;
      const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
      const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
      if (v < 0 || u + v > 1) continue;
      if ((e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det > 0) n++;
    }
    return n % 2 === 1;
  };

  type Cfg = { W: number; D: number; H: number; t: number; lid: string; across: number; along: number };
  /** where a box has material, worked out from its size alone */
  const occupied = (c: Cfg, p: number[]) => {
    const { W, D, H, t, lid } = c;
    const [x, y, z] = p;
    if (x < 0 || x > W || y < 0 || y > D || z < 0 || z > H) return false;
    const g = t / 2;
    const gh = t + PLAY;
    const HF = lid === "Sliding lid" ? H - gh - t : H;
    const cavTop = lid === "Closed" ? H - t : H;
    const inCav = x > t && x < W - t && y > t && y < D - t && z > t && z < cavTop;
    let shell = !inCav;
    if (lid === "Sliding lid") {
      if (y < t && x > t && x < W - t && z > HF) shell = false; // the front wall is lower
      if (y < D - t && z > HF && z < HF + gh && ((x > t - g && x < t) || (x > W - t && x < W - t + g))) shell = false; // the grooves
      const z0 = HF + PLAY / 2;
      if (x > t - g && x < W - t + g && y < D - t && z > z0 && z < z0 + t) return true; // the lid
    }
    if (shell) return true;
    const zTop = lid === "Closed" ? H - t : lid === "Open top" ? H : HF;
    if (z <= t || z >= zTop) return false;
    for (let j = 1; j <= c.across; j++) if (Math.abs(y - (t + ((D - 2 * t) * j) / (c.across + 1))) < t / 2 && x > t && x < W - t) return true;
    for (let j = 1; j <= c.along; j++) if (Math.abs(x - (t + ((W - 2 * t) * j) / (c.along + 1))) < t / 2 && y > t && y < D - t) return true;
    return false;
  };
  /** the volume of that, worked out by formula */
  const expectedVolume = (c: Cfg) => {
    const { W, D, H, t, lid } = c;
    const g = t / 2;
    const gh = t + PLAY;
    const HF = lid === "Sliding lid" ? H - gh - t : H;
    const cavTop = lid === "Closed" ? H - t : H;
    let v = W * D * H - (W - 2 * t) * (D - 2 * t) * (cavTop - t);
    if (lid === "Sliding lid") v += -(W - 2 * t) * t * (H - HF) - 2 * g * gh * (D - t) + (W - 2 * t + 2 * g) * (D - t) * t;
    const hd = (lid === "Closed" ? H - t : lid === "Open top" ? H : HF) - t;
    v += c.across * t * (W - 2 * t) * hd + c.along * t * (D - 2 * t) * hd - c.across * c.along * t * t * hd;
    return v;
  };

  const cases: [string, object, Cfg][] = [
    ["closed", {}, { W: 120 * mm, D: 80 * mm, H: 60 * mm, t: 3 * mm, lid: "Closed", across: 0, along: 0 }],
    ["open top with dividers", { lid: "Open top", across: 2, along: 1 }, { W: 120 * mm, D: 80 * mm, H: 60 * mm, t: 3 * mm, lid: "Open top", across: 2, along: 1 }],
    ["closed with dividers both ways", { across: 1, along: 1 }, { W: 120 * mm, D: 80 * mm, H: 60 * mm, t: 3 * mm, lid: "Closed", across: 1, along: 1 }],
    ["sliding lid with a divider", { lid: "Sliding lid", across: 1 }, { W: 120 * mm, D: 80 * mm, H: 60 * mm, t: 3 * mm, lid: "Sliding lid", across: 1, along: 0 }],
    ["odd sizes, thicker sheet, wide fingers", { width: 0.1, depth: 0.0773, height: 0.0517, thickness: 0.004, finger: 0.011, across: 1, along: 2 }, { W: 100 * mm, D: 77.3 * mm, H: 51.7 * mm, t: 4 * mm, lid: "Closed", across: 1, along: 2 }],
    ["thin sheet, small box, sliding lid", { width: 0.06, depth: 0.045, height: 0.04, thickness: 0.002, finger: 0.005, lid: "Sliding lid", along: 1 }, { W: 60 * mm, D: 45 * mm, H: 40 * mm, t: 2 * mm, lid: "Sliding lid", across: 0, along: 1 }],
  ];

  for (const [name, o, c] of cases) {
    it(`${name}: every part is a solid, the fingers fill every corner and nothing overlaps`, async () => {
      const p = await make(o);
      expect(p.toasts.at(-1), name).toMatch(/^Made an? /);
      const ps = await parts();
      for (const g of ps) expect((await engine.run({ cmd: "check_solid", ids: [g.id] })).solid, g.name).toBe(true);
      const total = await volume(ps.map((g) => g.id));
      expect(Math.abs(total - expectedVolume(c)) / expectedVolume(c), "volume").toBeLessThan(1e-6);
      // points through the box: each inside exactly one part where it is solid, none elsewhere
      const T = await Promise.all(ps.map((g) => tris(g.id)));
      const BB = T.map((ts) => ts.map((t) => [[Math.min(t[0], t[3], t[6]), Math.min(t[1], t[4], t[7]), Math.min(t[2], t[5], t[8])], [Math.max(t[0], t[3], t[6]), Math.max(t[1], t[4], t[7]), Math.max(t[2], t[5], t[8])]]));
      const step = c.t;
      let filled = 0;
      for (let x = 0.37 * step; x < c.W; x += step) {
        for (let y = 0.41 * step; y < c.D; y += step) {
          for (let z = 0.29 * step; z < c.H; z += step) {
            const pt = [x, y, z];
            const holders = ps.filter((_, i) => inside(T[i], BB[i], pt)).length;
            if (occupied(c, pt)) {
              filled++;
              if (holders !== 1) throw new Error(`${name}: ${holders} parts hold the point ${pt.map((v) => +(v / mm).toFixed(2))} mm`);
            } else if (holders !== 0) throw new Error(`${name}: ${holders} parts hold the empty point ${pt.map((v) => +(v / mm).toFixed(2))} mm`);
          }
        }
      }
      expect(filled).toBeGreaterThan(500);
      // the eight corners are solid
      for (const sx of [c.t / 2, c.W - c.t / 2]) for (const sy of [c.t / 2, c.D - c.t / 2]) {
        const hit = (z: number) => ps.filter((_, i) => inside(T[i], BB[i], [sx, sy, z])).length;
        expect(hit(c.t / 2 + 1e-4)).toBe(1);
        expect(hit(c.t * 0.7)).toBe(1);
        if (c.lid === "Closed") expect(hit(c.H - c.t / 2 + 1e-4)).toBe(1);
      }
    }, 120000);
  }

  it("works out the finger count: odd, whole, equal, never narrower than the sheet", async () => {
    const p = await make({});
    // 120 / 9 is 13.3: 13 fingers of 9.23 mm; 74 mm deep between the walls: 9 of 8.22; 60 mm high: 7 of 8.57
    expect(row(p, "Fingers, along the width")).toBe("13 of 9.23 mm");
    expect(row(p, "Fingers, along the depth")).toBe("9 of 8.22 mm");
    expect(row(p, "Fingers, up the corners")).toBe("7 of 8.57 mm");
    // thick sheet in a short box: 4 mm sheet in 15 mm: 3 fingers of 5 mm
    const q = await make({ height: 0.015, thickness: 0.004, finger: 0.004, lid: "Open top" });
    expect(row(q, "Fingers, up the corners")).toBe("3 of 5 mm");
  });

  it("takes inside sizes: the space inside is what was asked for", async () => {
    for (const lid of ["Closed", "Open top", "Sliding lid"]) {
      const p = await make({ sizes: "Inside", width: 0.1, depth: 0.06, height: 0.04, lid });
      const ps = await parts();
      const all = (await Promise.all(ps.map((g) => tris(g.id)))).flat();
      const b = box(all);
      near(b.size[0], 0.106);
      near(b.size[1], 0.066);
      expect(row(p, "Inside")).toMatch(/^100 mm x 60 mm x 40 mm/);
      near(b.size[2], lid === "Closed" ? 0.046 : lid === "Open top" ? 0.043 : 0.049 + PLAY, 2e-6);
    }
  }, 60000);

  it("lays the parts flat on the ground, apart, ready to cut, as many solids as parts", async () => {
    const asm = await make({ across: 1, along: 1 });
    const mated = await volume((await parts()).map((g) => g.id));
    const flat = await make({ across: 1, along: 1, make: "Flat parts" });
    const ps = await parts();
    expect(ps.length).toBe(8);
    expect(ps.map((g) => g.name).sort()).toEqual(["Back", "Bottom", "Divider across 1", "Divider along 1", "Front", "Left", "Lid", "Right"]);
    near(await volume(ps.map((g) => g.id)), mated, 1e-12);
    const boxes = [];
    for (const g of ps) {
      const b = box(await tris(g.id));
      near(b.lo[2], 0);
      near(b.size[2], 3 * mm);
      boxes.push(b);
      expect((await engine.run({ cmd: "check_solid", ids: [g.id] })).solid, g.name).toBe(true);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const apart = boxes[i].hi[0] <= boxes[j].lo[0] || boxes[j].hi[0] <= boxes[i].lo[0] || boxes[i].hi[1] <= boxes[j].lo[1] || boxes[j].hi[1] <= boxes[i].lo[1];
        expect(apart, `${ps[i].name} and ${ps[j].name}`).toBe(true);
      }
    }
    // a lid and the bottom are the whole 120 x 80 plate
    const bottom = box(await tris(ps.find((g) => g.name === "Bottom")!.id));
    near(bottom.size[0] * bottom.size[1], 120 * mm * 80 * mm, 5e-8);
    expect(flat.toasts.at(-1)).toMatch(/^Made a closed/);
    expect(asm.toasts.at(-1)).toMatch(/^Made a closed/);
  }, 60000);

  it("Both makes the box and the flat parts, side by side", async () => {
    await make({ make: "Both" });
    const g = await groups();
    expect(g.filter((x) => /^Finger-joint box flat parts/.test(x.name)).length).toBe(1);
    expect(g.filter((x) => /^Finger-joint box 120/.test(x.name)).length).toBe(1);
    expect((await parts()).length).toBe(12);
  });

  it("a kerf moves the flat parts' cut paths out by half of it, the assembled box does not change", async () => {
    await make({ make: "Flat parts" });
    const plain = await parts();
    const front0 = box(await tris(plain.find((g) => g.name === "Front")!.id));
    const hole0 = await volume([plain.find((g) => g.name === "Bottom")!.id]);
    await make({ make: "Flat parts", kerf: 0.0002 });
    const kerfed = await parts();
    const front1 = box(await tris(kerfed.find((g) => g.name === "Front")!.id));
    near(front1.size[0] - front0.size[0], 0.0002, 2e-6);
    near(front1.size[1] - front0.size[1], 0.0002, 2e-6);
    expect(await volume([kerfed.find((g) => g.name === "Bottom")!.id])).toBeGreaterThan(hole0);
    await make({ kerf: 0.0002 });
    near(await volume((await parts()).map((g) => g.id)), expectedVolume(cases[0][2]), 1e-9);
  });

  it("the flat parts go to the Cut plan and to a DXF", async () => {
    await make({ make: "Flat parts", across: 1 });
    const ps = await parts();
    const plan = await engine.run({ cmd: "cut_plan", ids: ps.map((g) => g.id) });
    expect(JSON.stringify(plan)).toContain("Front");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fingerbox-"));
    const file = path.join(dir, "bottom.dxf");
    const r = await engine.run({ cmd: "export_cnc", path: file, ids: [ps.find((g) => g.name === "Bottom")!.id] });
    expect(r.ok).toBe(true);
    const dxf = fs.readFileSync(file, "utf8");
    expect(dxf).toContain("OUTLINE");
    expect(dxf).toContain("INSIDE"); // the slots the divider's fingers go through
  }, 60000);

  /** make a box with a spy on the commands sent to the engine */
  const spied = async (o: object) => {
    await engine.run({ cmd: "new" });
    const sent: { cmd: string; name?: string; data?: string }[] = [];
    const spy = { ...engine, run: (c: { cmd: string }) => (sent.push(c), engine.run(c)) } as Engine;
    const p = loadPlugin("fingerbox", spy);
    await p.commands["box"](p.ctx([a(o)]));
    return { p, sent };
  };
  const materialOf = async () => Object.fromEntries(((await engine.run({ cmd: "parts" })).parts as { name: string; material: string }[]).map((x) => [x.name, x.material]));

  it("woods carry a grain picture, acrylic, MDF and cardboard do not", async () => {
    for (const [material, grain] of [["Birch plywood", true], ["Oak", true], ["Walnut", true], ["MDF", false], ["Black acrylic", false], ["White acrylic", false], ["Cardboard", false]] as const) {
      const { p, sent } = await spied({ material, make: "Both" });
      expect(p.toasts.at(-1), material).toMatch(/^Made /);
      const textures = sent.filter((c) => c.cmd === "texture");
      if (grain) {
        expect(textures.length, material).toBeGreaterThan(0);
        for (const t of textures) expect(t.data, material).toMatch(/^data:image\/png;base64,/);
        // the faces are painted with that material
        expect(Object.values(await materialOf()).every((m) => /^Box (birch plywood|oak|walnut)/.test(m)), material).toBe(true);
      } else expect(textures.length, material).toBe(0);
    }
  }, 120000);

  it("a second wood goes on the left and right walls and the dividers along; each part keeps its true material", async () => {
    await make({ second: "Walnut", across: 1, along: 1 });
    expect(await materialOf()).toEqual({
      Bottom: "Box birch plywood", Front: "Box birch plywood", Back: "Box birch plywood", Lid: "Box birch plywood", "Divider across 1": "Box birch plywood",
      Left: "Box walnut", Right: "Box walnut", "Divider along 1": "Box walnut",
    });
    await make({ second: "Black acrylic", make: "Flat parts" });
    const m = await materialOf();
    expect(m.Left).toBe("Box black acrylic");
    expect(m.Front).toBe("Box birch plywood");
    await make({ across: 1 });
    expect(new Set(Object.values(await materialOf()))).toEqual(new Set(["Box birch plywood"]));
    const bad = await make({ second: "Teak" });
    expect(bad.toasts.at(-1)).toMatch(/Pick a second wood/);
    expect((await engine.run({ cmd: "info" })).faces).toBe(0);
  }, 60000);

  it("the whole run is one undo step", async () => {
    await engine.run({ cmd: "new" });
    await engine.run({ cmd: "begin_batch" });
    const p = loadPlugin("fingerbox", engine);
    await p.commands["box"](p.ctx([a({ second: "Walnut", make: "Both", across: 1 })]));
    await engine.run({ cmd: "end_batch" });
    expect(p.toasts.at(-1)).toMatch(/^Made /);
    expect((await engine.run({ cmd: "info" })).faces).toBeGreaterThan(100);
    await engine.run({ cmd: "undo" });
    const info = await engine.run({ cmd: "info" });
    expect(info.faces).toBe(0);
    expect(info.groups.length).toBe(0);
  }, 60000);


  it("refuses bad input with a clear message and leaves the model alone", async () => {
    const bad: [object, RegExp][] = [
      [{ thickness: 0.05 }, /sheet thickness must be between/],
      [{ thickness: NaN }, /thickness is not a number/],
      [{ finger: 0.0015 }, /finger width must be between/],
      [{ finger: 0.002, thickness: 0.003 }, /no narrower than the sheet/],
      [{ kerf: 0.002 }, /kerf must be between/],
      [{ across: 12 }, /whole number from 0 to 9/],
      [{ across: 1.5 }, /whole number from 0 to 9/],
      [{ width: 0 }, /width must be more than zero/],
      [{ width: 0.008, depth: 0.05 }, /too short for fingers/],
      [{ height: 0.007 }, /too short for fingers/],
      [{ lid: "Sliding lid", thickness: 0.0015, finger: 0.003 }, /needs sheet at least 2 mm/],
      [{ across: 9, depth: 0.05 }, /not room for that many dividers across/],
      [{ height: 0.014, across: 1 }, /too low inside for dividers/],
    ];
    for (const [o, re] of bad) {
      const p = await make(o);
      expect(p.toasts.at(-1), JSON.stringify(o)).toMatch(re);
      expect((await engine.run({ cmd: "info" })).faces, JSON.stringify(o)).toBe(0);
    }
  }, 60000);
  it("keeps to the sizes the form shows, and to a number of fingers it can make quickly", async () => {
    for (const [o, re] of [
      [{ width: 2.5 }, /width can be at most 2 m/],
      [{ depth: 20 }, /depth can be at most 2 m/],
      [{ height: 2000 }, /height can be at most 2 m/],
      [{ width: 2, depth: 2, height: 2, finger: 0.003 }, /about \d+ fingers, more than the 3000/],
      [{ width: 2, depth: 2, height: 2, finger: 0.008, across: 1 }, /more than the 3000/],
      [{ sizes: "Sideways" }, /Pick whether the sizes/],
      [{ make: "Everything" }, /Pick what to make/],
      [{ material: "constructor" }, /Pick a material/],
      [{ second: "__proto__" }, /Pick a second wood/],
    ] as [object, RegExp][]) {
      const p = await make(o);
      expect(p.toasts.at(-1), JSON.stringify(o)).toMatch(re);
      expect((await engine.run({ cmd: "info" })).faces, JSON.stringify(o)).toBe(0);
    }
  }, 60000);

  it("makes the biggest box it allows in a reasonable time", async () => {
    const t0 = Date.now();
    const p = await make({ width: 2, depth: 2, height: 2, finger: 0.009 });
    expect(p.toasts.at(-1)).toMatch(/^Made /);
    expect(Date.now() - t0).toBeLessThan(45000); // (the host stops a plugin after 60 s)
  }, 90000);
});
