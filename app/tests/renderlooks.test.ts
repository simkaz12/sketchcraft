// The Render dialog's Looks (#593, "Render with Blender presets"): each sets the light, sky, warmth, haze and the sun's
// height; the dialog knows which look it's in (and none once something is moved); and a Blender render is sent the
// dialog's sun and sky, scaled so the defaults are Blender's defaults, with the warmth and haze.
import { expect, it } from "vitest";
import { farCamera, renderClock, readSceneRender, blenderLook, lookOf, LOOKS, RENDER_DEFAULTS } from "../src/renderlooks";
import en from "../src/locale-en";

it("has day and night looks, each a label and every setting in range", () => {
  expect(LOOKS.map((l) => l.id)).toEqual(["clear", "golden", "overcast", "hazy", "blue", "night", "moon", "lamps"]);
  for (const { label, set } of LOOKS) {
    expect((en as Record<string, string>)[label]).toBeTruthy();
    expect(set.ev).toBeGreaterThanOrEqual(-3);
    expect(set.ev).toBeLessThanOrEqual(3);
    expect(set.sun).toBeGreaterThanOrEqual(0);
    expect(set.sun).toBeLessThanOrEqual(8);
    expect(set.sky).toBeGreaterThanOrEqual(0);
    expect(set.sky).toBeLessThanOrEqual(4);
    expect(Math.abs(set.warmth)).toBeLessThanOrEqual(1);
    expect(set.haze).toBeGreaterThanOrEqual(0);
    expect(set.haze).toBeLessThanOrEqual(1);
    expect(set.alt).toBeGreaterThan(0);
    expect(set.alt).toBeLessThan(90);
  }
});

it("knows the look it's in, and none once a slider or the sun moves", () => {
  const hazy = LOOKS.find((l) => l.id === "hazy")!.set;
  const { alt, ...rest } = hazy;
  const adv = { ...RENDER_DEFAULTS, ...rest };
  expect(lookOf(adv, alt)).toBe("hazy");
  // the real sun: its height isn't the look's to set
  expect(lookOf(adv, null)).toBe("hazy");
  expect(lookOf(adv, alt + 5)).toBe("");
  expect(lookOf({ ...adv, haze: 0.55 }, alt)).toBe("");
  // the defaults are the clear day
  expect(lookOf(RENDER_DEFAULTS, 45)).toBe("clear");
});

it("sends Blender the dialog's sun and sky, its defaults at the dialog's, with the warmth and haze", () => {
  const at = blenderLook(RENDER_DEFAULTS);
  // Blender's own defaults (render_blender's sun 2.0 and sky 0.15)
  expect(at.sun_strength).toBeCloseTo(2, 9);
  expect(at.sky_strength).toBeCloseTo(0.15, 9);
  expect(at).toMatchObject({ warmth: 0, haze: 0 });
  const doubled = blenderLook({ ...RENDER_DEFAULTS, sun: 4.8, sky: 2, warmth: 0.5, haze: 0.3 });
  expect(doubled.sun_strength).toBeCloseTo(4, 9);
  expect(doubled.sky_strength).toBeCloseTo(0.3, 9);
  expect(doubled).toMatchObject({ warmth: 0.5, haze: 0.3 });
});

it("offers darkness, directional moonlight and lamps alone", () => {
  const look = (id: string) => LOOKS.find((item) => item.id === id)!.set;
  expect(look("night").sun).toBe(0);
  expect(look("night").sky).toBeLessThan(0.1);
  expect(look("moon").sun).toBeGreaterThan(0);
  expect(look("moon").warmth).toBeLessThan(0);
  expect(look("lamps")).toMatchObject({ sun: 0, sky: 0 });
});

it("round trips a scene's portable render settings, including midnight", () => {
  const saved = { previewLong: 512, quality: "good", sunMode: "real", az: 175, alt: 17, date: "2026-12-19", minutes: 0, utcOffset: -3,
    settings: { ...RENDER_DEFAULTS, size: "custom", width: 1600, height: 1000, sky: 1.09, sun: 0, ev: 1.8, bounces: 5 } };
  expect(readSceneRender(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  expect(renderClock(saved.minutes)).toBe("00:00");
  expect(renderClock(1425)).toBe("23:45");
  expect(readSceneRender(undefined)).toBeUndefined();
  expect(readSceneRender({ settings: null })).toBeUndefined();
  const bad = readSceneRender({ quality: "huge", sunMode: "bad", settings: { ev: 20, size: [], width: 1e20, out: "file", groundColor: "red", ground: 9 } });
  expect(bad?.settings).toEqual(RENDER_DEFAULTS);
  expect(bad?.quality).toBe("preview");
  expect(bad?.previewLong).toBe(960);
});

it("renders a parallel view from far off through a narrow lens, showing as much at the target", () => {
  const c = { eye: [0, -10, 1] as [number, number, number], target: [0, 0, 1] as [number, number, number], fov: 40 };
  const f = farCamera(c);
  const tall = (x: typeof c) => 2 * Math.hypot(...x.eye.map((e, i) => e - x.target[i])) * Math.tan((x.fov * Math.PI) / 360);
  expect(f.fov).toBe(1);
  expect(tall(f)).toBeCloseTo(tall(c), 9);
  expect([f.eye[0], f.eye[2], f.target]).toEqual([0, 1, c.target]);
});
