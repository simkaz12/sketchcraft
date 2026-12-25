import { describe, expect, it } from "vitest";
import { hasSharedOutside, replaceCommand, replaceItems } from "../src/componentactions";
import type { Scene } from "../src/engine";

const scene = (placed: [number, number][], components: { id: number; placed: number; inside?: number }[]) =>
  ({
    instances: placed.map(([id, component]) => ({ id, component })),
    components: components.map((c) => ({ name: "", ...c })),
  }) as unknown as Scene;

describe("Make unique is offered", () => {
  const two = scene(
    [
      [1, 10],
      [2, 10],
      [3, 20],
    ],
    [
      { id: 10, placed: 2 },
      { id: 20, placed: 1 },
    ],
  );

  it("when a picked component is also placed outside the selection", () => {
    expect(hasSharedOutside(two, [1])).toBe(true);
    expect(hasSharedOutside(two, [1, 3])).toBe(true);
  });

  it("not when every placement is picked, or nothing is", () => {
    expect(hasSharedOutside(two, [1, 2])).toBe(false);
    expect(hasSharedOutside(two, [1, 2, 3])).toBe(false);
    expect(hasSharedOutside(two, [3])).toBe(false);
    expect(hasSharedOutside(two, [])).toBe(false);
  });

  it("counting placements inside other components", () => {
    expect(hasSharedOutside(scene([[1, 10]], [{ id: 10, placed: 1, inside: 2 }]), [1])).toBe(true);
  });
});

describe("Replace selected", () => {
  it("names the tile's source", () => {
    expect(replaceCommand("component:7", [1, 2])).toEqual({ cmd: "replace_component", ids: [1, 2], component: 7 });
    expect(replaceCommand("file:/lib/a:b.sketchcraft", [1])).toEqual({ cmd: "replace_component_file", ids: [1], path: "/lib/a:b.sketchcraft" });
    expect(replaceCommand("bench", [1])).toEqual({ cmd: "replace_component", ids: [1], asset: "bench" });
  });

  it("offers automatic placement first, then keep bottom", () => {
    const sent: Record<string, unknown>[] = [];
    const items = replaceItems("component:7", [1], (command) => sent.push(command));
    for (const item of items) item.run?.();

    expect(items.map((item) => item.labelId)).toEqual(["library.replaceSelected", "library.replaceSelectedBottom"]);
    expect(items.map((item) => item.tipId)).toEqual([undefined, "library.replaceSelectedBottomTip"]);
    expect(sent).toEqual([
      { cmd: "replace_component", ids: [1], component: 7 },
      { cmd: "replace_component", ids: [1], component: 7, align: "bottom" },
    ]);
  });
});
