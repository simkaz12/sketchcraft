import * as THREE from "three";
import type { MaterialInfo } from "../engine";
import { outlineOffset, type Offset } from "./depth";
import { fitSize, keptSide, maxSide, TEXTURE_CACHE_BYTES, textureBytes, trimCache } from "./texturelimits";

/** Back faces pushed out by a few screen pixels: a silhouette outline. `faces`: how far back the faces themselves are. */
export function profileMaterial(color: number, px: number, clip: THREE.Plane[], faces: Offset): THREE.MeshBasicMaterial {
  // An inverted hull: the back faces, pushed out a few pixels. Where a back face
  // is itself in view (the back of a single-face wall, the inside of an open
  // box) the hull lies at the face's own depth, so it must lose to it: shifting
  // the hull ~2 px along its own plane moves its depth by ~2 slopes, so it goes
  // that much further back than the faces (#253: speckled walls with profiles
  // on). Real silhouettes still show: nothing covers them.
  const back = outlineOffset(faces);
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, clippingPlanes: clip, polygonOffset: true, polygonOffsetFactor: back.factor, polygonOffsetUnits: back.units });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.profilePx = { value: px };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float profilePx;")
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        #ifdef USE_INSTANCING
        vec4 clipN = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(normal, 0.0);
        #else
        vec4 clipN = projectionMatrix * modelViewMatrix * vec4(normal, 0.0);
        #endif
        vec2 dir = length(clipN.xy) > 1e-6 ? normalize(clipN.xy) : vec2(0.0);
        // pixels -> clip space (approximate viewport of 1000 px tall)
        gl_Position.xy += dir * profilePx * gl_Position.w / 500.0;`
      );
  };
  return m;
}

// images for textured faces, loaded once per material and image
const textureCache = new Map<string, THREE.Texture>();
/** the estimated bytes of each loaded picture (0 until it has loaded), and which were asked for in the scene being built */
const sizes = new Map<THREE.Texture, number>();
const wanted = new Set<THREE.Texture>();
const painted = new Map<string, { tex: THREE.Texture; baseKey: string; at: number }>();
const keyOf = (name: string, data: string) => `${name}:${data.length}:${data.slice(-32)}`;

/**
 * A Texture Paint stroke was sent: when the picture it made arrives (a different image for `name`), the canvas the stroke
 * was drawn on is used for it, so the surface does not blink while the real image loads.
 */
export function adoptPainted(name: string, oldData: string, tex: THREE.Texture) {
  painted.set(name, { tex, baseKey: keyOf(name, oldData), at: Date.now() });
}

/** The stroke changed nothing or failed: forget it. */
export function forgetPainted(name: string) {
  painted.delete(name);
}

let sideLimit = maxSide();
/** The graphics card's own largest picture side (the renderer's `capabilities.maxTextureSize`). */
export function setGpuMaxTexture(n: number) {
  sideLimit = maxSide(n);
}

/** A picture over the limit is redrawn smaller before it becomes a GPU texture; smaller still when the kept pictures are
 *  already over the memory budget (keptSide). */
function fitTexture(t: THREE.Texture) {
  const img = t.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number } | undefined;
  const w = img?.naturalWidth || img?.width || 0;
  const h = img?.naturalHeight || img?.height || 0;
  let used = 0;
  for (const [k, n] of sizes) if (k !== t) used += n;
  const f = fitSize(w, h, keptSide(used, sideLimit));
  if (!f.scaled || typeof document === "undefined") return;
  const c = document.createElement("canvas");
  c.width = f.w;
  c.height = f.h;
  c.getContext("2d")?.drawImage(img as CanvasImageSource, 0, 0, f.w, f.h);
  t.image = c;
  t.needsUpdate = true;
}

function measure(t: THREE.Texture) {
  const img = t.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number } | undefined;
  sizes.set(t, textureBytes(img?.naturalWidth || img?.width || 0, img?.naturalHeight || img?.height || 0));
}

/** Call before a scene's materials are made: from here on, the pictures asked for are the ones in use. */
export function beginTextures() {
  wanted.clear();
}

/** Call after a scene's materials are made (and when a picture has loaded): over the byte budget, pictures not in the scene go,
 *  oldest first. A picture the scene uses is never dropped, so a model with many pictures is not reloaded on every rebuild. */
export function trimTextures(limit = TEXTURE_CACHE_BYTES) {
  trimCache(textureCache, limit, (t) => sizes.get(t) ?? 0, (_k, t) => wanted.has(t) || [...painted.values()].some((p) => p.tex === t), (t) => (t.dispose(), sizes.delete(t)));
}

/** A picture as a GPU texture. `linear`: it holds numbers (roughness, metalness, normals), not colours, so it is not colour-managed. */
export function textureFor(name: string, data: string, linear = false): THREE.Texture {
  const key = keyOf(linear ? `${name}#data` : name, data);
  let t = textureCache.get(key);
  if (t) {
    // used again: it becomes the newest
    textureCache.delete(key);
    textureCache.set(key, t);
  }
  if (t) wanted.add(t);
  const p = linear ? undefined : painted.get(name);
  if (p && !t && key !== p.baseKey && Date.now() - p.at < 10000) {
    painted.delete(name);
    textureCache.set(key, p.tex);
    wanted.add(p.tex);
    return p.tex;
  }
  if (!t) {
    t = new THREE.TextureLoader().load(data, (x) => {
      fitTexture(x);
      measure(x);
      trimTextures();
    });
    wanted.add(t);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    t.anisotropy = 8;
    textureCache.set(key, t);
  }
  return t;
}

/** What a PBR set adds to a picture material (#44): its roughness, metalness and normal pictures, and the numbers they are
 *  multiplied by (a picture alone decides when the material has no number: 1). The pictures are laid by the same UVs as the colour. */
export function pbrSetParams(mat: MaterialInfo, roughness: number, metalness: number): THREE.MeshStandardMaterialParameters {
  const k = mat.maps;
  if (!k) return { roughness, metalness };
  const out: THREE.MeshStandardMaterialParameters = {
    roughness: k.roughness ? (mat.roughness ?? 1) : roughness,
    metalness: k.metalness ? (mat.metalness ?? 1) : metalness,
  };
  if (k.roughness) out.roughnessMap = textureFor(mat.name + "#r", k.roughness, true);
  if (k.metalness) out.metalnessMap = textureFor(mat.name + "#m", k.metalness, true);
  if (k.normal) {
    out.normalMap = textureFor(mat.name + "#n", k.normal, true);
    out.normalScale = new THREE.Vector2(k.normalStrength, k.normalStrength);
  }
  return out;
}

let checker: THREE.Texture | null = null;
/** An 8 x 8 checker over 0..1 (the UV editor's Checker), repeating outside it. */
export function checkerTexture(): THREE.Texture {
  if (!checker) {
    const c = document.createElement("canvas");
    c.width = c.height = 256;
    const g = c.getContext("2d")!;
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) ((g.fillStyle = (i + j) % 2 ? "#6f7385" : "#d9dce6"), g.fillRect(i * 32, j * 32, 32, 32));
    checker = new THREE.CanvasTexture(c);
    checker.wrapS = checker.wrapT = THREE.RepeatWrapping;
    checker.colorSpace = THREE.SRGBColorSpace;
    checker.anisotropy = 8;
  }
  return checker;
}

/**
 * The physically based face material: roughness and metalness come per triangle (the `pbr` attribute), and a glowing face
 * shines on its own (`emit`, when `glows`). `common` is what every face material of a scene shares.
 */
export function pbrMaterial(common: THREE.MeshStandardMaterialParameters, glows: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ ...common, vertexColors: true, envMapIntensity: 1 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 pbr;\nvarying vec2 vPbr;" + (glows ? "\nattribute float emit;\nvarying float vEmit;" : "")).replace("#include <begin_vertex>", "#include <begin_vertex>\nvPbr = pbr;" + (glows ? "\nvEmit = emit;" : ""));
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vPbr;" + (glows ? "\nvarying float vEmit;" : ""))
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = max(vPbr.x, 0.04);")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vPbr.y;");
    if (glows) sh.fragmentShader = sh.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vEmit;");
  };
  m.customProgramCacheKey = () => (glows ? "glow" : "plain");
  return m;
}
