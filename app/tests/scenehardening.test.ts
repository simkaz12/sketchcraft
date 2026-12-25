// Hardening for 0.3.15: the page does not trust the counts and offsets in the scene the engine sends.
import { beforeAll, describe, expect, it, vi } from "vitest";
import { spliceList, MAX_OPS, type Ops } from "../src/scenedelta";
import { attachInstanced } from "../src/instanced";

// the engine module asks `window` whether it runs inside Tauri when it loads
vi.stubGlobal("window", {});
let decodeScene: typeof import("../src/engine").decodeScene;
beforeAll(async () => {
  ({ decodeScene } = await import("../src/engine"));
});

const f = (...x: number[]) => new Float32Array(x);

type Arr = { name: string; type: "f32" | "u32" | "i32"; data: number[] };

/** A scene in the engine's byte form (core/src/scene.rs `Bulk::encode`): SCN1, header length, header, arrays on 8s. */
function sceneBytes(scene: Record<string, unknown>, arrays: Arr[], materials: string[] = []): ArrayBuffer {
  let off = 0;
  const table = arrays.map((a) => {
    const t = { name: a.name, type: a.type, offset: off, length: a.data.length };
    off += Math.ceil((a.data.length * 4) / 8) * 8;
    return t;
  });
  const head = new TextEncoder().encode(JSON.stringify({ scene, arrays: table, materials, drafts: [] }));
  const base = Math.ceil((8 + head.length) / 8) * 8;
  const buf = new ArrayBuffer(base + off);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x53434e31, false);
  dv.setUint32(4, head.length, true);
  new Uint8Array(buf, 8, head.length).set(head);
  arrays.forEach((a, i) => {
    const at = base + table[i].offset;
    const view = a.type === "f32" ? new Float32Array(buf, at, a.data.length) : a.type === "u32" ? new Uint32Array(buf, at, a.data.length) : new Int32Array(buf, at, a.data.length);
    view.set(a.data);
  });
  return buf;
}

const oneFace = (over: Partial<Record<string, number[]>> = {}): Arr[] => [
  { name: "faces:id", type: "u32", data: [1] },
  { name: "faces:normal", type: "f32", data: [0, 0, 1] },
  { name: "faces:start", type: "u32", data: over["faces:start"] ?? [0, 3] },
  { name: "faces:outer", type: "f32", data: [0, 0, 0, 1, 0, 0, 0, 1, 0] },
  { name: "faces:group", type: "i32", data: [-1] },
  { name: "faces:area", type: "f32", data: [0.5] },
  { name: "faces:material", type: "i32", data: over["faces:material"] ?? [-1] },
  { name: "faces:hidden", type: "u32", data: [0] },
];

describe("decodeScene does not walk counts it cannot back", () => {
  it("reads a well-formed scene", () => {
    const sc = decodeScene(sceneBytes({ srev: 1 }, oneFace()));
    expect(sc.faces).toHaveLength(1);
    expect(sc.faces[0].outer).toHaveLength(3);
  });
  it("refuses faces:start that runs past the corners (a tiny reply that asks for millions of points)", () => {
    expect(() => decodeScene(sceneBytes({ srev: 1 }, oneFace({ "faces:start": [0, 20_000_000] })))).toThrow(/do not add up/);
  });
  it("refuses faces:start that goes backwards or does not begin at 0", () => {
    expect(() => decodeScene(sceneBytes({}, oneFace({ "faces:start": [3, 0] })))).toThrow(/do not add up/);
    expect(() => decodeScene(sceneBytes({}, oneFace({ "faces:start": [1, 3] })))).toThrow(/do not add up/);
  });
  it("refuses a column that is shorter than the faces", () => {
    const arrays = oneFace().filter((a) => a.name !== "faces:area");
    expect(() => decodeScene(sceneBytes({}, arrays))).toThrow(/do not add up/);
    expect(() => decodeScene(sceneBytes({}, oneFace({ "faces:start": [0] })))).toThrow(/do not add up/);
  });
  it("refuses a material number past the table", () => {
    expect(() => decodeScene(sceneBytes({}, oneFace({ "faces:material": [5] }), ["Red"]))).toThrow(/material/);
  });
  it("refuses a header longer than the reply", () => {
    const b = sceneBytes({}, oneFace());
    new DataView(b).setUint32(4, 0xffffffff, true);
    expect(() => decodeScene(b)).toThrow();
  });
});

describe("spliceList refuses a change the engine could not have made", () => {
  const base = () => f(...Array(100).keys());
  it("refuses more ops than a delta has", () => {
    const ops: Ops = Array.from({ length: MAX_OPS + 1 }, (_, i) => [i % 50, 1, 0]);
    expect(() => spliceList(base(), 1, ops, undefined)).toThrow(/too many/);
  });
  it("is quick on the most it takes", () => {
    const ops: Ops = Array.from({ length: MAX_OPS }, () => [0, 1, 0]);
    const t = Date.now();
    const out = spliceList(f(...Array(5000).keys()), 1, ops, undefined);
    expect(out.length).toBe(5000 - MAX_OPS);
    expect(Date.now() - t).toBeLessThan(5000);
  });
  it("refuses fractions, negatives, NaN and numbers that are not numbers", () => {
    for (const bad of [[0.5, 1, 0], [-1, 1, 0], [0, -1, 0], [0, 1, -3], [NaN, 1, 0], [0, Infinity, 0], ["1", 1, 0]]) {
      expect(() => spliceList(base(), 1, [bad as unknown as [number, number, number]], f(1))).toThrow();
    }
  });
  it("refuses an insert of hundreds of millions of entries", () => {
    expect(() => spliceList(base(), 9, [[0, 0, 4e8]], f(1, 2, 3))).toThrow();
  });
  it("refuses ops past the end of the list, and inserts the data does not hold", () => {
    expect(() => spliceList(base(), 1, [[99, 2, 0]], undefined)).toThrow(/past the end/);
    expect(() => spliceList(base(), 1, [[100, 0, 3]], f(1, 2))).toThrow(/missing/);
    // an op that is only valid after the ops before it
    expect(() => spliceList(f(1, 2, 3), 1, [[0, 3, 0], [0, 1, 0]], undefined)).toThrow(/past the end/);
    expect([...spliceList(f(1, 2, 3), 1, [[0, 2, 0], [0, 1, 0]], undefined)]).toEqual([]);
  });
});

describe("attachInstanced checks what the placements multiply into", () => {
  const scene = (ids: number, mats: number, tris = 1000): Record<string, unknown> => ({
    instanced: [{ def: 1 }],
    "ig0.positions": new Float32Array(tris * 9),
    "ig0.colors": new Float32Array(tris * 3),
    "ig0.backColors": new Float32Array(tris * 3),
    "ig0.pbr": new Float32Array(tris * 2),
    "ig0.edges": new Float32Array(0),
    "ig0.softEdges": new Float32Array(0),
    "ig0.ids": new Uint32Array(ids),
    "ig0.mats": new Float32Array(mats),
    positions: new Float32Array(0), colors: new Float32Array(0), backColors: new Float32Array(0), pbr: new Float32Array(0),
    triFace: new Uint32Array(0), triTex: new Int32Array(0), uvs: new Float32Array(0), edges: new Float32Array(0), edgeIds: new Uint32Array(0), softEdges: new Float32Array(0),
  });
  it("accepts a matrix for every placement", () => {
    expect(() => attachInstanced(scene(3, 48))).not.toThrow();
  });
  it("refuses matrices that do not match the placements", () => {
    expect(() => attachInstanced(scene(20_000, 16))).toThrow(/transforms/);
    expect(() => attachInstanced(scene(3, 47))).toThrow(/transforms/);
  });
  it("refuses placements that multiply into more than can be drawn", () => {
    expect(() => attachInstanced(scene(20_000, 16 * 20_000))).toThrow(/more copies/);
  });
});

// Hardening for 0.3.18: names a model chooses are data, and a page that only looks doesn't make the pick lists.
describe("names from the model and what a looking page builds", () => {
  const oneFace: Arr[] = [
    { name: "faces:id", type: "u32", data: [7] },
    { name: "faces:start", type: "u32", data: [0, 3] },
    { name: "faces:outer", type: "f32", data: [0, 0, 0, 1, 0, 0, 0, 1, 0] },
    { name: "faces:normal", type: "f32", data: [0, 0, 1] },
    { name: "faces:group", type: "i32", data: [-1] },
    { name: "faces:area", type: "f32", data: [0.5] },
    { name: "faces:material", type: "i32", data: [-1] },
    { name: "faces:hidden", type: "u32", data: [0] },
  ];

  it("a tag named like one of Object's own members is only a name", () => {
    const s = decodeScene(sceneBytes({ tags: { constructor: true, __proto__: false }, tagColors: {}, tagStyles: {} }, []));
    for (const name of ["constructor", "__proto__", "toString", "valueOf", "hasOwnProperty"]) {
      expect(s.tagColors[name]).toBeUndefined();
      expect(s.tagStyles?.[name]).toBeUndefined();
    }
    expect(s.tags.constructor).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("the faces and lines lists are made for the app, and left empty for a page that only looks", () => {
    expect(decodeScene(sceneBytes({}, oneFace)).faces).toHaveLength(1);
    expect(decodeScene(sceneBytes({}, oneFace), undefined, { pickLists: false }).faces).toHaveLength(0);
  });

  it("a long group name is never taken for a Play marker, and doesn't hold the page up", async () => {
    const { findMarkers } = await import("../src/play/markers");
    const groups = (name: string) => ({ groups: [{ id: 1, name, parent: null }], faces: [] }) as unknown as Parameters<typeof findMarkers>[0];
    const t = performance.now();
    findMarkers(groups(`checkpoint${" ".repeat(60_000)}x`));
    expect(performance.now() - t).toBeLessThan(200);
    expect(findMarkers(groups("x".repeat(300) + "finish")).ids.size).toBe(0);
  });

  it("a plugin host is shown whole, and a colour named like Object's members is no colour", async () => {
    const { cleanColor, hostList } = await import("../src/pluginclean");
    const host = `${"a".repeat(200)}.evil.example`;
    expect(hostList([host])[0].endsWith(".evil.example")).toBe(true);
    expect(cleanColor("constructor")).toBeNull();
    expect(cleanColor("__proto__")).toBeNull();
    expect(cleanColor("red")).not.toBeNull();
  });
});
