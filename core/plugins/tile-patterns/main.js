// Tile and paving patterns: lay a pattern of tiles, bricks, pavers or boards on a selected face (any outline, holes too).
// The tiles at the edges are cut cleanly to the outline, every tile is a closed solid with its joint gap, and before anything
// is built you see how many whole and cut tiles it takes and how much is waste.
//
// The tiles are made in the face's own flat 2D space: a pattern is a list of convex shapes, the face's outline is cut into
// convex slices, and a tile that crosses the outline is clipped to each slice and the slices joined back into one piece.
// Everything below the sketchcraft.command line is plain working-out (no engine), so it can be tested on its own.

const PATTERNS = ["Grid", "Brick bond", "Herringbone", "Basket weave", "Hexagon", "Versailles", "Ashlar", "Crazy paving", "Wood planks", "Chevron"];
const STARTS = ["Lower left corner", "Centre", "Upper right corner"];
const OFFSETS = ["Half", "Third", "Quarter"];
const MIXES = ["Random", "Alternate", "One colour"];
const DIRECTIONS = ["Out of the face", "Into the face"];

/** Typical [length, width] in metres: what the form's 0 means. */
const TYPICAL = {
  Grid: [0.3, 0.3],
  "Brick bond": [0.215, 0.065],
  Herringbone: [0.2, 0.1],
  "Basket weave": [0.2, 0.1],
  Hexagon: [0.25, 0.25],
  Versailles: [0.45, 0.45],
  Ashlar: [0.4, 0.2],
  "Crazy paving": [0.4, 0.4],
  "Wood planks": [1.2, 0.15],
  Chevron: [0.45, 0.09],
};

/** Colour sets: three tile colours and the joint (grout) colour. */
const PALETTES = {
  "Stone grey": [["#a3a29d", "#8e8d89", "#b6b4ad"], "#6f6d69"],
  Sandstone: [["#d8c59f", "#cbb48a", "#e3d3b0"], "#8d8068"],
  Terracotta: [["#b8623b", "#a3532f", "#c87649"], "#6a5648"],
  "Brick red": [["#9d4a35", "#8b4030", "#ad5a40"], "#b9b1a2"],
  Slate: [["#4a5561", "#3d4650", "#5b6772"], "#2b3036"],
  "Black and white": [["#efefeb", "#26272a", "#9a9a98"], "#5a5a58"],
  "Blue and white": [["#f3f1ea", "#2f5f93", "#c9d7e6"], "#8a93a0"],
  "Oak boards": [["#b88a52", "#a97c46", "#c89b61"], "#4b3a28"],
  "Walnut boards": [["#6a4a32", "#5a3e29", "#7b5a40"], "#2f2218"],
  "Grey boards": [["#9b948a", "#8a847b", "#aaa398"], "#4d4943"],
};

const MAX_TILES = 8000;
const MAX_WORK = 300000; // cutting work (about 30 microseconds each): a many-cornered face with small tiles is refused before it takes minutes
const MAX_FACES_BUILT = 80000; // the faces of all the tile solids, which the engine takes about a second per 7,000 to make
const MAX_CORNERS = 400;
const MAX_FACES = 20;
const EPS = 1e-9;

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

sketchcraft.command("tile-pattern", async (ctx) => {
  const sel = ctx.selection || {};
  if (!(sel.faces || []).length) return ctx.toast("Select the face (or faces) to tile first.");
  if (sel.faces.length > MAX_FACES) return ctx.toast(`Select up to ${MAX_FACES} faces at a time.`);
  const faces = await readFaces(ctx, sel.faces);
  if (!faces.length) return ctx.toast("Couldn't read the selected faces. Select faces, not edges or groups.");
  const bad = faces.find((f) => cornerCount(f) > MAX_CORNERS);
  if (bad) return ctx.toast(`A face has more than ${MAX_CORNERS} corners, which is too many to tile. Split it into smaller faces first.`);

  let o = {
    pattern: "Grid",
    length: 0,
    width: 0,
    joint: 0.008,
    thickness: 0.012,
    rotation: 0,
    start: STARTS[0],
    shiftX: 0,
    shiftY: 0,
    offset: "Half",
    angle: 45,
    palette: "Stone grey",
    colours: 2,
    mix: "Random",
    c1: "",
    c2: "",
    c3: "",
    jointColour: "",
    paintFace: true,
    direction: DIRECTIONS[0],
    seed: 1,
  };
  let plan = null;
  for (;;) {
    const a = await askForm(ctx, {
      title: "Tile and paving patterns",
      text: `${faces.length === 1 ? "One face" : faces.length + " faces"} to tile, ${fmtArea(faces.reduce((n, f) => n + f.area, 0), ctx.units)}. You'll see how many tiles it takes before anything is built.`,
      ok: "Next",
      fields: [
        { id: "pattern", label: "Pattern", type: "choice", options: PATTERNS, value: o.pattern, section: "Pattern" },
        { id: "length", label: "Tile length", type: "length", value: o.length, min: 0, max: 5, hint: "The long side. 0 uses a typical size for the pattern, such as 30 cm for a grid, 20 x 10 cm for herringbone, 120 x 15 cm for boards" },
        { id: "width", label: "Tile width", type: "length", value: o.width, min: 0, max: 5, hint: "The short side. For hexagons, the distance across flats. 0 uses a typical size" },
        { id: "joint", label: "Joint", type: "length", value: o.joint, min: 0, max: 0.05, hint: "The gap between tiles (0 for none)" },
        { id: "thickness", label: "Thickness", type: "length", value: o.thickness, min: 0.001, max: 0.5, hint: "How thick each tile is" },
        { id: "direction", label: "Tiles go", type: "choice", options: DIRECTIONS, value: o.direction, hint: "Out of the face, the way it points, or into it" },
        { id: "rotation", label: "Turn the pattern (degrees)", type: "number", value: o.rotation, min: -180, max: 180, section: "Where it starts" },
        { id: "start", label: "Start at", type: "choice", options: STARTS, value: o.start, hint: "A whole tile starts here" },
        { id: "shiftX", label: "Move it across", type: "length", value: o.shiftX, min: -5, max: 5 },
        { id: "shiftY", label: "Move it up", type: "length", value: o.shiftY, min: -5, max: 5 },
        { id: "offset", label: "Brick bond: each row shifts by", type: "choice", options: OFFSETS, value: o.offset, section: "More about the pattern" },
        { id: "angle", label: "Chevron angle (degrees)", type: "number", value: o.angle, min: 20, max: 70, hint: "Chevron only" },
        { id: "seed", label: "Seed", type: "number", value: o.seed, min: 0, max: 999999, hint: "For random colours, Ashlar and Crazy paving: the same seed gives the same layout" },
        { id: "palette", label: "Colours", type: "choice", options: Object.keys(PALETTES), value: o.palette, section: "Colours" },
        { id: "colours", label: "How many colours", type: "number", value: o.colours, min: 1, max: 3 },
        { id: "mix", label: "Mix", type: "choice", options: MIXES, value: o.mix, hint: "Alternate repeats the colours by tile shape or place" },
        { id: "c1", label: "Own colour 1", type: "text", value: o.c1, hint: "Optional: #rrggbb, instead of the palette's" },
        { id: "c2", label: "Own colour 2", type: "text", value: o.c2 },
        { id: "c3", label: "Own colour 3", type: "text", value: o.c3 },
        { id: "jointColour", label: "Joint colour", type: "text", value: o.jointColour, hint: "Optional: #rrggbb" },
        { id: "paintFace", label: "Paint the face the joint colour", type: "check", value: o.paintFace, hint: "The face stays under the tiles and shows in the joints" },
      ],
    });
    if (!a) return;
    o = { ...o, ...a, colours: Math.round(a.colours), seed: Math.round(a.seed), c1: (a.c1 || "").trim(), c2: (a.c2 || "").trim(), c3: (a.c3 || "").trim(), jointColour: (a.jointColour || "").trim() };
    const problem = checkOptions(o);
    if (problem) {
      const b = await askForm(ctx, { title: "Tile and paving patterns", text: problem, ok: "Back", fields: [] });
      if (!b) return;
      continue;
    }
    plan = planFaces(faces, o);
    const lines = [];
    if (plan.error) lines.push(plan.error);
    else {
      const s = plan.stats;
      lines.push(`${plural(s.whole + s.cut, "tile")}: ${s.whole} whole and ${s.cut} cut (${plural(s.pieces, "piece")} on the face).`);
      lines.push(`Buy about ${Math.ceil((s.whole + s.cut) * 1.1)} with 10% spare. Waste from cutting: ${s.waste}%.`);
      if (plan.note) lines.push(plan.note);
    }
    const b = await askForm(ctx, {
      title: "Tile and paving patterns",
      text: lines.join("\n"),
      ok: plan.error ? "Back" : "Build",
      fields: plan.error ? [] : [{ id: "back", label: "Go back and change the settings", type: "check", value: false }],
    });
    if (!b) return;
    if (plan.error || b.back) continue;
    break;
  }

  const made = await buildPlan(ctx, plan, o);
  if (!made) return ctx.toast("Couldn't build the tiles.");
  const s = plan.stats;
  ctx.select({ groups: made });
  ctx.show({
    title: `${o.pattern}: ${s.whole + s.cut} tiles`,
    text: `${plural(s.whole + s.cut, "tile")} on ${fmtArea(s.area, ctx.units)}. ${plan.note || ""}`.trim(),
    table: {
      columns: ["What", "Tiles"],
      rows: [
        ["Whole tiles", s.whole],
        ["Cut tiles", s.cut],
        ["Pieces on the face", s.pieces],
        ["Tiles to buy (whole and cut)", s.whole + s.cut],
        ["With 10% spare", Math.ceil((s.whole + s.cut) * 1.1)],
        ["Waste from cutting", `${s.waste}%`],
        ...s.colourNames.map((n, i) => [`Colour ${"ABC"[i]} (${n})`, s.perColour[i]]),
      ],
    },
  });
  ctx.toast(`${plural(s.whole + s.cut, "tile")}: ${s.whole} whole, ${s.cut} cut, waste ${s.waste}%.`);
});

sketchcraft.command("tile-sample", async (ctx) => {
  // an L-shaped patio with a round planter cut out of it, tiled in herringbone
  const ring = (cx, cy, r, n) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n), 0]);
  const patio = await ctx.run({ cmd: "polygon", points: [[0, 0, 0], [6, 0, 0], [6, 2.4, 0], [3.2, 2.4, 0], [3.2, 5, 0], [0, 5, 0]] });
  if (!patio.ok) return ctx.toast("Couldn't draw the sample patio.");
  const hole = await ctx.run({ cmd: "polygon", points: ring(1.6, 3.4, 0.6, 24) });
  if (hole.ok) await ctx.run({ cmd: "delete", ids: [hole.face] });
  const faces = await readFaces(ctx, [patio.face]);
  const o = { pattern: "Herringbone", length: 0, width: 0, joint: 0.008, thickness: 0.02, rotation: 0, start: STARTS[0], shiftX: 0, shiftY: 0, offset: "Half", angle: 45, palette: "Terracotta", colours: 3, mix: "Random", c1: "", c2: "", c3: "", jointColour: "", paintFace: true, direction: DIRECTIONS[0], seed: 4 };
  const plan = planFaces(faces, o);
  if (plan.error) return ctx.toast(plan.error);
  const made = await buildPlan(ctx, plan, o);
  if (made) ctx.select({ groups: made });
  ctx.toast(`Herringbone patio: ${plan.stats.whole + plan.stats.cut} tiles. Select a face and run Tile and paving patterns to try your own.`);
});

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

const cornerCount = (f) => f.outer.length + (f.inner || []).reduce((n, h) => n + h.length, 0);

/** The form's problems with its answers, in plain words, or "". */
function checkOptions(o) {
  if (!PATTERNS.includes(o.pattern)) return "Pick a pattern from the list.";
  const [tl, tw] = sizeOf(o);
  if (!(tl >= 0.005 && tw >= 0.005)) return "Tiles can't be smaller than 5 mm.";
  if (o.joint * 2 >= Math.min(tl, tw) * (o.pattern === "Hexagon" ? 0.85 : 1)) return "The joint is too wide for that tile size. Use a smaller joint or bigger tiles.";
  if (!(o.thickness >= 0.001)) return "Thickness must be at least 1 mm.";
  for (const c of [o.c1, o.c2, o.c3, o.jointColour]) if (c && !/^#?[0-9a-fA-F]{6}$/.test(c)) return `"${c}" is not a colour. Write it as #rrggbb, or leave it empty.`;
  return "";
}

/** The tile length and width to use: the form's, or the pattern's typical size where it says 0. */
function sizeOf(o) {
  const t = TYPICAL[o.pattern];
  let length = o.length > 0 ? o.length : t[0];
  let width = o.width > 0 ? o.width : t[1];
  // a plain tile square when only one is given
  if (o.length > 0 && !(o.width > 0) && ["Grid", "Hexagon", "Versailles", "Crazy paving"].includes(o.pattern)) width = length;
  if (o.width > 0 && !(o.length > 0) && ["Grid", "Hexagon", "Versailles", "Crazy paving"].includes(o.pattern)) length = width;
  if (o.pattern === "Hexagon") length = width;
  return [length, width];
}

// ---- the working-out (plain functions, no engine) -----------------------------------------------------------------

const plural = (n, one) => `${n} ${n === 1 ? one : one + "s"}`;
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

/** A deterministic number in [0, 1) from a seed and up to three whole numbers (a hash, so a tile's colour never depends on its neighbours). */
function hash01(seed, a = 0, b = 0, c = 0) {
  let h = (seed * 374761393 + a * 668265263 + b * 2147483647 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Square metres as text (in square feet for a model in feet or inches). */
function fmtArea(m2, units) {
  const sq = units === "ft" || units === "in" ? [10.7639104, "ft²"] : [1, "m²"];
  const v = m2 * sq[0];
  return `${parseFloat(v.toFixed(v < 10 ? 2 : 1))} ${sq[1]}`;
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

// -- the shapes of each pattern: lists of convex tiles { poly (CCW), cls, key } in pattern space, covering the given box --

const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** Every tile of `pattern` that touches [x0, x1] x [y0, y1]. `p`: { L, W, offset, angle, seed }. */
function patternTiles(pattern, p, x0, y0, x1, y1) {
  const { L, W } = p;
  const out = [];
  const add = (poly, cls, a, b, c) => out.push({ poly, cls, key: [a, b, c ?? 0] });
  switch (pattern) {
    case "Grid": {
      for (let j = Math.floor(y0 / W) - 1; j <= Math.ceil(y1 / W); j++)
        for (let i = Math.floor(x0 / L) - 1; i <= Math.ceil(x1 / L); i++) add(rect(i * L, j * W, L, W), (i + j) & 1, i, j);
      break;
    }
    case "Brick bond": {
      const m = p.offset === "Third" ? 3 : p.offset === "Quarter" ? 4 : 2;
      for (let j = Math.floor(y0 / W) - 1; j <= Math.ceil(y1 / W); j++) {
        const shift = (((j % m) + m) % m) * (L / m);
        for (let i = Math.floor((x0 - shift) / L) - 1; i <= Math.ceil((x1 - shift) / L); i++) add(rect(shift + i * L, j * W, L, W), (i + j) & 1, i, j);
      }
      break;
    }
    case "Herringbone": {
      const n = herringN(L, W);
      const Lh = n * W;
      // planks W x Lh: a horizontal one and a vertical one repeat along (W, W) and (-Lh, Lh)
      const Hs = rect(0, 0, Lh, W), Vs = rect(Lh, W - Lh, W, Lh);
      const pad = Lh + W;
      const cs = [[x0 - pad, y0 - pad], [x1 + pad, y0 - pad], [x0 - pad, y1 + pad], [x1 + pad, y1 + pad]];
      const as = cs.map(([x, y]) => (x + y) / (2 * W));
      const bs = cs.map(([x, y]) => (y - x) / (2 * Lh));
      for (let a = Math.floor(Math.min(...as)) - 1; a <= Math.ceil(Math.max(...as)) + 1; a++)
        for (let b = Math.floor(Math.min(...bs)) - 1; b <= Math.ceil(Math.max(...bs)) + 1; b++) {
          const dx = a * W - b * Lh, dy = a * W + b * Lh;
          const tx = (poly) => poly.map(([x, y]) => [x + dx, y + dy]);
          add(tx(Hs), 0, a, b, 0);
          add(tx(Vs), 1, a, b, 1);
        }
      break;
    }
    case "Basket weave": {
      const k = Math.max(2, Math.round(L / W));
      const B = k * W;
      for (let j = Math.floor(y0 / B) - 1; j <= Math.ceil(y1 / B); j++)
        for (let i = Math.floor(x0 / B) - 1; i <= Math.ceil(x1 / B); i++) {
          const horizontal = (i + j) % 2 === 0;
          for (let m = 0; m < k; m++) add(horizontal ? rect(i * B, j * B + m * W, B, W) : rect(i * B + m * W, j * B, W, B), horizontal ? 0 : 1, i, j, m);
        }
      break;
    }
    case "Hexagon": {
      const R = W / Math.sqrt(3);
      const verts = [0, 1, 2, 3, 4, 5].map((k) => [R * Math.cos(Math.PI / 2 + (k * Math.PI) / 3), R * Math.sin(Math.PI / 2 + (k * Math.PI) / 3)]);
      for (let j = Math.floor(y0 / (1.5 * R)) - 1; j <= Math.ceil(y1 / (1.5 * R)) + 1; j++)
        for (let i = Math.floor(x0 / W) - 2; i <= Math.ceil(x1 / W) + 1; i++) {
          const cx = W * (i + 0.5 * (j & 1)), cy = 1.5 * R * j;
          const q = i - (j - (j & 1)) / 2;
          add(verts.map(([x, y]) => [cx + x, cy + y]), (((q - j) % 3) + 3) % 3, i, j);
        }
      break;
    }
    case "Versailles": {
      // a 6 x 6 module of five tiles in four sizes (3x3, 3x2, 2x4, 1x4 units), turned a quarter at a time at random
      const s = L / 3;
      const M = 6 * s;
      const module = [[0, 0, 3, 3, 0], [3, 0, 3, 2, 1], [4, 2, 2, 4, 2], [3, 2, 1, 4, 2], [0, 3, 3, 3, 0]];
      for (let j = Math.floor(y0 / M) - 1; j <= Math.ceil(y1 / M); j++)
        for (let i = Math.floor(x0 / M) - 1; i <= Math.ceil(x1 / M); i++) {
          const turns = Math.floor(hash01(p.seed, i, j, 7) * 4);
          module.forEach(([x, y, w, h, cls], m) => {
            let r = [x, y, w, h];
            for (let t = 0; t < turns; t++) r = [6 - r[1] - r[3], r[0], r[3], r[2]];
            add(rect(i * M + r[0] * s, j * M + r[1] * s, r[2] * s, r[3] * s), cls, i, j, m);
          });
        }
      break;
    }
    case "Ashlar": {
      // courses of one of three heights, each cut into blocks of different lengths; the same for the same seed
      const heights = [0.75, 1, 1.3];
      const lens = [0.6, 0.85, 1.1, 1.5];
      const courseH = (j) => W * heights[Math.floor(hash01(p.seed, j, 1) * heights.length)];
      const rows = [];
      let y = 0;
      for (let j = 0; y < y1 + 2 * W * 1.3; j++) {
        const h = courseH(j);
        rows.push([j, y, h]);
        y += h;
      }
      y = 0;
      for (let j = -1; y > y0 - 2 * W * 1.3; j--) {
        const h = courseH(j);
        y -= h;
        rows.push([j, y, h]);
      }
      const seen = new Set();
      for (const [j, ry, rh] of rows) {
        if (seen.has(j)) continue;
        seen.add(j);
        if (ry + rh < y0 - 1e-9 || ry > y1 + 1e-9) continue;
        // blocks go both ways from a start that differs from course to course
        const start = hash01(p.seed, j, 2) * L;
        let x = start, n = 0;
        while (x < x1 + L * 2) {
          const w = L * lens[Math.floor(hash01(p.seed, j, 3 + n) * lens.length)];
          if (x + w > x0 - 1e-9) add(rect(x, ry, w, rh), Math.floor(hash01(p.seed, j, 99 + n) * 3), j, n);
          x += w;
          n++;
        }
        x = start;
        n = 1;
        while (x > x0 - L * 2) {
          const w = L * lens[Math.floor(hash01(p.seed, j, 500 + n) * lens.length)];
          if (x < x1 + 1e-9) add(rect(x - w, ry, w, rh), Math.floor(hash01(p.seed, j, 999 + n) * 3), j, -n);
          x -= w;
          n++;
        }
      }
      break;
    }
    case "Crazy paving": {
      voronoiTiles(p, x0, y0, x1, y1, add);
      break;
    }
    case "Wood planks": {
      // boards W wide and L long in staggered rows: each row starts a different distance along, never close to the row before
      const stagger = (j) => {
        let off = 0;
        if (j > 0) for (let k = 1; k <= j; k++) off = (off + L * (0.3 + 0.4 * hash01(p.seed, k, 5))) % L;
        else for (let k = 0; k > j; k--) off = (off - L * (0.3 + 0.4 * hash01(p.seed, k, 5)) + L) % L;
        return off;
      };
      for (let j = Math.floor(y0 / W) - 1; j <= Math.ceil(y1 / W); j++) {
        const off = stagger(j);
        for (let i = Math.floor((x0 - off) / L) - 1; i <= Math.ceil((x1 - off) / L); i++) add(rect(off + i * L, j * W, L, W), Math.floor(hash01(p.seed, i, j, 11) * 3), i, j);
      }
      break;
    }
    case "Chevron": {
      const a = (p.angle * Math.PI) / 180;
      const Lc = L * Math.cos(a), Ls = L * Math.sin(a), h = W / Math.cos(a), X = 2 * Lc;
      for (let c = Math.floor(x0 / X) - 1; c <= Math.ceil(x1 / X); c++)
        for (let r = Math.floor((y0 - Ls) / h) - 1; r <= Math.ceil(y1 / h); r++) {
          const bx = c * X, by = r * h;
          add([[bx, by], [bx + Lc, by + Ls], [bx + Lc, by + Ls + h], [bx, by + h]], 0, c, r, 0);
          add([[bx + Lc, by + Ls], [bx + X, by], [bx + X, by + h], [bx + Lc, by + Ls + h]], 1, c, r, 1);
        }
      break;
    }
  }
  return out;
}

/** Herringbone planks interlock only when the length is a whole number of widths: 2, 3 or 4. */
function herringN(L, W) {
  return Math.max(2, Math.min(6, Math.round(L / W)));
}

/** Crazy paving: stones are the cells of jittered points, evened out once, each cell a convex piece. */
function voronoiTiles(p, x0, y0, x1, y1, add) {
  const S = p.L;
  const pt = (i, j) => [(i + 0.12 + 0.76 * hash01(p.seed, i, j, 1)) * S, (j + 0.12 + 0.76 * hash01(p.seed, i, j, 2)) * S];
  const cell = (c, near) => {
    let poly = [[c[0] - 1.8 * S, c[1] - 1.8 * S], [c[0] + 1.8 * S, c[1] - 1.8 * S], [c[0] + 1.8 * S, c[1] + 1.8 * S], [c[0] - 1.8 * S, c[1] + 1.8 * S]];
    for (const q of near) {
      if (q === c) continue;
      // keep the side nearer c than q: the half plane through the middle, facing c
      const m = [(c[0] + q[0]) / 2, (c[1] + q[1]) / 2];
      const d = [c[0] - q[0], c[1] - q[1]];
      poly = clipHalf(poly, m, d);
      if (poly.length < 3) break;
    }
    return poly;
  };
  const range = (i0, i1, j0, j1) => {
    const list = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) list.push({ i, j, p: pt(i, j) });
    return list;
  };
  const i0 = Math.floor(x0 / S) - 1, i1 = Math.ceil(x1 / S) + 1, j0 = Math.floor(y0 / S) - 1, j1 = Math.ceil(y1 / S) + 1;
  // first pass over a wider range gives each point's cell centre; the second pass makes the stones from those
  const wide = range(i0 - 3, i1 + 3, j0 - 3, j1 + 3);
  const at = new Map(wide.map((w) => [w.i + "," + w.j, w]));
  const nearOf = (w, list) => {
    const out = [];
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const q = list.get(w.i + di + "," + (w.j + dj));
      if (q) out.push(q.p);
    }
    return out;
  };
  const centred = new Map();
  for (const w of wide) {
    if (w.i < i0 - 1 || w.i > i1 + 1 || w.j < j0 - 1 || w.j > j1 + 1) {
      centred.set(w.i + "," + w.j, { ...w });
      continue;
    }
    const poly = cell(w.p, nearOf(w, at));
    const c = poly.length >= 3 ? centroid(poly) : w.p;
    centred.set(w.i + "," + w.j, { ...w, p: [(w.p[0] + c[0]) / 2, (w.p[1] + c[1]) / 2] });
  }
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const w = centred.get(i + "," + j);
      const poly = cell(w.p, nearOf(w, centred));
      if (poly.length >= 3 && area2(poly) > 1e-10) add(poly, Math.floor(hash01(p.seed, i, j, 3) * 3), i, j);
    }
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

// -- the face's outline, cut into convex slices --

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

/** Does this segment touch or cross the convex counter-clockwise polygon? */
function segmentTouches(a, b, poly) {
  const inConvex = (p) => {
    for (let i = 0; i < poly.length; i++) {
      const c = poly[i], d = poly[(i + 1) % poly.length];
      if ((d[0] - c[0]) * (p[1] - c[1]) - (d[1] - c[1]) * (p[0] - c[0]) < -1e-12) return false;
    }
    return true;
  };
  if (inConvex(a) || inConvex(b)) return true;
  for (let i = 0; i < poly.length; i++) if (segmentsCross(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
  return false;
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

const inPoly = (p, ring) => inRegion(p, [ring]);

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

/**
 * Tile one face: { tiles: [{ ring2d (in the face's frame), colour, whole }], frame, area, counts } or { error }.
 * `o`: the form's answers.
 */
function planFace(f, o) {
  const fr = faceFrame(f);
  const [L, W] = sizeOf(o);
  const region = sliceRegion(fr.outer, fr.inner);
  const rings = [fr.outer, ...fr.inner];
  const box = region.box;
  // where the pattern starts, turned by the rotation
  const th = (o.rotation * Math.PI) / 180;
  const cs = Math.cos(th), sn = Math.sin(th);
  const sx = (o.start === "Centre" ? (box[0] + box[2]) / 2 : o.start === "Upper right corner" ? box[2] : box[0]) + o.shiftX;
  const sy = (o.start === "Centre" ? (box[1] + box[3]) / 2 : o.start === "Upper right corner" ? box[3] : box[1]) + o.shiftY;
  const toFace = ([x, y]) => [sx + x * cs - y * sn, sy + x * sn + y * cs];
  const toPattern = ([u, v]) => [(u - sx) * cs + (v - sy) * sn, -(u - sx) * sn + (v - sy) * cs];
  const corners = [[box[0], box[1]], [box[2], box[1]], [box[2], box[3]], [box[0], box[3]]].map(toPattern);
  const px = corners.map((c) => c[0]), py = corners.map((c) => c[1]);
  const px0 = Math.min(...px), px1 = Math.max(...px), py0 = Math.min(...py), py1 = Math.max(...py);

  // a rough count first: refuse a pattern that would be far too many tiles before making any
  const regionArea = Math.abs(area2(fr.outer)) - fr.inner.reduce((n, h) => n + Math.abs(area2(h)), 0);
  const unit = o.pattern === "Versailles" ? (L * L) / 4 : o.pattern === "Crazy paving" ? L * L : L * W;
  if (regionArea / Math.max(unit, 1e-9) > MAX_TILES * 1.5) return { error: `That is about ${Math.round(regionArea / unit).toLocaleString("en-US")} tiles; the most is ${MAX_TILES.toLocaleString("en-US")}. Use bigger tiles, or tile a smaller face.` };

  const p = { L, W, offset: o.offset, angle: o.angle, seed: o.seed };
  let note = "";
  if ((o.pattern === "Herringbone" || o.pattern === "Basket weave") && Math.abs(L / W - Math.round(L / W)) > 0.02) {
    p.L = Math.max(2, Math.round(L / W)) * W;
    note = `The length was changed to ${fmtMm(p.L)} (${Math.max(2, Math.round(L / W))} widths) so the tiles interlock.`;
  }
  const raw = patternTiles(o.pattern, p, px0, py0, px1, py1);
  const nc = Math.max(1, Math.min(3, o.colours));
  const colourOf = (t) => (o.mix === "One colour" || nc === 1 ? 0 : o.mix === "Alternate" ? t.cls % nc : Math.floor(hash01(o.seed, t.key[0], t.key[1], t.key[2] * 7 + 13) * nc));
  const out = [];
  let whole = 0, cut = 0, pieces = 0, usedArea = 0, allArea = 0, tileArea = 0, lost = 0;
  const perColour = [0, 0, 0];
  for (const t of raw) {
    const full = insetConvex(t.poly.map(toFace), o.joint / 2);
    if (!full) continue;
    const fb = bboxOf(full);
    if (fb[2] < box[0] - 1e-9 || fb[0] > box[2] + 1e-9 || fb[3] < box[1] - 1e-9 || fb[1] > box[3] + 1e-9) continue;
    // whole, or cut, or outside
    let crosses = false;
    for (const ring of rings) {
      for (let i = 0; i < ring.length && !crosses; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        if (Math.max(a[0], b[0]) < fb[0] - 1e-9 || Math.min(a[0], b[0]) > fb[2] + 1e-9 || Math.max(a[1], b[1]) < fb[1] - 1e-9 || Math.min(a[1], b[1]) > fb[3] + 1e-9) continue;
        if (segmentTouches(a, b, full)) crosses = true;
      }
      if (crosses) break;
    }
    // a tile whose corner is outside also crosses the outline (an edge passing exactly through two corners only touches it)
    if (!crosses && !full.every((q) => inRegion(q, rings) || onOutline(q, rings))) crosses = true;
    const a0 = area2(full);
    const colour = colourOf(t);
    if (!crosses) {
      const c = [(fb[0] + fb[2]) / 2, (fb[1] + fb[3]) / 2];
      if (!inRegion(centroid(full), rings) && !inRegion(c, rings)) continue;
      out.push({ ring: full, holes: [], colour, whole: true });
      whole++;
      pieces++;
      perColour[colour]++;
      usedArea += a0;
      allArea += a0;
      tileArea += a0;
      continue;
    }
    if ((region.work || 0) > MAX_WORK) return { error: "That face has too many corners for tiles this size: cutting them to its outline would take too long. Use bigger tiles, or tile a simpler face." };
    const cutPieces = cutTile(full, region).filter((q) => area2(q.ring) - q.holes.reduce((n, h) => n - area2(h), 0) > Math.max(1e-7, 0.002 * a0));
    if (!cutPieces.length) continue;
    const a1 = cutPieces.reduce((n, q) => n + area2(q.ring), 0);
    // a tile that only loses a whisker at an edge counts as whole
    if (cutPieces.length === 1 && a1 > a0 * 0.9995) {
      out.push({ ring: cutPieces[0].ring, holes: [], colour, whole: true });
      whole++;
    } else {
      for (const q of cutPieces) out.push({ ring: q.ring, holes: q.holes, colour, whole: false });
      cut++;
      lost += a0 - a1;
      tileArea += a0;
    }
    pieces += cutPieces.length;
    perColour[colour]++;
    usedArea += a1;
    allArea += a0;
  }
  void tileArea;
  if (!out.length) return { error: "No tiles fit on that face with these settings. Try smaller tiles or a smaller joint." };
  const faces = out.reduce((n, t) => n + t.ring.length + t.holes.reduce((m, h) => m + h.length, 0) + 2, 0);
  if (faces > MAX_FACES_BUILT) return { error: `These tiles would have about ${faces.toLocaleString("en-US")} faces in all; the most is ${MAX_FACES_BUILT.toLocaleString("en-US")}. Use bigger tiles, or tile a simpler face.` };
  if (whole + cut > MAX_TILES) return { error: `That is ${(whole + cut).toLocaleString("en-US")} tiles; the most is ${MAX_TILES.toLocaleString("en-US")}. Use bigger tiles, or tile a smaller face.` };
  return { tiles: out, frame: fr, whole, cut, pieces, usedArea, allArea, lost, perColour, note };
}

/** Is the point on an edge of one of the outlines (to a hair)? */
function onOutline(p, rings) {
  for (const ring of rings)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(a[0] + dx * t - p[0], a[1] + dy * t - p[1]) < 1e-7) return true;
    }
  return false;
}

const fmtMm = (m) => `${parseFloat((m * 1000).toFixed(1))} mm`;

/** Tile every face: { faces: [plan], stats, note } or { error } */
function planFaces(faces, o) {
  const plans = [];
  let note = "";
  for (const f of faces) {
    const r = planFace(f, o);
    if (r.error) return { error: r.error };
    if (r.note) note = r.note;
    plans.push(r);
  }
  const sum = (k) => plans.reduce((n, p) => n + p[k], 0);
  const total = sum("whole") + sum("cut");
  if (total > MAX_TILES) return { error: `That is ${total.toLocaleString("en-US")} tiles in all; the most is ${MAX_TILES.toLocaleString("en-US")}. Use bigger tiles, or tile fewer faces.` };
  const nc = Math.max(1, Math.min(3, o.colours));
  const names = colourSet(o).tiles.slice(0, nc).map((c) => c.toUpperCase());
  return {
    faces: plans,
    faceIds: faces.map((f) => f.id),
    note,
    stats: {
      whole: sum("whole"),
      cut: sum("cut"),
      pieces: sum("pieces"),
      area: sum("usedArea"),
      waste: total ? Math.round((sum("lost") / Math.max(1e-12, sum("allArea"))) * 1000) / 10 : 0,
      perColour: [0, 1, 2].map((i) => plans.reduce((n, p) => n + p.perColour[i], 0)),
      colourNames: names,
    },
  };
}

/** The tile colours (hex) and joint colour in use. */
function colourSet(o) {
  const [tiles, joint] = PALETTES[o.palette] || PALETTES["Stone grey"];
  const fix = (c) => (c.startsWith("#") ? c : "#" + c);
  const own = [o.c1, o.c2, o.c3];
  return { tiles: tiles.map((c, i) => (own[i] ? fix(own[i]) : c)), joint: o.jointColour ? fix(o.jointColour) : joint };
}

const rgb = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const round6 = (p) => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6, Math.round(p[2] * 1e6) / 1e6];

/**
 * A tile's faces as polygons: a top, a bottom and a side for each edge, counter-clockwise from outside.
 * `ring`: its outline in the face's frame; `t`: the thickness (negative: into the face).
 */
function tileSolid(ring, fr, t) {
  const at = (p, h) => round6([fr.O[0] + fr.U[0] * p[0] + fr.V[0] * p[1] + fr.n[0] * h, fr.O[1] + fr.U[1] * p[0] + fr.V[1] * p[1] + fr.n[1] * h, fr.O[2] + fr.U[2] * p[0] + fr.V[2] * p[1] + fr.n[2] * h]);
  const bottom = ring.map((p) => at(p, 0));
  const top = ring.map((p) => at(p, t));
  const faces = [];
  // a tile going into the face has its top at the bottom: swap them so the faces still point out
  if (t >= 0) faces.push(top, bottom.slice().reverse());
  else faces.push(top.slice().reverse(), bottom);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    faces.push(t >= 0 ? [bottom[i], bottom[j], top[j], top[i]] : [bottom[j], bottom[i], top[i], top[j]]);
  }
  return faces;
}

/** Build the plan in the model: a group per face, whole and cut tiles apart, a group per colour. Answers the group ids. */
async function buildPlan(ctx, plan, o) {
  const cols = colourSet(o);
  const nc = Math.max(1, Math.min(3, o.colours));
  const mat = (i) => `Tile ${"ABC"[i]} ${cols.tiles[i].slice(1)}`;
  for (let i = 0; i < nc; i++) await ctx.run({ cmd: "material", name: mat(i), color: rgb(cols.tiles[i]), roughness: o.pattern === "Wood planks" ? 0.75 : 0.55, metalness: 0 });
  const jointName = `Joint ${cols.joint.slice(1)}`;
  await ctx.run({ cmd: "material", name: jointName, color: rgb(cols.joint), roughness: 0.95, metalness: 0 });
  const t = (o.direction === "Into the face" ? -1 : 1) * o.thickness;
  const groups = [];
  for (let k = 0; k < plan.faces.length; k++) {
    const fp = plan.faces[k];
    if (o.paintFace) await ctx.run({ cmd: "paint", ids: [plan.faceIds[k]], material: jointName });
    const outer = await ctx.run({ cmd: "begin_group", name: plan.faces.length > 1 ? `${o.pattern} ${k + 1}` : o.pattern });
    if (!outer.ok) return null;
    try {
      for (const whole of [true, false]) {
        const mine = fp.tiles.filter((x) => x.whole === whole);
        if (!mine.length) continue;
        const sec = await ctx.run({ cmd: "begin_group", name: whole ? "Whole tiles" : "Cut tiles" });
        if (!sec.ok) continue;
        try {
          for (let c = 0; c < nc; c++) {
            const list = mine.filter((x) => x.colour === c);
            if (!list.length) continue;
            const g = await ctx.run({ cmd: "begin_group", name: `Colour ${"ABC"[c]}` });
            if (!g.ok) continue;
            let items = [];
            for (const x of list) {
              items.push(...tileSolid(x.ring, fp.frame, t));
              if (items.length > 12000) {
                await ctx.run({ cmd: "polygons", exact: true, items });
                items = [];
              }
            }
            if (items.length) await ctx.run({ cmd: "polygons", exact: true, items });
            await ctx.run({ cmd: "end_group" });
            await ctx.run({ cmd: "paint", ids: [g.group], material: mat(c) });
          }
        } finally {
          await ctx.run({ cmd: "end_group" });
        }
      }
    } finally {
      await ctx.run({ cmd: "end_group" });
    }
    groups.push(outer.group);
  }
  return groups;
}
