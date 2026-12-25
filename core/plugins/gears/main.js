// Gears (#865): true involute gears as watertight solids.
//
// "Gear…" makes one gear: spur, helical (or herringbone), an internal ring gear, a rack or a straight bevel gear.
// "Gear pair…" makes two that mesh: it places them at the right distance, turned so the teeth go between each other.
//
// The tooth shape is what a rack cutter makes (a hob): the straight flank of the rack rolling on the pitch circle draws
// the involute, and its rounded tip draws the root fillet. A gear with too few teeth is cut under at the root, as a real
// one is. By default the teeth get a profile shift that avoids it; "Allow it" keeps the true cut-under shape.
//
// Sizes are in meters inside; the forms take the model's units, and the module in mm (or the diametral pitch per inch).
// A gear is made in its own frame, axis along blue (z), then turned onto the axis the person picked.

const MIN_TEETH = 6;
const MAX_TEETH = 300;
const MIN_TIP_LAND = 0.2; // the least thickness of a tooth tip, in modules (shorter teeth are cut back to it)
const ROOT_FILLET = 0.3; // the cutter's corner radius, in modules (the root fillet)
const MAX_TRIANGLES = 150000;
const FLANK_STEPS = 12;
const BORE_SIDES = 48;
const HUB_SIDES = 48;
const BATCH = 6000;

const FINISHES = {
  Steel: ["Gear steel", [0.62, 0.64, 0.68], 0.35, 0.9],
  Brass: ["Gear brass", [0.78, 0.63, 0.28], 0.3, 0.9],
  "White nylon": ["Gear nylon", [0.93, 0.92, 0.88], 0.55, 0],
  "Orange plastic": ["Gear plastic", [0.95, 0.5, 0.15], 0.5, 0],
};
const AXES = ["Blue (up)", "Red", "Green"];
const TYPES = ["Spur", "Helical", "Internal (ring gear)", "Rack", "Bevel"];
const PAIR_TYPES = ["Spur", "Helical", "Pinion in a ring gear", "Pinion and rack", "Bevel (90 degrees)"];

// Keyway sizes for a shaft diameter range (mm), ISO 773 (DIN 6885): [over, up to, width b, hub depth t2]
const KEYWAYS = [
  [6, 8, 2, 1.0], [8, 10, 3, 1.4], [10, 12, 4, 1.8], [12, 17, 5, 2.3], [17, 22, 6, 2.8], [22, 30, 8, 3.3],
  [30, 38, 10, 3.3], [38, 44, 12, 3.3], [44, 50, 14, 3.8], [50, 58, 16, 4.3], [58, 65, 18, 4.4], [65, 75, 20, 4.9],
  [75, 85, 22, 5.4], [85, 95, 25, 5.4], [95, 110, 28, 6.4],
];

// ---- numbers ------------------------------------------------------------------------------------------------------

const inv = (a) => Math.tan(a) - a;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const mmText = (m) => `${+(m * 1000).toFixed(m < 0.01 ? 3 : 2)} mm`;
const lengthFormatter = (units) => (m) => {
  if (units === "ft" || units === "in") return `${+(m / 0.0254).toFixed(3)} in`;
  if (units === "m") return `${+m.toFixed(4)} m`;
  return mmText(m);
};

/** The keyway for a bore diameter (m): { b, t2 } in meters, or null when the bore is outside the table. */
function keywayFor(bore) {
  const mm = bore * 1000;
  const row = KEYWAYS.find(([lo, hi]) => mm > lo && mm <= hi);
  return row ? { b: row[2] / 1000, t2: row[3] / 1000 } : null;
}

/** The module in meters from a form's size and system. */
function moduleOf(system, size) {
  return system === "Diametral pitch (teeth per inch)" ? 0.0254 / size : size / 1000;
}

// ---- the tooth shape ----------------------------------------------------------------------------------------------

/**
 * One tooth space of an external gear, as a rack cutter makes it. `g`: r (pitch radius), alpha (the pressure angle in
 * this plane), hf (how far the cutter's tip is below the pitch line), tr (the cutter's thickness on the pitch line = the
 * gear's space), ra (the tip radius to reach), rho (the cutter's corner radius). Answers the curve A, a list of [x, y]
 * from the tip down the flank and the fillet to the middle of the root (on the x axis), the flank on the +y side.
 * `undercut` says the cutter cut under the flank (and the loop it made was trimmed away).
 */
function spaceCurve(g) {
  const { r, alpha, hf, tr, ra } = g;
  const tan = Math.tan(alpha);
  const sin = Math.sin(alpha);
  const cos = Math.cos(alpha);
  const half = tr / 2;
  const rhoMax = (half - hf * tan) / (1 / cos - tan);
  if (!(rhoMax > 0)) throw new Error("The teeth would be too thin at the root. Use a smaller pressure angle, or a smaller profile shift.");
  const rho = Math.min(g.rho, rhoMax);
  const dc = hf - rho; // depth of the corner's centre below the pitch line
  const sc = half - dc * tan - rho / cos; // its distance from the cutter's middle
  // the point of the cutter at (d, s) whose outward normal is (nd, ns), after the rack has rolled so that normal runs through the pitch point
  const contact = (d, s, nd, ns) => {
    const sP = s - (d * ns) / nd;
    const t = -sP;
    const psi = t / r;
    const wx = r - d;
    const wy = s + t;
    const c = Math.cos(psi);
    const si = Math.sin(psi);
    return [c * wx + si * wy, -si * wx + c * wy];
  };
  const flank = (d) => contact(d, half - d * tan, sin, cos);
  const radiusAt = (d) => {
    const p = flank(d);
    return Math.hypot(p[0], p[1]);
  };
  const dBase = r * sin * sin; // the flank's radius is smallest here: the base circle
  const dft = dc + rho * sin; // where the flank meets the corner
  // d where the flank reaches the tip radius
  let lo = -6 * hf;
  let hi = Math.min(dft, dBase);
  if (radiusAt(hi) > ra) hi = dBase; // the tip circle is under the base circle: nothing to cut
  let da;
  if (radiusAt(lo) <= ra) da = lo;
  else {
    for (let i = 0; i < 60; i++) {
      const mid = (lo + hi) / 2;
      if (radiusAt(mid) > ra) lo = mid;
      else hi = mid;
    }
    da = (lo + hi) / 2;
  }
  const pts = [];
  const dEnd = dft;
  const under = dft > dBase + 1e-9; // the corner starts below the base circle: the loop needs fine steps to cut it out
  const steps = under ? 4 * FLANK_STEPS : FLANK_STEPS;
  for (let i = 0; i <= steps; i++) pts.push(flank(da + ((dEnd - da) * i) / steps));
  const ARC = under ? 60 : 6;
  for (let i = 1; i <= ARC; i++) {
    const phi = alpha + ((Math.PI / 2 - alpha) * i) / ARC;
    const nd = Math.sin(phi);
    const ns = Math.cos(phi);
    pts.push(contact(dc + rho * nd, sc + rho * ns, nd, ns));
  }
  if (sc > 1e-9) for (let i = 1; i <= 3; i++) pts.push(contact(hf, sc * (1 - i / 3), 1, 0));
  // the flank is on the +y side (the cutter is mirrored, not the gear)
  if (pts[0][1] < 0) for (const p of pts) p[1] = -p[1];
  const trimmed = trimLoop(pts);
  // no two points nearer than a tiny distance (the engine refuses edges that short)
  const near = Math.max(2e-5, 0.004 * g.mn);
  const A = [trimmed.pts[0]];
  for (let i = 1; i < trimmed.pts.length; i++) {
    const p = trimmed.pts[i];
    const q = A[A.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= near || i === trimmed.pts.length - 1) A.push(p);
  }
  return { A, undercut: trimmed.cut };
}

/** A curve with its self-crossing loop cut out (the first crossing found, walking in from the tip). */
function trimLoop(pts) {
  const n = pts.length;
  const cross = (a, b, c, d) => {
    const r = [b[0] - a[0], b[1] - a[1]];
    const s = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-18) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
    const u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * r[0], a[1] + t * r[1]] : null;
  };
  for (let i = 0; i < n - 1; i++) {
    for (let j = i + 2; j < n - 1; j++) {
      const x = cross(pts[i], pts[i + 1], pts[j], pts[j + 1]);
      if (x) return { pts: [...pts.slice(0, i + 1), x, ...pts.slice(j + 1)], cut: true };
    }
  }
  return { pts, cut: false };
}

/**
 * Everything about an external gear's teeth in its own plane. `o`: z (teeth), mn (normal module), alphaN (degrees),
 * beta (helix angle, degrees), x (profile shift), backlash (the circumference lost from each tooth pair: this gear's
 * teeth are thinned by half of it), tipCut (the tips cut back, in modules), fix ("fix" or "allow" undercut).
 */
function externalGear(o) {
  const z = o.z;
  const mn = o.mn;
  const beta = rad(o.beta || 0);
  const alphaN = rad(o.alphaN);
  const mt = mn / Math.cos(beta);
  const alphaT = Math.atan(Math.tan(alphaN) / Math.cos(beta));
  const r = (mt * z) / 2;
  const rb = r * Math.cos(alphaT);
  // no undercut when the cutter's rounded corner starts above the base circle: (1.25 - x) m - rho (1 - sin a) <= r sin^2 a
  const sin2 = Math.pow(Math.sin(alphaT), 2);
  const lead = 1.25 - ROOT_FILLET * (1 - Math.sin(alphaT));
  const zMin = (2 * Math.cos(beta) * lead) / sin2;
  const xMin = lead - (z * sin2) / (2 * Math.cos(beta));
  let x = o.x || 0;
  const notes = [];
  const undercutWanted = x < xMin - 0.06; // a hair of undercut (17 teeth) is let be
  if (undercutWanted && o.fix !== "allow") {
    notes.push(`${z} teeth is under the ${Math.round(zMin)} a gear needs to avoid undercut, so the teeth are shifted outwards (profile shift ${+xMin.toFixed(2)}).`);
    x = xMin + 0.005;
  } else if (undercutWanted) {
    notes.push(`${z} teeth is under the ${Math.round(zMin)} a gear needs to avoid undercut: the roots are cut under, as a real hobbed gear is. They are weaker.`);
  }
  const s = (Math.PI * mt) / 2 + 2 * x * mn * Math.tan(alphaT) - o.backlash / 2; // tooth thickness on the pitch circle
  if (!(s > 0.05 * mt)) throw new Error("The backlash is too big for these teeth. Use a smaller backlash.");
  const ha = (1 + x) * mn - (o.tipCut || 0) * mn;
  const hf = (1.25 - x) * mn;
  const ra = r + ha;
  const rf = r - hf;
  if (!(rf > 0.2 * mn)) throw new Error("There are too few teeth for this module: the roots would reach the middle.");
  if (!(ra > rb)) throw new Error("The teeth would have no involute part. Use more teeth or a smaller pressure angle.");
  const cut = spaceCurve({ r, alpha: alphaT, hf, tr: Math.PI * mt - s, ra, rho: ROOT_FILLET * mn, mn });
  let A = cut.A;
  if (cut.undercut && o.fix === "allow") notes.push("The cutter cut under the flanks near the root.");
  // cut the tips back until the land is thick enough
  const pitchAngle = (2 * Math.PI) / z;
  const land = (p) => Math.hypot(p[0], p[1]) * (pitchAngle - 2 * Math.atan2(p[1], p[0]));
  const want = MIN_TIP_LAND * mn;
  if (land(A[0]) < want) {
    let k = 1;
    while (k < A.length && land(A[k]) < want) k++;
    if (k >= A.length) throw new Error(`These teeth come to a point. Use more teeth, a smaller pressure angle or a smaller profile shift.`);
    const a = A[k - 1];
    const b = A[k];
    const f = (want - land(a)) / (land(b) - land(a));
    const cutAt = [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
    // no new point when it would sit on the next one
    A = Math.hypot(cutAt[0] - b[0], cutAt[1] - b[1]) < 1e-5 * mn ? A.slice(k) : [cutAt, ...A.slice(k)];
    notes.push("The tips were cut back a little so the teeth are not pointed.");
  }
  const tip = A[0];
  return {
    kind: "external", z, mn, mt, alphaN, alphaT, beta, x, r, rb, ra: Math.hypot(tip[0], tip[1]), rf, hf, s, A, notes,
    zMin, xMin, pitchAngle, rootDia: 2 * rf, tipDia: 2 * Math.hypot(tip[0], tip[1]),
  };
}

/** The outline of an external gear: a list of [x, y], counter-clockwise, starting at a tooth space's middle. */
function externalRing(g) {
  const out = [];
  const pa = g.pitchAngle;
  const A = g.A;
  const tip = A[0];
  const tipR = Math.hypot(tip[0], tip[1]);
  const tipA = Math.atan2(tip[1], tip[0]);
  const arcN = Math.max(1, Math.ceil(((pa - 2 * tipA) * 180) / Math.PI / 5));
  const rot = (p, t) => [p[0] * Math.cos(t) - p[1] * Math.sin(t), p[0] * Math.sin(t) + p[1] * Math.cos(t)];
  for (let k = 0; k < g.z; k++) {
    const th = k * pa;
    // the middle of the space, then up the flank to the tip
    for (let i = A.length - 1; i >= 0; i--) out.push(rot(A[i], th));
    // the tip land
    for (let i = 1; i < arcN; i++) {
      const a = tipA + ((pa - 2 * tipA) * i) / arcN;
      out.push(rot([tipR * Math.cos(a), tipR * Math.sin(a)], th));
    }
    // down the next space's other flank, to (but not including) its middle
    for (let i = 0; i < A.length - 1; i++) out.push(rot([A[i][0], -A[i][1]], th + pa));
  }
  return out;
}

/** An internal (ring) gear's teeth: the hole's outline, counter-clockwise, and what is known about it. */
function internalGear(o) {
  const z = o.z;
  const mn = o.mn;
  const beta = rad(o.beta || 0);
  const alphaN = rad(o.alphaN);
  const mt = mn / Math.cos(beta);
  const alphaT = Math.atan(Math.tan(alphaN) / Math.cos(beta));
  const r = (mt * z) / 2;
  const rb = r * Math.cos(alphaT);
  const notes = [];
  const sv = (Math.PI * mt) / 2 + o.backlash / 2; // the space between teeth, on the pitch circle
  let ra = r - mn; // the teeth point inwards
  const rf = r + 1.25 * mn;
  if (ra < rb * 1.001) {
    ra = rb * 1.001;
    notes.push("A ring gear with this few teeth has no involute all the way to the tips; they were shortened.");
  }
  const pa = (2 * Math.PI) / z;
  const hv = (rho) => sv / (2 * r) + inv(alphaT) - inv(Math.acos(Math.min(1, rb / rho)));
  if (!(2 * ra * (pa / 2 - hv(ra)) > MIN_TIP_LAND * mn)) throw new Error("The ring gear's teeth would come to a point. Use more teeth, or a smaller pressure angle.");
  if (!(hv(rf) > 0 && hv(rf) < pa / 2)) throw new Error("The ring gear's spaces would be too narrow or too wide at the root. Use more teeth.");
  const out = [];
  const N = 8;
  const polar = (rho, a) => [rho * Math.cos(a), rho * Math.sin(a)];
  for (let k = 0; k < z; k++) {
    const th = k * pa; // this space's middle: its lower edge, root, upper edge, then the tooth tip
    for (let i = 0; i <= N; i++) {
      const rho = ra + ((rf - ra) * i) / N;
      out.push(polar(rho, th - hv(rho)));
    }
    const rootN = Math.max(1, Math.ceil(((2 * hv(rf) * 180) / Math.PI) / 5));
    for (let i = 1; i < rootN; i++) out.push(polar(rf, th - hv(rf) + (2 * hv(rf) * i) / rootN));
    for (let i = N; i >= 0; i--) {
      const rho = ra + ((rf - ra) * i) / N;
      out.push(polar(rho, th + hv(rho)));
    }
    const tipN = Math.max(1, Math.ceil((((pa - 2 * hv(ra)) * 180) / Math.PI) / 5));
    for (let i = 1; i < tipN; i++) out.push(polar(ra, th + hv(ra) + ((pa - 2 * hv(ra)) * i) / tipN));
  }
  return { kind: "internal", z, mn, mt, alphaN, alphaT, beta, x: 0, r, rb, ra, rf, s: sv, notes, ring: out, pitchAngle: pa, tipDia: 2 * ra, rootDia: 2 * rf };
}

/** A rack: its outline in the xy plane (teeth up along y, pitch line at y = 0, centre tooth at x = 0), counter-clockwise. */
function rackProfile(o) {
  const mn = o.mn;
  const beta = rad(o.beta || 0);
  const alphaN = rad(o.alphaN);
  const mt = mn / Math.cos(beta);
  const alphaT = Math.atan(Math.tan(alphaN) / Math.cos(beta));
  const pitch = Math.PI * mt;
  const tp = pitch / 2 - o.backlash / 2; // tooth thickness on the pitch line
  const ha = mn;
  const hf = 1.25 * mn;
  const tan = Math.tan(alphaT);
  const wTip = tp - 2 * ha * tan;
  const wRoot = tp + 2 * hf * tan;
  if (!(wTip > 0.1 * mn)) throw new Error("The rack's teeth would come to a point. Use a smaller pressure angle or backlash.");
  if (!(wRoot < pitch * 0.98)) throw new Error("The rack's spaces would close up at the root. Use a smaller pressure angle.");
  const n = o.z;
  const back = o.back > 0 ? o.back : 2 * mn;
  const xs = Array.from({ length: n }, (_, j) => (j - Math.floor(n / 2)) * pitch);
  const left = xs[0] - pitch / 2;
  const right = xs[n - 1] + pitch / 2;
  const ring = [[left, -hf - back], [right, -hf - back], [right, -hf]];
  for (let j = n - 1; j >= 0; j--) {
    const x = xs[j];
    ring.push([x + wRoot / 2, -hf], [x + wTip / 2, ha], [x - wTip / 2, ha], [x - wRoot / 2, -hf]);
  }
  ring.push([left, -hf]);
  return { kind: "rack", z: n, mn, mt, alphaN, alphaT, beta, pitch, ha, hf, back, ring, xs, length: right - left, s: tp, notes: [] };
}

// ---- solids -------------------------------------------------------------------------------------------------------

/** The points of a circle in the xy plane, counter-clockwise, `n` of them, at height z. */
const circleRing = (r, n, z = 0, start = 0) => Array.from({ length: n }, (_, i) => [r * Math.cos(start + (i / n) * 2 * Math.PI), r * Math.sin(start + (i / n) * 2 * Math.PI), z]);

/** The shaft hole: a circle with an optional keyway at +y (a counter-clockwise ring of [x, y]). */
function boreOutline(bore, key) {
  const R = bore / 2;
  if (!key) return circleRing(R, BORE_SIDES).map((p) => [p[0], p[1]]);
  const d = Math.asin(key.b / 2 / R);
  const a0 = Math.PI / 2 + d;
  const a1 = Math.PI / 2 - d + 2 * Math.PI;
  const n = Math.max(12, Math.round((BORE_SIDES * (a1 - a0)) / (2 * Math.PI)));
  const ring = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    ring.push([R * Math.cos(a), R * Math.sin(a)]);
  }
  ring.push([key.b / 2, R + key.t2], [-key.b / 2, R + key.t2]);
  return ring;
}

/** Turn a flat outline by `t` radians about z. */
const turned = (ring, t) => {
  if (!t) return ring;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return ring.map((p) => [p[0] * c - p[1] * s, p[0] * s + p[1] * c]);
};

/**
 * Make one solid in the open model: `spec` has `caps` ({ outer, holes, up }: a flat face with holes, as 3D points) and
 * `walls` ({ rings: [level, level, ...], hole, tri }: strips between rings, counter-clockwise from above, going up;
 * `hole` faces them the other way; `tri` cuts each strip into triangles). `T` maps the gear's frame onto the model.
 */
async function solid(run, name, spec, T) {
  const g = await run({ cmd: "begin_group", name });
  try {
    return await solidInto(run, g.group, spec, T);
  } catch (e) {
    // leave no half-made gear, and no open group
    await run({ cmd: "end_group" }).catch(() => {});
    await run({ cmd: "delete", ids: [g.group] }).catch(() => {});
    throw e;
  }
}

async function solidInto(run, group, spec, T) {
  const g = { group };
  const caps = [];
  for (const c of spec.caps) {
    const o = await run({ cmd: "polygon", points: c.outer.map(T) });
    for (const h of c.holes) {
      const hole = await run({ cmd: "polygon", points: h.map(T) });
      await run({ cmd: "delete", ids: [hole.face] });
    }
    caps.push({ id: o.face, up: c.up });
  }
  // every cap is flat and drawn alone: turn the ones that face the wrong way
  const up = [T([0, 0, 1])[0] - T([0, 0, 0])[0], T([0, 0, 1])[1] - T([0, 0, 0])[1], T([0, 0, 1])[2] - T([0, 0, 0])[2]];
  const faces = (await run({ cmd: "faces", group: g.group })).faces;
  const flip = [];
  for (const c of caps) {
    const f = faces.find((q) => q.id === c.id);
    const dot = f.normal[0] * up[0] + f.normal[1] * up[1] + f.normal[2] * up[2];
    if ((dot > 0) !== c.up) flip.push(c.id);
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
        const quads = w.hole ? [[a, d, c, b]] : [[a, b, c, d]];
        for (const q of quads) {
          if (w.tri) items.push([q[0], q[1], q[2]].map(T), [q[0], q[2], q[3]].map(T));
          else items.push(q.map(T));
        }
      }
    }
  }
  if (items.length > MAX_TRIANGLES) throw new Error("That gear has too many faces. Use fewer teeth or a smaller helix angle.");
  for (let at = 0; at < items.length; at += BATCH) {
    const r = await run({ cmd: "polygons", exact: true, items: items.slice(at, at + BATCH) });
    if (r.failed) throw new Error(`${r.failed} faces of the gear could not be made`);
  }
  // the walls are many small flat strips standing for curves: their edges are not drawn, the caps' outlines are
  const capIds = new Set(caps.map((c) => c.id));
  const wallIds = (await run({ cmd: "faces", group: g.group })).faces.map((f) => f.id).filter((id) => !capIds.has(id));
  await run({ cmd: "soften", ids: wallIds });
  await run({ cmd: "soften", ids: [...capIds], soft: false });
  await run({ cmd: "end_group" });
  return group;
}

/** the plan of a gear (without its place): solid parts in its own frame, ready for `solid` */
function gearSolid(o, shape) {
  const w = o.width;
  const lift = (ring, z) => ring.map((p) => [p[0], p[1], z]);
  const boreRing = o.bore > 0 ? boreOutline(o.bore, o.key) : null;
  const hubR = o.hub && o.hub.dia > 0 ? o.hub.dia / 2 : 0;
  const hubLen = o.hub ? o.hub.len : 0;
  const hubUp = !!(hubR && o.hub.side !== "bottom" && hubLen > 0);
  const hubDown = !!(hubR && (o.hub.side === "bottom" || o.hub.side === "both") && hubLen > 0);
  const hubRing = hubR ? circleRing(hubR, HUB_SIDES).map((p) => [p[0], p[1]]) : null;
  const z0 = hubDown ? -hubLen : 0;
  const z1 = w + (hubUp ? hubLen : 0);
  const caps = [];
  const walls = [];
  let levels;
  let twisted = false;
  if (shape.kind === "bevel") {
    return bevelSolid(o, shape);
  }
  if (shape.kind === "rack") {
    const ring = shape.ring.map((p) => [p[0], p[1]]);
    caps.push({ outer: lift(ring, 0), holes: [], up: false }, { outer: lift(ring, w), holes: [], up: true });
    walls.push({ rings: [lift(ring, 0), lift(ring, w)] });
    return { caps, walls };
  }
  // the twist along the width (helical): a turn per level
  const beta = shape.beta;
  const turn = (zz) => {
    if (!beta) return 0;
    const t = (Math.tan(beta) * (o.hand === "Left" ? -1 : 1)) / shape.r;
    const zf = o.herring ? Math.min(zz, w - zz) : zz;
    return t * zf;
  };
  const base = shape.kind === "internal" ? shape.ring : externalRing(shape);
  if (beta) {
    const runs = o.herring ? 2 : 1; // a herringbone has two helixes, one each way
    const total = (Math.tan(beta) * (w / runs)) / shape.r;
    const per = Math.min(rad(4), (shape.pitchAngle || rad(12)) / 3);
    let n = Math.max(1, Math.ceil(total / per));
    n = Math.min(n, Math.max(1, Math.floor(MAX_TRIANGLES / (base.length * 2 * runs))));
    const steps = n * runs;
    levels = Array.from({ length: steps + 1 }, (_, i) => (w * i) / steps);
    twisted = true;
  } else levels = [0, w];
  const ringAt = (zz) => lift(turned(base, turn(zz) + (o.phase || 0)), zz);
  const rings = levels.map(ringAt);
  const outerCap = (zz) => ringAt(zz);
  if (shape.kind === "internal") {
    const R = o.outer / 2;
    const out = circleRing(R, Math.max(96, Math.min(240, shape.z * 2)));
    const outer = (zz) => out.map((p) => [p[0], p[1], zz]);
    caps.push({ outer: outer(0), holes: [outerCap(0)], up: false }, { outer: outer(w), holes: [outerCap(w)], up: true });
    walls.push({ rings: [outer(0), outer(w)] }, { rings, hole: true, tri: twisted });
    return { caps, walls };
  }
  // an external gear with a bore, and a hub on one or both sides
  const bore = (zz) => (boreRing ? lift(boreRing, zz) : null);
  const hub = (zz) => lift(hubRing, zz);
  const bottomHole = hubDown ? hub(0) : bore(0);
  const topHole = hubUp ? hub(w) : bore(w);
  caps.push({ outer: outerCap(0), holes: bottomHole ? [bottomHole] : [], up: false }, { outer: outerCap(w), holes: topHole ? [topHole] : [], up: true });
  walls.push({ rings, tri: twisted });
  if (hubUp) {
    walls.push({ rings: [hub(w), hub(w + hubLen)] });
    caps.push({ outer: hub(w + hubLen), holes: boreRing ? [bore(w + hubLen)] : [], up: true });
  }
  if (hubDown) {
    walls.push({ rings: [hub(-hubLen), hub(0)] });
    caps.push({ outer: hub(-hubLen), holes: boreRing ? [bore(-hubLen)] : [], up: false });
  }
  if (boreRing) walls.push({ rings: [bore(z0), bore(z1)], hole: true });
  return { caps, walls };
}

/**
 * A straight bevel gear (Tredgold's way): the teeth are those of a spur gear on the back cone, and every tooth line runs
 * to the cone's point, so the two ends are the same shape at two sizes. The ends are flat.
 */
function bevelSolid(o, shape) {
  const { delta, rv, A } = shape;
  const z = shape.z;
  const r = shape.r;
  const h = r / Math.tan(delta);
  const L = r / Math.sin(delta);
  const k = (L - o.width) / L;
  const pa = (2 * Math.PI) / z;
  const cosd = Math.cos(delta);
  const sind = Math.sin(delta);
  const tipV = A[0];
  const tipA = Math.atan2(tipV[1], tipV[0]);
  const tipR = Math.hypot(tipV[0], tipV[1]);
  const arcN = Math.max(1, Math.ceil((((pa * cosd - 2 * tipA) * 180) / Math.PI) / 4));
  const to3 = (p) => {
    // p is a point of the back-cone spur gear, as [radius, angle] (the angle counted all the way round)
    const rho = p[0];
    const phi = p[1] / cosd + (o.phase || 0);
    const e = rho - rv;
    const P = [r * Math.cos(phi) + e * cosd * Math.cos(phi), r * Math.sin(phi) + e * cosd * Math.sin(phi), h - e * sind];
    const s = h / P[2];
    return [P[0] * s, P[1] * s, h];
  };
  const spacePts = [];
  const pol = (q, t) => [Math.hypot(q[0], q[1]), Math.atan2(q[1], q[0]) + t];
  const vp = pa * cosd; // one tooth period in the back-cone plane
  for (let kk = 0; kk < z; kk++) {
    const th = kk * vp;
    for (let i = A.length - 1; i >= 0; i--) spacePts.push(pol(A[i], th));
    for (let i = 1; i < arcN; i++) spacePts.push([tipR, th + tipA + ((vp - 2 * tipA) * i) / arcN]);
    for (let i = 0; i < A.length - 1; i++) spacePts.push(pol([A[i][0], -A[i][1]], th + vp));
  }
  const outer = spacePts.map(to3);
  const inner = outer.map((p) => [p[0] * k, p[1] * k, p[2] * k]);
  const caps = [];
  const walls = [{ rings: [inner, outer] }];
  const boreRing = o.bore > 0 ? boreOutline(o.bore, o.key) : null;
  const lift = (ring, zz) => ring.map((p) => [p[0], p[1], zz]);
  caps.push({ outer: outer, holes: boreRing ? [lift(boreRing, h)] : [], up: true }, { outer: inner, holes: boreRing ? [lift(boreRing, h * k)] : [], up: false });
  if (boreRing) walls.push({ rings: [lift(boreRing, h * k), lift(boreRing, h)], hole: true });
  return { caps, walls };
}

/** the model's frame for a gear: turned about its own axis by `phase`, moved to `at`, then its axis put on `axis` */
function frameFor(axis, at, tilt) {
  const base = tilt || ((p) => p);
  return (p) => {
    const q = base(p);
    const m = [q[0] + at[0], q[1] + at[1], q[2] + at[2]];
    if (axis === "Red") return [m[2], m[0], m[1]];
    if (axis === "Green") return [m[1], m[2], m[0]];
    return m;
  };
}

// ---- making gears -------------------------------------------------------------------------------------------------

/** The numbers a gear of this kind is made from, checked, with the notes to tell the person. Throws a plain message. */
function planGear(o) {
  const mn = o.mn;
  if (!(mn >= 0.0001 && mn <= 0.05)) throw new Error("The module must be between 0.1 and 50 mm (a diametral pitch between 0.5 and 254).");
  if (!Number.isInteger(o.z) || o.z < (o.type === "Rack" ? 1 : o.type === "Internal" ? 20 : MIN_TEETH) || o.z > MAX_TEETH) {
    throw new Error(o.type === "Rack" ? `A rack needs 1 to ${MAX_TEETH} teeth.` : o.type === "Internal" ? `A ring gear needs 20 to ${MAX_TEETH} teeth.` : `A gear needs ${MIN_TEETH} to ${MAX_TEETH} teeth.`);
  }
  if (!(o.alphaN >= 10 && o.alphaN <= 30)) throw new Error("The pressure angle must be between 10 and 30 degrees.");
  if (!(o.width > 0)) throw new Error("The width must be more than 0.");
  if (o.backlash < 0 || o.backlash > 0.5 * Math.PI * mn) throw new Error(`The backlash must be between 0 and ${mmText(0.5 * Math.PI * mn)} for this module.`);
  let shape;
  const helical = o.type === "Helical" || o.helix > 0;
  const common = { z: o.z, mn, alphaN: o.alphaN, beta: helical ? o.helix : 0, backlash: o.backlash, x: o.shift || 0, tipCut: o.tipCut || 0, fix: o.undercut };
  if (helical && !(o.helix > 0 && o.helix <= 45)) throw new Error("The helix angle must be between 0 and 45 degrees.");
  if (o.type === "Rack") shape = rackProfile({ ...common, back: o.rackBack });
  else if (o.type === "Internal") shape = internalGear(common);
  else if (o.type === "Bevel") shape = bevelShape(o, common);
  else shape = externalGear(common);
  const beta = shape.beta || 0;
  shape.beta = beta;
  return shape;
}

/** a bevel gear's cone: its virtual spur gear, on the back cone */
function bevelShape(o, common) {
  const z2 = o.mate;
  if (!Number.isInteger(z2) || z2 < MIN_TEETH || z2 > MAX_TEETH) throw new Error(`The gear it meshes with needs ${MIN_TEETH} to ${MAX_TEETH} teeth.`);
  const delta = Math.atan2(o.z, z2); // 90 degrees between the shafts
  const r = (common.mn * o.z) / 2;
  const L = r / Math.sin(delta);
  if (!(o.width > 0 && o.width <= L / 3 + 1e-9)) throw new Error(`A bevel gear this size can be at most ${mmText(L / 3)} wide (a third of its cone). Use a narrower width.`);
  const zv = o.z / Math.cos(delta);
  const g = externalGear({ ...common, z: zv, beta: 0 });
  const rv = g.r;
  g.kind = "bevel";
  g.z = o.z;
  g.delta = delta;
  g.rv = rv;
  g.r = r;
  g.zv = zv;
  g.pitchAngle = (2 * Math.PI) / zv;
  g.notes.push("Bevel teeth are drawn on the back cone (Tredgold's method): a good approximation for models and printing.");
  return g;
}

/** what a gear's table says, as rows */
function describe(shape, o, fmt) {
  const pitchDia = 2 * shape.r;
  const rows = [];
  rows.push(["Kind", o.type === "Internal" ? "Ring gear" : o.type]);
  rows.push(["Teeth", String(shape.z)]);
  rows.push(["Module", `${+(shape.mn * 1000).toFixed(3)} mm (${+(25.4 / (shape.mn * 1000)).toFixed(3)} teeth per inch)`]);
  rows.push(["Pressure angle", `${shape.alphaN > 0 ? +deg(shape.alphaN).toFixed(2) : o.alphaN} degrees`]);
  if (shape.kind !== "rack") {
    rows.push(["Pitch diameter", fmt(pitchDia)]);
    rows.push([shape.kind === "internal" ? "Inside (tip) diameter" : "Outside (tip) diameter", fmt(shape.tipDia)]);
    rows.push(["Root diameter", fmt(shape.rootDia)]);
    rows.push(["Base circle diameter", fmt(2 * shape.rb)]);
  } else {
    rows.push(["Pitch", fmt(shape.pitch)]);
    rows.push(["Length", fmt(shape.length)]);
    rows.push(["Tooth height", fmt(shape.ha + shape.hf)]);
  }
  if (shape.kind === "bevel") rows.push(["Cone angle", `${+deg(shape.delta).toFixed(2)} degrees (shafts at 90 degrees), ${+shape.zv.toFixed(1)} teeth on the virtual spur gear`]);
  rows.push(["Tooth thickness on the pitch circle", fmt(shape.s)]);
  if (shape.beta) rows.push(["Helix angle", `${+deg(shape.beta).toFixed(2)} degrees, ${o.herring ? "herringbone" : (o.hand || "Right").toLowerCase() + " hand"}`]);
  if (shape.x) rows.push(["Profile shift", `${+shape.x.toFixed(3)} modules`]);
  if (o.bore > 0) rows.push(["Bore", fmt(o.bore) + (o.key ? `, keyway ${mmText(o.key.b)} wide` : "")]);
  rows.push(["Width", fmt(o.width)]);
  return rows;
}

/** Make materials the gear uses, and paint it */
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

const runWith = (ctx) => async (cmd) => {
  const r = await ctx.run(cmd);
  if (!r || r.ok === false) throw new Error((r && r.error) || `${cmd.cmd} failed`);
  return r;
};

function gearName(shape, o) {
  const size = o.system === "Diametral pitch (teeth per inch)" ? `${+o.size.toFixed(3)} DP` : `m${+(shape.mn * 1000).toFixed(3)}`;
  const label = { Spur: "Spur gear", Helical: "Helical gear", Internal: "Ring gear", Rack: "Rack", Bevel: "Bevel gear" }[o.type] || "Gear";
  return `${label} ${shape.z}T ${size}`;
}

// ---- forms --------------------------------------------------------------------------------------------------------

const SYSTEMS = ["Module (mm)", "Diametral pitch (teeth per inch)"];

function sizeFields(sys, size) {
  return [
    { id: "system", label: "Size by", type: "choice", options: SYSTEMS, value: sys || SYSTEMS[0], section: "Teeth" },
    { id: "size", label: "Module or pitch", type: "number", value: size || 2, min: 0.1, max: 254, hint: "The module in mm, or the teeth per inch of pitch diameter. Module 2 or 12 DP are common." },
  ];
}

const pressureField = (v) => ({ id: "angle", label: "Pressure angle", type: "choice", options: ["20", "14.5", "25"], value: v || "20", hint: "20 degrees is the usual one" });

/**
 * the second form: the details that depend on what is being made. `w` says which: undercut, helix, rackBack, outer,
 * mate, key, hub (each true or false), pair (the second gear gets the opposite hand).
 */
function detailFields(d, w) {
  const f = [];
  f.push({ id: "backlash", label: "Backlash", type: "length", value: d.backlash, min: 0, max: 0.01, hint: "The play between teeth. A little (0.1 mm) keeps 3D prints and real gears from binding", section: "Fit" });
  if (w.undercut) f.push({ id: "undercut", label: "Too few teeth (undercut)", type: "choice", options: ["Shift the teeth to avoid it", "Allow it"], value: "Shift the teeth to avoid it" });
  if (w.helix) {
    f.push({ id: "helix", label: "Helix angle (degrees)", type: "number", value: d.helix, min: 1, max: 45, section: "Helix" });
    f.push({ id: "hand", label: "Hand", type: "choice", options: ["Right", "Left"], value: "Right", hint: w.pair ? "The second gear gets the opposite hand" : undefined });
    f.push({ id: "herring", label: "Herringbone (two helixes, one each way)", type: "check", value: false });
  }
  if (w.rackBack) f.push({ id: "rackBack", label: "Height below the roots", type: "length", value: 0, min: 0, max: 0.2, hint: "0 picks two modules" });
  if (w.outer) f.push({ id: "outer", label: "Outside diameter", type: "length", value: 0, min: 0, max: 5, hint: "0 picks one with a wall of three modules" });
  if (w.mate) f.push({ id: "mate", label: "Teeth of the gear it meshes with", type: "number", value: d.mate, min: 6, max: 300, hint: "Sets the cone angle. The shafts are at 90 degrees" });
  if (w.key) f.push({ id: "key", label: "Keyway (ISO 773)", type: "check", value: false, section: "Shaft" });
  if (w.hub) {
    f.push({ id: "hubSide", label: "Hub", type: "choice", options: ["None", "One side", "Both sides"], value: "None" });
    f.push({ id: "hubDia", label: "Hub diameter", type: "length", value: 0, min: 0, max: 1, hint: "0 picks one from the bore" });
    f.push({ id: "hubLen", label: "Hub length", type: "length", value: 0, min: 0, max: 1, hint: "0 picks half the width" });
  }
  f.push({ id: "finish", label: "Material", type: "choice", options: Object.keys(FINISHES), value: "Steel", section: "Look" });
  f.push({ id: "axis", label: "Axis along", type: "choice", options: AXES, value: AXES[0] });
  return f;
}

/** read the common answers (the first form) */
function readBasics(a) {
  const mn = moduleOf(a.system, a.size);
  return { system: a.system, size: a.size, mn, alphaN: parseFloat(a.angle), width: a.width };
}

// ---- commands -----------------------------------------------------------------------------------------------------

/** the hub's size from the answers and the gear: { dia, len, side } or null */
function hubFor(a, o, shape) {
  if (!a.hubSide || a.hubSide === "None") return null;
  const rf = shape.rf || shape.r - 1.25 * shape.mn;
  const dia = a.hubDia > 0 ? a.hubDia : Math.min(Math.max(o.bore * 1.8, o.bore + 4 * shape.mn), 1.6 * rf);
  const len = a.hubLen > 0 ? a.hubLen : o.width / 2;
  if (!(dia > o.bore + 0.0005)) throw new Error("The hub must be wider than the bore.");
  if (!(dia < 2 * rf - shape.mn)) throw new Error("The hub is too wide for the gear: it must stay inside the roots of the teeth.");
  return { dia, len, side: a.hubSide === "Both sides" ? "both" : "top" };
}

/** the bore, and its keyway, checked against a gear */
function boreFor(a, o, shape) {
  const bore = o.bore;
  if (!(bore >= 0)) throw new Error("The bore can't be negative.");
  let key = null;
  if (bore > 0 && a.key) {
    key = keywayFor(bore);
    if (!key) throw new Error("A keyway is standard for bores over 6 mm up to 110 mm. Pick a bore in that range, or leave the keyway off.");
  }
  const rf = shape.kind === "rack" || shape.kind === "internal" ? Infinity : shape.kind === "bevel" ? shape.r * 0.7 : shape.rf;
  const reach = bore / 2 + (key ? key.t2 : 0);
  const wall = Math.max(shape.mn * 1.2, 0.002);
  if (bore > 0 && !(reach < rf - wall)) throw new Error(`The bore${key ? " and its keyway are" : " is"} too big for a gear this size: it would cut through the roots. Use a smaller bore, or a bigger gear.`);
  return { bore, key };
}

/** build one gear from its answers: group id, shape */
async function buildOne(run, a, o, shape, T) {
  const spec = gearSolid({ ...o, hub: o.hub }, shape);
  return solid(run, o.name || gearName(shape, o), spec, T);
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

sketchcraft.command("gear", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const first = await askForm(ctx, {
    title: "Gear",
    text: "Spur, helical, ring, rack and bevel gears with a true involute tooth. Gears are solids you can print or cut.",
    ok: "More…",
    fields: [
      { id: "type", label: "Kind", type: "choice", options: TYPES, value: "Spur" },
      ...sizeFields(),
      { id: "teeth", label: "Teeth", type: "number", value: 20, min: 1, max: MAX_TEETH, hint: "For a rack, how many teeth long it is. A ring gear needs at least 20" },
      pressureField(),
      { id: "width", label: "Width", type: "length", value: 0.01, min: 0.0005, max: 1, section: "Size" },
      { id: "bore", label: "Shaft hole (bore)", type: "length", value: 0.008, min: 0, max: 1, hint: "0 for none. Not for a rack" },
    ],
  });
  if (!first) return;
  const type = first.type.startsWith("Internal") ? "Internal" : first.type;
  const d = { backlash: 0.0001, helix: 15, mate: 30 };
  const second = await askForm(ctx, {
    title: `${first.type}: details`,
    ok: "Make the gear",
    fields: detailFields(d, { undercut: type !== "Rack", helix: type === "Helical", rackBack: type === "Rack", outer: type === "Internal", mate: type === "Bevel", key: type !== "Rack" && type !== "Internal", hub: type === "Spur" || type === "Helical" }),
  });
  if (!second) return;
  try {
    await makeSingle(ctx, fmt, { ...first, type }, second);
  } catch (e) {
    ctx.toast("Couldn't make the gear: " + e.message);
  }
});

async function makeSingle(ctx, fmt, first, a) {
  const type = first.type;
  const b = readBasics(first);
  const o = {
    type, z: Math.round(first.teeth), mn: b.mn, alphaN: b.alphaN, width: b.width, system: b.system, size: b.size,
    bore: type === "Rack" ? 0 : first.bore, backlash: a.backlash, undercut: a.undercut === "Allow it" ? "allow" : "fix",
    helix: type === "Helical" ? a.helix : 0, hand: a.hand, herring: !!a.herring, rackBack: a.rackBack, outer: a.outer, mate: Math.round(a.mate || 30),
  };
  if (!Number.isFinite(first.teeth) || first.teeth !== Math.round(first.teeth)) throw new Error("Teeth must be a whole number.");
  const shape = planGear(o);
  if (type === "Internal") {
    const outer = o.outer > 0 ? o.outer : 2 * (shape.rf + 3 * shape.mn);
    if (!(outer > 2 * shape.rf + 2 * shape.mn)) throw new Error("The ring gear's outside is too small: it must be at least two modules thicker than the roots.");
    o.outer = outer;
  }
  const bk = type === "Rack" ? { bore: 0, key: null } : type === "Internal" ? { bore: 0, key: null } : boreFor(a, o, shape);
  o.bore = bk.bore;
  o.key = bk.key;
  o.hub = type === "Spur" || type === "Helical" ? hubFor(a, o, shape) : null;
  if (o.hub && o.bore <= 0) throw new Error("A hub needs a bore. Give the gear a shaft hole, or take the hub off.");
  const run = runWith(ctx);
  const T = frameFor(a.axis, [0, 0, type === "Bevel" ? -shape.r / Math.tan(shape.delta) : 0]); // a bevel gear's big end on the ground
  ctx.progress("Making the gear…");
  const id = await buildOne(run, a, o, shape, T);
  await paintKit(run, a.finish)([id]);
  ctx.select({ groups: [id] });
  ctx.show({
    title: gearName(shape, o),
    text: shape.notes.length ? shape.notes.join(" ") : "The gear is made, as one solid group.",
    table: { columns: ["", "Value"], rows: describe(shape, o, fmt) },
  });
  ctx.toast(`Made a ${gearName(shape, o).toLowerCase()}.`);
}

/** gear 1 and 2 of a pair: shapes, centre distance, and where each goes */
function planPair(p) {
  const kind = p.kind;
  const base = { mn: p.mn, alphaN: p.alphaN, width: p.width, system: p.system, size: p.size, backlash: p.backlash, undercut: p.undercut };
  if (kind === "Pinion and rack") {
    const g1 = planGear({ ...base, type: "Spur", z: p.z1, helix: 0 });
    const rack = planGear({ ...base, type: "Rack", z: p.z2, helix: 0, rackBack: p.rackBack });
    const a = g1.r + g1.x * g1.mn; // the rack's pitch line, from the pinion's axis
    return { kind, shapes: [g1, rack], a, ratio: Infinity };
  }
  const o1 = { ...base, type: kind === "Helical" ? "Helical" : "Spur", z: p.z1, helix: kind === "Helical" ? p.helix : 0, shift: p.shift1 };
  if (kind === "Bevel (90 degrees)") {
    // the virtual spur gears decide the shift; both must add up to nothing, since the cones fix the distance
    const d1 = Math.atan2(p.z1, p.z2);
    const v1 = externalGear({ z: p.z1 / Math.cos(d1), mn: p.mn, alphaN: p.alphaN, beta: 0, x: 0, backlash: 0, fix: "allow" });
    const v2 = externalGear({ z: p.z2 / Math.sin(d1), mn: p.mn, alphaN: p.alphaN, beta: 0, x: 0, backlash: 0, fix: "allow" });
    let x1 = 0;
    if (p.undercut !== "allow" && v1.xMin > 0.06 && -(v1.xMin + 0.005) >= v2.xMin) x1 = v1.xMin + 0.005;
    const g1 = planGear({ ...base, type: "Bevel", z: p.z1, mate: p.z2, shift: x1, undercut: "allow" });
    const g2 = planGear({ ...base, type: "Bevel", z: p.z2, mate: p.z1, shift: -x1, undercut: "allow" });
    if (x1 > 0) g1.notes.push(`The pinion's virtual gear has ${+v1.z.toFixed(1)} teeth, under the ${Math.round(v1.zMin)} needed to avoid undercut: its teeth are shifted outwards and the other gear's the other way.`);
    else if (v1.xMin > 0.06) g1.notes.push(`The pinion's virtual gear has ${+v1.z.toFixed(1)} teeth, under the ${Math.round(v1.zMin)} needed to avoid undercut: the roots are cut under.`);
    return { kind, shapes: [g1, g2], a: 0, ratio: p.z2 / p.z1 };
  }
  if (kind === "Pinion in a ring gear") {
    if (!(p.z2 - p.z1 >= 8)) throw new Error("The ring gear needs at least 8 more teeth than the pinion, or the teeth collide.");
    const pin = planGear({ ...o1, undercut: "allow", shift: 0 });
    const ring = planGear({ ...base, type: "Internal", z: p.z2, helix: kind === "Helical" ? p.helix : 0 });
    const a = ring.r - pin.r;
    return { kind, shapes: [pin, ring], a, ratio: p.z2 / p.z1 };
  }
  // two outside gears. A pinion that is too small is shifted, and the wheel shifted back, so the distance stays the same
  const probe1 = externalGear({ z: p.z1, mn: p.mn, alphaN: p.alphaN, beta: o1.helix, x: 0, backlash: 0, fix: "allow" });
  const probe2 = externalGear({ z: p.z2, mn: p.mn, alphaN: p.alphaN, beta: o1.helix, x: 0, backlash: 0, fix: "allow" });
  let x1 = 0;
  let x2 = 0;
  if (p.undercut !== "allow") {
    x1 = probe1.xMin > 0.06 ? probe1.xMin + 0.005 : 0;
    x2 = Math.max(-x1, probe2.xMin > 0.06 ? probe2.xMin + 0.005 : -1);
  }
  const mt = probe1.mt;
  const aT = probe1.alphaT;
  const invW = inv(aT) + (2 * (x1 + x2) * p.mn * Math.tan(aT)) / (mt * (p.z1 + p.z2));
  // the working pressure angle from invW (Newton)
  let w = aT;
  for (let i = 0; i < 40; i++) w -= (inv(w) - invW) / (Math.tan(w) * Math.tan(w) || 1e-9);
  const a = ((probe1.r + probe2.r) * Math.cos(aT)) / Math.cos(w);
  const y = (a - (probe1.r + probe2.r)) / p.mn;
  const tipCut = Math.max(0, x1 + x2 - y);
  const g1 = planGear({ ...o1, shift: x1, tipCut, undercut: "allow" });
  const g2 = planGear({ ...o1, type: kind === "Helical" ? "Helical" : "Spur", z: p.z2, shift: x2, tipCut, undercut: "allow" });
  if (x1 > 0 && probe1.xMin > 0.06) g1.notes.push(`The pinion has ${p.z1} teeth, under the ${Math.round(probe1.zMin)} a gear needs to avoid undercut: its teeth are shifted outwards (profile shift ${+x1.toFixed(2)}) and the other gear's the other way.`);
  if (p.undercut === "allow" && probe1.xMin > 0.06) g1.notes.push(`The pinion has ${p.z1} teeth, under the ${Math.round(probe1.zMin)} a gear needs to avoid undercut: its roots are cut under.`);
  if (tipCut > 0.01) g1.notes.push(`The tips were shortened by ${+tipCut.toFixed(3)} modules to leave room.`);
  return { kind, shapes: [g1, g2], a, ratio: p.z2 / p.z1, alphaW: w };
}

sketchcraft.command("gear-pair", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  const first = await askForm(ctx, {
    title: "Meshing pair",
    text: "Two gears at the right distance and turned so the teeth go between each other. The first one sits at the origin.",
    ok: "More…",
    fields: [
      { id: "kind", label: "Kind", type: "choice", options: PAIR_TYPES, value: "Spur" },
      ...sizeFields(),
      { id: "z1", label: "Teeth of the first gear (the pinion)", type: "number", value: 16, min: MIN_TEETH, max: MAX_TEETH, section: "Teeth" },
      { id: "z2", label: "Teeth of the second gear", type: "number", value: 40, min: 1, max: MAX_TEETH, hint: "For a rack, how many teeth long it is" },
      pressureField(),
      { id: "width", label: "Width", type: "length", value: 0.01, min: 0.0005, max: 1, section: "Size" },
      { id: "bore1", label: "Bore of the first gear", type: "length", value: 0.008, min: 0, max: 1, hint: "0 for none" },
      { id: "bore2", label: "Bore of the second gear", type: "length", value: 0.012, min: 0, max: 1, hint: "0 for none. Not for a rack" },
    ],
  });
  if (!first) return;
  const type = first.kind === "Helical" ? "Helical" : first.kind === "Pinion in a ring gear" ? "Internal" : first.kind === "Pinion and rack" ? "Rack" : first.kind.startsWith("Bevel") ? "Bevel" : "Spur";
  const second = await askForm(ctx, {
    title: `${first.kind}: details`,
    ok: "Make the pair",
    fields: detailFields({ backlash: 0.0001, helix: 15 }, { undercut: true, helix: first.kind === "Helical", rackBack: first.kind === "Pinion and rack", key: true, hub: !first.kind.startsWith("Bevel"), pair: true }),
  });
  if (!second) return;
  try {
    await makePair(ctx, fmt, first, second);
  } catch (e) {
    ctx.toast("Couldn't make the pair: " + e.message);
  }
});

async function makePair(ctx, fmt, first, a) {
  const kind = first.kind;
  const b = readBasics(first);
  const z1 = Math.round(first.z1);
  const z2 = Math.round(first.z2);
  if (first.z1 !== z1 || first.z2 !== z2) throw new Error("Teeth must be whole numbers.");
  const helical = kind === "Helical";
  const plan = planPair({
    kind, mn: b.mn, alphaN: b.alphaN, width: b.width, system: b.system, size: b.size, z1, z2, backlash: a.backlash,
    undercut: a.undercut === "Allow it" ? "allow" : "fix", helix: helical ? a.helix : 0, rackBack: a.rackBack,
  });
  const [s1, s2] = plan.shapes;
  const isRack = kind === "Pinion and rack";
  const isRing = kind === "Pinion in a ring gear";
  const isBevel = kind.startsWith("Bevel");
  const common = { width: b.width, system: b.system, size: b.size, backlash: a.backlash, herring: !!a.herring, helix: helical ? a.helix : 0 };
  const o1 = { ...common, type: helical ? "Helical" : isBevel ? "Bevel" : "Spur", z: z1, mn: b.mn, alphaN: b.alphaN, bore: first.bore1, hand: a.hand || "Right", mate: z2 };
  const o2 = { ...common, type: isRack ? "Rack" : isRing ? "Internal" : isBevel ? "Bevel" : helical ? "Helical" : "Spur", z: z2, mn: b.mn, alphaN: b.alphaN, bore: isRack || isRing ? 0 : first.bore2, hand: (a.hand || "Right") === "Right" ? (isRing ? "Right" : "Left") : isRing ? "Left" : "Right", mate: z1 };
  const k1 = boreFor(a, o1, s1);
  o1.bore = k1.bore;
  o1.key = k1.key;
  o1.hub = null;
  if (!isRack && !isRing) {
    const k2 = boreFor(a, o2, s2);
    o2.bore = k2.bore;
    o2.key = k2.key;
  }
  const hub = (o, s) => (a.hubSide && a.hubSide !== "None" && o.bore > 0 && !isBevel ? hubFor(a, o, s) : null);
  o1.hub = hub(o1, s1);
  o2.hub = isRack || isRing ? null : hub(o2, s2);
  if (isRing) o2.outer = 2 * (s2.rf + 3 * s2.mn);
  // phase: the pinion's tooth space at +x faces the second gear, whose tooth goes into it
  let at2 = [plan.a, 0, 0];
  o1.phase = 0;
  o2.phase = 0;
  let tilt2 = (p) => p;
  if (isRack) {
    // the pinion's space points down at the rack's tooth; the rack's pitch line is plan.a below the axis
    o1.phase = -Math.PI / 2;
    at2 = [0, -plan.a, 0];
  } else if (isRing) {
    o1.phase = -s1.pitchAngle / 2; // a tooth centred at +x
    at2 = [0, 0, 0];
    o1.at = [plan.a, 0, 0];
  } else if (isBevel) {
    o2.phase = Math.PI / z2; // a tooth, not a space, on the line the two cones touch along
    tilt2 = (p) => [p[2], -p[1], p[0]];
    at2 = [0, 0, 0];
  } else {
    o2.phase = Math.PI - Math.PI / z2;
    at2 = [plan.a, 0, 0];
  }
  const run = runWith(ctx);
  const T = (at, tilt) => frameFor(a.axis, at, tilt);
  ctx.progress("Making the pair…");
  const label = isRack ? `Rack and pinion ${z1}T + ${z2}T` : `${kind.startsWith("Bevel") ? "Bevel" : isRing ? "Ring" : helical ? "Helical" : "Spur"} gear pair ${z1}:${z2}`;
  const outer = await run({ cmd: "begin_group", name: label });
  let ids;
  try {
    const g1 = await buildOne(run, a, { ...o1, name: gearName(s1, o1) }, s1, T(o1.at || [0, 0, 0]));
    const g2 = await buildOne(run, a, { ...o2, name: gearName(s2, o2) }, s2, isBevel ? T(at2, tilt2) : T(at2));
    ids = [g1, g2];
  } catch (e) {
    await run({ cmd: "end_group" }).catch(() => {});
    await run({ cmd: "delete", ids: [outer.group] }).catch(() => {});
    throw e;
  }
  await run({ cmd: "end_group" });
  await paintKit(run, a.finish)(ids);
  ctx.select({ groups: [outer.group] });
  const rows = [
    ["Kind", kind],
    ["Teeth", isRack ? `${z1} and a rack of ${z2}` : `${z1} and ${z2}`],
    ["Module", `${+(b.mn * 1000).toFixed(3)} mm (${+(25.4 / (b.mn * 1000)).toFixed(3)} teeth per inch)`],
    ["Ratio", isRack ? `${fmt(Math.PI * s2.mt)} of rack per turn is ${fmt(Math.PI * 2 * s1.r)}` : `${+(z2 / z1).toFixed(3)} : 1`],
  ];
  if (isBevel) rows.push(["Cone angles", `${+deg(s1.delta).toFixed(2)} and ${+deg(s2.delta).toFixed(2)} degrees`]);
  if (!isBevel) rows.push([isRack ? "Pinion axis to the rack's pitch line" : "Centre distance", fmt(plan.a)]);
  if (!isRack) {
    rows.push(["Pitch diameters", `${fmt(2 * s1.r)} and ${fmt(2 * s2.r)}`]);
    rows.push(["Tip diameters", `${fmt(s1.tipDia)} and ${fmt(s2.tipDia)}`]);
  } else {
    rows.push(["Pinion pitch diameter", fmt(2 * s1.r)]);
  }
  if (!isRack && !isBevel && !isRing) {
    const rb1 = s1.rb;
    const rb2 = s2.rb;
    const eps = (Math.sqrt(s1.ra * s1.ra - rb1 * rb1) + Math.sqrt(s2.ra * s2.ra - rb2 * rb2) - plan.a * Math.sin(plan.alphaW)) / (Math.PI * s1.mt * Math.cos(s1.alphaT));
    rows.push(["Contact ratio", `${+eps.toFixed(2)}${eps < 1.2 ? " (low: the load is carried by one tooth at a time)" : ""}`]);
  }
  rows.push(["Backlash", fmt(a.backlash)]);
  rows.push(["Width", fmt(b.width)]);
  const notes = [...s1.notes, ...s2.notes];
  ctx.show({ title: label, text: notes.length ? [...new Set(notes)].join(" ") : "Both gears are made as solid groups inside one group.", table: { columns: ["", "Value"], rows } });
  ctx.toast(`Made a ${label.toLowerCase()}.`);
}

// "Gears: sample pair": a 16 and a 40 tooth pair of helical gears with a keyed bore, to look at.
sketchcraft.command("gear-sample", async (ctx) => {
  const fmt = lengthFormatter(ctx.units);
  try {
    await makePair(
      ctx,
      fmt,
      { kind: "Helical", system: SYSTEMS[0], size: 2, z1: 16, z2: 40, angle: "20", width: 0.016, bore1: 0.008, bore2: 0.012 },
      { backlash: 0.0001, undercut: "Shift the teeth to avoid it", helix: 20, hand: "Right", herring: false, key: true, hubSide: "One side", hubDia: 0, hubLen: 0, finish: "Steel", axis: AXES[0] },
    );
  } catch (e) {
    ctx.toast("Couldn't make the sample: " + e.message);
  }
});
