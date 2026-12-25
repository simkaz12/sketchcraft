// What to do while a curve is edited by its points (#770), and its few settings.
import type { CurveEditor, CurveUi } from "./curveedit";
import { useLocale } from "./locale";

const AXES = ["red", "green", "blue"];

export function CurveBar({ ui, ed, onDone }: { ui: CurveUi; ed: CurveEditor; onDone: () => void }) {
  const { t } = useLocale();
  const along = ui.lock === null ? "" : ` ${t("cage.along").replace("{axis}", () => t(`cage.axis.${AXES[ui.lock!]}`))}`;
  return (
    <>
      <div className="coach subd-coach" aria-live="polite" data-testid="curve-coach">
        <div className="coach-head">
          <b>{t("context.editCurve")}</b>
          <span className="muted small">{t("curve.points").replace("{n}", () => String(ui.points))}</span>
        </div>
        <div className="coach-step">{t(ui.selected === null ? "curve.hint" : "curve.hintPoint") + along}</div>
        <div className="coach-keys">
          <span>
            <kbd>→ ← ↑</kbd> {t("cage.k.lock")}
          </span>
          <span>
            <kbd>⌫</kbd> {t("curve.remove")}
          </span>
          <span>
            <kbd>{t("cage.k.middrag")}</kbd> {t("cage.k.orbit")}
          </span>
          <span>
            <kbd>Enter</kbd> {t("cage.k.enter.what")}
          </span>
        </div>
      </div>
      <div className="ws-strip subd-bar" role="toolbar" aria-label={t("context.editCurve")} data-testid="curve-bar">
        <button onClick={() => void ed.remove()} disabled={ui.selected === null || ui.points <= ed.least} data-testid="curve-remove">
          {t("curve.remove")} <kbd>⌫</kbd>
        </button>
        <button onClick={() => void ed.turnCorner()} disabled={ui.corner === null} title={t("curve.cornerTip")} data-testid="curve-corner">
          {t(ui.corner ? "curve.smooth" : "curve.corner")}
        </button>
        <span className="sep" />
        <label className="strip-select" title={t("curve.piecesTip")}>
          <span className="lbl">{t("curve.pieces")}</span>
          <input type="number" min={1} max={256} key={ui.segments} defaultValue={ui.segments} data-testid="curve-pieces" onBlur={(e) => void ed.setSegments(e.target.value)} onKeyDown={(e) => (e.stopPropagation(), e.key === "Enter" && e.currentTarget.blur())} />
        </label>
        <span className="sep" />
        <button className="on" onClick={onDone} data-testid="curve-done">
          {t("pos.done")} <kbd>↵</kbd>
        </button>
      </div>
    </>
  );
}
