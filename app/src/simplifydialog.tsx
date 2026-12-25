// Tools > Simplify… (and the right-click one): how many triangles the selection has now, a share to keep (slider, field or
// a quick button), what that comes to, then apply. The engine does the cut and the one undo step (decimate); the numbers
// and words are simplify.ts.
import { useEffect, useRef, useState } from "react";
import { useLocale } from "./locale";
import { inRoom } from "./inroom";
import { usePicture, usePreviewStep, type Lost } from "./modelpreview";
import type { Run } from "./panelkit";
import type { Sel } from "./selection";
import { Sheet, SheetFoot, SheetHead, SheetPicture } from "./sheet";
import { aimFor, count, countCommand, countedTriangles, HEAVY_TRIANGLES, parsePercent, SIMPLIFY_PRESETS, simplifyCommand, simplifySummary } from "./simplify";

export function SimplifyDialog({ sel: opened, run, look, onClose, onSay, onDone, start = 10 }: { sel: Sel; run: Run; /** a picture of what is picked */ look: (sel: Sel) => string | null; onClose: () => void; onSay: (text: string, bad?: boolean) => void; onDone: () => void; start?: number }) {
  const { t, language } = useLocale();
  // what was picked when it opened (an import that opens it clears the selection afterwards)
  const [sel] = useState(opened);
  const [triangles, setTriangles] = useState<number | null>(null);
  const [text, setText] = useState(String(start));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<boolean | null>(null);
  const [lost, setLost] = useState<Lost | null>(null);
  // in a room every step goes to everybody's model: no live preview there
  const [room] = useState(inRoom);
  const steps = usePreviewStep(run, setLost);
  const { later, last, takeBack } = steps;
  // the window is closing (Cancel, Escape, ✕), or Apply is running: neither is started twice
  const leaving = useRef<"cancel" | "apply" | null>(null);
  const gone = useRef(false);
  const leave = () => {
    if (gone.current) return;
    gone.current = true;
    onClose();
  };
  const picture = usePicture(() => look(sel), look);
  useEffect(() => {
    let live = true;
    void run(countCommand(sel)).then((r) => {
      if (!live) return;
      const n = countedTriangles(r);
      if (n == null) setError(r.error ?? t("simplify.err.generic"));
      else {
        setTriangles(n);
        // a very heavy one is only shown on request: each change of the share would cost seconds
        setPreview(n <= HEAVY_TRIANGLES);
      }
    });
    return () => {
      live = false;
    };
    // counted once, for the selection the dialog was opened on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const percent = parsePercent(text);
  const after = triangles != null && percent != null ? aimFor(triangles, percent) : null;
  // the picture follows the share
  useEffect(() => {
    if (triangles == null) return;
    const timer = setTimeout(() => {
      void later(async () => {
        await takeBack();
        if (steps.lost()) return; // the preview stayed in the model: the tool is not run on top of it
        const made = preview && !room && percent != null && percent < 100 ? simplifyCommand(sel, percent) : null;
        if (made && "cmd" in made) await steps.go(made.cmd, { quiet: true });
      });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [percent, preview, triangles]);
  // works at once, even while a preview is running: the window goes, and the model is put back as soon as that preview ends
  const close = () => {
    if (leaving.current) return;
    leaving.current = "cancel";
    setBusy(true);
    if (steps.working()) leave();
    void last(async () => {
      await takeBack();
      // the preview could not be taken back: the person is told once the window is gone
      const why = steps.lost();
      if (why) onSay(t(`preview.${why}`), true);
      leave();
      return true;
    });
  };
  const apply = () => {
    if (steps.lost()) return;
    const made = percent == null ? { error: "percent" as const } : simplifyCommand(sel, percent);
    if ("error" in made) {
      setError(t(`simplify.err.${made.error}`));
      return;
    }
    if (leaving.current) return;
    leaving.current = "apply";
    setError(null);
    setBusy(true);
    void last(async () => {
      // done afresh, so what it says is about the whole step
      if (steps.lost() || !(await takeBack())) {
        // the preview is not the newest step any more: it stays, and nothing is applied on top of it
        leaving.current = null;
        setBusy(false);
        return false;
      }
      const r = await steps.go(made.cmd);
      setBusy(false);
      if (!r.ok) {
        leaving.current = null;
        setError(r.error ?? t("simplify.err.generic"));
        return false;
      }
      const said = simplifySummary(r, t, language);
      onSay(said.text, said.bad);
      onDone();
      leave();
      return true;
    });
  };
  return (
    <Sheet
      onClose={close}
      label={t("simplify.title")}
      className="simplify"
      picture={
        <SheetPicture src={picture}>
          <span data-field="simplify-now">
            {triangles == null ? t("simplify.counting") : t("simplify.now").replace("{n}", () => count(triangles, language))}
            {triangles != null && triangles >= HEAVY_TRIANGLES && <> {t("simplify.heavy")}</>}
          </span>
          {after != null && (
            <span data-field="simplify-after">
              <b>{t("simplify.after").replace("{n}", () => count(after, language))}</b>
            </span>
          )}
        </SheetPicture>
      }
    >
      <SheetHead title={t("simplify.title")} note={t("simplify.note")} />
      <label className="field">
        <span>{t("simplify.keep")}</span>
        <span className="field-unit">
          <input value={text} inputMode="decimal" onChange={(e) => setText(e.target.value)} aria-label={t("simplify.percent")} data-field="simplify-percent" disabled={busy} />%
        </span>
      </label>
      <input type="range" className="wide" min={1} max={100} step={1} value={percent ?? 10} onChange={(e) => setText(e.target.value)} aria-label={t("simplify.keep")} data-field="simplify-slider" disabled={busy} />
      <div className="seg wide">
        {SIMPLIFY_PRESETS.map((p) => (
          <button key={p} className={percent === p ? "on" : ""} aria-pressed={percent === p} data-action={`simplify-preset-${p}`} onClick={() => setText(String(p))} disabled={busy}>
            {p}%
          </button>
        ))}
      </div>
      <label className="field check">
        <input type="checkbox" checked={(preview ?? false) && !room} onChange={(e) => setPreview(e.target.checked)} data-field="simplify-preview" disabled={busy || room || triangles == null} />
        <span>{t("deform.preview")}</span>
      </label>
      {room && <p className="muted" data-field="preview-room" style={{ margin: "0 0 4px" }}>{t("preview.room")}</p>}
      {lost && (
        <p role="alert" data-field="preview-lost" style={{ color: "var(--bad, #e5383b)" }}>
          {t(`preview.${lost}`)}
        </p>
      )}
      {error && (
        <p role="alert" style={{ color: "var(--bad, #e5383b)" }}>
          {error}
        </p>
      )}
      <SheetFoot>
        <button className="btn primary" data-action="simplify-apply" onClick={apply} disabled={busy || !!lost || triangles == null}>
          {busy ? t("simplify.working") : after == null ? t("simplify.apply") : t("simplify.applyTo").replace("{n}", () => count(after, language))}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
