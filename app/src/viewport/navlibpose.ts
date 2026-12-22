// Camera poses for a 3D mouse driven by 3Dconnexion's Navigation Library: the camera-to-world matrix, the parallel
// view's extents, the orbit target and the hold on OrbitControls. World is Z-up metres; matrices are in the order of
// three's Matrix4.elements (columns: right, up, back, eye).
import * as THREE from "three";
import type { Vec3 } from "../engine";

export interface Box {
  min: Vec3;
  max: Vec3;
}

export type PivotMode = "cursor" | "centre" | "selection";

export type Projection = { kind: "persp"; fovY: number; aspect: number } | ({ kind: "ortho" } & Box);

export interface CameraSnapshot {
  world: number[];
  projection: Projection;
  modelBox: Box;
  selectionBox: Box | null;
  pivot: Vec3;
  canRotate: boolean;
}

/** What the navlib adapter asks of the view. `fovY` is in radians, `extents` in the camera's own coordinates. */
export interface CameraHost {
  snapshot(): CameraSnapshot;
  /** call `cb` on camera, projection, pane, scene, selection and pivot changes; returns the way to stop */
  subscribe(cb: () => void): () => void;
  motion(active: boolean): void;
  apply(p: { world?: number[]; extents?: Box; fovY?: number }): void;
  pivotFor(mode: PivotMode): Vec3;
  showPivot(at: Vec3 | null): void;
}

export interface Pose {
  eye: THREE.Vector3;
  forward: THREE.Vector3;
  up: THREE.Vector3;
}

/** The pose a camera-to-world matrix describes, or null when it describes none. Scale and skew are dropped. */
export function poseFromWorld(world: number[]): Pose | null {
  if (world.length !== 16 || !world.every(Number.isFinite)) return null;

  const up = new THREE.Vector3(world[4], world[5], world[6]);
  const back = new THREE.Vector3(world[8], world[9], world[10]);
  if (new THREE.Vector3().crossVectors(up, back).lengthSq() < 1e-12) return null;

  back.normalize();
  up.addScaledVector(back, -up.dot(back)).normalize();

  return {
    eye: new THREE.Vector3(world[12], world[13], world[14]),
    forward: back.negate(),
    up,
  };
}

function basisOf(pose: Pose): THREE.Matrix4 {
  const back = pose.forward.clone().negate().normalize();
  const right = new THREE.Vector3().crossVectors(pose.up, back).normalize();
  const up = new THREE.Vector3().crossVectors(back, right);

  return new THREE.Matrix4().makeBasis(right, up, back);
}

export function worldFromPose(pose: Pose): number[] {
  return basisOf(pose).setPosition(pose.eye).toArray();
}

/** Put the camera exactly in this pose, roll included. False (and nothing moves) when the matrix is unusable. */
export function applyWorld(camera: THREE.Camera, world: number[]): boolean {
  const pose = poseFromWorld(world);
  if (!pose) return false;

  camera.position.copy(pose.eye);
  camera.quaternion.setFromRotationMatrix(basisOf(pose));
  camera.updateMatrixWorld();

  return true;
}

export function orthoExtents(camera: THREE.OrthographicCamera): Box {
  const x = (camera.left + camera.right) / 2;
  const y = (camera.top + camera.bottom) / 2;
  const halfW = (camera.right - camera.left) / (2 * camera.zoom);
  const halfH = (camera.top - camera.bottom) / (2 * camera.zoom);

  return {
    min: [x - halfW, y - halfH, -camera.far],
    max: [x + halfW, y + halfH, -camera.near],
  };
}

/** The zoom that shows the height of `extents`; the camera's own zoom when the extents have none. */
export function orthoZoomFor(camera: THREE.OrthographicCamera, extents: Box): number {
  const height = extents.max[1] - extents.min[1];
  if (!(height > 0) || !Number.isFinite(height)) return camera.zoom;

  return THREE.MathUtils.clamp((camera.top - camera.bottom) / height, 0.02, 200);
}

/**
 * The orbit target moved onto the view axis, at the depth of the old one. An old target behind the eye (or too near)
 * keeps its distance instead.
 */
export function reseatedTarget(eye: THREE.Vector3, forward: THREE.Vector3, target: THREE.Vector3, minDistance: number): THREE.Vector3 {
  const along = target.clone().sub(eye).dot(forward);
  const depth = along >= minDistance ? along : Math.max(eye.distanceTo(target), minDistance);

  return eye.clone().addScaledVector(forward, depth);
}

/**
 * Whether the view's every-frame `controls.update()` may run. It levels roll and resets a straight-down view's heading,
 * so it stays off during a motion and afterwards until something else moves the camera (`release`).
 */
export class ControlsHold {
  private inMotion = false;
  private posed = false;

  get moving(): boolean {
    return this.inMotion;
  }

  get held(): boolean {
    return this.posed;
  }

  get suspended(): boolean {
    return this.inMotion || this.posed;
  }

  /** a motion starts: what is left of a mouse orbit's glide is spent now, so it cannot come back later */
  begin(controls: { enableDamping: boolean; update: () => unknown }) {
    if (!this.suspended) {
      const damping = controls.enableDamping;
      controls.enableDamping = false;
      controls.update();
      controls.enableDamping = damping;
    }
    this.inMotion = true;
  }

  pose() {
    this.posed = true;
  }

  end() {
    this.inMotion = false;
  }

  release() {
    this.posed = false;
  }
}
