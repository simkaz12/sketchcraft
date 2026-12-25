// The picture a window shows of the model (Simplify, Bend, Print check…) is a whole extra render of the scene on the page's
// own thread, and a JPEG of it. Cheap for a house; on a big model it is a freeze each time the model changes.
//
// Measured in a browser (software GL, 900 × 1040): about 2 to 3 µs a triangle: 80,000 triangles 0.2 to 0.45 s, 160,000 0.4
// to 0.6 s, 400,000 0.9 to 1.1 s, plus 10 to 45 ms for the JPEG. A smaller picture barely helps (the same 160,000 triangles at
// 450 × 520 took 0.5 s): the cost is the triangles, not the pixels. So above a size the picture is not made at all, and the
// window shows its words and numbers without it. Under it nothing changes (and a picture that was slow is not made again
// at once: modelpreview.ts `usePicture`).

/** Above this many triangles the window's picture is not made (about half a second of render at the speed measured above). */
export const PICTURE_SKIP_ABOVE = 250_000;

/** The size to make a picture of `w` × `h` for a model of `triangles`, or null for no picture. */
export function pictureSize(triangles: number, w: number, h: number): [number, number] | null {
  return triangles > PICTURE_SKIP_ABOVE ? null : [w, h];
}
