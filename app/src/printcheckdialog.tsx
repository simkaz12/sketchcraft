// Tools > Print check…: the report as a short list, with Fix model when the model is not solid and buttons that pick the
// problem faces so you can see them. The engine does the work (print_check); the lines are printcheck.ts.
import { useCallback, useEffect, useState } from "react";
import { useLocale } from "./locale";
import { usePicture } from "./modelpreview";
import type { Run } from "./panelkit";
import { PRINT_DEFAULTS, printCommand, printLines, problemSelection, type PrintOptions, type PrintReply } from "./printcheck";
import type { Sel } from "./selection";
import { Sheet, SheetFoot, SheetHead, SheetPicture } from "./sheet";

export function PrintCheckDialog({ sel, run, look, onFix, onSelect, onClose }: { sel: Sel; run: Run; /** a picture of what is checked */ look: (sel: Sel) => string | null; onFix: () => Promise<void>; onSelect: (s: Partial<Sel>) => void; onClose: () => void }) {
  const { t } = useLocale();
  const [o, setO] = useState<PrintOptions>(PRINT_DEFAULTS);
  const [r, setR] = useState<PrintReply | null>(null);
  const check = useCallback(
    async (opts: PrintOptions) => {
      const reply = await run(printCommand(sel, opts));
      if (reply.ok) setR(reply as PrintReply);
    },
    [run, sel],
  );
  useEffect(() => {
    void check(PRINT_DEFAULTS);
  }, [check]);
  const picture = usePicture(() => look(sel), look);
  const lines = r ? printLines(r, o, t) : [];
  const num = (v: string, d: number) => (Number.isFinite(Number(v)) && v.trim() !== "" ? Math.max(0, Number(v)) : d);
  const pick = (kind: "thin" | "over" | "open") => {
    if (r) onSelect(problemSelection(r, kind));
  };
  const has = (kind: "thin" | "over" | "open") => {
    if (!r) return false;
    const p = problemSelection(r, kind);
    return (p.faces?.length ?? 0) + (p.edges?.length ?? 0) > 0;
  };
  return (
    <Sheet onClose={onClose} label={t("print.title")} className="print-check" picture={
      <SheetPicture src={picture}>
        {(["bad", "warn", "good"] as const).map((k) => {
          const n = lines.filter((l) => (l.ok ? (l.warn ? "warn" : "good") : "bad") === k).length;
          return n > 0 && <span key={k} className={`tally ${k}`} aria-hidden>{k === "bad" ? "✗" : k === "warn" ? "!" : "✓"} <b>{n}</b></span>;
        })}
      </SheetPicture>
    }>
      <SheetHead title={t("print.title")} note={t("print.note")} />
      <ul className="print-lines">
        {lines.map((l) => (
          <li key={l.key} data-ok={l.ok ? "1" : "0"} className={l.ok ? (l.warn ? "warn" : "good") : "bad"}>
            <span className="mark" aria-hidden>
              {l.ok ? (l.warn ? "!" : "✓") : "✗"}
            </span>
            <span>{l.text}</span>
          </li>
        ))}
      </ul>
      {r?.ready && <p style={{ margin: "4px 0 8px" }}><b>{t("print.ready")}</b></p>}
        <label className="field">
          <span>{t("print.minWall")}</span>
          <input type="number" min={0} step={0.1} value={o.minWall} onChange={(e) => setO({ ...o, minWall: num(e.target.value, o.minWall) })} aria-label={t("print.minWall")} />
        </label>
        <label className="field">
          <span>{t("print.angle")}</span>
          <input type="number" min={0} max={90} step={5} value={o.angle} onChange={(e) => setO({ ...o, angle: Math.min(90, num(e.target.value, o.angle)) })} aria-label={t("print.angle")} />
        </label>
        <button className="btn small recheck" onClick={() => void check(o)}>{t("print.recheck")}</button>
      <SheetFoot>
        {has("open") && <button className="btn ghost" onClick={() => pick("open")}>{t("print.selectOpen")}</button>}
        {has("thin") && <button className="btn ghost" onClick={() => pick("thin")}>{t("print.selectThin")}</button>}
        {has("over") && <button className="btn ghost" onClick={() => pick("over")}>{t("print.selectOver")}</button>}
        {r && !r.solid && r.size_mm && (
          <button
            className="btn primary"
            autoFocus
            onClick={async () => {
              await onFix();
              await check(o);
            }}
          >
            {t("menu.fixModel")}
          </button>
        )}
      </SheetFoot>
    </Sheet>
  );
}
