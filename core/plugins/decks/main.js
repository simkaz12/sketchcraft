// Decks: a deck from a size or a face you picked, with the framing under it.
//
// "Deck: build…" asks for the size (or uses the flat, level face you picked: the deck fills the smallest rectangle round
// it), how high the walking surface is above the ground, the boards (size, gap, which way they run, an optional
// picture-frame border), the joists, the beam, posts and footings, stairs down to the ground, and a railing with
// balusters or cable. Every part is its own named group or a component, named by what it is and its lumber size
// ("Joist 2×8", "Deck board 5/4×6"), so Quantities and Cut list count them. The deck is one group, one Undo.
//
// The framing is a DRAWING AID. It is not an engineered design: spans, post and footing sizes, fixings and guards
// depend on your local building code. Check them with your building department before you build.

// ---- the build kit: shapes as closed shells of outward faces, made as groups, or as one component placed many times ----

const IN = 0.0254;

/** a lengths formatter for messages: 1.2 m, 1200 mm, or 3' 11 1/4" */
const lengthFormatter = (units) => (m) => {
  if (units === "ft" || units === "in") {
    const i = Math.round((m / IN) * 8) / 8;
    return `${Math.floor(i / 12)}' ${+(i % 12).toFixed(3)}"`;
  }
  return units === "m" ? `${+m.toFixed(3)} m` : `${Math.round(m * 1000)} mm`;
};

/** the six outward faces of a box from corner a to corner b (any order) */
function boxFaces(a, b) {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  const [z0, z1] = [Math.min(a[2], b[2]), Math.max(a[2], b[2])];
  return [
    [[x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]],
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
    [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]],
  ];
}

/** turn a closed shell inside out if its faces look in (signed volume < 0), so a mirrored or reversed build still points out */
function outward(faces) {
  let v = 0;
  for (const f of faces) for (let i = 1; i < f.length - 1; i++) {
    const [p, q, r] = [f[0], f[i], f[i + 1]];
    v += p[0] * (q[1] * r[2] - q[2] * r[1]) - p[1] * (q[0] * r[2] - q[2] * r[0]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
  }
  return v < 0 ? faces.map((f) => [...f].reverse()) : faces;
}

/** a loop of [u, v] points swept from w0 to w1; `at(u, v, w)` puts a point in the model */
function prismFaces(loop, w0, w1, at) {
  const n = loop.length;
  const lo = loop.map(([u, v]) => at(u, v, w0));
  const hi = loop.map(([u, v]) => at(u, v, w1));
  const faces = [[...lo].reverse(), hi];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    faces.push([lo[i], lo[j], hi[j], hi[i]]);
  }
  return outward(faces);
}

/** a round post along z: `sides`-sided prism of radius r from z0 to z1 at (x, y) */
function roundFaces(x, y, r, z0, z1, sides = 12) {
  const loop = Array.from({ length: sides }, (_, i) => [x + r * Math.cos((i / sides) * Math.PI * 2), y + r * Math.sin((i / sides) * Math.PI * 2)]);
  return prismFaces(loop, z0, z1, (u, v, w) => [u, v, w]);
}

/** a thin rod between two points (a cable, a wire) */
function rodFaces(p, q, r, sides = 6) {
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const len = Math.hypot(...d);
  const w = d.map((x) => x / len);
  const h = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u0 = [w[1] * h[2] - w[2] * h[1], w[2] * h[0] - w[0] * h[2], w[0] * h[1] - w[1] * h[0]];
  const ul = Math.hypot(...u0);
  const u = u0.map((x) => x / ul);
  const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  const ring = (c) => Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2;
    return [0, 1, 2].map((k) => c[k] + r * (Math.cos(a) * u[k] + Math.sin(a) * v[k]));
  });
  const lo = ring(p);
  const hi = ring(q);
  const faces = [[...lo].reverse(), hi];
  for (let i = 0; i < sides; i++) faces.push([lo[i], lo[(i + 1) % sides], hi[(i + 1) % sides], hi[i]]);
  return outward(faces);
}

/** Sutherland-Hodgman: a polygon cut to the rectangle [p0, p1] x [j0, j1] */
function clipRect(poly, p0, p1, j0, j1) {
  const edges = [[(q) => q[0] >= p0, (a, b) => [p0, a[1] + ((b[1] - a[1]) * (p0 - a[0])) / (b[0] - a[0])]],
    [(q) => q[0] <= p1, (a, b) => [p1, a[1] + ((b[1] - a[1]) * (p1 - a[0])) / (b[0] - a[0])]],
    [(q) => q[1] >= j0, (a, b) => [a[0] + ((b[0] - a[0]) * (j0 - a[1])) / (b[1] - a[1]), j0]],
    [(q) => q[1] <= j1, (a, b) => [a[0] + ((b[0] - a[0]) * (j1 - a[1])) / (b[1] - a[1]), j1]]];
  let out = poly;
  for (const [inside, cut] of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const [cur, prev] = [input[i], input[(i + input.length - 1) % input.length]];
      if (inside(cur)) {
        if (!inside(prev)) out.push(cut(prev, cur));
        out.push(cur);
      } else if (inside(prev)) out.push(cut(prev, cur));
    }
    if (!out.length) return [];
  }
  return out;
}

/** the area of a polygon of [x, y] points */
const polyArea = (p) => Math.abs(p.reduce((t, a, i) => t + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0)) / 2;

const bboxMin = (faces) => faces.reduce((m, f) => f.reduce((n, p) => [Math.min(n[0], p[0]), Math.min(n[1], p[1]), Math.min(n[2], p[2])], m), [Infinity, Infinity, Infinity]);

/** a point in the model's frame from the thing's own: turned `angle` degrees about blue, then moved to `at` */
const framer = (at, angle) => {
  const [c, s] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  const f = ([x, y, z]) => [at[0] + x * c - y * s, at[1] + x * s + y * c, at[2] + z];
  f.angle = angle;
  return f;
};

/**
 * The builder. A part is { cat, name, mat, key, faces, t } (faces in the part's own frame; `t` is { at, rot }, where the
 * part's frame sits in the thing's: moved to `at`, turned `rot` degrees about blue; left out, the same frame). Parts with
 * the same `key` three or more times become one component placed that many times (so the same key must mean the same
 * faces); the rest are groups. Everything is gathered by `cat` and
 * wrapped in a group per category inside one group with the thing's name.
 */
function toolkit(ctx, materials, frame) {
  const run = async (cmd) => {
    const r = await ctx.run(cmd);
    if (!r || r.ok === false) throw new Error((r && r.error) || `${cmd.cmd} failed`);
    return r;
  };
  const pending = [];
  const fire = (cmd) => {
    const p = run(cmd);
    p.catch(() => {});
    pending.push(p);
  };
  const flush = async () => {
    await Promise.all(pending.splice(0));
  };
  const made = new Set();
  /** make a material the first time it is wanted; `grain` "v" asks for the picture turned so the grain runs up and down */
  /** which way the picture's fibres should lie for this part: it lays itself along each face, across x on a flat top */
  const grainOf = (faces) => {
    const lo = bboxMin(faces);
    const hi = faces.reduce((m, f) => f.reduce((n, p) => [Math.max(n[0], p[0]), Math.max(n[1], p[1]), Math.max(n[2], p[2])], m), [-Infinity, -Infinity, -Infinity]);
    const sz = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    const flat = sz[2] < 0.08 && sz[0] > 0.1 && sz[1] > 0.1;
    return flat ? (sz[0] >= sz[1] ? "v" : "h") : sz[2] > 1.6 * Math.max(sz[0], sz[1]) ? "v" : "h";
  };
  const material = (key, grain) => {
    const m = materials[key];
    const spec = Array.isArray(m) ? { name: m[0], color: m[1], rough: m[2] } : m;
    const up = spec.tex && grain === "v";
    const name = up ? `${spec.name} (grain up)` : spec.name;
    if (!made.has(name)) {
      if (spec.tex) fire({ cmd: "texture", name, data: woodPicture(spec.tex.size, spec.color, spec.tex.seed, up), width: up ? spec.tex.tile / 4 : spec.tex.tile, height: up ? spec.tex.tile : spec.tex.tile / 4, color: spec.color });
      fire({ cmd: "material", name, color: spec.color, roughness: spec.rough ?? 0.6, metalness: spec.metal ?? 0 });
      made.add(name);
    }
    return { name, textured: !!spec.tex };
  };
  const cats = new Map();
  const keep = (cat, ids) => cats.set(cat, [...(cats.get(cat) || []), ...ids]);
  const paints = new Map(); // material -> ids

  /** a part's own frame to the model's */
  const worldOf = (p) => {
    if (!p.t) return frame;
    const own = framer(p.t.at, p.t.rot || 0);
    const f = (q) => frame(own(q));
    f.angle = frame.angle + (p.t.rot || 0);
    return f;
  };

  async function emit(parts) {
    const byKey = new Map();
    parts.forEach((p, i) => {
      const key = p.key || `unique ${i}`;
      byKey.set(key, [...(byKey.get(key) || []), p]);
    });
    for (const list of byKey.values()) {
      const first = list[0];
      const mat = material(first.mat, first.grain || grainOf(first.faces));
      if (list.length >= 3) {
        const lo = bboxMin(first.faces);
        const master = first.faces.map((f) => f.map((p) => [p[0] - lo[0], p[1] - lo[1], p[2] - lo[2]]));
        const g = await run({ cmd: "begin_group", name: first.name });
        fire({ cmd: "polygons", exact: true, items: master });
        fire({ cmd: "end_group" });
        fire({ cmd: "paint", ids: [g.group], material: mat.name });
        const c = await run({ cmd: "make_component", ids: [g.group], name: first.name });
        const spots = list.map((p) => {
          const w = worldOf(p);
          return { at: w(bboxMin(p.faces)), rotate: w.angle };
        });
        const placed = await run({ cmd: "place_many", component: c.component, spots });
        fire({ cmd: "delete", ids: [c.instance] });
        list.forEach((p, i) => keep(p.cat, [placed.instances[i]]));
      } else {
        for (const p of list) {
          const g = await run({ cmd: "begin_group", name: p.name });
          const w = worldOf(p);
          fire({ cmd: "polygons", exact: true, items: p.faces.map((f) => f.map(w)) });
          fire({ cmd: "end_group" });
          paints.set(mat.name, [...(paints.get(mat.name) || []), g.group]);
          keep(p.cat, [g.group]);
        }
      }
    }
    for (const [mat, ids] of paints) fire({ cmd: "paint", ids, material: mat });
    paints.clear();
    await flush();
  }

  /** wrap the categories into one group, `title` */
  async function wrap(title, order) {
    const subs = [];
    for (const cat of order) {
      const ids = cats.get(cat);
      if (ids && ids.length) subs.push((await run({ cmd: "group", ids, name: cat })).group);
    }
    const top = await run({ cmd: "group", ids: subs, name: title });
    await flush();
    return top.group;
  }
  return { run, fire, flush, emit, wrap };
}

// ---- wood grain: a small picture made here (no files, no network), tiled over the parts ---------------------------------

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

const MAX_PARTS = 2400;
const LUMBER = {
  "2×2": [1.5 * IN, 1.5 * IN],
  "2×4": [1.5 * IN, 3.5 * IN],
  "2×6": [1.5 * IN, 5.5 * IN],
  "2×8": [1.5 * IN, 7.25 * IN],
  "2×10": [1.5 * IN, 9.25 * IN],
  "2×12": [1.5 * IN, 11.25 * IN],
  "4×4": [3.5 * IN, 3.5 * IN],
  "6×6": [5.5 * IN, 5.5 * IN],
};
const BOARDS = {
  "5/4×6 (25 × 140 mm)": { thick: 1 * IN, wide: 5.5 * IN, tag: "5/4×6" },
  "2×6 (38 × 140 mm)": { thick: 1.5 * IN, wide: 5.5 * IN, tag: "2×6" },
  "2×4 (38 × 89 mm)": { thick: 1.5 * IN, wide: 3.5 * IN, tag: "2×4" },
  "28 × 140 mm": { thick: 0.028, wide: 0.14, tag: "28×140" },
};
const COLOURS = {
  Cedar: [0.66, 0.42, 0.27],
  "Weathered grey": [0.52, 0.5, 0.47],
  "Dark walnut": [0.33, 0.24, 0.18],
  "Natural pine": [0.78, 0.62, 0.42],
};
const RAIL_COLOURS = { White: [0.92, 0.92, 0.9], Black: [0.13, 0.13, 0.14], "Same as the boards": null };
const SIDES = ["None", "North", "South", "East", "West"]; // North is along green, East along red
const DIRS = ["Along the length", "Across the width", "Diagonal"];
const BEAMS = { "Double 2×8": ["2×8", 2], "Double 2×10": ["2×10", 2], "Double 2×12": ["2×12", 2], "Triple 2×10": ["2×10", 3] };
const DEFAULTS = {
  length: 4.2, width: 3.0, height: 0.6, dir: DIRS[0], house: "None", board: "5/4×6 (25 × 140 mm)", gap: 0.006, border: "None", colour: "Cedar",
  joist: "2×8", spacing: 0.406, beam: "Double 2×10", mount: "On top of the beam", post: "4×4", postSpacing: 1.8,
  stairs: "None", stairWidth: 1.1, railing: "None", railHeight: 0.914, railColour: "White",
};
const MATERIALS = {
  board: ["Deck boards", [0.66, 0.42, 0.27], 0.7], // replaced by colourMaterials
  frame: ["Deck framing (treated pine)", [0.62, 0.58, 0.4], 0.8],
  concrete: ["Deck footing concrete", [0.66, 0.66, 0.64], 0.9],
  rail: ["Deck railing", [0.92, 0.92, 0.9], 0.5],
  cable: ["Deck cable", [0.75, 0.77, 0.8], 0.3],
};

const ov = 0.02; // boards overhang the framing this much
const FOOT_R = 0.15;
const FOOT_DEPTH = 0.45;
const FOOT_TOP = 0.05;
const POST_MIN = 0.1;
const MAX_RISER = 0.19;
const BAL_GAP = 0.09; // the most a ball may pass through: under 4 in (a guard rule of thumb)

// ---- the layout ---------------------------------------------------------------------------------------------------

const RAD = Math.PI / 180;
const flip = (side) => ({ N: "S", S: "N", E: "W", W: "E" }[side]);

/** the local side (N is +y, S -y, E +x, W -x) a compass side lands on, once the deck is turned `angle` degrees */
function localSide(compass, angle) {
  if (!compass || compass === "None") return null;
  const world = { North: 90, East: 0, South: 270, West: 180 }[compass];
  const sides = { E: 0, N: 90, W: 180, S: 270 };
  let best = null;
  for (const [k, a] of Object.entries(sides)) {
    const d = Math.abs((((world - angle - a) % 360) + 540) % 360 - 180);
    if (best === null || d < best.d) best = { k, d };
  }
  return best.k;
}

/** the smallest rectangle round a face's outline: { x0, y0 (corner), angle (deg), length, width, fill } with length >= width */
function rectOf(points) {
  const pts = points.map((p) => [p[0], p[1]]);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const phi = Math.atan2(b[1] - a[1], b[0] - a[0]);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-6) continue;
    const [c, s] = [Math.cos(-phi), Math.sin(-phi)];
    const q = pts.map(([x, y]) => [x * c - y * s, x * s + y * c]);
    const [x0, x1] = [Math.min(...q.map((p) => p[0])), Math.max(...q.map((p) => p[0]))];
    const [y0, y1] = [Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[1]))];
    const area = (x1 - x0) * (y1 - y0);
    if (!best || area < best.area - 1e-9) best = { area, phi, x0, x1, y0, y1 };
  }
  if (!best) return null;
  let { phi, x0, x1, y0, y1 } = best;
  let [L, W] = [x1 - x0, y1 - y0];
  if (W > L) {
    // make x the long side
    [phi, x0, x1, y0, y1] = [phi + Math.PI / 2, y0, y1, -x1, -x0];
    [L, W] = [W, L];
  }
  const [c, s] = [Math.cos(phi), Math.sin(phi)];
  const poly = pts.reduce((t, p, i) => t + (p[0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * p[1]), 0) / 2;
  return { x0: x0 * c - y0 * s, y0: x0 * s + y0 * c, angle: ((phi / RAD) % 360 + 360) % 360, length: L, width: W, fill: Math.abs(poly) / (L * W) };
}

/**
 * Plan a deck in its own frame: x along its length from 0, y across from 0, z up from the ground. Returns the parts
 * and a few numbers. `o`: the settings in meters (see settingsFrom); `localHouse` and `localStairs`: N, S, E, W or null.
 */
function planDeck(o, localHouse, localStairs) {
  const { length: L, width: W, height: H } = o;
  const bd = o.board;
  const jt = LUMBER[o.joist][0];
  const jd = LUMBER[o.joist][1];
  const [beamKey, plies] = BEAMS[o.beam];
  const beamD = Math.max(LUMBER[beamKey][1], jd);
  const beamW = plies * LUMBER[beamKey][0];
  const ps = LUMBER[o.post][0];
  const parts = [];

  // joists run along j, boards along p. With a house, the joists leave its wall (j = 0) and the boards run along it.
  let J;
  if (localHouse) J = localHouse === "N" || localHouse === "S" ? "y" : "x";
  else J = o.dir === DIRS[1] ? "x" : "y";
  const P = J === "y" ? L : W;
  const S = J === "y" ? W : L;
  // j counts from the house wall, or from the low side of the deck
  const jFlip = localHouse === "N" || localHouse === "E";
  const toXY = (p, j) => (J === "y" ? [p, jFlip ? W - j : j] : [jFlip ? L - j : j, p]);
  const rect = (p0, p1, j0, j1) => {
    const a = toXY(p0, j0);
    const b = toXY(p1, j1);
    return [a, b];
  };
  const box = (cat, name, mat, [p0, p1], [j0, j1], [z0, z1], tag) => {
    const [a, b] = rect(p0, p1, j0, j1);
    parts.push({ cat, name, mat, key: `${name}|${(p1 - p0).toFixed(4)}|${(j1 - j0).toFixed(4)}|${(z1 - z0).toFixed(4)}${tag || ""}`, faces: boxFaces([a[0], a[1], z0], [b[0], b[1], z1]) });
  };
  /** a prism over a loop in (p, j) from z0 to z1 */
  const slab = (cat, name, mat, loop, z0, z1) => {
    parts.push({ cat, name, mat, key: `${name}|${Math.random()}`, faces: prismFaces(loop, z0, z1, (p, j, z) => [...toXY(p, j), z]) });
  };

  // heights
  const zBoardBot = H - bd.thick;
  const zJoistBot = zBoardBot - jd;
  const hung = o.mount.startsWith("Hung");
  const zBeamTop = hung ? zBoardBot : zJoistBot;
  const zBeamBot = zBeamTop - beamD;
  const postH = zBeamBot - FOOT_TOP;
  if (postH < POST_MIN) {
    const need = FOOT_TOP + POST_MIN + bd.thick + (hung ? beamD : jd + beamD);
    throw new Error(`The deck is too low for those timbers: the walking surface must be at least ${need.toFixed(2)} m above the ground. Raise it${hung ? "" : ", pick \"Hung from the beam\""} or pick smaller joists or a smaller beam.`);
  }

  // the frame's edges along j: the house side (ledger or a rear rim or beam), the front
  const frontEdge = S - ov;
  const attached = !!localHouse;
  const cant = Math.min(0.3, S * 0.2);
  let beams; // j centres of the beams
  let jIn0; // where the joists start
  let jIn1; // and end
  if (hung) {
    beams = attached ? [frontEdge - beamW / 2] : [ov + beamW / 2, frontEdge - beamW / 2];
    jIn0 = attached ? jt : ov + beamW;
    jIn1 = frontEdge - beamW;
  } else {
    beams = attached ? [frontEdge - cant - beamW / 2] : [ov + cant + beamW / 2, frontEdge - cant - beamW / 2];
    jIn0 = attached ? jt : ov + jt;
    jIn1 = frontEdge - jt;
  }
  if (jIn1 - jIn0 < 0.3) throw new Error("The deck is too narrow to frame: make it at least 0.9 m in both directions.");

  // beams, posts, footings
  const pEnds = [ov, P - ov];
  const pin = ov + Math.max(0.15, ps);
  const nPosts = Math.max(2, Math.ceil((P - 2 * pin) / o.postSpacing) + 1);
  const postAt = Array.from({ length: nPosts }, (_, i) => pin + ((P - 2 * pin) * i) / (nPosts - 1));
  for (const jc of beams) {
    for (let k = 0; k < plies; k++) {
      const j0 = jc - beamW / 2 + k * LUMBER[beamKey][0];
      box("Beams", `Beam ply ${beamKey}`, "frame", pEnds, [j0, j0 + LUMBER[beamKey][0]], [zBeamBot, zBeamTop]);
    }
    for (const p of postAt) {
      const [x, y] = toXY(p, jc);
      box("Posts", `Post ${o.post}`, "frame", [p - ps / 2, p + ps / 2], [jc - ps / 2, jc + ps / 2], [FOOT_TOP, zBeamBot]);
      parts.push({ cat: "Footings", name: "Footing", mat: "concrete", key: "footing", faces: roundFaces(x, y, FOOT_R, -FOOT_DEPTH, FOOT_TOP, 12) });
    }
  }

  // joists: the outer two, and between them at the spacing (an inner one too near the end is left out)
  const centres = [ov + jt / 2];
  for (let c = ov + jt / 2 + o.spacing; c < P - ov - jt / 2 - 0.2; c += o.spacing) centres.push(c);
  centres.push(P - ov - jt / 2);
  // under every border strip that runs along the joists there must be one
  const nb = o.border === "None" ? 0 : o.border === "One board" ? 1 : 2;
  const bw = bd.wide;
  for (let k = 1; k < nb; k++) {
    for (const c of [k * (bw + o.gap) + bw / 2, P - (k * (bw + o.gap) + bw / 2)]) if (!centres.some((x) => Math.abs(x - c) < jt + 0.02)) centres.push(c);
  }
  centres.sort((a, b) => a - b);
  for (const c of centres) box("Joists", `Joist ${o.joist}`, "frame", [c - jt / 2, c + jt / 2], [jIn0, jIn1], [zJoistBot, zBoardBot]);
  // rims
  if (!hung) {
    box("Rim joists", `Rim joist ${o.joist}`, "frame", pEnds, [frontEdge - jt, frontEdge], [zJoistBot, zBoardBot]);
    if (!attached) box("Rim joists", `Rim joist ${o.joist}`, "frame", pEnds, [ov, ov + jt], [zJoistBot, zBoardBot]);
  } else {
    // the beams are the rims; the joists hang between them
  }
  if (attached) box("Ledger", `Ledger ${o.joist}`, "frame", pEnds, [0, jt], [zJoistBot, zBoardBot]);
  // blocking halfway along a long span
  if (jIn1 - jIn0 > 2.4) {
    const mid = (jIn0 + jIn1) / 2;
    for (let i = 0; i + 1 < centres.length; i++) box("Blocking", `Blocking ${o.joist}`, "frame", [centres[i] + jt / 2, centres[i + 1] - jt / 2], [mid - jt / 2, mid + jt / 2], [zJoistBot, zBoardBot]);
  }

  // the surface: p from 0 to P, j from the wall (a gap away) to S; a border round the free sides
  const jStart = attached ? 0.01 : 0;
  const bT = [zBoardBot, H];
  const sidesOn = { pl: nb > 0, ph: nb > 0, jh: nb > 0, jl: nb > 0 && !attached };
  const step = bw + o.gap;
  const ins = (side, d) => (sidesOn[side] ? d : 0);
  for (let k = 0; k < nb; k++) {
    const d0 = k * step;
    const d1 = d0 + bw;
    // each strip's four corners, the ends cut at 45 degrees where a neighbour strip meets it
    const lowP = (d) => d;
    const hiP = (d) => P - d;
    const lowJ = (d) => jStart + d;
    const hiJ = (d) => S - d;
    const strips = [];
    // along j at the low p side
    strips.push(["pl", [[lowP(d0), sidesOn.jl ? lowJ(d0) : jStart], [lowP(d1), sidesOn.jl ? lowJ(d1) : jStart], [lowP(d1), hiJ(d1)], [lowP(d0), hiJ(d0)]]]);
    strips.push(["ph", [[hiP(d1), sidesOn.jl ? lowJ(d1) : jStart], [hiP(d0), sidesOn.jl ? lowJ(d0) : jStart], [hiP(d0), hiJ(d0)], [hiP(d1), hiJ(d1)]]]);
    strips.push(["jh", [[lowP(d0), hiJ(d0)], [hiP(d0), hiJ(d0)], [hiP(d1), hiJ(d1)], [lowP(d1), hiJ(d1)]]]);
    if (sidesOn.jl) strips.push(["jl", [[lowP(d0), lowJ(d0)], [lowP(d1), lowJ(d1)], [hiP(d1), lowJ(d1)], [hiP(d0), lowJ(d0)]]]);
    for (const [, loop] of strips) {
      if (polyArea(loop) < 1e-4) continue;
      slab("Decking", `Border board ${bd.tag}`, "board", loop, bT[0], bT[1]);
    }
  }
  // the field inside the border
  const inset = nb ? nb * step : 0;
  const fp0 = ins("pl", inset);
  const fp1 = P - ins("ph", inset);
  const fj0 = jStart + ins("jl", inset);
  const fj1 = S - ins("jh", inset);
  const diagonal = o.dir === DIRS[2];
  if (!diagonal && fp1 - fp0 > 0.05 && fj1 - fj0 > 0.05) {
    // boards along p, stacked along j, their gaps evened out (or the last board ripped narrower)
    const span = fj1 - fj0;
    let n = Math.max(1, Math.floor((span + o.gap) / (bw + o.gap) + 1e-9));
    let gap = n > 1 ? (span - n * bw) / (n - 1) : 0;
    let ripped = null;
    if (n > 1 && (gap < o.gap * 0.5 || gap > o.gap * 2.5)) {
      gap = o.gap;
      const full = Math.floor((span + gap) / (bw + gap) + 1e-9);
      const left = span - full * bw - Math.max(0, full - 1) * gap - gap;
      n = full + (left > 0.02 ? 1 : 0);
      ripped = left > 0.02 ? left : null;
    }
    const maxLen = 4.88; // 16 ft stock
    const field = fp1 - fp0;
    for (let r = 0; r < n; r++) {
      const w = ripped && r === n - 1 ? ripped : bw;
      const j0 = fj0 + r * (bw + gap);
      const j1 = Math.min(j0 + w, fj1);
      // butt joints land on a joist's centre, staggered from row to row
      const cuts = [];
      if (field > maxLen) {
        let at = fp0;
        let first = true;
        const lead = [1, 0.7, 0.45][r % 3];
        while (fp1 - at > maxLen) {
          const reach = at + maxLen * (first ? lead : 1);
          const c = centres.filter((x) => x <= reach && x > at + 0.3).pop();
          if (c === undefined) break;
          cuts.push(c);
          at = c;
          first = false;
        }
      }
      const edges = [fp0, ...cuts, fp1];
      for (let k = 0; k + 1 < edges.length; k++) {
        const a = edges[k] + (k > 0 ? o.gap / 2 : 0);
        const b = edges[k + 1] - (k + 2 < edges.length ? o.gap / 2 : 0);
        box("Decking", `Deck board ${bd.tag}`, "board", [a, b], [j0, j1], bT, w < bw ? "r" : "");
      }
    }
  }
  if (diagonal && fp1 - fp0 > 0.05 && fj1 - fj0 > 0.05) {
    // 45 degrees: strips clipped to the field
    const [p0, p1, j0, j1] = [fp0, fp1, fj0, fj1];
    const vs = [(j0 - p0) / Math.SQRT2, (j0 - p1) / Math.SQRT2, (j1 - p0) / Math.SQRT2, (j1 - p1) / Math.SQRT2];
    const [vmin, vmax] = [Math.min(...vs), Math.max(...vs)];
    const us = [p0 + j0, p1 + j0, p0 + j1, p1 + j1].map((x) => x / Math.SQRT2);
    const [umin, umax] = [Math.min(...us) - 1, Math.max(...us) + 1];
    const at = (u, v) => [(u - v) / Math.SQRT2, (u + v) / Math.SQRT2];
    for (let v = vmin; v < vmax - 0.01; v += bw + o.gap) {
      const strip = [at(umin, v), at(umax, v), at(umax, v + bw), at(umin, v + bw)];
      const cut = clipRect(strip, p0, p1, j0, j1);
      if (cut.length >= 3 && polyArea(cut) > 0.002) slab("Decking", `Deck board ${bd.tag}`, "board", cut, bT[0], bT[1]);
    }
  }
  return { parts, J, P, S, toXY, zBoardBot, zJoistBot, zBeamBot, postH, centres, hungMode: hung, localHouse, nb, ps, jt };
}

// ---- stairs ---------------------------------------------------------------------------------------------------------

const TREAD_BOARD = LUMBER["2×6"];
const STAIR_GAP = 0.01;
const STAIR_STEP = 2 * TREAD_BOARD[1] + STAIR_GAP; // two 2×6 boards a step

/** the way a side faces and where its middle is: [outward x, y, centre x, y] */
function sideFrame(side, L, W) {
  return { E: [1, 0, L, W / 2], W: [-1, 0, 0, W / 2], N: [0, 1, L / 2, W], S: [0, -1, L / 2, 0] }[side];
}

/** the stairs' numbers: risers, tread depth, and a place(d, s, z) from the stair's frame (d out from the deck edge, s along it) to the deck's */
function stairNumbers(o, side, L, W) {
  const n = Math.max(1, Math.ceil(o.height / MAX_RISER - 1e-9));
  const [ox, oy, cx, cy] = sideFrame(side, L, W);
  const [lx, ly] = [-oy, ox];
  const place = (d, s, z) => [cx + ox * d + lx * s, cy + oy * d + ly * s, z];
  return { n, r: o.height / n, t: STAIR_STEP, place, out: [ox, oy], lat: [lx, ly], centre: [cx, cy] };
}

function planStairs(o, side, L, W, parts) {
  const sn = stairNumbers(o, side, L, W);
  const { n, r, t, place } = sn;
  if (n < 2) return { n, r, depth: 0 }; // one step down needs no stairs
  const sideLen = side === "N" || side === "S" ? L : W;
  const w = o.stairWidth;
  if (w + 0.3 > sideLen) throw new Error(`The stairs (${w.toFixed(2)} m wide) don't fit on a side ${sideLen.toFixed(2)} m long. Make them narrower.`);
  const H = o.height;
  const tt = TREAD_BOARD[0];
  const st = LUMBER["2×12"][0];
  // treads
  for (let k = 1; k < n; k++) {
    const z1 = H - k * r;
    for (const b of [0, 1]) {
      const d0 = (k - 1) * t + (b ? t - TREAD_BOARD[1] : 0);
      const [a, c] = [place(d0, -w / 2, z1 - tt), place(d0 + TREAD_BOARD[1], w / 2, z1)];
      parts.push({ cat: "Stairs", name: "Stair tread 2×6", mat: "board", key: `tread|${side}`, faces: boxFaces(a, c) });
    }
  }
  // stringers: a notched board with its teeth up, from the deck edge down to the ground
  const alpha = Math.atan2(r, t);
  const v = 0.17 / Math.cos(alpha);
  const zl = (d) => H - tt - (r / t) * d - v;
  const loop = [[-ov, H - r - tt]];
  for (let k = 1; k < n; k++) {
    loop.push([k * t, H - k * r - tt]);
    loop.push([k * t, k < n - 1 ? H - (k + 1) * r - tt : 0]);
  }
  if (zl(-ov) > 0.02) {
    loop.push([(H - tt - v) * (t / r), 0]);
    loop.push([-ov, zl(-ov)]);
  } else loop.push([-ov, 0]);
  const count = Math.max(2, Math.ceil(w / 0.45) + 1);
  for (let i = 0; i < count; i++) {
    const s = -w / 2 + st / 2 + ((w - st) * i) / (count - 1);
    parts.push({ cat: "Stairs", name: "Stringer 2×12", mat: "frame", key: `stringer|${side}`, faces: prismFaces(loop, s - st / 2, s + st / 2, (d, z, ss) => place(d, ss, z)) });
  }
  return { n, r, depth: (n - 1) * t, sn, w, alpha };
}

// ---- railings -------------------------------------------------------------------------------------------------------

/** the posts, rails and balusters (or cables) round the free sides, with a gap for the stairs, and up the stairs' sides */
function planRailing(o, localHouse, localStairs, L, W, stairs, parts) {
  const rh = o.railHeight;
  const H = o.height;
  const post = LUMBER["4×4"][0];
  const ri = post / 2 + 0.02; // a post's centre in from the edge
  const top = LUMBER["2×6"]; // laid flat
  const bot = LUMBER["2×4"];
  const bal = LUMBER["2×2"][0];
  const cable = o.railing === "Cable";
  const spacing = cable ? Math.min(o.postSpacing, 1.2) : Math.min(o.postSpacing, 1.5);
  const mat = "rail";
  const seen = new Set();
  const postAt = (x, y, z0, z1, name = "Rail post 4×4") => {
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z0.toFixed(3)}`;
    if (seen.has(key)) return;
    seen.add(key);
    parts.push({ cat: "Railing", name, mat, key: `${name}|${(z1 - z0).toFixed(3)}`, faces: boxFaces([x - post / 2, y - post / 2, z0], [x + post / 2, y + post / 2, z1]) });
  };
  const zTopBot = H + rh - top[0];
  const zBotRail = H + 0.09;
  /** a straight run along x (axis 0) or y (axis 1) between two points, with posts at the ends and equal spacing */
  const run = (axis, fixed, a, b, startCorner, endCorner) => {
    const len = b - a;
    if (len < 0.2) return;
    const bays = Math.max(1, Math.ceil(len / spacing - 1e-9));
    const at = (u) => (axis === 0 ? [u, fixed] : [fixed, u]);
    const ps = Array.from({ length: bays + 1 }, (_, i) => a + (len * i) / bays);
    for (const u of ps) postAt(...at(u), H, zTopBot);
    // the cap rail, a little longer where it turns a corner so the two meet
    const ext = top[1] / 2;
    const [u0, u1] = axis === 0 ? [a - (startCorner ? ext : 0), b + (endCorner ? ext : 0)] : [a + (startCorner ? ext : 0), b - (endCorner ? ext : 0)];
    const rail = (w, t, z, name) => {
      const lo = at(u0);
      const hi = at(u1);
      parts.push({ cat: "Railing", name, mat, key: `${name}|${(u1 - u0).toFixed(3)}|${axis}`, faces: boxFaces(axis === 0 ? [lo[0], fixed - w / 2, z] : [fixed - w / 2, lo[1], z], axis === 0 ? [hi[0], fixed + w / 2, z + t] : [fixed + w / 2, hi[1], z + t]) });
    };
    rail(top[1], top[0], zTopBot, "Top rail 2×6");
    if (cable) {
      const clear = zTopBot - (H + 0.09);
      const cn = Math.max(2, Math.ceil(clear / 0.095));
      for (let i = 0; i < cn; i++) {
        const z = H + 0.09 + (clear * (i + 0.5)) / cn;
        parts.push({ cat: "Railing", name: "Cable", mat: "cable", key: `cable|${(b - a).toFixed(3)}|${axis}`, faces: rodFaces([...at(a), z], [...at(b), z], 0.0025) });
      }
    } else {
      for (let i = 0; i < bays; i++) {
        const [s0, s1] = [ps[i] + post / 2, ps[i + 1] - post / 2];
        const [lo, hi] = [at(s0), at(s1)];
        parts.push({ cat: "Railing", name: "Bottom rail 2×4", mat, key: `bottom|${(s1 - s0).toFixed(3)}|${axis}`, faces: boxFaces(axis === 0 ? [lo[0], fixed - bot[1] / 2, zBotRail] : [fixed - bot[1] / 2, lo[1], zBotRail], axis === 0 ? [hi[0], fixed + bot[1] / 2, zBotRail + bot[0]] : [fixed + bot[1] / 2, hi[1], zBotRail + bot[0]]) });
        const k = Math.max(1, Math.ceil((s1 - s0 - BAL_GAP) / (bal + BAL_GAP)));
        const gap = (s1 - s0 - k * bal) / (k + 1);
        for (let m = 0; m < k; m++) {
          const c = s0 + gap * (m + 1) + bal * (m + 0.5);
          const [x, y] = at(c);
          parts.push({ cat: "Railing", name: "Baluster 2×2", mat, key: "baluster", faces: boxFaces([x - bal / 2, y - bal / 2, zBotRail + bot[0]], [x + bal / 2, y + bal / 2, zTopBot]) });
        }
      }
    }
  };
  const sw = o.stairWidth;
  // each free side: its run, split round the stairs
  const sides = { S: [0, ri, ri, L - ri], N: [0, W - ri, ri, L - ri], W: [1, ri, ri, W - ri], E: [1, L - ri, ri, W - ri] };
  for (const [side, [axis, fixed, a, b]] of Object.entries(sides)) {
    if (side === localHouse) continue;
    const [lowSide, highSide] = axis === 0 ? ["W", "E"] : ["S", "N"];
    const sC = localHouse !== lowSide;
    const eC = localHouse !== highSide;
    if (side === localStairs && stairs && stairs.n >= 2) {
      const mid = axis === 0 ? L / 2 : W / 2;
      const gapEdge = sw / 2 - post / 2;
      run(axis, fixed, a, mid - gapEdge, sC, false);
      run(axis, fixed, mid + gapEdge, b, false, eC);
    } else run(axis, fixed, a, b, sC, eC);
  }
  // up the stairs: a sloped cap rail and balusters (or cables) each side
  if (localStairs && stairs && stairs.n >= 2) {
    const { place, t, r } = stairs.sn;
    const edge = sw / 2 - post / 2;
    const d0 = -ri + top[1] / 2; // just clear of the deck's cap rail
    const dEnd = stairs.depth + post / 2;
    const zr = (d) => H - (r / t) * d + rh; // the cap rail's top over the nosing line
    for (const s of [-edge, edge]) {
      // the foot post stands on the ground past the last tread
      const dp = dEnd;
      const [fx, fy] = place(dp, s, 0);
      postAt(fx, fy, 0, zr(dp) - top[0], "Stair post 4×4");
      const cap = [[d0, zr(d0) - top[0]], [dp, zr(dp) - top[0]], [dp, zr(dp)], [d0, zr(d0)]];
      parts.push({ cat: "Railing", name: "Stair cap rail 2×6", mat, key: `stairrail|${stairs.depth.toFixed(3)}`, faces: prismFaces(cap, s - top[1] / 2, s + top[1] / 2, (d, z, ss) => place(d, ss, z)) });
      const treadTop = (d) => { const k = Math.min(stairs.n - 1, Math.max(1, Math.floor(d / t) + 1)); return H - k * r; };
      if (cable) {
        const nose = (d) => H - (r / t) * d;
        const clear = rh - top[0] - 0.09;
        const cn = Math.max(2, Math.ceil(clear / 0.095));
        for (let i = 0; i < cn; i++) {
          const dz = 0.09 + (clear * (i + 0.5)) / cn;
          const [p, q] = [place(0, s, nose(0) + dz), place(dp, s, nose(dp) + dz)];
          parts.push({ cat: "Railing", name: "Cable", mat: "cable", key: `scable|${i}|${stairs.depth.toFixed(3)}`, faces: rodFaces(p, q, 0.0025) });
        }
      } else {
        const span = dp - 0.0 - post / 2;
        const k = Math.max(1, Math.ceil((span - BAL_GAP) / (bal + BAL_GAP)));
        const gap = (span - k * bal) / (k + 1);
        for (let m = 0; m < k; m++) {
          const d = gap * (m + 1) + bal * (m + 0.5);
          const [x, y] = place(d, s, 0);
          const z0 = treadTop(d);
          const z1 = zr(d) - top[0] - 0.002;
          if (z1 - z0 < 0.1) continue;
          parts.push({ cat: "Railing", name: "Baluster 2×2", mat, key: `sbal|${z0.toFixed(3)}|${z1.toFixed(3)}`, faces: boxFaces([x - bal / 2, y - bal / 2, z0], [x + bal / 2, y + bal / 2, z1]) });
        }
      }
    }
  }
}

// ---- settings, forms and the command ---------------------------------------------------------------------------------

const num = (v, lo, hi, d) => (v !== "" && v != null && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);

function settingsFrom(a, face) {
  const board = pick(a.board, Object.keys(BOARDS), DEFAULTS.board);
  return {
    length: face ? face.length : num(a.length, 0.9, 15, DEFAULTS.length),
    width: face ? face.width : num(a.width, 0.9, 15, DEFAULTS.width),
    height: num(a.height, 0.15, 3.5, DEFAULTS.height),
    dir: pick(a.dir, DIRS, DEFAULTS.dir),
    house: pick(a.house, SIDES, DEFAULTS.house),
    board: BOARDS[board],
    boardName: board,
    gap: num(a.gap, 0.002, 0.02, DEFAULTS.gap),
    border: pick(a.border, ["None", "One board", "Two boards"], "None"),
    colour: pick(a.colour, Object.keys(COLOURS), DEFAULTS.colour),
    joist: pick(a.joist, ["2×6", "2×8", "2×10", "2×12"], DEFAULTS.joist),
    spacing: num(a.spacing, 0.2, 0.61, DEFAULTS.spacing),
    beam: pick(a.beam, Object.keys(BEAMS), DEFAULTS.beam),
    mount: pick(a.mount, ["On top of the beam", "Hung from the beam"], DEFAULTS.mount),
    post: pick(a.post, ["4×4", "6×6"], DEFAULTS.post),
    postSpacing: num(a.postSpacing, 0.9, 3, DEFAULTS.postSpacing),
    stairs: pick(a.stairs, SIDES, "None"),
    stairWidth: num(a.stairWidth, 0.6, 2.5, DEFAULTS.stairWidth),
    railing: pick(a.railing, ["None", "Balusters", "Cable"], "None"),
    railHeight: num(a.railHeight, 0.8, 1.2, DEFAULTS.railHeight),
    railColour: pick(a.railColour, Object.keys(RAIL_COLOURS), DEFAULTS.railColour),
  };
}

const NOTE = "The framing is a drawing aid, not an engineered design: check spans, posts, footings and railings against your local building code.";

/** the two forms; each answer comes back already clamped */
async function askSettings(ctx, face, fmt) {
  const first = await askForm(ctx, {
    title: "Deck",
    text: (face
      ? `A deck on the face you picked: the smallest rectangle round it, ${fmt(face.length)} by ${fmt(face.width)}. `
      : "A deck built beside the origin, its corner at the origin. Pick a flat face first to build on that instead. ") + NOTE,
    ok: "Next",
    fields: [
      ...(face ? [] : [
        { id: "length", label: "Length", type: "length", value: DEFAULTS.length, min: 0.9, max: 15, section: "Size" },
        { id: "width", label: "Width", type: "length", value: DEFAULTS.width, min: 0.9, max: 15 },
      ]),
      { id: "height", label: "Height above the ground", type: "length", value: DEFAULTS.height, min: 0.15, max: 3.5, hint: face ? "the walking surface above the face you picked" : "the walking surface above the ground", ...(face ? {} : {}) },
      { id: "house", label: "House wall on", type: "choice", options: SIDES, value: "None", hint: "North is along green, East along red. The joists run out from the wall." },
      { id: "dir", label: "Boards run", type: "choice", options: DIRS, value: DEFAULTS.dir, section: "Boards", hint: "With a house wall they run along it, unless diagonal" },
      { id: "board", label: "Board", type: "choice", options: Object.keys(BOARDS), value: DEFAULTS.board },
      { id: "gap", label: "Gap between boards", type: "length", value: DEFAULTS.gap, min: 0.002, max: 0.02 },
      { id: "border", label: "Picture-frame border", type: "choice", options: ["None", "One board", "Two boards"], value: "None", hint: "mitred boards round the deck" },
      { id: "colour", label: "Board colour", type: "choice", options: Object.keys(COLOURS), value: DEFAULTS.colour },
    ],
  });
  if (!first) return null;
  const second = await askForm(ctx, {
    title: "Deck: frame, stairs and railing",
    text: "The joists sit on a beam on posts and footings. " + NOTE,
    ok: "Build",
    fields: [
      { id: "joist", label: "Joist", type: "choice", options: ["2×6", "2×8", "2×10", "2×12"], value: DEFAULTS.joist, section: "Frame" },
      { id: "spacing", label: "Joist spacing", type: "length", value: DEFAULTS.spacing, min: 0.2, max: 0.61, hint: "centre to centre: 406 mm is 16 in" },
      { id: "beam", label: "Beam", type: "choice", options: Object.keys(BEAMS), value: DEFAULTS.beam },
      { id: "mount", label: "Joists", type: "choice", options: ["On top of the beam", "Hung from the beam"], value: DEFAULTS.mount, hint: "hung from the beam is for a low deck" },
      { id: "post", label: "Posts", type: "choice", options: ["4×4", "6×6"], value: DEFAULTS.post },
      { id: "postSpacing", label: "Post spacing, at most", type: "length", value: DEFAULTS.postSpacing, min: 0.9, max: 3 },
      { id: "stairs", label: "Stairs on", type: "choice", options: SIDES, value: "None", section: "Stairs", hint: "down to the ground, on this side" },
      { id: "stairWidth", label: "Stair width", type: "length", value: DEFAULTS.stairWidth, min: 0.6, max: 2.5 },
      { id: "railing", label: "Railing", type: "choice", options: ["None", "Balusters", "Cable"], value: "None", section: "Railing" },
      { id: "railHeight", label: "Railing height", type: "length", value: DEFAULTS.railHeight, min: 0.8, max: 1.2, hint: "914 mm is 36 in; check the height your code asks for" },
      { id: "railColour", label: "Railing colour", type: "choice", options: Object.keys(RAIL_COLOURS), value: DEFAULTS.railColour },
    ],
  });
  if (!second) return null;
  return settingsFrom({ ...first, ...second }, face);
}

/** the deck's frame from a face the person picked, or null (with a message) */
async function faceFrame(ctx, id) {
  const r = await ctx.run({ cmd: "faces", outlines: true });
  const f = ((r && r.faces) || []).find((x) => x.id === id);
  if (!f || !f.outer || f.outer.length < 3) return { error: "Couldn't read that face. Open the group it is in, or pick a face in the main model." };
  const zs = f.outer.map((p) => p[2]);
  if (Math.max(...zs) - Math.min(...zs) > 0.005) return { error: "That face isn't level. Pick a flat face that lies on the ground, or pick nothing and type a size." };
  const rc = rectOf(f.outer);
  if (!rc || rc.length < 0.9 || rc.width < 0.9) return { error: "That face is too small for a deck (at least 0.9 m each way)." };
  if (rc.length > 15) return { error: "That face is bigger than a deck this plugin builds (15 m)." };
  return { rect: rc, z: zs.reduce((a, b) => a + b, 0) / zs.length };
}

function colourMaterials(o) {
  const m = { ...MATERIALS };
  m.board = { name: `Deck boards: ${o.colour}`, color: COLOURS[o.colour], rough: 0.7, tex: { size: 128, seed: 4, tile: 1.2 } };
  m.frame = { name: MATERIALS.frame[0], color: MATERIALS.frame[1], rough: 0.8, tex: { size: 128, seed: 9, tile: 1.2 } };
  const rc = RAIL_COLOURS[o.railColour] || COLOURS[o.colour];
  m.rail = [`Deck railing: ${o.railColour}`, rc, 0.5];
  return m;
}

async function buildDeck(ctx, o, frame, at, angle) {
  const localHouse = localSide(o.house, angle);
  const localStairs = localSide(o.stairs, angle);
  if (localHouse && localHouse === localStairs) throw new Error("The stairs can't go on the house wall. Pick another side for them.");
  const plan = planDeck(o, localHouse, localStairs);
  const parts = plan.parts;
  let stairs = null;
  if (localStairs) stairs = planStairs(o, localStairs, o.length, o.width, parts);
  if (o.railing !== "None") planRailing(o, localHouse, localStairs, o.length, o.width, stairs, parts);
  if (parts.length > MAX_PARTS) throw new Error(`That deck would have ${parts.length} parts, and the most is ${MAX_PARTS}. Make it smaller, or its boards wider.`);
  const kit = toolkit(ctx, colourMaterials(o), framer(at, angle));
  await kit.emit(parts);
  const id = await kit.wrap("Deck", ["Footings", "Posts", "Beams", "Ledger", "Joists", "Rim joists", "Blocking", "Decking", "Stairs", "Railing"]);
  return { id, parts: parts.length, stairs, plan };
}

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

sketchcraft.command("deck-build", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const sel = (ctx.selection && ctx.selection.faces) || [];
  let face = null;
  let faceZ = 0;
  let at = [1, 0, 0];
  let angle = 0;
  if (sel.length > 1) return ctx.toast("Pick one face for the deck, or none and type a size.");
  if (sel.length === 1) {
    const f = await faceFrame(ctx, sel[0]);
    if (f.error) return ctx.toast(f.error);
    face = f.rect;
    faceZ = f.z;
    at = [face.x0, face.y0, faceZ];
    angle = face.angle;
  }
  const o = await askSettings(ctx, face, fmt);
  if (!o) return;
  try {
    ctx.progress("Building the deck…");
    const t0 = Date.now();
    const b = await buildDeck(ctx, o, null, at, angle);
    ctx.select({ groups: [b.id] });
    const odd = face && face.fill < 0.92 ? ` The face isn't a rectangle, so the deck fills the rectangle round it.` : "";
    const stairs = b.stairs && b.stairs.n >= 2 ? ` Stairs: ${b.stairs.n} risers of ${fmt(b.stairs.r)}.` : "";
    ctx.toast(`Built a ${fmt(o.length)} by ${fmt(o.width)} deck, ${fmt(o.height)} up: ${b.parts} parts in ${((Date.now() - t0) / 1000).toFixed(1)} s.${stairs}${odd} ${NOTE} File › Plugins › Cut list… lists the boards.`);
  } catch (e) {
    ctx.toast(e.message.startsWith("The ") || e.message.startsWith("That ") ? e.message : "Couldn't build the deck: " + e.message);
  }
});

sketchcraft.command("deck-sample", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const base = settingsFrom({ length: 4.8, width: 3.4, height: 0.9, house: "North", dir: DIRS[0], border: "One board", stairs: "South", railing: "Balusters" }, null);
  try {
    const b = await buildDeck(ctx, base, null, [1, 0, 0], 0);
    ctx.select({ groups: [b.id] });
    ctx.toast(`Built a sample deck against a house wall on the north side: ${b.parts} parts. ${NOTE}`);
  } catch (e) {
    ctx.toast("Couldn't build the sample: " + e.message);
  }
});
