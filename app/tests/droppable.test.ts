import { describe, expect, it } from "vitest";
import { isDroppable } from "../src/modelpath";

describe("isDroppable", () => {
  it("takes models, whatever the case of the ending", () => {
    for (const n of ["house.sketchcraft", "Untitled2.skp", "HOUSE.SKP", "sheet.layout", "a.gltf", "b.glb"]) expect(isDroppable(n), n).toBe(true);
  });
  it("leaves everything else to File > Import", () => {
    for (const n of ["photo.png", "house.skp.zip", "house.skb", "skp", "plan.dxf", ""]) expect(isDroppable(n), n).toBe(false);
  });
});
