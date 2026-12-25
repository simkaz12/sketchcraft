// Bolts, nuts and washers: metric (M3 to M24) and inch (UNC) fasteners as watertight solids.
//
// "Bolt or screw…" makes a hex, socket cap, countersunk or button head screw with a real helical thread, a light thread made
// of rings, or a smooth shank. "Nut…" and "Washer…" make the parts that go with it. "Bolt, nut and washers…" makes a
// set already assembled round a clamped thickness, and "Hole sizes…" lists the holes a size needs (clearance, tapped,
// counterbore). A 3D-print clearance opens the gap between a bolt's thread and a nut's, so printed parts turn.
//
// Sources. Metric: ISO 4017 (hex bolt), ISO 4762 (socket cap), ISO 10642 (countersunk), ISO 7380-1 (button), ISO 4032 (nut),
// ISO 7089 (washer); clearance holes ISO 273 (partly from memory). The thread is the ISO 68 profile (60 degrees, crest p/8).
// Inch (UNC): socket cap, countersunk and button heads follow ASME B18.3 and the hex nut ASME B18.2.2; hex heads and washers are
// the usual SAE / B18.2.1 nominal sizes (not confirmed in a source); clearance holes are the common drill chart's close and
// free fits (not the ASME B18.2.8 fits).
//
// A part is made in its own frame, axis along blue (z). A bolt's head underside is at z = 0 and the shank goes down; the
// part is then lifted so it stands on the ground.

const N = 24; // points round a thread
const PER_PITCH = 12; // rings of a helical thread to each pitch
const HEX_STEPS = 8; // points on each flat of a hex
const ROUND_SIDES = 48;
const MAX_TRIANGLES = 200000;
const BATCH = 6000;
const IN = 25.4;

const FINISHES = {
  Steel: ["Fastener steel", [0.62, 0.64, 0.68], 0.35, 0.9],
  Zinc: ["Fastener zinc", [0.72, 0.74, 0.76], 0.4, 0.9],
  "Black oxide": ["Fastener black", [0.16, 0.16, 0.18], 0.45, 0.6],
  Brass: ["Fastener brass", [0.78, 0.63, 0.28], 0.3, 0.9],
  "White nylon": ["Fastener nylon", [0.93, 0.92, 0.88], 0.55, 0],
  "Orange plastic": ["Fastener plastic", [0.95, 0.5, 0.15], 0.5, 0],
};
const HEADS = ["Hex", "Socket cap", "Countersunk", "Button"];
const THREADS = ["Real thread (helical)", "Simple (rings)", "None (smooth)"];
const LENGTHS = [6, 8, 10, 12, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 180, 200];

// ---- the sizes ----------------------------------------------------------------------------------------------------
// Millimeters. Metric: d, p (coarse pitch), hex [across flats s, head height k], nut thickness m, socket cap [dk, k, s, t],
// countersunk [dk, k, s, t], button [dk, k, s, dL (the flat on top)], washer [hole, outside, thickness], clearance holes
// [close, normal, loose], tap drill.
const METRIC = {
  M3: { d: 3, p: 0.5, hex: [5.5, 2], nut: 2.4, cap: [5.5, 3, 2.5, 1.3], csk: [6.72, 1.86, 2, 1.1], btn: [5.7, 1.65, 2, 2.6], wash: [3.2, 7, 0.5], clr: [3.2, 3.4, 3.6] },
  M4: { d: 4, p: 0.7, hex: [7, 2.8], nut: 3.2, cap: [7, 4, 3, 2], csk: [8.96, 2.48, 2.5, 1.5], btn: [7.6, 2.2, 2.5, 3.8], wash: [4.3, 9, 0.8], clr: [4.3, 4.5, 4.8] },
  M5: { d: 5, p: 0.8, hex: [8, 3.5], nut: 4.7, cap: [8.5, 5, 4, 2.5], csk: [11.2, 3.1, 3, 1.9], btn: [9.5, 2.75, 3, 5], wash: [5.3, 10, 1], clr: [5.3, 5.5, 5.8] },
  M6: { d: 6, p: 1, hex: [10, 4], nut: 5.2, cap: [10, 6, 5, 3], csk: [13.44, 3.72, 4, 2.2], btn: [10.5, 3.3, 4, 6], wash: [6.4, 12, 1.6], clr: [6.4, 6.6, 7] },
  M8: { d: 8, p: 1.25, hex: [13, 5.3], nut: 6.8, cap: [13, 8, 6, 4], csk: [17.92, 4.96, 5, 3], btn: [14, 4.4, 5, 7.7], wash: [8.4, 16, 1.6], clr: [8.4, 9, 10] },
  M10: { d: 10, p: 1.5, hex: [16, 6.4], nut: 8.4, cap: [16, 10, 8, 5], csk: [22.4, 6.2, 6, 3.6], btn: [17.5, 5.5, 6, 10], wash: [10.5, 20, 2], clr: [10.5, 11, 12] },
  M12: { d: 12, p: 1.75, hex: [18, 7.5], nut: 10.8, cap: [18, 12, 10, 6], csk: [26.88, 7.44, 8, 4.3], btn: [21, 6.6, 8, 12], wash: [13, 24, 2.5], clr: [13, 13.5, 14.5] },
  M16: { d: 16, p: 2, hex: [24, 10], nut: 14.8, cap: [24, 16, 14, 8], csk: [33.6, 8.8, 10, 4.8], btn: [28, 8.8, 10, 16], wash: [17, 30, 3], clr: [17, 17.5, 18.5] },
  M20: { d: 20, p: 2.5, hex: [30, 12.5], nut: 18, cap: [30, 20, 17, 10], csk: [40.32, 10.16, 12, 5.6], btn: null, wash: [21, 37, 3], clr: [21, 22, 24] },
  M24: { d: 24, p: 3, hex: [36, 15], nut: 21.5, cap: [36, 24, 19, 12], csk: null, btn: null, wash: [25, 44, 4], clr: [25, 26, 28] },
};
// Inch (UNC), converted from inches: d, threads per inch, hex [flats, height], nut thickness, cap [head diameter, height, hex key], countersunk (82 degrees),
// button, washer (narrow flat), clearance holes [close, normal], tap drill.
const inch = (x) => x * IN;
const UNC = {
  "1/4-20": { d: 0.25, tpi: 20, hex: [7 / 16, 5 / 32], nut: 7 / 32, cap: [3 / 8, 1 / 4, 3 / 16], csk: [0.531, 0.161, 5 / 32], btn: [0.437, 0.132, 5 / 32], wash: [0.281, 0.625, 0.065], clr: [0.257, 0.266], tap: 0.201 },
  "5/16-18": { d: 0.3125, tpi: 18, hex: [1 / 2, 13 / 64], nut: 17 / 64, cap: [15 / 32, 5 / 16, 1 / 4], csk: [0.656, 0.198, 3 / 16], btn: [0.547, 0.166, 3 / 16], wash: [0.344, 0.688, 0.065], clr: [0.323, 0.332], tap: 0.257 },
  "3/8-16": { d: 0.375, tpi: 16, hex: [9 / 16, 15 / 64], nut: 21 / 64, cap: [9 / 16, 3 / 8, 5 / 16], csk: [0.781, 0.234, 7 / 32], btn: [0.656, 0.199, 7 / 32], wash: [0.406, 0.812, 0.065], clr: [0.386, 0.397], tap: 0.3125 },
  "1/2-13": { d: 0.5, tpi: 13, hex: [3 / 4, 5 / 16], nut: 7 / 16, cap: [3 / 4, 1 / 2, 3 / 8], csk: [0.938, 0.251, 5 / 16], btn: [0.875, 0.265, 5 / 16], wash: [0.531, 1.062, 0.095], clr: [0.5156, 0.5312], tap: 0.4219 },
  "5/8-11": { d: 0.625, tpi: 11, hex: [15 / 16, 25 / 64], nut: 35 / 64, cap: [15 / 16, 5 / 8, 1 / 2], csk: [1.188, 0.324, 3 / 8], btn: [1.0, 0.331, 3 / 8], wash: [0.656, 1.312, 0.095], clr: [0.6406, 0.6562], tap: 0.5313 },
  "3/4-10": { d: 0.75, tpi: 10, hex: [9 / 8, 15 / 32], nut: 41 / 64, cap: [9 / 8, 3 / 4, 5 / 8], csk: [1.438, 0.396, 1 / 2], btn: null, wash: [0.812, 1.469, 0.134], clr: [0.7656, 0.7812], tap: 0.6563 },
};
const SIZE_NAMES = [...Object.keys(METRIC), ...Object.keys(UNC).map((k) => `${k} UNC`)];

/** A size's numbers in meters, whichever system it is in. */
function sizeOf(name) {
  const key = String(name).replace(/ UNC$/, "");
  const mm = 0.001;
  if (METRIC[key] && !/UNC$/.test(name)) {
    const m = METRIC[key];
    const sc = m.cap;
    return {
      name: key, metric: true, d: m.d * mm, p: m.p * mm, hex: m.hex.map((x) => x * mm), nut: m.nut * mm, nutS: m.hex[0] * mm,
      cap: { dk: sc[0] * mm, k: sc[1] * mm, s: sc[2] * mm, t: sc[3] * mm },
      csk: m.csk && { dk: m.csk[0] * mm, k: m.csk[1] * mm, s: m.csk[2] * mm, t: m.csk[3] * mm },
      btn: m.btn && { dk: m.btn[0] * mm, k: m.btn[1] * mm, s: m.btn[2] * mm, dL: m.btn[3] * mm, t: 0.52 * m.btn[2] * mm },
      wash: m.wash.map((x) => x * mm), clr: m.clr.map((x) => x * mm), tap: (m.d - m.p) * mm,
      clrNames: ["Close (fine)", "Normal (medium)", "Loose (coarse)"],
    };
  }
  const u = UNC[key];
  if (!u) return null;
  const p = IN / u.tpi;
    return {
    name: `${key} UNC`, metric: false, d: inch(u.d) * 0.001, p: p * 0.001, hex: u.hex.map((x) => inch(x) * 0.001), nut: inch(u.nut) * 0.001, nutS: inch(u.hex[0]) * 0.001,
    cap: { dk: inch(u.cap[0]) * 0.001, k: inch(u.cap[1]) * 0.001, s: inch(u.cap[2]) * 0.001, t: inch(u.cap[1]) * 0.5 * 0.001 },
    csk: { dk: inch(u.csk[0]) * 0.001, k: inch(u.csk[1]) * 0.001, s: inch(u.csk[2]) * 0.001, t: inch(u.csk[1]) * 0.4 * 0.001 },
    btn: u.btn && { dk: inch(u.btn[0]) * 0.001, k: inch(u.btn[1]) * 0.001, s: inch(u.btn[2]) * 0.001, dL: inch(u.btn[0]) * 0.55 * 0.001, t: inch(u.btn[1]) * 0.4 * 0.001 },
    wash: u.wash.map((x) => inch(x) * 0.001), clr: u.clr.map((x) => inch(x) * 0.001), tap: inch(u.tap) * 0.001,
    clrNames: ["Close fit", "Free fit"],
  };
}

const fmtMm = (m) => `${+(m * 1000).toFixed(m < 0.001 ? 3 : 2)} mm`;
const fmtIn = (m) => `${+(m / 0.0254).toFixed(4)} in`;
const lengthFormatter = (units) => (m) => (units === "ft" || units === "in" ? fmtIn(m) : fmtMm(m));

// ---- thread -------------------------------------------------------------------------------------------------------

/**
 * An ISO thread's radius at a phase (0 to 1, the crest's middle at 0): the crest is p/8 wide, the flanks are 60 degrees
 * to each other and run down to the root. `ro` is the crest radius, `ri` the root radius, `p` the pitch.
 */
function threadRadius(ro, ri, p, phase) {
  const u = Math.min(phase - Math.floor(phase), 1 - (phase - Math.floor(phase))); // 0 at the crest, .5 at the root
  const run = u - 1 / 16;
  if (run <= 0) return ro;
  const r = ro - run * p * Math.sqrt(3); // the flank falls 1.732 radially for each 1 along the axis
  return Math.max(r, ri);
}

/** What a thread of a size is made of, all in meters: `c` the print clearance (the gap between a bolt's thread and a nut's). */
function threadSpec(sz, c) {
  const half = c / 2;
  const ro0 = sz.d / 2;
  const ri0 = (sz.d - 1.2269 * sz.p) / 2;
  return { p: sz.p, ro0, ri0, rD1: (sz.d - 1.0825 * sz.p) / 2, half, ro: ro0 - half, ri: ri0 - half };
}

const angle = (i) => (2 * Math.PI * i) / N;

/**
 * The ring of a bolt's thread at height z (a list of [x, y, z]): `kind` is "real" (the helix: the phase depends on the
 * angle too), "simple" (rings: only on z) or "none". `blend` runs the thread out into a plain shank above `zEnd`.
 */
function boltRing(ts, kind, z, o = {}) {
  const pts = [];
  for (let i = 0; i < N; i++) {
    const th = angle(i);
    let r;
    if (kind === "none") r = ts.ro;
    else {
      const phase = kind === "real" ? z / ts.p - i / N : z / ts.p;
      r = threadRadius(ts.ro, ts.ri, ts.p, phase);
    }
    if (o.runOut) {
      // from `from` to `to` the radius climbs to the plain shank's
      const t = Math.min(1, Math.max(0, (z - o.runOut[0]) / (o.runOut[1] - o.runOut[0])));
      r = r + (ts.ro - r) * t;
    }
    if (o.tipAt !== undefined && z < o.tipAt + o.tipRun) {
      // a 45 degree chamfer at the tip, down to the root radius
      r = Math.min(r, ts.ri + (z - o.tipAt) * 1);
    }
    pts.push([r * Math.cos(th), r * Math.sin(th), z]);
  }
  return pts;
}

/** a nut's thread ring at z: `zShift` is where the nut's own z = 0 sits on the bolt's axis, so the two threads line up */
function nutRing(ts, kind, z, zShift = 0) {
  const pts = [];
  for (let i = 0; i < N; i++) {
    const th = angle(i);
    let r;
    if (kind === "none") r = ts.ro0 + ts.half;
    else {
      const phase = kind === "real" ? (z + zShift) / ts.p - i / N : (z + zShift) / ts.p;
      r = Math.max(threadRadius(ts.ro0, ts.ri0, ts.p, phase) + ts.half, ts.rD1);
    }
    pts.push([r * Math.cos(th), r * Math.sin(th), z]);
  }
  return pts;
}

/** heights from z0 up to z1 in steps of one Nth of the pitch (the last one lands on z1) */
function lattice(z0, z1, p) {
  const dz = p / PER_PITCH;
  const zs = [];
  for (let z = z0; z < z1 - dz * 0.2; z += dz) zs.push(z);
  zs.push(z1);
  return zs;
}

/** for the simple thread: a ring at each corner of the profile (crest ends, root ends), every pitch, from z0 up to z1 */
function simpleLevels(z0, z1, p) {
  const corners = [1 / 16, 0.4166, 0.5834, 15 / 16];
  const zs = [z0, z1];
  for (let k = Math.floor(z0 / p) - 1; k <= Math.ceil(z1 / p) + 1; k++) for (const c of corners) zs.push((k + c) * p);
  zs.sort((a, b) => a - b);
  return zs.filter((z, i) => z >= z0 - 1e-12 && z <= z1 + 1e-12 && (i === 0 || z > zs[i - 1] + 1e-9));
}

// ---- solids -------------------------------------------------------------------------------------------------------

async function solid(run, name, spec, T) {
  const g = await run({ cmd: "begin_group", name });
  try {
    return await solidInto(run, g.group, spec, T);
  } catch (e) {
    await run({ cmd: "end_group" }).catch(() => {});
    await run({ cmd: "delete", ids: [g.group] }).catch(() => {});
    throw e;
  }
}

/**
 * `spec`: `caps` ({ outer, holes, up }: a flat face with holes, points as [x, y, z]) and `walls` ({ rings: [level, ...]
 * going up, hole, tri }: strips between rings, counter-clockwise from above; `hole` faces them inward; `tri` makes
 * triangles of each strip). `T` maps the part's frame onto the model.
 */
async function solidInto(run, group, spec, T) {
  const caps = [];
  for (const c of spec.caps) {
    const o = await run({ cmd: "polygon", points: c.outer.map(T) });
    for (const h of c.holes) {
      const hole = await run({ cmd: "polygon", points: h.map(T) });
      await run({ cmd: "delete", ids: [hole.face] });
    }
    caps.push({ id: o.face, up: c.up });
  }
  const o0 = T([0, 0, 0]);
  const o1 = T([0, 0, 1]);
  const up = [o1[0] - o0[0], o1[1] - o0[1], o1[2] - o0[2]];
  const faces = (await run({ cmd: "faces", group })).faces;
  const flip = [];
  for (const c of caps) {
    const f = faces.find((q) => q.id === c.id);
    const dot = f.normal[0] * up[0] + f.normal[1] * up[1] + f.normal[2] * up[2];
    if ((dot > 0) !== c.up) flip.push(c.id);
  }
  if (flip.length) await run({ cmd: "reverse", ids: flip });
  const items = [];
  const itemSoft = [];
  for (const w of spec.walls) {
    const L = w.rings;
    const n = L[0].length;
    for (let l = 0; l + 1 < L.length; l++) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = L[l][i];
        const b = L[l][j];
        const c = L[l + 1][j];
        const d = L[l + 1][i];
        const q = w.hole ? [a, d, c, b] : [a, b, c, d];
        const before = items.length;
        if (w.tri) items.push([q[0], q[1], q[2]].map(T), [q[0], q[2], q[3]].map(T));
        else items.push(q.map(T));
        const corner = w.sharp && w.sharp[l] && (i % HEX_STEPS === 0 || i % HEX_STEPS === HEX_STEPS - 1);
        for (let k = before; k < items.length; k++) itemSoft.push(corner ? 0 : 1);
      }
    }
  }
  if (items.length > MAX_TRIANGLES) throw new Error("That part has too many faces. Use a shorter bolt, or the simple thread.");
  const softIds = [];
  for (let at = 0; at < items.length; at += BATCH) {
    const r = await run({ cmd: "polygons", exact: true, items: items.slice(at, at + BATCH) });
    if (r.failed) throw new Error(`${r.failed} faces could not be made`);
    r.faces.forEach((id, k) => itemSoft[at + k] && softIds.push(id));
  }
  // the round walls stand for curves: their edges are not drawn, the caps' outlines and a hex's corners are
  const capIds = new Set(caps.map((c) => c.id));
  if (softIds.length) await run({ cmd: "soften", ids: softIds });
  await run({ cmd: "soften", ids: [...capIds], soft: false });
  await run({ cmd: "end_group" });
  return group;
}

const lift = (ring, z) => ring.map((p) => [p[0], p[1], z]);
const circle = (r, n, z) => Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n), z]);

/** a hexagon with corners at 0, 60, ...: radius at an angle, for flats `s` apart */
const hexAt = (s, th) => {
  const k = Math.floor((((th % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 3));
  return s / 2 / Math.cos(th - (k * (Math.PI / 3) + Math.PI / 6));
};
/** the angles round a hex: HEX_STEPS to a flat, starting at a corner */
const hexAngles = Array.from({ length: 6 * HEX_STEPS }, (_, i) => (i * Math.PI) / 3 / HEX_STEPS);
/**
 * A hex's outline at z, its corners taken off by a 30 degree chamfer cone: `dist` is how far z is from the chamfered face,
 * the cone is `rc` across on the face and reaches the corners `run` further in.
 */
function hexRing(s, z, rc, run, dist) {
  const e = s / 2 / Math.cos(Math.PI / 6);
  const t = Math.min(1, Math.max(0, dist / run));
  const cone = rc + (e - rc) * t;
  return hexAngles.map((th) => {
    const r = Math.min(hexAt(s, th), cone);
    return [r * Math.cos(th), r * Math.sin(th), z];
  });
}
/** a hex socket: its corners, counter-clockwise */
const socketRing = (s, z) => Array.from({ length: 6 }, (_, i) => {
  const r = s / 2 / Math.cos(Math.PI / 6);
  return [r * Math.cos((i * Math.PI) / 3), r * Math.sin((i * Math.PI) / 3), z];
});

/** the head of a screw: the part above z = 0. Answers { walls, caps (the underhead cap needs the shank's ring), top } */
function headParts(sz, head) {
  const walls = [];
  const caps = [];
  let underside; // the head's outline at z = 0
  let k;
  if (head === "Hex") {
    const [s, hk] = sz.hex;
    k = hk;
    const rc = 0.46 * s;
    const run = (s / 2 / Math.cos(Math.PI / 6) - rc) * Math.tan(Math.PI / 6);
    const levels = [0, k - run, ...[1, 2, 3, 4].map((i) => k - run + (run * i) / 4)];
    const rings = levels.map((z) => hexRing(s, z, rc, run, k - z));
    walls.push({ rings, tri: true, sharp: rings.map((_, l) => l === 0) });
    underside = rings[0];
    caps.push({ outer: rings[rings.length - 1], holes: [], up: true });
  } else if (head === "Socket cap") {
    const { dk, k: hk } = sz.cap;
    k = hk;
    const ch = 0.06 * k;
    const R = dk / 2;
    const rings = [circle(R, ROUND_SIDES, 0), circle(R, ROUND_SIDES, k - ch), circle(R - ch, ROUND_SIDES, k)];
    walls.push({ rings });
    underside = rings[0];
    caps.push({ outer: rings[2], holes: [], up: true });
  } else if (head === "Countersunk") {
    const { dk, k: hk } = sz.csk;
    k = hk;
    const R = dk / 2;
    const rings = [circle((sz.d / 2) * 1.05, ROUND_SIDES, 0), circle(R, ROUND_SIDES, k)];
    walls.push({ rings });
    underside = rings[0];
    caps.push({ outer: rings[1], holes: [], up: true });
  } else {
    const { dk, k: hk, dL } = sz.btn;
    k = hk;
    const ke = 0.3 * k;
    const R = dk / 2;
    const rings = [circle(R, ROUND_SIDES, 0), circle(R, ROUND_SIDES, ke)];
    for (let i = 1; i <= 6; i++) {
      const a = (i / 6) * (Math.PI / 2);
      rings.push(circle(dL / 2 + (R - dL / 2) * Math.cos(a), ROUND_SIDES, ke + (k - ke) * Math.sin(a)));
    }
    walls.push({ rings, tri: false });
    underside = rings[0];
    caps.push({ outer: rings[rings.length - 1], holes: [], up: true });
  }
  // the socket (not in a hex head, which is driven by a wrench)
  if (head !== "Hex") {
    const dims = head === "Socket cap" ? sz.cap : head === "Countersunk" ? sz.csk : sz.btn;
    const top = caps[caps.length - 1];
    const topZ = top.outer[0][2];
    const t = Math.min(dims.t, k * 0.8);
    top.holes = [socketRing(dims.s, topZ)];
    walls.push({ rings: [socketRing(dims.s, topZ - t), socketRing(dims.s, topZ)], hole: true });
    caps.push({ outer: socketRing(dims.s, topZ - t), holes: [], up: true });
  }
  return { walls, caps, underside, k };
}

// ---- parts --------------------------------------------------------------------------------------------------------

/** The plan of a screw in its own frame: head underside at z = 0, the shank down to z = -L. */
function planScrew(sz, o) {
  const ts = threadSpec(sz, o.clearance);
  const L = o.length;
  const kind = o.thread === "Simple (rings)" ? "simple" : o.thread === "None (smooth)" ? "none" : "real";
  const threadLen = kind === "none" ? 0 : o.fullThread ? L : Math.min(L, 2 * sz.d + (sz.metric ? 0.006 : 0.25 * IN * 0.001));
  const zTip = -L;
  const zThreadEnd = zTip + threadLen;
  const cr = ts.ro - ts.ri;
  const levels = kind === "none" ? [zTip, zTip + cr, 0] : [];
  if (kind !== "none") {
    const zs = kind === "real" ? lattice(zTip, zThreadEnd, ts.p) : simpleLevels(zTip, zThreadEnd, ts.p);
    levels.push(...zs);
    if (zThreadEnd < -1e-9) levels.push(0);
  }
  const runStart = zThreadEnd - ts.p;
  const rings = levels.map((z) => {
    const opts = { tipAt: zTip, tipRun: ts.ro - ts.ri };
    if (zThreadEnd < -1e-9) opts.runOut = [runStart, zThreadEnd];
    if (z > zThreadEnd + 1e-9) return circle(ts.ro, N, z);
    return boltRing(ts, kind, z, opts);
  });
  const head = headParts(sz, o.head);
  const shankTop = rings[rings.length - 1];
  const caps = [...head.caps];
  caps.push({ outer: head.underside, holes: [lift(shankTop, 0)], up: false });
  caps.push({ outer: rings[0], holes: [], up: false });
  const walls = [...head.walls, { rings, tri: kind === "real" }];
  return { caps, walls, head, ts, kind, threadLen, L };
}

/** a nut in its own frame: z = 0 is its bottom face. `zShift` lines its thread up with a bolt (see nutRing). */
function planNut(sz, o) {
  const s = sz.nutS;
  const m = o.thin ? sz.nut * 0.5 : sz.nut;
  const ts = threadSpec(sz, o.clearance);
  const kind = o.thread === "Simple (rings)" ? "simple" : o.thread === "None (smooth)" ? "none" : "real";
  const rc = 0.46 * s;
  const e = s / 2 / Math.cos(Math.PI / 6);
  const run = (e - rc) * Math.tan(Math.PI / 6);
  const hexLevels = [0, ...[1, 2, 3, 4].map((i) => (run * i) / 4), m - run, ...[1, 2, 3, 4].map((i) => m - run + (run * i) / 4)];
  const sorted = hexLevels.filter((z, i, a) => i === 0 || z > a[i - 1] + 1e-9);
  const hexRings = sorted.map((z) => hexRing(s, z, rc, run, Math.min(z, m - z)));
  const zs = kind === "none" ? [0, m] : kind === "real" ? lattice(0, m, ts.p) : simpleLevels(0, m, ts.p);
  const cav = zs.map((z) => nutRing(ts, kind, z, o.zShift || 0));
  const caps = [
    { outer: hexRings[0], holes: [cav[0]], up: false },
    { outer: hexRings[hexRings.length - 1], holes: [cav[cav.length - 1]], up: true },
  ];
  const walls = [{ rings: hexRings, tri: true, sharp: sorted.map((z) => z >= run - 1e-9 && z < m - run - 1e-9) }, { rings: cav, hole: true, tri: kind === "real" }];
  return { caps, walls, m };
}

function planWasher(sz, o) {
  const [d1, d2, h] = sz.wash;
  const inner = circle(d1 / 2 + (o.clearance || 0) / 2, ROUND_SIDES, 0);
  const outer = circle(d2 / 2, ROUND_SIDES, 0);
  return {
    caps: [
      { outer: lift(outer, 0), holes: [lift(inner, 0)], up: false },
      { outer: lift(outer, h), holes: [lift(inner, h)], up: true },
    ],
    walls: [{ rings: [lift(outer, 0), lift(outer, h)] }, { rings: [lift(inner, 0), lift(inner, h)], hole: true }],
    h,
  };
}

// ---- making -------------------------------------------------------------------------------------------------------

const runWith = (ctx) => async (cmd) => {
  const r = await ctx.run(cmd);
  if (!r || r.ok === false) throw new Error((r && r.error) || `${cmd.cmd} failed`);
  return r;
};

function paintKit(run, finish) {
  const made = new Set();
  return async (ids) => {
    const f = FINISHES[finish] || FINISHES.Steel;
    if (!made.has(f[0])) {
      await run({ cmd: "material", name: f[0], color: f[1], roughness: f[2], metalness: f[3] });
      made.add(f[0]);
    }
    await run({ cmd: "paint", ids, material: f[0] });
  };
}

/** a frame that moves a part by `by` (meters) */
const moved = (by) => (p) => [p[0] + by[0], p[1] + by[1], p[2] + by[2]];

function checkClearance(c) {
  if (!(c >= 0 && c <= 0.002)) throw new Error("The print clearance must be between 0 and 2 mm.");
}

function lengthLabel(sz, L) {
  return sz.metric ? `${+(L * 1000).toFixed(2)}` : `${+(L / 0.0254).toFixed(3)}`;
}

function screwName(sz, o) {
  const head = { Hex: "Hex bolt", "Socket cap": "Socket cap screw", Countersunk: "Countersunk screw", Button: "Button head screw" }[o.head];
  return `${head} ${sz.name} x ${lengthLabel(sz, o.length)}${sz.metric ? "" : " in"}`;
}

function validateScrew(sz, o) {
  const head = o.head;
  if (head === "Countersunk" && !sz.csk) throw new Error(`There is no countersunk screw in ${sz.name}. They go from M3 to M20.`);
  if (head === "Button" && !sz.btn) throw new Error(`There is no button head screw in ${sz.name}. They go up to M16 (5/8 in).`);
  if (!(o.length >= sz.p * 3)) throw new Error("The length is too short for the thread. Make it at least three pitches.");
  if (!(o.length <= 0.5)) throw new Error("The longest screw this makes is 500 mm.");
  checkClearance(o.clearance);
  if (!(o.clearance < sz.p * 0.8)) throw new Error("That clearance is too big for this thread's pitch. Use a smaller one.");
}

async function makeScrew(ctx, sz, o, at = [0, 0, 0], run = runWith(ctx)) {
  validateScrew(sz, o);
  const plan = planScrew(sz, o);
  // the head underside goes on `at`, with the shank below it: lifted so the tip stands on the ground
  const T = moved([at[0], at[1], at[2] + o.length]);
  const id = await solid(run, o.name || screwName(sz, o), plan, T);
  return { id, plan };
}

function guardNumber(a) {
  for (const [k, v] of Object.entries(a)) if (typeof v === "number" && !Number.isFinite(v)) throw new Error(`${k} is not a number.`);
}

/** the table of what a screw (or any size) is */
function sizeRows(sz, fmt) {
  const rows = [["Thread", sz.metric ? `${sz.name}, pitch ${+(sz.p * 1000).toFixed(3)} mm` : `${sz.name}, ${+(0.0254 / sz.p).toFixed(0)} threads per inch`]];
  rows.push(["Major diameter", fmt(sz.d)], ["Minor diameter (bolt root)", fmt(sz.d - 1.2269 * sz.p)]);
  rows.push([`Tapped hole (drill)`, fmt(sz.tap)]);
  sz.clr.forEach((c, i) => rows.push([`Clearance hole: ${sz.clrNames[i].toLowerCase()}`, fmt(c)]));
  return rows;
}

const sizeFieldDef = (value, section) => ({ id: "size", label: "Size", type: "choice", options: SIZE_NAMES, value: value || "M6", section, hint: "M3 to M24, or inch (UNC) 1/4 to 3/4" });
const finishField = () => ({ id: "finish", label: "Material", type: "choice", options: Object.keys(FINISHES), value: "Steel" });
const clearanceField = () => ({ id: "clearance", label: "3D-print clearance", type: "length", value: 0, min: 0, max: 0.002, hint: "The gap left between a bolt's thread and a nut's, so printed parts turn. 0 is the exact size. 0.3 mm suits most printers" });
const threadField = () => ({ id: "thread", label: "Thread", type: "choice", options: THREADS, value: THREADS[0], hint: "The simple thread is made of rings: light, and looks like a thread" });

/**
 * Ask a form and check the answers against the form's own fields, so a wrong kind of answer never reaches the plugin's code:
 * a choice must be one of its options (otherwise it says so and stops, as if cancelled); a number given as anything but a number or text, a text
 * or a tick box of the wrong kind falls back to its starting value; a missing answer takes the starting value too.
 */
async function askForm(ctx, form) {
  const got = await ctx.ask(form);
  if (!got || typeof got !== "object") return null;
  const out = { ...got };
  for (const f of form.fields || []) {
    const v = got[f.id];
    const start = f.value;
    if (v === undefined) out[f.id] = start;
    else if (f.type === "choice") {
      if (typeof v !== "string" || !f.options.includes(v)) {
        ctx.toast(`"${f.label || f.id}" must be one of the choices in the list.`);
        return null;
      }
    } else if (f.type === "text") out[f.id] = typeof v === "string" ? v.slice(0, 200) : typeof start === "string" ? start : "";
    else if (f.type === "check") out[f.id] = typeof v === "boolean" ? v : !!start;
    else if (f.type === "length" || f.type === "number") {
      if (typeof v !== "number" && typeof v !== "string") out[f.id] = start;
    }
  }
  return out;
}

sketchcraft.command("bolt", async (ctx) => {
  const a = await askForm(ctx, {
    title: "Bolt or screw",
    text: "A screw with a hex, socket cap, countersunk or button head. Its length is under the head (a countersunk screw's includes the head).",
    ok: "Make it",
    fields: [
      sizeFieldDef(),
      { id: "head", label: "Head", type: "choice", options: HEADS, value: "Hex" },
      { id: "length", label: "Length", type: "length", value: 0.02, min: 0.003, max: 0.5, hint: "Standard lengths run 6, 8, 10, 12, 16, 20, 25, 30 … mm" },
      threadField(),
      { id: "full", label: "Thread all the way", type: "check", value: true, hint: "Off leaves a plain shank under the head" },
      clearanceField(),
      finishField(),
    ],
  });
  if (!a) return;
  try {
    guardNumber(a);
    const sz = sizeOf(a.size);
    const o = { head: a.head, length: a.length, thread: a.thread, fullThread: a.full, clearance: a.clearance };
    const run = runWith(ctx);
    ctx.progress("Making the screw…");
    const { id, plan } = await makeScrew(ctx, sz, o, [0, 0, 0], run);
    await paintKit(run, a.finish)([id]);
    ctx.select({ groups: [id] });
    const fmt = lengthFormatter(ctx.units);
    const rows = [["Head", a.head], ...headRows(sz, a.head, fmt), ["Length", fmt(a.length)], ["Thread length", plan.kind === "none" ? "none" : fmt(plan.threadLen)], ...sizeRows(sz, fmt)];
    if (a.clearance > 0) rows.push(["Print clearance", fmt(a.clearance)]);
    ctx.show({ title: screwName(sz, o), text: "Made as one solid. A nut of the same size and clearance turns on it.", table: { columns: ["", "Value"], rows } });
    ctx.toast(`Made a ${screwName(sz, o).replace(/^./, (c) => c.toLowerCase())}.`);
  } catch (e) {
    ctx.toast("Couldn't make the screw: " + e.message);
  }
});

function headRows(sz, head, fmt) {
  if (head === "Hex") return [["Across flats", fmt(sz.hex[0])], ["Head height", fmt(sz.hex[1])]];
  const h = head === "Socket cap" ? sz.cap : head === "Countersunk" ? sz.csk : sz.btn;
  return [["Head diameter", fmt(h.dk)], ["Head height", fmt(h.k)], ["Socket (hex key)", fmt(h.s)]];
}

sketchcraft.command("nut", async (ctx) => {
  const a = await askForm(ctx, {
    title: "Nut",
    text: "A hex nut with its thread. It is made to turn on a bolt of the same size, thread and clearance.",
    ok: "Make it",
    fields: [sizeFieldDef(), { id: "kind", label: "Kind", type: "choice", options: ["Hex nut", "Thin (jam) nut"], value: "Hex nut" }, threadField(), clearanceField(), finishField()],
  });
  if (!a) return;
  try {
    guardNumber(a);
    const sz = sizeOf(a.size);
    checkClearance(a.clearance);
    if (!(a.clearance < sz.p * 0.8)) throw new Error("That clearance is too big for this thread's pitch. Use a smaller one.");
    const plan = planNut(sz, { thread: a.thread, clearance: a.clearance, thin: a.kind !== "Hex nut" });
    const run = runWith(ctx);
    const id = await solid(run, `${a.kind === "Hex nut" ? "Hex nut" : "Jam nut"} ${sz.name}`, plan, (p) => p);
    await paintKit(run, a.finish)([id]);
    ctx.select({ groups: [id] });
    const fmt = lengthFormatter(ctx.units);
    ctx.show({ title: `${a.kind} ${sz.name}`, text: "Made as one solid.", table: { columns: ["", "Value"], rows: [["Across flats", fmt(sz.nutS)], ["Thickness", fmt(plan.m)], ...sizeRows(sz, fmt)] } });
    ctx.toast(`Made a ${a.kind.toLowerCase()} ${sz.name}.`);
  } catch (e) {
    ctx.toast("Couldn't make the nut: " + e.message);
  }
});

sketchcraft.command("washer", async (ctx) => {
  const a = await askForm(ctx, {
    title: "Washer",
    text: "A flat washer for a bolt of this size.",
    ok: "Make it",
    fields: [sizeFieldDef(), clearanceField(), finishField()],
  });
  if (!a) return;
  try {
    guardNumber(a);
    const sz = sizeOf(a.size);
    checkClearance(a.clearance);
    const plan = planWasher(sz, { clearance: a.clearance });
    const run = runWith(ctx);
    const id = await solid(run, `Washer ${sz.name}`, plan, (p) => p);
    await paintKit(run, a.finish)([id]);
    ctx.select({ groups: [id] });
    const fmt = lengthFormatter(ctx.units);
    ctx.show({ title: `Washer ${sz.name}`, text: "Made as one solid.", table: { columns: ["", "Value"], rows: [["Hole", fmt(sz.wash[0])], ["Outside diameter", fmt(sz.wash[1])], ["Thickness", fmt(sz.wash[2])]] } });
    ctx.toast(`Made a washer ${sz.name}.`);
  } catch (e) {
    ctx.toast("Couldn't make the washer: " + e.message);
  }
});

sketchcraft.command("bolt-set", async (ctx) => {
  const a = await askForm(ctx, {
    title: "Bolt, nut and washers",
    text: "A bolt with its washers and nut, put together round the thickness it clamps. The bolt is the next standard length that reaches.",
    ok: "Make the set",
    fields: [
      sizeFieldDef(),
      { id: "head", label: "Head", type: "choice", options: HEADS.filter((h) => h !== "Countersunk"), value: "Hex" },
      { id: "grip", label: "Thickness it clamps", type: "length", value: 0.015, min: 0.001, max: 0.3, hint: "Everything the bolt goes through, added up" },
      { id: "washers", label: "Washers under the head and the nut", type: "check", value: true },
      threadField(),
      clearanceField(),
      finishField(),
    ],
  });
  if (!a) return;
  try {
    guardNumber(a);
    const sz = sizeOf(a.size);
    const o = { head: a.head, thread: a.thread, fullThread: false, clearance: a.clearance };
    const w = a.washers ? sz.wash[2] : 0;
    const m = sz.nut;
    const need = 2 * w + a.grip + m + 2 * sz.p; // two threads show past the nut
    const std = LENGTHS.map((x) => x * 0.001).find((x) => x >= need - 1e-9);
    const length = sz.metric ? std : Math.ceil(need / 0.0254 / 0.25 - 1e-9) * 0.25 * 0.0254; // inch bolts go up in quarters
    if (!length) throw new Error("That is too thick for a standard bolt. Use a smaller thickness.");
    o.length = length;
    validateScrew(sz, o);
    const run = runWith(ctx);
    ctx.progress("Making the set…");
    const outer = await run({ cmd: "begin_group", name: `${sz.name} bolt set` });
    const ids = [];
    try {
      // the bolt stands tip down on z = 0; its head underside is at z = length
      const { id } = await makeScrew(ctx, sz, o, [0, 0, 0], run);
      ids.push(id);
      const top = length;
      if (a.washers) ids.push(await solid(run, `Washer ${sz.name}`, planWasher(sz, { clearance: a.clearance }), moved([0, 0, top - w])));
      const nutTop = top - w - a.grip - w;
      const nutBottom = nutTop - m;
      // the nut's thread meets the bolt's: its z = 0 is at nutBottom, which is -(length - nutBottom) in the bolt's own frame
      const nutPlan = planNut(sz, { thread: a.thread, clearance: a.clearance, zShift: nutBottom - length });
      ids.push(await solid(run, `Hex nut ${sz.name}`, nutPlan, moved([0, 0, nutBottom])));
      if (a.washers) ids.push(await solid(run, `Washer ${sz.name}`, planWasher(sz, { clearance: a.clearance }), moved([0, 0, nutTop])));
    } catch (e) {
      await run({ cmd: "end_group" }).catch(() => {});
      await run({ cmd: "delete", ids: [outer.group] }).catch(() => {});
      throw e;
    }
    await run({ cmd: "end_group" });
    await paintKit(run, a.finish)(ids);
    ctx.select({ groups: [outer.group] });
    const fmt = lengthFormatter(ctx.units);
    ctx.show({
      title: `${sz.name} bolt set`,
      text: "The bolt, washers and nut are separate solids in one group. The nut's thread is lined up with the bolt's.",
      table: { columns: ["", "Value"], rows: [["Bolt", `${screwName(sz, o)}`], ["Clamps", fmt(a.grip)], ["Thread showing past the nut", fmt(nutBottom_(length, w, a.grip, m))], ...sizeRows(sz, fmt)] },
    });
    ctx.toast(`Made a ${sz.name} bolt set.`);
  } catch (e) {
    ctx.toast("Couldn't make the set: " + e.message);
  }
});

const nutBottom_ = (length, w, grip, m) => length - 2 * w - grip - m;

sketchcraft.command("hole-sizes", async (ctx) => {
  const a = await askForm(ctx, { title: "Hole sizes", text: "The holes a size needs, to look up.", ok: "Show", fields: [sizeFieldDef()] });
  if (!a) return;
  const sz = sizeOf(a.size);
  const fmt = lengthFormatter(ctx.units);
  const rows = sizeRows(sz, fmt);
  rows.push(["Countersink for a flat head", sz.csk ? `${fmt(sz.csk.dk)} across, 90 degrees (82 degrees for inch)` : "none"]);
  rows.push(["Counterbore for a socket cap", `${fmt(sz.cap.dk + 0.001)} across, ${fmt(sz.cap.k + 0.0005)} deep`]);
  rows.push(["Washer seat", `${fmt(sz.wash[1])} across`]);
  rows.push(["Nut trap (hex pocket)", `${fmt(sz.nutS + 0.0004)} across flats, ${fmt(sz.nut)} deep`]);
  ctx.show({ title: `Holes for ${sz.name}`, text: "A tapped hole is drilled to the size shown, then tapped. For 3D prints add the print clearance to a clearance hole. For parts that matter, check the maker's data.", table: { columns: ["", "Value"], rows } });
});
