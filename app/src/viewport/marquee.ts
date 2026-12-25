import { selectable, type Selectable } from "../editcontext";
import type { Matrix4 } from "three";
import type { Scene } from "../engine";
import type { Sel } from "../selection";
import { marqueeTakes, NOBODY, type Pieces } from "../viewmath";

/** The selection rectangle in normalized device coordinates. */
export interface MarqueeRect {
  left: number;
  right: number;
  bottom: number;
  top: number;
}

type Target = { kind: keyof Sel; id: number };
type MarqueeScene = Selectable & Pick<Scene, "faces" | "tags">;

/** What a rectangle selects: what each triangle and edge of the scene counts for here (the group it is in, at the level
 *  being edited), and then which of those the rectangle takes (the maths is viewmath/src/marquee.rs). */
export function selectMarquee(whole: MarqueeScene, viewProjection: Matrix4, rect: MarqueeRect, crossing: boolean): Sel {
  const scene = selectable(whole);
  const groups = new Map(scene.groups.map((group) => [group.id, group]));
  const groupTargets = new Map<number, Target | undefined>();
  const targetFor = (kind: keyof Sel, id: number, parent: number | null): Target | undefined => {
    if (parent === scene.activeGroup) return { kind, id };
    if (parent == null) return undefined;
    if (!groupTargets.has(parent)) {
      let child = parent;
      let group = groups.get(child);
      let target: Target | undefined;
      for (let depth = 0; group && depth < groups.size; depth++) {
        if (group.hidden || (group.tag && scene.tags[group.tag] === false)) break;
        if (group.parent === scene.activeGroup) {
          target = { kind: "groups", id: child };
          break;
        }
        if (group.parent == null) break;
        child = group.parent;
        group = groups.get(child);
      }
      groupTargets.set(parent, target);
    }
    return groupTargets.get(parent);
  };
  const faces = new Map(scene.faces.filter((face) => !face.hidden).map((face) => [face.id, targetFor("faces", face.id, face.group)]));
  const edges = new Map(scene.edgeList.filter((edge) => !edge.soft).map((edge) => [edge.id, targetFor("edges", edge.id, edge.group)]));
  const instances = new Map(scene.instances.map((instance) => [instance.id, targetFor("instances", instance.id, instance.parent)]));
  // the things that may be selected, each once, in the order they are met
  const things: Target[] = [];
  const places = new Map<string, number>();
  const place = (target: Target | undefined): number => {
    if (!target) return NOBODY;
    const key = target.kind + target.id;
    let at = places.get(key);
    if (at === undefined) {
      at = things.push(target) - 1;
      places.set(key, at);
    }
    return at;
  };
  // (a run of triangles or edges has one owner, so the last answer mostly serves)
  const owners = (ids: ArrayLike<number>, target: (id: number) => Target | undefined) => {
    const out = new Uint32Array(ids.length);
    for (let i = 0; i < ids.length; i++) out[i] = i && ids[i] === ids[i - 1] ? out[i - 1] : place(target(ids[i]));
    return out;
  };
  const pieces: Pieces[] = [{ corners: 3, xyz: scene.positions, owners: owners(scene.triFace, (id) => faces.get(id) ?? instances.get(id)) }];
  pieces.push({ corners: 2, xyz: scene.edges, owners: owners(scene.edgeIds, (id) => edges.get(id) ?? instances.get(id)) });
  const sel: Sel = { faces: [], edges: [], groups: [], instances: [] };
  marqueeTakes(viewProjection.elements, rect, crossing, things.length, pieces).forEach((taken, i) => taken && sel[things[i].kind].push(things[i].id));
  return sel;
}
