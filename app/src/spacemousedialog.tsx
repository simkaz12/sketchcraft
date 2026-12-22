// 3D mouse settings: use it or not, what the model turns around, how fast, how far the cap must move first, which axes
// are flipped, and whether orbit or pan is locked. Changes save and apply at once (the live stores are
// spacemousestore.ts and navlibsettings.ts). Through 3Dconnexion's driver the driver's own settings program owns
// speed, dead zone, flips, lock and keys, so those are shown disabled.

import { useLocale } from "./locale";
import { Sheet, SheetHead } from "./sheet";
import { AXES, DEADZONE_RANGE, DEFAULT_SPACEMOUSE, SPEED_RANGE, type SpaceMouseSettings } from "./spacemouse";
import { inTauri } from "./engine";
import { spaceMouse, useSpaceMouse } from "./spacemousestore";
import { DEFAULT_NAVLIB, NAVLIB_PIVOTS, navlibSettings, useNavlibSettings, type NavlibSettings } from "./navlibsettings";

export function SpaceMouseDialog({ onClose }: { onClose: () => void }) {
  const { t } = useLocale();
  const { settings: s, status } = useSpaceMouse();
  const set = (patch: Partial<SpaceMouseSettings>) => spaceMouse.set({ ...s, ...patch });
  const nav = useNavlibSettings();
  const setNav = (patch: Partial<NavlibSettings>) => navlibSettings.set({ ...nav, ...patch });
  const viaDriver = status.via === "navlib";

  const deviceState = () => {
    if (!inTauri) return t("sm.status.browser");
    if (!s.enabled) return t("sm.status.off");
    if (viaDriver) return t("sm.status.navlib");
    if (status.connected) return t("sm.status.on").replace("{name}", () => String(status.name));
    return t("sm.status.none");
  };

  const reset = () => {
    spaceMouse.set({ ...DEFAULT_SPACEMOUSE });
    navlibSettings.set({ ...DEFAULT_NAVLIB });
  };

  const locks: SpaceMouseSettings["lock"][] = ["none", "rotation", "pan"];
  const dimmed = viaDriver ? { opacity: 0.55 } : undefined;
  return (
    <Sheet onClose={onClose} label={t("sm.title")} className="spacemouse" width={460}>
      <SheetHead title={t("sm.title")} note={t("sm.note")} />
      <p className="muted" role="status" id="sm-status">
        {deviceState()}
      </p>
      <label className="field check">
        <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        <span>{t("sm.enabled")}</span>
      </label>
      <div className="section-title">{t("sm.pivot")}</div>
      <div className="seg" role="radiogroup" aria-label={t("sm.pivot")}>
        {NAVLIB_PIVOTS.map((p) => (
          <button
            key={p}
            role="radio"
            aria-checked={nav.pivot === p}
            className={nav.pivot === p ? "on" : ""}
            onClick={() => setNav({ pivot: p })}
          >
            {t(`sm.pivot.${p}`)}
          </button>
        ))}
      </div>
      <label className="field check">
        <input
          type="checkbox"
          checked={nav.showPivot}
          onChange={(e) => setNav({ showPivot: e.target.checked })}
        />
        <span>{t("sm.showPivot")}</span>
      </label>
      <p className="muted">{viaDriver ? t("sm.external") : t("sm.pivot.note")}</p>
      <label className="field">
        <span>
          {t("sm.speed")} ({s.speed.toFixed(1)}×)
        </span>
        <input type="range" disabled={viaDriver} min={SPEED_RANGE[0]} max={SPEED_RANGE[1]} step={0.1} value={s.speed} onChange={(e) => set({ speed: Number(e.target.value) })} />
      </label>
      <label className="field">
        <span>
          {t("sm.deadzone")} ({Math.round(s.deadzone * 100)}%)
        </span>
        <input type="range" disabled={viaDriver} min={DEADZONE_RANGE[0]} max={DEADZONE_RANGE[1]} step={0.01} value={s.deadzone} onChange={(e) => set({ deadzone: Number(e.target.value) })} />
      </label>
      <label className="field check">
        <input type="checkbox" disabled={viaDriver} checked={s.dominant} onChange={(e) => set({ dominant: e.target.checked })} />
        <span>{t("sm.dominant")}</span>
      </label>
      <div className="section-title">{t("sm.lock")}</div>
      <div className="seg" role="radiogroup" aria-label={t("sm.lock")} style={dimmed}>
        {locks.map((l) => (
          <button
            key={l}
            role="radio"
            aria-checked={s.lock === l}
            className={s.lock === l ? "on" : ""}
            disabled={viaDriver}
            onClick={() => set({ lock: l })}
          >
            {t(`sm.lock.${l}`)}
          </button>
        ))}
      </div>
      <div className="section-title" style={{ marginTop: 10 }}>
        {t("sm.invert")}
      </div>
      <div className="row gap" style={{ flexWrap: "wrap" }}>
        {AXES.map((a) => (
          <label key={a} className="field check">
            <input type="checkbox" disabled={viaDriver} checked={s.invert[a]} onChange={(e) => set({ invert: { ...s.invert, [a]: e.target.checked } })} />
            <span>{t(`sm.axis.${a}`)}</span>
          </label>
        ))}
      </div>
      {!viaDriver && <p className="muted">{t("sm.buttons")}</p>}
      <div className="row gap" style={{ marginTop: 12 }}>
        <button className="btn small" onClick={reset}>
          {t("sm.reset")}
        </button>
        <button className="btn small ghost" onClick={onClose}>
          {t("sm.close")}
        </button>
      </div>
    </Sheet>
  );
}
