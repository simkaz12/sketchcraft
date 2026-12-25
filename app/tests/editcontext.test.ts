import { Matrix4 } from "three";
import { expect, it } from "vitest";
import { inContext, levelKey, rootPlacements, selectable, toLocal, type Selectable } from "../src/editcontext";

const placement = (id: number) => ({ id, parent: null, hidden: false, tag: null, name: "Leg", component: 2, transform: new Matrix4().toArray() });
const root = (): Selectable => ({
  editing: null, activeGroup: 4, groups: [], instances: [placement(7)], edgeList: [],
  positions: new Float32Array(9), triFace: new Uint32Array([7]), edges: new Float32Array(6), edgeIds: new Uint32Array([3]),
  editPositions: new Float32Array(), editTriFace: new Uint32Array(),
});
const open = (): Selectable => ({
  ...root(),
  editing: 1,
  editPath: [{ id: 7, name: "Desk" }],
  inside: { groups: [], instances: [placement(3)], activeGroup: null },
  edgeList: [
    { id: 5, a: [0, 0, 0], b: [1, 0, 0], soft: false, group: null },
    { id: 6, a: [0, 0, 0], b: [0, 1, 0], soft: true, group: null },
  ],
  editPositions: new Float32Array(9), editTriFace: new Uint32Array([1]),
  insidePositions: new Float32Array(9), insideTriOwner: new Uint32Array([3]),
  insideEdges: new Float32Array(6), insideEdgeIds: new Uint32Array([3]),
  cages: {},
});

it("leaves the scene as it is at the root", () => {
  const scene = root();
  expect(selectable(scene)).toBe(scene);
});

it("shows only the open component's own things and what is placed in it", () => {
  const scene = open();
  const view = selectable(scene);
  expect(view.instances.map((i) => i.id)).toEqual([3]);
  expect(view.activeGroup).toBeNull();
  expect([...view.triFace]).toEqual([1, 3]);
  expect([...view.edgeIds]).toEqual([5, 3]);
  expect(view.positions.length).toBe(18);
  expect(view.cages).toBeUndefined();
  expect(selectable(scene)).toBe(view);
});

it("names each level differently", () => {
  const scene = open();
  const inGroup = { ...scene, inside: { ...scene.inside!, activeGroup: 9 } };
  expect(new Set([levelKey(root()), levelKey(scene), levelKey(inGroup)]).size).toBe(3);
});

it("offers no placements to object scripts while a component is open", () => {
  expect(rootPlacements(root())).toHaveLength(1);
  expect(rootPlacements(open())).toEqual([]);
});

it("sends coordinates into the open component, but not the spot something is placed at", () => {
  const scene = { editing: 1, editTransform: new Matrix4().makeTranslation(10, 0, 0).toArray() };
  expect(toLocal({ cmd: "rect", from: [11, 0, 0] }, scene).from).toEqual([1, 0, 0]);
  expect(toLocal({ cmd: "move", by: [1, 0, 0] }, scene).by).toEqual([1, 0, 0]);
  expect(toLocal({ cmd: "place", at: [11, 0, 0] }, scene).at).toEqual([11, 0, 0]);
});

const turned = { editing: 1, editTransform: new Matrix4().makeTranslation(10, 0, 0).multiply(new Matrix4().makeRotationZ(Math.PI / 2)).toArray() };
const close = (got: unknown, want: number[]) => (got as number[]).forEach((v, i) => expect(v).toBeCloseTo(want[i]));

it("turns what a panel sends into the rotated open component's own coordinates, once", () => {
  const sent: Record<string, unknown>[] = [];
  const send = inContext(() => turned, (cmd) => sent.push(cmd));

  send({ cmd: "move", ids: [3], by: [1, 0, 0] });
  send({ cmd: "rotate", ids: [3], center: [10, 2, 0], axis: [1, 0, 0], angle: 90 });
  send({ cmd: "slice", id: 3, origin: [10, 2, 0], normal: [0, 1, 0] });

  close(sent[0].by, [0, -1, 0]);
  close(sent[1].center, [2, 0, 0]);
  close(sent[1].axis, [0, -1, 0]);
  close(sent[2].origin, [2, 0, 0]);
  close(sent[2].normal, [1, 0, 0]);
});

it("leaves section planes and commands sent with no scene as they are", () => {
  const plane = { cmd: "section_plane", origin: [10, 2, 0], normal: [0, 1, 0] };
  expect(inContext(() => turned, (cmd) => cmd)(plane)).toBe(plane);
  expect(inContext(() => null, (cmd) => cmd)(plane)).toBe(plane);
});
