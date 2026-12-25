// Panels and lattices: fill a selected flat face with a real cut-through panel (honeycomb, Voronoi, louvres, slats, round or
// slot holes, diamond lattice or a Moorish-style star pattern). The panel is one closed solid: a border all round, bars of
// the thickness you choose between the openings, and the depth you choose, so it can be 3D printed or sent to a laser
// cutter or CNC (the face you start from is the cutting drawing). Louvres are a frame with real tilted slats.
//
// Everything is worked out in the face's own flat 2D space first. The openings are cut to the border, and any that can't be cut
// cleanly are left out, then the solid is made with the engine: the outline, the openings as holes, then one push.

const PATTERNS = ["Honeycomb", "Voronoi", "Louvres", "Slats", "Round holes", "Slot holes", "Diamond lattice", "Moorish star"];
const DIRECTIONS = ["Out of the face", "Into the face"];
const LAYOUTS = ["Staggered", "Square"];
const MATERIALS = {
  "Birch plywood": ["#d9c29a", 0.7, 0],
  "Oak": ["#b88a52", 0.7, 0],
  "White acrylic": ["#f2f2ee", 0.25, 0],
  "Clear blue acrylic": ["#8fb8d6", 0.15, 0],
  Aluminium: ["#b9bcc0", 0.35, 0.9],
  "Painted steel": ["#3d4a57", 0.5, 0.6],
  Brass: ["#c4a04a", 0.35, 0.9],
  "Black plastic": ["#26272a", 0.45, 0],
};
/** The size (metres) that 0 means: the repeat of the pattern. */
const TYPICAL = { Honeycomb: 0.04, Voronoi: 0.06, Louvres: 0.04, Slats: 0.03, "Round holes": 0.03, "Slot holes": 0.03, "Diamond lattice": 0.05, "Moorish star": 0.12 };
const MAX_OPENINGS = 2500;
const MAX_WORK = 300000; // cutting work (about 30 microseconds each): a many-cornered face with many openings is refused before it takes minutes
const EPS = 1e-9;
const SEGMENTS = 24;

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

sketchcraft.command("panel-lattice", async (ctx) => {
  const sel = ctx.selection || {};
  if (!(sel.faces || []).length) return ctx.toast("Select the flat face to fill with a panel first.");
  if (sel.faces.length > 1) return ctx.toast("Select one face at a time.");
  const faces = await readFaces(ctx, sel.faces);
  if (!faces.length) return ctx.toast("Couldn't read the selected face. Select a face, not an edge or group.");
  const f = faces[0];
  if (f.outer.length + (f.inner || []).reduce((n, h) => n + h.length, 0) > 400) return ctx.toast("That face has more than 400 corners. Split it into smaller faces first.");

  let o = { pattern: "Honeycomb", size: 0, bar: 0.006, border: 0.02, depth: 0.01, length: 0, angle: 40, star: 0.55, layout: LAYOUTS[0], rotation: 0, direction: DIRECTIONS[0], seed: 1, material: "Birch plywood", colour: "", removeFace: false, name: "" };
  let plan = null;
  for (;;) {
    const a = await askForm(ctx, {
      title: "Panels and lattices",
      text: `Face: ${fmtArea(f.area, ctx.units)}. You'll see how many openings it has, and how much is open, before anything is built.`,
      ok: "Next",
      fields: [
        { id: "pattern", label: "Pattern", type: "choice", options: PATTERNS, value: o.pattern, section: "Pattern" },
        { id: "size", label: "Size of one repeat", type: "length", value: o.size, min: 0, max: 5, hint: "Across one honeycomb cell, Voronoi cell, hole spacing or diamond. For louvres and slats, the distance from one bar to the next. 0 picks a typical size" },
        { id: "bar", label: "Bar thickness", type: "length", value: o.bar, min: 0.0005, max: 0.2, hint: "The solid left between openings. 1 mm or more for 3D printing, about the sheet thickness for laser cutting" },
        { id: "border", label: "Border width", type: "length", value: o.border, min: 0, max: 1, hint: "A solid frame all round the edge" },
        { id: "depth", label: "Depth", type: "length", value: o.depth, min: 0.0005, max: 1, hint: "How thick the panel is" },
        { id: "direction", label: "Panel goes", type: "choice", options: DIRECTIONS, value: o.direction, hint: "Out of the face, the way it points, or into it" },
        { id: "rotation", label: "Turn the pattern (degrees)", type: "number", value: o.rotation, min: -180, max: 180, section: "More about the pattern" },
        { id: "length", label: "Slot or diamond length", type: "length", value: o.length, min: 0, max: 5, hint: "Slot holes: the slot's length. Diamond lattice: the diamond's height. 0 picks one" },
        { id: "angle", label: "Louvre angle (degrees)", type: "number", value: o.angle, min: 0, max: 75, hint: "Louvres only: how far the slats tilt" },
        { id: "star", label: "Star depth", type: "number", value: o.star, min: 0.3, max: 0.8, hint: "Moorish star only: how deep the star's points go" },
        { id: "layout", label: "Holes line up", type: "choice", options: LAYOUTS, value: o.layout, hint: "Round and slot holes only" },
        { id: "seed", label: "Seed", type: "number", value: o.seed, min: 0, max: 999999, hint: "Voronoi only: the same seed gives the same cells" },
        { id: "material", label: "Material", type: "choice", options: Object.keys(MATERIALS), value: o.material, section: "Result" },
        { id: "colour", label: "Own colour", type: "text", value: o.colour, hint: "Optional: #rrggbb, instead of the material's" },
        { id: "removeFace", label: "Remove the original face", type: "check", value: o.removeFace, hint: "Leaves the panel standing in an opening where the face was" },
        { id: "name", label: "Name", type: "text", value: o.name, hint: "Optional" },
      ],
    });
    if (!a) return;
    o = { ...o, ...a, seed: Math.round(a.seed), colour: (a.colour || "").trim(), name: (a.name || "").trim() };
    const problem = checkOptions(o);
    if (problem) {
      const b = await askForm(ctx, { title: "Panels and lattices", text: problem, ok: "Back", fields: [] });
      if (!b) return;
      continue;
    }
    plan = await planPanel(ctx, f, o);
    const lines = [];
    if (plan.error) lines.push(plan.error);
    else {
      lines.push(`${plural(plan.stats.openings, "opening")}${plan.stats.cut ? ` (${plan.stats.cut} cut to the border)` : ""}. ${plan.stats.open}% of the face is open.`);
      if (plan.stats.dropped) lines.push(`${plural(plan.stats.dropped, "opening")} left out because they would cross the border.`);
      lines.push(...plan.notes);
    }
    const b = await askForm(ctx, {
      title: "Panels and lattices",
      text: lines.join("\n"),
      ok: plan.error ? "Back" : "Build",
      fields: plan.error ? [] : [{ id: "back", label: "Go back and change the settings", type: "check", value: false }],
    });
    if (!b) return;
    if (plan.error || b.back) continue;
    break;
  }
  const made = await buildPanel(ctx, f, plan, o);
  if (!made) return ctx.toast("Couldn't build the panel.");
  ctx.select({ groups: [made] });
  const st = plan.stats;
  ctx.show({
    title: `${o.pattern}: ${plural(st.openings, "opening")}`,
    text: `A ${fmtMm(o.depth)} deep panel, ${st.open}% open.`,
    table: {
      columns: ["What", "Value"],
      rows: [
        ["Openings", st.openings],
        ["Cut to the border", st.cut],
        ["Left out at the border", st.dropped],
        ...(st.slats ? [["Slats", st.slats]] : []),
        ["Open area", `${st.open}%`],
        ["Bar thickness", fmtMm(o.bar)],
        ["Border width", fmtMm(o.border)],
        ["Depth", fmtMm(o.depth)],
        ["Smallest bar or opening", fmtMm(st.feature)],
      ],
    },
  });
  ctx.toast(`${o.pattern}: ${plural(st.openings, "opening")}, ${st.open}% open.`);
});

const fmtMm = (m) => `${parseFloat((m * 1000).toFixed(m < 0.01 ? 2 : 1))} mm`;

/** The form's problems, in plain words, or "". */
function checkOptions(o) {
  if (!PATTERNS.includes(o.pattern)) return "Pick a pattern from the list.";
  if (!(o.bar >= 0.0005)) return "Bars can't be thinner than 0.5 mm.";
  if (!(o.depth >= 0.0005)) return "Depth must be at least 0.5 mm.";
  if (o.border < 0) return "The border can't be negative.";
  if (o.colour && !/^#?[0-9a-fA-F]{6}$/.test(o.colour)) return `"${o.colour}" is not a colour. Write it as #rrggbb, or leave it empty.`;
  const size = o.size > 0 ? o.size : TYPICAL[o.pattern];
  if (size <= o.bar * 1.2) return "The repeat is too small for that bar thickness, so there would be no openings. Use a bigger size or thinner bars.";
  if (o.pattern === "Louvres" && size <= o.bar / Math.cos((o.angle * Math.PI) / 180) + 0.0005) return "The slats would touch. Use more space between them, thinner bars or a smaller angle.";
  return "";
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const area2 = (ring) => {
  let s = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};
const plural = (n, one) => `${n} ${n === 1 ? one : one + "s"}`;

/** A deterministic number in [0, 1) from a seed and up to three whole numbers (a hash, so a tile's colour never depends on its neighbours). */
function hash01(seed, a = 0, b = 0, c = 0) {
  let h = (seed * 374761393 + a * 668265263 + b * 2147483647 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** The flat frame of a face: an origin, two unit axes U and V (U x V is its normal), and its outlines in that frame. */
function faceFrame(f) {
  const n = norm(f.normal || [0, 0, 1]);
  let U;
  if (Math.abs(n[2]) < 0.999) U = norm(cross([0, 0, 1], n));
  else {
    // a floor or ceiling: along its longest edge
    let best = 0;
    U = [1, 0, 0];
    for (let i = 0; i < f.outer.length; i++) {
      const d = sub(f.outer[(i + 1) % f.outer.length], f.outer[i]);
      const l = Math.hypot(d[0], d[1], d[2]);
      if (l > best + 1e-9) ((best = l), (U = norm(d)));
    }
  }
  const V = cross(n, U);
  const O = f.outer[0];
  const flat = (p) => [dot(sub(p, O), U), dot(sub(p, O), V)];
  return { n, U, V, O, outer: f.outer.map(flat), inner: (f.inner || []).map((h) => h.map(flat)) };
}

/** [minx, miny, maxx, maxy] of a list of points */
function bboxOf(pts) {
  let b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts) b = [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[2] ?? p[0]), Math.max(b[3], p[3] ?? p[1])];
  return b;
}

/** `poly` cut to the side of the line through m (m + t d) that d points to. */
function clipHalf(poly, m, d) {
  const side = (q) => (q[0] - m[0]) * d[0] + (q[1] - m[1]) * d[1];
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const sa = side(a), sb = side(b);
    if (sa >= 0) out.push(a);
    if ((sa > 0 && sb < 0) || (sa < 0 && sb > 0)) {
      const t = sa / (sa - sb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** A convex counter-clockwise polygon with every edge moved in by `d`, or null if it is too small for that. */
function insetConvex(poly, d) {
  if (!d) return poly;
  const n = poly.length;
  const lines = [];
  // the left normal of (dx, dy) is (-dy, dx): move the line along it
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy);
    if (l < 1e-12) return null;
    lines[i] = { p: [a[0] - (dy / l) * d, a[1] + (dx / l) * d], dir: [dx / l, dy / l] };
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const A = lines[(i + n - 1) % n], B = lines[i];
    const den = A.dir[0] * B.dir[1] - A.dir[1] * B.dir[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((B.p[0] - A.p[0]) * B.dir[1] - (B.p[1] - A.p[1]) * B.dir[0]) / den;
    out.push([A.p[0] + A.dir[0] * t, A.p[1] + A.dir[1] * t]);
  }
  // still the same shape (not turned inside out), and still has some size
  if (area2(out) < 1e-10 || area2(out) > area2(poly)) return null;
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n], c = out[i], e = out[(i + 1) % n];
    if ((b[0] - a[0]) * (e[0] - c[0]) + (b[1] - a[1]) * (e[1] - c[1]) <= 0) return null;
  }
  return out;
}

/**
 * The region (outer outline minus holes) as convex trapezoids between vertical lines through every corner: they have
 * no overlap and no gaps, and cover the region exactly, holes and dents included. Sorted by x for lookup.
 */
function sliceRegion(outer, inner) {
  const rings = [outer, ...inner];
  const edges = [];
  const xs = [];
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      let a = ring[i], b = ring[(i + 1) % ring.length];
      xs.push(a[0]);
      if (Math.abs(a[0] - b[0]) < EPS) continue; // upright edges bound no slice by themselves
      if (a[0] > b[0]) [a, b] = [b, a];
      edges.push({ a, b, m: (b[1] - a[1]) / (b[0] - a[0]) });
    }
  xs.sort((p, q) => p - q);
  const cuts = [];
  for (const x of xs) if (!cuts.length || x - cuts[cuts.length - 1] > 1e-9) cuts.push(x);
  const slices = [];
  for (let k = 0; k + 1 < cuts.length; k++) {
    const xa = cuts[k], xb = cuts[k + 1];
    const mid = (xa + xb) / 2;
    const span = edges.filter((e) => e.a[0] <= mid && e.b[0] >= mid).map((e) => ({ ya: e.a[1] + e.m * (xa - e.a[0]), yb: e.a[1] + e.m * (xb - e.a[0]), ym: e.a[1] + e.m * (mid - e.a[0]) }));
    span.sort((p, q) => p.ym - q.ym);
    for (let i = 0; i + 1 < span.length; i += 2) {
      const lo = span[i], hi = span[i + 1];
      const poly = [[xa, lo.ya], [xb, lo.yb], [xb, hi.yb], [xa, hi.ya]];
      // a triangle when two corners meet
      const clean = poly.filter((q, j) => Math.hypot(q[0] - poly[(j + 1) % 4][0], q[1] - poly[(j + 1) % 4][1]) > 1e-12);
      if (clean.length >= 3 && area2(clean) > 1e-12) slices.push({ poly: clean, box: bboxOf(clean) });
    }
  }
  return { slices, cuts, box: bboxOf(outer) };
}

/** Is this point inside the region (even-odd over the outer outline and the holes)? */
function inRegion(p, rings) {
  let inside = false;
  for (const ring of rings)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
  return inside;
}

function segmentsCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12));
}

/** `subject` (convex) cut by the convex counter-clockwise `clip` (Sutherland-Hodgman). */
function clipConvex(subject, clip) {
  let out = subject;
  for (let i = 0; i < clip.length && out.length; i++) {
    const a = clip[i], b = clip[(i + 1) % clip.length];
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // the inside is the left of a -> b, whose normal is (-dy, dx)
    out = clipHalf(out, m, [-(b[1] - a[1]), b[0] - a[0]]);
  }
  return out;
}

/** Join convex pieces of one tile back into whole outlines: [{ ring (CCW), holes: [ring] }] */
function joinPieces(pieces) {
  if (pieces.length === 1) return [{ ring: simplify(pieces[0]), holes: [] }];
  const snap = (p) => [Math.round(p[0] * 1e8) / 1e8, Math.round(p[1] * 1e8) / 1e8];
  const key = (p) => p[0] + "," + p[1];
  let edges = [];
  const vertices = new Map();
  for (const piece of pieces) {
    const ring = piece.map(snap);
    for (let i = 0; i < ring.length; i++) {
      vertices.set(key(ring[i]), ring[i]);
      const a = ring[i], b = ring[(i + 1) % ring.length];
      if (key(a) !== key(b)) edges.push([a, b]);
    }
  }
  // split an edge where another piece has a corner on it, so shared stretches match exactly
  // (the corners are sorted along x, so an edge only looks at the ones in its own x range: the work grows with the pieces, not their square)
  const byX = [...vertices.values()].sort((p, q) => p[0] - q[0]);
  const split = [];
  for (const [a, b] of edges) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const on = [];
    const xLo = Math.min(a[0], b[0]) - 2e-8, xHi = Math.max(a[0], b[0]) + 2e-8;
    const yLo = Math.min(a[1], b[1]) - 2e-8, yHi = Math.max(a[1], b[1]) + 2e-8;
    let from0 = 0, to0 = byX.length;
    while (from0 < to0) {
      const mid = (from0 + to0) >> 1;
      if (byX[mid][0] < xLo) from0 = mid + 1;
      else to0 = mid;
    }
    for (let vi = from0; vi < byX.length && byX[vi][0] <= xHi; vi++) {
      const v = byX[vi];
      if (v[1] < yLo || v[1] > yHi) continue;
      if (key(v) === key(a) || key(v) === key(b)) continue;
      const t = ((v[0] - a[0]) * dx + (v[1] - a[1]) * dy) / l2;
      if (t <= 1e-9 || t >= 1 - 1e-9) continue;
      if (Math.hypot(a[0] + dx * t - v[0], a[1] + dy * t - v[1]) < 2e-8) on.push([t, v]);
    }
    on.sort((p, q) => p[0] - q[0]);
    let prev = a;
    for (const [, v] of on) {
      split.push([prev, v]);
      prev = v;
    }
    split.push([prev, b]);
  }
  // an edge and its reverse (from the piece next door) cancel
  const pending = new Map();
  for (const e of split) {
    const back = key(e[1]) + ">" + key(e[0]);
    const waiting = pending.get(back);
    if (waiting && waiting.length) {
      waiting.pop();
      continue;
    }
    const fwd = key(e[0]) + ">" + key(e[1]);
    if (!pending.has(fwd)) pending.set(fwd, []);
    pending.get(fwd).push(e);
  }
  edges = [...pending.values()].flat();
  // follow the edges that are left round into outlines
  const from = new Map();
  for (const e of edges) {
    if (!from.has(key(e[0]))) from.set(key(e[0]), []);
    from.get(key(e[0])).push(e);
  }
  const used = new Set();
  const loops = [];
  for (const e0 of edges) {
    if (used.has(e0)) continue;
    const loop = [];
    let e = e0;
    let guard = edges.length + 2;
    while (e && !used.has(e) && guard-- > 0) {
      used.add(e);
      loop.push(e[0]);
      const next = (from.get(key(e[1])) || []).filter((x) => !used.has(x));
      if (!next.length) break;
      if (next.length === 1) e = next[0];
      else {
        // at a pinch, keep to the right-most turn so touching outlines stay apart
        const ang = (x) => Math.atan2((e[1][0] - e[0][0]) * (x[1][1] - x[0][1]) - (e[1][1] - e[0][1]) * (x[1][0] - x[0][0]), (e[1][0] - e[0][0]) * (x[1][0] - x[0][0]) + (e[1][1] - e[0][1]) * (x[1][1] - x[0][1]));
        next.sort((p, q) => ang(p) - ang(q));
        e = next[0];
      }
      if (e[0] === e0[0]) break;
    }
    if (loop.length >= 3) loops.push(loop);
  }
  const rings = loops.map(simplify).filter((r) => r.length >= 3);
  const outers = rings.filter((r) => area2(r) > 1e-12);
  const holes = rings.filter((r) => area2(r) < -1e-12);
  return outers.map((ring) => ({ ring, holes: holes.filter((h) => inPoly(h[0], ring)) }));
}

/** Drop repeated points and corners that are not corners. */
function simplify(ring) {
  const r = ring.slice();
  // one pass along the ring: after a corner goes, look again from the one before it (its neighbour changed), not from the start
  let i = 0;
  while (r.length > 3 && i < r.length) {
    const a = r[(i + r.length - 1) % r.length], b = r[i], c = r[(i + 1) % r.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    const l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    if (Math.abs(cr) / l < 1e-9 || (Math.abs(b[0] - a[0]) < 1e-10 && Math.abs(b[1] - a[1]) < 1e-10)) {
      r.splice(i, 1);
      i = i === r.length ? 0 : Math.max(0, i - 1); // the last corner went: the first one has a new neighbour
    } else i++;
  }
  return r;
}

/** Cut a convex tile to the region: [{ ring, holes }] pieces, each one outline (a tile with a hole in it is split in two). */
function cutTile(tile, region, depth = 0) {
  const { slices, cuts } = region;
  const box = bboxOf(tile);
  // the slices this tile can touch: binary search the cut positions, then test each one's box
  const pieces = [];
  let lo = 0, hi = slices.length;
  // slices are in x order: find the first whose right side reaches the tile
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (slices[mid].box[2] < box[0] - 1e-9) lo = mid + 1;
    else hi = mid;
  }
  for (let k = lo; k < slices.length && slices[k].box[0] <= box[2] + 1e-9; k++) {
    const s = slices[k];
    if (s.box[3] < box[1] - 1e-9 || s.box[1] > box[3] + 1e-9) continue;
    region.work = (region.work || 0) + 1 + (tile.length + s.poly.length) / 8; // a count of the clipping done, for the work budget
    const c = clipConvex(tile, s.poly);
    if (c.length >= 3 && area2(c) > 1e-12) pieces.push(c);
  }
  void cuts;
  if (!pieces.length) return [];
  const joined = joinPieces(pieces);
  const out = [];
  for (const j of joined) {
    if (!j.holes.length) {
      out.push(j);
      continue;
    }
    // a hole inside a tile: cut the tile across the hole in two, and tile each half
    if (depth > 2) continue;
    const hb = bboxOf(j.holes[0]);
    const y = (hb[1] + hb[3]) / 2;
    for (const keep of [1, -1]) {
      const half = clipHalf(tile, [0, y], [0, keep]);
      if (half.length >= 3 && area2(half) > 1e-12) out.push(...cutTile(half, region, depth + 1));
    }
  }
  return out;
}

function centroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i], [x1, y1] = poly[(i + 1) % poly.length];
    const f = x0 * y1 - x1 * y0;
    a += f;
    cx += (x0 + x1) * f;
    cy += (y0 + y1) * f;
  }
  return a ? [cx / (3 * a), cy / (3 * a)] : poly[0];
}

/** The faces with their outlines: from the top level or from inside groups. */
async function readFaces(ctx, ids) {
  const want = new Set(ids);
  const out = [];
  const take = (r) => {
    if (r && r.ok) for (const f of r.faces || []) if (want.has(f.id) && f.outer && f.outer.length >= 3 && !out.some((g) => g.id === f.id)) out.push(f);
  };
  take(await ctx.run({ cmd: "faces", outlines: true }));
  if (out.length < want.size) {
    const info = await ctx.run({ cmd: "info" });
    for (const g of (info && info.groups) || []) {
      if (out.length >= want.size) break;
      take(await ctx.run({ cmd: "faces", group: g.id, outlines: true }));
    }
  }
  return out;
}

/** Square metres as text (in square feet for a model in feet or inches). */
function fmtArea(m2, units) {
  const sq = units === "ft" || units === "in" ? [10.7639104, "ft²"] : [1, "m²"];
  const v = m2 * sq[0];
  return `${parseFloat(v.toFixed(v < 10 ? 2 : 1))} ${sq[1]}`;
}

const inPoly = (p, ring) => inRegion(p, [ring]);

// ---- planning -----------------------------------------------------------------------------------------------------

const toFlat = (fr, p) => [dot(sub(p, fr.O), fr.U), dot(sub(p, fr.O), fr.V)];
const at3 = (fr, p, h = 0) => {
  const r = (v) => Math.round(v * 1e6) / 1e6;
  return [r(fr.O[0] + fr.U[0] * p[0] + fr.V[0] * p[1] + fr.n[0] * h), r(fr.O[1] + fr.U[1] * p[0] + fr.V[1] * p[1] + fr.n[1] * h), r(fr.O[2] + fr.U[2] * p[0] + fr.V[2] * p[1] + fr.n[2] * h)];
};

/** The face with its edges moved in by `w` (an inset made in a scratch group and thrown away): { outer, inner } in the face's flat frame, or { error }. */
async function erode(ctx, f, fr, w) {
  const g = await ctx.run({ cmd: "begin_group", name: "scratch" });
  if (!g.ok) return { error: "Couldn't work out the border." };
  let res = null;
  try {
    const p = await ctx.run({ cmd: "polygon", points: f.outer });
    for (const h of f.inner || []) {
      const hp = await ctx.run({ cmd: "polygon", points: h });
      if (hp.ok) await ctx.run({ cmd: "delete", ids: [hp.face] });
    }
    await ctx.run({ cmd: "end_group" });
    const r = p.ok ? await ctx.run({ cmd: "inset", faces: [p.face], distance: Math.round(w * 1e6) / 1e6 }) : null;
    if (r && r.ok && (r.faces || []).length) {
      const all = await ctx.run({ cmd: "faces", outlines: true });
      const inner = (all.faces || []).find((x) => x.id === r.faces[0]);
      if (inner) res = { outer: inner.outer.map((q) => toFlat(fr, q)), inner: (inner.inner || []).map((h) => h.map((q) => toFlat(fr, q))) };
    }
  } finally {
    await ctx.run({ cmd: "delete", ids: [g.group] });
  }
  if (!res || Math.abs(area2(res.outer)) < 1e-9) return { error: "The border is too wide for this face. Use a narrower border." };
  return res;
}

const isConvex = (ring) => {
  let sign = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], c = ring[(i + 2) % ring.length];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) < 1e-12) continue;
    if (!sign) sign = Math.sign(cr);
    else if (Math.sign(cr) !== sign) return false;
  }
  return true;
};

const polyArea = (r) => Math.abs(area2(r));

/** [x, y] ring of a circle (or an ellipse) with n corners, counter-clockwise */
const circle = (cx, cy, r, n = SEGMENTS) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * (i + 0.5)) / n), cy + r * Math.sin((2 * Math.PI * (i + 0.5)) / n)]);

/** A slot: a rectangle with round ends, `len` long and `wid` wide, centred at (cx, cy), lying along x. */
function slotRing(cx, cy, len, wid) {
  const r = wid / 2, c = (len - wid) / 2, k = 8;
  const pts = [];
  for (let i = 0; i <= k; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / k;
    pts.push([cx + c + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  for (let i = 0; i <= k; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / k;
    pts.push([cx - c + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

const rotate = (th) => {
  const c = Math.cos(th), s = Math.sin(th);
  return { fwd: ([x, y]) => [x * c - y * s, x * s + y * c], back: ([x, y]) => [x * c + y * s, -x * s + y * c] };
};

/** Every opening of the pattern that touches the box [x0, x1] x [y0, y1] (pattern space): { poly, cell, whole } */
function openingsOf(pattern, o, S, x0, y0, x1, y1) {
  const out = [];
  const add = (poly, cell, whole) => out.push({ poly, cell, whole });
  const bar = o.bar;
  switch (pattern) {
    case "Honeycomb": {
      const R = S / Math.sqrt(3);
      const verts = [0, 1, 2, 3, 4, 5].map((k) => [R * Math.cos(Math.PI / 2 + (k * Math.PI) / 3), R * Math.sin(Math.PI / 2 + (k * Math.PI) / 3)]);
      for (let j = Math.floor(y0 / (1.5 * R)) - 1; j <= Math.ceil(y1 / (1.5 * R)) + 1; j++)
        for (let i = Math.floor(x0 / S) - 2; i <= Math.ceil(x1 / S) + 1; i++) {
          const cx = S * (i + 0.5 * (((j % 2) + 2) % 2)), cy = 1.5 * R * j;
          add(verts.map(([x, y]) => [cx + x, cy + y]), true, false);
        }
      break;
    }
    case "Voronoi": {
      voronoiCells(S, o.seed, x0, y0, x1, y1, (poly) => add(poly, true, false));
      break;
    }
    case "Slats": {
      for (let j = Math.floor(y0 / S) - 1; j <= Math.ceil(y1 / S); j++) add([[x0 - 1, j * S + bar / 2], [x1 + 1, j * S + bar / 2], [x1 + 1, (j + 1) * S - bar / 2], [x0 - 1, (j + 1) * S - bar / 2]], false, false);
      break;
    }
    case "Round holes": {
      const d = S - bar;
      const rowH = o.layout === "Staggered" ? (S * Math.sqrt(3)) / 2 : S;
      for (let j = Math.floor(y0 / rowH) - 1; j <= Math.ceil(y1 / rowH); j++)
        for (let i = Math.floor(x0 / S) - 2; i <= Math.ceil(x1 / S) + 1; i++) add(circle(S * (i + (o.layout === "Staggered" ? 0.5 * (((j % 2) + 2) % 2) : 0)), j * rowH, d / 2), false, true);
      break;
    }
    case "Slot holes": {
      const wid = S - bar;
      const len = Math.max(o.length > 0 ? o.length : 3 * S, wid * 1.2);
      const px = len + bar;
      for (let j = Math.floor(y0 / S) - 1; j <= Math.ceil(y1 / S); j++)
        for (let i = Math.floor(x0 / px) - 2; i <= Math.ceil(x1 / px) + 1; i++) add(slotRing(px * (i + (o.layout === "Staggered" ? 0.5 * (((j % 2) + 2) % 2) : 0)), j * S, len, wid), false, true);
      break;
    }
    case "Diamond lattice": {
      const W = S, H = o.length > 0 ? o.length : 1.4 * S;
      for (let j = Math.floor(y0 / H) - 1; j <= Math.ceil(y1 / H); j++)
        for (let i = Math.floor(x0 / W) - 1; i <= Math.ceil(x1 / W); i++)
          for (const [ox, oy] of [[0, 0], [W / 2, H / 2]]) {
            const cx = i * W + ox, cy = j * H + oy;
            add([[cx + W / 2, cy], [cx, cy + H / 2], [cx - W / 2, cy], [cx, cy - H / 2]], true, false);
          }
      break;
    }
    case "Moorish star": {
      // octagons and diamonds (the truncated square tiling) with an 8 pointed star in each octagon; the star, the kites round it
      // and the diamonds are the openings, so the bars are the lines of the classic pattern
      const P = S, A = P / 2, Rv = A / Math.cos(Math.PI / 8), side = P / (1 + Math.SQRT2);
      const rIn = A * o.star;
      const pol = (r, deg) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
      const star = [], kites = [];
      for (let k = 0; k < 8; k++) {
        star.push(pol(A, 45 * k), pol(rIn, 45 * k + 22.5));
        kites.push([pol(A, 45 * k), pol(Rv, 45 * k + 22.5), pol(A, 45 * k + 45), pol(rIn, 45 * k + 22.5)]);
      }
      const dh = side / Math.SQRT2;
      const diamond = [[dh, 0], [0, dh], [-dh, 0], [0, -dh]];
      for (let j = Math.floor(y0 / P) - 1; j <= Math.ceil(y1 / P); j++)
        for (let i = Math.floor(x0 / P) - 1; i <= Math.ceil(x1 / P); i++) {
          const mv = (poly, dx, dy) => poly.map(([x, y]) => [x + i * P + dx, y + j * P + dy]);
          add(mv(star, 0, 0), true, true);
          for (const k of kites) add(mv(k, 0, 0), true, true);
          add(mv(diamond, P / 2, P / 2), true, true);
        }
      break;
    }
  }
  return out;
}

/** Cells of jittered points, evened out once: convex polygons about `S` across (the same for the same seed). */
function voronoiCells(S, seed, x0, y0, x1, y1, add) {
  const pt = (i, j) => [(i + 0.12 + 0.76 * hash01(seed, i, j, 1)) * S, (j + 0.12 + 0.76 * hash01(seed, i, j, 2)) * S];
  const cell = (c, near) => {
    let poly = [[c[0] - 1.8 * S, c[1] - 1.8 * S], [c[0] + 1.8 * S, c[1] - 1.8 * S], [c[0] + 1.8 * S, c[1] + 1.8 * S], [c[0] - 1.8 * S, c[1] + 1.8 * S]];
    for (const q of near) {
      if (q === c) continue;
      poly = clipHalf(poly, [(c[0] + q[0]) / 2, (c[1] + q[1]) / 2], [c[0] - q[0], c[1] - q[1]]);
      if (poly.length < 3) break;
    }
    return poly;
  };
  const i0 = Math.floor(x0 / S) - 1, i1 = Math.ceil(x1 / S) + 1, j0 = Math.floor(y0 / S) - 1, j1 = Math.ceil(y1 / S) + 1;
  const wide = new Map();
  for (let j = j0 - 3; j <= j1 + 3; j++) for (let i = i0 - 3; i <= i1 + 3; i++) wide.set(i + "," + j, { i, j, p: pt(i, j) });
  const near = (w, m) => {
    const out = [];
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const q = m.get(w.i + di + "," + (w.j + dj));
      if (q) out.push(q.p);
    }
    return out;
  };
  const even = new Map();
  for (const [k, w] of wide) {
    if (w.i < i0 - 1 || w.i > i1 + 1 || w.j < j0 - 1 || w.j > j1 + 1) {
      even.set(k, w);
      continue;
    }
    const poly = cell(w.p, near(w, wide));
    const c = poly.length >= 3 ? centroid(poly) : w.p;
    even.set(k, { ...w, p: [(w.p[0] + c[0]) / 2, (w.p[1] + c[1]) / 2] });
  }
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const w = even.get(i + "," + j);
      const poly = cell(w.p, near(w, even));
      if (poly.length >= 3 && area2(poly) > 1e-12) add(poly);
    }
}

/** Is the whole of `poly` inside the region (inside the outline, clear of the holes and of every edge)? */
function insideAll(poly, E) {
  const rings = [E.outer, ...E.inner];
  if (!poly.every((p) => inRegion(p, rings))) return false;
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      for (let k = 0; k < poly.length; k++) if (segmentsCross(a, b, poly[k], poly[(k + 1) % poly.length])) return false;
    }
  for (const h of E.inner) if (inRegion(h[0], [poly])) return false;
  return true;
}

/** The size and the plan of a panel: { openings: [ring], slats, stats, notes } or { error }. */
async function planPanel(ctx, f, o) {
  const fr = faceFrame(f);
  const notes = [];
  let S = o.size > 0 ? o.size : TYPICAL[o.pattern];
  const regionArea = polyArea(fr.outer) - fr.inner.reduce((n, h) => n + polyArea(h), 0);
  let E = { outer: fr.outer, inner: fr.inner };
  if (o.border > 1e-9) {
    E = await erode(ctx, f, fr, o.border);
    if (E.error) return E;
  }
  const box = bboxOf(E.outer);
  const th = (o.rotation * Math.PI) / 180;

  if (o.pattern === "Louvres") return planLouvres(fr, f, E, o, S, th, regionArea);

  // a whole number of repeats across the face (when it isn't turned), the pattern starting clean at the left edge
  const R = rotate(th);
  let cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  const fitted = ["Honeycomb", "Round holes", "Diamond lattice", "Moorish star"].includes(o.pattern) && Math.abs(o.rotation) < 1e-9;
  if (fitted) {
    const n = Math.max(1, Math.round((box[2] - box[0]) / S));
    const S2 = (box[2] - box[0]) / n;
    if (Math.abs(S2 - S) > 1e-9) notes.push(`The size was changed to ${fmtMm(S2)} so a whole number fit across.`);
    S = S2;
    cx = box[0] + S / 2;
    // whole rows too, with the same margin above and below, for the patterns that are left out where they cross the border
    const rp = o.pattern === "Moorish star" ? S : o.pattern === "Round holes" ? (o.layout === "Staggered" ? (S * Math.sqrt(3)) / 2 : S) : 0;
    if (rp) {
      const H = box[3] - box[1];
      const m = Math.max(1, o.pattern === "Moorish star" ? Math.floor(H / S + 1e-9) : Math.floor((H - S) / rp + 1e-9) + 1);
      cy = box[1] + (H - (m - 1) * rp) / 2;
    }
  }
  const toFace = (p) => {
    const r = R.fwd(p);
    return [cx + r[0], cy + r[1]];
  };
  const toPattern = (p) => R.back([p[0] - cx, p[1] - cy]);
  const corners = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(toPattern);
  const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
  const pad = S * 1.5;
  const sizeForCount = { Slats: S, Voronoi: S * S, Honeycomb: S * S * 0.87, "Round holes": S * S * 0.87, "Slot holes": S * S * 3, "Diamond lattice": S * S * 0.7, "Moorish star": S * S / 6 };
  if (regionArea / Math.max(sizeForCount[o.pattern], 1e-12) > MAX_OPENINGS * 2) return { error: `That would be about ${Math.round(regionArea / sizeForCount[o.pattern]).toLocaleString("en-US")} openings; the most is ${MAX_OPENINGS.toLocaleString("en-US")}. Use a bigger size or a smaller face.` };

  const raw = openingsOf(o.pattern, o, S, Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad);
  const region = sliceRegion(E.outer, E.inner);
  const eBox = bboxOf(E.outer);
  const rings = [E.outer, ...E.inner];
  const minArea = o.bar * o.bar * 0.6;
  const openings = [];
  let cut = 0, dropped = 0;
  for (const op of raw) {
    let poly = op.poly.map(toFace);
    if (op.cell) poly = insetPoly(poly, o.bar / 2);
    if (!poly) continue;
    const b = bboxOf(poly);
    if (b[2] < eBox[0] - 1e-9 || b[0] > eBox[2] + 1e-9 || b[3] < eBox[1] - 1e-9 || b[1] > eBox[3] + 1e-9) continue;
    const inside = insideAll(poly, E);
    if (inside) {
      openings.push(poly);
      continue;
    }
    if (op.whole || !isConvex(poly)) {
      if (inRegion(centroid(poly), rings)) dropped++;
      continue;
    }
    if ((region.work || 0) > MAX_WORK) return { error: "That face has too many corners for openings this size: cutting them to its outline would take too long. Use a bigger size, or a simpler face." };
    const pieces = cutTile(poly, region).filter((q) => !q.holes.length && polyArea(q.ring) > minArea && minWidthOk(q.ring, o.bar));
    if (!pieces.length) {
      if (inRegion(centroid(poly), rings)) dropped++;
      continue;
    }
    for (const q of pieces) openings.push(q.ring);
    cut += pieces.length;
  }
  if (!openings.length) return { error: "No openings fit. Use a smaller size, a thinner border or thinner bars." };
  if (openings.length > MAX_OPENINGS) return { error: `That is ${openings.length.toLocaleString("en-US")} openings; the most is ${MAX_OPENINGS.toLocaleString("en-US")}. Use a bigger size or a smaller face.` };
  const open = openings.reduce((n, r) => n + polyArea(r), 0);
  if (Math.min(o.bar, o.border > 0 ? o.border : Infinity) < 0.001) notes.push("Parts thinner than 1 mm are fragile when 3D printed.");
  return {
    frame: fr,
    openings,
    slatList: [],
    notes,
    stats: { openings: openings.length, cut, dropped, open: Math.round((open / regionArea) * 1000) / 10, slats: 0, feature: Math.min(o.bar, o.border > 0 ? o.border : Infinity) },
  };
}

/** The polygon moved in by d (null if it vanishes). A convex one is cut by each edge moved in, which is always safe; a star is moved by its corners. */
function insetPoly(poly, d) {
  if (!isConvex(poly)) return insetConvex(poly, d);
  let out = poly;
  for (let i = 0; i < poly.length && out.length >= 3; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-12) continue;
    const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
    out = clipHalf(out, [a[0] + nx * d, a[1] + ny * d], [nx, ny]);
  }
  return out.length >= 3 && area2(out) > 1e-12 ? out : null;
}

/** Does the piece have no part narrower than half a bar? (a sliver is left out) */
function minWidthOk(ring, bar) {
  // a sliver has a small area compared with its perimeter
  let per = 0;
  for (let i = 0; i < ring.length; i++) per += Math.hypot(ring[(i + 1) % ring.length][0] - ring[i][0], ring[(i + 1) % ring.length][1] - ring[i][1]);
  return (4 * polyArea(ring)) / per > bar * 0.5;
}

/** Louvres: a frame and slats tilted by `angle`; for a face with no holes and a convex outline. */
function planLouvres(fr, f, E, o, S, th, regionArea) {
  if (fr.inner.length || !isConvex(fr.outer)) return { error: "Louvres need a plain face: one outline with no corners pointing in and no holes, like a rectangle." };
  if (o.border < 0.001) return { error: "Louvres need a border of at least 1 mm to hold the slats." };
  const a = (o.angle * Math.PI) / 180;
  const s = o.bar / Math.cos(a), shift = o.depth * Math.tan(a);
  const e1 = [Math.cos(th), Math.sin(th)], e2 = [-Math.sin(th), Math.cos(th)];
  const along = (p, e) => p[0] * e[0] + p[1] * e[1];
  const ts = E.outer.map((p) => along(p, e2));
  const tmin = Math.min(...ts), tmax = Math.max(...ts);
  const span = tmax - tmin - s - shift;
  if (span < -1e-9) return { error: "The opening is too small for a slat that thick, tilted that far. Use a thinner bar, a smaller angle, less depth or a narrower border." };
  const n = Math.floor(span / S + 1e-9) + 1;
  if (n > 400) return { error: `That is ${n} slats; the most is 400. Use more space between them.` };
  // where each line across the face crosses the opening, along the slat
  const interval = (c) => {
    const hits = [];
    const ring = E.outer;
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length];
      const dp = along(p, e2) - c, dq = along(q, e2) - c;
      if ((dp <= 1e-12 && dq >= -1e-12) || (dp >= -1e-12 && dq <= 1e-12)) {
        if (Math.abs(dp - dq) < 1e-14) hits.push(along(p, e1), along(q, e1));
        else {
          const t = dp / (dp - dq);
          hits.push(along(p, e1) + (along(q, e1) - along(p, e1)) * t);
        }
      }
    }
    return hits.length ? [Math.min(...hits), Math.max(...hits)] : null;
  };
  const total = (n - 1) * S + s + shift;
  const t0 = tmin + (tmax - tmin - total) / 2;
  const slats = [];
  for (let k = 0; k < n; k++) {
    const t = t0 + k * S;
    const iv = [t, t + s, t + shift, t + shift + s].map(interval);
    if (iv.some((x) => !x)) continue;
    const lo = Math.max(...iv.map((x) => x[0])) - o.border / 2, hi = Math.min(...iv.map((x) => x[1])) + o.border / 2;
    if (hi - lo > o.bar) slats.push({ t, s, shift, lo, hi });
  }
  if (!slats.length) return { error: "No slats fit. Use more space between them or a smaller angle." };
  const gap = S - s;
  const open = (E.outer.length ? polyArea(E.outer) : 0);
  const notes = [];
  if (shift >= S - 1e-9) notes.push("The slats overlap when seen from the front, so it is closed to straight view.");
  return {
    frame: fr,
    openings: [],
    frameOpening: E.outer,
    slatList: slats,
    e1,
    e2,
    notes,
    stats: { openings: slats.length + 1, cut: 0, dropped: 0, open: Math.round(Math.max(0, (open * (gap / S)) / regionArea) * 1000) / 10, slats: slats.length, feature: Math.min(o.bar, o.border) },
  };
}

// ---- building -----------------------------------------------------------------------------------------------------

const rgb = (h) => {
  const x = h.startsWith("#") ? h : "#" + h;
  return [parseInt(x.slice(1, 3), 16) / 255, parseInt(x.slice(3, 5), 16) / 255, parseInt(x.slice(5, 7), 16) / 255];
};

/** The faces of a slat as polygons: a prism with the section A B C D (in slat space) from `lo` to `hi` along the slat. */
function slatFaces(fr, plan, sl, depth, sign) {
  const { e1, e2 } = plan;
  const sec = [[sl.t, 0], [sl.t + sl.s, 0], [sl.t + sl.shift + sl.s, depth * sign], [sl.t + sl.shift, depth * sign]];
  const pt = (c1, c2, h) => at3(fr, [e1[0] * c1 + e2[0] * c2, e1[1] * c1 + e2[1] * c2], h);
  const lo = sec.map(([c2, h]) => pt(sl.lo, c2, h));
  const hi = sec.map(([c2, h]) => pt(sl.hi, c2, h));
  let faces = [lo.slice().reverse(), hi.slice()];
  for (let i = 0; i < 4; i++) faces.push([lo[i], lo[(i + 1) % 4], hi[(i + 1) % 4], hi[i]]);
  // point the faces outward whichever way the section is turned
  let vol = 0;
  for (const fc of faces) for (let i = 1; i + 1 < fc.length; i++) vol += dot(fc[0], cross(fc[i], fc[i + 1])) / 6;
  if (vol < 0) faces = faces.map((fc) => fc.slice().reverse());
  return faces;
}

/** Build the panel: the outline with the openings cut out, pushed to its depth, plus slats for louvres. Answers the group id. */
async function buildPanel(ctx, f, plan, o) {
  const fr = plan.frame;
  const [hex, rough, metal] = o.colour ? [o.colour.startsWith("#") ? o.colour : "#" + o.colour, 0.6, 0] : MATERIALS[o.material];
  const matName = o.colour ? `Panel ${hex.slice(1)}` : o.material;
  await ctx.run({ cmd: "material", name: matName, color: rgb(hex), roughness: rough, metalness: metal });
  const g = await ctx.run({ cmd: "begin_group", name: o.name || `${o.pattern} panel` });
  if (!g.ok) return null;
  const sign = o.direction === "Into the face" ? -1 : 1;
  try {
    const base = await ctx.run({ cmd: "polygon", points: f.outer });
    if (!base.ok) return null;
    const cutouts = [];
    for (const h of f.inner || []) cutouts.push(h);
    if (plan.frameOpening) cutouts.push(plan.frameOpening.map((p) => at3(fr, p)));
    for (const r of plan.openings) cutouts.push(r.map((p) => at3(fr, p)));
    const holes = [];
    for (const ring of cutouts) {
      const h = await ctx.run({ cmd: "polygon", points: ring });
      if (h.ok && h.face != null) holes.push(h.face);
    }
    if (holes.length) await ctx.run({ cmd: "delete", ids: holes });
    await ctx.run({ cmd: "pushpull", face: base.face, distance: Math.round(o.depth * sign * 1e6) / 1e6 });
    if (plan.slatList.length) {
      const items = [];
      for (const sl of plan.slatList) items.push(...slatFaces(fr, plan, sl, o.depth, sign));
      await ctx.run({ cmd: "polygons", exact: true, items });
    }
  } finally {
    await ctx.run({ cmd: "end_group" });
  }
  await ctx.run({ cmd: "paint", ids: [g.group], material: matName });
  if (o.removeFace) await ctx.run({ cmd: "delete", ids: [f.id] });
  return g.group;
}

sketchcraft.command("panel-sample", async (ctx) => {
  // four screens in a row, each on a square face: honeycomb, Voronoi, Moorish star and louvres
  const specs = [
    { pattern: "Honeycomb", size: 0.07, material: "Birch plywood" },
    { pattern: "Voronoi", size: 0.09, material: "Painted steel", seed: 3 },
    { pattern: "Moorish star", size: 0.15, material: "White acrylic" },
    { pattern: "Louvres", size: 0.06, material: "Oak", angle: 40, depth: 0.04, bar: 0.012 },
  ];
  const groups = [];
  for (const [k, s] of specs.entries()) {
    const x = k * 0.8;
    const p = await ctx.run({ cmd: "polygon", points: [[x, 0, 0], [x + 0.7, 0, 0], [x + 0.7, 0, 0.7], [x, 0, 0.7]] });
    if (!p.ok) return ctx.toast("Couldn't draw the sample faces.");
    const faces = await readFaces(ctx, [p.face]);
    const o = { pattern: "Honeycomb", size: 0.07, bar: 0.008, border: 0.04, depth: 0.012, length: 0, angle: 40, star: 0.55, layout: LAYOUTS[0], rotation: 0, direction: DIRECTIONS[0], seed: 1, material: "Birch plywood", colour: "", removeFace: true, name: "", ...s };
    const plan = await planPanel(ctx, faces[0], o);
    if (plan.error) return ctx.toast(plan.error);
    const g = await buildPanel(ctx, faces[0], plan, o);
    if (g) groups.push(g);
  }
  ctx.select({ groups });
  ctx.toast("Four sample panels. Select a face and run Panels and lattices to make your own.");
});
