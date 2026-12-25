// The Render dialog's settings past quality and sun, its Looks (light, sky, warmth, haze and the sun's height set
// together), and what a Blender render is sent for them.

/** Render settings past quality and sun (the dialog's "More settings"). */
export interface RenderSettings {
  size: string;
  width: number;
  height: number;
  ev: number;
  sun: number;
  sky: number;
  warmth: number;
  bounces: number;
  backdrop: "sky" | "color";
  backdropColor: string;
  ground: boolean;
  groundColor: string;
  denoise: boolean;
  /** mist in the distance, 0–1 (Blender renders only) */
  haze: number;
}
export const RENDER_DEFAULTS: RenderSettings = { size: "quality", width: 1920, height: 1080, ev: 0, sun: 2.4, sky: 1, warmth: 0, bounces: 6, backdrop: "sky", backdropColor: "#ffffff", ground: true, groundColor: "#94948c", denoise: true, haze: 0 };

/** A look: the light, sky, warmth, haze and the sun's height (`alt`, degrees) set together. */
export type LookSettings = Pick<RenderSettings, "ev" | "sun" | "sky" | "warmth" | "haze"> & { alt: number };
export const LOOKS: { id: string; label: string; set: LookSettings }[] = [
  { id: "clear", label: "render.look.clear", set: { ev: 0, sun: 2.4, sky: 1, warmth: 0, haze: 0, alt: 45 } },
  { id: "golden", label: "render.look.golden", set: { ev: 0.3, sun: 2.2, sky: 0.7, warmth: 0.75, haze: 0.2, alt: 8 } },
  { id: "overcast", label: "render.look.overcast", set: { ev: 0.4, sun: 0.3, sky: 2.2, warmth: -0.1, haze: 0.3, alt: 50 } },
  { id: "hazy", label: "render.look.hazy", set: { ev: 0.2, sun: 2.6, sky: 1.2, warmth: 0.25, haze: 0.5, alt: 30 } },
  { id: "blue", label: "render.look.blue", set: { ev: 0.8, sun: 0.15, sky: 0.6, warmth: -0.75, haze: 0.15, alt: 3 } },
  { id: "night", label: "render.look.night", set: { ev: -0.5, sun: 0, sky: 0.04, warmth: -0.5, haze: 0, alt: 15 } },
  { id: "moon", label: "render.look.moon", set: { ev: 0, sun: 0.18, sky: 0.08, warmth: -1, haze: 0, alt: 35 } },
  { id: "lamps", label: "render.look.lamps", set: { ev: 0, sun: 0, sky: 0, warmth: 0, haze: 0, alt: 35 } },
];
const LOOK_KEYS = ["ev", "sun", "sky", "warmth", "haze"] as const;

/** the look these settings are ("" for none); `alt` counts only when the sun's height is in use (null: it isn't) */
export const lookOf = (adv: RenderSettings, alt: number | null) =>
  LOOKS.find(({ set }) => LOOK_KEYS.every((k) => Math.abs(adv[k] - set[k]) < 1e-6) && (alt == null || Math.abs(alt - set.alt) < 1e-6))?.id ?? "";

/**
 * Blender's sun and sky for the dialog's: the same at the defaults (the path tracer's sun 2.4 is Blender's 2, and its
 * sky 1 is Blender's physical sky at 0.15, which is far brighter), and in step when they move.
 */
const BLENDER_SUN_PER = 2.0 / 2.4;
const BLENDER_SKY_PER = 0.15;
export const blenderLook = (adv: RenderSettings) => ({ sun_strength: adv.sun * BLENDER_SUN_PER, sky_strength: adv.sky * BLENDER_SKY_PER, warmth: adv.warmth, haze: adv.haze });

/** The renders have only a perspective camera. A parallel view is rendered from very far away through a very narrow lens,
 *  which shows the same thing: as much at the target, with nothing getting smaller with distance (#942). */
export function farCamera<C extends { eye: [number, number, number]; target: [number, number, number]; fov: number }>(c: C): C {
  const NARROW = 1;
  if (!(c.fov > NARROW)) return c;
  const k = Math.tan((c.fov * Math.PI) / 360) / Math.tan((NARROW * Math.PI) / 360);
  return { ...c, eye: c.eye.map((e, i) => c.target[i] + (e - c.target[i]) * k) as [number, number, number], fov: NARROW };
}

export const renderClock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The portable, non-executable part of the Render dialog stored in a saved view's style.
 * The HDRI image stays on the model. The engine restores its rotation and strength on show_view. */
export interface SceneRender {
  settings: RenderSettings;
  quality: string;
  previewLong?: number;
  sunMode: "view" | "manual" | "real";
  az: number;
  alt: number;
  date: string;
  minutes: number;
  utcOffset?: number;
}

/** Scene styles come from files. Only accept dialog values, never file paths or arbitrary command options. */
export function readSceneRender(raw: unknown): SceneRender | undefined {
  if (!raw || typeof raw !== "object") return;
  const r = raw as Partial<SceneRender>;
  const s = r.settings;
  if (!s || typeof s !== "object") return;
  const n = (x: unknown, min: number, max: number, fallback: number) =>
    typeof x === "number" && Number.isFinite(x) && x >= min && x <= max ? x : fallback;
  const color = (x: unknown, fallback: string) => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x) ? x : fallback;
  const d = RENDER_DEFAULTS;
  return {
    previewLong: r.previewLong === 512 ? 512 : 960,
    quality: r.quality === "good" || r.quality === "final" ? r.quality : "preview",
    sunMode: r.sunMode === "real" || r.sunMode === "manual" ? r.sunMode : "view",
    az: n(r.az, 0, 359, 200), alt: n(r.alt, 1, 85, 35),
    date: typeof r.date === "string" && /^\d{4}-\d\d-\d\d$/.test(r.date) && Number.isFinite(Date.parse(r.date)) ? r.date : new Date().toISOString().slice(0, 10),
    minutes: Math.round(n(r.minutes, 0, 1439, 900)),
    utcOffset: typeof r.utcOffset === "number" && Math.abs(r.utcOffset) <= 14 ? r.utcOffset : undefined,
    settings: {
      size: ["quality", "hd", "4k", "square", "portrait", "custom"].includes(s.size) ? s.size : d.size,
      width: Math.round(n(s.width, 16, 4096, d.width)), height: Math.round(n(s.height, 16, 4096, d.height)),
      ev: n(s.ev, -3, 3, d.ev), sun: n(s.sun, 0, 8, d.sun), sky: n(s.sky, 0, 4, d.sky),
      warmth: n(s.warmth, -1, 1, d.warmth), haze: n(s.haze, 0, 1, d.haze),
      bounces: Math.round(n(s.bounces, 1, 12, d.bounces)),
      backdrop: s.backdrop === "color" ? "color" : "sky", backdropColor: color(s.backdropColor, d.backdropColor),
      ground: s.ground !== false, groundColor: color(s.groundColor, d.groundColor), denoise: s.denoise !== false,
    },
  };
}
