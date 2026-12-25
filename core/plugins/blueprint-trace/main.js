// Blueprint trace (#530). Pick a floor-plan picture (PNG or JPEG, a scan or an export); it is shown flat on the ground as a
// board. Click the two ends of a length you know on the plan and type it: that is the scale. The engine traces the picture
// (trace_plan: walls, door and window openings, stairs; plain image analysis, no AI), a preview draws what it found over the
// board and says how many of each, and Build makes the model with floorplan_build and checks it (check).
//
// One tool, three steps. Steps 1 (pick, board) and 3 (scale, trace, preview, build) are separate tool events, so the build
// is one Undo step: it takes back the walls and the swap of the setup board for the picture board, and you are where you
// were when the preview showed.
//
//   board group  "Blueprint image"  on tag "Blueprint image" (locked, a little see-through, just under the floor)

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const SETUP_SIDE = 12; // the setup board's longer side, in metres, until the scale is known
const TAG = "Blueprint image";

/** Bytes (a Uint8Array) as base64: the worker has no Buffer, and btoa on a big string is slow. */
function toBase64(bytes) {
  const parts = [];
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const a = bytes[i], b = i + 1 < n ? bytes[i + 1] : 0, c = i + 2 < n ? bytes[i + 2] : 0;
    parts.push(B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < n ? B64[((b & 15) << 2) | (c >> 6)] : "=") + (i + 2 < n ? B64[c & 63] : "="));
  }
  return parts.join("");
}

// ---- the plan out of the trace ----------------------------------------------------------------------------------------

/** Values within `tol` of the next one are one value (their mean): returns the sorted distinct values and a snapper. */
function cluster(values, tol) {
  const v = values.slice().sort((a, b) => a - b);
  const groups = [];
  for (const x of v) {
    const g = groups[groups.length - 1];
    if (g && x - g[g.length - 1] <= tol) g.push(x);
    else groups.push([x]);
  }
  const means = groups.map((g) => Math.round((g.reduce((s, x) => s + x, 0) / g.length) * 1000) / 1000);
  const snap = (x) => {
    let best = means[0], d = Infinity;
    for (const m of means) if (Math.abs(m - x) < d) ((d = Math.abs(m - x)), (best = m));
    return best;
  };
  return { means, snap };
}

/** The part of [lo, hi] that the intervals cover. */
function covered(intervals, lo, hi) {
  let sum = 0;
  for (const [a, b] of intervals) sum += Math.max(0, Math.min(b, hi) - Math.max(a, lo));
  return sum;
}

/**
 * The rooms the traced walls close in, and the openings between them, as a floorplan_build floor. `tr` is the trace_plan
 * reply (pixels, y down) and `H` the picture's height in pixels. Lengths come out in metres, the picture's lower-left
 * corner at the origin.
 *
 * The walls' x and y lines (clustered within 10 cm) cut the plan into a grid of cells; two neighbouring cells are joined
 * unless a wall covers at least half of the edge between them; joined cells are one region; the region the picture's border
 * is in is the outside, the rest are rooms (at least 0.8 m²). A room's outline is the boundary of its cells.
 */
function planFromTrace(tr, H) {
  const S = tr.scale;
  const X = (p) => p / S;
  const Y = (p) => (H - p) / S;
  const thick = Math.max(0.05, Math.min(1, (tr.thickness || 0.2 * S) / S));
  const out = { rooms: [], openings: [], thickness: Math.round(thick * 100) / 100, wallCount: 0, skipped: 0 };
  // walls as {h, c, lo, hi} in metres
  let walls = [];
  for (const w of tr.walls || []) {
    const dx = Math.abs(w.x1 - w.x0), dy = Math.abs(w.y1 - w.y0);
    if (Math.max(dx, dy) / S < 0.3) continue;
    if (dx >= dy) walls.push({ h: true, c: Y((w.y0 + w.y1) / 2), lo: X(Math.min(w.x0, w.x1)), hi: X(Math.max(w.x0, w.x1)) });
    else walls.push({ h: false, c: X((w.x0 + w.x1) / 2), lo: Y(Math.max(w.y0, w.y1)), hi: Y(Math.min(w.y0, w.y1)) });
  }
  out.wallCount = walls.length;
  if (!walls.length) return out;
  const cx = cluster(walls.flatMap((w) => (w.h ? [w.lo, w.hi] : [w.c])), 0.1);
  const cy = cluster(walls.flatMap((w) => (w.h ? [w.c] : [w.lo, w.hi])), 0.1);
  walls = walls.map((w) => (w.h ? { h: true, c: cy.snap(w.c), lo: cx.snap(w.lo), hi: cx.snap(w.hi) } : { h: false, c: cx.snap(w.c), lo: cy.snap(w.lo), hi: cy.snap(w.hi) }));
  const XS = cx.means, YS = cy.means;
  const nx = XS.length - 1, ny = YS.length - 1;
  if (nx < 1 || ny < 1) return out;
  const hLines = YS.map(() => []); // per horizontal line: the [x0, x1] runs of wall on it
  const vLines = XS.map(() => []);
  for (const w of walls) {
    if (w.h) hLines[YS.indexOf(w.c)].push([w.lo, w.hi]);
    else vLines[XS.indexOf(w.c)].push([w.lo, w.hi]);
  }
  // cells (I, J): padded, I in 0..nx+1 and J in 0..ny+1; the ring 0 and nx+1 is outside the plan
  const W = nx + 2, Hh = ny + 2;
  const id = (I, J) => J * W + I;
  const xLo = (I) => XS[I - 1], xHi = (I) => XS[I], yLo = (J) => YS[J - 1], yHi = (J) => YS[J];
  const blockedRight = (I, J) => {
    // the edge between (I, J) and (I + 1, J) lies on vertical line I, across row J
    if (J < 1 || J > ny || I < 0 || I > nx) return false;
    const lo = yLo(J), hi = yHi(J);
    return covered(vLines[I], lo, hi) >= 0.5 * (hi - lo);
  };
  const blockedUp = (I, J) => {
    if (I < 1 || I > nx || J < 0 || J > ny) return false;
    const lo = xLo(I), hi = xHi(I);
    return covered(hLines[J], lo, hi) >= 0.5 * (hi - lo);
  };
  const comp = new Array(W * Hh).fill(-1);
  let n = 0;
  for (let J = 0; J < Hh; J++) {
    for (let I = 0; I < W; I++) {
      if (comp[id(I, J)] >= 0) continue;
      const stack = [[I, J]];
      comp[id(I, J)] = n;
      while (stack.length) {
        const [a, b] = stack.pop();
        const next = [];
        if (a + 1 < W && !blockedRight(a, b)) next.push([a + 1, b]);
        if (a - 1 >= 0 && !blockedRight(a - 1, b)) next.push([a - 1, b]);
        if (b + 1 < Hh && !blockedUp(a, b)) next.push([a, b + 1]);
        if (b - 1 >= 0 && !blockedUp(a, b - 1)) next.push([a, b - 1]);
        for (const [p, q] of next) {
          if (comp[id(p, q)] < 0) {
            comp[id(p, q)] = n;
            stack.push([p, q]);
          }
        }
      }
      n++;
    }
  }
  const outside = comp[id(0, 0)];
  // each inside region: its cells, its area
  const regions = new Map();
  for (let J = 1; J <= ny; J++) {
    for (let I = 1; I <= nx; I++) {
      const c = comp[id(I, J)];
      if (c === outside) continue;
      if (!regions.has(c)) regions.set(c, { cells: new Set(), area: 0 });
      const r = regions.get(c);
      r.cells.add(id(I, J));
      r.area += (xHi(I) - xLo(I)) * (yHi(J) - yLo(J));
    }
  }
  const kept = [...regions.entries()].filter(([, r]) => r.area >= 0.8);
  out.skipped = regions.size - kept.length;
  const info = kept.map(([c, r]) => {
    // the outline: directed boundary edges (counter-clockwise), chained into loops; the biggest loop is the room
    const edges = new Map();
    const add = (a, b) => {
      const k = a[0] + "," + a[1];
      if (!edges.has(k)) edges.set(k, []);
      edges.get(k).push({ a, b, used: false });
    };
    for (const cell of r.cells) {
      const I = cell % W, J = Math.floor(cell / W);
      const inside = (p, q) => r.cells.has(id(p, q));
      if (!inside(I, J - 1)) add([I - 1, J - 1], [I, J - 1]);
      if (!inside(I + 1, J)) add([I, J - 1], [I, J]);
      if (!inside(I, J + 1)) add([I, J], [I - 1, J]);
      if (!inside(I - 1, J)) add([I - 1, J], [I - 1, J - 1]);
    }
    const loops = [];
    for (const list of edges.values()) {
      for (const e0 of list) {
        if (e0.used) continue;
        const loop = [];
        let e = e0;
        while (e && !e.used) {
          e.used = true;
          loop.push(e.a);
          const cands = (edges.get(e.b[0] + "," + e.b[1]) || []).filter((x) => !x.used);
          if (cands.length > 1) {
            // a pinch: turn left (keeps the room's inside on the left)
            const d = [e.b[0] - e.a[0], e.b[1] - e.a[1]];
            cands.sort((p, q) => turn(d, [p.b[0] - p.a[0], p.b[1] - p.a[1]]) - turn(d, [q.b[0] - q.a[0], q.b[1] - q.a[1]]));
          }
          e = cands[0];
        }
        if (loop.length >= 4) loops.push(loop);
      }
    }
    if (!loops.length) return null;
    const pts = loops.map((l) => l.map(([i, j]) => [XS[i], YS[j]]));
    const area = (p) => Math.abs(p.reduce((s, q, k) => s + (q[0] * p[(k + 1) % p.length][1] - p[(k + 1) % p.length][0] * q[1]), 0) / 2);
    let ring = pts.sort((a, b) => area(b) - area(a))[0];
    // drop in-line corners
    ring = ring.filter((p, k) => {
      const a = ring[(k + ring.length - 1) % ring.length], b = ring[(k + 1) % ring.length];
      return !((a[0] === p[0] && b[0] === p[0]) || (a[1] === p[1] && b[1] === p[1]));
    });
    if (ring.length < 4) return null;
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    return { comp: c, ring, minx: Math.min(...xs), maxx: Math.max(...xs), miny: Math.min(...ys), maxy: Math.max(...ys), cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2 };
  }).filter(Boolean);
  // read like a page: top to bottom, then left to right
  info.sort((a, b) => Math.round(b.cy) - Math.round(a.cy) || a.cx - b.cx);
  const names = new Map();
  info.forEach((r, k) => {
    const name = "Room " + (k + 1);
    names.set(r.comp, name);
    const rect = r.ring.length === 4;
    const room = { name };
    if (rect) room.rect = [r.minx, r.miny, r.maxx - r.minx, r.maxy - r.miny].map((v) => Math.round(v * 1000) / 1000);
    else if (r.ring.length <= 60) room.polygon = r.ring.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
    else room.rect = [r.minx, r.miny, r.maxx - r.minx, r.maxy - r.miny].map((v) => Math.round(v * 1000) / 1000);
    out.rooms.push(room);
  });
  // which room is at a point (the outside is "outside", a sliver that isn't a room is null)
  const at = (x, y) => {
    let I = 0, J = 0;
    while (I < XS.length && XS[I] <= x) I++;
    while (J < YS.length && YS[J] <= y) J++;
    const c = comp[id(Math.min(I, nx + 1), Math.min(J, ny + 1))];
    if (c === outside) return "outside";
    return names.get(c) || null;
  };
  const snapTo = (means, v) => {
    let best = v, d = 0.2;
    for (const m of means) if (Math.abs(m - v) < d) ((d = Math.abs(m - v)), (best = m));
    return best;
  };
  const seen = [];
  const d = thick / 2 + 0.2;
  const all = [
    ...(tr.doors || []).map((o) => ({ ...o, kind: "door" })),
    ...(tr.passages || []).map((o) => ({ ...o, kind: "opening" })),
    ...(tr.windows || []).map((o) => ({ ...o, kind: "window" })),
  ];
  for (const o of all) {
    const horiz = o.horizontal;
    const x = horiz ? X(o.x) : snapTo(XS, X(o.x));
    const y = horiz ? snapTo(YS, Y(o.y)) : Y(o.y);
    const ra = horiz ? at(x, y + d) : at(x + d, y); // north / east of the wall
    const rb = horiz ? at(x, y - d) : at(x - d, y); // south / west
    if (ra === null || rb === null || ra === rb) continue;
    let between, side;
    if (ra === "outside") ((between = [rb, "outside"]), (side = horiz ? "north" : "east"));
    else if (rb === "outside") ((between = [ra, "outside"]), (side = horiz ? "south" : "west"));
    else between = [ra, rb];
    let kind = o.kind;
    if (!side && kind === "window") kind = "opening"; // a window between two rooms is an opening
    if (seen.some((s) => Math.hypot(s[0] - x, s[1] - y) < 0.3)) continue;
    seen.push([x, y]);
    const e = { kind, between, at: [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000], width: Math.round(Math.max(0.3, Math.min(3, o.width / S)) * 100) / 100 };
    if (side) e.side = side;
    out.openings.push(e);
  }
  return out;
}

/** a right turn is positive, a left turn negative: the sort puts left turns first */
const turn = (a, b) => -(a[0] * b[1] - a[1] * b[0]);

/** A stair run from the trace, as a floorplan_build stair: its foot and the way it climbs (the picture doesn't say which
 * end is the bottom: it starts at the south or west end, and the person is told). */
function stairFrom(s, S, H) {
  const x0 = s.x / S, x1 = (s.x + s.width) / S;
  const yTop = (H - s.y) / S, yBot = (H - s.y - s.depth) / S;
  if (s.direction === "y") return { at: [round3(x1), round3(yBot)], direction: "north", width: round3(Math.max(0.5, Math.min(5, x1 - x0))) };
  return { at: [round3(x0), round3(yBot)], direction: "east", width: round3(Math.max(0.5, Math.min(5, yTop - yBot))) };
}
const round3 = (v) => Math.round(v * 1000) / 1000;

// ---- what the person sees while choosing ----------------------------------------------------------------------------------

/** Lines over the setup board (metres) for what was found: walls, an X in a door, two lines in a window, ticks for a passage,
 * the outline of a stair. `k` is metres per pixel on the board. */
function previewLines(tr, H, k) {
  const P = (x, y, z) => [x * k, (H - y) * k, z];
  const z = 0.02;
  const lines = [];
  for (const w of tr.walls || []) lines.push([P(w.x0, w.y0, z), P(w.x1, w.y1, z)]);
  const ht = (tr.thickness || 0.2 * tr.scale) / 2;
  for (const [list, kind] of [[tr.doors, "door"], [tr.windows, "window"], [tr.passages, "opening"]]) {
    for (const o of list || []) {
      const a = o.width / 2;
      const [ux, uy, nx, ny] = o.horizontal ? [1, 0, 0, 1] : [0, 1, 1, 0];
      const pt = (s, t) => P(o.x + ux * s + nx * t, o.y + uy * s + ny * t, z);
      if (kind === "door") {
        lines.push([pt(-a, -ht), pt(a, ht)], [pt(-a, ht), pt(a, -ht)]);
      } else if (kind === "window") {
        lines.push([pt(-a, -ht / 2), pt(a, -ht / 2)], [pt(-a, ht / 2), pt(a, ht / 2)], [pt(-a, -ht), pt(-a, ht)], [pt(a, -ht), pt(a, ht)]);
      } else {
        lines.push([pt(-a, -ht), pt(-a, ht)], [pt(a, -ht), pt(a, ht)]);
      }
    }
  }
  for (const s of tr.stairs || []) {
    const c = [P(s.x, s.y, z), P(s.x + s.width, s.y, z), P(s.x + s.width, s.y + s.depth, z), P(s.x, s.y + s.depth, z)];
    for (let i = 0; i < 4; i++) lines.push([c[i], c[(i + 1) % 4]]);
    lines.push([c[0], c[2]], [c[1], c[3]]);
  }
  return lines;
}

const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
const metres = (v) => (Math.round(v * 10) / 10).toString().replace(/\.0$/, "") + " m";

/** The line the preview form leads with: counts of what the trace found. */
function summary(tr) {
  const len = (tr.walls || []).reduce((t, w) => t + Math.hypot(w.x1 - w.x0, w.y1 - w.y0), 0) / tr.scale;
  const doors = (tr.doors || []).length, pass = (tr.passages || []).length, wins = (tr.windows || []).length, st = (tr.stairs || []).length;
  return `Found ${plural((tr.walls || []).length, "wall")} (${metres(len)} of wall), ${plural(doors, "door")}, ${plural(wins, "window")}, ${plural(pass, "passage")} and ${plural(st, "stair run")}.`;
}

/** The sentence about the engine's check of what was built. */
function checkText(c) {
  if (!c || !c.ok) return "The check didn't run" + (c && c.error ? ": " + c.error : ".");
  const rooms = c.rooms || {};
  const list = rooms.list || [];
  const lines = [];
  lines.push(plural(rooms.count || 0, "room") + " built.");
  const open = list.filter((r) => r.enclosed === false).map((r) => r.name);
  const lost = list.filter((r) => r.reachable === false).map((r) => r.name);
  lines.push(open.length ? "Not closed in: " + open.join(", ") + "." : "Every room is closed in by walls.");
  lines.push(lost.length ? "No door reaches: " + lost.join(", ") + " (a door may have been missed)." : "Every room can be reached through a door or opening.");
  const problems = (c.problems || []).filter((p) => !/overlap/.test(p));
  if (problems.length) lines.push("Also: " + problems.slice(0, 3).join("; ") + ".");
  return lines.join("\n");
}

// ---- the tool -----------------------------------------------------------------------------------------------------------

let st = null; // { ready, base, k (setup metres per pixel), board, p1, name }

const setupCorners = (w, h) => [[0, 0, 0], [w, 0, 0], [w, h, 0], [0, h, 0]];

async function makeBoard(ctx, mat, data, w, h, z, name) {
  const g = await ctx.run({ cmd: "begin_group", name });
  const pts = setupCorners(w, h).map((p) => [p[0], p[1], z]);
  await ctx.run({ cmd: "polygon", points: pts });
  await ctx.run({ cmd: "end_group" });
  const id = g && g.group;
  if (id === undefined || id === null) return null;
  await ctx.run({ cmd: "texture", name: mat, data, width: w, height: h });
  await ctx.run({ cmd: "paint", ids: [id], material: mat });
  // the picture's own corners: its left edge on x = 0 and its top edge at y = h, the way the plan reads from above (a
  // projection from above would turn it a quarter, so the corners are set outright)
  const f = await ctx.run({ cmd: "faces", group: id, outlines: true });
  const face = f && f.ok && f.faces && f.faces[0];
  if (face && face.outer) await ctx.run({ cmd: "uv_set", uv: { [String(face.id)]: face.outer.map((p) => [p[0] / w, p[1] / h]) } });
  await ctx.run({ cmd: "opacity", material: mat, value: 0.6 });
  return id;
}

sketchcraft.tool("blueprint-trace", {
  async start(ctx) {
    st = null;
    const a = await ctx.ask({
      title: "Blueprint trace",
      text: "Pick a floor-plan picture (PNG or JPEG): a clean export or a scan, one floor, straight walls. It is shown flat on the ground; you set the scale by clicking two points a known distance apart, then check what was found before anything is built.",
      ok: "Open the plan",
      fields: [{ id: "file", label: "Plan picture", type: "file", accept: ["png", "jpg", "jpeg"], sample: "sample-plan.png" }],
    });
    if (!a || !a.file) return ctx.finish();
    ctx.hint("Reading " + a.file.name + "…");
    const r = await ctx.run({ cmd: "trace_plan", data: toBase64(a.file.bytes) });
    if (!r || !r.ok) {
      ctx.toast((r && r.error) || "Couldn't read that picture.");
      return ctx.finish();
    }
    const k = SETUP_SIDE / Math.max(r.width, r.height);
    const base = String(a.file.name || "plan").replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9 _-]/g, "").slice(0, 30) || "plan";
    const mat = "Blueprint " + base;
    const board = await makeBoard(ctx, mat, r.image, r.width * k, r.height * k, 0, "Blueprint image (setup)");
    if (board === null) {
      ctx.toast("Couldn't put the picture on the ground.");
      return ctx.finish();
    }
    st = { ready: r, base, mat, k, board, p1: null, busy: false };
    ctx.hint("Click one end of a length you know on the plan (a door, a wall, a dimension), then its other end. Esc to stop.");
  },

  move(ctx, at) {
    if (st && st.p1) ctx.preview([[st.p1, at.point]]);
  },

  async click(ctx, at) {
    if (!st || st.busy) return;
    if (!st.p1) {
      st.p1 = at.point;
      ctx.anchor(st.p1);
      ctx.hint("Now click the other end of that length.");
      return;
    }
    const p1 = st.p1, p2 = at.point;
    st.p1 = null;
    ctx.anchor(null);
    ctx.preview([[p1, p2]]);
    const dm = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const dpx = dm / st.k;
    if (dpx < 10) {
      ctx.preview([]);
      return ctx.toast("Those two clicks are too close together. Click two points further apart.");
    }
    st.busy = true;
    try {
      await measure(ctx, dpx);
    } finally {
      if (st) st.busy = false;
    }
  },

  stop(ctx) {
    ctx.preview([]);
  },
});

async function measure(ctx, dpx) {
  const f = await ctx.ask({
    title: "Set the scale",
    text: "How long is that, in real life? (" + Math.round(dpx) + " pixels on the picture.)",
    ok: "Trace the plan",
    fields: [{ id: "len", label: "Real length", type: "length", value: st.last || 1, min: 0.1, max: 500 }],
  });
  if (!f) {
    ctx.preview([]);
    ctx.hint("Click one end of a length you know on the plan, then its other end.");
    return;
  }
  st.last = f.len;
  const S = dpx / f.len;
  const r0 = st.ready;
  const widthM = r0.width / S, depthM = r0.height / S;
  if (S < 4 || S > 2000 || Math.max(widthM, depthM) > 300 || Math.max(widthM, depthM) < 2) {
    ctx.preview([]);
    return ctx.toast("That scale makes the plan " + metres(widthM) + " by " + metres(depthM) + ", which can't be right. Check the length you typed and try again.");
  }
  ctx.hint("Tracing…");
  const tr = await ctx.run({ cmd: "trace_plan", data: r0.image, scale: S, deskew: false });
  if (!tr || !tr.ok) {
    ctx.preview([]);
    return ctx.toast((tr && tr.error) || "Couldn't trace that picture.");
  }
  const found = (tr.walls || []).length;
  ctx.preview(previewLines(tr, r0.height, st.k));
  const plan = planFromTrace(tr, r0.height);
  const lines = [summary(tr)];
  lines.push(plan.rooms.length ? "They close in " + plural(plan.rooms.length, "room") + (plan.skipped ? " (" + plural(plan.skipped, "small gap") + " too small to be a room were left out)" : "") + ", with " + plural(plan.openings.length, "opening") + " in the walls between them." : "They don't close in any room, so there is nothing to build.");
  if (tr.hollow) lines.push("The walls are drawn as double lines.");
  if (r0.shrunk) lines.push("The picture was bigger than 2400 pixels, so it was shrunk to trace.");
  if (r0.deskew_deg) lines.push("The picture was tilted " + Math.abs(r0.deskew_deg).toFixed(1) + "°; it was straightened.");
  lines.push("The preview is drawn over the picture. Plain image analysis: walls are reliable; on a blurry scan a door, a window or a staircase can be missed or misread, so look before you build.");
  const fields = [
    { id: "height", label: "Wall height", type: "length", value: 2.7, min: 1.5, max: 20 },
    { id: "thick", label: "Wall thickness", type: "length", value: plan.thickness, min: 0.05, max: 1, hint: "Measured from the picture" },
  ];
  if ((tr.stairs || []).length) fields.push({ id: "stairs", label: "Build the stairs too", type: "check", value: false, hint: "Starts at the south or west end and climbs to the next floor, which you add later; the picture doesn't say which end is the bottom" });
  fields.push({ id: "back", label: "Go back and set the scale again", type: "check", value: false });
  if (!plan.rooms.length) fields.length = 0;
  const a = await ctx.ask({ title: "Blueprint trace: what was found", text: lines.join("\n"), ok: plan.rooms.length ? "Build" : "Back", fields: fields.length ? fields : [{ id: "back", label: "Go back and set the scale again", type: "check", value: true }] });
  if (!a || a.back || !plan.rooms.length) {
    ctx.preview([]);
    ctx.hint("Click one end of a length you know on the plan, then its other end.");
    return;
  }
  await build(ctx, tr, plan, S, a, found);
}

async function build(ctx, tr, plan, S, a, found) {
  const r0 = st.ready;
  ctx.hint("Building…");
  ctx.preview([]);
  // the setup board goes; the picture goes back at its true size, just under the floor
  await ctx.run({ cmd: "delete", ids: [st.board] });
  const floor = { level: 1, rooms: plan.rooms, openings: plan.openings.slice() };
  if (a.stairs) floor.stairs = (tr.stairs || []).map((s) => stairFrom(s, S, r0.height));
  const cmd = () => ({ cmd: "floorplan_build", name: "Traced plan", wall_height: a.height || 2.7, wall_thickness: a.thick || plan.thickness, floors: [floor] });
  let dropped = 0, droppedStairs = false;
  let built = null;
  for (let tries = 0; tries < 40; tries++) {
    const r = await ctx.run(cmd());
    if (r && r.ok) {
      built = r;
      break;
    }
    const err = (r && r.error) || "no answer";
    const m = /openings\[(\d+)\]/.exec(err);
    if (m && Number(m[1]) < floor.openings.length) {
      floor.openings.splice(Number(m[1]), 1);
      dropped++;
      continue;
    }
    if (/stairs\[/.test(err) && floor.stairs) {
      delete floor.stairs;
      droppedStairs = true;
      continue;
    }
    ctx.toast("Couldn't build it: " + err);
    return;
  }
  if (!built) return ctx.toast("Couldn't build it: too many openings were refused.");
  const w = r0.width / S, h = r0.height / S;
  const board = await makeBoard(ctx, st.mat, r0.image, w, h, -0.01, "Blueprint image");
  if (board !== null) {
    await ctx.run({ cmd: "tag", ids: [board], tag: TAG });
    await ctx.run({ cmd: "lock", ids: [board] });
  }
  const chk = await ctx.run({ cmd: "check" });
  const notes = [];
  notes.push("Built " + plural(built.rooms || plan.rooms.length, "room") + ", " + plural(floor.openings.length, "opening") + ", " + metres(w) + " by " + metres(h) + " (picture size).");
  if (dropped) notes.push(plural(dropped, "opening") + " the engine couldn't place " + (dropped === 1 ? "was" : "were") + " left out.");
  if (droppedStairs) notes.push("The stairs didn't fit and were left out.");
  notes.push(checkText(chk));
  notes.push("Walls are on the Walls tag and the plan picture, locked, on the " + TAG + " tag just under the floor. One Undo takes the build back.");
  notes.push("This is plain image analysis, not a person's eye: compare it with the plan before you rely on it. A wall that stops short of the next one leaves two rooms as one; a missed door leaves a room with no way in.");
  ctx.show({ title: "Blueprint trace", text: notes.join("\n") });
  st = null;
  ctx.finish();
}

if (typeof module !== "undefined" && module.exports) module.exports = { toBase64, cluster, planFromTrace, previewLines, summary, checkText, stairFrom };
