import { describe, expect, it } from "vitest";
import { BOARD_H, BOARD_W, cleanPenColor, cleanPoints, cleanWidth, ERASE_REACH, LOCAL_OWNER, MAX_POINTS_PER_STROKE, MAX_STROKES, MAX_STROKES_PER_OWNER, MAX_TOTAL_POINTS, MAX_WIDTH, newStrokeId, onBoard, PadStore, strokeKey, touches, toBoard, worthKeeping, type Stroke } from "../src/scratchpad/model";
import { decodeFile, encodeFile, FILE_MAX_CHARS, FILE_VERSION, isNewerFile, MAX_IDS_PER_MESSAGE, packPad, PAD_CHUNK_CHARS, PAD_MAX_CHUNKS, PadAssembler, parseEraseMsg, parsePadChunk, parseStrokeMsg, parseWipeMsg, POINTS_PER_MESSAGE, thin, unpackPad } from "../src/scratchpad/messages";
import { MSG_BURST, MSG_REFILL_MS, PAD_FLUSH_MS, Scratchpad, STROKE_BURST, STROKE_REFILL_MS, type PadLink, type PadOut } from "../src/scratchpad/pad";
import { strokePath, svgOf } from "../src/scratchpad/draw";
import { newUlid } from "../src/group/wire";
import { KeepTracker } from "../src/scratchpad/keep";

const ME = newUlid();
const ANA = newUlid();
const BEN = newUlid();
const line = (n: number, step = 3): number[] => Array.from({ length: n * 2 }, (_, i) => (i % 2 ? 50 + (i % 40) : 10 + Math.floor(i / 2) * step));
const stroke = (owner: string, id = newStrokeId(), pts = [10, 10, 20, 20], over: Partial<Stroke> = {}): Stroke => ({ id, owner, color: "ink", width: 4, pts, ...over });

describe("stroke checks", () => {
  it("keeps whole numbers inside the board and nothing else", () => {
    expect(cleanPoints([0, 0, BOARD_W, BOARD_H])).toEqual([0, 0, BOARD_W, BOARD_H]);
    expect(cleanPoints([1.4, 2.6])).toEqual([1, 3]);
    for (const bad of [[NaN, 1], [1, Infinity], [-1, 1], [BOARD_W + 1, 0], [0, BOARD_H + 1], [1], [1, 2, 3], ["1", 2], [null, 1], [{}, 1], "12", null, undefined, 5]) expect(cleanPoints(bad as never)).toBeNull();
    // x and y have their own ranges
    expect(cleanPoints([BOARD_W + 1, 0])).toBeNull();
    expect(cleanPoints(new Array((MAX_POINTS_PER_STROKE + 1) * 2).fill(1))).toBeNull();
    expect(cleanPoints(new Array(MAX_POINTS_PER_STROKE * 2).fill(1))?.length).toBe(MAX_POINTS_PER_STROKE * 2);
  });
  it("accepts a pen colour's name or #RRGGBB, never anything that would end up in a style", () => {
    expect(cleanPenColor("ink")).toBe("ink");
    expect(cleanPenColor("#3d8aff")).toBe("#3D8AFF");
    for (const bad of ["red; background:url(x)", "#12", "#GGGGGG", "rgb(1,2,3)", "", 5, null, { x: 1 }, "ink ", "INK"]) expect(cleanPenColor(bad)).toBeNull();
  });
  it("takes widths that are whole and in range", () => {
    expect(cleanWidth(1)).toBe(1);
    expect(cleanWidth(MAX_WIDTH)).toBe(MAX_WIDTH);
    for (const bad of [0, MAX_WIDTH + 1, 2.5, NaN, Infinity, "3", null]) expect(cleanWidth(bad)).toBeNull();
  });
  it("makes ids that pass its own check", () => {
    const id = newStrokeId();
    expect(id).toMatch(/^[0-9a-z]{10}$/);
    expect(newStrokeId()).not.toBe(id);
  });
  it("knows what is on the sheet, and keeps a stroke that runs off it on the edge", () => {
    expect(onBoard(0, 0)).toBe(true);
    expect(onBoard(BOARD_W + 1, 5)).toBe(false);
    expect(toBoard(-50, BOARD_H + 50)).toEqual([0, BOARD_H]);
    expect(worthKeeping([10, 10], 11, 10)).toBe(false);
    expect(worthKeeping([10, 10], 14, 10)).toBe(true);
  });
  it("finds a stroke under the eraser", () => {
    const s = stroke(ME, "aaaaaa", [100, 100, 200, 100]);
    expect(touches(s, 150, 100 + ERASE_REACH)).toBe(true);
    expect(touches(s, 150, 100 + ERASE_REACH + s.width)).toBe(false);
    expect(touches(stroke(ME, "bbbbbb", [50, 50]), 52, 50)).toBe(true);
  });
});

describe("the pad's strokes", () => {
  it("adds, grows and ends a stroke, and refuses what is not one", () => {
    const store = new PadStore();
    expect(store.begin(stroke(ME, "aaaaaa", [1, 1]))).toBe(true);
    expect(store.extend(ME, "aaaaaa", [5, 5, 9, 9])).toBe(true);
    expect(store.strokes()[0].pts).toEqual([1, 1, 5, 5, 9, 9]);
    expect(store.isDrawing(ME)).toBe(true);
    store.end(ME, "aaaaaa");
    expect(store.isDrawing(ME)).toBe(false);
    expect(store.extend(ME, "aaaaaa", [1, 1])).toBe(false);
    // the same id twice is one stroke
    expect(store.begin(stroke(ME, "aaaaaa", [3, 3]))).toBe(false);
    for (const bad of [stroke(ME, "x", [1, 1]), stroke("not-an-owner", "bbbbbb", [1, 1]), stroke(ME, "bbbbbb", []), stroke(ME, "bbbbbb", [1, 1], { color: "javascript:1" }), stroke(ME, "bbbbbb", [1, 1], { width: 999 }), stroke(ME, "BBBBBB", [1, 1])]) expect(store.begin(bad)).toBe(false);
    expect(store.strokes()).toHaveLength(1);
  });
  it("lets one stroke have only so many points, a point at a time or in a flood", () => {
    const store = new PadStore();
    store.begin(stroke(ME, "aaaaaa", [1, 1]));
    for (let i = 0; i < 10; i++) store.extend(ME, "aaaaaa", line(100).slice(0, 200));
    expect(store.strokes()[0].pts.length / 2).toBe(MAX_POINTS_PER_STROKE);
    expect(store.extend(ME, "aaaaaa", [1, 1])).toBe(false);
  });
  it("keeps a person to their share: the oldest of whoever has the most goes first", () => {
    const store = new PadStore();
    for (let i = 0; i < MAX_STROKES_PER_OWNER + 20; i++) store.begin(stroke(ANA, newStrokeId(), [i % 900, 5]));
    expect(store.strokes().filter((s) => s.owner === ANA)).toHaveLength(MAX_STROKES_PER_OWNER);
    // the newest are the ones kept
    expect(store.strokes().at(-1)!.pts[0]).toBe((MAX_STROKES_PER_OWNER + 19) % 900);
  });
  it("never lets hostile people push an honest one off the pad", () => {
    const store = new PadStore();
    for (let i = 0; i < 20; i++) store.begin(stroke(ANA, newStrokeId(), [i, 5]));
    const crowd = Array.from({ length: 5 }, () => newUlid());
    for (const who of crowd) for (let i = 0; i < MAX_STROKES_PER_OWNER * 2; i++) store.begin(stroke(who, newStrokeId(), [i % 900, 6]));
    expect(store.strokes()).toHaveLength(MAX_STROKES);
    expect(store.strokes().filter((s) => s.owner === ANA)).toHaveLength(20);
    for (const who of crowd) expect(store.strokes().filter((s) => s.owner === who).length).toBeLessThanOrEqual(MAX_STROKES_PER_OWNER);
  });
  it("caps the points in the whole pad", () => {
    const store = new PadStore();
    for (let i = 0; i < MAX_STROKES; i++) store.begin(stroke(i % 2 ? ANA : BEN, newStrokeId(), line(MAX_POINTS_PER_STROKE)));
    expect(store.totalPoints).toBeLessThanOrEqual(MAX_TOTAL_POINTS);
    expect(store.strokes().length).toBeLessThan(MAX_STROKES);
  });
  it("erases a person's own strokes, all or by id; the host's wipe names owner and id", () => {
    const store = new PadStore();
    const a1 = stroke(ANA, "aaaaaa"), a2 = stroke(ANA, "bbbbbb"), b1 = stroke(BEN, "aaaaaa");
    [a1, a2, b1].forEach((s) => store.begin(s));
    expect(store.eraseOwn(ANA, ["aaaaaa"])).toBe(1);
    // an id of Ana's is not Ben's, though it is the same text
    expect(store.strokes().map(strokeKey)).toEqual([strokeKey(a2), strokeKey(b1)]);
    expect(store.eraseOwn(ANA)).toBe(1);
    expect(store.strokes().map(strokeKey)).toEqual([strokeKey(b1)]);
    expect(store.eraseOwn(ME, ["aaaaaa"])).toBe(0);
    store.begin(a1);
    expect(store.wipe(["aaaaaa"])).toBe(0);
    expect(store.wipe([strokeKey(a1)])).toBe(1);
    expect(store.wipe()).toBe(1);
    expect(store.strokes()).toEqual([]);
  });
  it("replaces the whole pad, leaving out what does not pass", () => {
    const store = new PadStore();
    store.begin(stroke(ME));
    store.replaceAll([stroke(ANA, "aaaaaa"), stroke(ANA, "aaaaaa"), { ...stroke(BEN, "cccccc"), pts: [NaN, 1] }, { ...stroke(BEN, "dddddd"), color: "x" }, stroke(BEN, "eeeeee")]);
    expect(store.strokes().map(strokeKey)).toEqual([strokeKey(stroke(ANA, "aaaaaa")), strokeKey(stroke(BEN, "eeeeee"))]);
  });
  it("hands one person's strokes to another and finds their last", () => {
    const store = new PadStore();
    store.begin(stroke(LOCAL_OWNER, "aaaaaa"));
    store.end(LOCAL_OWNER, "aaaaaa");
    store.begin(stroke(LOCAL_OWNER, "bbbbbb"));
    expect(store.lastOf(LOCAL_OWNER)?.id).toBe("aaaaaa");
    store.reown(LOCAL_OWNER, ME);
    expect(store.strokes().every((s) => s.owner === ME)).toBe(true);
    expect(store.isDrawing(ME)).toBe(true);
  });
  it("tells watchers when it changes", () => {
    const store = new PadStore();
    let n = 0;
    const off = store.subscribe(() => n++);
    store.begin(stroke(ME));
    expect(n).toBe(1);
    off();
    store.wipe();
    expect(n).toBe(1);
    expect(store.version).toBe(2);
  });
});

describe("the room's messages, from anyone", () => {
  const ok = { id: "abcdef12", i: 0, w: 5, p: [1, 2, 3, 4] };
  it("reads a stroke message and cuts nothing it did not check", () => {
    expect(parseStrokeMsg(ok)).toEqual({ kind: "stroke", id: "abcdef12", i: 0, w: 5, pts: [1, 2, 3, 4], end: false });
    expect(parseStrokeMsg({ id: "abcdef12", i: 3, p: [], end: true })).toEqual({ kind: "stroke", id: "abcdef12", i: 3, w: null, pts: [], end: true });
  });
  it("drops a stroke message with any bad field", () => {
    const bad: Record<string, unknown>[] = [
      { ...ok, id: "<script>" },
      { ...ok, id: 5 },
      { ...ok, i: -1 },
      { ...ok, i: 1.5 },
      { ...ok, i: MAX_POINTS_PER_STROKE + 1 },
      { ...ok, w: 0 },
      { ...ok, w: "5" },
      { ...ok, w: undefined },
      { ...ok, p: [] },
      { ...ok, p: [NaN, 1] },
      { ...ok, p: [Infinity, 1] },
      { ...ok, p: [1, BOARD_H + 1] },
      { ...ok, p: [1] },
      { ...ok, p: new Array((POINTS_PER_MESSAGE + 1) * 2).fill(3) },
      { ...ok, p: "1,2,3,4" },
      { ...ok, p: { length: 4 } },
    ];
    for (const m of bad) expect(parseStrokeMsg(m), JSON.stringify(m).slice(0, 80)).toBeNull();
  });
  it("reads erase: ids, or none for all of the sender's own", () => {
    expect(parseEraseMsg({})).toEqual({ kind: "erase", ids: null });
    expect(parseEraseMsg({ ids: ["abcdef", "ghijkl"] })).toEqual({ kind: "erase", ids: ["abcdef", "ghijkl"] });
    for (const bad of [{ ids: "abcdef" }, { ids: [1] }, { ids: ["<b>"] }, { ids: new Array(MAX_IDS_PER_MESSAGE + 1).fill("abcdef") }, { ids: [{}] }, { ids: null }]) expect(parseEraseMsg(bad)).toBeNull();
  });
  it("reads wipe by owner:id and refuses other shapes", () => {
    expect(parseWipeMsg({})).toEqual({ kind: "wipe", ids: null });
    expect(parseWipeMsg({ ids: [`${ANA}:abcdef`, `${LOCAL_OWNER}:abcdef`] })?.kind).toBe("wipe");
    for (const bad of [{ ids: ["abcdef"] }, { ids: [`${ANA}:`] }, { ids: [`x:abcdef`] }, { ids: [`${ANA}:A B`] }, { ids: 7 }]) expect(parseWipeMsg(bad)).toBeNull();
  });
  it("reads a piece of the pad and refuses a wrong one", () => {
    const piece = { to: ANA, sid: "abcd1234", i: 0, n: 2, data: "{}" };
    expect(parsePadChunk(piece)?.kind).toBe("pad");
    for (const bad of [{ ...piece, to: "x" }, { ...piece, sid: "AB" }, { ...piece, i: 2 }, { ...piece, n: 0 }, { ...piece, n: PAD_MAX_CHUNKS + 1 }, { ...piece, data: 5 }, { ...piece, data: "x".repeat(PAD_CHUNK_CHARS + 1) }]) expect(parsePadChunk(bad)).toBeNull();
  });
});

describe("the whole pad for a joiner", () => {
  it("goes out in pieces and comes back the same", () => {
    const strokes = [stroke(ANA, "aaaaaa", line(300), { color: "#E84545" }), stroke(BEN, "bbbbbb", [5, 5, 6, 6], { width: 12 })];
    const pieces = packPad(strokes);
    const asm = new PadAssembler();
    let text: string | null = null;
    pieces.forEach((data, i) => (text = asm.accept({ sid: "abcd", i, n: pieces.length, data })));
    expect(unpackPad(text!)).toEqual(strokes);
  });
  it("is cut into pieces of a size one message takes", () => {
    const big = Array.from({ length: 60 }, (_, i) => stroke(i % 2 ? ANA : BEN, newStrokeId(), line(MAX_POINTS_PER_STROKE)));
    const pieces = packPad(big);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.length).toBeLessThanOrEqual(PAD_MAX_CHUNKS);
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(PAD_CHUNK_CHARS);
  });
  it("refuses damaged and hostile text", () => {
    expect(unpackPad("not json")).toBeNull();
    expect(unpackPad("[]")).toBeNull();
    expect(unpackPad(JSON.stringify({ v: 2, strokes: [] }))).toBeNull();
    expect(unpackPad("x".repeat(PAD_CHUNK_CHARS * PAD_MAX_CHUNKS + 1))).toBeNull();
    // strokes with a bad number, colour, width or owner are left out; the good one stays
    const text = JSON.stringify({
      v: 1,
      strokes: [
        { id: "aaaaaa", o: ANA, c: "ink", w: 4, p: [1, 1] },
        { id: "bbbbbb", o: ANA, c: "ink", w: 4, p: [-5, 1] },
        { id: "cccccc", o: ANA, c: "url(x)", w: 4, p: [1, 1] },
        { id: "dddddd", o: ANA, c: "ink", w: 400, p: [1, 1] },
        { id: "eeeeee", o: "someone", c: "ink", w: 4, p: [1, 1] },
        { id: "ffffff", o: LOCAL_OWNER, c: "ink", w: 4, p: [1, 1] },
        { id: "<img>", o: ANA, c: "ink", w: 4, p: [1, 1] },
        "text",
        null,
      ],
    });
    expect(unpackPad(text)?.map((s) => s.id)).toEqual(["aaaaaa"]);
  });
  it("never holds more strokes or points than the pad allows", () => {
    const many = Array.from({ length: MAX_STROKES + 50 }, (_, i) => ({ id: `s${String(i).padStart(5, "0")}`, o: ANA, c: "ink", w: 3, p: [1, 1, 2, 2] }));
    expect(unpackPad(JSON.stringify({ v: 1, strokes: many }))!.length).toBeLessThanOrEqual(MAX_STROKES);
    const heavy = Array.from({ length: 110 }, (_, i) => ({ id: `h${String(i).padStart(5, "0")}`, o: BEN, c: "ink", w: 3, p: new Array(MAX_POINTS_PER_STROKE * 2).fill(1) }));
    const got = unpackPad(JSON.stringify({ v: 1, strokes: heavy }));
    expect(got!.reduce((n, s) => n + s.pts.length / 2, 0)).toBeLessThanOrEqual(MAX_TOTAL_POINTS);
    expect(got!.length).toBe(MAX_TOTAL_POINTS / MAX_POINTS_PER_STROKE);
  });
  it("starts again when a new pad starts to arrive", () => {
    const asm = new PadAssembler();
    expect(asm.accept({ sid: "aaaa", i: 0, n: 2, data: "A" })).toBeNull();
    expect(asm.accept({ sid: "bbbb", i: 1, n: 2, data: "Z" })).toBeNull();
    expect(asm.accept({ sid: "bbbb", i: 0, n: 2, data: "Y" })).toBe("YZ");
  });
});

describe("sketches kept with the model", () => {
  const mine = [stroke(LOCAL_OWNER, "aaaaaa", line(50), { color: "accent", width: 10 }), stroke(LOCAL_OWNER, "bbbbbb", [9, 9, 99, 99])];
  it("round-trips, versioned, and comes back as the pad's own", () => {
    const text = encodeFile(mine)!;
    expect(JSON.parse(text).v).toBe(FILE_VERSION);
    const back = decodeFile(text)!;
    expect(back.map((s) => [s.color, s.width, s.pts, s.owner])).toEqual(mine.map((s) => [s.color, s.width, s.pts, LOCAL_OWNER]));
  });
  it("holds nothing when there is nothing to keep (which clears the model's note)", () => {
    expect(encodeFile([])).toBe("");
  });
  it("fits what the model keeps by thinning the points, and says so when it cannot", () => {
    const wavy = Array.from({ length: 100 }, (_, k) => stroke(LOCAL_OWNER, `w${String(k).padStart(5, "0")}`, Array.from({ length: MAX_POINTS_PER_STROKE * 2 }, (_, i) => (i % 2 ? 300 + Math.round(Math.sin(i / 7) * 100) : Math.min(BOARD_W, 5 + Math.floor(i / 2) * 2)))));
    const text = encodeFile(wavy);
    expect(text).not.toBeNull();
    expect(text!.length).toBeLessThanOrEqual(FILE_MAX_CHARS);
    expect(decodeFile(text!)!.length).toBe(100);
    // noise that cannot be thinned away does not fit
    const noise = Array.from({ length: 100 }, (_, k) => stroke(LOCAL_OWNER, `n${String(k).padStart(5, "0")}`, Array.from({ length: MAX_POINTS_PER_STROKE * 2 }, (_, i) => (i % 2 ? (i * 7919) % BOARD_H : (i * 104729) % BOARD_W))));
    expect(encodeFile(noise)).toBeNull();
  });
  it("thinning keeps the ends and the shape", () => {
    const pts = [0, 0, 50, 1, 100, 0, 150, 100, 200, 200];
    const thinned = thin(pts, 5);
    expect([thinned[0], thinned[1], thinned.at(-2), thinned.at(-1)]).toEqual([0, 0, 200, 200]);
    expect(thinned.length).toBeLessThan(pts.length);
    expect(thin([1, 1, 2, 2], 100)).toEqual([1, 1, 2, 2]);
  });
  it("reads an older file (no note at all) as no sketches, and ignores damage and strange versions", () => {
    expect(decodeFile("")).toBeNull();
    expect(decodeFile("{")).toBeNull();
    expect(decodeFile(JSON.stringify({ v: 99, strokes: [] }))).toBeNull();
    expect(decodeFile("x".repeat(FILE_MAX_CHARS + 1))).toBeNull();
    expect(decodeFile(JSON.stringify({ v: 1, strokes: [{ c: "ink", w: 4, p: [NaN, 1] }, { c: "ink", w: 4, p: [1, 1] }, 5] }))!).toHaveLength(1);
    expect(decodeFile(JSON.stringify({ v: 1, strokes: "nope" }))).toEqual([]);
  });
  it("knows a note from a newer version, so it is never written over", () => {
    expect(isNewerFile(JSON.stringify({ v: FILE_VERSION + 1, strokes: [] }))).toBe(true);
    expect(isNewerFile(JSON.stringify({ v: FILE_VERSION }))).toBe(false);
    expect(isNewerFile("junk")).toBe(false);
  });
});

/** a pad linked to a made-up room: what it sends is collected */
function linked(self: string, host: boolean, colors: Record<string, string> = {}): { pad: Scratchpad; sent: PadOut[] } {
  const sent: PadOut[] = [];
  let clock = 0;
  const pad = new Scratchpad(() => clock);
  const link: PadLink = { self, host, colorOf: (id) => colors[id], send: (m) => void sent.push(m) };
  pad.attach(link);
  return { pad, sent };
}
const COLORS = { [ME]: "#3D8AFF", [ANA]: "#FF8A3D", [BEN]: "#2EB872" };

describe("drawing on the pad", () => {
  it("works alone: draw, undo, erase, clear everything", () => {
    const pad = new Scratchpad();
    pad.color = "red";
    pad.begin(10, 10);
    pad.move(60, 60);
    pad.move(61, 61);
    pad.end();
    expect(pad.store.strokes()).toHaveLength(1);
    expect(pad.store.strokes()[0]).toMatchObject({ owner: LOCAL_OWNER, color: "red" });
    // a point nearer than a step is not a new point
    expect(pad.store.strokes()[0].pts).toEqual([10, 10, 60, 60]);
    pad.begin(200, 200);
    pad.end();
    expect(pad.undo()).toBe(true);
    expect(pad.store.strokes()).toHaveLength(1);
    expect(pad.erase(pad.strokeAt(30, 30)!)).toBe(true);
    pad.begin(1, 1);
    pad.begin(500, 500);
    pad.clear(false);
    expect(pad.store.strokes()).toEqual([]);
  });
  it("sends a stroke as small messages: the first with the width, the last saying it is the end", () => {
    const { pad, sent } = linked(ME, false, COLORS);
    pad.width = 10;
    pad.begin(0, 0);
    for (let i = 1; i <= 100; i++) pad.move(i * 5, i * 4);
    pad.flush(10_000);
    pad.end();
    const values = sent.map((m) => m.value as { id: string; i: number; p: number[]; w?: number; end?: boolean });
    expect(sent.every((m) => m.prop === "stroke")).toBe(true);
    expect(values[0]).toMatchObject({ i: 0, w: 10 });
    expect(values.slice(1).every((v) => v.w === undefined)).toBe(true);
    expect(values.map((v) => v.i)).toEqual(values.map((_, k) => k));
    expect(values.every((v) => v.p.length / 2 <= POINTS_PER_MESSAGE)).toBe(true);
    expect(values.at(-1)!.end).toBe(true);
    expect(values.filter((v) => v.end)).toHaveLength(1);
    expect(values.flatMap((v) => v.p)).toEqual(pad.store.strokes()[0].pts);
    // every message passes what the others will check
    for (const v of values) expect(parseStrokeMsg(v), JSON.stringify(v).slice(0, 60)).not.toBeNull();
  });
  it("sends no more often than its beat, but the end at once", () => {
    const { pad, sent } = linked(ME, false, COLORS);
    pad.begin(0, 0);
    const first = sent.length;
    pad.move(50, 50);
    pad.flush(1);
    expect(sent.length).toBe(first);
    pad.flush(PAD_FLUSH_MS * 2);
    expect(sent.length).toBe(first + 1);
    pad.end();
    expect((sent.at(-1)!.value as { end?: boolean }).end).toBe(true);
  });
  it("draws in its room colour, and a guest clears only its own strokes", () => {
    const { pad, sent } = linked(ME, false, COLORS);
    pad.color = "red";
    expect(pad.penColor).toBe("#3D8AFF");
    pad.begin(5, 5);
    pad.end();
    expect(pad.store.strokes()[0].color).toBe("#3D8AFF");
    pad.receive(ANA, { kind: "stroke", id: "aaaaaa", i: 0, w: 4, pts: [9, 9], end: true }, 0);
    expect(pad.store.strokes()).toHaveLength(2);
    sent.length = 0;
    pad.clear(true);
    expect(sent).toEqual([{ prop: "erase", value: {} }]);
    expect(pad.store.strokes().map((s) => s.owner)).toEqual([ANA]);
  });
  it("lets the host clear everyone's, as a wipe the session signs; and take out another's stroke", () => {
    const { pad, sent } = linked(ME, true, COLORS);
    pad.receive(ANA, { kind: "stroke", id: "aaaaaa", i: 0, w: 4, pts: [9, 9], end: true }, 0);
    pad.begin(5, 5);
    pad.end();
    expect(pad.canErase(pad.store.strokes()[0])).toBe(true);
    sent.length = 0;
    pad.erase(pad.store.strokes()[0]);
    expect(sent).toEqual([{ prop: "wipe", value: { ids: [`${ANA}:aaaaaa`] } }]);
    pad.clear(true);
    expect(sent.at(-1)).toEqual({ prop: "wipe", value: {} });
    expect(pad.store.strokes()).toEqual([]);
  });
  it("lets a guest erase only what is its own", () => {
    const { pad, sent } = linked(ME, false, COLORS);
    pad.receive(ANA, { kind: "stroke", id: "aaaaaa", i: 0, w: 4, pts: [9, 9], end: true }, 0);
    const theirs = pad.store.strokes()[0];
    expect(pad.canErase(theirs)).toBe(false);
    expect(pad.erase(theirs)).toBe(false);
    expect(pad.strokeAt(9, 9)).toBeUndefined();
    expect(sent).toEqual([]);
  });
  it("takes a joiner's pad from the host, and keeps what came live while it was on its way", () => {
    const host = linked(ME, true, COLORS);
    host.pad.receive(ANA, { kind: "stroke", id: "aaaaaa", i: 0, w: 4, pts: [9, 9, 30, 30], end: true }, 0);
    const pieces = host.pad.snapshotFor(BEN);
    const guest = linked(BEN, false, COLORS);
    // a stroke from Ana arrives before the pad does
    guest.pad.receive(ANA, { kind: "stroke", id: "zzzzzz", i: 0, w: 4, pts: [100, 100], end: true }, 0);
    for (const v of pieces) guest.pad.receivePad(parsePadChunk(v)! as never);
    expect(guest.pad.store.strokes().map(strokeKey).sort()).toEqual([`${ANA}:aaaaaa`, `${ANA}:zzzzzz`].sort());
  });
  it("keeps what a joiner drew before the host's pad arrived, whole, and lets them finish the stroke they are on", () => {
    const host = linked(ME, true, COLORS);
    host.pad.receive(ANA, { kind: "stroke", id: "aaaaaa", i: 0, w: 4, pts: [9, 9, 30, 30], end: true }, 0);
    const guest = linked(BEN, false, COLORS);
    guest.pad.begin(100, 100);
    guest.pad.move(200, 200);
    guest.pad.end();
    // the host has only the start of it when it packs the pad
    const drawn = guest.pad.store.strokes()[0];
    host.pad.receive(BEN, { kind: "stroke", id: drawn.id, i: 0, w: drawn.width, pts: drawn.pts.slice(0, 2), end: false }, 0);
    guest.pad.begin(300, 300);
    for (const v of host.pad.snapshotFor(BEN)) guest.pad.receivePad(parsePadChunk(v)! as never);
    guest.pad.move(400, 400);
    guest.pad.end();
    const mine = guest.pad.store.strokes().filter((x) => x.owner === BEN);
    expect(guest.pad.store.strokes()).toHaveLength(3);
    expect(mine[0].pts).toEqual(drawn.pts);
    expect(mine[1].pts).toHaveLength(4);
    expect(guest.pad.store.isDrawing(BEN)).toBe(false);
  });
  it("takes a later pad from the host as it is: a stroke the host took out does not come back", () => {
    const host = linked(ME, true, COLORS);
    const guest = linked(BEN, false, COLORS);
    for (const v of host.pad.snapshotFor(BEN)) guest.pad.receivePad(parsePadChunk(v)! as never);
    guest.pad.begin(100, 100);
    guest.pad.end();
    for (const v of host.pad.snapshotFor(BEN)) guest.pad.receivePad(parsePadChunk(v)! as never);
    expect(guest.pad.store.strokes()).toEqual([]);
  });
  it("starts the room with the host's own sketches, which become the host's strokes", () => {
    const pad = new Scratchpad();
    pad.begin(5, 5);
    pad.end();
    pad.attach({ self: ME, host: true, colorOf: (id) => COLORS[id as keyof typeof COLORS], send: () => {} });
    expect(pad.store.strokes()[0].owner).toBe(ME);
    pad.detach();
    expect(pad.store.strokes()[0].owner).toBe(LOCAL_OWNER);
  });
  it("starts a guest on an empty pad, which is the host's", () => {
    const pad = new Scratchpad();
    pad.begin(5, 5);
    pad.end();
    pad.attach({ self: BEN, host: false, colorOf: () => "#3D8AFF", send: () => {} });
    expect(pad.store.strokes()).toEqual([]);
  });
});

describe("what peers send (hostile or just broken)", () => {
  const first = (id: string, pts = [1, 1], i = 0): Parameters<Scratchpad["receive"]>[1] => ({ kind: "stroke", id, i, w: 4, pts, end: false });
  it("belongs to the sender the relay named, never to anyone a message names", () => {
    const { pad } = linked(ME, false, COLORS);
    pad.receive(ANA, first("aaaaaa"), 0);
    expect(pad.store.strokes()[0]).toMatchObject({ owner: ANA, color: COLORS[ANA] });
  });
  it("ignores people who are not in the room, and the person's own echo", () => {
    const { pad } = linked(ME, false, COLORS);
    pad.receive(newUlid(), first("aaaaaa"), 0);
    pad.receive(ME, first("bbbbbb"), 0);
    expect(pad.store.strokes()).toEqual([]);
  });
  it("lets a person erase only their own strokes", () => {
    const { pad } = linked(ME, false, COLORS);
    pad.receive(ANA, first("aaaaaa"), 0);
    pad.receive(BEN, first("aaaaaa"), 0);
    pad.receive(BEN, { kind: "erase", ids: ["aaaaaa"] }, 0);
    expect(pad.store.strokes().map((s) => s.owner)).toEqual([ANA]);
    pad.receive(BEN, { kind: "erase", ids: null }, 0);
    expect(pad.store.strokes()).toHaveLength(1);
  });
  it("limits how many strokes a person may start (burst, then a steady rate)", () => {
    const { pad } = linked(ME, false, COLORS);
    for (let i = 0; i < 50; i++) pad.receive(ANA, first(`a${String(i).padStart(5, "0")}`), 0);
    expect(pad.store.strokes()).toHaveLength(STROKE_BURST);
    for (let i = 50; i < 100; i++) pad.receive(ANA, first(`a${String(i).padStart(5, "0")}`), STROKE_REFILL_MS * 2);
    expect(pad.store.strokes()).toHaveLength(STROKE_BURST + 2);
    // another person has their own allowance
    pad.receive(BEN, first("bbbbbb"), 0);
    expect(pad.store.strokes().filter((s) => s.owner === BEN)).toHaveLength(1);
  });
  it("limits how many messages a person may send", () => {
    const { pad } = linked(ME, false, COLORS);
    pad.receive(ANA, first("aaaaaa"), 0);
    for (let i = 1; i < 500; i++) pad.receive(ANA, first("aaaaaa", [i % 900, 3], i), 0);
    expect(pad.store.strokes()[0].pts.length / 2).toBeLessThanOrEqual(MSG_BURST);
    pad.receive(ANA, first("aaaaaa", [5, 5], 40), MSG_REFILL_MS * 3);
  });
  it("ends a stroke whose pieces come out of order, rather than guess", () => {
    const { pad } = linked(ME, false, COLORS);
    pad.receive(ANA, first("aaaaaa"), 0);
    pad.receive(ANA, first("aaaaaa", [2, 2], 1), 1000);
    pad.receive(ANA, first("aaaaaa", [9, 9], 5), 2000);
    pad.receive(ANA, first("aaaaaa", [7, 7], 2), 3000);
    expect(pad.store.strokes()[0].pts).toEqual([1, 1, 2, 2]);
    expect(pad.store.isDrawing(ANA)).toBe(false);
  });
  it("takes a stroke's extra pieces only for the stroke that is under way", () => {
    const { pad } = linked(ME, false, COLORS);
    pad.receive(ANA, first("aaaaaa"), 0);
    pad.receive(ANA, first("other1", [2, 2], 1), 1000);
    expect(pad.store.strokes()[0].pts).toEqual([1, 1]);
  });
  it("is not made to draw outside the board or at some unreal width by what a person sends, because the wire refuses it first", () => {
    for (const v of [{ id: "aaaaaa", i: 0, w: 400, p: [1, 1] }, { id: "aaaaaa", i: 0, w: 4, p: [1e12, 1] }, { id: "aaaaaa", i: 0, w: 4, p: [NaN, 1] }]) expect(parseStrokeMsg(v)).toBeNull();
  });
  it("drops the room's pad pieces that are wrong", () => {
    const { pad } = linked(BEN, false, COLORS);
    const piece = { to: BEN, sid: "abcd1234", i: 0, n: 1, data: JSON.stringify({ v: 1, strokes: [{ id: "aaaaaa", o: ANA, c: "ink", w: 4, p: [1, 1] }] }) };
    pad.receivePad(parsePadChunk({ ...piece, data: "not json" })! as never);
    expect(pad.store.strokes()).toEqual([]);
    pad.receivePad(parsePadChunk(piece)! as never);
    expect(pad.store.strokes()).toHaveLength(1);
  });
});

describe("the picture out", () => {
  const style = { getPropertyValue: (k: string) => ({ "--pad-ink": "rgb(1, 2, 3)", "--pad-paper": "#ffffff", "--pad-red": "\"><script>alert(1)</script>" })[k] ?? "" } as unknown as CSSStyleDeclaration;
  it("writes a stroke as a smooth path", () => {
    expect(strokePath([])).toBe("");
    expect(strokePath([5, 6])).toBe("M5 6L5 6");
    expect(strokePath([0, 0, 10, 10, 20, 0])).toBe("M0 0Q10 10 15 5L20 0");
  });
  it("writes an SVG that is the board, with colours resolved and nothing a stroke or a skin says able to break out of it", () => {
    const svg = svgOf([stroke(ANA, "aaaaaa", [1, 1, 5, 5]), stroke(ANA, "bbbbbb", [1, 1, 5, 5], { color: "red" }), stroke(ANA, "cccccc", [2, 2], { color: "#E84545" })], style);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain(`viewBox="0 0 ${BOARD_W} ${BOARD_H}"`);
    expect(svg).toContain('stroke="rgb(1, 2, 3)"');
    expect(svg).toContain('stroke="#E84545"');
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&#34;&#62;&#60;script");
  });
});

describe("when sketches count as a change", () => {
  it("never, while they are temporary", () => {
    const k = new KeepTracker();
    k.strokesChanged();
    expect(k.needsSaving).toBe(false);
  });

  it("when kept: a stroke since the last save is a change, and saving clears it", () => {
    const k = new KeepTracker();
    k.setKeep(true, 0);
    expect(k.needsSaving).toBe(false);
    k.strokesChanged();
    expect(k.needsSaving).toBe(true);
    k.saved(1);
    expect(k.needsSaving).toBe(false);
  });

  it("switching it on is a change only when there is something to keep", () => {
    const empty = new KeepTracker();
    empty.setKeep(true, 0);
    expect(empty.needsSaving).toBe(false);
    const drawn = new KeepTracker();
    drawn.setKeep(true, 3);
    expect(drawn.needsSaving).toBe(true);
  });

  it("switching it off is a change only when the file holds sketches that would go", () => {
    const fresh = new KeepTracker();
    fresh.setKeep(true, 0);
    fresh.setKeep(false, 0);
    expect(fresh.needsSaving).toBe(false);
    const opened = new KeepTracker();
    opened.modelReplaced(2);
    expect(opened.keep).toBe(true);
    expect(opened.needsSaving).toBe(false);
    opened.setKeep(false, 2);
    expect(opened.needsSaving).toBe(true);
    opened.saved(0);
    expect(opened.needsSaving).toBe(false);
  });

  it("starts clean for each model", () => {
    const k = new KeepTracker();
    k.setKeep(true, 1);
    k.modelReplaced(0);
    expect(k.keep).toBe(false);
    expect(k.needsSaving).toBe(false);
  });
});
