// Components drawn as instances (#33): one THREE.InstancedMesh per group of placements (faces front and back, edges, the
// profile outline), a plain box for copies too far to show their shape, and a pick copy of every placement that is never
// drawn. Which copies show how is decided from the camera (`update`): the level of detail.
import * as THREE from "three";
import { averagedNormals, smoothNormals } from "./edges";
import { profileMaterial } from "./materials";
import { localBox, type InstancedGroup } from "../instanced";

/**
 * Level of detail, in the fraction of the screen's half height that a copy's bounding sphere covers: past `EDGE` (close)
 * the copy draws its lines and profile, past `MESH` its faces, and under that a box of its size. A copy outside the view
 * is not drawn at all. (On a 1,000 px tall view a copy is a box from about 10 px across, and has no lines under about 40.)
 */
export const LOD_EDGE = 0.04;
export const LOD_MESH = 0.02;

export interface LayerOptions {
  front: THREE.Material;
  back: THREE.Material;
  /** the colour of the lines; null: no lines */
  edgeColor: number | null;
  /** the colour of the profile outline; null: none */
  profileColor: number | null;
  clip: THREE.Plane[];
  /** simplify far copies (otherwise every copy in view draws in full) */
  lod: boolean;
  /** leave out copies outside the view (not with shadows: a copy out of view still shades what is in it) */
  cull: boolean;
  shadows: boolean;
  /** called for what is not a surface (outlines) */
  skipAO?: (o: THREE.Object3D) => void;
}

interface Part {
  g: InstancedGroup;
  n: number;
  /** each copy's bounding sphere in world space */
  c: Float32Array;
  r: Float32Array;
  /** what each copy draws now: 0 everything, 1 faces, 2 a box, 3 nothing */
  band: Uint8Array;
  /** what the three kinds of mesh draw: faces (bands 0 and 1), lines and profile (0), boxes (2) */
  faces: THREE.InstancedBufferAttribute;
  lines: THREE.InstancedBufferAttribute;
  boxes: THREE.InstancedBufferAttribute;
  meshes: THREE.InstancedMesh[];
  tris: number;
}

/** per corner, from per triangle: r, g, b */
const perCorner = (c: ArrayLike<number>) => {
  const out = new Float32Array(c.length * 3);
  for (let t = 0; t < c.length / 3; t++) for (let k = 0; k < 3; k++) out.set([c[t * 3], c[t * 3 + 1], c[t * 3 + 2]], t * 9 + k * 3);
  return new THREE.BufferAttribute(out, 3);
};

/** An InstancedMesh that draws line segments: the renderer instances anything that says it is an InstancedMesh. */
function instancedLines(geo: THREE.BufferGeometry, mat: THREE.Material, matrices: THREE.InstancedBufferAttribute): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(geo, mat, 1);
  m.instanceMatrix = matrices;
  Object.assign(m, { isMesh: false, isLine: true, isLineSegments: true });
  m.raycast = () => {};
  return m;
}

export class InstancedLayer {
  readonly group = new THREE.Group();
  /** every copy, never drawn, for picking: `userData.instIds` names the placement of each instance */
  readonly pick: THREE.InstancedMesh[] = [];
  /** the box around everything the layer draws, world space (null: nothing) */
  readonly box: THREE.Box3 | null;
  /** triangles of every copy as faces (what the page counts) */
  readonly triangles: number;
  /** how many copies draw how, after the last `update` */
  stats = { total: 0, full: 0, faces: 0, boxes: 0, culled: 0, trianglesDrawn: 0 };
  private parts: Part[] = [];
  private seen = new Float32Array(32);
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();
  private owned: { dispose(): void }[] = [];

  constructor(
    groups: InstancedGroup[],
    private o: LayerOptions
  ) {
    const box = new THREE.Box3();
    let triangles = 0;
    const a = new THREE.Vector3();
    for (const g of groups) {
      const n = g.ids.length;
      const lb = localBox(g);
      if (!n || !lb) continue;
      const nt = g.positions.length / 9;
      triangles += nt * n;
      // faces, and the back of them
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
      geo.setAttribute("color", perCorner(g.colors));
      geo.setAttribute("normal", new THREE.BufferAttribute(smoothNormals(g.positions), 3));
      const bgeo = geo.clone();
      bgeo.setAttribute("color", perCorner(g.backColors));
      this.owned.push(geo, bgeo);
      const faces = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16).setUsage(THREE.DynamicDrawUsage);
      const lines = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16).setUsage(THREE.DynamicDrawUsage);
      const boxes = new THREE.InstancedBufferAttribute(new Float32Array(n * 16), 16).setUsage(THREE.DynamicDrawUsage);
      const meshes: THREE.InstancedMesh[] = [];
      const add = (m: THREE.InstancedMesh, matrices: THREE.InstancedBufferAttribute) => {
        m.instanceMatrix = matrices;
        m.count = 0;
        m.visible = false;
        m.frustumCulled = false;
        this.group.add(m);
        meshes.push(m);
        return m;
      };
      const front = add(new THREE.InstancedMesh(geo, o.front, 1), faces);
      const back = add(new THREE.InstancedMesh(bgeo, o.back, 1), faces);
      front.castShadow = back.castShadow = o.shadows;
      front.receiveShadow = o.shadows;
      // lines
      if (o.edgeColor != null && g.edges.length) {
        const eg = new THREE.BufferGeometry();
        eg.setAttribute("position", new THREE.BufferAttribute(g.edges, 3));
        const em = new THREE.LineBasicMaterial({ color: o.edgeColor, clippingPlanes: o.clip });
        this.owned.push(eg, em);
        add(instancedLines(eg, em, lines), lines);
      }
      // the outline around the shape
      if (o.profileColor != null) {
        const pg = new THREE.BufferGeometry();
        pg.setAttribute("position", new THREE.BufferAttribute(g.positions, 3));
        pg.setAttribute("normal", new THREE.BufferAttribute(averagedNormals(g.positions), 3));
        const pm = profileMaterial(o.profileColor, 2.2, o.clip, { factor: o.front.polygonOffsetFactor, units: o.front.polygonOffsetUnits });
        this.owned.push(pg, pm);
        const outline = add(new THREE.InstancedMesh(pg, pm, 1), lines);
        outline.raycast = () => {};
        o.skipAO?.(outline);
      }
      // a box of the copy's size, for when it is too small to show its shape: the colour of what it is made of
      const bx = new THREE.BoxGeometry(Math.max(lb[3] - lb[0], 1e-4), Math.max(lb[4] - lb[1], 1e-4), Math.max(lb[5] - lb[2], 1e-4));
      bx.translate((lb[0] + lb[3]) / 2, (lb[1] + lb[4]) / 2, (lb[2] + lb[5]) / 2);
      const avg = [0, 0, 0];
      for (let i = 0; i < g.colors.length; i++) avg[i % 3] += g.colors[i] / Math.max(1, g.colors.length / 3);
      const col = new Float32Array(bx.getAttribute("position").count * 3);
      for (let i = 0; i < col.length; i++) col[i] = avg[i % 3];
      bx.setAttribute("color", new THREE.BufferAttribute(col, 3));
      this.owned.push(bx);
      const proxy = add(new THREE.InstancedMesh(bx, o.front, 1), boxes);
      proxy.raycast = () => {};
      proxy.castShadow = o.shadows;
      // every copy, for picking
      const pk = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), n);
      pk.instanceMatrix.array.set(g.mats);
      pk.instanceMatrix.needsUpdate = true;
      pk.frustumCulled = false;
      pk.visible = false;
      pk.userData.instIds = g.ids;
      this.pick.push(pk);
      this.group.add(pk);
      meshes.push(pk);
      // each copy's sphere: the box's centre and half diagonal, by the copy's own transform
      const c = new Float32Array(n * 3);
      const r = new Float32Array(n);
      const mid = [(lb[0] + lb[3]) / 2, (lb[1] + lb[4]) / 2, (lb[2] + lb[5]) / 2];
      const half = Math.hypot(lb[3] - lb[0], lb[4] - lb[1], lb[5] - lb[2]) / 2;
      const m4 = new THREE.Matrix4();
      for (let k = 0; k < n; k++) {
        m4.fromArray(g.mats, k * 16);
        a.set(mid[0], mid[1], mid[2]).applyMatrix4(m4);
        c[k * 3] = a.x;
        c[k * 3 + 1] = a.y;
        c[k * 3 + 2] = a.z;
        const e = m4.elements;
        r[k] = half * Math.sqrt(Math.max(e[0] ** 2 + e[1] ** 2 + e[2] ** 2, e[4] ** 2 + e[5] ** 2 + e[6] ** 2, e[8] ** 2 + e[9] ** 2 + e[10] ** 2));
        box.expandByPoint(a.clone().addScalar(r[k])).expandByPoint(a.clone().addScalar(-r[k]));
      }
      this.parts.push({ g, n, c, r, band: new Uint8Array(n).fill(255), faces, lines, boxes, meshes, tris: nt });
    }
    this.box = box.isEmpty() ? null : box;
    this.triangles = triangles;
    this.stats.total = this.parts.reduce((s, p) => s + p.n, 0);
  }

  /** Every copy in full (the four-view layout draws from four cameras at once). */
  showAll() {
    for (const p of this.parts) this.set(p, new Uint8Array(p.n));
    this.seen.fill(NaN);
    this.count();
  }

  /**
   * Decide what each copy draws for this camera, and change the meshes when that is not what they draw. False when the camera
   * is where it was (nothing to work out) or no copy changed.
   */
  update(cam: THREE.Camera, force = false): boolean {
    cam.updateMatrixWorld();
    const w = cam.matrixWorld.elements;
    const p = (cam as THREE.PerspectiveCamera).projectionMatrix.elements;
    if (!force) {
      let same = true;
      for (let i = 0; i < 16 && same; i++) same = this.seen[i] === w[i] && this.seen[16 + i] === p[i];
      if (same) return false;
    }
    for (let i = 0; i < 16; i++) {
      this.seen[i] = w[i];
      this.seen[16 + i] = p[i];
    }
    this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pv);
    const planes = this.frustum.planes;
    const persp = (cam as THREE.PerspectiveCamera).isPerspectiveCamera === true;
    const tanHalf = persp ? Math.tan(THREE.MathUtils.degToRad((cam as THREE.PerspectiveCamera).fov) / 2) : 1;
    const ortho = cam as THREE.OrthographicCamera;
    const halfH = persp ? 1 : (ortho.top - ortho.bottom) / 2 / Math.max(ortho.zoom, 1e-9);
    const ex = w[12];
    const ey = w[13];
    const ez = w[14];
    let changed = false;
    for (const part of this.parts) {
      const next = new Uint8Array(part.n);
      for (let k = 0; k < part.n; k++) {
        const cx = part.c[k * 3];
        const cy = part.c[k * 3 + 1];
        const cz = part.c[k * 3 + 2];
        const r = part.r[k];
        let out = false;
        if (this.o.cull) {
          for (let i = 0; i < 6; i++) {
            const n = planes[i].normal;
            if (n.x * cx + n.y * cy + n.z * cz + planes[i].constant < -r) {
              out = true;
              break;
            }
          }
        }
        if (out) {
          next[k] = 3;
          continue;
        }
        if (!this.o.lod) continue; // 0: everything
        const ndc = persp ? r / (Math.max(Math.hypot(cx - ex, cy - ey, cz - ez), 1e-6) * tanHalf) : r / halfH;
        next[k] = ndc > LOD_EDGE ? 0 : ndc > LOD_MESH ? 1 : 2;
      }
      let same = true;
      for (let k = 0; k < part.n && same; k++) same = next[k] === part.band[k];
      if (!same) {
        this.set(part, next);
        changed = true;
      }
    }
    if (changed) this.count();
    return changed;
  }

  /** Put the matrices of the copies that draw each way into the meshes that draw them. */
  private set(part: Part, band: Uint8Array) {
    part.band = band;
    const mats = part.g.mats;
    const out = [part.faces, part.lines, part.boxes];
    const at = [0, 0, 0];
    for (let k = 0; k < part.n; k++) {
      const b = band[k];
      if (b === 3) continue;
      const m = mats.subarray(k * 16, k * 16 + 16);
      if (b <= 1) (out[0].array as Float32Array).set(m, at[0]++ * 16);
      if (b === 0) (out[1].array as Float32Array).set(m, at[1]++ * 16);
      if (b === 2) (out[2].array as Float32Array).set(m, at[2]++ * 16);
    }
    out.forEach((attr, i) => {
      attr.clearUpdateRanges();
      if (at[i]) attr.addUpdateRange(0, at[i] * 16);
      attr.needsUpdate = true;
    });
    for (const m of part.meshes) {
      if (m.userData.instIds) continue; // the pick copy
      const n = m.instanceMatrix === part.faces ? at[0] : m.instanceMatrix === part.lines ? at[1] : at[2];
      m.count = n;
      m.visible = n > 0;
    }
  }

  private count() {
    const s = { total: 0, full: 0, faces: 0, boxes: 0, culled: 0, trianglesDrawn: 0 };
    for (const p of this.parts) {
      for (let k = 0; k < p.n; k++) {
        s.total++;
        const b = p.band[k];
        if (b === 0) s.full++;
        else if (b === 1) s.faces++;
        else if (b === 2) s.boxes++;
        else s.culled++;
        s.trianglesDrawn += b <= 1 ? p.tris : b === 2 ? 12 : 0;
      }
    }
    this.stats = s;
  }

  dispose() {
    for (const p of this.parts) for (const m of p.meshes) m.dispose();
    for (const o of this.owned) o.dispose();
    this.group.clear();
    this.parts = [];
  }
}
