// Fences and gates: a fence along the edges you picked (or a length you type), with a gate if you want one.
//
// "Fence: build…" takes the selected edges as the path (one connected run of edges, as straight or curved as you like), or
// a length along the red axis. A form picks the style: Picket, Privacy, Horizontal slat, Post and rail, Wrought iron or
// Mesh. Posts stand at the ends, at every corner and at equal spacing between, and follow sloping ground: raked (each
// panel slopes with the ground) or stepped (each panel stays level and steps at a post). A gate (single or double, with
// a framed leaf, a brace, hinges and a latch) goes at the middle or a distance along, with heavier posts either side. Every
// part is named ("Fence post 4×4", "Picket 1×4", "Gate hinge strap") so Quantities and Cut list count them. One group.
//
// A fence is a drawing aid: check height limits and permits for your place before you build.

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

const MAX_PARTS = 2800;
const LUMBER = {
  "1×4": [0.75 * IN, 3.5 * IN],
  "1×6": [0.75 * IN, 5.5 * IN],
  "2×4": [1.5 * IN, 3.5 * IN],
  "2×6": [1.5 * IN, 5.5 * IN],
  "4×4": [3.5 * IN, 3.5 * IN],
  "6×6": [5.5 * IN, 5.5 * IN],
};
const STYLES = ["Picket", "Privacy", "Horizontal slat", "Post and rail", "Wrought iron", "Mesh"];
const STYLE_DEFAULTS = {
  Picket: { height: 1.0, spacing: 2.4, colour: "White paint", gap: 0.05 },
  Privacy: { height: 1.8, spacing: 2.4, colour: "Natural cedar", gap: 0.004 },
  "Horizontal slat": { height: 1.8, spacing: 2.0, colour: "Dark stain", gap: 0.012 },
  "Post and rail": { height: 1.2, spacing: 2.4, colour: "Honey pine", gap: 0 },
  "Wrought iron": { height: 1.5, spacing: 2.4, colour: "Black", gap: 0.1 },
  Mesh: { height: 1.2, spacing: 3.0, colour: "Galvanised steel", gap: 0.05 },
};
const COLOURS = {
  "Natural cedar": [0.66, 0.42, 0.27],
  "Honey pine": [0.78, 0.6, 0.38],
  "Dark stain": [0.3, 0.21, 0.16],
  "White paint": [0.93, 0.93, 0.9],
  "Weathered grey": [0.55, 0.53, 0.5],
  Black: [0.11, 0.11, 0.12],
  "Forest green": [0.14, 0.27, 0.2],
  "Galvanised steel": [0.68, 0.7, 0.72],
};
const TOPS = ["Flat", "Pointed", "Dog-ear"];
const CAPS = ["None", "Flat", "Pyramid"];
const FOLLOW = ["Raked (panels follow the slope)", "Stepped (panels stay level)"];
const GATES = ["None", "In the middle", "At a distance from the start"];
const MATERIALS = { iron: ["Fence hardware", [0.12, 0.12, 0.13], 0.5] };

const CLEAR = 0.05; // ground to the foot of a panel
const GATE_CLEAR = 0.07;
const POST_EXTRA = 0.05; // posts stand this far above the panel
const GATE_GAP = 0.012;
const CORNER = 25; // a bend sharper than this (degrees) is a corner with its own post
const MAX_GATE = 4;

// ---- the path ---------------------------------------------------------------------------------------------------------

/** a path: points [x, y, z], its length along the ground, and where it turns a corner. `at(s)` is the point s along it. */
function makePath(points, closed) {
  const pts = [];
  for (const p of points) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 1e-6) pts.push(p);
  if (closed && pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6) pts.pop();
  if (!closed && pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6) (closed = true, pts.pop());
  if (closed) pts.push(pts[0]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  const at = (s) => {
    const t = Math.min(Math.max(s, 0), total);
    let i = 1;
    while (i < cum.length - 1 && cum[i] < t) i++;
    const f = cum[i] > cum[i - 1] ? (t - cum[i - 1]) / (cum[i] - cum[i - 1]) : 0;
    return [0, 1, 2].map((k) => pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * f);
  };
  // corners: where the heading turns more than CORNER degrees
  const corners = [0];
  const turn = (a, b, c) => {
    const [u1, u2] = [Math.atan2(b[1] - a[1], b[0] - a[0]), Math.atan2(c[1] - b[1], c[0] - b[0])];
    return Math.abs((((u2 - u1) * 180) / Math.PI + 540) % 360 - 180);
  };
  for (let i = 1; i < pts.length - 1; i++) if (turn(pts[i - 1], pts[i], pts[i + 1]) > CORNER) corners.push(cum[i]);
  corners.push(total);
  return { pts, total, at, corners, closed };
}

/** posts and bays along a path: every run between corners is split equally (at most `spacing` a bay); a gate leaves a gap */
function layout(path, spacing, gate) {
  const posts = []; // { s, gate: bool }
  const bays = []; // { s0, s1 }
  let gateBay = null;
  for (let r = 0; r + 1 < path.corners.length; r++) {
    const [a, b] = [path.corners[r], path.corners[r + 1]];
    const pieces = [];
    if (gate && gate.s0 >= a - 1e-9 && gate.s1 <= b + 1e-9) {
      const [lo, hi] = [gate.s0 - a, b - gate.s1];
      if ((lo > 1e-6 && lo < 0.25) || (hi > 1e-6 && hi < 0.25)) throw new Error("The gate is too close to a corner or an end. Move it at least 0.25 m along, or right up to it.");
      if (lo > 1e-6) pieces.push([a, gate.s0]);
      if (hi > 1e-6) pieces.push([gate.s1, b]);
      gateBay = { s0: gate.s0, s1: gate.s1 };
      posts.push({ s: gate.s0, gate: true }, { s: gate.s1, gate: true });
      if (lo <= 1e-6) posts.push({ s: a, gate: true });
      if (hi <= 1e-6) posts.push({ s: b, gate: true });
    } else pieces.push([a, b]);
    for (const [p0, p1] of pieces) {
      const n = Math.max(1, Math.ceil((p1 - p0) / spacing - 1e-9));
      for (let i = 0; i <= n; i++) posts.push({ s: p0 + ((p1 - p0) * i) / n, gate: false });
      for (let i = 0; i < n; i++) bays.push({ s0: p0 + ((p1 - p0) * i) / n, s1: p0 + ((p1 - p0) * (i + 1)) / n });
    }
  }
  if (gate && !gateBay) throw new Error("The gate has to sit on one straight stretch of the fence: it is on a corner or past the end. Move it, or make it narrower.");
  // one post to a place, a gate post beating a plain one
  posts.sort((x, y) => x.s - y.s);
  const merged = [];
  for (const p of posts) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.s - p.s) < 1e-6) last.gate = last.gate || p.gate;
    else merged.push({ ...p });
  }
  // a closed path ends where it began: one post there
  if (path.closed && merged.length > 1 && Math.abs(merged[merged.length - 1].s - path.total) < 1e-6) {
    merged[0].gate = merged[0].gate || merged.pop().gate;
  }
  return { posts: merged, bays, gateBay };
}

// ---- shapes -------------------------------------------------------------------------------------------------------------

/** a post's faces: a square or round column from z0 to z1 centred at (0, 0) in its own frame, with an optional cap */
function postFaces(shape, size, z0, z1, cap) {
  const faces = shape === "round" ? roundFaces(0, 0, size / 2, z0, z1, 10) : boxFaces([-size / 2, -size / 2, z0], [size / 2, size / 2, z1]);
  return faces;
}

/** a square-based pyramid cap, base `w` wide at z0, apex `h` higher; its own closed shell */
function pyramidFaces(cx, cy, w, z0, h) {
  const a = w / 2;
  const base = [[cx - a, cy - a, z0], [cx + a, cy - a, z0], [cx + a, cy + a, z0], [cx - a, cy + a, z0]];
  const apex = [cx, cy, z0 + h];
  return outward([[...base].reverse(), ...base.map((p, i) => [p, base[(i + 1) % 4], apex])]);
}

/** a wrought-iron spear: a square bar with a collar and a pointed head, from z0 to its tip at z1 (centre cx, cy) */
function spearFaces(cx, cy, w, z0, z1, headH) {
  const [a, b] = [w / 2, w / 2 + 0.006];
  const zc = z1 - headH; // the top of the bar
  const zb = zc + 0.014; // the top of the collar
  const ring = (r, z) => [[cx - r, cy - r, z], [cx + r, cy - r, z], [cx + r, cy + r, z], [cx - r, cy + r, z]];
  const [r0, r1, r2, r3, r4] = [ring(a, z0), ring(a, zc), ring(b, zc), ring(b, zb), ring(0, z1)];
  const faces = [[...r0].reverse()];
  const band = (lo, hi) => lo.forEach((p, i) => faces.push([p, lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i]]));
  band(r0, r1); // the bar
  band(r1, r2); // under the collar (a flat step, in four pieces)
  band(r2, r3); // the collar
  r3.forEach((p, i) => faces.push([p, r3[(i + 1) % 4], r4[0]])); // the head
  return outward(faces);
}

// ---- one run of a fence: its panel between two posts, or a gate's leaf -----------------------------------------------------
//
// Everything in a panel is drawn in the bay's own frame: u along the bay from its first post's centre, v out of the good
// side (the front), z up in the model. `R` says where: { ua, ub } the span, `zb(u)` the foot line (it slopes when raked),
// `hp` the height of what stands on it, `rails` (are there rails: a gate's frame is the rails instead), `vf` the plane the
// boards start at, `cap` and `cat`, `t` the bay's frame in the model.

const flat = (z0, z1) => ({ z0, z1 });

/** a part with its own frame, from faces in the bay's */
function addPart(parts, R, name, mat, key, faces) {
  parts.push({ cat: R.cat, name, mat, key, faces, t: R.t });
}

/** a sloping board in the (u, z) plane: from ua to ub, `lo`..`hi` above the foot line; v from v0 to v1 */
function slopeBoard(R, ua, ub, lo, hi, v0, v1) {
  const loop = [[ua, R.zb(ua) + lo], [ub, R.zb(ub) + lo], [ub, R.zb(ub) + hi], [ua, R.zb(ua) + hi]];
  return prismFaces(loop, v0, v1, (u, z, v) => [u, v, z]);
}

/** equal gaps: n boards of `w` in `span`, gaps near `gap`; returns the first board's offset, the pitch and the count */
function evenly(span, w, gap) {
  const n = Math.max(1, Math.round((span - gap) / (w + gap)));
  const g = (span - n * w) / (n + 1);
  return { n, g, first: g, pitch: w + g };
}

/** a picket's outline in (u, z): bottom centre at the origin, `w` wide, `h` tall */
function picketLoop(w, h, top) {
  if (top === "Pointed") return [[-w / 2, 0], [w / 2, 0], [w / 2, h - w / 2], [0, h], [-w / 2, h - w / 2]];
  if (top === "Dog-ear") {
    const c = Math.min(0.03, w / 3);
    return [[-w / 2, 0], [w / 2, 0], [w / 2, h - c], [w / 2 - c, h], [-w / 2 + c, h], [-w / 2, h - c]];
  }
  return [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]];
}

function buildPanel(parts, style, o, R) {
  const wood = ["Picket", "Privacy", "Horizontal slat", "Post and rail"].includes(style);
  const mat = wood ? "wood" : "metal";
  const { ua, ub, hp } = R;
  const span = ub - ua;
  const at = (u, z) => [u, 0, z];
  const railHeights = (n, rz) => Array.from({ length: n }, (_, i) => (n === 1 ? 0.5 * (hp - rz) : 0.15 + ((hp - 0.15 - 0.15 - rz) * i) / (n - 1)));
  if (style === "Picket" || style === "Privacy") {
    const priv = style === "Privacy";
    const [pt, pw] = priv ? LUMBER["1×6"] : LUMBER["1×4"];
    const tag = priv ? "1×6" : "1×4";
    const [rt, rz] = LUMBER["2×4"];
    const capH = priv && R.cap ? LUMBER["2×4"][0] : 0;
    const top = priv ? "Flat" : o.top;
    const bh = hp - capH; // the height of a board
    if (R.rails) {
      const n = hp > (priv ? 1.5 : 1.3) ? 3 : 2;
      for (const lo of railHeights(n, rz)) addPart(parts, R, `Fence rail ${"2×4"}`, mat, null, slopeBoard(R, priv ? 0 : ua, priv ? R.Lb : ub, lo, lo + rz, R.vr, R.vr + rt));
    }
    // boards: privacy ones run across the posts (the whole bay), pickets sit between
    const [a, b] = priv && R.cap ? [0, R.Lb] : [ua, ub];
    const e = evenly(b - a, pw, o.gap);
    for (let i = 0; i < e.n; i++) {
      const u = a + e.first + i * e.pitch + pw / 2;
      const z = R.zb(u);
      const key = `${tag}|${top}|${bh.toFixed(3)}|${pw}`;
      parts.push({ cat: R.cat, name: `${priv ? "Fence board" : "Picket"} ${tag}`, mat, key, faces: prismFaces(picketLoop(pw, bh, top).map(([x, y]) => [x + u, y + z]), R.vf, R.vf + pt, (uu, zz, v) => [uu, v, zz]), t: R.t });
    }
    if (priv && R.cap) addPart(parts, R, "Fence cap rail 2×4", mat, null, slopeBoard(R, 0, R.Lb, bh, bh + capH, R.vf - 0.0 + pt / 2 - LUMBER["2×4"][1] / 2, R.vf + pt / 2 + LUMBER["2×4"][1] / 2));
  } else if (style === "Horizontal slat") {
    const [st, sw] = LUMBER["1×6"];
    const capH = R.cap ? LUMBER["2×4"][0] : 0;
    const avail = hp - capH;
    const n = Math.max(1, Math.round((avail - o.gap) / (sw + o.gap)));
    const g = (avail - n * sw) / n; // the gap under each slat, none above the last under the cap
    for (let i = 0; i < n; i++) addPart(parts, R, "Fence slat 1×6", mat, null, slopeBoard(R, ua, ub, i * (sw + g), i * (sw + g) + sw, R.vf, R.vf + st));
    if (R.cap) addPart(parts, R, "Fence cap rail 2×4", mat, null, slopeBoard(R, ua - R.capOver, ub + R.capOver, avail, hp, R.vf + st / 2 - LUMBER["2×4"][1] / 2, R.vf + st / 2 + LUMBER["2×4"][1] / 2));
  } else if (style === "Post and rail") {
    const [rt, rz] = LUMBER["2×6"];
    const n = hp >= 0.9 ? 3 : 2;
    for (const lo of railHeights(n, rz)) addPart(parts, R, "Fence rail 2×6", mat, null, slopeBoard(R, ua, ub, lo, lo + rz, R.vf - rt / 2, R.vf + rt / 2));
  } else if (style === "Wrought iron") {
    const bar = 0.014;
    const head = 0.075;
    const railT = [0.04, 0.012]; // flat bars on edge
    // rails behind the bars
    const lows = [0.1, hp - head - 0.1 - railT[0]];
    for (const lo of R.rails ? lows : []) addPart(parts, R, "Iron rail 40×12", mat, null, slopeBoard(R, ua, ub, lo, lo + railT[0], R.vf - bar / 2 - railT[1], R.vf - bar / 2));
    const e = evenly(span, bar, o.gap);
    for (let i = 0; i < e.n; i++) {
      const u = ua + e.first + i * e.pitch + bar / 2;
      const z = R.zb(u);
      parts.push({ cat: R.cat, name: "Iron bar with spear", mat, key: `spear|${hp.toFixed(3)}|${bar}`, faces: spearFaces(u, R.vf, bar, z + 0.02, z + hp, head), t: R.t });
    }
  } else if (style === "Mesh") {
    const wire = 0.0016;
    const pitchU = 0.1; // across
    const pitchZ = 0.05;
    const tube = 0.018;
    // a top pipe and a tension wire
    const zt = (u) => R.zb(u) + hp;
    parts.push({ cat: R.cat, name: "Mesh top rail", mat: "metal", key: null, faces: rodFaces([ua, R.vf, zt(ua) - tube], [ub, R.vf, zt(ub) - tube], tube, 8), t: R.t });
    const nu = Math.max(1, Math.round(span / pitchU));
    const wiresH = hp - 2 * tube - 0.02;
    for (let i = 0; i <= nu; i++) {
      const u = ua + (span * i) / nu;
      const z = R.zb(u);
      parts.push({ cat: R.cat, name: "Mesh wire", mat: "metal", key: `mwv|${wiresH.toFixed(3)}`, faces: rodFaces([u, R.vf, z + 0.02], [u, R.vf, z + 0.02 + wiresH], wire, 4), t: R.t });
    }
    const nz = Math.max(1, Math.round(wiresH / pitchZ));
    for (let j = 0; j <= nz; j++) {
      const lo = 0.02 + (wiresH * j) / nz;
      parts.push({ cat: R.cat, name: "Mesh wire", mat: "metal", key: R.flatBay ? `mwh|${span.toFixed(3)}|${j}` : null, faces: rodFaces([ua, R.vf, R.zb(ua) + lo], [ub, R.vf, R.zb(ub) + lo], wire, 4), t: R.t });
    }
  }
}

// ---- the gate ---------------------------------------------------------------------------------------------------------

/**
 * A gate between two heavier posts, in the bay's frame (`R0` has the frame and the sizes). The leaf is a framed rectangle
 * that stays level, with the style's boards or bars on it, a diagonal brace (it runs from the hinge foot up to the
 * latch) on wood gates, strap hinges and a latch; a double gate is two leaves with a drop bolt between.
 */
function buildGate(parts, style, o, G) {
  const wood = ["Picket", "Privacy", "Horizontal slat", "Post and rail"].includes(style);
  const mat = wood ? "wood" : "metal";
  const { Lb, ph, zb, zt, hingeLow } = G;
  const ua = ph + GATE_GAP;
  const ub = Lb - ph - GATE_GAP;
  const mid = (ua + ub) / 2;
  const leaves = o.gateType === "Double" ? [[ua, mid - GATE_GAP / 2, true], [mid + GATE_GAP / 2, ub, false]] : [[ua, ub, hingeLow]];
  const [ft, fw] = wood ? LUMBER["2×4"] : [0.03, 0.03];
  const hp = zt - zb;
  const base = { cat: "Gate", t: G.t, zb: () => zb, hp, Lb, cap: false, capOver: 0 };
  const put = (name, m, faces, key) => parts.push({ cat: "Gate", name, mat: m, key, faces, t: G.t });
  const box = (name, m, u0, u1, v0, v1, z0, z1, key) => put(name, m, boxFaces([u0, v0, z0], [u1, v1, z1]), key);
  for (const [la, lb, hingeAtLa] of leaves) {
    const vs = wood && style !== "Post and rail" ? ft / 2 + (style === "Picket" ? LUMBER["1×4"][0] : style === "Privacy" ? LUMBER["1×6"][0] : LUMBER["1×6"][0]) : ft / 2; // the leaf's front surface
    // frame
    const railLow = wood ? 0.15 : 0.0;
    box(wood ? "Gate stile 2×4" : "Gate stile", mat, la, la + fw, -ft / 2, ft / 2, zb, zt);
    box(wood ? "Gate stile 2×4" : "Gate stile", mat, lb - fw, lb, -ft / 2, ft / 2, zb, zt);
    if (wood) {
      const rz = style === "Post and rail" ? LUMBER["2×6"][1] : LUMBER["2×4"][1]; // the rails' height
      if (style !== "Post and rail") {
        box("Gate rail 2×4", mat, la + fw, lb - fw, -ft / 2, ft / 2, zb + railLow, zb + railLow + rz);
        box("Gate rail 2×4", mat, la + fw, lb - fw, -ft / 2, ft / 2, zt - railLow - rz, zt - railLow);
      }
      // the brace: from the hinge-side foot up to the latch-side head, cut to fit between the rails and the stiles
      const [uh, ul] = hingeAtLa ? [la + fw, lb - fw] : [lb - fw, la + fw];
      const [zl, zh] = [zb + railLow + rz, zt - railLow - rz];
      const [dx, dz] = [ul - uh, zh - zl];
      const len = Math.hypot(dx, dz);
      const [nx, nz] = [(-dz / len) * (fw / 2), (dx / len) * (fw / 2)];
      const strip = [[uh - dx * 0.2 - nx, zl - dz * 0.2 - nz], [ul + dx * 0.2 - nx, zh + dz * 0.2 - nz], [ul + dx * 0.2 + nx, zh + dz * 0.2 + nz], [uh - dx * 0.2 + nx, zl - dz * 0.2 + nz]];
      const cut = clipRect(strip, Math.min(uh, ul), Math.max(uh, ul), zl, zh);
      if (cut.length >= 3 && polyArea(cut) > 1e-4) put("Gate brace 2×4", mat, prismFaces(cut, -ft / 2, ft / 2, (u, z, v) => [u, v, z]), null);
    }
    if (style === "Mesh") put("Gate frame rail", "metal", rodFaces([la, 0, zb + 0.02], [lb, 0, zb + 0.02], 0.012, 8), null);
    // what fills it
    const inner = { ...base, ua: la + fw, ub: lb - fw, rails: style === "Post and rail" || style === "Wrought iron" || style === "Mesh", vf: wood ? (style === "Post and rail" ? 0 : ft / 2) : 0, vr: 0, flatBay: true, cat: "Gate" };
    if (wood && style !== "Post and rail") {
      // boards cover the stiles and rails: the whole leaf
      inner.ua = la;
      inner.ub = lb;
    }
    inner.hp = hp;
    buildPanel(parts, style, { ...o, gap: o.gap }, inner);
    // hardware, on the front surface
    const zs = [zb + 0.22, zt - 0.22];
    if (hp > 1.4) zs.splice(1, 0, (zb + zt) / 2);
    const edge = hingeAtLa ? la : lb;
    const dir = hingeAtLa ? 1 : -1;
    const surf = style === "Wrought iron" ? 0.015 : style === "Mesh" ? 0.02 : vs;
    for (const z of zs) {
      const [u0, u1] = dir > 0 ? [edge, edge + 0.34] : [edge - 0.34, edge];
      box("Gate hinge strap", "iron", u0, u1, surf, surf + 0.005, z - 0.02, z + 0.02, "strap");
      put("Gate hinge pin", "iron", roundFaces(0, 0, 0.009, z - 0.035, z + 0.035, 8).map((f) => f.map(([x, y, zz]) => [x + edge - dir * GATE_GAP * 0.5, y + surf - 0.004, zz])), "pin");
      const postFace = dir > 0 ? ua - GATE_GAP : ub + GATE_GAP;
      box("Gate hinge plate", "iron", Math.min(postFace, postFace - dir * 0.004), Math.max(postFace, postFace - dir * 0.004), surf - 0.05, surf + 0.005, z - 0.035, z + 0.035, "plate");
    }
    // the latch on the free edge (a double gate: the drop bolt on the first leaf, the latch on the second)
    const lEdge = hingeAtLa ? lb : la;
    const lz = zb + 0.56 * hp;
    if (o.gateType !== "Double" || !hingeAtLa) {
      const [u0, u1] = hingeAtLa ? [lEdge - 0.13, lEdge] : [lEdge, lEdge + 0.13];
      box("Gate latch", "iron", u0, u1, surf, surf + 0.012, lz - 0.012, lz + 0.012, "latch");
    } else {
      box("Gate drop bolt", "iron", lEdge - 0.03, lEdge, surf, surf + 0.012, zb + 0.05, zb + 0.5, "bolt");
    }
  }
}

// ---- the whole fence ---------------------------------------------------------------------------------------------------------

function planFence(o, path) {
  const style = o.style;
  const wood = ["Picket", "Privacy", "Horizontal slat", "Post and rail"].includes(style);
  const [ps, gps, shape] = wood ? [LUMBER["4×4"][0], LUMBER["6×6"][0], "box"] : style === "Wrought iron" ? [0.05, 0.08, "box"] : [0.048, 0.076, "round"];
  const parts = [];
  const H = o.height;
  const hp = H - CLEAR;
  // the gate's place along the path
  let gate = null;
  if (o.gate !== "None") {
    const open = o.gateWidth + gps; // post centre to post centre
    const centre = o.gate === GATES[1] ? path.total / 2 : o.gateAt + o.gateWidth / 2;
    gate = { s0: centre - open / 2, s1: centre + open / 2 };
    if (gate.s0 < -1e-9 || gate.s1 > path.total + 1e-9) throw new Error("The gate doesn't fit on the fence: it runs past the end. Move it nearer the start or make it narrower.");
    gate.s0 = Math.max(gate.s0, 0);
  }
  const lay = layout(path, o.spacing, gate);
  const right = o.side === "Right";
  const rot = (a, b) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  const bayFrame = (s0, s1) => {
    let [A, B] = [path.at(s0), path.at(s1)];
    if (right) [A, B] = [B, A];
    return { A, B, t: { at: [A[0], A[1], 0], rot: rot(A, B) }, Lb: Math.hypot(B[0] - A[0], B[1] - A[1]), g0: A[2], g1: B[2] };
  };
  // panels, and the top each post must reach
  const reach = lay.posts.map(() => -Infinity);
  const idx = (s) => (path.closed && Math.abs(s - path.total) < 1e-6 ? 0 : lay.posts.findIndex((p) => Math.abs(p.s - s) < 1e-6));
  for (const bay of lay.bays) {
    const f = bayFrame(bay.s0, bay.s1);
    const raked = o.follow === FOLLOW[0];
    const flatZ = Math.max(f.g0, f.g1) + CLEAR;
    const zbFn = raked ? (u) => f.g0 + ((f.g1 - f.g0) * u) / f.Lb + CLEAR : () => flatZ;
    const ph = ps / 2;
    const R = { t: f.t, cat: "Panels", ua: ph, ub: f.Lb - ph, Lb: f.Lb, zb: zbFn, hp, rails: true, cap: true, capOver: 0, flatBay: !raked, vf: 0, vr: 0 };
    if (style === "Picket") (R.vf = ph, R.vr = ph - LUMBER["2×4"][0]);
    if (style === "Privacy") (R.vf = ph + LUMBER["2×4"][0], R.vr = ph);
    if (style === "Horizontal slat") R.vf = -LUMBER["1×6"][0] / 2;
    if (style === "Horizontal slat") R.capOver = 0;
    buildPanel(parts, style, o, R);
    const [t0, t1] = [zbFn(0) + hp, zbFn(f.Lb) + hp];
    const [i0, i1] = [idx(bay.s0), idx(bay.s1)];
    // for a right-hand fence the frame runs the other way
    const [a, b] = right ? [t1, t0] : [t0, t1];
    reach[i0] = Math.max(reach[i0], a);
    reach[i1] = Math.max(reach[i1], b);
  }
  if (lay.gateBay) {
    const f = bayFrame(lay.gateBay.s0, lay.gateBay.s1);
    const gz = Math.max(f.g0, f.g1, path.at((lay.gateBay.s0 + lay.gateBay.s1) / 2)[2]);
    const zb = gz + GATE_CLEAR;
    const zt = gz + H;
    const hingeStart = o.hinge === "Start of the path";
    buildGate(parts, style, o, { t: f.t, Lb: f.Lb, ph: gps / 2, zb, zt, hingeLow: hingeStart === !right });
    for (const s of [lay.gateBay.s0, lay.gateBay.s1]) reach[idx(s)] = Math.max(reach[idx(s)], zt);
  }
  // posts
  lay.posts.forEach((p, i) => {
    const P = path.at(p.s);
    const size = p.gate ? gps : ps;
    const bayAfter = lay.bays.find((b) => Math.abs(b.s0 - p.s) < 1e-6);
    const [h0, h1] = bayAfter ? [p.s, Math.min(p.s + 0.01, path.total)] : [Math.max(p.s - 0.01, 0), p.s];
    const heading = rot(path.at(h0), path.at(h1));
    const top = (reach[i] === -Infinity ? P[2] + H : reach[i]) + POST_EXTRA;
    const z0 = P[2] - o.embed;
    const name = `${p.gate ? "Gate post" : "Fence post"} ${wood ? (p.gate ? "6×6" : "4×4") : `${Math.round(size * 1000)} mm`}`;
    parts.push({ cat: "Posts", name, mat: wood ? "wood" : "metal", key: `${name}|${(top - z0).toFixed(3)}`, faces: postFaces(shape, size, z0 - P[2], top - P[2]), t: { at: [P[0], P[1], P[2]], rot: heading } });
    const cap = wood || style === "Wrought iron" ? (style === "Wrought iron" ? "Pyramid" : o.cap) : "None";
    if (cap === "Flat") parts.push({ cat: "Posts", name: "Post cap", mat: wood ? "wood" : "metal", key: `cap|flat|${size}`, faces: boxFaces([-size / 2 - 0.015, -size / 2 - 0.015, top - P[2]], [size / 2 + 0.015, size / 2 + 0.015, top - P[2] + 0.025]), t: { at: [P[0], P[1], P[2]], rot: heading } });
    if (cap === "Pyramid") parts.push({ cat: "Posts", name: "Post cap", mat: wood ? "wood" : "metal", key: `cap|pyr|${size}`, faces: pyramidFaces(0, 0, size + (wood ? 0.03 : 0.012), top - P[2], wood ? 0.05 : 0.04), t: { at: [P[0], P[1], P[2]], rot: heading } });
  });
  return { parts, lay, ps, gps };
}

// ---- settings, forms and the command ---------------------------------------------------------------------------------

const num = (v, lo, hi, d) => (v !== "" && v != null && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);

function settingsFrom(a) {
  const style = pick(a.style, STYLES, STYLES[0]);
  const d = STYLE_DEFAULTS[style];
  return {
    style,
    follow: pick(a.follow, FOLLOW, FOLLOW[0]),
    side: pick(a.side, ["Left", "Right"], "Right"),
    length: num(a.length, 0.5, 200, 10),
    rise: num(a.rise, -3, 3, 0),
    height: num(a.height, 0.5, 2.5, d.height),
    spacing: num(a.spacing, 0.6, 4, d.spacing),
    gap: num(a.gap, d.gap === 0 ? 0 : 0.002, 0.2, d.gap),
    top: pick(a.top, TOPS, "Flat"),
    cap: pick(a.cap, CAPS, "Flat"),
    colour: pick(a.colour, Object.keys(COLOURS), d.colour),
    embed: num(a.embed, 0, 1.2, 0.5),
    gate: pick(a.gate, GATES, GATES[0]),
    gateAt: num(a.gateAt, 0, 200, 2),
    gateWidth: num(a.gateWidth, 0.6, MAX_GATE, 1.0),
    gateType: pick(a.gateType, ["Single", "Double"], "Single"),
    hinge: pick(a.hinge, ["Start of the path", "End of the path"], "Start of the path"),
  };
}

const NOTE = "A fence is a drawing aid: check height limits and permits where you live before you build.";

function colourMaterials(o) {
  const c = COLOURS[o.colour];
  const woody = ["Natural cedar", "Honey pine", "Dark stain", "Weathered grey"].includes(o.colour);
  const rough = o.style === "Picket" && o.colour === "White paint" ? 0.45 : 0.75;
  return { wood: woody ? { name: `Fence: ${o.colour}`, color: c, rough, tex: { size: 128, seed: 6, tile: 1.2 } } : [`Fence: ${o.colour}`, c, rough], metal: [`Fence metal: ${o.colour}`, c, 0.4], ...MATERIALS };
}

async function buildFence(ctx, o, points, closed) {
  const path = makePath(points, closed);
  if (path.total < 0.5) throw new Error("That path is too short for a fence: at least 0.5 m.");
  const { parts, lay } = planFence(o, path);
  if (parts.length > MAX_PARTS) throw new Error(`That fence would have ${parts.length} parts, and the most is ${MAX_PARTS}. Make it shorter, or use wider boards or a bigger gap.`);
  const kit = toolkit(ctx, colourMaterials(o), framer([0, 0, 0], 0));
  await kit.emit(parts);
  const id = await kit.wrap(`Fence: ${o.style}`, ["Posts", "Panels", "Gate"]);
  return { id, parts: parts.length, posts: lay.posts.length, bays: lay.bays.length, length: path.total, gate: !!lay.gateBay };
}

async function askSettings(ctx, fmt, havePath) {
  const first = await askForm(ctx, {
    title: "Fence",
    text: (havePath ? "A fence along the edges you picked." : "A fence along the red axis from the origin (pick edges first to follow a path instead).") + " " + NOTE,
    ok: "Next",
    fields: [
      { id: "style", label: "Style", type: "choice", options: STYLES, value: STYLES[0] },
      ...(havePath ? [] : [
        { id: "length", label: "Length", type: "length", value: 10, min: 0.5, max: 200 },
        { id: "rise", label: "Ground rises by", type: "length", value: 0, min: -3, max: 3, hint: "how much higher the far end is: try 1 m to see it follow a slope" },
      ]),
      { id: "follow", label: "On sloping ground", type: "choice", options: FOLLOW, value: FOLLOW[0] },
      { id: "side", label: "Good side", type: "choice", options: ["Left", "Right"], value: "Right", hint: "the side the boards face, walking the path from its start" },
    ],
  });
  if (!first) return null;
  const d = STYLE_DEFAULTS[pick(first.style, STYLES, STYLES[0])];
  const style = pick(first.style, STYLES, STYLES[0]);
  const second = await askForm(ctx, {
    title: `Fence: ${style.toLowerCase()}`,
    text: "Posts stand at corners and equally between. A gate gets heavier posts either side.",
    ok: "Build",
    fields: [
      { id: "height", label: "Height", type: "length", value: d.height, min: 0.5, max: 2.5 },
      { id: "spacing", label: "Post spacing, at most", type: "length", value: d.spacing, min: 0.6, max: 4 },
      ...(style === "Post and rail" || style === "Mesh" ? [] : [{ id: "gap", label: style === "Horizontal slat" ? "Gap between slats" : style === "Wrought iron" ? "Gap between bars" : style === "Picket" ? "Gap between pickets" : "Gap between boards", type: "length", value: d.gap, min: 0.002, max: 0.2 }]),
      ...(style === "Picket" ? [{ id: "top", label: "Picket top", type: "choice", options: TOPS, value: "Pointed" }] : []),
      ...(["Picket", "Privacy", "Horizontal slat", "Post and rail"].includes(style) ? [{ id: "cap", label: "Post caps", type: "choice", options: CAPS, value: style === "Picket" ? "Pyramid" : "Flat" }] : []),
      { id: "colour", label: "Colour", type: "choice", options: Object.keys(COLOURS), value: d.colour },
      { id: "embed", label: "Posts go into the ground", type: "length", value: 0.5, min: 0, max: 1.2 },
      { id: "gate", label: "Gate", type: "choice", options: GATES, value: GATES[0], section: "Gate" },
      { id: "gateAt", label: "Distance to the gate opening", type: "length", value: 2, min: 0, max: 200, hint: "along the path from its start to the opening, if you chose a distance" },
      { id: "gateWidth", label: "Gate opening", type: "length", value: 1, min: 0.6, max: MAX_GATE, hint: "between the gate posts" },
      { id: "gateType", label: "Gate", type: "choice", options: ["Single", "Double"], value: "Single" },
      { id: "hinge", label: "Hinged at", type: "choice", options: ["Start of the path", "End of the path"], value: "Start of the path" },
    ],
  });
  if (!second) return null;
  return settingsFrom({ ...first, ...second });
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

sketchcraft.command("fence-build", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const edges = (ctx.selection && ctx.selection.edges) || [];
  let points = null;
  let closed = false;
  if (edges.length) {
    const r = await ctx.run({ cmd: "path_points", path: edges });
    if (r && typeof r.error === "string" && /more than \d+ edges/.test(r.error)) return ctx.toast("That path has too many edges (the most is 2,000). Pick fewer edges, or a straighter path.");
    if (!r || r.ok === false || !r.points || r.points.length < 2) return ctx.toast("Those edges aren't one connected path. Pick edges that join end to end, or pick none and type a length.");
    points = r.points;
    closed = !!r.closed;
  }
  const o = await askSettings(ctx, fmt, !!points);
  if (!o) return;
  if (!points) points = [[0, 0, 0], [o.length, 0, o.rise]];
  try {
    ctx.progress("Building the fence…");
    const b = await buildFence(ctx, o, points, closed);
    ctx.select({ groups: [b.id] });
    ctx.toast(`Built ${fmt(b.length)} of ${o.style.toLowerCase()} fence: ${b.posts} posts, ${b.parts} parts${b.gate ? ", with a gate" : ""}. ${NOTE} File › Plugins › Cut list… lists the boards.`);
  } catch (e) {
    ctx.toast(/^(The|That|Those) /.test(e.message) ? e.message : "Couldn't build the fence: " + e.message);
  }
});

sketchcraft.command("fence-sample", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const runs = [
    { style: "Picket", at: [0, 0], to: [9, 0], rise: 0, extra: { gate: GATES[1], gateType: "Single", gateWidth: 1.0, top: "Pointed", cap: "Pyramid" } },
    { style: "Privacy", at: [0, 3], to: [9, 3], rise: 1.2, extra: { follow: FOLLOW[0], cap: "Flat" } },
    { style: "Wrought iron", at: [0, 6], to: [9, 6], rise: 0, extra: { gate: GATES[1], gateType: "Double", gateWidth: 2.4 } },
    { style: "Horizontal slat", at: [0, 9], to: [6, 9], rise: 0.9, extra: { follow: FOLLOW[1] } },
  ];
  try {
    const ids = [];
    for (const r of runs) {
      const o = settingsFrom({ style: r.style, ...r.extra });
      const b = await buildFence(ctx, o, [[r.at[0], r.at[1], 0], [r.to[0], r.to[1], r.rise]], false);
      ids.push(b.id);
    }
    ctx.select({ groups: ids });
    ctx.toast(`Built four sample fences: picket with a gate, privacy up a slope, wrought iron with a double gate, and stepped slats. ${NOTE}`);
  } catch (e) {
    ctx.toast("Couldn't build the sample: " + e.message);
  }
});
