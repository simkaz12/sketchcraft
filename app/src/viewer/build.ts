// A scene, drawn for a page that only looks at it: the engine's lists of triangles and lines made into THREE meshes in a
// model's style. The 3D view (Viewport.tsx buildModel) does this too, with everything editing needs added; the pieces
// that decide how a face or a line looks are the same ones (viewport/).
import * as THREE from "three";
import type { Scene } from "../engine";
import { BACKGROUNDS } from "../viewport/colors";
import { FACE_OFFSET, FACE_OFFSET_UNDER_PICTURES, PICTURE_OFFSET } from "../viewport/depth";
import { averagedNormals, backEdgeLines, cornerColors, smoothNormals, styledEdges } from "../viewport/edges";
import { makeFigure } from "../viewport/figures";
import { clearMesh, clearTriangles } from "../viewport/seethrough";
import { beginTextures, pbrMaterial, profileMaterial, textureFor, trimTextures } from "../viewport/materials";
import type { PageStyle } from "./page";

/** how see-through a model looks in X-ray */
const XRAY_OPACITY = 0.42;
/** the profile's width in screen pixels, as the 3D view draws it */
const PROFILE_PX = 2.2;
/** the flat grey of the monochrome style */
const MONOCHROME_FACE = 0xeceef3;
/** roughness and metalness of a face that says nothing */
const DEFAULT_PBR: [number, number] = [0.7, 0];

export interface Built {
  group: THREE.Group;
  /** scale figures: turned toward the camera every frame */
  figures: { obj: THREE.Object3D; facing: number }[];
  /** the box round the model's triangles and lines */
  box: THREE.Box3;
  dispose: () => void;
}

/** `s` as meshes. `clip`: the planes a section cut makes (none: no cut). */
export function buildScene(s: Scene, style: PageStyle, clip: THREE.Plane[]): Built {
  const group = new THREE.Group();
  const face = style.face ?? "textured";
  const bg = BACKGROUNDS[style.background ?? "default"];
  const shadows = !!style.shadows;
  const xray = !!style.xray;
  const positions = s.positions;
  const count = s.triFace.length;

  // colors come per triangle; each corner gets its triangle's color. Vertex colors (an rgb tint per vertex) multiply it.
  const tint = style.vertexColors !== false && s.vcolors?.length === positions.length ? s.vcolors : null;
  const colorOf = (c: ArrayLike<number>) => {
    const a = new THREE.BufferAttribute(cornerColors(c), 3);
    if (tint) for (let i = 0; i < a.array.length; i++) (a.array as Float32Array)[i] *= tint[i];
    return a;
  };
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", colorOf(s.colors));
  geo.setAttribute("normal", new THREE.BufferAttribute(smoothNormals(positions), 3));
  const back = geo.clone();
  back.setAttribute("color", colorOf(s.backColors));

  // a picture on a face replaces the plain face under it (see Viewport.tsx: both in one plane fight for depth)
  const picturesOn = face === "textured";
  const hasPictures = picturesOn && !!s.triTex?.some((i) => i >= 0);
  const pictureOf = (tri: number) => {
    const ti = s.triTex?.[tri] ?? -1;
    return ti >= 0 ? s.materials.find((m) => m.name === s.textures[ti])?.texture ?? null : null;
  };
  const offset = hasPictures ? FACE_OFFSET_UNDER_PICTURES : FACE_OFFSET;
  const common = { side: THREE.FrontSide as THREE.Side, polygonOffset: true, polygonOffsetFactor: offset.factor, polygonOffsetUnits: offset.units, transparent: xray, opacity: xray ? XRAY_OPACITY : 1, depthWrite: !xray, clippingPlanes: clip };

  const physical = face === "physical";
  if (physical) {
    const pbr = s.pbr && s.pbr.length * 3 === count * 6 ? s.pbr : null;
    const out = new Float32Array(count * 6);
    for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) out.set(pbr ? [pbr[t * 2], pbr[t * 2 + 1]] : DEFAULT_PBR, (t * 3 + k) * 2);
    geo.setAttribute("pbr", new THREE.BufferAttribute(out, 2));
    back.setAttribute("pbr", new THREE.BufferAttribute(out, 2));
  }
  const material = (side: THREE.Side): THREE.Material => {
    if (physical) return pbrMaterial({ ...common, side }, false);
    if (face === "hiddenline" || face === "wireframe") {
      // flat background-colored faces hide what's behind (wireframe: not drawn at all)
      const m = new THREE.MeshBasicMaterial({ ...common, side, color: bg.face });
      m.visible = face !== "wireframe";
      return m;
    }
    if (face === "monochrome") return new THREE.MeshLambertMaterial({ ...common, side, color: MONOCHROME_FACE });
    return new THREE.MeshLambertMaterial({ ...common, side, vertexColors: true });
  };

  const clear = ["textured", "shaded", "physical"].includes(face) ? clearTriangles(s.solid, count, (tri) => (s.triTex?.[tri] ?? -1) >= 0) : null;
  let shown = geo;
  let shownBack = back;
  if (hasPictures || clear) {
    const collapse = (g: THREE.BufferGeometry) => {
      const c = g.clone();
      const a = c.getAttribute("position").array as Float32Array;
      for (let tri = 0; tri < count; tri++) if ((hasPictures && pictureOf(tri)) || clear?.[tri]) for (let k = 3; k < 9; k++) a[tri * 9 + k] = a[tri * 9 + (k % 3)];
      return c;
    };
    shown = collapse(geo);
    shownBack = collapse(back);
  }
  const front = new THREE.Mesh(shown, material(THREE.FrontSide));
  const behind = new THREE.Mesh(shownBack, material(THREE.BackSide));
  front.castShadow = behind.castShadow = front.receiveShadow = shadows;
  group.add(front, behind);
  if (clear) group.add(clearMesh(positions, geo.getAttribute("color").array, s.solid!, clear, xray ? XRAY_OPACITY : 1, { clippingPlanes: clip, polygonOffset: true, polygonOffsetFactor: offset.factor, polygonOffsetUnits: offset.units }));

  if (style.profiles && !xray && face !== "wireframe" && positions.length) {
    const pg = new THREE.BufferGeometry();
    const solidOnly = clear ? Float32Array.from(positions, (v, i) => (clear[Math.floor(i / 9)] ? positions[Math.floor(i / 9) * 9 + (i % 3)] : v)) : positions;
    pg.setAttribute("position", new THREE.Float32BufferAttribute(solidOnly, 3));
    pg.setAttribute("normal", new THREE.BufferAttribute(averagedNormals(positions), 3));
    group.add(new THREE.Mesh(pg, profileMaterial(bg.line, PROFILE_PX, clip, offset)));
  }

  beginTextures();
  if (hasPictures) {
    const byPicture = new Map<number, { pos: number[]; uv: number[]; col: number[] }>();
    s.triTex.forEach((ti, tri) => {
      if (ti < 0 || !pictureOf(tri)) return;
      const g = byPicture.get(ti) ?? { pos: [], uv: [], col: [] };
      for (let k = 0; k < 9; k++) g.pos.push(positions[tri * 9 + k]);
      for (let k = 0; k < 9; k++) g.col.push(tint ? tint[tri * 9 + k] : 1);
      for (let k = 0; k < 6; k++) g.uv.push(s.uvs[tri * 6 + k]);
      byPicture.set(ti, g);
    });
    for (const [ti, g] of byPicture) {
      const mat = s.materials.find((m) => m.name === s.textures[ti]);
      if (!mat?.texture) continue;
      const pg = new THREE.BufferGeometry();
      pg.setAttribute("position", new THREE.Float32BufferAttribute(g.pos, 3));
      pg.setAttribute("uv", new THREE.Float32BufferAttribute(g.uv, 2));
      if (tint) pg.setAttribute("color", new THREE.Float32BufferAttribute(g.col, 3));
      pg.setAttribute("normal", new THREE.BufferAttribute(smoothNormals(g.pos), 3));
      const opacity = mat.opacity ?? 1;
      const mesh = new THREE.Mesh(
        pg,
        new THREE.MeshLambertMaterial({ map: textureFor(mat.name, mat.texture.data), vertexColors: !!tint, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: PICTURE_OFFSET.factor, polygonOffsetUnits: PICTURE_OFFSET.units, transparent: xray || opacity < 1, opacity: Math.min(xray ? XRAY_OPACITY : 1, opacity), depthWrite: !xray && opacity >= 1, clippingPlanes: clip }),
      );
      mesh.receiveShadow = mesh.castShadow = shadows;
      group.add(mesh);
    }
  }
  trimTextures();

  const box = new THREE.Box3().setFromBufferAttribute(geo.getAttribute("position") as THREE.BufferAttribute);
  const drawEdges = style.edges || face === "wireframe" || face === "hiddenline";
  const backEdges = style.backEdges && !xray && s.edges.length > 0;
  if (drawEdges || backEdges) {
    const size = box.isEmpty() ? 1 : box.getSize(new THREE.Vector3()).length();
    const lines = style.sketchy || style.extensions ? styledEdges(s.edges, size, !!style.extensions || !!style.sketchy, !!style.sketchy) : s.edges;
    if (drawEdges) {
      const eg = new THREE.BufferGeometry();
      eg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
      group.add(new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: bg.line, clippingPlanes: clip, transparent: !!style.sketchy, opacity: style.sketchy ? 0.8 : 1 })));
      for (let i = 0; i + 2 < s.edges.length; i += 3) box.expandByPoint(new THREE.Vector3(s.edges[i], s.edges[i + 1], s.edges[i + 2]));
    }
    if (backEdges) group.add(backEdgeLines(lines, clip));
  }

  const figures: Built["figures"] = [];
  for (const f of s.figures ?? []) {
    const { obj } = makeFigure(f, clip);
    group.add(obj);
    figures.push({ obj, facing: f.facing });
  }

  return {
    group,
    figures,
    box,
    dispose: () =>
      group.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) x.dispose();
      }),
  };
}
