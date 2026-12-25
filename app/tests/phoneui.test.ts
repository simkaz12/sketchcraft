import { expect, it } from "vitest";
import { stripTools, toolSections } from "../src/phoneui";
import { WORKSPACES } from "../src/workspace";

const all = () => true;

it("keeps five tools under the thumb in every workspace that draws", () => {
  for (const id of ["model", "arch", "design", "previz", "animate"] as const) {
    const five = stripTools(id, "select", all);
    expect(five).toHaveLength(5);
    expect(five[0]).toBe("select");
  }
  expect(stripTools("layout", "select", all)).toEqual([]);
});

it("gives the last place to a tool picked from the whole list, and to nothing that isn't a tool there", () => {
  expect(stripTools("model", "circle", all)).toEqual(["select", "line", "rect", "push", "circle"]);
  expect(stripTools("model", "line", all)).toEqual(["select", "line", "rect", "push", "move"]);
  expect(stripTools("model", "vpaint", () => false)).toEqual(["select", "line", "rect", "push", "move"]);
});

it("lists every tool of a workspace once, under a name", () => {
  for (const w of WORKSPACES) {
    const ids = w.tools.flat();
    const listed = toolSections(ids).flatMap((s) => s.ids);
    expect(new Set(listed)).toEqual(new Set(ids));
    expect(listed).toHaveLength(new Set(ids).size);
  }
});
