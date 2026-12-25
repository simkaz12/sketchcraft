// Trees and plants: grow a tree, palm, shrub, hedge, grass clump or potted plant from a seed. The same seed always grows
// the same plant. The branches are real tapering tubes, the leaves are lumpy clumps and ribbons, and the result is one
// component (so the Scatter plugin can spread it) with its bark and leaves as separate, painted groups.
//
// Everything below the sketchcraft.command lines is plain working-out on lists of points (no engine), so it can be
// tested on its own: growPlant(options) returns { parts, triangles, height, spread }.

const KINDS = ["Broadleaf tree", "Conifer", "Palm", "Birch", "Willow", "Shrub", "Hedge", "Grass clump", "Potted plant"];
const SEASONS = ["Spring", "Summer", "Autumn", "Winter"];
const LEAF_COLOURS = ["Natural", "Fresh green", "Deep green", "Gold", "Red", "Purple", "Silver blue"];
const FLOWERS = ["None", "White", "Pink", "Yellow", "Red", "Purple", "Orange"];
const DETAILS = ["Low poly", "Medium", "Detailed"];
const POT_PLANTS = ["Bushy", "Fern", "Spiky leaves", "Small tree"];
const POTS = ["Terracotta", "White", "Charcoal"];
const CONIFER_STYLES = ["Spruce", "Pine", "Cypress"];

/** A typical height and spread (metres) for each kind, used when the form says 0. */
const TYPICAL = {
  "Broadleaf tree": [9, 7],
  Conifer: [12, 5],
  Palm: [8, 5],
  Birch: [10, 4.5],
  Willow: [9, 9],
  Shrub: [1.2, 1.5],
  Hedge: [1.5, 0.7],
  "Grass clump": [0.9, 0.7],
  "Potted plant": [1.2, 0.6],
};
const LIMITS = { "Broadleaf tree": [1, 40], Conifer: [1, 50], Palm: [1.5, 30], Birch: [1, 30], Willow: [2, 30], Shrub: [0.2, 6], Hedge: [0.2, 6], "Grass clump": [0.1, 3], "Potted plant": [0.2, 3] };
const MAX_TRIANGLES = 60000;
const MAX_VARIANTS = 8;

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

sketchcraft.command("plants", async (ctx) => {
  const sel = ctx.selection || {};
  let o = {
    kind: "Broadleaf tree",
    seed: 1,
    height: 0,
    spread: 0,
    hedgeLength: 4,
    season: "Summer",
    leaf: "Natural",
    flowers: "None",
    detail: "Medium",
    style: "Spruce",
    potPlant: "Bushy",
    pot: "Terracotta",
    count: 1,
    name: "",
  };
  const a = await askForm(ctx, {
    title: "Trees and plants",
    text: "Grows a plant from a seed. The same seed grows the same plant; change it for another. Each one is a component, so Scatter can spread it.",
    ok: "Grow",
    fields: [
      { id: "kind", label: "Plant", type: "choice", options: KINDS, value: o.kind, section: "The plant" },
      { id: "seed", label: "Seed", type: "number", value: o.seed, min: 0, max: 999999, hint: "Each seed is a different plant" },
      { id: "height", label: "Height", type: "length", value: o.height, min: 0, max: 50, hint: "0 uses a typical size: tree 9 m, conifer 12 m, palm 8 m, shrub 1.2 m, grass 0.9 m" },
      { id: "spread", label: "Spread", type: "length", value: o.spread, min: 0, max: 50, hint: "How wide it grows. 0 uses a typical size. For a hedge this is its thickness" },
      { id: "hedgeLength", label: "Hedge length", type: "length", value: o.hedgeLength, min: 0.2, max: 60, hint: "Hedges only" },
      { id: "style", label: "Conifer shape", type: "choice", options: CONIFER_STYLES, value: o.style, hint: "Conifers only" },
      { id: "potPlant", label: "Pot plant", type: "choice", options: POT_PLANTS, value: o.potPlant, section: "Potted plants" },
      { id: "pot", label: "Pot", type: "choice", options: POTS, value: o.pot },
      { id: "season", label: "Season", type: "choice", options: SEASONS, value: o.season, section: "Colour" },
      { id: "leaf", label: "Leaf colour", type: "choice", options: LEAF_COLOURS, value: o.leaf, hint: "Natural follows the season" },
      { id: "flowers", label: "Flowers", type: "choice", options: FLOWERS, value: o.flowers },
      { id: "detail", label: "Detail", type: "choice", options: DETAILS, value: o.detail, section: "Size of the model", hint: "Low poly is about a thousand triangles or fewer, detailed several thousand. The count is shown when it is built" },
      { id: "count", label: "How many", type: "number", value: o.count, min: 1, max: MAX_VARIANTS, hint: "More than one grows different plants (seed, seed + 1, ...) side by side, handy for Scatter" },
      { id: "name", label: "Name", type: "text", value: o.name, hint: "Leave empty for a name from the plant" },
    ],
  });
  if (!a) return;
  o = { ...o, ...a, seed: Math.round(a.seed), count: Math.max(1, Math.min(MAX_VARIANTS, Math.round(a.count) || 1)), name: (a.name || "").trim() };

  const bad = checkOptions(o);
  if (bad) return ctx.toast(bad);

  // where it goes: on the middle of a picked face, or at the model's origin
  let at = [0, 0, 0];
  let where = "at the origin";
  if ((sel.faces || []).length === 1) {
    const r = await ctx.run({ cmd: "faces", outlines: false });
    const f = r.ok ? (r.faces || []).find((x) => x.id === sel.faces[0]) : null;
    if (f && f.center) {
      at = f.center.slice();
      where = "on the picked face";
    }
  }

  const grown = [];
  for (let k = 0; k < o.count; k++) {
    const p = growPlant({ ...o, seed: o.seed + k });
    if (p.error) return ctx.toast(p.error);
    if (p.triangles > MAX_TRIANGLES) return ctx.toast(`That would be ${p.triangles.toLocaleString("en-US")} triangles; the most is ${MAX_TRIANGLES.toLocaleString("en-US")}. Pick a lower detail or a smaller plant.`);
    grown.push(p);
  }

  const made = [];
  let x = 0;
  for (let k = 0; k < grown.length; k++) {
    const p = grown[k];
    const w = Math.max(p.spread, 0.3);
    if (k > 0) x += w / 2 + 0.2;
    const name = o.name ? (o.count > 1 ? `${o.name} ${k + 1}` : o.name) : plantName(o, o.seed + k);
    const id = await buildPlant(ctx, p, name, [at[0] + x, at[1], at[2]]);
    if (!id) return ctx.toast("Couldn't build the plant.");
    made.push(id);
    x += w / 2;
  }
  ctx.select({ instances: made });
  const total = grown.reduce((n, p) => n + p.triangles, 0);
  const g0 = grown[0];
  ctx.show({
    title: o.count === 1 ? plantName(o, o.seed) : `${o.count} ${o.kind.toLowerCase()}s`,
    text: `${o.count === 1 ? "Grown" : "Grown, side by side"} ${where}: ${fmtLen(g0.height, ctx.units)} tall, ${fmtLen(g0.spread, ctx.units)} wide. ${total.toLocaleString("en-US")} triangles in all. To spread them, select the component and some faces, then File > Plugins > Scatter.`,
    table: { columns: ["Part", "Triangles"], rows: g0.parts.map((q) => [q.name, q.faces.reduce((n, f) => n + f.length - 2, 0)]) },
  });
  ctx.toast(`${o.count === 1 ? "A" : o.count} ${o.kind.toLowerCase()}${o.count === 1 ? "" : "s"}, ${total.toLocaleString("en-US")} triangles.`);
});

sketchcraft.command("plants-sample", async (ctx) => {
  // one of each kind in a row on a lawn
  const base = { kind: "", seed: 3, height: 0, spread: 0, hedgeLength: 3, season: "Summer", leaf: "Natural", flowers: "None", detail: "Medium", style: "Spruce", potPlant: "Fern", pot: "Terracotta" };
  const row = [
    { kind: "Hedge", hedgeLength: 3.5 },
    { kind: "Conifer" },
    { kind: "Broadleaf tree", seed: 4 },
    { kind: "Birch" },
    { kind: "Willow" },
    { kind: "Palm" },
    { kind: "Shrub", flowers: "Pink" },
    { kind: "Grass clump" },
    { kind: "Potted plant" },
  ];
  const made = [];
  let x = 0;
  let total = 0;
  for (const r of row) {
    const p = growPlant({ ...base, ...r });
    const w = Math.max(p.spread, 0.6);
    x += w / 2;
    const id = await buildPlant(ctx, p, plantName({ ...base, ...r }, 3), [x, 0, 0]);
    if (id) made.push(id);
    total += p.triangles;
    x += w / 2 + 0.8;
  }
  ctx.select({ instances: made });
  ctx.toast(`${made.length} plants, ${total.toLocaleString("en-US")} triangles. Select one and some faces, then File > Plugins > Scatter.`);
});

function checkOptions(o) {
  if (!KINDS.includes(o.kind)) return "Pick a plant from the list.";
  const [lo, hi] = LIMITS[o.kind];
  if (o.height && (o.height < lo || o.height > hi)) return `A ${o.kind.toLowerCase()} can be ${lo} to ${hi} m tall. Use 0 for a typical size.`;
  if (o.spread && (o.spread < lo * 0.2 || o.spread > hi * 1.5)) return `A ${o.kind.toLowerCase()} can be ${+(lo * 0.2).toFixed(2)} to ${hi * 1.5} m wide. Use 0 for a typical size.`;
  if (o.kind === "Hedge" && !(o.hedgeLength >= 0.2 && o.hedgeLength <= 60)) return "A hedge can be 0.2 to 60 m long.";
  if (!(o.seed >= 0 && o.seed <= 999999)) return "The seed is a whole number from 0 to 999999.";
  return "";
}

function plantName(o, seed) {
  const base = o.kind === "Grass clump" ? "Grass" : o.kind === "Potted plant" ? "Potted plant" : o.kind;
  return `${base} ${seed}`;
}

/** Make a plant's parts into one component, move it to `at`, and answer its placement's id. */
async function buildPlant(ctx, plant, name, at) {
  const mats = new Set();
  for (const part of plant.parts) {
    if (mats.has(part.material.name)) continue;
    mats.add(part.material.name);
    await ctx.run({ cmd: "material", name: part.material.name, color: part.material.color, roughness: part.material.rough ?? 0.9, metalness: 0 });
    const bm = part.backMaterial;
    if (bm && !mats.has(bm.name)) {
      mats.add(bm.name);
      await ctx.run({ cmd: "material", name: bm.name, color: bm.color, roughness: bm.rough ?? 0.9, metalness: 0 });
    }
  }
  if (ctx.progress) ctx.progress(`Building ${plant.parts.reduce((n, p) => n + tris(p), 0).toLocaleString("en-US")} triangles...`);
  const outer = await ctx.run({ cmd: "begin_group", name });
  if (!outer.ok) return null;
  const inner = [];
  try {
    for (const part of plant.parts) {
      if (!part.faces.length) continue;
      const g = await ctx.run({ cmd: "begin_group", name: part.name });
      if (!g.ok) continue;
      const faceIds = [];
      for (let at = 0; at < part.faces.length; at += 20000) {
        const r = await ctx.run({ cmd: "polygons", exact: true, items: part.faces.slice(at, at + 20000) });
        if (r.ok) for (const f of r.faces) if (f != null) faceIds.push(f);
      }
      await ctx.run({ cmd: "end_group" });
      inner.push(g.group);
      await ctx.run({ cmd: "paint", ids: [g.group], material: part.material.name });
      if ((part.twoSided || part.backMaterial) && faceIds.length) await ctx.run({ cmd: "paint", ids: faceIds, material: (part.backMaterial || part.material).name, back: true });
      if (part.soften) await ctx.run({ cmd: "soften", ids: [g.group] });
    }
  } finally {
    await ctx.run({ cmd: "end_group" });
  }
  const c = await ctx.run({ cmd: "make_component", ids: [outer.group], name });
  if (!c.ok) return null;
  if (at[0] || at[1] || at[2]) await ctx.run({ cmd: "move", ids: [c.instance], by: at });
  return c.instance;
}

// ---- the working-out (plain functions, no engine) -----------------------------------------------------------------

/** A seeded random number generator (mulberry32): the same seed always gives the same run of numbers. */
function rng(seed) {
  let a = (Math.round(seed) >>> 0) + 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r, a, b) => a + (b - a) * r();
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const round6 = (p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6, Math.round(p[2] * 1e6) / 1e6];
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** `v` turned about the unit axis `k` by `a` radians. */
function rotateAbout(v, k, a) {
  const c = Math.cos(a), s = Math.sin(a);
  const kv = cross(k, v);
  const kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}

/** Two unit vectors u, v with u x v = d (d a unit vector). */
function frameOf(d) {
  const ref = Math.abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const u = norm(cross(d, ref));
  return [u, cross(d, u)];
}

/** hex "#rrggbb" or [r,g,b] 0..255 to [r,g,b] 0..1 */
const rgb = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const hex = (c) => "#" + c.map((x) => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, "0")).join("");
const material = (name, color, rough) => ({ name: `${name} ${hex(color).slice(1)}`, color, rough });

/** A part: a named list of polygons (each a list of [x, y, z], counter-clockwise seen from outside). */
function newPart(name, mat, flags = {}) {
  return { name, material: mat, faces: [], ...flags };
}
const tris = (part) => part.faces.reduce((n, f) => n + f.length - 2, 0);

/**
 * Skin a list of rings (each a list of points, all the same length, or a single point for a tip) into triangles, with
 * the ends capped. The rings must go counter-clockwise seen from the end the tube is heading to.
 */
function skin(part, rings) {
  const n = rings.length;
  const F = part.faces;
  for (let i = 0; i + 1 < n; i++) {
    const A = rings[i], B = rings[i + 1];
    const sides = Math.max(A.length, B.length);
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      if (A.length === 1) F.push([A[0], B[k1], B[k]]);
      else if (B.length === 1) F.push([A[k], A[k1], B[0]]);
      else {
        F.push([A[k], A[k1], B[k1]]);
        F.push([A[k], B[k1], B[k]]);
      }
    }
  }
  if (rings[0].length > 1) F.push(rings[0].slice().reverse());
  if (rings[n - 1].length > 1) F.push(rings[n - 1].slice());
}

/**
 * A tube along `pts` with a radius at each point and `sides` sides, as triangles (so every one is flat).
 * A radius of 0 at an end makes a point; otherwise the end is capped. `mod(i, angle)` scales a ring's radius there.
 */
function tube(part, pts, radii, sides, mod) {
  const n = pts.length;
  if (n < 2) return;
  const T = pts.map((p, i) => norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  let [u, v] = frameOf(T[0]);
  const rings = [];
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      u = sub(u, mul(T[i], dot(u, T[i])));
      u = len(u) < 1e-6 ? frameOf(T[i])[0] : norm(u);
      v = cross(T[i], u);
    }
    if (radii[i] <= 1e-7) {
      rings.push([round6(pts[i])]);
      continue;
    }
    const ring = [];
    for (let k = 0; k < sides; k++) {
      const a = (2 * Math.PI * k) / sides;
      const r = radii[i] * (mod ? mod(i, a) : 1);
      ring.push(round6(add(pts[i], add(mul(u, r * Math.cos(a)), mul(v, r * Math.sin(a))))));
    }
    rings.push(ring);
  }
  skin(part, rings);
}

// An icosphere (a ball of triangles), at three levels of fineness: [vertices, faces]; faces counter-clockwise from outside.
const ICO = {};
function icosphere(level) {
  if (ICO[level]) return ICO[level];
  const t = (1 + Math.sqrt(5)) / 2;
  let V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm);
  let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let l = 0; l < level; l++) {
    const cache = new Map();
    const mid = (a, b) => {
      const key = a < b ? a + "_" + b : b + "_" + a;
      if (!cache.has(key)) {
        V.push(norm(mul(add(V[a], V[b]), 0.5)));
        cache.set(key, V.length - 1);
      }
      return cache.get(key);
    };
    const G = [];
    for (const [a, b, c] of F) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      G.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    F = G;
  }
  return (ICO[level] = [V, F]);
}

/**
 * A lumpy ball at `c`: radii `rad` ([x, y, z]), turned about z by `turn`, each vertex pushed in or out by up to `bump`
 * (a fraction), and the underside squashed to `under` of its height so a clump sits like a leafy cloud.
 */
function blob(part, c, rad, turn, level, bump, r, under = 1) {
  const [V, F] = icosphere(level);
  const cs = Math.cos(turn), sn = Math.sin(turn);
  const P = V.map((d) => {
    const k = 1 + bump * (r() * 2 - 1);
    let [x, y, z] = [d[0] * rad[0] * k, d[1] * rad[1] * k, d[2] * rad[2] * k * (d[2] < 0 ? under : 1)];
    return round6([c[0] + x * cs - y * sn, c[1] + x * sn + y * cs, c[2] + z]);
  });
  for (const [a, b, d] of F) part.faces.push([P[a], P[b], P[d]]);
}

/**
 * A closed spindle along `pts`: a flattened diamond cross-section of half-width `w[i]` (sideways) and half-thickness `t[i]`
 * (up), coming to a point where a width is 0. Its broad side faces up.
 */
function spindle(part, pts, w, t) {
  const n = pts.length;
  const rings = pts.map((p, i) => {
    if (w[i] <= 1e-7) return [round6(p)];
    const T = norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    let side = cross([0, 0, 1], T);
    side = len(side) < 1e-4 ? [1, 0, 0] : norm(side);
    const up = cross(T, side);
    return [add(p, mul(side, w[i])), add(p, mul(up, t[i])), sub(p, mul(side, w[i])), sub(p, mul(up, t[i]))].map(round6);
  });
  skin(part, rings);
}

/**
 * A ribbon (a flat strip, one triangle strip) along `pts` with half-widths `w`, its width across `side` (a unit vector,
 * or a function of the index): painted on both sides by the caller (`twoSided`). `fold` raises the middle for a V.
 */
function ribbon(part, pts, w, side, fold = 0) {
  const n = pts.length;
  const rows = pts.map((p, i) => {
    const s = typeof side === "function" ? side(i) : side;
    if (w[i] <= 1e-7) return [round6(p)];
    const row = [round6(add(p, mul(s, -w[i])))];
    if (fold) {
      const T = norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
      row.push(round6(add(p, mul(norm(cross(s, T)), fold * w[i]))));
    }
    row.push(round6(add(p, mul(s, w[i]))));
    return row;
  });
  const F = part.faces;
  for (let i = 0; i + 1 < n; i++) {
    const A = rows[i], B = rows[i + 1];
    if (A.length === 1 && B.length === 1) continue;
    if (B.length === 1) for (let k = 0; k + 1 < A.length; k++) F.push([A[k], A[k + 1], B[0]]);
    else if (A.length === 1) for (let k = 0; k + 1 < B.length; k++) F.push([A[0], B[k + 1], B[k]]);
    else for (let k = 0; k + 1 < A.length; k++) F.push([A[k], A[k + 1], B[k + 1]], [A[k], B[k + 1], B[k]]);
  }
}

// ---- colours -------------------------------------------------------------------------------------------------------

const BARK = {
  "Broadleaf tree": "#5a4636",
  Conifer: "#503a2b",
  Palm: "#8d7a5c",
  Birch: "#e9e5da",
  Willow: "#6b5b47",
  Shrub: "#5d4733",
  "Potted plant": "#6a5640",
};

/** Leaf colours [light, mid, dark] for a season and a colour choice. */
function leafColours(o, evergreen) {
  const season = o.season;
  let set;
  if (o.leaf && o.leaf !== "Natural") {
    const base = {
      "Fresh green": ["#9ccc4a", "#76b13a", "#52902f"],
      "Deep green": ["#4f8a3c", "#38702f", "#245a28"],
      Gold: ["#f0cb4a", "#e0a820", "#c0841a"],
      Red: ["#d8553a", "#b83a2a", "#8a2822"],
      Purple: ["#8a5a8c", "#6c3f72", "#4d2c58"],
      "Silver blue": ["#a9c6bf", "#86a9a6", "#648a8c"],
    }[o.leaf];
    set = base;
  } else if (evergreen) {
    set = season === "Winter" ? ["#4a6b4c", "#37563f", "#274433"] : season === "Spring" ? ["#5d9150", "#437a43", "#306335"] : ["#4b7f4a", "#376b3f", "#25562f"];
  } else if (season === "Spring") set = ["#b4d86a", "#8cc050", "#66a542"];
  else if (season === "Autumn") set = ["#f0bd3c", "#d9772a", "#a8402a"];
  else if (season === "Winter") set = ["#8f8a6a", "#76704f", "#5a553c"];
  else set = ["#86b648", "#62953a", "#44752f"];
  return set.map(rgb);
}

/** The hex of a flower colour. */
const FLOWER = { White: "#f5f1e6", Pink: "#f0a3b8", Yellow: "#f4d03f", Red: "#d63a35", Purple: "#8e5bb5", Orange: "#f08a2c" };

// ---- growing a branching plant -------------------------------------------------------------------------------------

/** Detail settings: how fine the model is. */
function detailOf(o) {
  const i = Math.max(0, DETAILS.indexOf(o.detail));
  return {
    i,
    trunkSides: [5, 7, 10][i],
    twigSides: [3, 3, 4][i],
    ico: [0, 1, 1][i],
    lobes: [0, 1, 3][i],
    // how many clumps of leaves per metre of crown radius, roughly
    clumps: [10, 22, 60][i],
    orders: [2, 3, 4][i],
    limbs: [6, 9, 13][i],
    subs: [2, 3, 3][i],
    // leaf cards: how many, for a crown of any size
    cards: [0, 1300, 4500][i],
    rings: [10, 16, 28][i],
    bump: [0.18, 0.2, 0.22][i],
  };
}

/**
 * Grow a plant's branches and answer { branches: [{ pts, rad, order }], tips: [{ p, d, r, order, z }] }.
 * `P`: { H, R, zBase, profile(u), trunkR, leader, limbAngle: [low, high], tropism(s), droop, wobble }.
 */
function growBranches(P, D, rnd) {
  const branches = [];
  const tips = [];
  const envelope = (z) => P.R * P.profile(clamp((z - P.zBase) / (P.H - P.zBase), 0, 1));
  const inside = (p, slack = 1) => p[2] <= P.H * 1.0 && p[2] >= 0.02 && Math.hypot(p[0] - P.cx, p[1] - P.cy) <= envelope(p[2]) * slack + 1e-6;

  // the trunk: a leader that sways a little and thins to the top
  const nT = D.rings;
  const lean = between(rnd, -0.04, 0.04) * P.H;
  const phase = rnd() * 6.28;
  const sway = P.sway * P.H;
  const trunk = [];
  const trunkRad = [];
  const zTop = P.H * P.leader;
  for (let i = 0; i <= nT; i++) {
    const s = i / nT;
    const w = Math.sin(s * Math.PI * 1.3 + phase) * sway * s;
    const w2 = Math.cos(s * Math.PI * 1.1 + phase * 1.7) * sway * s * 0.6;
    trunk.push([P.cx + lean * s * s + w, P.cy + w2, zTop * s]);
    trunkRad.push(P.trunkR * (1 - 0.82 * Math.pow(s, 0.85)));
  }
  branches.push({ pts: trunk, rad: trunkRad, order: 0, trunk: true });
  const trunkAt = (z) => {
    const s = clamp(z / zTop, 0, 1) * nT;
    const i = Math.min(nT - 1, Math.floor(s));
    return { p: mix(trunk[i], trunk[i + 1], s - i), r: lerp(trunkRad[i], trunkRad[i + 1], s - i) };
  };

  // simulate one branch: a polyline that bends upward (tropism > 0) or downward as it grows
  const walk = (start, dir, L, steps, seed, trop, wob) => {
    const r = rng(seed);
    const pts = [start];
    let d = norm(dir);
    let p = start;
    for (let i = 1; i <= steps; i++) {
      const s = i / steps;
      d = norm(add(d, [(r() - 0.5) * wob, (r() - 0.5) * wob, (r() - 0.5) * wob + trop(s) / steps]));
      p = add(p, mul(d, L / steps));
      pts.push(p);
    }
    return pts;
  };
  // grow a branch and fit it to the crown: its end is brought to the outline (longer or shorter), never outside it
  const grow = (start, dir, L, steps, trop, wob, fitUp) => {
    const seed = Math.floor(rnd() * 1e9);
    let pts = walk(start, dir, L, steps, seed, trop, wob);
    for (let tries = 0; tries < 6; tries++) {
      const e = pts[pts.length - 1];
      const out = Math.hypot(e[0] - P.cx, e[1] - P.cy);
      const room = envelope(e[2]);
      let k = 1;
      if (e[2] > P.H * 0.995 || !inside(e)) k = 0.82;
      else if (fitUp && out < room * 0.8 && e[2] < P.H * 0.95) k = Math.min(1.35, (room * 0.9) / Math.max(out, 0.2 * L));
      else break;
      L *= k;
      pts = walk(start, dir, L, steps, seed, trop, wob);
    }
    return pts;
  };
  const radiiOf = (pts, r0, r1) => pts.map((_, i) => lerp(r0, r1, Math.pow(i / (pts.length - 1), 0.8)));
  const pointAt = (pts, s) => {
    const x = clamp(s, 0, 1) * (pts.length - 1);
    const i = Math.min(pts.length - 2, Math.floor(x));
    return { p: mix(pts[i], pts[i + 1], x - i), d: norm(sub(pts[i + 1], pts[i])), i, f: x - i };
  };

  // sub-branches of one branch, in a spiral round it
  const children = (parent, order, count, lenFrac, angle, spin0, s0, s1) => {
    const kids = [];
    for (let j = 0; j < count; j++) {
      const s = lerp(s0, s1, (j + rnd() * 0.6) / count);
      const { p, d } = pointAt(parent.pts, s);
      const rootR = lerp(parent.rad[Math.floor(s * (parent.pts.length - 1))], parent.rad[Math.min(parent.rad.length - 1, Math.ceil(s * (parent.pts.length - 1)))], 0.5);
      const spin = spin0 + j * GOLDEN + between(rnd, -0.4, 0.4);
      const [u, v] = frameOf(d);
      const ang = angle * between(rnd, 0.75, 1.2);
      const out = add(mul(u, Math.cos(spin)), mul(v, Math.sin(spin)));
      let dir = add(mul(d, Math.cos(ang)), mul(out, Math.sin(ang)));
      dir = norm(add(dir, [0, 0, P.upward * 0.4]));
      const Lc = parent.length * lenFrac * (1 - 0.45 * s) * between(rnd, 0.7, 1.15);
      const steps = order === 2 ? 4 : 3;
      const pts = grow(p, dir, Lc, steps, (t) => P.tropism(t) * 0.7, P.wobble * 1.3, false);
      const kid = { pts, rad: radiiOf(pts, Math.max(0.006, rootR * 0.6), Math.max(0.003, rootR * 0.1)), order, length: Lc };
      kids.push(kid);
    }
    return kids;
  };

  const nLimbs = D.limbs + Math.round(P.limbBonus);
  const limbs = [];
  for (let j = 0; j < nLimbs; j++) {
    const u = (j + rnd() * 0.7) / nLimbs;
    const z = lerp(P.zBase, zTop * 0.97, u);
    const { p: tp, r: tr } = trunkAt(z);
    const spin = j * GOLDEN + between(rnd, -0.3, 0.3);
    const ang = lerp(P.limbAngle[0], P.limbAngle[1], u) * between(rnd, 0.85, 1.15);
    const dir = norm([Math.sin(ang) * Math.cos(spin), Math.sin(ang) * Math.sin(spin), Math.cos(ang)]);
    const w = envelope(z);
    // a limb reaches about as far out as the crown does there (it curves up, so it starts longer)
    const L0 = Math.max(0.25 * P.R, (w / Math.max(0.25, Math.sin(ang))) * 0.9) * between(rnd, 0.85, 1.1);
    const steps = 5;
    const pts = grow(tp, dir, L0, steps, P.tropism, P.wobble, true);
    const limb = { pts, rad: radiiOf(pts, Math.max(0.012, tr * 0.62), Math.max(0.006, tr * 0.12)), order: 1, length: L0 };
    limbs.push(limb);
  }
  const all = limbs.slice();
  let level = limbs;
  for (let order = 2; order <= D.orders; order++) {
    const next = [];
    for (const b of level) {
      const per = Math.max(1, Math.round(D.subs * (order === 2 ? 1 : 0.9) * between(rnd, 0.7, 1.3)));
      const kids = children(b, order, per, order === 2 ? P.subLen : P.subLen * 0.8, P.subAngle, rnd() * 6.28, order === 2 ? 0.3 : 0.35, 0.98);
      next.push(...kids);
    }
    all.push(...next);
    level = next;
  }
  for (const b of all) branches.push(b);
  // foliage goes at the ends of the last order, and along it
  for (const b of level) {
    const e = b.pts[b.pts.length - 1];
    const d = norm(sub(e, b.pts[b.pts.length - 2]));
    tips.push({ p: e, d, r: b.rad[0], order: b.order, z: e[2] });
  }
  return { branches, tips, envelope };
}

/** The shapes a crown can have: how far out it reaches (0..1) at u = 0 (bottom of the crown) to 1 (top). */
const PROFILES = {
  round: (u) => 0.28 + 0.72 * Math.sin(Math.PI * clamp(0.08 + 0.84 * u, 0, 1)) ** 0.8,
  dome: (u) => 0.3 + 0.7 * Math.sin(Math.PI * 0.5 * clamp(1.15 - u, 0, 1) + 0.0) ** 0.9,
  oval: (u) => 0.2 + 0.8 * Math.sin(Math.PI * clamp(0.03 + 0.94 * u, 0, 1)) ** 0.9,
  cone: (u) => 0.12 + 0.88 * (1 - u),
  mound: (u) => Math.sqrt(Math.max(0.02, 1 - u * u * 0.97)),
  willow: (u) => 0.45 + 0.55 * Math.sin(Math.PI * clamp(0.15 + 0.7 * u, 0, 1)) ** 0.6,
};

// ---- leaf clumps ---------------------------------------------------------------------------------------------------

/**
 * Leaf clumps over the crown, in three greens by how lit they are (top and outside light, inside and below dark).
 * `spec.n` clumps in all: one at the best-spread tips of the branches, the rest filling the crown's outer shell.
 * Answers { parts, centres }.
 */
function foliage(tips, P, D, o, cols, rnd, spec) {
  const mats = [material("Leaves light", cols[0], 0.85), material("Leaves", cols[1], 0.85), material("Leaves dark", cols[2], 0.9)];
  const parts = [newPart("Leaves (light)", mats[0], { soften: true }), newPart("Leaves", mats[1], { soften: true }), newPart("Leaves (shade)", mats[2], { soften: true })];
  const h = P.H - P.zBase;
  const volume = (4 / 3) * Math.PI * P.R * P.R * (h / 2) * (spec.volume ?? 1);
  const size = Math.cbrt((spec.cover * volume) / (spec.n * 4.19));
  const centres = [];
  // the tips that are best spread out: each pick is the one furthest from those already taken
  const want = Math.min(tips.length, Math.round(spec.n * spec.tipShare));
  const taken = [];
  const pool = tips.map((t) => t.p);
  if (pool.length) {
    taken.push(pool.reduce((best, p) => (p[2] > best[2] ? p : best), pool[0]));
    const dist = pool.map((p) => len(sub(p, taken[0])));
    while (taken.length < want) {
      let bi = 0;
      for (let i = 1; i < pool.length; i++) if (dist[i] > dist[bi]) bi = i;
      taken.push(pool[bi]);
      for (let i = 0; i < pool.length; i++) dist[i] = Math.min(dist[i], len(sub(pool[i], pool[bi])));
    }
  }
  for (const p of taken) centres.push([add(p, [0, 0, size * 0.3]), size * between(rnd, 0.85, 1.2)]);
  
  // the rest: spread over the crown's shell, favouring the upper part
  while (centres.length < spec.n) {
    const u = Math.pow(rnd(), 0.8);
    const z = lerp(P.zBase + h * (spec.floor ?? 0.12), P.H - size * 0.5, u);
    const w = P.R * P.profile(clamp((z - P.zBase) / h, 0, 1)) * between(rnd, 0.4, 0.92);
    const a = rnd() * 6.28;
    centres.push([[P.cx + Math.cos(a) * w, P.cy + Math.sin(a) * w, z], size * between(rnd, 0.8, 1.15)]);
  }
  if (spec.floor === 0) for (const c of centres) c[0][2] = Math.max(c[0][2], c[1] * spec.flat * 0.75 * (1 + D.bump) + 0.002);
  for (const [c, s] of centres) {
    // light by height in the crown and distance out from the middle; a bit of luck
    const hz = clamp((c[2] - P.zBase) / h, 0, 1);
    const out = clamp(Math.hypot(c[0] - P.cx, c[1] - P.cy) / Math.max(P.R, 0.1), 0, 1);
    const lit = hz * 0.6 + out * 0.3 + (rnd() - 0.5) * 0.45;
    const k = lit > 0.6 ? 0 : lit > 0.32 ? 1 : 2;
    blob(parts[k], c, [s, s * between(rnd, 0.9, 1.1), s * spec.flat], rnd() * 6.28, D.ico, D.bump, rnd, 0.7);
    // smaller lobes on the main clump's upper side, so its outline is a cloud rather than a ball
    for (let j = 0; j < (spec.lobes ?? D.lobes); j++) {
      const a = rnd() * 6.28, e = between(rnd, 0.0, 0.9);
      const dir = [Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e) * spec.flat];
      const ls = s * between(rnd, 0.45, 0.62);
      blob(parts[k], add(c, mul(dir, s * 0.78)), [ls, ls, ls * spec.flat], rnd() * 6.28, Math.min(D.ico, 1), D.bump, rnd, 0.8);
    }
  }
  return { parts, centres };
}


// ---- leaf cards (Medium and Detailed) --------------------------------------------------------------------------------

/**
 * A crown made of many small flat leaf cards (two triangles each, painted both sides) set along the outer twigs, so there are
 * gaps between them to see branches and sky through. Three greens by how lit a card is. Answers { parts, centres }.
 */
function cardFoliage(g, P, D, o, cols, rnd, spec) {
  const mk = (name, c, back) => newPart(name, material(name, c, 0.85), { twoSided: true, backMaterial: material(name + " underside", mix(c, back, 0.3), 0.85) });
  const parts = [mk("Leaves (light)", cols[0], [0.85, 0.95, 0.55]), mk("Leaves", cols[1], [0.7, 0.85, 0.45]), mk("Leaves (shade)", cols[2], [0.5, 0.65, 0.35])];
  const h = P.H - P.zBase;
  const anchors = [];
  const maxOrder = Math.max(...g.branches.map((b) => b.order));
  for (const b of g.branches) {
    if (b.trunk || b.order < Math.max(1, maxOrder - (spec.deep ?? 1))) continue;
    const n = b.pts.length;
    for (let i = Math.floor(n * spec.from); i < n; i++) {
      const w = spec.weightTip ? 1 + 3 * (i / (n - 1)) : 1;
      for (let k = 0; k < Math.round(w); k++) anchors.push(b.pts[i]);
    }
  }
  const centres = [];
  if (!anchors.length) return { parts, centres };
  const size = spec.size;
  for (let j = 0; j < spec.cards; j++) {
    const a = anchors[Math.floor(rnd() * anchors.length)];
    const r = size * spec.spread;
    let c = [a[0] + (rnd() - 0.5) * 2 * r, a[1] + (rnd() - 0.5) * 2 * r, a[2] + (rnd() - 0.5) * 2 * r * 0.8];
    if (rnd() < (spec.fill ?? 0)) {
      // a card in the crown's outer shell, so the outline is round whatever the branches did
      const z = lerp(P.zBase + h * (spec.floor ?? 0.1), P.H - size * 0.4, Math.pow(rnd(), 0.85));
      const w = P.R * P.profile(clamp((z - P.zBase) / h, 0, 1)) * between(rnd, 0.55, 0.98);
      const an = rnd() * 6.28;
      c = [P.cx + Math.cos(an) * w, P.cy + Math.sin(an) * w, z];
    }
    if (c[2] < 0.05 || c[2] > P.H * 1.02) continue;
    const hz = clamp((c[2] - P.zBase) / h, 0, 1);
    const out = clamp(Math.hypot(c[0] - P.cx, c[1] - P.cy) / Math.max(P.R, 0.1), 0, 1);
    const lit = hz * 0.55 + out * 0.3 + (rnd() - 0.5) * 0.5;
    const part = parts[lit > 0.55 ? 0 : lit > 0.3 ? 1 : 2];
    const nrm = norm([rnd() - 0.5, rnd() - 0.5, rnd() - 0.5 + (spec.up ?? 0.45)]);
    let t1 = cross(nrm, [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
    if (len(t1) < 1e-4) t1 = [1, 0, 0];
    t1 = norm(t1);
    const t2 = cross(nrm, t1);
    const L = size * between(rnd, 0.7, 1.25), W = L * spec.wide;
    const p = [add(c, mul(t1, L)), add(c, mul(t2, W * 0.5)), add(c, mul(t1, -L * 0.45)), add(c, mul(t2, -W * 0.5))].map(round6);
    part.faces.push([p[0], p[1], p[2]], [p[0], p[2], p[3]]);
    if (j % 6 === 0) centres.push([c, size]);
  }
  return { parts, centres };
}


/** A small flat leaf card (two triangles) at c, facing nrm, L long and W wide. */
function addCard(part, c, nrm, L, W, rnd) {
  let t1 = cross(nrm, [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
  if (len(t1) < 1e-4) t1 = [1, 0, 0];
  t1 = norm(t1);
  const t2 = cross(nrm, t1);
  const p = [add(c, mul(t1, L)), add(c, mul(t2, W * 0.5)), add(c, mul(t1, -L * 0.45)), add(c, mul(t2, -W * 0.5))].map(round6);
  part.faces.push([p[0], p[1], p[2]], [p[0], p[2], p[3]]);
}

/** Three two-sided needle parts (light, mid, shade). */
function needleParts(cols) {
  const mk = (name, c, back) => newPart(name, material(name, c, 0.9), { twoSided: true, backMaterial: material(name + " underside", mix(c, back, 0.3), 0.9) });
  return [mk("Needles (new growth)", cols[0], [0.8, 0.95, 0.5]), mk("Needles", cols[1], [0.55, 0.75, 0.4]), mk("Needles (shade)", cols[2], [0.4, 0.55, 0.35])];
}

/** A tuft of `n` needles fanning from p along dir, each about L long: thin triangles you can see between. */
function needleTuft(part, p, dir, L, n, rnd, fan = 0.55) {
  for (let k = 0; k < n; k++) {
    const nd = norm(add(dir, [(rnd() - 0.5) * 2 * fan, (rnd() - 0.5) * 2 * fan, (rnd() - 0.5) * 2 * fan]));
    let sd = cross(nd, [rnd() - 0.5, rnd() - 0.5, rnd() - 0.5]);
    if (len(sd) < 1e-4) sd = [1, 0, 0];
    sd = norm(sd);
    const l = L * between(rnd, 0.7, 1.1), w = L * 0.09;
    part.faces.push([round6(add(p, mul(sd, -w))), round6(add(p, mul(sd, w))), round6(add(p, mul(nd, l)))]);
  }
}

/** Little flowers (octahedra) scattered on the outside of the leaf clumps. */
function flowersOn(centres, o, rnd, D, count) {
  const hexc = FLOWER[o.flowers];
  if (!hexc || !count) return null;
  const part = newPart("Flowers", material("Flowers", rgb(hexc), 0.7));
  // small clusters of three to five blooms
  const clusters = D.i === 0 ? count : Math.max(1, Math.round(count / 4));
  for (let j = 0; j < clusters; j++) {
    const [c, s] = centres[Math.floor(rnd() * centres.length)];
    const a = rnd() * 6.28, e = between(rnd, -0.2, 1) * 1.2;
    const dir = norm([Math.cos(a) * Math.cos(e), Math.sin(a) * Math.cos(e), Math.sin(e)]);
    const base = add(c, mul(dir, s * 0.95));
    const per = D.i === 0 ? 1 : 3 + Math.floor(rnd() * 3);
    for (let m = 0; m < per; m++) {
      const p = per === 1 ? base : add(base, [(rnd() - 0.5) * s * 0.5, (rnd() - 0.5) * s * 0.5, (rnd() - 0.5) * s * 0.4]);
      const r = Math.max(0.008, s * (D.i === 0 ? 0.18 : 0.1));
      const o6 = [[r, 0, 0], [-r, 0, 0], [0, r, 0], [0, -r, 0], [0, 0, r], [0, 0, -r]].map((q) => round6(add(p, q)));
      for (const [a1, b1, c1] of [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]]) part.faces.push([o6[a1], o6[b1], o6[c1]]);
    }
  }
  return part;
}

// ---- the plants ----------------------------------------------------------------------------------------------------

function growPlant(o) {
  const rnd = rng(o.seed * 7919 + KINDS.indexOf(o.kind) * 131 + 17);
  const typ = TYPICAL[o.kind];
  const H = o.height > 0 ? o.height : typ[0];
  const S = o.spread > 0 ? o.spread : o.height > 0 && o.kind !== "Hedge" ? typ[1] * (H / typ[0]) : typ[1];
  const D = detailOf(o);
  let plant;
  switch (o.kind) {
    case "Broadleaf tree": plant = deciduous(o, H, S, D, rnd, "oak"); break;
    case "Birch": plant = deciduous(o, H, S, D, rnd, "birch"); break;
    case "Willow": plant = deciduous(o, H, S, D, rnd, "willow"); break;
    case "Conifer": plant = conifer(o, H, S, D, rnd); break;
    case "Palm": plant = palm(o, H, S, D, rnd); break;
    case "Shrub": plant = shrub(o, H, S, D, rnd); break;
    case "Hedge": plant = hedge(o, H, S, D, rnd); break;
    case "Grass clump": plant = grass(o, H, S, D, rnd); break;
    case "Potted plant": plant = potted(o, H, S, D, rnd); break;
    default: return { error: "Pick a plant from the list." };
  }
  plant.parts = plant.parts.filter((p) => p.faces.length);
  if (plant.fit !== false) fitSize(plant, H, S);
  plant.triangles = plant.parts.reduce((n, p) => n + tris(p), 0);
  const [lo, hi] = bounds(plant.parts);
  plant.height = hi[2] - lo[2];
  plant.spread = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
  return plant;
}

function bounds(parts) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) for (const f of p.faces) for (const q of f) for (let i = 0; i < 3; i++) (lo[i] = Math.min(lo[i], q[i]), (hi[i] = Math.max(hi[i], q[i])));
  return [lo, hi];
}

/** Stretch the plant a little, if it grew a bit off, so it is as tall and as wide as asked (about its trunk). */
function fitSize(plant, H, S) {
  const [lo, hi] = bounds(plant.parts);
  const kz = H / Math.max(1e-6, hi[2] - Math.min(0, lo[2]));
  const kxy = S / Math.max(1e-6, Math.max(hi[0] - lo[0], hi[1] - lo[1]));
  const ok = (k) => k > 0.5 && k < 2;
  const sz = ok(kz) ? kz : 1, sxy = ok(kxy) ? kxy : 1;
  if (Math.abs(sz - 1) < 0.005 && Math.abs(sxy - 1) < 0.005) return;
  for (const p of plant.parts) p.faces = p.faces.map((f) => f.map((q) => round6([q[0] * sxy, q[1] * sxy, q[2] * sz])));
}

/** A trunk's ring wobble: bark ridges and root flare (strong near the ground). */
function barkMod(rnd, rings, flare, ridges, trunkH) {
  const ph = rnd() * 6.28;
  const lobes = 3 + Math.floor(rnd() * 3);
  const jit = Array.from({ length: rings + 1 }, () => Array.from({ length: 16 }, () => 1 + (rnd() - 0.5) * ridges));
  return (i, a, z) => {
    const f = 1 + flare * Math.exp(-z / (trunkH * 0.07)) * (0.6 + 0.4 * Math.cos(lobes * a + ph));
    return f * jit[i][Math.floor((a / (2 * Math.PI)) * 16) % 16];
  };
}

/** Birch marks: short dark dashes round a white trunk, each a thin closed curved patch standing off the bark. */
function birchMarks(part, trunk, trunkRad, rnd, count, scale) {
  const n = trunk.length - 1;
  for (let j = 0; j < count; j++) {
    const s = between(rnd, 0.03, 0.8);
    const i = Math.min(n - 1, Math.floor(s * n));
    const f = s * n - i;
    const c = mix(trunk[i], trunk[i + 1], f);
    const r = lerp(trunkRad[i], trunkRad[i + 1], f);
    const a0 = rnd() * 6.28, span = between(rnd, 0.6, 2.2) * Math.min(1, 0.06 / Math.max(r, 0.03) + 0.5);
    const h = between(rnd, 0.018, 0.06) * scale;
    const segs = 3;
    const rings = [];
    for (let k = 0; k <= segs; k++) {
      const a = a0 + (span * k) / segs;
      const at = (rr, z) => round6([c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr, c[2] + z]);
      const lip = k === 0 || k === segs ? 0.4 : 1;
      rings.push([at(r * 0.95, -h), at(r * 0.95, h), at(r * (1 + 0.012 * lip + 0.004), h * 0.7), at(r * (1 + 0.012 * lip + 0.004), -h * 0.7)]);
    }
    skin(part, rings);
  }
}

/** Broadleaf, birch, willow and pine: one branching grower, different shapes. */
function deciduous(o, H, S, D, rnd, type) {
  const evergreen = type === "pine";
  const win = o.season === "Winter" && !evergreen;
  const cols = leafColours(o, evergreen);
  const barkHex = type === "birch" ? BARK.Birch : type === "willow" ? BARK.Willow : type === "pine" ? "#7a5238" : BARK["Broadleaf tree"];
  const barkMat = material("Bark", rgb(barkHex), 0.95);
  const R = S / 2;
  const T = {
    oak: { zBase: 0.3, profile: PROFILES.round, trunkR: 0.026, leader: 0.93, limbAngle: [1.0, 0.5], tropism: (s) => 0.55 - 0.25 * s, wobble: 0.38, sway: 0.03, upward: 0.45, subLen: 0.5, subAngle: 0.85 },
    birch: { zBase: 0.3, profile: PROFILES.oval, trunkR: 0.017, leader: 0.93, limbAngle: [0.75, 0.38], tropism: (s) => 0.5 - 0.7 * s, wobble: 0.3, sway: 0.035, upward: 0.45, subLen: 0.5, subAngle: 0.7 },
    willow: { zBase: 0.22, profile: PROFILES.willow, trunkR: 0.03, leader: 0.8, limbAngle: [0.9, 0.6], tropism: (s) => 1.6 - 3.4 * s, wobble: 0.38, sway: 0.03, upward: 0.1, subLen: 0.55, subAngle: 0.85 },
    pine: { zBase: 0.5, profile: PROFILES.dome, trunkR: 0.022, leader: 0.97, limbAngle: [1.3, 0.8], tropism: (s) => 0.25 - 0.2 * s, wobble: 0.5, sway: 0.03, upward: 0.2, subLen: 0.5, subAngle: 0.9 },
  }[type];
  const P = { H, R, cx: 0, cy: 0, ...T, zBase: H * T.zBase, trunkR: Math.max(0.02, H * T.trunkR), limbBonus: 0 };
  const g = growBranches(P, D, rnd);
  const bark = newPart("Trunk and branches", barkMat, { soften: true });
  const trunkMod = barkMod(rnd, D.rings, type === "willow" ? 0.7 : 0.55, D.i === 0 ? 0 : 0.06, H * P.leader);
  for (const b of g.branches) {
    if (b.trunk) tube(bark, b.pts, b.rad, D.trunkSides, (i, a) => trunkMod(i, a, b.pts[i][2]));
    else tube(bark, b.pts, b.rad, Math.max(3, b.rad[0] > 0.05 ? D.trunkSides - 1 : b.rad[0] > 0.02 ? D.twigSides + 1 : D.twigSides));
  }
  const parts = [bark];
  if (type === "birch") {
    const marks = newPart("Bark marks", material("Bark marks", rgb("#2c2a27"), 0.9));
    birchMarks(marks, g.branches[0].pts, g.branches[0].rad, rnd, [16, 40, 80][D.i], H / 10);
    parts.push(marks);
  }
  let centres = [];
  if (!win && D.i > 0) {
    const willow = type === "willow";
    const cards = Math.round(D.cards * (willow ? 0.3 : type === "birch" ? 0.65 : type === "pine" ? 0.8 : 1));
    // a leaf is about a fiftieth of the tree's height; a card stands for a few of them
    const f = cardFoliage(g, P, D, o, cols, rnd, { cards, size: H * (willow ? 0.022 : type === "birch" ? 0.03 : 0.036) * (D.i === 1 ? 1.5 : 1), spread: 1.6, from: willow ? 0.5 : 0.3, wide: willow ? 0.28 : 0.75, weightTip: true, deep: 1, up: willow ? -0.2 : 0.45, fill: willow ? 0.25 : 0.4 });
    parts.push(...f.parts);
    centres = f.centres;
    if (willow) willowStrands(parts, g, P, D, o, cols, rnd);
  } else if (!win) {
    const n = Math.round(type === "willow" ? [14, 24, 36][D.i] : type === "birch" ? [12, 22, 30][D.i] : [13, 24, 32][D.i]);
    const f = foliage(g.tips, P, D, o, cols, rnd, {
      n,
      cover: type === "willow" ? 0.14 : type === "birch" ? 1.0 : type === "pine" ? 1.5 : 1.9,
      tipShare: type === "willow" ? 1 : 0.7,
      flat: type === "willow" ? 1 : type === "pine" ? 0.45 : 0.82,
      volume: type === "birch" ? 0.8 : 1,
      lobes: type === "willow" ? Math.min(D.lobes, 1) : undefined,
    });
    parts.push(...f.parts);
    centres = f.centres;
    if (type === "willow") willowStrands(parts, g, P, D, o, cols, rnd);
  }
  const fl = o.flowers !== "None" && centres.length ? flowersOn(centres, o, rnd, D, [30, 90, 240][D.i]) : null;
  if (fl) parts.push(fl);
  return { parts };
}

/** Willow: curtains of fine leafy strands hanging from the arching branches, thinning to a point. */
function willowStrands(parts, g, P, D, o, cols, rnd) {
  const part = newPart("Hanging strands", material("Willow strands", mix(cols[0], cols[1], 0.5), 0.85), { twoSided: true, backMaterial: material("Willow strands underside", mix(cols[0], [0.9, 0.95, 0.6], 0.4), 0.85) });
  const count = [60, 160, 420][D.i];
  const segs = [3, 6, 9][D.i];
  // where a strand can hang from: along the outer, arching parts of the branches
  const spots = [];
  for (const b of g.branches) {
    if (b.trunk || b.order < 1) continue;
    const n = b.pts.length;
    for (let i = Math.floor(n * 0.35); i < n; i++) if (b.pts[i][2] > P.H * 0.3) spots.push(b.pts[i]);
  }
  if (!spots.length) return;
  for (let j = 0; j < count; j++) {
    const top = spots[Math.floor(rnd() * spots.length)];
    const floorZ = P.H * between(rnd, 0.04, 0.2);
    const drop = Math.max(0.3, (top[2] - floorZ) * between(rnd, 0.6, 1));
    const sa = rnd() * 6.28;
    const out = norm([top[0] - P.cx, top[1] - P.cy, 0.0001]);
    const sway = between(rnd, 0.02, 0.09) * drop;
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const s = i / segs;
      // leaves off the branch first go out a little, then straight down, with a gentle wave
      pts.push(round6([top[0] + out[0] * 0.12 * Math.sin(s * 2.4) * P.R * 0.2 + Math.cos(sa) * sway * Math.sin(s * 5 + j) * s, top[1] + out[1] * 0.12 * Math.sin(s * 2.4) * P.R * 0.2 + Math.sin(sa) * sway * Math.sin(s * 5 + j) * s, top[2] - drop * s]));
    }
    const wmax = (0.03 + P.H * 0.0042) * between(rnd, 0.75, 1.25);
    const w = pts.map((_, i) => {
      const s = i / segs;
      return i === segs ? 0 : wmax * Math.pow(1 - s * 0.9, 0.8) * (i === 0 ? 0.35 : i % 2 ? 1 : 0.5);
    });
    ribbon(part, pts, w, [Math.cos(sa + 1.57), Math.sin(sa + 1.57), 0]);
  }
  parts.push(part);
}

// ---- conifers ------------------------------------------------------------------------------------------------------

function conifer(o, H, S, D, rnd) {
  if (D.i > 0) return coniferTufts(o, H, S, D, rnd);
  if (o.style === "Pine") return deciduous(o, H, S, D, rnd, "pine");
  const R = S / 2;
  const cols = leafColours(o, true);
  const bark = newPart("Trunk and branches", material("Bark", rgb(BARK.Conifer), 0.95), { soften: true });
  const nd = [material("Needles light", cols[0], 0.9), material("Needles", cols[1], 0.9), material("Needles dark", cols[2], 0.92)];
  const needles = nd.map((m, i) => newPart(["Needles (new growth)", "Needles", "Needles (shade)"][i], m, { soften: true }));
  const cypress = o.style === "Cypress";
  const trunkR = Math.max(0.02, H * (cypress ? 0.012 : 0.02));
  const bare = H * (cypress ? 0.05 : 0.1);
  // the trunk is the leader: straight, thinning to the very top
  const nT = D.i === 0 ? 4 : 9;
  const sway = H * 0.006;
  const ph = rnd() * 6.28;
  const trunk = [], trad = [];
  for (let i = 0; i <= nT; i++) {
    const s = i / nT;
    trunk.push([Math.sin(s * 5 + ph) * sway * s, Math.cos(s * 4 + ph) * sway * s, H * 0.985 * s]);
    trad.push(trunkR * (1 - 0.97 * Math.pow(s, 0.9)) * (1 + 0.5 * Math.exp(-s * 25)));
  }
  trad[nT] = 0;
  const tm = barkMod(rnd, nT, 0.4, 0.05, H);
  tube(bark, trunk, trad, D.i === 0 ? 5 : 7, (i, a) => tm(i, a, trunk[i][2]));
  const parts = [bark, ...needles];
  const at = (z) => {
    const s = clamp(z / (H * 0.985), 0, 1) * nT;
    const i = Math.min(nT - 1, Math.floor(s));
    return { p: mix(trunk[i], trunk[i + 1], s - i), r: lerp(trad[i], trad[i + 1], s - i) };
  };
  if (cypress) {
    // a narrow flame: tall clumps stacked round the leader, widest low down
    const layers = [7, 11, 16][D.i];
    for (let j = 0; j < layers; j++) {
      const u = j / (layers - 1);
      const z = lerp(bare + H * 0.1, H * 0.9, u);
      const w = R * Math.pow(Math.sin(Math.PI * clamp(0.08 + 0.9 * (1 - u) ** 0.9 * 0.5 + 0.1, 0, 1)), 0.7) * (1 - 0.65 * u * u) * 0.92 + R * 0.12;
      const per = D.i === 0 ? 3 : 4;
      for (let k = 0; k < per; k++) {
        const a = (k / per) * 6.28 + j * 1.3 + rnd() * 0.5;
        const d = w * 0.5 * between(rnd, 0.7, 1);
        const tone = u > 0.65 ? 0 : rnd() < 0.5 ? 1 : 2;
        const hh = (H * 0.28) / layers * 3.2;
        blob(needles[tone], [Math.cos(a) * d, Math.sin(a) * d, z], [w * 0.55, w * 0.55, hh], rnd() * 6.28, D.ico, D.bump * 0.8, rnd, 0.8);
      }
    }
    blob(needles[0], [0, 0, H * 0.93], [R * 0.2, R * 0.2, H * 0.1], 0, D.ico, 0.1, rnd, 0.9);
    return { parts };
  }
  if (D.i === 0) {
    // low poly: a stack of jagged cones, the classic fir tree
    const tiers = 6;
    for (let j = 0; j < tiers; j++) {
      const u = j / (tiers - 1);
      const z0 = lerp(bare, H * 0.7, u);
      const reach = R * (1 - 0.75 * u) * between(rnd, 0.94, 1.04);
      const top = j === tiers - 1 ? H : z0 + H * 0.27;
      const sides = 9;
      const rim = [];
      for (let k = 0; k < sides; k++) {
        const a = (k / sides) * 2 * Math.PI + j * 0.5;
        const rr = reach * (k % 2 ? 0.78 : 1.08) * between(rnd, 0.94, 1.06);
        rim.push(round6([Math.cos(a) * rr, Math.sin(a) * rr, z0 + (k % 2 ? 0.02 : -0.012) * H]));
      }
      const apex = round6([0, 0, top]);
      const under = round6([0, 0, z0 + (top - z0) * 0.22]);
      const tone = u > 0.7 ? 0 : u > 0.3 ? 1 : 2;
      for (let k = 0; k < sides; k++) {
        const k1 = (k + 1) % sides;
        needles[tone].faces.push([rim[k], rim[k1], apex]);
        needles[tone].faces.push([rim[k1], rim[k], under]);
      }
    }
    return { parts };
  }
  // sprays: whorls of drooping branches, each carrying a flat spray of needles
  const whorls = [0, 15, 26][D.i];
  const z0 = bare, z1 = H * 0.955;
  for (let j = 0; j < whorls; j++) {
    const u = j / (whorls - 1);
    const z = lerp(z0, z1, u);
    const per = (D.i === 1 ? 6 : 7) + (j % 2);
    const base = rnd() * 6.28 + j * 1.9;
    const profile = Math.pow(1 - u, 0.88) * 0.94 + 0.06;
    for (let k = 0; k < per; k++) {
      const a = base + (k / per) * 2 * Math.PI + between(rnd, -0.25, 0.25);
      const reach = R * profile * between(rnd, 0.82, 1.08);
      const { p, r } = at(z + between(rnd, -0.02, 0.02) * H);
      const h = [Math.cos(a), Math.sin(a), 0];
      const droop = between(rnd, 0.12, 0.2) + 0.1 * (1 - u);
      const m = 5;
      const pts = [], w = [], t = [], rad = [];
      for (let i = 0; i <= m; i++) {
        const s = i / m;
        pts.push(round6([p[0] + h[0] * reach * s, p[1] + h[1] * reach * s, p[2] + reach * (0.06 * s - droop * s * s + 0.12 * s ** 4)]));
        rad.push(Math.max(0.004, r * 0.35 * (1 - s)));
      }
      rad[m] = 0;
      if (reach > 0.25) tube(bark, pts.slice(0, 4), rad.slice(0, 4), 3);
      // the spray: widest a little out from the trunk and tapering to a point
      const sprayW = Math.min(reach * 0.5, H * 0.07) + 0.04;
      for (let i = 0; i <= m; i++) {
        const s = i / m;
        const wi = i === m ? 0 : sprayW * (0.25 + 0.75 * Math.sin(Math.PI * Math.min(1, 0.25 + s * 0.85)));
        w.push(i === 0 ? sprayW * 0.12 : wi);
        t.push(w[i] * 0.4);
      }
      const tone = u > 0.8 && rnd() < 0.6 ? 0 : rnd() < 0.55 ? 1 : 2;
      spindle(needles[tone], pts, w, t);
      if (D.i === 2 && reach > 0.5) {
        // two shorter sprays off the branch, so the layer is full rather than a single leaf
        for (const sg of [-1, 1]) {
          const from = 2;
          const q = [pts[from], pts[3], pts[4]];
          const sd = norm(cross(h, [0, 0, 1]));
          const e1 = round6(add(q[1], mul(sd, sg * sprayW * 0.9)));
          const e2 = round6(add(q[2], mul(sd, sg * sprayW * 1.2)));
          const ww = [sprayW * 0.25, sprayW * 0.22, 0];
          spindle(needles[tone], [q[0], e1, e2], ww, ww.map((x) => x * 0.4));
        }
      }
    }
  }
  // the leader's own spray
  spindle(needles[0], [[0, 0, H * 0.86], [0, 0, H * 0.93], [0, 0, H]].map((q) => round6(q)), [R * 0.12, R * 0.1, 0], [R * 0.12, R * 0.1, 0]);
  return { parts };
}


/**
 * Pine, spruce and cypress at Medium and Detailed: real branches carrying tufts of needles (thin triangles you see through), not
 * stacked cones. Pine: a bare reddish trunk and an open, irregular crown of upswept branches. Spruce: layers of drooping branches.
 * Cypress: a narrow dense flame of short upright tufts.
 */
function coniferTufts(o, H, S, D, rnd) {
  const style = o.style;
  const R = S / 2;
  const cols = leafColours(o, true);
  const needles = needleParts(cols);
  const barkHex = style === "Pine" ? "#8f4d33" : style === "Cypress" ? "#5a4636" : "#5b4030";
  const bark = newPart("Trunk and branches", material("Bark", rgb(barkHex), 0.95), { soften: true });
  const pine = style === "Pine", cypress = style === "Cypress";
  const trunkR = Math.max(0.02, H * (pine ? 0.022 : cypress ? 0.012 : 0.018));
  const bare = H * (pine ? 0.4 : cypress ? 0.04 : 0.08);
  const nT = 10;
  const ph = rnd() * 6.28;
  const sway = H * (pine ? 0.018 : 0.006);
  const trunk = [], trad = [];
  for (let i = 0; i <= nT; i++) {
    const s = i / nT;
    trunk.push(round6([Math.sin(s * 3 + ph) * sway * s, Math.cos(s * 2.4 + ph) * sway * s, H * 0.985 * s]));
    trad.push(trunkR * (1 - 0.95 * Math.pow(s, pine ? 0.7 : 0.9)) * (1 + 0.6 * Math.exp(-s * 22)));
  }
  trad[nT] = 0;
  const tm = barkMod(rnd, nT, 0.5, 0.1, H);
  tube(bark, trunk, trad, D.i === 1 ? 7 : 9, (i, a) => tm(i, a, trunk[i][2]));
  const at = (z) => {
    const s = clamp(z / (H * 0.985), 0, 1) * nT;
    const i = Math.min(nT - 1, Math.floor(s));
    return { p: mix(trunk[i], trunk[i + 1], s - i), r: lerp(trad[i], trad[i + 1], s - i) };
  };
  const tone = (u) => (rnd() < 0.15 + 0.5 * u ? 0 : rnd() < 0.6 ? 1 : 2);
  const tuftL = H * (cypress ? 0.05 : pine ? 0.085 : 0.055);
  const nNeedles = pine ? 9 : D.i === 1 ? 5 : 7;
  if (cypress) {
    const count = [0, 750, 1700][D.i];
    for (let j = 0; j < count; j++) {
      const u = Math.pow(rnd(), 0.9);
      const z = lerp(bare + H * 0.04, H * 0.97, u);
      const prof = Math.pow(Math.sin(Math.PI * (0.1 + 0.85 * Math.pow(u, 0.6))), 0.75) * (1 - 0.15 * u);
      const rr = R * prof * between(rnd, 0.35, 1);
      const a = rnd() * 6.28;
      const p = [Math.cos(a) * rr, Math.sin(a) * rr, z];
      const dir = norm([Math.cos(a) * 0.45, Math.sin(a) * 0.45, 1]);
      needleTuft(needles[tone(u * 0.8 + rr / R * 0.2)], p, dir, tuftL * between(rnd, 0.8, 1.2), nNeedles - 1, rnd, 0.4);
    }
    // a few bare-ish twigs inside, so it is not a solid column
    for (let k = 0; k < 6; k++) {
      const z = lerp(bare, H * 0.6, k / 5), a = rnd() * 6.28;
      const { p, r } = at(z);
      const e = [p[0] + Math.cos(a) * R * 0.35, p[1] + Math.sin(a) * R * 0.35, z + H * 0.08];
      tube(bark, [p, e].map(round6), [Math.max(0.004, r * 0.35), 0.002], 3);
    }
    return { parts: [bark, ...needles] };
  }
  const tiers = pine ? [0, 10, 16][D.i] : [0, 12, 20][D.i];
  for (let j = 0; j < tiers; j++) {
    const u = j / (tiers - 1);
    const z0 = bare, z1 = H * (pine ? 0.93 : 0.95);
    const z = lerp(z0, z1, u) + (pine ? between(rnd, -0.03, 0.03) * H : 0);
    const per = pine ? 3 + Math.floor(rnd() * 3) + (D.i === 2 ? 1 : 0) : 5 + (j % 2) + (D.i === 2 ? 1 : 0);
    const base = rnd() * 6.28;
    const profile = pine ? (0.4 + 0.6 * Math.pow(1 - u, 0.6)) * (0.75 + 0.5 * rnd()) : Math.pow(1 - u, 0.9) * 0.94 + 0.07;
    for (let k = 0; k < per; k++) {
      const a = base + (k / per) * 2 * Math.PI + between(rnd, -0.35, 0.35);
      const reach = R * profile * between(rnd, 0.7, 1.1);
      if (reach < 0.15) continue;
      const { p, r } = at(z + between(rnd, -0.02, 0.02) * H);
      const h = [Math.cos(a), Math.sin(a)];
      const m = pine ? 5 : 6;
      // pine: starts out then sweeps up; spruce: out and down, the tip turning up
      const rise = pine ? between(rnd, 0.22, 0.4) + 0.2 * u : 0;
      const droop = pine ? 0 : between(rnd, 0.16, 0.26) + 0.1 * (1 - u);
      const pts = [], rad = [];
      for (let i = 0; i <= m; i++) {
        const s = i / m;
        pts.push(round6([p[0] + h[0] * reach * s, p[1] + h[1] * reach * s, p[2] + reach * (pine ? rise * s + 0.25 * s * s : 0.04 * s - droop * s * s + 0.16 * s ** 4)]));
        rad.push(Math.max(0.003, r * 0.4 * (1 - s)));
      }
      rad[m] = 0;
      tube(bark, pts, rad, 3);
      // needle tufts along the outer part of the branch and at its end
      const start = pine ? 0.55 : 0.2;
      for (let i = 1; i <= m; i++) {
        const s = i / m;
        if (s < start) continue;
        const tang = norm(sub(pts[i], pts[i - 1]));
        const tufts = i === m ? (pine ? 6 : 3) : pine ? 3 : D.i === 1 ? 2 : 3;
        for (let q = 0; q < tufts; q++) {
          const dir = pine ? norm(add(tang, [0, 0, 0.5 + rnd() * 0.4])) : norm(add(mul(tang, 0.4), [(rnd() - 0.5) * 0.8 * -h[1], (rnd() - 0.5) * 0.8 * h[0], -0.7 - rnd() * 0.3]));
          const sd = pine ? [(rnd() - 0.5) * 0.04, (rnd() - 0.5) * 0.04, 0] : [0, 0, 0];
          needleTuft(needles[tone(u)], add(pts[i], sd), dir, tuftL * between(rnd, 0.8, 1.25) * (pine && i === m ? 1.2 : 1), nNeedles, rnd, 0.6);
        }
      }
    }
  }
  // the leader's own tuft
  needleTuft(needles[0], [0, 0, H * 0.96], [0, 0, 1], tuftL * 1.3, nNeedles, rnd, 0.5);
  return { parts: [bark, ...needles] };
}

// ---- palms ---------------------------------------------------------------------------------------------------------

/** One frond: an arching rachis with leaflets either side; `leaf` is the ribbon part, `rach` the stalk part. */
function addFrond(rach, leaf, base, az, elev, L, bend, stations, leafLen, droopLeaf, rnd, rad0) {
  const h = [Math.cos(az), Math.sin(az), 0];
  let d = norm([h[0] * Math.cos(elev), h[1] * Math.cos(elev), Math.sin(elev)]);
  const pts = [base];
  let p = base;
  const steps = stations + 1;
  for (let i = 1; i <= steps; i++) {
    d = norm(add(d, [0, 0, (-bend * 1.6) / steps]));
    p = add(p, mul(d, L / steps));
    pts.push(round6(p));
  }
  tube(rach, pts, pts.map((_, i) => (i === steps ? 0 : rad0 * (1 - 0.8 * (i / steps)))), 3);
  const sp = L / steps;
  for (let i = 1; i <= stations; i++) {
    const t = i / stations;
    const T = norm(sub(pts[Math.min(steps, i + 1)], pts[i - 1]));
    let side = cross(T, [0, 0, 1]);
    side = len(side) < 1e-3 ? [1, 0, 0] : norm(side);
    const ll = leafLen * Math.pow(Math.sin(Math.PI * (0.1 + 0.9 * Math.pow(t, 0.8))), 0.8) * between(rnd, 0.92, 1.08);
    for (const sg of [-1, 1]) {
      const out = norm(add(mul(side, sg * 0.85), mul(T, 0.55)));
      const dir = norm(add(out, [0, 0, -droopLeaf - 0.35 * t]));
      const b = pts[i];
      const mid = round6(add(add(b, mul(dir, ll * 0.5)), [0, 0, ll * 0.03]));
      const tip = round6(add(add(b, mul(dir, ll)), [0, 0, -ll * 0.22 * (0.5 + t)]));
      const wb = sp * 0.62;
      ribbon(leaf, [b, mid, tip], [wb, wb * 0.8, 0], T);
    }
  }
}

function palm(o, H, S, D, rnd) {
  const cols = leafColours({ ...o, season: o.season === "Winter" ? "Summer" : o.season }, true);
  const bark = newPart("Trunk", material("Palm trunk", rgb(BARK.Palm), 0.95), { soften: true });
  const frondMat = material("Palm fronds", mix(cols[1], cols[2], 0.2), 0.8);
  const fronds = newPart("Fronds", frondMat, { twoSided: true, backMaterial: material("Palm fronds underside", mix(cols[0], [0.8, 0.85, 0.7], 0.3), 0.8) });
  const rachis = newPart("Frond stalks", material("Palm stalks", rgb("#8a8a4c"), 0.9), { soften: true });
  const topZ = H * 0.8;
  const n = [8, 14, 22][D.i];
  const lean = between(rnd, -0.14, 0.14) * H;
  const lean2 = between(rnd, -0.06, 0.06) * H;
  const pts = [], rad = [];
  const r0 = H * 0.02;
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    pts.push(round6([lean * s * s, lean2 * s * s + Math.sin(s * 3) * H * 0.01, topZ * s]));
    rad.push(r0 * (1 + 0.55 * Math.exp(-s * 14)) * (1 - 0.32 * s));
  }
  const rings = D.i === 0 ? 0 : 0.03;
  tube(bark, pts, rad, [6, 8, 10][D.i], (i, a) => 1 + (rings && i % 2 === 1 ? rings : 0));
  const top = pts[n];
  const nF = [9, 14, 20][D.i];
  const L = Math.max(S * 0.55, H * 0.2);
  const stations = [7, 11, 16][D.i];
  for (let j = 0; j < nF; j++) {
    const u = j / (nF - 1);
    const az = j * GOLDEN + between(rnd, -0.2, 0.2);
    const elev = lerp(1.25, -0.35, Math.pow(u, 0.9)) + between(rnd, -0.08, 0.08);
    const base = round6(add(top, [0, 0, -0.02 * H * u]));
    addFrond(rachis, fronds, base, az, elev, L * between(rnd, 0.9, 1.1) * (0.8 + 0.2 * u), 0.55 + 0.6 * u, stations, L * 0.3, 0.1 + 0.2 * u, rnd, H * 0.004 + 0.01);
  }
  const parts = [bark, rachis, fronds];
  // a bunch of nuts under the crown
  const nuts = newPart("Fruit", material("Fruit", rgb(o.flowers && o.flowers !== "None" ? FLOWER[o.flowers] : "#8a5a2a"), 0.7), { soften: true });
  const nn = [4, 7, 11][D.i];
  for (let j = 0; j < nn; j++) {
    const a = rnd() * 6.28, d = between(rnd, 0.05, 0.18) * H * 0.2;
    blob(nuts, add(top, [Math.cos(a) * d, Math.sin(a) * d, -H * 0.03 - between(rnd, 0, 0.05) * H]), [H * 0.018, H * 0.018, H * 0.022], rnd() * 6.28, D.i === 0 ? 0 : 1, 0.05, rnd, 1);
  }
  parts.push(nuts);
  return { parts };
}

// ---- shrubs, hedges, grasses and pot plants -------------------------------------------------------------------------

function shrub(o, H, S, D, rnd, nScale = 1) {
  const evergreen = false;
  const win = o.season === "Winter";
  const cols = leafColours(o, false);
  const bark = newPart("Stems", material("Stems", rgb(BARK.Shrub), 0.95), { soften: true });
  const R = S / 2;
  const P = {
    H, R, cx: 0, cy: 0, zBase: 0, profile: PROFILES.mound, trunkR: Math.max(0.006, H * 0.016), leader: 0.5, limbAngle: [0.9, 0.35],
    tropism: (s) => 0.3 - 0.1 * s, wobble: 0.5, sway: 0.04, upward: 0.3, limbBonus: 4, subLen: 0.5, subAngle: 0.8,
  };
  const Ds = { ...D, limbs: [7, 10, 14][D.i], orders: win ? 3 : 2, rings: 5, subs: [2, 3, 3][D.i], trunkSides: D.twigSides + 1 };
  const g = growBranches(P, Ds, rnd);
  for (const b of g.branches) tube(bark, b.pts, b.rad.map((r) => Math.max(0.002, r)), Math.max(3, b.rad[0] > 0.015 ? D.twigSides + 1 : D.twigSides));
  const parts = [bark];
  let centres = [];
  if (!win) {
    const n = Math.round([9, 24, 40][D.i] * nScale);
    const f = D.i === 0
      ? foliage(g.tips, P, D, o, cols, rnd, { n, cover: 2.6, tipShare: 0.6, flat: 0.8, volume: 0.9, floor: 0 })
      : cardFoliage(g, P, D, o, cols, rnd, { cards: Math.round([0, 1000, 3000][D.i] * nScale), size: Math.max(0.03, H * 0.06), spread: 1.3, from: 0.3, wide: 0.7, weightTip: true, deep: 1, up: 0.4, fill: 0.35, floor: 0.22 });
    parts.push(...f.parts);
    centres = f.centres;
  }
  if (o.flowers !== "None" && centres.length) {
    const fl = flowersOn(centres, o, rnd, D, [25, 70, 160][D.i]);
    if (fl) parts.push(fl);
  }
  return { parts };
}

function hedge(o, H, S, D, rnd) {
  const L = o.hedgeLength;
  const cols = leafColours(o, true);
  const body = newPart("Hedge", material("Hedge", D.i === 0 ? mix(cols[1], cols[2], 0.35) : mix(cols[2], [0.1, 0.18, 0.08], 0.4), 0.95), { soften: true });
  const T = S;
  const rr = Math.min(T * 0.3, H * 0.22);
  // the profile, counter-clockwise seen from +x (y across, z up): flat base, upright sides, rounded top corners
  const prof = [[-T / 2, 0], [T / 2, 0]];
  const arc = [3, 4, 6][D.i];
  for (let k = 0; k <= arc; k++) {
    const a = (k / arc) * (Math.PI / 2);
    prof.push([T / 2 - rr + rr * Math.cos(a), H - rr + rr * Math.sin(a)]);
  }
  for (let k = 0; k <= arc; k++) {
    const a = Math.PI / 2 + (k / arc) * (Math.PI / 2);
    prof.push([-T / 2 + rr + rr * Math.cos(a), H - rr + rr * Math.sin(a)]);
  }
  // a few points up the sides, so the leaf noise has something to work on
  const side = [2, 4, 6][D.i];
  const ring0 = [];
  const right = [], left = [];
  for (let k = 1; k < side; k++) right.push([T / 2, ((H - rr) * k) / side]);
  for (let k = side - 1; k >= 1; k--) left.push([-T / 2, ((H - rr) * k) / side]);
  const loop = [prof[0], prof[1], ...right, ...prof.slice(2, 2 + arc + 1), ...prof.slice(2 + arc + 1), ...left];
  const nx = Math.max(2, Math.round(L / [0.5, 0.22, 0.12][D.i]));
  const amp = [0.01, 0.03, 0.04][D.i] * Math.min(Math.max(H, 0.6), 1.6);
  const rings = [];
  for (let i = 0; i <= nx; i++) {
    const x = (L * i) / nx - L / 2;
    rings.push(
      loop.map(([y, z], k) => {
        const ends = i === 0 || i === nx;
        const roof = z > 0.05;
        const jy = ends || !roof ? 0 : (rnd() - 0.5) * 2 * amp;
        const jz = ends || !roof ? 0 : (rnd() - 0.5) * 2 * amp;
        const jx = ends ? 0 : (rnd() - 0.5) * amp;
        const out = [y === T / 2 ? 1 : y === -T / 2 ? -1 : 0, z >= H - rr * 0.5 ? 1 : 0];
        return round6([x + jx, y + (out[0] * Math.abs(jy) * 0.8 + (out[0] ? 0 : jy * 0.3)), Math.max(0, z + (out[1] ? Math.abs(jz) : jz * 0.2))]);
      }),
    );
  }
  skin(body, rings);
  const parts = [body];
  void ring0;
  if (D.i > 0) {
    // many small leaf cards standing proud of the clipped surface: light on top, darker on the sides
    const lv = [newPart("Leaves (light)", material("Hedge leaves light", cols[0], 0.9), { twoSided: true, backMaterial: material("Hedge leaves light underside", mix(cols[0], [0.8, 0.9, 0.5], 0.3), 0.9) }), newPart("Leaves", material("Hedge leaves", cols[1], 0.9), { twoSided: true, backMaterial: material("Hedge leaves underside", mix(cols[1], [0.6, 0.8, 0.4], 0.3), 0.9) }), newPart("Leaves (shade)", material("Hedge leaves shade", cols[2], 0.92), { twoSided: true, backMaterial: material("Hedge leaves shade underside", mix(cols[2], [0.5, 0.65, 0.35], 0.3), 0.92) })];
    const cs = (0.045 + 0.04 * Math.min(H, 2)) * (D.i === 2 ? 0.75 : 1);
    const cardArea = cs * 0.7 * cs * 1.45 * 0.5;
    const count = Math.min(D.i === 2 ? 5200 : 2400, Math.round(([0, 1.3, 2.4][D.i] * (L * T + 2 * L * H)) / cardArea));
    for (let j = 0; j < count; j++) {
      const x = between(rnd, -L / 2 + 0.02, L / 2 - 0.02);
      const topSide = rnd() < 0.5;
      const sg = rnd() < 0.5 ? -1 : 1;
      if (rnd() < 0.05) {
        // the cut ends of the hedge are leafy too
        addCard(lv[1 + (rnd() < 0.4 ? 1 : 0)], [sg * (L / 2 + between(rnd, -0.02, 0.03)), between(rnd, -T / 2, T / 2), between(rnd, H * 0.05, H)], norm([sg, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6]), cs, cs * 0.7, rnd);
        continue;
      }
      const c = topSide ? [x, between(rnd, -T / 2 + rr * 0.5, T / 2 - rr * 0.5), H + between(rnd, -0.02, 0.03)] : [x, sg * (T / 2 + between(rnd, -0.02, 0.03)), between(rnd, H * 0.08, H - rr * 0.5)];
      const nrm = norm(topSide ? [(rnd() - 0.5) * 0.9, (rnd() - 0.5) * 0.9, 1] : [(rnd() - 0.5) * 0.9, sg + (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.7]);
      const part = lv[topSide ? (rnd() < 0.6 ? 0 : 1) : rnd() < 0.45 ? 0 : rnd() < 0.6 ? 1 : 2];
      addCard(part, c, nrm, cs * between(rnd, 0.7, 1.2), cs * 0.7, rnd);
    }
    parts.push(...lv);
  }
  return { parts, fit: false };
}

function grass(o, H, S, D, rnd, at = [0, 0, 0], scaleH = 1) {
  const winter = o.season === "Winter";
  const cols = winter ? ["#e0cc8a", "#c4ac68", "#a08a50"].map(rgb) : o.season === "Autumn" && (!o.leaf || o.leaf === "Natural") ? ["#e5c75f", "#c9a23c", "#a07a2a"].map(rgb) : leafColours(o, false);
  const mats = [material("Grass light", cols[0], 0.8), material("Grass", cols[1], 0.8), material("Grass dark", cols[2], 0.85)];
  const parts = mats.map((m, i) => newPart(["Blades (light)", "Blades", "Blades (dark)"][i], m, { twoSided: true }));
  const nb = [18, 42, 90][D.i];
  const segs = [3, 4, 6][D.i];
  const R = S / 2;
  for (let j = 0; j < nb; j++) {
    const a = rnd() * 6.28;
    const rb = Math.sqrt(rnd()) * R * 0.22;
    const bx = at[0] + Math.cos(a) * rb, by = at[1] + Math.sin(a) * rb;
    const hh = H * between(rnd, 0.5, 1) * scaleH;
    const lean = between(rnd, 0.08, 0.55) * (0.5 + rb / (R * 0.3));
    const az = a + between(rnd, -0.5, 0.5);
    const h = [Math.cos(az), Math.sin(az), 0];
    const reach = Math.min(R * 1.0, hh * lean * 1.4);
    const pts = [];
    const w = [];
    const gw = (0.006 + 0.014 * (H / 1)) * between(rnd, 0.8, 1.3);
    for (let i = 0; i <= segs; i++) {
      const s = i / segs;
      const out = reach * (s ** 1.6);
      const up = hh * (s - 0.35 * lean * s ** 2.2);
      pts.push(round6([bx + h[0] * out, by + h[1] * out, at[2] + up]));
      w.push(i === segs ? 0 : gw * (1 - 0.55 * s));
    }
    const T0 = norm(sub(pts[segs], pts[0]));
    const sd = norm(cross(T0, [0, 0, 1]));
    const tone = rnd() < 0.3 ? 0 : rnd() < 0.55 ? 1 : 2;
    ribbon(parts[tone], pts, w, sd.every(isFinite) ? sd : [1, 0, 0], D.i > 0 ? 0.35 : 0);
  }
  // feathery seed heads above the clump on some of the stems
  const heads = newPart("Seed heads", material("Seed heads", rgb(winter ? "#d9c58a" : "#cdbb7e"), 0.85), { soften: true });
  const nh = [0, 7, 18][D.i];
  for (let j = 0; j < nh; j++) {
    const a = rnd() * 6.28, rb = Math.sqrt(rnd()) * R * 0.3;
    const lean = between(rnd, 0.05, 0.28);
    const x0 = at[0] + Math.cos(a) * rb, y0 = at[1] + Math.sin(a) * rb;
    const top = H * between(rnd, 0.92, 1.18);
    const pts = [], w = [], t = [];
    const m = 4;
    const stem = [];
    for (let i = 0; i <= 3; i++) stem.push(round6([x0 + Math.cos(a) * lean * top * (i / 3) ** 2, y0 + Math.sin(a) * lean * top * (i / 3) ** 2, at[2] + top * 0.72 * (i / 3)]));
    const s0 = stem[3];
    for (let i = 0; i <= m; i++) {
      const s = i / m;
      pts.push(round6([s0[0] + Math.cos(a) * lean * 0.5 * top * s, s0[1] + Math.sin(a) * lean * 0.5 * top * s, s0[2] + top * 0.3 * s]));
      w.push(i === m ? 0 : H * 0.026 * Math.sin(Math.PI * (0.15 + 0.7 * s)));
      t.push(w[i] * 0.8);
    }
    tube(heads, stem, [0.004, 0.0035, 0.003, 0.003], 3);
    spindle(heads, pts, w, t);
  }
  const out = [...parts];
  if (heads.faces.length) out.push(heads);
  return { parts: out };
}

/** A lathe: the profile ([radius, height] points, going counter-clockwise in that plane seen from outside) turned round z. */
function lathe(part, profile, sides) {
  const rings = [];
  // a ring for each profile point; the profile goes up the outside and down the inside, so it is a loop of rings
  for (const [r, z] of profile) {
    const ring = [];
    for (let k = 0; k < sides; k++) {
      const a = (2 * Math.PI * k) / sides;
      ring.push(r <= 1e-9 ? [0, 0, z] : round6([Math.cos(a) * r, Math.sin(a) * r, z]));
    }
    rings.push(r <= 1e-9 ? [round6([0, 0, z])] : ring);
  }
  const F = part.faces;
  for (let i = 0; i < rings.length; i++) {
    const A = rings[i], B = rings[(i + 1) % rings.length];
    for (let k = 0; k < sides; k++) {
      const k1 = (k + 1) % sides;
      if (A.length === 1 && B.length === 1) continue;
      if (A.length === 1) F.push([A[0], B[k1], B[k]]);
      else if (B.length === 1) F.push([A[k], A[k1], B[0]]);
      else F.push([A[k], A[k1], B[k1]], [A[k], B[k1], B[k]]);
    }
  }
}

function potted(o, H, S, D, rnd) {
  const potH = Math.min(H * 0.3, 0.5);
  const rt = Math.min(S * 0.4, potH * 0.85 + 0.05);
  const rb = rt * 0.66;
  const wall = Math.max(0.012, rt * 0.07);
  const potHex = { Terracotta: "#b5603a", White: "#ece8df", Charcoal: "#3a3d42" }[o.pot] || "#b5603a";
  const pot = newPart("Pot", material("Pot", rgb(potHex), 0.7), { soften: true });
  const sides = [12, 18, 28][D.i];
  // outside up, over the rim, inside down to the floor, and the middle of the floor
  const profile = [[0, 0], [rb, 0], [rt * 0.98, potH * 0.88], [rt * 1.06, potH * 0.88], [rt * 1.06, potH], [rt - wall, potH], [rb - wall * 0.8, wall], [0, wall]];
  lathe(pot, profile, sides);
  const soil = newPart("Soil", material("Soil", rgb("#4a382a"), 1), {});
  const sr = rt - wall * 1.01;
  lathe(soil, [[0, potH * 0.7], [sr, potH * 0.7], [sr, potH * 0.86], [0, potH * 0.86]], sides);
  const parts = [pot, soil];
  const top = potH * 0.86;
  const hp = H - top;
  const plant = o.potPlant;
  const sp = plant === "Bushy" ? Math.max(S * 1.1, hp * 0.9) : Math.min(S, rt * 2 * 1.9);
  const cols = leafColours({ ...o, season: o.season === "Winter" ? "Summer" : o.season }, true);
  const inner = [];
  const shift = (list) => list.map((p) => ({ ...p, faces: p.faces.map((f) => f.map((q) => [q[0], q[1], q[2] + top])) }));
  if (plant === "Bushy") {
    const s = shrub({ ...o, season: o.season === "Winter" ? "Summer" : o.season }, hp * 0.9, sp, D, rnd, 0.55);
    inner.push(...s.parts);
  } else if (plant === "Small tree") {
    const bark = newPart("Stem", material("Stem", rgb(BARK["Potted plant"]), 0.95), { soften: true });
    const trunkTop = hp * 0.58;
    const pts = [], rad = [];
    for (let i = 0; i <= 5; i++) {
      pts.push(round6([Math.sin(i * 1.1) * hp * 0.01, 0, (trunkTop * i) / 5]));
      rad.push(Math.max(0.008, hp * 0.018) * (1 - 0.25 * (i / 5)));
    }
    tube(bark, pts, rad, 6);
    const nm = [material("Leaves light", cols[0], 0.85), material("Leaves", cols[1], 0.85), material("Leaves dark", cols[2], 0.9)];
    const lv = nm.map((m, i) => newPart(["Leaves (light)", "Leaves", "Leaves (shade)"][i], m, { soften: true }));
    const rr = Math.min(sp / 2, hp * 0.22);
    const c = [0, 0, trunkTop + rr * 0.75];
    const ball = [[1, 1], [2, 4], [3, 7]][D.i];
    for (let j = 0; j < ball[1]; j++) {
      const a = rnd() * 6.28, e = between(rnd, -0.5, 1.1);
      const k = j === 0 ? 0 : 1;
      const cc = j === 0 ? c : add(c, [Math.cos(a) * Math.cos(e) * rr * 0.5, Math.sin(a) * Math.cos(e) * rr * 0.5, Math.sin(e) * rr * 0.5]);
      blob(lv[k === 0 ? 1 : j % 3], cc, [rr * (j === 0 ? 1 : 0.55), rr * (j === 0 ? 1 : 0.55), rr * (j === 0 ? 0.95 : 0.55)], rnd() * 6.28, D.i === 0 ? 1 : 2, 0.12, rnd, 1);
    }
    inner.push(bark, ...lv);
  } else if (plant === "Fern") {
    const lf = newPart("Fern fronds", material("Fern", mix(cols[0], cols[1], 0.5), 0.8), { twoSided: true, backMaterial: material("Fern underside", mix(cols[0], [0.85, 0.9, 0.75], 0.4), 0.8) });
    const st = newPart("Fern stalks", material("Fern stalks", rgb("#6b7a3a"), 0.9), { soften: true });
    const n = [8, 13, 20][D.i];
    const L = Math.max(hp * 0.8, sp * 0.6);
    for (let j = 0; j < n; j++) {
      const az = j * GOLDEN + between(rnd, -0.2, 0.2);
      const elev = lerp(1.3, 0.5, Math.pow(j / (n - 1), 0.7)) + between(rnd, -0.1, 0.1);
      addFrond(st, lf, [0, 0, 0], az, elev, L * between(rnd, 0.7, 1.05), 0.5, [8, 12, 16][D.i], L * 0.16, 0.05, rnd, 0.005);
    }
    inner.push(st, lf);
  } else {
    // spiky leaves, standing up and leaning out
    const mats = [material("Spiky leaves", mix(cols[1], cols[2], 0.5), 0.75), material("Spiky leaves edge", mix(cols[0], [0.9, 0.9, 0.45], 0.3), 0.75)];
    const lv = mats.map((m, i) => newPart(["Leaf blades", "Leaf blades (edge)"][i], m, { twoSided: true }));
    const n = [9, 13, 18][D.i];
    for (let j = 0; j < n; j++) {
      const az = j * GOLDEN + between(rnd, -0.2, 0.2);
      const hh = hp * between(rnd, 0.5, 1);
      const lean = between(rnd, 0.05, 0.45);
      const h = [Math.cos(az), Math.sin(az), 0];
      const rb = sp * 0.04 * Math.sqrt(rnd());
      const pts = [], w = [];
      const m = [3, 4, 5][D.i];
      for (let i = 0; i <= m; i++) {
        const s = i / m;
        pts.push(round6([h[0] * (rb + hh * lean * s * s), h[1] * (rb + hh * lean * s * s), hh * s]));
        w.push(i === m ? 0 : sp * 0.1 * Math.sin(Math.PI * (0.2 + 0.55 * s)) + 0.004);
      }
      const sd = norm(cross(h, [0, 0, 1]));
      ribbon(lv[j % 3 === 0 ? 1 : 0], pts, w, sd, 0.3);
    }
    inner.push(...lv);
  }
  const plantOnly = { parts: inner.filter((p) => p.faces.length) };
  fitSize(plantOnly, hp, sp);
  parts.push(...shift(plantOnly.parts));
  return { parts, fit: false };
}

function fmtLen(m, units) {
  if (units === "ft" || units === "in") return `${parseFloat((m * 3.28084).toFixed(1))} ft`;
  return m >= 1 ? `${parseFloat(m.toFixed(1))} m` : `${Math.round(m * 100)} cm`;
}
