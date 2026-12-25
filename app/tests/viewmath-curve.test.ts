import { describe, expect, it } from "vitest";
import { corneredPoints, DEFAULT_SPLINE_SEGMENTS, MAX_SPAN_SEGMENTS, segmentCount, splinePoints, type P3 } from "../src/viewmath";

const close = (a: P3, b: P3, tol = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < tol);

describe("the Curve tool's preview", () => {
  const pts: P3[] = [
    [0, 0, 0],
    [4, 3, 0],
    [8, 0, 1],
  ];

  it("is the curve the engine draws (the same numbers core/tests/small_tools.rs checks)", () => {
    const open = splinePoints(pts, false, 2);
    const want: P3[] = [
      [0, 0, 0],
      [2.0024273571957143, 1.871341025903462, -0.06158675133444605],
      [4, 3, 0],
      [6.002475428341481, 1.8786950274558634, 0.4371935906333746],
      [8, 0, 1],
    ];
    expect(open).toHaveLength(want.length);
    want.forEach((w, i) => expect(close(open[i], w), `point ${i}: ${open[i]}`).toBe(true));
    const closed = splinePoints(pts, true, 2);
    expect(closed).toHaveLength(7);
    expect(close(closed[1], [1.4351977464294634, 1.7061299373954504, -0.10495527126222551])).toBe(true);
    expect(close(closed[5], [3.9925959761097607, -0.5290502671959056, 0.5872495415463711])).toBe(true);
    expect(close(closed[6], closed[0])).toBe(true);
  });

  it("goes through every clicked point and has the asked number of pieces", () => {
    const many: P3[] = [[0, 0, 0], [2, 3, 0], [5, 1, 1], [8, 4, 0.5], [10, 0, 0]];
    const out = splinePoints(many, false, 6);
    expect(out).toHaveLength(4 * 6 + 1);
    many.forEach((p, i) => expect(close(out[i * 6], p)).toBe(true));
  });

  it("ignores repeated clicks on one spot and gives back what it cannot curve", () => {
    expect(splinePoints([[1, 1, 0], [1, 1, 0]], false, 12)).toHaveLength(1);
    expect(splinePoints([[1, 1, 0]], false, 12)).toHaveLength(1);
    expect(splinePoints([[0, 0, 0], [0, 0, 0], [5, 0, 0]], false, 4)).toHaveLength(5);
    // two points closed are not a loop yet
    expect(splinePoints([[0, 0, 0], [4, 0, 0]], true, 4)).toHaveLength(2);
    // a first point clicked again at the end is the same loop
    const loop = splinePoints([[0, 0, 0], [4, 0, 0], [4, 4, 0], [0, 0, 0]], true, 3);
    expect(loop).toHaveLength(3 * 3 + 1);
  });

  it("takes a typed count as a whole number between 1 and 256", () => {
    expect(DEFAULT_SPLINE_SEGMENTS).toBe(12);
    expect(segmentCount(24)).toBe(24);
    expect(segmentCount(0)).toBe(1);
    expect(segmentCount(2.6)).toBe(3);
    expect(segmentCount(100000)).toBe(MAX_SPAN_SEGMENTS);
    expect(segmentCount(NaN)).toBeNull();
    expect(splinePoints(pts, false, 100000)).toHaveLength(2 * MAX_SPAN_SEGMENTS + 1);
  });
});

describe("a curve with sharp corners (#939)", () => {
  const pts: P3[] = [[0, 0, 0], [0, 1, 0], [2, 1, 0], [2, 0, 0], [1.4, 0.1, 0], [0.7, 0.4, 0]];
  it("is one straight edge between two corners, and curved elsewhere", () => {
    const { line, spans } = corneredPoints(pts, [true, true, true, true, false, false], true, 12);
    expect(line).toHaveLength(3 + 36 + 1);
    expect(line.slice(0, 4)).toEqual(pts.slice(0, 4));
    expect(line.at(-1)).toEqual(pts[0]);
    expect(spans).toHaveLength(line.length - 1);
    expect([spans[0], spans[2], spans[3], spans[14], spans[15], spans.at(-1)]).toEqual([0, 2, 3, 3, 4, 5]);
  });
  it("counts from the first point even when that is not a corner, and ignores a corner at an open end", () => {
    const { line, spans } = corneredPoints(pts, [false, true, false, true, false, false], true, 4);
    expect([line[0], line.at(-1), spans[0], spans.at(-1)]).toEqual([pts[0], pts[0], 0, 5]);
    expect(corneredPoints(pts, [true, false, false, false, false, true], false, 4).line).toEqual(splinePoints(pts, false, 4));
  });
});
