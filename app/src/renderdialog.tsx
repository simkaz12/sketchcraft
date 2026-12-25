// The Render dialog: quality, size, sun and light settings, and the progressive render.
import { useEffect, useRef, useState } from "react";
import { blenderHere, exec, renderPass, type Scene } from "./engine";
import { HDRI_STRENGTH_MAX, readHdriFile } from "./hdri";
import type { Run } from "./panelkit";
import { savedSettings } from "./skins";
import { pickSave, pickBlender, pickFolder } from "./files";
import { animRange, cameraKeyed, hasKeys, type AnimData } from "./anim";
import { blenderArg, blenderProblem, blenderProblemOnOpen, blenderState, locateBlender, type BlenderState } from "./blenderpath";
import type { Cam } from "./Viewport";
import { usePicture } from "./modelpreview";
import { SheetClose, SheetHead, useEscapeToClose } from "./sheet";
import { useLocale } from "./locale";
import { blenderLook, lookOf, LOOKS, RENDER_DEFAULTS, renderClock, type RenderSettings, type SceneRender } from "./renderlooks";

/** Give the click a paint before starting work, even when the first pass takes seconds.
 * Background windows can stop getting animation frames, so don't depend on them. */
function paintBeforeRender() {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 150);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.clearTimeout(timer);
      resolve();
    }));
  });
}

function elapsed(seconds: number) {
  if (seconds < 60) return seconds.toFixed(1) + " s";
  const two = (n: number) => String(Math.floor(n) % 60).padStart(2, "0");
  return (seconds >= 3600 ? Math.floor(seconds / 3600) + ":" : "") + two(seconds / 60) + ":" + two(seconds);
}

/** Tick independently of the engine and of the screen-reader status. */
function RenderClock({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const id = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(id);
  }, [since]);
  return <time role="timer">{elapsed(Math.max(0, now - since) / 1000)}</time>;
}

const RENDER_SIZES: { id: string; label: string; w?: number; h?: number }[] = [
  { id: "quality", label: "render.size.quality" },
  { id: "hd", label: "render.size.hd", w: 1920, h: 1080 },
  { id: "4k", label: "render.size.4k", w: 3840, h: 2160 },
  { id: "square", label: "render.size.square", w: 2048, h: 2048 },
  { id: "portrait", label: "render.size.portrait", w: 1080, h: 1350 },
  { id: "custom", label: "render.size.custom" },
];
const clampSize = (n: number) => Math.max(16, Math.min(4096, Math.round(Number.isFinite(n) ? n : 1024)));

/** Photoreal render of the current view: quality, sun, then save. */
/** More settings: remembered between renders on this computer. */
function useRenderSettings(initial?: RenderSettings) {
  const [adv, setAdvRaw] = useState<RenderSettings>(() => {
    return initial ?? savedSettings("sketchcraft.render", RENDER_DEFAULTS, { size: RENDER_SIZES.map((s) => s.id), backdrop: ["sky", "color"] });
  });
  const setAdv = (patch: Partial<RenderSettings>) =>
    setAdvRaw((a) => {
      const n = { ...a, ...patch };
      try {
        localStorage.setItem("sketchcraft.render", JSON.stringify(n));
      } catch {}
      return n;
    });
  return { adv, setAdv };
}

/** The sun for a render: placed for this view, set by hand, or the real sun at a date and time. */
function useSun(saved?: SceneRender) {
  const [initial] = useState(saved);
  const [sunMode, setSunMode] = useState<"view" | "manual" | "real">(initial?.sunMode ?? "view");
  const [az, setAz] = useState(initial?.az ?? 200);
  const [alt, setAlt] = useState(initial?.alt ?? 35);
  const [date, setDate] = useState(() => initial?.date ?? new Date().toISOString().slice(0, 10));
  const [minutes, setMinutes] = useState(initial?.minutes ?? 15 * 60);
  const [real, setReal] = useState<{ azimuth: number; altitude: number; located: boolean; lon: number; utc_offset: number } | null>(null);
  // this Mac's clock offset on that date (daylight saving included); used when
  // the site is in roughly the same timezone, else the engine guesses from longitude
  const savedOffset = initial?.date === date ? initial.utcOffset : undefined;
  const localOffset = -new Date(`${date}T12:00:00`).getTimezoneOffset() / 60;
  const offsetFor = (lon: number | undefined) => savedOffset != null ? { utc_offset: savedOffset } : (lon != null && Math.abs(lon / 15 - localOffset) < 1.6 ? { utc_offset: localOffset } : {});
  const clock = renderClock(minutes);
  const clock12 = `${((Math.floor(minutes / 60) + 11) % 12) + 1}:${String(minutes % 60).padStart(2, "0")} ${minutes < 720 ? "am" : "pm"}`;
  useEffect(() => {
    if (sunMode !== "real") return;
    let live = true;
    (async () => {
      // first ask where the site is, then where the sun is on its clock
      const probe = await exec({ cmd: "sun", date, time: clock });
      if (!live || !probe.ok) return;
      const r = await exec({ cmd: "sun", date, time: clock, ...offsetFor(probe.lon as number) });
      if (live && r.ok) setReal(r as unknown as { azimuth: number; altitude: number; located: boolean; lon: number; utc_offset: number });
    })();
    return () => {
      live = false;
    };
  }, [sunMode, date, clock]);
  const sunDown = sunMode === "real" && real != null && real.altitude <= 0;
  return { sunMode, setSunMode, az, setAz, alt, setAlt, date, setDate, minutes, setMinutes, real, clock, clock12, sunDown, offsetFor };
}

const compassOf = (a: number) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((a % 360) + 360) % 360 / 45) % 8];

/** The Sun choices: which sun, and its direction, height, date or time. */
function SunControls({ sun, busy, onLocation }: { sun: ReturnType<typeof useSun>; busy: boolean; onLocation?: () => void }) {
  const { t } = useLocale();
  const { sunMode, setSunMode, az, setAz, alt, setAlt, date, setDate, minutes, setMinutes, real, clock12, sunDown } = sun;
  const compass = compassOf(az);
  return (
    <>
        <div className="seg" role="radiogroup" aria-label={t("render.sun")}>
          {([["view", "render.sun.view", "render.sun.view.tip"], ["manual", "render.sun.manual", "render.sun.manual.tip"], ["real", "render.sun.real", "render.sun.real.tip"]] as const).map(([id, label, tip]) => (
            <button key={id} className={sunMode === id ? "on" : ""} onClick={() => setSunMode(id)} title={t(tip)} disabled={busy}>
              {t(label)}
            </button>
          ))}
        </div>
        {sunMode === "manual" && (
          <label className="field">
            <span>{t("render.sun.from").replace("{compass}", () => String(compass))}</span>
            <input type="range" min={0} max={359} value={az} onChange={(e) => setAz(Number(e.target.value))} />
          </label>
        )}
        {sunMode !== "real" && (
          <label className="field">
            <span>{t("render.sun.height").replace("{alt}", () => String(String(alt)))}</span>
            <input type="range" min={1} max={85} value={alt} onChange={(e) => setAlt(Number(e.target.value))} />
          </label>
        )}
        {sunMode === "real" && (
          <>
            <label className="field">
              <span>{t("render.date")}</span>
              <input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            </label>
            <label className="field">
              <span>{t("render.time").replace("{clock}", () => String(clock12))}</span>
              <input type="range" min={0} max={23 * 60 + 45} step={15} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
            </label>
            <span className="muted small">
              {real == null
                ? t("render.sun.finding")
                : sunDown
                  ? t("render.sun.down")
                  : t("render.sun.at").replace("{compass}", () => String(compassOf(real.azimuth))).replace("{alt}", () => String(String(Math.round(real.altitude))))}
              {real && !real.located && (
                <>
                  {t("render.sun.noLoc")}
                  {onLocation && (
                    <>
                      {" "}
                      <button className="link" onClick={onLocation}>
                        {t("menu.location")}
                      </button>
                    </>
                  )}
                </>
              )}
            </span>
          </>
        )}
    </>
  );
}

/** HDRI lighting: a .hdr picture lights the model in place of the plain sky (a model setting, so it is the same for the
 *  photoreal render, Render with Blender and Live render). */
function HdriControls({ hdri, run, busy, onToast }: { hdri: Scene["hdri"]; run: Run; busy: boolean; onToast: (t: string, bad?: boolean) => void }) {
  const { t } = useLocale();
  const pick = useRef<HTMLInputElement>(null);
  const choose = async (file: File) => {
    try {
      const r = await run({ cmd: "hdri", data: await readHdriFile(file) });
      if (r.ok) onToast(t("render.hdri.set"));
    } catch (e) {
      onToast(String(e), true);
    }
  };
  return (
    <div className="render-hdri" data-testid="render-hdri">
      <div className="render-hdri-file">
        <span title={t("render.hdri.tip")}>{t("render.hdri")}</span>
        <button className="btn small ghost" disabled={busy} onClick={() => pick.current?.click()} data-testid="render-hdri-choose">
          {t("render.hdri.choose")}
        </button>
        {hdri ? (
          <button className="btn small ghost" disabled={busy} onClick={() => run({ cmd: "hdri", clear: true })} data-testid="render-hdri-remove">
            {t("render.hdri.remove")}
          </button>
        ) : (
          <span>{t("render.hdri.none")}</span>
        )}
        <input
          ref={pick}
          type="file"
          accept=".hdr"
          hidden
          data-testid="render-hdri-file"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void choose(f);
          }}
        />
      </div>
      {hdri && (
        <>
          <label className="field">
            <span>{t("render.hdri.rotation").replace("{deg}", () => String(Math.round(hdri.rotation)))}</span>
            <input type="range" min={0} max={359} step={1} value={Math.round(hdri.rotation)} disabled={busy} onChange={(e) => run({ cmd: "hdri", rotation: Number(e.target.value) })} />
          </label>
          <label className="field">
            <span>{t("render.hdri.strength").replace("{v}", () => hdri.strength.toFixed(1))}</span>
            <input type="range" min={0} max={HDRI_STRENGTH_MAX} step={0.1} value={hdri.strength} disabled={busy} onChange={(e) => run({ cmd: "hdri", strength: Number(e.target.value) })} />
          </label>
        </>
      )}
    </div>
  );
}

/** The "More settings" fieldset: size, light, background and ground. */
function MoreSettings({ adv, setAdv, sun, busy, hdri, run, onToast }: { adv: RenderSettings; setAdv: (patch: Partial<RenderSettings>) => void; sun: ReturnType<typeof useSun>; busy: boolean; hdri: Scene["hdri"]; run: Run; onToast: (t: string, bad?: boolean) => void }) {
  const { t } = useLocale();
  // the real sun's height is the date and time's: a look leaves it be
  const altInUse = sun.sunMode !== "real";
  const look = lookOf(adv, altInUse ? sun.alt : null);
  const pickLook = (id: string) => {
    const l = LOOKS.find((x) => x.id === id);
    if (!l) return;
    const { alt, ...rest } = l.set;
    setAdv(rest);
    // Moonlight uses a cool directional light at a controllable angle, not a lunar ephemeris.
    if (id === "moon") sun.setSunMode("manual");
    if (id === "night" || id === "lamps") sun.setSunMode("view");
    if (altInUse || id === "moon" || id === "night" || id === "lamps") sun.setAlt(alt);
  };
  return (
      <fieldset className="render-more" disabled={busy}>
        <label className="field" title={t("render.look.tip")}>
          <span>{t("render.look")}</span>
          <select value={look} onChange={(e) => pickLook(e.target.value)} data-testid="render-look">
            {!look && <option value="">{t("render.look.custom")}</option>}
            {LOOKS.map((x) => (
              <option key={x.id} value={x.id}>
                {t(x.label)}
              </option>
            ))}
          </select>
        </label>
        <HdriControls hdri={hdri} run={run} busy={busy} onToast={onToast} />
        <label className="field">
          <span>{t("render.size")}</span>
          <select value={adv.size} onChange={(e) => setAdv({ size: e.target.value })}>
            {RENDER_SIZES.map((x) => (
              <option key={x.id} value={x.id}>
                {t(x.label)}
              </option>
            ))}
          </select>
        </label>
        {adv.size === "custom" && (
          <div className="row gap">
            <label className="field">
              <span>{t("render.width")}</span>
              <input type="number" min={16} max={4096} value={adv.width} onChange={(e) => setAdv({ width: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>{t("render.height")}</span>
              <input type="number" min={16} max={4096} value={adv.height} onChange={(e) => setAdv({ height: Number(e.target.value) })} />
            </label>
          </div>
        )}
        <label className="field" title={t("render.ev.tip")}>
          <span>{t("render.ev").replace("{ev}", () => String(`${adv.ev > 0 ? "+" : ""}${adv.ev.toFixed(1)}`))}</span>
          <input type="range" min={-3} max={3} step={0.1} value={adv.ev} onChange={(e) => setAdv({ ev: Number(e.target.value) })} />
        </label>
        <label className="field" title={t("render.sunlight.tip")}>
          <span>{t("render.sunlight").replace("{v}", () => String(adv.sun.toFixed(2)))}</span>
          <input type="range" min={0} max={8} step={0.01} value={adv.sun} onChange={(e) => setAdv({ sun: Number(e.target.value) })} />
        </label>
        <label className="field" title={t("render.sky.tip")}>
          <span>{t("render.sky").replace("{v}", () => String(adv.sky.toFixed(2)))}</span>
          <input type="range" min={0} max={4} step={0.01} value={adv.sky} onChange={(e) => setAdv({ sky: Number(e.target.value) })} />
        </label>
        <label className="field" title={t("render.warmth.tip")}>
          <span>{t("render.warmth").replace("{w}", () => String(t(adv.warmth < -0.15 ? "render.warmth.cool" : adv.warmth > 0.15 ? "render.warmth.warm" : "render.warmth.daylight")))}</span>
          <input type="range" min={-1} max={1} step={0.05} value={adv.warmth} onChange={(e) => setAdv({ warmth: Number(e.target.value) })} />
        </label>
        <label className="field" title={t("render.haze.tip")}>
          <span>{t("render.haze").replace("{v}", () => String(adv.haze.toFixed(2)))}</span>
          <input type="range" min={0} max={1} step={0.05} value={adv.haze} onChange={(e) => setAdv({ haze: Number(e.target.value) })} />
        </label>
        <label className="field" title={t("render.bounces.tip")}>
          <span>{t("render.bounces").replace("{n}", () => String(String(adv.bounces)))}</span>
          <input type="range" min={1} max={12} step={1} value={adv.bounces} onChange={(e) => setAdv({ bounces: Number(e.target.value) })} />
        </label>
        <div className="field">
          <span>{t("render.background")}</span>
          <div className="row gap">
            <div className="seg">
              <button className={adv.backdrop === "sky" ? "on" : ""} onClick={() => setAdv({ backdrop: "sky" })}>
                {t("render.bg.sky")}
              </button>
              <button className={adv.backdrop === "color" ? "on" : ""} onClick={() => setAdv({ backdrop: "color" })} title={t("render.bg.color.tip")}>
                {t("render.bg.color")}
              </button>
            </div>
            {adv.backdrop === "color" && <input type="color" aria-label={t("render.bg.colorAria")} value={adv.backdropColor} onChange={(e) => setAdv({ backdropColor: e.target.value })} />}
          </div>
        </div>
        <div className="field">
          <span>{t("render.ground")}</span>
          <div className="row gap">
            <label className="field check">
              <input type="checkbox" checked={adv.ground} onChange={(e) => setAdv({ ground: e.target.checked })} /> {t("render.ground.show")}
            </label>
            {adv.ground && <input type="color" aria-label={t("render.ground.colorAria")} value={adv.groundColor} onChange={(e) => setAdv({ groundColor: e.target.value })} />}
          </div>
        </div>
        <label className="field check" title={t("render.denoise.tip")}>
          <input type="checkbox" checked={adv.denoise} onChange={(e) => setAdv({ denoise: e.target.checked })} /> {t("render.denoise")}
        </label>
        <button className="btn small ghost" onClick={() => setAdv(RENDER_DEFAULTS)}>
          {t("render.reset")}
        </button>
      </fieldset>
  );
}

export function RenderDialog({ initial, remember, saveScene, section, camera, look, aspect, name, anim, hdri, run, onClose, onToast, onLocation, startBlender, onRenderCraft }: { initial?: SceneRender; remember: (settings: SceneRender) => void; saveScene: () => void; /** the section cut on in the view: its plane, [point, direction kept]; the render is cut the same way */ section?: () => number[] | null; camera: () => Cam; /** the view as it is now: shown until there is a render */ look: (aspect: number) => string | null; /** the model's HDRI (a model setting: Render and Render with Blender both use it) */ hdri: Scene["hdri"]; run: Run; aspect: number; name: string; /** the model's keys: with any, the window can render the animation as a video */ anim?: AnimData | null; onClose: () => void; onToast: (t: string, bad?: boolean) => void; /** open Add location (shown when the real sun has no place set) */ onLocation?: () => void; /** File › Render with Blender…: start Blender as the window opens */ startBlender?: boolean; /** show the model in RenderCraft (computers only) */ onRenderCraft?: () => void }) {
  const { t } = useLocale();
  const view = usePicture(() => look(aspect));
  const [previewLong, setPreviewLong] = useState(initial?.previewLong ?? 960);
  const QUALITY = [
    { id: "preview", label: t("render.q.preview"), samples: 16, long: 960, about: t("render.q.preview.about") },
    { id: "good", label: t("render.q.good"), samples: 64, long: 1600, about: t("render.q.good.about") },
    { id: "final", label: t("render.q.final"), samples: 256, long: 2400, about: t("render.q.final.about") },
  ];
  const [q, setQ] = useState(initial?.quality ?? "preview");
  const { adv, setAdv } = useRenderSettings(initial?.settings);
  const [more, setMore] = useState(false);
  const sun = useSun(initial);
  const { sunMode, offsetFor, real, date, clock, az, alt, minutes } = sun;
  useEffect(() => {
    remember({ settings: adv, quality: q, previewLong, sunMode, az, alt, date, minutes, utcOffset: real?.utc_offset });
  }, [adv, q, previewLong, sunMode, az, alt, date, minutes, real, remember]);
  const [since, setSince] = useState<number | null>(null);
  const busy = since !== null;
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [shown, setShown] = useState<{ quality: string; w: number; h: number } | null>(null);
  const [img, setImg] = useState<string | null>(null);
  const [secs, setSecs] = useState<number | null>(null);
  const cam = useRef(camera());
  // the cut as it was when the window opened, like the camera
  const [cutArg] = useState(() => {
    const clip = section?.();
    return clip ? { clip } : {};
  });
  // renders sharpen in passes: a rough picture in a moment, finer each pass
  const stopRef = useRef(false);
  const still = useRef<AbortController | null>(null);
  const stop = () => {
    stopRef.current = true;
    still.current?.abort();
  };
  useEffect(() => () => still.current?.abort(), []);
  const [progress, setProgress] = useState<{ done: number; goal: number; device?: string; engineSecs?: number } | null>(null);

  const withFeedback = async (work: (start: number) => Promise<void>) => {
    const start = performance.now();
    stopRef.current = false;
    setStopping(false);
    setStarting(true);
    setSince(start);
    try {
      await paintBeforeRender();
      if (!stopRef.current) await work(start);
    } catch (error) {
      onToast(error instanceof Error ? error.message : t("render.failed"), true);
    } finally {
      still.current = null;
      setStarting(false);
      setStopping(false);
      setSince(null);
    }
  };

  const go = (more = false) => withFeedback(async (t0) => {
    const preset = QUALITY.find((x) => x.id === q)!;
    const [w, h] = sizeNow();
    const look = {
      bounces: adv.bounces,
      exposure: Math.pow(2, adv.ev),
      sun_strength: adv.sun,
      sky_strength: adv.sky,
      warmth: adv.warmth,
      denoise: adv.denoise,
      ground: adv.ground,
      ground_color: adv.groundColor,
      ...(adv.backdrop === "color" ? { background: adv.backdropColor } : {}),
    };
    const sun = sunMode === "real" ? { date, time: clock, ...offsetFor(real?.lon) } : sunMode === "manual" ? { sun_azimuth: az, sun_altitude: alt } : { sun_altitude: alt };
    // the goal: this quality's samples (on top of what's there, for "more")
    const goal = (more && progress ? progress.done : 0) + preset.samples;
    let per = 1;
    let base = -1;
    const controller = new AbortController();
    still.current = controller;
    let engineSecs = 0;
    /** samples of this go so far */
    let made = more && progress ? progress.done : 0;
    while (!stopRef.current) {
      const r = await renderPass({ cmd: "photoreal", width: w, height: h, samples: per, progressive: true, last_pass: made + per >= goal, camera: cam.current, ...cutArg, ...sun, ...look }, controller.signal);
      if (!r || controller.signal.aborted) break;
      if (!r.ok) {
        onToast(r.error ?? t("render.failed"), true);
        break;
      }
      const spp = r.spp as number;
      // a fresh start or carrying on from an earlier render of the same view
      if (base < 0) base = more ? 0 : spp - per;
      const done = spp - base;
      made = done;
      setShown({ quality: q, w, h });
      setImg(r.data as string);
      setSecs((performance.now() - t0) / 1000);
      setViaBlender(false);
      setStarting(false);
      const device = r.pass_device === "CPU" || r.pass_device === "GPU" ? r.pass_device : undefined;
      if (typeof r.seconds === "number") engineSecs += r.seconds;
      setProgress({ done, goal, device, engineSecs });
      if (done >= goal) break;
      // bigger passes as it goes (fewer round trips), never past the goal
      per = Math.max(1, Math.min(16, goal - done, Math.max(2, done)));
    }
  });
  // Blender (#318): the same view, size, quality and sun, rendered by Blender's Cycles in the background
  const [blender, setBlender] = useState<BlenderState | null>(null);
  // what went wrong with Blender, shown here beside Locate Blender… (not only in a toast)
  const [blenderErr, setBlenderErr] = useState<string | null>(null);
  // `candidate`: a path just picked, tried before it is remembered
  const loadBlender = async (candidate?: string) => {
    const st = blenderState(await exec({ cmd: "blender_info", ...(candidate ? { blender: candidate } : blenderArg()) }));
    setBlender(st);
    const missing = t("render.blender.missing");
    setBlenderErr(st.found ? null : candidate ? blenderProblem(st, missing) : blenderProblemOnOpen(st, missing));
    return st;
  };
  useEffect(() => {
    if (blenderHere) void loadBlender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const locate = async (kind: "file" | "folder") => {
    const st = await locateBlender(() => pickBlender(kind), (p) => loadBlender(p));
    if (st?.found)onToast(t("render.blender.located").replace("{version}", () => String(st.version ?? "Blender")));
  };
  // File › Render with Blender…: once we know whether Blender is there, start it (or say it's missing)
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!startBlender || blender == null || autoStarted.current) return;
    autoStarted.current = true;
    void goBlender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startBlender, blender]);
  const [viaBlender, setViaBlender] = useState(false);
  const goBlender = async () => {
    if (!blender?.found) {
      const why = blenderProblem(blender ?? { found: false }, t("render.blender.missing"));
      setBlenderErr(why);
      return onToast(why, true);
    }
    setBlenderErr(null);
    const preset = QUALITY.find((x) => x.id === q)!;
    const [w, h] = sizeNow();
    const samples = { preview: 32, good: 128, final: 512 }[preset.id as "preview" | "good" | "final"] ?? 64;
    const sunArgs = sunMode === "real" ? { date, time: clock, ...offsetFor(real?.lon) } : sunMode === "manual" ? { sun_azimuth: az, sun_altitude: alt } : { sun_altitude: alt };
    return withFeedback(async (t0) => {
      const started = await exec({ cmd: "render_blender", width: w, height: h, samples, camera: cam.current, ...cutArg, exposure: Math.pow(2, adv.ev), ...blenderLook(adv), denoise: adv.denoise, ground: adv.ground, ground_color: adv.groundColor, ...(adv.backdrop === "color" ? { background: adv.backdropColor } : {}), ...sunArgs, ...blenderArg() });
      if (!started.ok) {
        const why = started.error ?? t("render.failed");
        setBlenderErr(why);
        return onToast(why, true);
      }
      setStarting(false);
      setViaBlender(true);
      setSecs(null);
      setProgress({ done: 0, goal: samples });
      for (;;) {
        await new Promise((r) => setTimeout(r, 500));
        if (stopRef.current) {
          await exec({ cmd: "blender_stop" });
          break;
        }
        const s = await exec({ cmd: "blender_status" });
        if (!s.ok) break;
        setSecs((performance.now() - t0) / 1000);
        if (typeof s.sample === "number" && typeof s.samples === "number" && s.samples > 0) setProgress({ done: s.sample as number, goal: s.samples as number });
        if (s.running) continue;
        if (typeof s.image === "string") {
          setShown({ quality: q, w, h });
          setImg(s.image);
          setProgress({ done: samples, goal: samples });
        } else {
          const why = String(s.error ?? t("render.failed"));
          setBlenderErr(why);
          onToast(why, true);
        }
        break;
      }
    });
  };
  // ---- the animation as a video (#412): Image / Animation ----------------------------------------------------------------
  const animOn = hasKeys(anim);
  const [mode, setMode] = useState<"image" | "animation">("image");
  const animating = animOn && mode === "animation";
  // the video moves with the keyed camera, unless it is told to stay with the view as it is
  const camKeys = cameraKeyed(anim);
  const [follow, setFollow] = useState(true);
  const modelFps = anim?.fps ?? 24;
  const [vfps, setVfps] = useState(modelFps);
  const [lo, hi] = animRange(anim);
  const [frameFrom, setFrameFrom] = useState(Math.round(lo * modelFps));
  const [frameTo, setFrameTo] = useState(Math.round(hi * modelFps));
  const [video, setVideo] = useState<{ done: number; total: number; stage?: string; saved?: string; error?: string; framesKept?: boolean } | null>(null);
  const vFrom = Math.max(0, Math.round(frameFrom));
  const vTo = Math.max(vFrom, Math.round(frameTo));
  const vTotal = vTo - vFrom + 1;
  const vSecs = vTotal / Math.max(1, vfps);
  const sizeNow = (): [number, number] => {
    const preset = QUALITY.find((x) => x.id === q)!;
    const size = RENDER_SIZES.find((x) => x.id === adv.size);
    if (adv.size === "custom") return [clampSize(adv.width), clampSize(adv.height)];
    if (size?.w) return [size.w, size.h!];
    const long = !animating && q === "preview" ? previewLong : preset.long;
    return aspect >= 1 ? [long, Math.round(long / aspect)] : [Math.round(long * aspect), long];
  };
  const selected = QUALITY.find((x) => x.id === q)!;
  const [nextW, nextH] = sizeNow();
  const matches = shown?.quality === q && shown.w === nextW && shown.h === nextH;
  const goVideo = async (via: "photoreal" | "blender") => {
    if (frameTo < frameFrom) return onToast(t("render.video.range"), true);
    if (via === "blender" && !blender?.found) {
      const why = blenderProblem(blender ?? { found: false }, t("render.blender.missing"));
      setBlenderErr(why);
      return onToast(why, true);
    }
    const path = await pickSave(`${name}.mp4`, "mp4", t("anim.export.mp4"));
    if (!path) return;
    const preset = QUALITY.find((x) => x.id === q)!;
    const [w, h] = sizeNow();
    const sunArgs = sunMode === "real" ? { date, time: clock, ...offsetFor(real?.lon) } : sunMode === "manual" ? { sun_azimuth: az, sun_altitude: alt } : { sun_altitude: alt };
    const common = { width: w, height: h, camera: cam.current, ...cutArg, ...(camKeys && !follow ? { fixed_camera: true } : {}), start: vFrom, end: vTo, fps: vfps, exposure: Math.pow(2, adv.ev), denoise: adv.denoise, ground: adv.ground, ground_color: adv.groundColor, ...(adv.backdrop === "color" ? { background: adv.backdropColor } : {}), ...sunArgs };
    const blenderSamples = { preview: 32, good: 128, final: 512 }[preset.id as "preview" | "good" | "final"] ?? 64;
    return withFeedback(async (t0) => {
      const started =
        via === "photoreal"
          ? await exec({ cmd: "anim_render", path, samples: preset.samples, bounces: adv.bounces, sun_strength: adv.sun, sky_strength: adv.sky, warmth: adv.warmth, ...common })
          : await exec({ cmd: "render_blender", video: path, samples: blenderSamples, ...common, ...blenderLook(adv), ...blenderArg() });
      if (!started.ok) {
        const why = started.error ?? t("render.failed");
        if (via === "blender") setBlenderErr(why);
        return onToast(why, true);
      }
      setStarting(false);
      setViaBlender(via === "blender");
      setProgress(null);
      setImg(null);
      setSecs(null);
      setVideo({ done: 0, total: vTotal, stage: t("render.starting") });
      let have = 0;
      const statusCmd = via === "photoreal" ? "anim_render_status" : "blender_status";
      const stopCmd = via === "photoreal" ? "anim_render_stop" : "blender_stop";
      for (;;) {
        await new Promise((r) => setTimeout(r, 400));
        if (stopRef.current) {
          await exec({ cmd: stopCmd });
          setVideo({ done: 0, total: vTotal, error: t("render.video.stopped") });
          break;
        }
        const s = await exec({ cmd: statusCmd, have });
        if (!s.ok) break;
        setSecs((performance.now() - t0) / 1000);
        const done = Number((via === "photoreal" ? s.done : s.frame) ?? 0);
        const total = Number((via === "photoreal" ? s.total : s.frames) || vTotal);
        if (typeof s.preview === "string") {
          setImg(s.preview);
          have = Number(via === "photoreal" ? s.preview_frame : done) || have;
        }
        setVideo({ done, total, stage: s.stage === "joining frames" ? t("render.video.joining") : undefined });
        if (s.running) continue;
        const saved = (via === "photoreal" ? s.saved : s.video) as string | undefined;
        if (saved) {
          setVideo({ done: total, total, saved });
          onToast(t("render.video.saved").replace("{file}", () => String(saved.split("/").pop())).replace("{secs}", () => vSecs.toFixed(1)));
        } else if (s.stopped) {
          setVideo({ done, total, error: t("render.video.stopped") });
        } else {
          const why = String(s.error ?? t("render.failed"));
          setVideo({ done, total, error: why, framesKept: via === "photoreal" && s.ffmpeg_missing === true });
          if (via === "blender") setBlenderErr(why);
          onToast(why, true);
        }
        break;
      }
    });
  };
  const saveFrames = async () => {
    const folder = await pickFolder(t("render.video.frames.pick"));
    if (!folder) return;
    const r = await exec({ cmd: "anim_render_frames", folder });
    if (r.ok) onToast(t("render.video.frames.saved").replace("{n}", () => String(r.frames)).replace("{folder}", () => String(folder.split("/").pop())));
    else onToast(r.error ?? t("render.failed"), true);
  };
  const save = async () => {
    if (!img) return;
    const path = await pickSave(`${name} render.png`, "png", t("render.savePng"));
    if (!path) return;
    const r = await exec({ cmd: "save_image", path, data: img });
    if (r.ok) onToast(t("render.saved").replace("{file}", () => String(String(path.split("/").pop()))));
  };
  const dismiss = () => {
    stop();
    onClose();
  };
  useEscapeToClose(dismiss);
  const waiting = starting || stopping;
  const stage = stopping ? t("render.stopping") : animating ? t("render.starting") : t("render.preparing");
  const timer = busy ? <RenderClock since={since} /> : secs != null ? <time>{elapsed(secs)}</time> : null;
  return (
    <div className="sheet-backdrop" onClick={dismiss}>
      <div className={`sheet staged render-dlg${more ? " more" : ""}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label={t("render.title")}>
        <SheetClose onClose={dismiss} />
        <div className="render-view">
          <div className={img ? "render-frame" : "render-frame empty"} style={!img && view ? { backgroundImage: `url(${view})` } : undefined}>
            {img ? <img src={img} alt={t("render.alt")} /> : <div className="render-empty">{busy ? null : animating ? t("render.video.empty") : t("render.empty")}</div>}
            {waiting && (
              <div className="render-progress active waiting" data-testid="render-wait">
                <span role="status">{stage}</span>
                {timer}
              </div>
            )}
            {!waiting && animating && video && (
              <div className={busy ? "render-progress active" : "render-progress"} data-testid="video-progress">
                <i style={{ width: `${Math.min(100, (video.done / Math.max(1, video.total)) * 100)}%` }} />
                <span role="status">
                  {video.stage ?? video.error ?? (video.saved ? t("render.done") : t("render.video.progress").replace("{done}", () => String(video.done)).replace("{total}", () => String(video.total)))}
                  {video.stage || video.error || video.saved ? ` · ${t("render.video.progress").replace("{done}", () => String(video.done)).replace("{total}", () => String(video.total))}` : ""}
                </span>
                {timer}
              </div>
            )}
            {!waiting && !animating && progress && (
              <div className={busy ? "render-progress active" : "render-progress"}>
                <i style={{ width: `${Math.min(100, (progress.done / progress.goal) * 100)}%` }} />
                <span role="status">
                  {t("render.progress").replace("{state}", () => String(busy ? t("render.sharpening") : progress.done >= progress.goal ? t("render.done") : t("render.stopped"))).replace("{done}", () => String(String(progress.done))).replace("{goal}", () => String(String(progress.goal)))}
                  {shown && !busy && ` · ${QUALITY.find((x) => x.id === shown.quality)?.label}`}
                </span>
                {progress.device && <b title={progress.engineSecs ? t("render.engineTime").replace("{time}", () => elapsed(progress.engineSecs!)) : undefined}>{progress.device}</b>}
                {timer}
              </div>
            )}
          </div>
        </div>
        <div className="sheet-col">
        <SheetHead title={t("render.title")} note={t("render.note")} />
        {animOn && (
          <div className="seg render-mode" role="radiogroup" aria-label={t("render.title")} data-testid="render-mode">
            {(["image", "animation"] as const).map((m) => (
              <button key={m} className={mode === m ? "on" : ""} role="radio" aria-checked={mode === m} onClick={() => setMode(m)} disabled={busy}>
                {t(`render.mode.${m}`)}
              </button>
            ))}
          </div>
        )}
        <div className="render-controls">
          <div className="render-settings">
            {animating && (
              <>
                <div className="row gap render-frames" data-testid="render-frames">
                  <label className="field">
                    <span>{t("render.frames")}</span>
                    <input type="number" min={0} value={frameFrom} onChange={(e) => setFrameFrom(Number(e.target.value))} disabled={busy} aria-label={t("render.frames")} />
                  </label>
                  <span className="muted small">{t("render.frames.to")}</span>
                  <input type="number" min={0} value={frameTo} onChange={(e) => setFrameTo(Number(e.target.value))} disabled={busy} aria-label={t("render.frames.to")} />
                  <span className="muted small">{t("render.frames.at")}</span>
                  <input type="number" min={1} max={60} value={vfps} onChange={(e) => setVfps(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} disabled={busy} aria-label={t("render.fps")} />
                  <span className="muted small">{t("render.fps")}</span>
                  {camKeys && (
                    <label className="field check" title={t("render.video.followTip")}>
                      <input type="checkbox" data-testid="render-follow" checked={follow} onChange={(e) => setFollow(e.target.checked)} disabled={busy} />
                      <span>{t("render.video.follow")}</span>
                    </label>
                  )}
                </div>
                <label className="field">
                  <span>{t("render.size")}</span>
                  <select value={adv.size} onChange={(e) => setAdv({ size: e.target.value })} disabled={busy}>
                    {RENDER_SIZES.map((x) => (
                      <option key={x.id} value={x.id}>
                        {t(x.label)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <div className="seg">
              {QUALITY.map((x) => (
                <button key={x.id} aria-pressed={q === x.id} className={q === x.id ? "on" : ""} onClick={() => setQ(x.id)} title={x.about} disabled={busy}>
                  {x.label}
                </button>
              ))}
            </div>
            {q === "preview" && adv.size === "quality" && !animating && (
              <label className="field">
                <span>{t("render.size")}</span>
                <select data-testid="preview-size" value={previewLong} disabled={busy} onChange={(e) => setPreviewLong(Number(e.target.value))}>
                  {[512, 960].map((n) => <option key={n} value={n}>{n} px</option>)}
                </select>
              </label>
            )}
            <SunControls sun={sun} busy={busy} onLocation={onLocation} />
            <button className="btn small ghost render-more-toggle" onClick={() => setMore((m) => !m)} aria-expanded={more}>
              {more ? "▾" : "▸"} {t("render.more")}
            </button>
            {more && !animating && (
              <button className="btn small ghost render-save-scene" disabled={busy} onClick={saveScene} data-testid="render-save-scene">
                {t("render.saveScene")}
              </button>
            )}
            {more && <MoreSettings adv={adv} setAdv={setAdv} sun={sun} busy={busy} hdri={hdri} run={run} onToast={onToast} />}
            {blender && (blenderErr || blender.path || blender.missing) && (
              <div className={`render-blender${blenderErr ? " bad" : ""}`}>
                {blenderErr ? (
                  <span role="alert" className="render-blender-error">
                    {blenderErr}
                  </span>
                ) : (
                  <span className="muted small render-blender-at" title={blender.version}>
                    {blender.missing ? t("render.blender.optional") : t("render.blender.at").replace("{path}", () => String(blender.path))}
                  </span>
                )}
                <span className="row gap render-blender-pick">
                  <button className="btn small ghost" onClick={() => void locate("file")} disabled={busy}>
                    {blenderErr || blender.missing ? t("render.blender.locate") : t("render.blender.change")}
                  </button>
                  <button className="btn small ghost" onClick={() => void locate("folder")} disabled={busy} title={t("render.blender.folder.tip")}>
                    {t("render.blender.folder")}
                  </button>
                </span>
              </div>
            )}
          </div>
          {!animating && !busy && (
            <div className="render-next" role="status">
              {t("render.next").replace("{quality}", () => selected.label).replace("{size}", () => `${nextW} × ${nextH}`).replace("{samples}", () => String(selected.samples))}
            </div>
          )}
          {animating && (
            <span className="muted small render-saves" data-testid="render-saves">
              {video?.saved ? t("render.video.saved").replace("{file}", () => String(video.saved!.split("/").pop())).replace("{secs}", () => vSecs.toFixed(1)) : t("render.video.saves").replace("{file}", () => `${name}.mp4`).replace("{secs}", () => vSecs.toFixed(1))}
            </span>
          )}
          <div className="sheet-foot render-actions">
            {!animating && (
              <button className="btn ghost" onClick={save} disabled={!img || busy}>
                {t("render.savePngBtn")}
              </button>
            )}
            {busy ? (
              <button className="btn primary" disabled={stopping} onClick={() => { stop(); setStopping(true); }} title={animating ? t("render.video.stop.tip") : t("render.stop.tip")}>
                {t("render.stop")}
              </button>
            ) : (
              <>
                {animating ? (
                  <>
                    {blenderHere && (
                      <button className="btn ghost" data-testid="render-video-blender" onClick={() => void goVideo("blender")} disabled={blender == null} title={blender?.found ? t("render.video.blender.tip") : blenderProblem(blender ?? { found: false }, t("render.blender.missing"))}>
                        {t("render.blender")}
                      </button>
                    )}
                    {video?.framesKept && (
                      <button className="btn ghost" onClick={() => void saveFrames()} title={t("render.video.frames.tip")}>
                        {t("render.video.frames")}
                      </button>
                    )}
                    <button className="btn primary" data-testid="render-video" onClick={() => void goVideo("photoreal")} title={t("render.video.tip")}>
                      {t("render.video")}
                    </button>
                  </>
                ) : (
                  <>
                {onRenderCraft && (
                  <button className="btn ghost" data-testid="render-rendercraft" onClick={onRenderCraft} title={t("palette.d.renderCraft")}>
                    {t("menu.renderCraft")}
                  </button>
                )}
                {blenderHere && (
                  <button className="btn ghost" onClick={() => void goBlender()} disabled={blender == null} title={blender?.found ? t("render.blender.tip").replace("{version}", () => String(blender.version ?? "Blender")) : blenderProblem(blender ?? { found: false }, t("render.blender.missing"))}>
                    {t("render.blender")}
                  </button>
                )}
                  </>
                )}
                {!animating && img && progress && matches && !viaBlender && (
                  <button className="btn ghost" onClick={() => go(true)} title={t("render.sharpen.tip")}>
                    {t("render.sharpen")}
                  </button>
                )}
                {!animating && (
                <button className="btn primary" onClick={() => go(false)}>
                  {img ? t("render.again") : t("render.go")}
                </button>
                )}
              </>
            )}

          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
