import { describe, expect, it } from "vitest";
import { allowed, compare, hear, listed, notSignedIn, opensAll, type Part, type Turn } from "../src/agentchat";

const turn: Turn = { ask: "x", said: [], steps: [], changes: [], state: "working", began: 0 };
const name = (id: number) => (id === 28 ? "Drive" : null);
const size = (e: number[]) => e.join("×");
const part = (id: number, name: string, extent = [1, 1, 1], material: string | null = null): Part => ({ id, name, extent, material });

describe("what the agent says", () => {
  it("shows its words and steps, and ends in done, stopped or failed", () => {
    let t = hear(turn, { kind: "text", text: "Done." }, name);
    t = hear(t, { kind: "step", looking: false, commands: ["a", "b"] }, name);
    expect([t.said, t.steps]).toEqual([["Done."], ["a", "b"]]);
    expect(hear(t, { kind: "done", ok: true }, name).state).toBe("done");
    expect(hear(t, { kind: "done", ok: false, stopped: true }, name).state).toBe("stopped");
    expect(hear(t, { kind: "done", ok: false, error: "Not logged in" }, name)).toMatchObject({ state: "failed", error: "Not logged in" });
    const cut = hear(t, { kind: "unconnected" }, name);
    expect(hear(cut, { kind: "done", ok: true }, name)).toMatchObject({ state: "failed", error: "unconnected" });
  });
  it("names what it wants from the model, never from the agent, and drops ids that aren't there", () => {
    const t = hear(turn, { kind: "needs", ids: [28, 99] }, name);
    expect(t.wants?.things).toEqual([{ kind: "object", id: 28, name: "Drive" }]);
    expect(hear(turn, { kind: "needs", ids: [99] }, name).wants).toBeUndefined();
    const again = hear(t, { kind: "refused", word: "outside", things: [{ kind: "object", id: 28, name: "Drive" }] }, name);
    expect(again.wants?.things).toHaveLength(1);
  });
  it("knows a missing sign-in from another failure", () => {
    expect(notSignedIn("Not logged in · Please run /login")).toBe(true);
    expect(notSignedIn("overloaded")).toBe(false);
  });
});

describe("what a yes allows", () => {
  const car = { id: 1, name: "Car" };
  it("adds just the named things to the pin", () => {
    expect(allowed({ things: [{ kind: "object", id: 28, name: "Drive" }] }, [car])).toEqual({ pins: [car, { id: 28, name: "Drive" }], mayDelete: [], mayDeleteAlso: [] });
  });
  it("lets go of the pin only when something without an id is meant, still without deleting", () => {
    expect(allowed({ things: [{ kind: "material", name: "Red" }] }, [car])).toEqual({ pins: [], mayDelete: [], mayDeleteAlso: [] });
    expect(opensAll({ things: [{ kind: "material", name: "Red" }] }, [car])).toBe(true);
    expect(opensAll({ things: [{ kind: "object", id: 28, name: "Drive" }] }, [car])).toBe(false);
  });
  it("allows deleting only what was named, and only when that was asked", () => {
    expect(allowed({ delete: true, things: [{ kind: "object", id: 28, name: "Drive" }] }, [])).toEqual({ pins: [], mayDelete: [28], mayDeleteAlso: [] });
    expect(allowed({ delete: true, things: [{ kind: "setting", name: "Plans", key: "sheet:1f" }] }, [])).toEqual({ pins: [], mayDelete: [], mayDeleteAlso: ["sheet:1f"] });
    // a yes to a change is none to deleting
    expect(allowed({ things: [{ kind: "loose", name: "", key: "loose" }] }, []).mayDeleteAlso).toEqual([]);
    expect(listed(["note", "note", "Plans"])).toBe("note, Plans");
    expect(allowed({ things: [] }, [])).toEqual({ pins: [], mayDelete: [], mayDeleteAlso: [] });
    expect(allowed({ delete: true, things: [{ kind: "object", id: 1, name: "Car" }] }, [car])).toEqual({ pins: [car], mayDelete: [1], mayDeleteAlso: [] });
  });
  it("offers no yes when the agent names nothing", () => {
    expect(hear(turn, { kind: "needs", ids: [], delete: true }, name).wants).toBeUndefined();
  });
});

describe("what changed", () => {
  it("tells size, material and name, before and after", () => {
    expect(compare([part(1, "Car", [4.4, 1.8, 1.4], "Red")], [part(1, "Car", [5.2, 1.8, 1.4], "Green")], size)).toEqual([
      { kind: "size", of: undefined, was: "4.4×1.8×1.4", now: "5.2×1.8×1.4" },
      { kind: "material", of: undefined, was: "Red", now: "Green" },
    ]);
    expect(compare([part(1, "Car")], [part(1, "Car")], size)).toEqual([]);
  });
  it("tells a move, but not one that came with a new size", () => {
    const at = (x: number, w = 1): Part => ({ ...part(1, "Car", [w, 1, 1]), origin: [x, 0, 0] });
    expect(compare([at(0)], [at(-2)], size)).toEqual([{ kind: "moved", of: undefined, now: "2" }]);
    expect(compare([at(0)], [at(-2, 3)], size).map((r) => r.kind)).toEqual(["size"]);
  });
  it("counts what came and went", () => {
    expect(compare([part(1, "Car"), part(9, "Old")], [part(1, "Car"), part(2, "Wheel"), part(3, "Wheel")], size)).toEqual([
      { kind: "added", now: "2 × Wheel" },
      { kind: "removed", now: "Old" },
    ]);
  });
});
