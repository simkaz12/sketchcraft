// Furniture: tables, desks, benches, beds and chairs in three clear styles, with real joinery-like parts.
//
// "Furniture: build…" asks what to make (a dining table, coffee table, side table, desk, bench, bed or chair), the style
// (Shaker: square tapered legs, aprons and planked tops; Mid-century: splayed round legs and soft rounded tops; Modern:
// slim black steel frames and knife-edge slab tops) and the wood, then the sizes, which start at what suits people (a dining
// table 750 mm high, a chair seat 460 mm, a desk 740 mm, a queen mattress 152 × 203 cm). Every part is its own named
// group (Leg, Apron, Top board, Stretcher, Drawer front, Slat...) so Cut list reads it, soft edges are real geometry, and
// woods carry a grain made here (no files, no network), laid the way the board runs. It is built where the floor face you
// picked is (its middle), or beside the origin. One group, one Undo.
//
// "Furniture: sample" builds one of each so you can see them together.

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

const TAU = Math.PI * 2;
const TYPES = ["Dining table", "Coffee table", "Side table", "Desk", "Bench", "Bed", "Chair"];
const STYLES = ["Shaker", "Mid-century", "Modern"];
const WOODS = {
  Oak: [0.72, 0.55, 0.36],
  Walnut: [0.4, 0.27, 0.19],
  Ash: [0.83, 0.74, 0.6],
  Cherry: [0.64, 0.36, 0.24],
  "Painted white": null,
  "Painted black": null,
};
const PAINT = { "Painted white": [0.9, 0.9, 0.87], "Painted black": [0.1, 0.1, 0.11] };
const FABRICS = { Oatmeal: [0.78, 0.72, 0.62], Charcoal: [0.24, 0.25, 0.27], Sage: [0.55, 0.62, 0.52], Terracotta: [0.72, 0.4, 0.3], Navy: [0.17, 0.22, 0.34], Cream: [0.9, 0.87, 0.8] };
const BED_SIZES = {
  "Twin (97 × 191 cm)": [0.97, 1.91],
  "Full (137 × 191 cm)": [1.37, 1.91],
  "Queen (152 × 203 cm)": [1.52, 2.03],
  "King (193 × 203 cm)": [1.93, 2.03],
  "Single (90 × 200 cm)": [0.9, 2.0],
  "Double (140 × 200 cm)": [1.4, 2.0],
  "King (160 × 200 cm)": [1.6, 2.0],
  "Super king (180 × 200 cm)": [1.8, 2.0],
};
const TOP_SHAPES = ["Rectangle", "Rounded rectangle", "Round or oval"];
const SIZES = {
  // length (x), width (y), height (z): what suits people
  "Dining table": { length: 1.8, width: 0.9, height: 0.75, lo: [0.8, 0.6, 0.65], hi: [3.5, 1.3, 0.8] },
  "Coffee table": { length: 1.1, width: 0.6, height: 0.43, lo: [0.5, 0.4, 0.3], hi: [1.6, 1.0, 0.55] },
  "Side table": { length: 0.45, width: 0.45, height: 0.55, lo: [0.3, 0.3, 0.35], hi: [0.8, 0.8, 0.75] },
  Desk: { length: 1.4, width: 0.7, height: 0.74, lo: [0.8, 0.5, 0.7], hi: [2.4, 1.0, 0.78] },
  Bench: { length: 1.2, width: 0.38, height: 0.46, lo: [0.5, 0.25, 0.35], hi: [2.4, 0.6, 0.55] },
};
const DEFAULTS = { type: "Dining table", style: "Shaker", wood: "Oak", fabric: "Oatmeal" };

// ---- shapes: closed shells of outward faces ------------------------------------------------------------------------------

/** a rounded rectangle around the origin, anticlockwise; corners of radius r with n segments each */
function rrectLoop(w, d, r, n = 5) {
  const rr = Math.max(0.0008, Math.min(r, w / 2 - 0.0004, d / 2 - 0.0004));
  const pts = [];
  const cs = [[w / 2 - rr, d / 2 - rr, 0], [-w / 2 + rr, d / 2 - rr, 90], [-w / 2 + rr, -d / 2 + rr, 180], [w / 2 - rr, -d / 2 + rr, 270]];
  for (const [cx, cy, a0] of cs) for (let i = 0; i <= n; i++) pts.push([cx + rr * Math.cos(((a0 + (90 * i) / n) * Math.PI) / 180), cy + rr * Math.sin(((a0 + (90 * i) / n) * Math.PI) / 180)]);
  return pts;
}
const ellipseLoop = (w, d, n = 56) => Array.from({ length: n }, (_, i) => [(Math.max(w, 0.001) / 2) * Math.cos((i / n) * TAU), (Math.max(d, 0.001) / 2) * Math.sin((i / n) * TAU)]);
/** a plan shape: (inset) -> loop. kind "rect" (corner radius r) or "ellipse" */
const planShape = (kind, w, d, r) => (kind === "ellipse" ? (inset) => ellipseLoop(w - 2 * inset, d - 2 * inset) : (inset) => rrectLoop(w - 2 * inset, d - 2 * inset, r - inset));

/** rings (each a list of [x, y, z], anticlockwise from above) lofted into a closed shell */
function loft(rings) {
  const faces = [[...rings[0]].reverse(), rings[rings.length - 1]];
  for (let k = 0; k + 1 < rings.length; k++) {
    const [a, b] = [rings[k], rings[k + 1]];
    for (let i = 0; i < a.length; i++) faces.push([a[i], a[(i + 1) % a.length], b[(i + 1) % a.length], b[i]]);
  }
  return outward(faces);
}

/** a slab from z0 to z1 whose edges are `profile`d: [{ d: inset, z }] from the underside up; `at` is its centre */
function slab(shape, at, profile) {
  return loft(profile.map(({ d, z }) => shape(d).map(([x, y]) => [at[0] + x, at[1] + y, z])));
}
/** the edge profile of a slab: rounded (top radius rt, bottom rb, quarter circles in `seg` steps), or chamfered underneath */
function edgeProfile(z0, z1, { rt = 0, rb = 0, chamfer = null }, seg = 4) {
  const p = [];
  if (chamfer) p.push({ d: chamfer[0], z: z0 }, { d: 0, z: z0 + chamfer[1] });
  else if (rb > 0) for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI / 2; p.push({ d: rb * (1 - Math.sin(a)), z: z0 + rb * (1 - Math.cos(a)) }); }
  else p.push({ d: 0, z: z0 });
  if (rt > 0) for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI / 2; p.push({ d: rt * (1 - Math.cos(a)), z: z1 - rt + rt * Math.sin(a) }); }
  else p.push({ d: 0, z: z1 });
  return p;
}

/** a slab standing up: its plan shape is drawn in x and z (centre `at` = [x, z]) and it is thick in y, from y0 */
const vslab = (shape, at, profile, y0 = 0) => slab(shape, at, profile).map((f) => f.map(([x, z, y]) => [x, y0 + y, z]));
const rect4 = (x0, y0, x1, y1, z) => [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
/** a square leg of size w at (cx, cy) from z0 to z1, tapering to `wb` from `zt` down, on the sides facing `inner` (sx, sy: which way is in) */
function taperLeg(cx, cy, z0, z1, zt, w, wb, sx, sy) {
  const dt = w - wb;
  const h = w / 2;
  const x0 = cx - h + (sx > 0 ? dt : 0);
  const x1 = cx + h - (sx < 0 ? dt : 0);
  const y0 = cy - h + (sy > 0 ? dt : 0);
  const y1 = cy + h - (sy < 0 ? dt : 0);
  return loft([rect4(x0, y0, x1, y1, z0), rect4(cx - h, cy - h, cx + h, cy + h, zt), rect4(cx - h, cy - h, cx + h, cy + h, z1)]);
}
/** a round leg from (x0, y0, z0) radius r0 up to (x1, y1, z1) radius r1 */
function roundLeg(a, r0, b, r1, n = 16) {
  const ring = ([x, y, z], r) => Array.from({ length: n }, (_, i) => [x + r * Math.cos((i / n) * TAU), y + r * Math.sin((i / n) * TAU), z]);
  return loft([ring(a, r0), ring(b, r1)]);
}
/** a cylinder along y, centred at (cx, cz), from y0 to y1 */
const cylY = (cx, cz, r, y0, y1, n = 14) => prismFaces(Array.from({ length: n }, (_, i) => [cx + r * Math.cos((i / n) * TAU), cz + r * Math.sin((i / n) * TAU)]), y0, y1, (u, v, w) => [u, w, v]);
/** faces tipped back by `a` degrees about the x axis through (py, pz): the top leans toward +y */
function tilt(faces, py, pz, a) {
  const [c, s] = [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];
  return faces.map((f) => f.map(([x, y, z]) => [x, py + (y - py) * c + (z - pz) * s, pz - (y - py) * s + (z - pz) * c]));
}
const shift = (faces, dx, dy, dz) => faces.map((f) => f.map(([x, y, z]) => [x + dx, y + dy, z + dz]));

// ---- the parts of one piece -------------------------------------------------------------------------------------------

function newParts() {
  const list = [];
  const add = (cat, name, mat, faces, extra = {}) => {
    const lo = bboxMin(faces);
    const hi = faces.reduce((m, f) => f.reduce((n, p) => [Math.max(n[0], p[0]), Math.max(n[1], p[1]), Math.max(n[2], p[2])], m), [-Infinity, -Infinity, -Infinity]);
    const sz = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
    // the picture lays itself along each face: on a flat top its fibres run across x, so a board long in x takes the turned
    // one; on sides they run along the face, so an upright part takes the turned one too
    const flat = sz[2] < 0.08 && sz[0] > 0.1 && sz[1] > 0.1;
    const grain = extra.grain || (flat ? (sz[0] >= sz[1] ? "v" : "h") : sz[2] > 1.6 * Math.max(sz[0], sz[1]) ? "v" : "h");
    list.push({ cat, name, mat, grain, key: `${name}|${sz.map((v) => v.toFixed(4)).join("|")}|${extra.shape || ""}`, faces });
  };
  const box = (cat, name, mat, a, b) => add(cat, name, mat, boxFaces(a, b));
  return { list, add, box };
}

/** the style's numbers: how thick a top is, how its edges are worked, what the legs look like */
const STYLE = {
  Shaker: { top: 0.03, rt: 0.004, rb: 0, rc: 0.006, planks: true, leg: "taper", inset: 0.04, apron: true },
  "Mid-century": { top: 0.03, rt: 0.008, rb: 0.012, rc: 0.05, planks: false, leg: "round", inset: 0.2, apron: false },
  Modern: { top: 0.04, rt: 0.002, rb: 0, rc: 0.004, planks: false, leg: "steel", inset: 0.07, apron: false, chamfer: [0.035, 0.022] },
};

// ---- tables, desks and benches ------------------------------------------------------------------------------------------

const LEG_W = { "Dining table": 0.06, Desk: 0.05, "Coffee table": 0.05, "Side table": 0.042, Bench: 0.05 };
const APRON_H = { "Dining table": 0.09, Desk: 0.11, "Coffee table": 0.075, "Side table": 0.07, Bench: 0.08 };

function buildTable(P, o, S) {
  const { length: L, width: W, height: H } = o;
  const t = S.top;
  const z0 = H - t;
  const ellipse = o.shape === TOP_SHAPES[2];
  const rc = o.shape === TOP_SHAPES[1] ? Math.min(0.12, Math.min(L, W) * 0.3) : S.rc;
  const shape = planShape(ellipse ? "ellipse" : "rect", L, W, rc);
  const style = o.style;
  const hasDrawers = o.type === "Desk" && o.drawers > 0;
  // the top
  if (S.planks && !ellipse && o.shape === TOP_SHAPES[0]) {
    const n = Math.max(1, Math.round(W / 0.16));
    const bw = o.breadboard ? 0.07 : 0;
    const pw = W / n;
    const edge = edgeProfile(z0, H, { rt: 0.003, rb: 0.0015 }, 2);
    for (let i = 0; i < n; i++) {
      const lenP = L - 2 * bw - (bw ? 0.004 : 0);
      P.add("Top", "Top board", "wood", slab(planShape("rect", lenP, pw - 0.001, 0.0006), [0, -W / 2 + pw * (i + 0.5)], edge));
    }
    if (bw) for (const sx of [-1, 1]) P.add("Top", "Breadboard end", "wood", slab(planShape("rect", bw, W, 0.0006), [sx * (L / 2 - bw / 2), 0], edgeProfile(z0, H, { rt: 0.003, rb: 0.0015 }, 2)));
  } else P.add("Top", "Top", "wood", slab(shape, [0, 0], edgeProfile(z0, H, { rt: S.rt, rb: S.rb, chamfer: S.chamfer || null })));

  // where the legs stand: [x, y] of each leg's centre at the top
  const legW = LEG_W[o.type];
  const three = ellipse && o.type === "Side table";
  let spots;
  if (S.leg === "taper") {
    const inset = o.type === "Side table" ? 0.03 : S.inset;
    const [fx, fy] = ellipse ? [L / 2 * 0.62, W / 2 * 0.62] : [L / 2 - inset - legW / 2, W / 2 - inset - legW / 2];
    spots = [[fx, fy], [-fx, fy], [-fx, -fy], [fx, -fy]];
  } else if (S.leg === "round") {
    const [ix, iy] = [Math.min(S.inset, L * 0.2), Math.min(0.12, W * 0.2)];
    const [fx, fy] = ellipse ? [L / 2 * 0.55, W / 2 * 0.55] : [L / 2 - ix, W / 2 - iy];
    spots = three ? [90, 210, 330].map((a) => [(L / 2) * 0.5 * Math.cos((a * Math.PI) / 180), (W / 2) * 0.5 * Math.sin((a * Math.PI) / 180)]) : [[fx, fy], [-fx, fy], [-fx, -fy], [fx, -fy]];
  } else {
    const [fx, fy] = ellipse ? [L / 2 * 0.6, W / 2 * 0.6] : [L / 2 - S.inset, W / 2 - S.inset];
    spots = [[fx, fy], [-fx, fy], [-fx, -fy], [fx, -fy]];
  }

  const ha = APRON_H[o.type];
  let legInner = null; // the clear distance between legs, x and y, at the top
  if (S.leg === "taper") {
    const w0 = legW;
    const zTaper = z0 - (S.apron ? ha : 0.08);
    for (const [x, y] of spots) P.add("Legs", "Leg", "wood", taperLeg(x, y, 0, z0, zTaper, w0, w0 * 0.62, Math.sign(-x) || 1, Math.sign(-y) || 1));
    const lx = Math.abs(spots[0][0]);
    const ly = Math.abs(spots[0][1]);
    legInner = [2 * (lx - w0 / 2), 2 * (ly - w0 / 2)];
    const ta = 0.02;
    const back = 0.012;
    const zA0 = z0 - ha;
    const yOut = ly + w0 / 2 - back;
    const xOut = lx + w0 / 2 - back;
    if (!hasDrawers) P.box("Aprons", "Apron", "wood", [-(lx - w0 / 2), -yOut, zA0], [lx - w0 / 2, -yOut + ta, z0]);
    P.box("Aprons", "Apron", "wood", [-(lx - w0 / 2), yOut - ta, zA0], [lx - w0 / 2, yOut, z0]);
    for (const sx of [-1, 1]) P.box("Aprons", "Apron", "wood", [sx > 0 ? xOut - ta : -xOut, -(ly - w0 / 2), zA0], [sx > 0 ? xOut : -xOut + ta, ly - w0 / 2, z0]);
    o._front = -yOut;
    o._ha = ha;
    // a low stretcher on benches, a shelf frame on small tables
    if (o.type === "Bench") P.box("Stretchers", "Stretcher", "wood", [-(lx - w0 / 2), -0.011, 0.14], [lx - w0 / 2, 0.011, 0.14 + 0.05]);
    if (o.shelf) for (const sy of [-1, 1]) P.box("Stretchers", "Stretcher", "wood", [-(lx - w0 / 2), sy * (ly - w0 / 2) - (sy > 0 ? 0.02 : 0), 0.12], [lx - w0 / 2, sy * (ly - w0 / 2) + (sy > 0 ? 0 : 0.02), 0.12 + 0.05]);
    if (o.shelf) for (const sx of [-1, 1]) P.box("Stretchers", "Stretcher", "wood", [sx * (lx - w0 / 2) - (sx > 0 ? 0.02 : 0), -(ly - w0 / 2), 0.12], [sx * (lx - w0 / 2) + (sx > 0 ? 0 : 0.02), ly - w0 / 2, 0.12 + 0.05]);
  } else if (S.leg === "round") {
    const r0 = H > 0.6 ? 0.03 : 0.026;
    const legH = z0;
    for (const [x, y] of spots) {
      const [sx, sy] = [Math.sign(x) || 0, Math.sign(y) || 0];
      const k = three ? 1 : 0;
      const bx = k ? x * 1.0 + (x / (Math.hypot(x, y) || 1)) * 0.1 * legH : x + sx * 0.16 * legH;
      const by = k ? y + (y / (Math.hypot(x, y) || 1)) * 0.1 * legH : y + sy * 0.09 * legH;
      P.add("Legs", "Leg", "wood", roundLeg([bx, by, 0], r0 * 0.5, [x, y, legH], r0));
      P.box("Legs", "Leg plate", "wood", [x - 0.045, y - 0.045, z0 - 0.014], [x + 0.045, y + 0.045, z0]);
    }
    const lx = Math.abs(spots[0][0]);
    const ly = Math.abs(spots[0][1]);
    legInner = [2 * (lx - r0), 2 * (ly - r0)];
    o._front = -ly - r0;
    o._ha = 0.1;
  } else {
    const q = 0.04;
    for (const [x, y] of spots) P.box("Legs", "Steel leg", "steel", [x - q / 2, y - q / 2, 0], [x + q / 2, y + q / 2, z0]);
    const lx = Math.abs(spots[0][0]);
    const ly = Math.abs(spots[0][1]);
    legInner = [2 * (lx - q / 2), 2 * (ly - q / 2)];
    const zr = z0 - 0.06;
    if (!hasDrawers) P.box("Frame", "Steel rail", "steel", [-(lx - q / 2), -ly - q / 2, zr], [lx - q / 2, -ly + q / 2, z0]);
    P.box("Frame", "Steel rail", "steel", [-(lx - q / 2), ly - q / 2, zr], [lx - q / 2, ly + q / 2, z0]);
    for (const sx of [-1, 1]) P.box("Frame", "Steel rail", "steel", [sx * lx - q / 2, -(ly - q / 2), zr], [sx * lx + q / 2, ly - q / 2, z0]);
    o._front = -ly - q / 2;
    o._ha = 0.1;
  }

  // a shelf low down, between the legs
  if (o.shelf && o.type !== "Bench") {
    const [ix, iy] = legInner;
    const sw = Math.max(0.1, ix - 0.01);
    const sd = Math.max(0.1, iy - 0.01);
    P.add("Shelf", "Lower shelf", "wood", slab(planShape("rect", sw, sd, 0.01), [0, 0], edgeProfile(0.15, 0.17, { rt: 0.003, rb: 0.002 }, 2)));
  }

  // drawers: shallow ones under the top at the front
  if (hasDrawers) {
    const [lin] = legInner;
    const ha2 = o._ha;
    const n = o.drawers;
    const total = Math.min(lin - 0.16, n === 1 ? 0.6 : 1.1);
    const dw = (total - (n - 1) * 0.03) / n;
    const yf = o._front;
    const zb = z0 - ha2 + (S.apron ? 0.025 : 0.0);
    const zt = z0 - 0.004;
    const db = Math.min(0.45, W - 0.24);
    for (let i = 0; i < n; i++) {
      const cx = -total / 2 + dw / 2 + i * (dw + 0.03);
      const [x0, x1] = [cx - dw / 2, cx + dw / 2];
      P.box("Drawers", "Drawer front", "wood", [x0, yf, zb + 0.003], [x1, yf + 0.018, zt]);
      P.box("Drawers", "Drawer side", "wood", [x0 + 0.003, yf + 0.018, zb + 0.008], [x0 + 0.015, yf + 0.018 + db, zt - 0.012]);
      P.box("Drawers", "Drawer side", "wood", [x1 - 0.015, yf + 0.018, zb + 0.008], [x1 - 0.003, yf + 0.018 + db, zt - 0.012]);
      P.box("Drawers", "Drawer back", "wood", [x0 + 0.015, yf + 0.018 + db - 0.012, zb + 0.008], [x1 - 0.015, yf + 0.018 + db, zt - 0.012]);
      P.box("Drawers", "Drawer bottom", "wood", [x0 + 0.015, yf + 0.018, zb + 0.008], [x1 - 0.015, yf + 0.018 + db - 0.012, zb + 0.016]);
      for (const sx of [x0 - 0.012, x1 + 0.0]) P.box("Drawers", "Drawer runner", "wood", [sx, yf + 0.018, zt - 0.014], [sx + 0.012, yf + 0.018 + db + 0.02, z0]);
      P.add("Drawers", "Drawer pull", style === "Modern" ? "steel" : "brass", cylY(cx, (zb + zt) / 2, 0.014, yf - 0.026, yf, 14), { shape: "pull" });
    }
    if (S.apron) {
      // the front stiles beside the drawers and a rail below them, set into the legs
      const half = lin / 2;
      P.box("Aprons", "Apron", "wood", [-half, yf, z0 - ha2], [-total / 2 - 0.003, yf + 0.02, z0]);
      P.box("Aprons", "Apron", "wood", [total / 2 + 0.003, yf, z0 - ha2], [half, yf + 0.02, z0]);
      P.box("Aprons", "Apron", "wood", [-half, yf, z0 - ha2], [half, yf + 0.02, z0 - ha2 + 0.022]);
    }
  }
  // a cushion on a bench
  if (o.type === "Bench" && o.cushion) P.add("Cushion", "Cushion", "fabric", slab(planShape("rect", L - 0.03, W - 0.02, 0.035), [0, 0], edgeProfile(H, H + 0.055, { rt: 0.022, rb: 0.014 })));
}

// ---- chairs ---------------------------------------------------------------------------------------------------------------

function buildChair(P, o, S) {
  const W = o.width;
  const D = Math.min(0.5, W * 0.95);
  const H = o.seat; // top of the seat
  const style = o.style;
  const backTop = H + 0.43;
  const st = style === "Shaker" ? 0.035 : style === "Mid-century" ? 0.04 : 0.032;
  const z0 = H - st;
  const seatShape = planShape("rect", W, D, style === "Shaker" ? 0.01 : style === "Mid-century" ? 0.07 : 0.015);
  const upholstered = o.upholstered;
  const lw = 0.04;
  if (style === "Shaker") {
    const fx = W / 2 - lw / 2 - 0.012;
    const fy = D / 2 - lw / 2 - 0.012;
    // front legs taper, back posts run up to the top rail
    for (const sx of [-1, 1]) {
      P.add("Legs", "Front leg", "wood", taperLeg(sx * fx, -fy, 0, z0, z0 - 0.06, lw, lw * 0.65, -sx, 1));
      P.box("Legs", "Back post", "wood", [sx * fx - lw / 2, fy - lw / 2, 0], [sx * fx + lw / 2, fy + lw / 2, backTop]);
    }
    const x0 = -(fx - lw / 2);
    const x1 = fx - lw / 2;
    for (const [y, nm] of [[-fy, "Front apron"], [fy, "Back apron"]]) P.box("Aprons", nm, "wood", [x0, y - 0.011, z0 - 0.065], [x1, y + 0.011, z0]);
    for (const sx of [-1, 1]) {
      P.box("Aprons", "Side apron", "wood", [sx * fx - 0.011, -(fy - lw / 2), z0 - 0.065], [sx * fx + 0.011, fy - lw / 2, z0]);
      P.box("Stretchers", "Side stretcher", "wood", [sx * fx - 0.011, -(fy - lw / 2), 0.18], [sx * fx + 0.011, fy - lw / 2, 0.18 + 0.03]);
    }
    P.box("Stretchers", "Rear stretcher", "wood", [x0, fy - 0.011, 0.2], [x1, fy + 0.011, 0.2 + 0.03]);
    // a ladder back: slats, shaped a little by sitting tilted
    const sl = 3;
    for (let i = 0; i < sl; i++) {
      const zb = H + 0.12 + i * 0.1;
      P.box("Back", "Back slat", "wood", [x0, fy - 0.009, zb], [x1, fy + 0.009, zb + 0.07]);
    }
    P.box("Back", "Top rail", "wood", [x0, fy - 0.011, backTop - 0.06], [x1, fy + 0.011, backTop - 0.005]);
  } else if (style === "Mid-century") {
    const r0 = 0.019;
    const fx = W / 2 - 0.07;
    const fy = D / 2 - 0.07;
    const spl = 0.07 * (z0 / 0.45);
    for (const sx of [-1, 1]) {
      P.add("Legs", "Front leg", "wood", roundLeg([sx * (fx + spl), -(fy + spl), 0], r0 * 0.55, [sx * fx, -fy, z0], r0));
      P.add("Legs", "Back leg", "wood", roundLeg([sx * (fx + spl * 0.8), fy + spl * 0.5, 0], r0 * 0.55, [sx * fx, fy, z0], r0));
      P.add("Back", "Back upright", "wood", roundLeg([sx * fx, fy, z0], r0, [sx * (fx - 0.01), fy + 0.07, backTop], r0 * 0.75));
      P.box("Legs", "Leg plate", "wood", [sx * fx - 0.04, -fy - 0.04, z0 - 0.01], [sx * fx + 0.04, -fy + 0.04, z0]);
    }
    // a back panel: a rounded slab, tipped back
    const panelFaces = vslab(planShape("rect", W - 0.12, 0.2, 0.06), [0, 0.1], edgeProfile(0, 0.022, { rt: 0.008, rb: 0.008 }, 3));
    P.add("Back", "Back panel", "wood", shift(tilt(panelFaces, 0, 0, -9), 0, fy + 0.055, backTop - 0.24));
  } else {
    const q = 0.025;
    const fx = W / 2 - 0.03;
    const fy = D / 2 - 0.03;
    for (const sx of [-1, 1]) {
      P.box("Frame", "Steel leg", "steel", [sx * fx - q / 2, -fy - q / 2, 0], [sx * fx + q / 2, -fy + q / 2, z0]);
      P.box("Frame", "Steel back leg", "steel", [sx * fx - q / 2, fy - q / 2, 0], [sx * fx + q / 2, fy + q / 2, backTop - 0.06]);
      P.box("Frame", "Steel rail", "steel", [sx * fx - q / 2, -fy - q / 2, z0 - 0.025], [sx * fx + q / 2, fy + q / 2, z0]);
    }
    P.box("Frame", "Steel cross rail", "steel", [-fx, -fy - q / 2, 0.22], [fx, -fy + q / 2, 0.22 + q]);
    P.box("Frame", "Steel cross rail", "steel", [-fx, fy - q / 2, 0.22], [fx, fy + q / 2, 0.22 + q]);
    const panelFaces = vslab(planShape("rect", W - 0.04, 0.26, 0.04), [0, 0.13], edgeProfile(0, 0.02, { rt: 0.005, rb: 0.005 }, 2));
    P.add("Back", "Back panel", "wood", shift(tilt(panelFaces, 0, 0, -6), 0, fy + 0.03, backTop - 0.33));
  }
  // the seat
  const seatEdge = edgeProfile(z0, H, { rt: style === "Mid-century" ? 0.012 : 0.006, rb: style === "Mid-century" ? 0.014 : 0.003, chamfer: style === "Modern" ? [0.02, 0.016] : null }, 3);
  const dx = style === "Shaker" ? 0 : 0;
  P.add("Seat", "Seat", "wood", slab(seatShape, [dx, 0], seatEdge));
  if (upholstered) P.add("Seat", "Seat cushion", "fabric", slab(planShape("rect", W - 0.05, D - 0.07, 0.03), [0, -0.005], edgeProfile(H, H + 0.04, { rt: 0.017, rb: 0.01 })));
}

// ---- beds -----------------------------------------------------------------------------------------------------------------

function buildBed(P, o, S) {
  const [mw, ml] = BED_SIZES[o.size];
  const style = o.style;
  const rail = 0.04;
  const W = mw + 2 * rail + 0.012;
  const lenIn = ml + 0.012;
  const yH = lenIn / 2; // head end (+y)
  const zRail = 0.1;
  const zSlat = 0.24;
  const frameTop = 0.3;
  const hb = o.headboard;
  const legW = style === "Shaker" ? 0.07 : 0.05;
  // the head end
  if (style === "Shaker") {
    for (const sy of [-1, 1]) {
      const ph = sy > 0 ? hb : 0.62;
      for (const sx of [-1, 1]) P.add("Posts", sy > 0 ? "Head post" : "Foot post", "wood", taperLeg(sx * (W / 2 - legW / 2 + 0.002), sy * (yH + 0.03), 0, ph, 0.2, legW, legW * 0.8, -sx, -sy));
      const panelZ0 = 0.28;
      P.box("Head and foot", sy > 0 ? "Headboard rail" : "Footboard rail", "wood", [-(W / 2 - legW), sy * (yH + 0.03) - 0.02, panelZ0], [W / 2 - legW, sy * (yH + 0.03) + 0.02, panelZ0 + 0.09]);
      P.box("Head and foot", sy > 0 ? "Headboard top rail" : "Footboard top rail", "wood", [-(W / 2 - legW), sy * (yH + 0.03) - 0.025, (sy > 0 ? hb : 0.62) - 0.1], [W / 2 - legW, sy * (yH + 0.03) + 0.025, (sy > 0 ? hb : 0.62) - 0.02]);
      const n = Math.round((W - 2 * legW) / 0.1);
      const pw = (W - 2 * legW) / n;
      for (let i = 0; i < n; i++) {
        const x0 = -(W / 2 - legW) + i * pw;
        P.box("Head and foot", sy > 0 ? "Headboard spindle" : "Footboard spindle", "wood", [x0 + pw / 2 - 0.015, sy * (yH + 0.03) - 0.015, panelZ0 + 0.09], [x0 + pw / 2 + 0.015, sy * (yH + 0.03) + 0.015, (sy > 0 ? hb : 0.62) - 0.1]);
      }
    }
  } else if (style === "Mid-century") {
    // splayed round legs, a wide curved headboard on two uprights, no footboard
    const r0 = 0.027;
    const [fx, fy] = [W / 2 - 0.06, yH - 0.06];
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
      const spl = 0.07;
      P.add("Legs", "Leg", "wood", roundLeg([sx * (fx + spl), sy * (fy + spl), 0], r0 * 0.55, [sx * fx, sy * fy, zRail + 0.15], r0));
    }
    P.add("Head and foot", "Headboard", "wood", vslab(planShape("rect", W + 0.04, hb - 0.3, 0.1), [0, 0.3 + (hb - 0.3) / 2], edgeProfile(0, 0.04, { rt: 0.015, rb: 0.015 }, 3), yH));
  } else {
    // a low platform with a tall slab headboard
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) P.box("Feet", "Foot", "steel", [sx * (W / 2 - 0.08) - 0.025, sy * (yH - 0.08) - 0.025, 0], [sx * (W / 2 - 0.08) + 0.025, sy * (yH - 0.08) + 0.025, zRail]);
    P.add("Head and foot", "Headboard", "wood", vslab(planShape("rect", W + 0.1, hb - 0.12, 0.012), [0, 0.12 + (hb - 0.12) / 2], edgeProfile(0, 0.06, { rt: 0.003, rb: 0.003, chamfer: [0.02, 0.02] }, 2), yH));
  }
  // side rails, slats, centre support
  const yEnd = style === "Modern" || style === "Mid-century" ? yH : yH + 0.03 - legW / 2;
  const yFoot = style === "Shaker" ? -(yH + 0.03 - legW / 2) : -yH;
  const zr0 = style === "Modern" ? zRail : zRail + 0.1;
  const zr1 = style === "Modern" ? frameTop : frameTop + 0.02;
  for (const sx of [-1, 1]) P.add("Rails", "Side rail", "wood", slab(planShape("rect", rail, yEnd - yFoot, 0.002), [sx * (W / 2 - rail / 2), (yEnd + yFoot) / 2], edgeProfile(zr0, zr1, { rt: 0.004 }, 2)));
  for (const sx of [-1, 1]) P.box("Rails", "Slat cleat", "wood", [sx > 0 ? mw / 2 - 0.024 : -(mw / 2 + 0.006), yFoot, zSlat - 0.04], [sx > 0 ? mw / 2 + 0.006 : -(mw / 2 - 0.024), yEnd, zSlat]);
  const nSlat = Math.floor((ml - 0.04) / 0.1);
  const pitch = (ml - 0.04) / nSlat;
  for (let i = 0; i < nSlat; i++) {
    const yc = -ml / 2 + 0.02 + pitch * (i + 0.5);
    P.box("Slats", "Slat", "wood", [-(mw / 2 + 0.004), yc - 0.035, zSlat], [mw / 2 + 0.004, yc + 0.035, zSlat + 0.02]);
  }
  if (mw > 1.2) {
    P.box("Rails", "Centre rail", "wood", [-0.025, yFoot, zSlat - 0.06], [0.025, yEnd, zSlat]);
    P.box("Rails", "Centre leg", "wood", [-0.025, -0.025, 0], [0.025, 0.025, zSlat - 0.06]);
  }
  // mattress, then bedding
  const zm0 = zSlat + 0.02;
  const mt = 0.24;
  const mat = planShape("rect", mw, ml - 0.005, 0.03);
  P.add("Bedding", "Mattress", "mattress", slab(mat, [0, 0.0], edgeProfile(zm0, zm0 + mt, { rt: 0.04, rb: 0.012 }, 4)));
  if (o.bedding) {
    const np = mw > 1.2 ? 2 : 1;
    const pw = Math.min(0.66, (mw - 0.1) / np);
    for (let i = 0; i < np; i++) {
      const cx = np === 1 ? 0 : (i - 0.5) * (pw + 0.03);
      const pillow = tilt(slab(planShape("rect", pw, 0.42, 0.12), [0, 0], edgeProfile(0, 0.13, { rt: 0.06, rb: 0.06 }, 4)), 0, 0, 0);
      P.add("Bedding", "Pillow", "pillow", shift(tilt(pillow, 0, 0, -12), cx, ml / 2 - 0.3, zm0 + mt - 0.01));
    }
    // a blanket laid over the foot two thirds, hanging a little at the sides (and at the foot, unless a footboard is there)
    const bl = ml * 0.62;
    const yf = style === "Shaker" ? -ml / 2 + 0.01 : -ml / 2 - 0.05;
    const yh = -ml / 2 + bl;
    const bw = mw + 0.1;
    P.add("Bedding", "Blanket", "fabric", slab(planShape("rect", bw, yh - yf, 0.06), [0, (yh + yf) / 2], edgeProfile(zm0 + mt * 0.5, zm0 + mt + 0.03, { rt: 0.022, rb: 0.012 }, 3)));
    P.add("Bedding", "Blanket fold", "fabric", slab(planShape("rect", bw - 0.02, 0.16, 0.05), [0, yh - 0.08], edgeProfile(zm0 + mt + 0.02, zm0 + mt + 0.05, { rt: 0.012, rb: 0.008 }, 3)));
  }
}

// ---- settings -------------------------------------------------------------------------------------------------------------

const num = (v, lo, hi, d, what, fmt) => {
  if (v === "" || v == null) return d;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`The ${what} isn't a number.`);
  if (n < lo - 1e-9 || n > hi + 1e-9) throw new Error(`The ${what} must be between ${fmt(lo)} and ${fmt(hi)}.`);
  return n;
};
const pick = (v, list, d) => (list.includes(v) ? v : d);

const BED_SIZE_NAMES = Object.keys(BED_SIZES);
const NOTE = "Sizes follow common ones for people (a dining table 75 cm high, a chair seat 46 cm, a queen mattress 152 × 203 cm). Check them against your own.";

function settingsFrom(a, fmt) {
  const type = pick(a.type, TYPES, DEFAULTS.type);
  const style = pick(a.style, STYLES, DEFAULTS.style);
  const o = { type, style, wood: pick(a.wood, Object.keys(WOODS), style === "Modern" ? "Ash" : style === "Mid-century" ? "Walnut" : "Oak"), fabric: pick(a.fabric, Object.keys(FABRICS), DEFAULTS.fabric) };
  if (SIZES[type]) {
    const d = SIZES[type];
    o.length = num(a.length, d.lo[0], d.hi[0], d.length, "length", fmt);
    o.width = num(a.width, d.lo[1], d.hi[1], d.width, "width", fmt);
    o.height = num(a.height, d.lo[2], d.hi[2], d.height, "height", fmt);
    if (type === "Desk" || type === "Dining table") {
      // a top that is longer than it is wide, and legs that are not wider than the top
      if (o.length < o.width) throw new Error("The length must be at least the width. Turn the piece instead of swapping them.");
    }
    o.shape = pick(a.shape, TOP_SHAPES, TOP_SHAPES[0]);
    o.breadboard = a.breadboard === true || a.breadboard === "true";
    o.shelf = a.shelf === true || a.shelf === "true";
    o.drawers = type === "Desk" ? Math.round(num(a.drawers, 0, 3, 1, "number of drawers", String)) : 0;
    o.cushion = a.cushion === true || a.cushion === "true";
    if (o.shape !== TOP_SHAPES[0] && o.length < 0.2) throw new Error("The top is too small for that shape.");
    if (type === "Bench" && o.shape !== TOP_SHAPES[0]) o.shape = TOP_SHAPES[0];
    if (type === "Desk" && o.shape === TOP_SHAPES[2]) o.shape = TOP_SHAPES[1];
  } else if (type === "Chair") {
    o.seat = num(a.seat, 0.35, 0.55, 0.46, "seat height", fmt);
    o.width = num(a.width, 0.38, 0.6, 0.46, "chair width", fmt);
    o.upholstered = a.upholstered === true || a.upholstered === "true";
  } else {
    o.size = pick(a.size, BED_SIZE_NAMES, "Queen (152 × 203 cm)");
    o.headboard = num(a.headboard, 0.6, 1.6, style === "Shaker" ? 1.2 : style === "Mid-century" ? 0.95 : 1.1, "headboard height", fmt);
    o.bedding = !(a.bedding === false || a.bedding === "false");
  }
  return o;
}

function woodMaterials(o) {
  const seeds = { Oak: 3, Walnut: 5, Ash: 7, Cherry: 11 };
  const painted = PAINT[o.wood];
  const wood = painted
    ? [`Furniture: ${o.wood}`, painted, 0.5]
    : { name: `Furniture: ${o.wood}`, color: WOODS[o.wood], rough: 0.55, tex: { size: 128, seed: seeds[o.wood], tile: 1.2 } };
  return {
    wood,
    steel: ["Furniture: black steel", [0.08, 0.08, 0.09], 0.45],
    brass: ["Furniture: brass", [0.74, 0.58, 0.28], 0.35],
    fabric: [`Furniture: ${o.fabric}`, FABRICS[o.fabric], 0.95],
    mattress: ["Furniture: mattress linen", [0.93, 0.92, 0.89], 0.95],
    pillow: ["Furniture: pillow linen", [0.96, 0.95, 0.92], 0.95],
  };
}

async function buildPiece(ctx, o, at, angle) {
  const P = newParts();
  const S = STYLE[o.style];
  const t0 = o.type;
  if (SIZES[t0]) buildTable(P, o, S);
  else if (t0 === "Chair") buildChair(P, o, S);
  else buildBed(P, o, S);
  if (P.list.length > 600) throw new Error("That piece would have too many parts.");
  const kit = toolkit(ctx, woodMaterials(o), framer(at, angle));
  await kit.emit(P.list);
  const id = await kit.wrap(`${t0}: ${o.style}`, ["Top", "Legs", "Frame", "Posts", "Head and foot", "Rails", "Slats", "Aprons", "Stretchers", "Shelf", "Drawers", "Back", "Seat", "Cushion", "Feet", "Bedding"]);
  return { id, parts: P.list.length };
}

async function askSettings(ctx, fmt, type0) {
  const first = await askForm(ctx, {
    title: "Furniture",
    text: "A table, desk, bench, bed or chair. " + NOTE,
    ok: "Next",
    fields: [
      { id: "type", label: "Make", type: "choice", options: TYPES, value: type0 || DEFAULTS.type },
      { id: "style", label: "Style", type: "choice", options: STYLES, value: DEFAULTS.style, hint: "Shaker: tapered legs and aprons. Mid-century: splayed round legs, soft edges. Modern: black steel, slab tops." },
      { id: "wood", label: "Wood", type: "choice", options: Object.keys(WOODS), value: "Oak" },
    ],
  });
  if (!first) return null;
  const type = pick(first.type, TYPES, DEFAULTS.type);
  const d = SIZES[type];
  const fields = [];
  if (d) {
    fields.push({ id: "length", label: "Length", type: "length", value: d.length, min: d.lo[0], max: d.hi[0] });
    fields.push({ id: "width", label: "Width", type: "length", value: d.width, min: d.lo[1], max: d.hi[1] });
    fields.push({ id: "height", label: "Height", type: "length", value: d.height, min: d.lo[2], max: d.hi[2] });
    if (type !== "Bench" && type !== "Desk") fields.push({ id: "shape", label: "Top shape", type: "choice", options: TOP_SHAPES, value: TOP_SHAPES[0] });
    if (type === "Dining table" || type === "Desk") fields.push({ id: "breadboard", label: "Breadboard ends (Shaker)", type: "check", value: false, hint: "cross-grain boards capping the planked top" });
    if (type === "Coffee table" || type === "Side table") fields.push({ id: "shelf", label: "Lower shelf", type: "check", value: false });
    if (type === "Desk") fields.push({ id: "drawers", label: "Drawers", type: "number", value: 1, min: 0, max: 3 });
    if (type === "Bench") fields.push({ id: "cushion", label: "Cushion", type: "check", value: false }, { id: "fabric", label: "Cushion colour", type: "choice", options: Object.keys(FABRICS), value: "Oatmeal" });
  } else if (type === "Chair") {
    fields.push({ id: "seat", label: "Seat height", type: "length", value: 0.46, min: 0.35, max: 0.55 });
    fields.push({ id: "width", label: "Width", type: "length", value: 0.46, min: 0.38, max: 0.6 });
    fields.push({ id: "upholstered", label: "Upholstered seat", type: "check", value: false });
    fields.push({ id: "fabric", label: "Seat colour", type: "choice", options: Object.keys(FABRICS), value: "Oatmeal" });
  } else {
    fields.push({ id: "size", label: "Mattress", type: "choice", options: BED_SIZE_NAMES, value: "Queen (152 × 203 cm)" });
    fields.push({ id: "headboard", label: "Headboard height", type: "length", value: first.style === "Shaker" ? 1.2 : first.style === "Mid-century" ? 0.95 : 1.1, min: 0.6, max: 1.6 });
    fields.push({ id: "bedding", label: "Pillows and blanket", type: "check", value: true });
    fields.push({ id: "fabric", label: "Blanket colour", type: "choice", options: Object.keys(FABRICS), value: "Sage" });
  }
  const second = await askForm(ctx, { title: `${type}: ${String(first.style || "").toLowerCase()}`, text: "Sizes start at what suits people. Change any you like.", ok: "Build", fields });
  if (!second) return null;
  return settingsFrom({ ...first, ...second, type }, fmt);
}

async function faceCentre(ctx, id) {
  const r = await ctx.run({ cmd: "faces", outlines: true });
  const f = ((r && r.faces) || []).find((x) => x.id === id);
  if (!f || !f.outer || f.outer.length < 3) return { error: "Couldn't read that face. Pick a face in the main model." };
  const zs = f.outer.map((p) => p[2]);
  if (Math.max(...zs) - Math.min(...zs) > 0.005) return { error: "That face isn't level. Pick a flat floor face, or pick nothing." };
  const xs = f.outer.map((p) => p[0]);
  const ys = f.outer.map((p) => p[1]);
  return { at: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, zs[0]] };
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

sketchcraft.command("furniture-build", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const sel = (ctx.selection && ctx.selection.faces) || [];
  let at = [0, 0, 0];
  if (sel.length > 1) return ctx.toast("Pick one floor face to build on, or none to build beside the origin.");
  if (sel.length === 1) {
    const f = await faceCentre(ctx, sel[0]);
    if (f.error) return ctx.toast(f.error);
    at = f.at;
  }
  try {
    const o = await askSettings(ctx, fmt);
    if (!o) return;
    ctx.progress("Building…");
    const b = await buildPiece(ctx, o, at, 0);
    ctx.select({ groups: [b.id] });
    ctx.toast(`Built a ${o.style.toLowerCase()} ${o.type.toLowerCase()} in ${o.wood.toLowerCase()}: ${b.parts} parts. File › Plugins › Cut list… lists the boards.`);
  } catch (e) {
    ctx.toast(/^(The|That|Those) /.test(e.message) ? e.message : "Couldn't build it: " + e.message);
  }
});

sketchcraft.command("furniture-sample", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const set = [
    { type: "Dining table", style: "Shaker", wood: "Oak", at: [0, 0], breadboard: true },
    { type: "Chair", style: "Shaker", wood: "Oak", at: [-0.5, -1.3] },
    { type: "Coffee table", style: "Mid-century", wood: "Walnut", at: [3.2, 0], shelf: true },
    { type: "Desk", style: "Modern", wood: "Ash", at: [0, 3.2], drawers: 2 },
    { type: "Bench", style: "Shaker", wood: "Oak", at: [3.2, 2.6], cushion: true },
    { type: "Bed", style: "Mid-century", wood: "Walnut", at: [6.2, 1.4], size: "Queen (152 × 203 cm)" },
  ];
  try {
    const ids = [];
    for (const s of set) {
      const o = settingsFrom(s, fmt);
      const b = await buildPiece(ctx, o, [s.at[0], s.at[1], 0], 0);
      ids.push(b.id);
    }
    ctx.select({ groups: ids });
    ctx.toast("Built six sample pieces: a dining table with a chair, a coffee table, a desk, a bench and a bed.");
  } catch (e) {
    ctx.toast("Couldn't build the sample: " + e.message);
  }
});
