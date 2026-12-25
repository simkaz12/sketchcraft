// Mouse & trackpad settings (#402): what scrolling, pinching and the mouse buttons do over the 3D view, from a
// preset (SketchUp, Blender, CreaBIM, SketchCraft) or one gesture at a time. Changes save and apply at once.

import { useLocale } from "./locale";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { PRESET_IDS, presetOf, SPEED_RANGE, withPreset, type DragAction, type MousePrefs, type PresetId, type ScrollAction, type ScrollSet } from "./viewport/mouseprefs";
import { WHEEL_MODES } from "./viewport/wheel";

const SCROLL: ScrollAction[] = ["zoom", "orbit", "pan"];
const DRAG: DragAction[] = ["orbit", "pan", "none"];
const ROWS: (keyof ScrollSet)[] = ["plain", "shift", "mod"];

export function MouseDialog({ prefs, onChange, onClose }: { prefs: MousePrefs; onChange: (p: MousePrefs) => void; onClose: () => void }) {
  const { t } = useLocale();
  const set = (patch: Partial<MousePrefs>) => onChange({ ...prefs, ...patch });
  const current = presetOf(prefs);
  const scrollCell = (which: "wheel" | "swipe", row: keyof ScrollSet) => (
    <select
      aria-label={`${t(which === "wheel" ? "mouse.wheel" : "mouse.swipe")}, ${t(`mouse.row.${row}`)}`}
      value={prefs[which][row]}
      onChange={(e) => set({ [which]: { ...prefs[which], [row]: e.target.value as ScrollAction } })}
    >
      {SCROLL.map((a) => (
        <option key={a} value={a}>
          {t(`mouse.act.${a}`)}
        </option>
      ))}
    </select>
  );
  const dragRow = (key: "middle" | "shiftMiddle" | "right") => (
    <label className="field">
      <span>{t(`mouse.${key}`)}</span>
      <select value={prefs[key]} onChange={(e) => set({ [key]: e.target.value as DragAction })}>
        {DRAG.map((a) => (
          <option key={a} value={a}>
            {t(`mouse.drag.${a}`)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Sheet onClose={onClose} label={t("mouse.title")} className="mouse-settings" width={520}>
      <SheetHead title={t("mouse.title")} note={t("mouse.note")} />
      <div className="section-title">{t("mouse.presets")}</div>
      <div className="seg" role="radiogroup" aria-label={t("mouse.presets")}>
        {PRESET_IDS.map((id: PresetId) => (
          <button key={id} role="radio" aria-checked={current === id} className={current === id ? "on" : ""} onClick={() => onChange(withPreset(prefs, id))}>
            {t(`mouse.preset.${id}`)}
          </button>
        ))}
      </div>
      <p className="muted" role="status">
        {current ? t(`mouse.d.${current}`) : t("mouse.custom")}
      </p>

      <div className="section-title">{t("mouse.scroll")}</div>
      <table className="mouse-grid">
        <thead>
          <tr>
            <th />
            <th>{t("mouse.wheel")}</th>
            <th>{t("mouse.swipe")}</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row) => (
            <tr key={row}>
              <th scope="row">{t(`mouse.row.${row}`)}</th>
              <td>{scrollCell("wheel", row)}</td>
              <td>{scrollCell("swipe", row)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row">{t("mouse.pinch")}</th>
            <td />
            <td>
              <select aria-label={t("mouse.pinch")} value={prefs.pinch} onChange={(e) => set({ pinch: e.target.value as MousePrefs["pinch"] })}>
                <option value="zoom">{t("mouse.act.zoom")}</option>
                <option value="off">{t("mouse.drag.none")}</option>
              </select>
            </td>
          </tr>
        </tbody>
      </table>
      <div className="seg" role="radiogroup" aria-label={t("menu.scrollWheel")} style={{ marginTop: 6 }}>
        {WHEEL_MODES.map((m) => (
          <button key={m} role="radio" aria-checked={prefs.device === m} className={prefs.device === m ? "on" : ""} onClick={() => set({ device: m })}>
            {t(`mouse.device.${m}`)}
          </button>
        ))}
      </div>

      <div className="section-title" style={{ marginTop: 10 }}>
        {t("mouse.buttons")}
      </div>
      {dragRow("middle")}
      {dragRow("shiftMiddle")}
      {dragRow("right")}

      <div className="section-title" style={{ marginTop: 10 }}>
        {t("mouse.zoom")}
      </div>
      <label className="field">
        <span>
          {t("mouse.speed")} ({prefs.zoomSpeed.toFixed(2)}×)
        </span>
        <input type="range" min={SPEED_RANGE[0]} max={SPEED_RANGE[1]} step={0.05} value={prefs.zoomSpeed} onChange={(e) => set({ zoomSpeed: Number(e.target.value) })} />
      </label>
      <label className="field check">
        <input type="checkbox" checked={prefs.invertZoom} onChange={(e) => set({ invertZoom: e.target.checked })} />
        <span>{t("mouse.invert")}</span>
      </label>
      <label className="field check">
        <input type="checkbox" checked={prefs.zoomToCursor} onChange={(e) => set({ zoomToCursor: e.target.checked })} />
        <span>{t("mouse.cursor")}</span>
      </label>
      <p className="muted">{t("mouse.touch")}</p>
      <SheetFoot>
        <button className="btn ghost" onClick={() => onChange(withPreset(prefs, "sketchcraft"))}>
          {t("mouse.reset")}
        </button>
        <button className="btn primary" onClick={onClose}>
          {t("pos.done")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
