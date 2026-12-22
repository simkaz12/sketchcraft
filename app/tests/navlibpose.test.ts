// The camera as 3Dconnexion's Navigation Library drives it: pose math and what survives three's OrbitControls.
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { ControlsHold, applyWorld, orthoExtents, orthoZoomFor, poseFromWorld, reseatedTarget, worldFromPose } from "../src/viewport/navlibpose";

function rig(eye: [number, number, number], target: [number, number, number] = [0, 0, 0]) {
  const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 20000);
  camera.up.set(0, 0, 1);
  camera.position.set(...eye);
  const controls = new OrbitControls(camera);
  controls.target.set(...target);
  controls.update();
  return { camera, controls, hold: new ControlsHold() };
}

type Rig = ReturnType<typeof rig>;

const frame = (r: Rig) => {
  if (!r.hold.suspended) r.controls.update();
};

const screenUp = (camera: THREE.Camera) => new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
const screenRight = (camera: THREE.Camera) => new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);

const world = (eye: [number, number, number], forward: [number, number, number], up: [number, number, number]) =>
  worldFromPose({
    eye: new THREE.Vector3(...eye),
    forward: new THREE.Vector3(...forward).normalize(),
    up: new THREE.Vector3(...up).normalize(),
  });

function expectClose(got: ArrayLike<number>, want: ArrayLike<number>, within = 1e-9) {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) expect(Math.abs(got[i] - want[i])).toBeLessThan(within);
}

function move(r: Rig, matrix: number[]) {
  r.hold.begin(r.controls);
  expect(applyWorld(r.camera, matrix)).toBe(true);
  r.hold.pose();
}

describe("navlib poses through OrbitControls", () => {
  it("keeps a top view turned 90 degrees while the motion is active and after it", () => {
    const r = rig([0, -0.01, 10]);
    move(r, world([0, 0, 10], [0, 0, -1], [1, 0, 0]));

    frame(r);
    expectClose(screenUp(r.camera).toArray(), [1, 0, 0]);
    r.hold.end();
    frame(r);
    expectClose(screenUp(r.camera).toArray(), [1, 0, 0]);
    expectClose(r.camera.position.toArray(), [0, 0, 10]);
  });

  it("keeps a rolled pose until something else moves the camera, then levels it", () => {
    const r = rig([0, -10, 0]);
    move(r, world([0, -10, 0], [0, 1, 0], [1, 0, 1]));
    frame(r);
    expect(screenRight(r.camera).z).toBeCloseTo(-Math.SQRT1_2, 9);

    r.hold.end();
    frame(r);
    expect(screenRight(r.camera).z).toBeCloseTo(-Math.SQRT1_2, 9);
    r.hold.release();
    frame(r);
    expect(screenRight(r.camera).z).toBeCloseTo(0, 9);
  });

  it("levels roll with one update after the motion, the target on the view axis", () => {
    const r = rig([0, -10, 0]);
    move(r, world([3, -8, 4], [-0.2, 0.9, -0.35], [0.5, 0.2, 1]));
    r.hold.end();

    const forward = r.camera.getWorldDirection(new THREE.Vector3());
    r.controls.target.copy(reseatedTarget(r.camera.position, forward, r.controls.target, 0.1));
    r.controls.update();

    expect(screenRight(r.camera).z).toBeCloseTo(0, 9);
    expectClose(r.camera.position.toArray(), [3, -8, 4], 1e-6);
    expectClose(r.camera.getWorldDirection(new THREE.Vector3()).toArray(), forward.toArray(), 1e-6);
    const off = r.controls.target.clone().sub(r.camera.position);
    expect(off.normalize().dot(forward)).toBeCloseTo(1, 9);
  });

  it("spends a mouse orbit's glide when a motion starts", () => {
    const r = rig([0, -10, 0]);
    r.controls.enableDamping = true;
    (r.controls as unknown as { _rotateLeft: (a: number) => void })._rotateLeft(0.5);
    r.hold.begin(r.controls);
    const eye = r.camera.position.toArray();

    r.hold.end();
    r.controls.update();

    expectClose(r.camera.position.toArray(), eye, 1e-9);
    expect(r.controls.enableDamping).toBe(true);
  });
});

describe("navlib pose math", () => {
  it("takes a matrix to a pose and back unchanged", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(12.5, -7, 3);
    camera.quaternion.setFromEuler(new THREE.Euler(1.1, -0.4, 2.3));
    camera.updateMatrixWorld();
    const matrix = camera.matrixWorld.toArray();

    expectClose(worldFromPose(poseFromWorld(matrix)!), matrix);
  });

  it("refuses a matrix that describes no camera", () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(1, 2, 3);

    expect(applyWorld(camera, new Array(16).fill(0))).toBe(false);
    expect(applyWorld(camera, [NaN])).toBe(false);
    expect(camera.position.toArray()).toEqual([1, 2, 3]);
  });

  it("round-trips parallel extents to the same visible height", () => {
    const camera = new THREE.OrthographicCamera(-16, 16, 9, -9, -100, 100);
    camera.zoom = 2.5;
    const extents = orthoExtents(camera);
    expect(extents.max[1] - extents.min[1]).toBeCloseTo(18 / 2.5, 12);

    camera.zoom = 1;
    camera.zoom = orthoZoomFor(camera, extents);

    expect(camera.zoom).toBeCloseTo(2.5, 12);
    expect(orthoZoomFor(camera, { min: [0, 0, 0], max: [0, 0, 0] })).toBe(camera.zoom);
  });

  it("re-seats the target at its old depth, and keeps its distance when it is behind the eye", () => {
    const eye = new THREE.Vector3(0, 0, 0);
    const forward = new THREE.Vector3(0, 1, 0);

    expectClose(reseatedTarget(eye, forward, new THREE.Vector3(3, 4, 0), 0.1).toArray(), [0, 4, 0]);
    expectClose(reseatedTarget(eye, forward, new THREE.Vector3(0, -5, 0), 0.1).toArray(), [0, 5, 0]);
  });
});
