// Tools > Round corner…: radius, segments and mode for the picked edges or faces. The engine does the cut and the
// undo step (round_corner); the numbers and words are roundcorner.ts.
import { useState } from "react";
import { useLocale } from "./locale";
import type { Run } from "./panelkit";
import { ROUND_MODES, roundCommand, roundFormStart, roundSummary, type RoundForm, type RoundMode } from "./roundcorner";
import type { Sel } from "./selection";
import { Sheet, SheetFoot, SheetHead } from "./sheet";

export function RoundCornerDialog({ sel, units, run, onClose, onSay, onDone }: { sel: Sel; units: string; run: Run; onClose: () => void; onSay: (text: string, bad?: boolean) => void; onDone: () => void }) {
  const { t } = useLocale();
  const [form, setForm] = useState<RoundForm>(roundFormStart(units));
  const [error, setError] = useState<string | null>(null);
  const apply = async () => {
    const made = roundCommand(sel, form, units);
    if ("error" in made) {
      setError(t(`round.err.${made.error}`));
      return;
    }
    setError(null);
    const r = await run(made.cmd);
    if (!r.ok) {
      setError(r.error ?? t("round.err.generic"));
      return;
    }
    const said = roundSummary(r, t);
    onSay(said.text, said.bad);
    onDone();
    onClose();
  };
  return (
    <Sheet onClose={onClose} label={t("round.title")} width={440} className="round-corner">
      <SheetHead title={t("round.title")} note={t("round.note")} />
      <div className="row gap" style={{ flexWrap: "wrap", margin: "8px 0" }}>
        <label className="field" style={{ width: 120 }}>
          <span>{t("round.radius")}</span>
          <input value={form.radius} inputMode="decimal" onChange={(e) => setForm({ ...form, radius: e.target.value })} aria-label={t("round.radius")} />
        </label>
        <label className="field" style={{ width: 120 }}>
          <span>{t("round.segments")}</span>
          <input value={form.segments} inputMode="numeric" onChange={(e) => setForm({ ...form, segments: e.target.value })} aria-label={t("round.segments")} />
        </label>
        <label className="field" style={{ width: 160 }}>
          <span>{t("round.mode")}</span>
          <select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as RoundMode })} aria-label={t("round.mode")}>
            {ROUND_MODES.map((m) => (
              <option key={m} value={m}>
                {t(`round.mode.${m}`)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p role="alert" style={{ color: "var(--bad, #e5383b)" }}>{error}</p>}
      <SheetFoot>
        <button className="btn primary" data-action="round-apply" onClick={() => void apply()}>{t("round.apply")}</button>
      </SheetFoot>
    </Sheet>
  );
}
