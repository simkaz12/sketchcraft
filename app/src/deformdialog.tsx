// Tools > Bend / Taper / Twist…: deform the selection along an axis. The engine does the work (`deform`, core/src/deform.rs);
// the form is deform.ts. With Preview on, each change is shown by doing it (one undo step) and taking it back before the
// next, so Apply keeps what is on screen and Cancel leaves the model as it was.
import { useEffect, useRef, useState } from "react";
import { deformCommand, DEFORM_DEFAULTS, withKind, type AxisChoice, type CrossChoice, type DeformForm, type DeformKind, type TowardChoice } from "./deform";
import { useLocale } from "./locale";
import { inRoom } from "./inroom";
import { usePicture, usePreviewStep, type Lost } from "./modelpreview";
import type { Run } from "./panelkit";
import type { Sel } from "./selection";
import { Sheet, SheetFoot, SheetHead, SheetPicture } from "./sheet";

const KINDS: DeformKind[] = ["bend", "taper", "twist"];
const AXES: AxisChoice[] = ["auto", "x", "y", "z"];
const TOWARDS: TowardChoice[] = ["auto", "+x", "-x", "+y", "-y", "+z", "-z"];
const CROSSES: CrossChoice[] = ["both", "x", "y", "z"];

export function DeformDialog({ sel, run, look, onSay, onClose }: { sel: Sel; run: Run; /** a picture of what is picked */ look: (sel: Sel) => string | null; onSay: (m: string) => void; onClose: () => void }) {
  const { t } = useLocale();
  const [f, setF] = useState<DeformForm>(DEFORM_DEFAULTS);
  const [preview, setPreview] = useState(true);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [lost, setLost] = useState<Lost | null>(null);
  // in a room every step goes to everybody's model: no live preview there
  const [room] = useState(inRoom);
  const steps = usePreviewStep(run, setLost);
  const { shown, later, last, takeBack } = steps;
  // the window has been told to go (Cancel, Escape, ✕), or Apply is running: neither is started twice
  const leaving = useRef(false);
  const gone = useRef(false);
  const leave = () => {
    if (gone.current) return;
    gone.current = true;
    onClose();
  };
  // the form the preview on screen was made from
  const shownFor = useRef<DeformForm | null>(null);
  const picture = usePicture(() => look(sel), look);
  const set = <K extends keyof DeformForm>(k: K, v: DeformForm[K]) => setF((o) => ({ ...o, [k]: v }));

  const doIt = async (form: DeformForm): Promise<boolean> => {
    const c = deformCommand(sel, form);
    if ("error" in c) {
      setMsg({ text: t(c.error), bad: true });
      return false;
    }
    const r = await steps.go(c.cmd, { quiet: true }); // said in the window
    if (!r.ok) {
      setMsg({ text: String(r.error ?? ""), bad: true });
      return false;
    }
    shownFor.current = form;
    const notes = Array.isArray(r.notes) ? (r.notes as string[]) : [];
    setMsg(notes.length ? { text: notes.join(" "), bad: false } : null);
    return true;
  };

  // the preview follows the form
  useEffect(() => {
    const timer = setTimeout(() => {
      void later(async () => {
        await takeBack();
        if (steps.lost()) return; // the preview stayed in the model: the tool is not run on top of it
        if (preview && !room) await doIt(f);
        else {
          const c = deformCommand(sel, f);
          setMsg("error" in c ? { text: t(c.error), bad: true } : null);
        }
      });
    }, 250);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, preview]);

  // works at once, even while a preview is running: the window goes, and the model is put back as soon as that preview ends
  const cancel = () => {
    if (leaving.current) return;
    leaving.current = true;
    if (steps.working()) leave();
    void last(async () => {
      await takeBack();
      // the preview could not be taken back: the person is told once the window is gone
      const why = steps.lost();
      if (why) onSay(t(`preview.${why}`));
      leave();
      return true;
    });
  };
  const apply = () => {
    if (leaving.current || steps.lost()) return;
    leaving.current = true;
    setBusy(true);
    void last(async () => {
      // a preview of an earlier form (Apply pressed right after a change) is not what was asked for
      if (steps.lost() || (shownFor.current !== f && !(await takeBack()))) {
        // that preview is not the newest step any more: it stays, and nothing is applied on top of it
        leaving.current = false;
        setBusy(false);
        return false;
      }
      if (!shown.current && !(await doIt(f))) {
        leaving.current = false;
        setBusy(false);
        return false;
      }
      shown.current = false; // kept
      onSay(t(`deform.done.${f.kind}`));
      leave();
      return true;
    });
  };

  const nothing = deformCommand(sel, { ...f, angle: "1", factor: "0.5", segments: "0" });
  const noSel = "error" in nothing && nothing.error === "deform.err.pick";
  const label = (id: string) => t(id);
  return (
    <Sheet onClose={cancel} label={t("deform.title")} picture={<SheetPicture src={picture} />}>
      <SheetHead title={t("deform.title")} note={t("deform.note")} />
      <div className="seg wide" role="tablist">
        {KINDS.map((k) => (
          <button key={k} role="tab" aria-selected={f.kind === k} className={f.kind === k ? "on" : ""} onClick={() => setF((o) => withKind(o, k))}>
            {label(`deform.kind.${k}`)}
          </button>
        ))}
      </div>
      <p className="muted" style={{ margin: "0 0 8px" }}>{t(`deform.help.${f.kind}`)}</p>
      <label className="field">
        <span>{t("deform.axis")}</span>
        <select value={f.axis} onChange={(e) => set("axis", e.target.value as AxisChoice)} aria-label={t("deform.axis")}>
          {AXES.map((a) => (
            <option key={a} value={a}>{a === "auto" ? t("deform.auto") : a.toUpperCase()}</option>
          ))}
        </select>
      </label>
      {f.kind !== "taper" && (
        <label className="field">
          <span>{t("deform.angle")}</span>
          <input value={f.angle} onChange={(e) => set("angle", e.target.value)} inputMode="decimal" aria-label={t("deform.angle")} />
        </label>
      )}
      {f.kind === "bend" && (
        <label className="field">
          <span>{t("deform.toward")}</span>
          <select value={f.toward} onChange={(e) => set("toward", e.target.value as TowardChoice)} aria-label={t("deform.toward")}>
            {TOWARDS.map((a) => (
              <option key={a} value={a}>{a === "auto" ? t("deform.auto") : a.toUpperCase()}</option>
            ))}
          </select>
        </label>
      )}
      {f.kind === "taper" && (
        <>
          <label className="field">
            <span>{t("deform.factor")}</span>
            <input value={f.factor} onChange={(e) => set("factor", e.target.value)} inputMode="decimal" aria-label={t("deform.factor")} />
          </label>
          <label className="field">
            <span>{t("deform.cross")}</span>
            <select value={f.cross} onChange={(e) => set("cross", e.target.value as CrossChoice)} aria-label={t("deform.cross")}>
              {CROSSES.map((a) => (
                <option key={a} value={a}>{a === "both" ? t("deform.both") : a.toUpperCase()}</option>
              ))}
            </select>
          </label>
        </>
      )}
      <label className="field">
        <span>{t("deform.segments")}</span>
        <input value={f.segments} onChange={(e) => set("segments", e.target.value)} inputMode="numeric" aria-label={t("deform.segments")} />
      </label>
      <label className="field check">
        <input type="checkbox" checked={preview && !room} disabled={room} onChange={(e) => setPreview(e.target.checked)} />
        <span>{t("deform.preview")}</span>
      </label>
      {room && <p className="muted" data-field="preview-room" style={{ margin: "0 0 4px" }}>{t("preview.room")}</p>}
      {lost && (
        <p role="alert" data-field="preview-lost" data-bad="1" style={{ margin: "4px 0", color: "var(--bad, #e5383b)" }}>
          {t(`preview.${lost}`)}
        </p>
      )}
      {noSel && <p style={{ margin: "4px 0" }}>{t("deform.err.pick")}</p>}
      {msg && !noSel && (
        <p role={msg.bad ? "alert" : "status"} data-bad={msg.bad ? "1" : "0"} style={{ margin: "4px 0", color: msg.bad ? "var(--bad, #e5383b)" : undefined }}>
          {msg.text}
        </p>
      )}
      <SheetFoot>
        <button className="btn ghost" onClick={cancel}>{t("deform.cancel")}</button>
        <button className="btn primary" autoFocus disabled={busy || !!lost || noSel} onClick={apply}>{t("deform.apply")}</button>
      </SheetFoot>
    </Sheet>
  );
}
