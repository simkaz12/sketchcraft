// Finger-joint boxes for laser cutters and CNC routers.
//
// "Finger-joint box…" makes a box from flat sheet: bottom, four walls, an optional lid and dividers, all joined by
// fingers that fit exactly. It can make the box put together (one group per part), the parts laid flat for cutting, or both.
// The flat parts are plain solids, so the Cut plan, Export CNC (one DXF per part) and the drawing exports can use them.
//
// How the fingers are worked out. Every part is a flat plate (a box of sheet thickness t). Where two plates cross
// (along an edge of the box) the strip they share is cut into an odd number of equal cells, and the cells are given to the
// two parts in turn, so one part has a finger where the other has a gap. The two end cells go to the walls, so the corners
// are always filled. Each cell is "claimed" by one part, and every other part is cut out of it. The 2D shape of a part is
// the plate minus those cuts. Nothing is cut twice and nothing is left unclaimed, so the parts fit with no overlap and no
// gap. A kerf (the width the laser or bit removes) moves the cut paths of the flat parts outward by half a kerf.
//
// Axes: x is the width (red), y the depth (green), z the height (blue). The box stands on the ground at the origin.

const GAP_EPS = 1e-9;
const BATCH = 6000;
const MIN_T = 0.0005;
const MAX_T = 0.025;
const MAX_FINGERS = 3000; // all fingers of a box, dividers counted; a 2 m box with 2 mm fingers would need far more
const PLAY = 0.0003; // the play a sliding lid has in its grooves, in meters

// Sheet materials: [material name, color, roughness, grain seed]. A wood has a grain picture (made here, no files, no network);
// the acrylics, the MDF and the cardboard are plain colour.
const MATERIALS = {
  "Birch plywood": ["Box birch plywood", [0.86, 0.7, 0.48], 0.6, 5],
  Oak: ["Box oak", [0.72, 0.55, 0.36], 0.6, 11],
  Walnut: ["Box walnut", [0.38, 0.25, 0.16], 0.5, 9],
  MDF: ["Box MDF", [0.6, 0.47, 0.34], 0.8, 0],
  "Black acrylic": ["Box black acrylic", [0.07, 0.07, 0.08], 0.15, 0],
  "White acrylic": ["Box white acrylic", [0.93, 0.93, 0.92], 0.15, 0],
  Cardboard: ["Box cardboard", [0.72, 0.57, 0.38], 0.9, 0],
};
const SAME = "Same as the first";
// the walls that take the second wood: the left and right walls and the dividers along
const SECOND = new Set(["Left", "Right"]);

const snap = (v) => Math.round(v * 1e9) / 1e9;
const mm = (m) => `${+(m * 1000).toFixed(2)} mm`;

// ---- geometry of the claims ---------------------------------------------------------------------------------------

/** the overlap of two boxes ([x0, x1, y0, y1, z0, z1]), or null when it has no volume */
function overlap(A, B) {
  const r = [];
  for (let i = 0; i < 3; i++) {
    const lo = Math.max(A[2 * i], B[2 * i]);
    const hi = Math.min(A[2 * i + 1], B[2 * i + 1]);
    if (hi - lo <= GAP_EPS) return null;
    r.push(lo, hi);
  }
  return r;
}

/** `n` equal cells from lo to hi */
const cells = (lo, hi, n) => Array.from({ length: n }, (_, i) => [snap(lo + ((hi - lo) * i) / n), snap(lo + ((hi - lo) * (i + 1)) / n)]);

/**
 * How many fingers a side of length L takes: odd, at least 3, nearest to L / finger, and not narrower than the sheet
 * (so a corner's cube sits inside one end cell).
 */
function fingerCount(L, finger, t, what) {
  let n = 2 * Math.round((L / finger - 1) / 2) + 1;
  n = Math.max(3, n);
  while (n > 3 && L / n < t - GAP_EPS) n -= 2;
  if (L / n < t - GAP_EPS) throw new Error(`The ${what} is too short for fingers in ${mm(t)} sheet. Make it at least ${mm(3 * t)}.`);
  return n;
}

/** The parts: each a plate box and the claims on the cells where plates meet. */
function plan(o) {
  const { t } = o;
  const W = snap(o.W);
  const D = snap(o.D);
  const H = snap(o.H);
  const lid = o.lid;
  const gh = t + PLAY; // a sliding lid's groove height
  const HF = lid === "Sliding lid" ? snap(H - gh - t) : H; // the front wall's height
  const zt = lid === "Closed" ? H - t : HF; // the height the dividers reach (inside)
  const plates = [];
  const claims = [];
  const info = { fingers: {} };
  const plate = (name, box, kind, extra = {}) => {
    const b = box.map(snap);
    const ext = [b[1] - b[0], b[3] - b[2], b[5] - b[4]];
    const k = ext.indexOf(Math.min(...ext));
    plates.push({ id: plates.length, name, box: b, k, kind, ...extra });
    return plates.length - 1;
  };
  const claim = (box, owner) => claims.push({ box: box.map(snap), owner });

  const bottom = plate("Bottom", [0, W, 0, D, 0, t], "bottom");
  const front = plate("Front", [0, W, 0, t, 0, HF], "wall");
  const back = plate("Back", [0, W, D - t, D, 0, H], "wall");
  const left = plate("Left", [0, t, 0, D, 0, H], "wall", { groove: lid === "Sliding lid" ? "left" : null });
  const right = plate("Right", [W - t, W, 0, D, 0, H], "wall", { groove: lid === "Sliding lid" ? "right" : null });
  const top = lid === "Closed" ? plate("Lid", [0, W, 0, D, H - t, H], "lid") : null;

  // the walls' corners: the front and back own them (their fingers are the even cells, from the bottom up)
  const nFront = fingerCount(HF, o.finger, t, "front wall's height");
  const nBack = fingerCount(H, o.finger, t, "height");
  info.fingers.height = nBack;
  const vert = (xs, ys, zlo, zhi, n, wall, side) => {
    cells(zlo, zhi, n).forEach(([z0, z1], i) => claim([xs[0], xs[1], ys[0], ys[1], z0, z1], i % 2 === 0 ? wall : side));
  };
  vert([0, t], [0, t], 0, HF, nFront, front, left);
  vert([W - t, W], [0, t], 0, HF, nFront, front, right);
  vert([0, t], [D - t, D], 0, H, nBack, back, left);
  vert([W - t, W], [D - t, D], 0, H, nBack, back, right);

  // the front and back walls with the bottom (and the lid): along the whole width
  const nW = fingerCount(W, o.finger, t, "width");
  info.fingers.width = nW;
  const flatEdges = (zs, plateId) => {
    for (const [z0, z1] of zs) {
      cells(0, W, nW).forEach(([x0, x1], i) => {
        claim([x0, x1, 0, t, z0, z1], i % 2 === 0 ? front : plateId);
        claim([x0, x1, D - t, D, z0, z1], i % 2 === 0 ? back : plateId);
      });
    }
  };
  // the left and right walls with them: between the front and the back walls
  const nD = fingerCount(D - 2 * t, o.finger, t, "depth");
  info.fingers.depth = nD;
  const sideEdges = (z0, z1, plateId) => {
    cells(t, D - t, nD).forEach(([y0, y1], i) => {
      claim([0, t, y0, y1, z0, z1], i % 2 === 0 ? left : plateId);
      claim([W - t, W, y0, y1, z0, z1], i % 2 === 0 ? right : plateId);
    });
  };
  flatEdges([[0, t]], bottom);
  sideEdges(0, t, bottom);
  if (top !== null) {
    flatEdges([[H - t, H]], top);
    sideEdges(H - t, H, top);
  }

  // dividers
  const dividers = [];
  const kx = o.across;
  const ky = o.along;
  const hd = zt - t;
  if (kx + ky > 0) {
    if (hd < 3 * t - GAP_EPS) throw new Error(`The box is too low inside for dividers: it needs ${mm(3 * t)} between the sheets. Make it taller.`);
    if (kx && (D - 2 * t) / (kx + 1) < 2 * t) throw new Error("There is not room for that many dividers across. Use fewer.");
    if (ky && (W - 2 * t) / (ky + 1) < 2 * t) throw new Error("There is not room for that many dividers along. Use fewer.");
  }
  const cy = Array.from({ length: kx }, (_, j) => snap(t + ((D - 2 * t) * (j + 1)) / (kx + 1)));
  const cx = Array.from({ length: ky }, (_, j) => snap(t + ((W - 2 * t) * (j + 1)) / (ky + 1)));
  const zb = lid === "Closed" ? H : zt;
  const zm = snap(t + hd / 2);
  const nH = kx + ky > 0 ? fingerCount(hd, o.finger, t, "height inside") : 0;
  const nWi = kx ? fingerCount(W - 2 * t, o.finger, t, "width inside") : 0;
  const nDi = ky ? fingerCount(D - 2 * t, o.finger, t, "depth inside") : 0;
  const half = t / 2;
  const X = cy.map((c, j) => plate(`Divider across ${j + 1}`, [0, W, c - half, c + half, 0, zb], "divider", { dir: "x", c }));
  const Y = cx.map((c, j) => plate(`Divider along ${j + 1}`, [c - half, c + half, 0, D, 0, zb], "divider", { dir: "y", c }));
  dividers.push(...X, ...Y);

  // the crossings: the one along keeps the lower half, the one across the upper half
  const feet = []; // the footprints of the crossings
  for (let i = 0; i < ky; i++) for (let j = 0; j < kx; j++) feet.push({ x: [cx[i] - half, cx[i] + half], y: [cy[j] - half, cy[j] + half] });
  for (let i = 0; i < ky; i++) {
    for (let j = 0; j < kx; j++) {
      claim([cx[i] - half, cx[i] + half, cy[j] - half, cy[j] + half, 0, zm], Y[i]);
      claim([cx[i] - half, cx[i] + half, cy[j] - half, cy[j] + half, zm, zb], X[j]);
    }
  }
  /** a cell claim with the crossings' footprints taken out of it (the crossings are claimed on their own) */
  const claimTrimmed = (box, owner) => {
    let pieces = [box];
    for (const f of feet) {
      pieces = pieces.flatMap((b) => {
        if (f.x[1] <= b[0] + GAP_EPS || f.x[0] >= b[1] - GAP_EPS || f.y[1] <= b[2] + GAP_EPS || f.y[0] >= b[3] - GAP_EPS) return [b];
        const out = [];
        if (f.x[0] > b[0] + GAP_EPS) out.push([b[0], f.x[0], b[2], b[3], b[4], b[5]]);
        if (f.x[1] < b[1] - GAP_EPS) out.push([f.x[1], b[1], b[2], b[3], b[4], b[5]]);
        const x0 = Math.max(b[0], f.x[0]);
        const x1 = Math.min(b[1], f.x[1]);
        if (f.y[0] > b[2] + GAP_EPS) out.push([x0, x1, b[2], f.y[0], b[4], b[5]]);
        if (f.y[1] < b[3] - GAP_EPS) out.push([x0, x1, f.y[1], b[3], b[4], b[5]]);
        return out;
      });
    }
    for (const b of pieces) claim(b, owner);
  };
  // dividers across (they run along x): into the left and right walls, the bottom and the lid
  X.forEach((id, j) => {
    const c = cy[j];
    cells(t, zt, nH).forEach(([z0, z1], i) => {
      claim([0, t, c - half, c + half, z0, z1], i % 2 === 0 ? left : id);
      claim([W - t, W, c - half, c + half, z0, z1], i % 2 === 0 ? right : id);
    });
    const ends = [[0, t, bottom]];
    if (top !== null) ends.push([H - t, H, top]);
    for (const [z0, z1, other] of ends) {
      cells(t, W - t, nWi).forEach(([x0, x1], i) => {
        claimTrimmed([x0, x1, c - half, c + half, z0, z1], i % 2 === 0 ? other : id);
      });
    }
  });
  // dividers along (they run along y): into the front and back walls, the bottom and the lid
  Y.forEach((id, i) => {
    const c = cx[i];
    cells(t, zt, nH).forEach(([z0, z1], k) => {
      claim([c - half, c + half, 0, t, z0, z1], k % 2 === 0 ? front : id);
      claim([c - half, c + half, D - t, D, z0, z1], k % 2 === 0 ? back : id);
    });
    const ends = [[0, t, bottom]];
    if (top !== null) ends.push([H - t, H, top]);
    for (const [z0, z1, other] of ends) {
      cells(t, D - t, nDi).forEach(([y0, y1], k) => {
        claimTrimmed([c - half, c + half, y0, y1, z0, z1], k % 2 === 1 ? id : other);
      });
    }
  });
  info.fingers.heightInside = nH;
  info.fingers.widthInside = nWi;
  info.fingers.depthInside = nDi;

  // the sliding lid: it rides in a groove cut into the inside of the left and right walls
  let slide = null;
  if (lid === "Sliding lid") {
    const g = t / 2;
    const z0 = snap(HF + PLAY / 2);
    plate("Lid", [t - g, W - t + g, 0, D - t, z0, z0 + t], "lid");
    slide = { g, zLow: HF, zHigh: snap(HF + gh), yEnd: snap(D - t) };
  }
  return { plates, claims, slide, W, D, H, HF, zt, info };
}

// ---- the 2D shape of a part ----------------------------------------------------------------------------------------

/** the 2D rectangle ([a0, a1, b0, b1]) of a box in the plate's plane: a = axis k + 1, b = axis k + 2 */
function flatten(box, k) {
  const a = (k + 1) % 3;
  const b = (k + 2) % 3;
  return [box[2 * a], box[2 * a + 1], box[2 * b], box[2 * b + 1]];
}

/** The outlines of a plate: the plate minus the cells claimed by the other parts. */
function shapeOf(p, claims) {
  const base = flatten(p.box, p.k);
  const cuts = [];
  for (const c of claims) {
    if (c.owner === p.id) continue;
    const I = overlap(p.box, c.box);
    if (I) cuts.push(flatten(I, p.k));
  }
  return loopsOf(base, cuts);
}

/** Trace the edge of "a rectangle minus rectangles": one outer loop (counter-clockwise) and any holes (clockwise). */
function loopsOf(base, cuts) {
  const xs = new Set([base[0], base[1]]);
  const ys = new Set([base[2], base[3]]);
  for (const c of cuts) {
    xs.add(c[0]);
    xs.add(c[1]);
    ys.add(c[2]);
    ys.add(c[3]);
  }
  const X = [...xs].sort((a, b) => a - b);
  const Y = [...ys].sort((a, b) => a - b);
  const nx = X.length - 1;
  const ny = Y.length - 1;
  const fill = Array.from({ length: nx }, (_, i) =>
    Array.from({ length: ny }, (_, j) => {
      const cx = (X[i] + X[i + 1]) / 2;
      const cy = (Y[j] + Y[j + 1]) / 2;
      if (cx < base[0] || cx > base[1] || cy < base[2] || cy > base[3]) return false;
      return !cuts.some((c) => cx > c[0] && cx < c[1] && cy > c[2] && cy < c[3]);
    }),
  );
  const F = (i, j) => i >= 0 && i < nx && j >= 0 && j < ny && fill[i][j];
  const next = new Map();
  const add = (i0, j0, i1, j1) => {
    const key = i0 * 100000 + j0;
    if (next.has(key)) throw new Error("Two fingers touch at a corner. Change the finger width a little.");
    next.set(key, [i1, j1]);
  };
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      if (!fill[i][j]) continue;
      if (!F(i, j - 1)) add(i, j, i + 1, j);
      if (!F(i + 1, j)) add(i + 1, j, i + 1, j + 1);
      if (!F(i, j + 1)) add(i + 1, j + 1, i, j + 1);
      if (!F(i - 1, j)) add(i, j + 1, i, j);
    }
  }
  const outers = [];
  const holes = [];
  const seen = new Set();
  for (const key of next.keys()) {
    if (seen.has(key)) continue;
    const loop = [];
    let cur = key;
    while (!seen.has(cur)) {
      seen.add(cur);
      const i = Math.floor(cur / 100000);
      const j = cur % 100000;
      loop.push([X[i], Y[j]]);
      const [ni, nj] = next.get(cur);
      cur = ni * 100000 + nj;
    }
    const clean = dropStraight(loop);
    let area = 0;
    for (let i = 0; i < clean.length; i++) {
      const p = clean[i];
      const q = clean[(i + 1) % clean.length];
      area += p[0] * q[1] - q[0] * p[1];
    }
    (area > 0 ? outers : holes).push(clean);
  }
  if (outers.length !== 1) throw new Error("A part came out in pieces. Change the finger width a little.");
  return { outer: outers[0], holes };
}

/** a loop without the points that lie on a straight line */
function dropStraight(loop) {
  const n = loop.length;
  return loop.filter((p, i) => {
    const a = loop[(i + n - 1) % n];
    const b = loop[(i + 1) % n];
    return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-12;
  });
}

/** a loop moved by d away from the material (to its right as it is walked), for the laser's kerf */
function offsetLoop(loop, d) {
  const n = loop.length;
  return loop.map((p, i) => {
    const a = loop[(i + n - 1) % n];
    const b = loop[(i + 1) % n];
    const e1 = unit([p[0] - a[0], p[1] - a[1]]);
    const e2 = unit([b[0] - p[0], b[1] - p[1]]);
    const n1 = [e1[1], -e1[0]];
    const n2 = [e2[1], -e2[0]];
    const s = d / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [snap(p[0] + (n1[0] + n2[0]) * s), snap(p[1] + (n1[1] + n2[1]) * s)];
  });
}
const unit = (v) => {
  const l = Math.hypot(v[0], v[1]);
  return [v[0] / l, v[1] / l];
};

// ---- solids -------------------------------------------------------------------------------------------------------

/** a part's solid in its own frame: a, b along its face, c across its thickness (0 to t) */
function partSpec(shape, t) {
  const at = (loop, c) => loop.map((p) => [p[0], p[1], c]);
  const holes = shape.holes.map((h) => [...h].reverse()); // counter-clockwise, as the walls expect
  const rings = (loop) => [at(loop, 0), at(loop, t)];
  return {
    caps: [
      { outer: at(shape.outer, 0), holes: holes.map((h) => at(h, 0)), up: false },
      { outer: at(shape.outer, t), holes: holes.map((h) => at(h, t)), up: true },
    ],
    walls: [{ rings: rings(shape.outer) }, ...holes.map((h) => ({ rings: rings(h), hole: true }))],
  };
}

async function buildPart(run, name, spec, T, groove) {
  const g = await run({ cmd: "begin_group", name });
  try {
    await partInto(run, g.group, spec, T, groove);
  } catch (e) {
    await run({ cmd: "end_group" }).catch(() => {});
    await run({ cmd: "delete", ids: [g.group] }).catch(() => {});
    throw e;
  }
  return g.group;
}

async function partInto(run, group, spec, T, groove) {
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
    if (dot > 0 !== c.up) flip.push(c.id);
  }
  if (flip.length) await run({ cmd: "reverse", ids: flip });
  const items = [];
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
        items.push((w.hole ? [a, d, c, b] : [a, b, c, d]).map(T));
      }
    }
  }
  for (let at = 0; at < items.length; at += BATCH) {
    const r = await run({ cmd: "polygons", exact: true, items: items.slice(at, at + BATCH) });
    if (r.failed) throw new Error(`${r.failed} faces of a part could not be made`);
  }
  if (groove) {
    // a recess in the inside face: a rectangle drawn on it, pushed in
    const r = await run({ cmd: "polygon", points: groove.rect.map(T) });
    await run({ cmd: "pushpull", face: r.face, distance: -groove.depth });
  }
  await run({ cmd: "end_group" });
}

const runWith = (ctx) => async (cmd) => {
  const r = await ctx.run(cmd);
  if (!r || r.ok === false) throw new Error((r && r.error) || `${cmd.cmd} failed`);
  return r;
};

// ---- wood grain ----------------------------------------------------------------------------------------------------

/** a PNG (RGB, 8 bit) from pixels, written with stored (uncompressed) blocks so it needs no zlib */
function pngDataUrl(w, h, rgb) {
  const crcT = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcT[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const be = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const chunk = (type, data) => {
    const t = [...type].map((c) => c.charCodeAt(0));
    return [...be(data.length), ...t, ...data, ...be(crc([...t, ...data]))];
  };
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  const z = [0x78, 0x01];
  for (let i = 0; i < raw.length; i += 65535) {
    const part = raw.subarray(i, Math.min(i + 65535, raw.length));
    const last = i + 65535 >= raw.length ? 1 : 0;
    z.push(last, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255);
    for (const b of part) z.push(b);
  }
  let [a, b] = [1, 0];
  for (const v of raw) (a = (a + v) % 65521, b = (b + a) % 65521);
  z.push(...be(((b << 16) | a) >>> 0));
  const png = [137, 80, 78, 71, 13, 10, 26, 10, ...chunk("IHDR", [...be(w), ...be(h), 8, 2, 0, 0, 0]), ...chunk("IDAT", z), ...chunk("IEND", [])];
  let s = "";
  for (let i = 0; i < png.length; i += 3) {
    const [x, y, q] = [png[i], png[i + 1], png[i + 2]];
    const t = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    s += t[x >> 2] + t[((x & 3) << 4) | ((y ?? 0) >> 4)] + (i + 1 < png.length ? t[(((y ?? 0) & 15) << 2) | ((q ?? 0) >> 6)] : "=") + (i + 2 < png.length ? t[(q ?? 0) & 63] : "=");
  }
  return "data:image/png;base64," + s;
}

/** wood grain along x (along y when `up`): tinted by `base` [r, g, b]; the picture is 4:1 and tiles; `size` is its height */
function woodPicture(size, base, seed, up) {
  const [w, h] = [size * 4, size];
  const hash = (x, y) => {
    let n = (x * 374761393 + y * 668265263 + seed * 2246822519) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  // value noise that repeats every `px` cells across and `py` down
  const noise = (x, y, px, py) => {
    const [fx, fy] = [Math.floor(x), Math.floor(y)];
    const [tx, ty] = [x - fx, y - fy];
    const [sx, sy] = [tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)];
    const v = (i, j) => hash((((fx + i) % px) + px) % px, (((fy + j) % py) + py) % py);
    return v(0, 0) * (1 - sx) * (1 - sy) + v(1, 0) * sx * (1 - sy) + v(0, 1) * (1 - sx) * sy + v(1, 1) * sx * sy;
  };
  const rgb = new Uint8Array(w * h * 3);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [u, v] = [i / w, j / h];
      // u runs along the fibres, v across them
      const wob = noise(u * 2, v * 2, 2, 2) * 0.1 + noise(u * 4, v * 3, 4, 3) * 0.03;
      const fine = noise(u * 8, (v + wob) * 90, 8, 90) * 0.5 + noise(u * 16, (v + wob) * 180, 16, 180) * 0.3 + noise(u * 3, (v + wob) * 36, 3, 36) * 0.3;
      const ring = 0.5 + 0.5 * Math.sin((v + wob * 1.5) * Math.PI * 2 * 3 + noise(u * 2, v * 3, 2, 3) * 3);
      const pore = noise(u * 48, v * 150, 48, 150) > 0.86 ? 0.9 : 1;
      const t = (0.75 * fine + 0.25 * ring) * pore;
      const k = 0.8 + 0.36 * t;
      const o = (up ? i * h + j : j * w + i) * 3;
      for (let c = 0; c < 3; c++) rgb[o + c] = Math.max(0, Math.min(255, Math.round(base[c] * 255 * k)));
    }
  }
  return up ? pngDataUrl(h, w, rgb) : pngDataUrl(w, h, rgb);
}

/** which way a part's grain runs: along its length. `size` is the part's size in the model; a flat part (lid, bottom) lies across x */
function grainUp(size) {
  const flat = size[2] < 0.08 && size[0] > 0.1 && size[1] > 0.1;
  return flat ? size[0] >= size[1] : size[2] > 1.6 * Math.max(size[0], size[1]);
}

/** make a sheet material the first time it is wanted; woods get a grain picture, `up` turns it to run up and down */
async function sheetMaterial(run, key, up, made) {
  const [base, color, rough, seed] = MATERIALS[key];
  const tex = seed > 0;
  const name = tex && up ? `${base} (grain up)` : base;
  if (!made.has(name)) {
    if (tex) await run({ cmd: "texture", name, data: woodPicture(128, color, seed, up), width: up ? 0.3 : 1.2, height: up ? 1.2 : 0.3, color });
    await run({ cmd: "material", name, color, roughness: rough, metalness: 0 });
    made.add(name);
  }
  return name;
}

// ---- the command --------------------------------------------------------------------------------------------------

const LIDS = ["Closed", "Open top", "Sliding lid"];

function validate(a) {
  for (const k of ["width", "depth", "height", "thickness", "finger", "kerf", "across", "along"]) {
    if (!Number.isFinite(a[k])) throw new Error(`The ${k === "finger" ? "finger width" : k} is not a number.`);
  }
  if (!(a.thickness >= MIN_T && a.thickness <= MAX_T)) throw new Error(`The sheet thickness must be between ${mm(MIN_T)} and ${mm(MAX_T)}.`);
  if (!(a.finger >= a.thickness && a.finger >= 0.002 && a.finger <= 0.2)) throw new Error("The finger width must be between 2 mm and 200 mm, and no narrower than the sheet is thick.");
  if (!(a.kerf >= 0 && a.kerf <= 0.002 && a.kerf < 0.5 * Math.min(a.finger, a.thickness))) throw new Error("The kerf must be between 0 and 2 mm, and under half the sheet thickness and half the finger width.");
  for (const k of ["across", "along"]) {
    if (!(Number.isInteger(a[k]) && a[k] >= 0 && a[k] <= 9)) throw new Error("Dividers must be a whole number from 0 to 9.");
  }
  if (!LIDS.includes(a.lid)) throw new Error("Pick a lid.");
  if (!["Outside", "Inside"].includes(a.sizes)) throw new Error("Pick whether the sizes are outside or inside.");
  if (!["Assembled", "Flat parts", "Both"].includes(a.make)) throw new Error("Pick what to make: assembled, flat parts or both.");
  const wood = (k) => typeof k === "string" && Object.prototype.hasOwnProperty.call(MATERIALS, k);
  if (!wood(a.material)) throw new Error("Pick a material.");
  if (a.second !== SAME && !wood(a.second)) throw new Error("Pick a second wood from the list, or the same as the first.");
  for (const k of ["width", "depth", "height"]) {
    if (!(a[k] > 0)) throw new Error(`The ${k} must be more than zero.`);
    if (a[k] > 2) throw new Error(`The ${k} can be at most 2 m.`);
  }
  // the form's other limits, and the total number of fingers, so a huge box with tiny fingers is refused before it is built
  const fingers = 4 * ["width", "depth", "height"].reduce((n, k) => n + Math.round(a[k] / a.finger / 2) * 2 + 1, 0) * (1 + a.across + a.along);
  if (fingers > MAX_FINGERS) throw new Error(`That box would have about ${fingers} fingers, more than the ${MAX_FINGERS} this can make. Use wider fingers or a smaller box.`);
  if (a.lid === "Sliding lid" && a.thickness < 0.002) throw new Error("A sliding lid needs sheet at least 2 mm thick for its grooves.");
}

/** the outside size from what was asked for */
function outside(a) {
  const t = a.thickness;
  if (a.sizes === "Outside") return { W: a.width, D: a.depth, H: a.height };
  const topExtra = a.lid === "Closed" ? t : a.lid === "Open top" ? 0 : t + PLAY + t; // above the inside: lid sheet, or groove and rail
  return { W: a.width + 2 * t, D: a.depth + 2 * t, H: a.height + t + topExtra };
}

sketchcraft.command("box", async (ctx) => {
  const a = await ctx.ask({
    title: "Finger-joint box",
    text: "A box of flat sheet, joined by fingers that fit with no gaps, for a laser cutter or a router. Make it put together, laid flat to cut, or both.",
    ok: "Make it",
    fields: [
      { id: "sizes", label: "Sizes are", type: "choice", options: ["Outside", "Inside"], value: "Outside", hint: "Inside is the space for what goes in the box" },
      { id: "width", label: "Width", type: "length", value: 0.12, min: 0.01, max: 2, hint: "Left to right" },
      { id: "depth", label: "Depth", type: "length", value: 0.08, min: 0.01, max: 2, hint: "Front to back" },
      { id: "height", label: "Height", type: "length", value: 0.06, min: 0.01, max: 2 },
      { id: "thickness", label: "Sheet thickness", type: "length", value: 0.003, min: MIN_T, max: MAX_T, section: "Sheet", hint: "The material you cut, 3 mm plywood for example" },
      { id: "finger", label: "Finger width", type: "length", value: 0.009, min: 0.002, max: 0.2, hint: "About; each side gets a whole number of equal fingers, never narrower than the sheet is thick" },
      { id: "kerf", label: "Kerf", type: "length", value: 0, min: 0, max: 0.002, hint: "What the laser or bit removes. The flat parts' cut paths are moved out by half of it so the pieces come out the right size. The assembled box is not changed" },
      { id: "lid", label: "Lid", type: "choice", options: LIDS, value: "Closed", section: "Box", hint: "The sliding lid slides in grooves in the side walls, which need a CNC router" },
      { id: "across", label: "Dividers across", type: "number", value: 0, min: 0, max: 9, hint: "Parallel to the front" },
      { id: "along", label: "Dividers along", type: "number", value: 0, min: 0, max: 9, hint: "Parallel to the sides" },
      { id: "make", label: "Make", type: "choice", options: ["Assembled", "Flat parts", "Both"], value: "Assembled", section: "Output", hint: "Flat parts are laid out on the ground, ready for the Cut plan or a DXF export" },
      { id: "material", label: "Material", type: "choice", options: Object.keys(MATERIALS), value: "Birch plywood" },
      { id: "second", label: "Second wood", type: "choice", options: [SAME, ...Object.keys(MATERIALS)], value: SAME, hint: "Makes the left and right walls and the dividers along from this sheet instead, so the fingers show. Each part keeps its own material in the Cut plan" },
    ],
  });
  if (!a) return;
  const run = runWith(ctx);
  const tops = [];
  let open = false;
  try {
    validate(a);
    const t = a.thickness;
    const size = outside(a);
    const model = plan({ t, ...size, finger: a.finger, lid: a.lid, across: a.across, along: a.along });
    const shapes = model.plates.map((p) => shapeOf(p, model.claims));
    ctx.progress("Making the box…");
    const made = new Set();
    /** paint a part with its sheet: the second wood for the left and right walls and the dividers along */
    const dress = async (p, id, size) => {
      const key = a.second !== SAME && (SECOND.has(p.name) || p.name.startsWith("Divider along")) ? a.second : a.material;
      await run({ cmd: "paint", ids: [id], material: await sheetMaterial(run, key, grainUp(size), made) });
    };
    /** the groove of a sliding lid's wall, as a rectangle on the wall's inside face: a is y, b is z, c across the wall */
    const grooveOf = (p, c, flip) => {
      if (!p.groove || !model.slide) return null;
      const s = model.slide;
      const [a0, a1] = flip ? [-s.yEnd, 0] : [0, s.yEnd];
      return { rect: [[a0, s.zLow, c], [a1, s.zLow, c], [a1, s.zHigh, c], [a0, s.zHigh, c]], depth: s.g };
    };
    if (a.make !== "Flat parts") {
      const g = await run({ cmd: "begin_group", name: `Finger-joint box ${mm(size.W)} x ${mm(size.D)} x ${mm(size.H)}` });
      tops.push(g.group);
      open = true;
      for (const p of model.plates) {
        const k = p.k;
        const T = (q) => {
          const w = [0, 0, 0];
          w[(k + 1) % 3] = q[0];
          w[(k + 2) % 3] = q[1];
          w[k] = p.box[2 * k] + q[2];
          return w;
        };
        const id = await buildPart(run, p.name, partSpec(shapes[p.id], t), T, grooveOf(p, p.groove === "left" ? t : 0, false));
        await dress(p, id, [p.box[1] - p.box[0], p.box[3] - p.box[2], p.box[5] - p.box[4]]);
      }
      await run({ cmd: "end_group" });
      open = false;
    }
    if (a.make !== "Assembled") {
      const g = await run({ cmd: "begin_group", name: `Finger-joint box flat parts ${mm(size.W)} x ${mm(size.D)} x ${mm(size.H)}` });
      tops.push(g.group);
      open = true;
      const gap = Math.max(0.01, 3 * t);
      const wrap = Math.max(0.6, 1.3 * Math.max(size.W, size.D, size.H) + 0.3);
      let x = 0;
      let y = a.make === "Both" ? size.D + 0.05 : 0;
      let rowH = 0;
      for (const p of model.plates) {
        let sh = shapes[p.id];
        // the right wall is turned over so its groove is on the top, like the left one's
        const flip = p.groove === "right";
        if (flip) sh = { outer: sh.outer.map((q) => [-q[0], q[1]]).reverse(), holes: sh.holes.map((h) => h.map((q) => [-q[0], q[1]]).reverse()) };
        if (a.kerf > 0) sh = { outer: offsetLoop(sh.outer, a.kerf / 2), holes: sh.holes.map((h) => offsetLoop(h, a.kerf / 2)) };
        const xs = sh.outer.map((q) => q[0]);
        const ys = sh.outer.map((q) => q[1]);
        const w = Math.max(...xs) - Math.min(...xs);
        const h = Math.max(...ys) - Math.min(...ys);
        if (x > 0 && x + w > wrap) {
          x = 0;
          y += rowH + gap;
          rowH = 0;
        }
        const dx = x - Math.min(...xs);
        const dy = y - Math.min(...ys);
        const id = await buildPart(run, p.name, partSpec(sh, t), (q) => [q[0] + dx, q[1] + dy, q[2]], grooveOf(p, t, flip));
        await dress(p, id, [w, h, t]);
        x += w + gap;
        rowH = Math.max(rowH, h);
      }
      await run({ cmd: "end_group" });
      open = false;
    }
    ctx.select({ groups: tops });
    const rows = [];
    const sizes = model.plates.map((p, i) => {
      const L = shapes[i].outer;
      const xs = L.map((q) => q[0]);
      const ys = L.map((q) => q[1]);
      return [p.name, `${mm(Math.max(...xs) - Math.min(...xs))} x ${mm(Math.max(...ys) - Math.min(...ys))}`];
    });
    const inside = { W: size.W - 2 * t, D: size.D - 2 * t };
    rows.push(["Outside", `${mm(size.W)} x ${mm(size.D)} x ${mm(size.H)}`]);
    rows.push(["Inside", `${mm(inside.W)} x ${mm(inside.D)} x ${mm(model.zt - t)}${a.lid === "Closed" ? "" : a.lid === "Open top" ? " (open)" : " (to the lid)"}`]);
    const f = model.info.fingers;
    rows.push(["Fingers, up the corners", `${f.height} of ${mm(model.H / f.height)}`]);
    rows.push(["Fingers, along the width", `${f.width} of ${mm(size.W / f.width)}`]);
    rows.push(["Fingers, along the depth", `${f.depth} of ${mm((size.D - 2 * t) / f.depth)}`]);
    rows.push(...sizes);
    if (a.make !== "Assembled") rows.push(["Flat parts", a.kerf > 0 ? `cut paths moved out by ${mm(a.kerf / 2)}` : "no kerf"]);
    ctx.show({
      title: "Finger-joint box",
      text:
        (a.make === "Assembled" ? "" : "The flat parts are solids you can send to the Cut plan or export as DXF. ") +
        (a.make === "Both" ? "Both are in the model, so leave one out of the Cut plan. " : "") +
        (a.lid === "Sliding lid" ? "The lid slides in from the front; its grooves are pockets for a CNC router." : ""),
      table: { columns: ["", "Value"], rows },
    });
    ctx.toast(`Made ${a.lid === "Closed" ? "a closed" : a.lid === "Open top" ? "an open" : "a sliding lid"} finger-joint box with ${model.plates.length} parts.`);
  } catch (e) {
    if (open) await ctx.run({ cmd: "end_group" }).catch(() => {});
    if (tops.length) await ctx.run({ cmd: "delete", ids: tops }).catch(() => {});
    ctx.toast("Couldn't make the box: " + e.message);
  }
});
