import { describe, expect, it } from "vitest";
import { changedAttrs, lengthAttr, lengthAttrs, moveCommand, onePart, refusedLength, resizeCommand } from "../src/partsize";
import { parseLengths, parseOneLength } from "../src/units";

const sel = (instances: number[], groups: number[] = []) => ({ faces: [], edges: [], groups, instances });

describe("the Size field", () => {
  it("takes a part's own size only when one component alone is picked", () => {
    expect(onePart(sel([7]))).toBe(7);
    expect(onePart(sel([7, 8]))).toBeNull();
    expect(onePart(sel([7], [1]))).toBeNull();
    expect(onePart(sel([]))).toBeNull();
  });

  it("asks for an absolute size of one component along its own axes", () => {
    expect(resizeCommand([7], 2, 0.9, true)).toEqual({ cmd: "scale", ids: [7], to: { axis: 2, size: 0.9 }, keep_contact: true, local: true });
  });

  it("asks for an absolute size of anything else on the model's axes", () => {
    expect(resizeCommand([1, 2], 0, 3, false)).toEqual({ cmd: "scale", ids: [1, 2], to: { axis: 0, size: 3 }, keep_contact: true });
  });
});

describe("the Attributes editor", () => {
  it("writes only the rows that changed, so an untouched length keeps the part's scale", () => {
    const shown = { lenz: "0.9", material: "oak" };
    expect(changedAttrs({ LenZ: "0.9", material: "ash", leny: "0.4", gone: "" }, shown)).toEqual({ material: "ash", leny: "0.4", gone: "" });
  });
});

describe("a single length field", () => {
  const read = (text: string, units = "mm") => +parseOneLength(text, units).toFixed(6);

  it("reads a decimal comma and units in the model's display units", () => {
    expect(read("650,5")).toBe(0.6505);
    expect(read("0,6", "m")).toBe(0.6);
    expect(read("-0,6", "m")).toBe(-0.6);
    expect(read("450mm", "m")).toBe(0.45);
    expect(read("60cm")).toBe(0.6);
    expect(read("0.6m")).toBe(0.6);
    expect(read("12,5 cm")).toBe(0.125);
  });

  it("gives no number for what it can't read", () => {
    for (const bad of ["", "abc", "650,", "8, 12", "1,2,3", "1.000,5", "60xx"]) expect(parseOneLength(bad, "mm"), bad).toBeNaN();
  });

  it("refuses a comma with exactly three digits after it, which could mean thousands", () => {
    for (const bad of ["1,500", "-1,500", "0,125", ",500", "1,500mm", "1,500 m"]) expect(parseOneLength(bad, "mm"), bad).toBeNaN();
  });

  it("still reads other decimal commas, and the same numbers without one", () => {
    expect(read("0,6", "m")).toBe(0.6);
    expect(read("650,5")).toBe(0.6505);
    expect(read("12,25", "m")).toBe(12.25);
    expect(read("1,5", "m")).toBe(1.5);
    expect(read("1,5000", "m")).toBe(1.5);
    expect(read("1500")).toBe(1.5);
  });

  it("leaves the measurements box's lists as they were", () => {
    expect(parseLengths("8,12", "m")).toEqual([8, 12]);
  });
});

describe("the Longest side field", () => {
  it("asks for the longest side", () => {
    expect(resizeCommand([7], "longest", 0.75, true)).toEqual({ cmd: "scale", ids: [7], to: { axis: "longest", size: 0.75 }, keep_contact: true, local: true });
  });
});

describe("a typed lenx, leny or lenz", () => {
  it("is written in metres when it has a unit or a decimal comma", () => {
    expect(lengthAttrs({ lenz: "450mm", lenx: "0,6", LenY: "60 cm" })).toEqual({ lenz: "0.45", lenx: "0.6", LenY: "0.6" });
    expect(lengthAttr("lenz", "9mm")).toBe("0.009");
  });

  it("passes numbers, formulas and unreadable text to the engine as typed", () => {
    for (const typed of ["0.4", "=lenx/2", "lenx/2", "min(1,2)", "parent!width", "1/2", "abc", "3e-1", ""]) expect(lengthAttr("lenz", typed)).toBe(typed);
  });

  it("is refused when its comma could mean thousands", () => {
    expect(refusedLength({ material: "1,500", lenx: "0,6", LenZ: "1,500mm" })).toBe("1,500mm");
    expect(refusedLength({ lenz: "1,500" })).toBe("1,500");
  });

  it("is not refused for formulas, other attributes or readable lengths", () => {
    for (const typed of ["=min(1,500)", "min(1,500)", "12,25", "1500", "abc"]) expect(refusedLength({ lenz: typed }), typed).toBeUndefined();
    expect(refusedLength({ material: "1,500" })).toBeUndefined();
  });

  it("leaves other attributes alone", () => {
    expect(lengthAttr("material", "0,6")).toBe("0,6");
  });
});

describe("the Position fields", () => {
  it("asks for an absolute low corner", () => {
    expect(moveCommand([7], 1, 5)).toEqual({ cmd: "move", ids: [7], to: { axis: 1, value: 5 } });
  });
});
