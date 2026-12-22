import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_NAVLIB, NAVLIB_KEY, loadNavlibSettings, navlibSettings } from "../src/navlibsettings";

describe("navlib settings", () => {
  let data: Map<string, string>;
  beforeEach(() => {
    data = new Map();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  });
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("starts by turning around the point under the cursor, with that point shown", () => {
    expect(loadNavlibSettings()).toEqual({ pivot: "cursor", showPivot: true });
    expect(DEFAULT_NAVLIB).toEqual({ pivot: "cursor", showPivot: true });
  });

  it("falls back to the defaults on junk, one value at a time", () => {
    for (const junk of ["{not json", "null", "5", '"x"', "[]"]) {
      data.set(NAVLIB_KEY, junk);
      expect(loadNavlibSettings()).toEqual(DEFAULT_NAVLIB);
    }
    data.set(NAVLIB_KEY, JSON.stringify({ pivot: "sideways", showPivot: false }));
    expect(loadNavlibSettings()).toEqual({ pivot: "cursor", showPivot: false });
    data.set(NAVLIB_KEY, JSON.stringify({ pivot: "selection", showPivot: "no" }));
    expect(loadNavlibSettings()).toEqual({ pivot: "selection", showPivot: true });
  });

  it("saves a change at once, reads it back and tells listeners", () => {
    let told = 0;
    const off = navlibSettings.subscribe(() => told++);

    navlibSettings.set({ pivot: "centre", showPivot: false });

    expect(navlibSettings.get()).toEqual({ pivot: "centre", showPivot: false });
    expect(loadNavlibSettings()).toEqual({ pivot: "centre", showPivot: false });
    expect(told).toBe(1);

    off();
    navlibSettings.set({ ...DEFAULT_NAVLIB });
    expect(told).toBe(1);
  });
});
