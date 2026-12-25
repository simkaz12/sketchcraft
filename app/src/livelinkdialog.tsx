// File > Live link… (#299): pick a format and a file; while it is on the model is exported there again after changes settle.
import { useEffect, useState } from "react";
import { useLocale } from "./locale";
import { pickSave } from "./files";
import { LINK_FORMATS, type LinkConfig, type LinkFormat, type LinkStatus } from "./livelink";
import { Sheet, SheetFoot, SheetHead } from "./sheet";

export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** The line the indicator and the dialog show: what the link is doing now. */
export function linkLine(s: LinkStatus, t: (id: string) => string, time: (ms: number) => string): string {
  if (s.error) return t("livelink.error").replace("{error}", () => s.error ?? "");
  if (s.busy) return t("livelink.updating");
  if (s.pending) return t("livelink.waiting");
  if (s.updatedAt != null) return t("livelink.updated").replace("{time}", () => time(s.updatedAt!));
  return t("livelink.waiting");
}

export function LiveLinkDialog({ status, initial, modelName, time, onStart, onStop, onClose }: {
  status: LinkStatus;
  initial: LinkConfig | null;
  modelName: string;
  time: (ms: number) => string;
  onStart: (cfg: LinkConfig) => void;
  onStop: () => void;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [format, setFormat] = useState<LinkFormat>(initial?.format ?? "fbx");
  const [path, setPath] = useState<string | null>(initial?.path ?? null);
  // a path remembered for another format is not this one's: choose again
  useEffect(() => {
    if (path && !path.toLowerCase().endsWith(`.${format}`)) setPath(null);
  }, [format, path]);
  const choose = async () => {
    const p = await pickSave(`${modelName}.${format}`, format, format.toUpperCase());
    if (p) setPath(p);
  };
  const t0 = (id: string) => t(id);
  return (
    <Sheet onClose={onClose} label={t("livelink.title")} width={500}>
      <SheetHead title={t("livelink.title")} note={t("livelink.note")} />
      {status.on ? (
        <div style={{ margin: "10px 0" }}>
          <p style={{ margin: "4px 0" }}><b>{baseName(status.path ?? "")}</b></p>
          <p className="muted" style={{ margin: "4px 0" }} data-testid="livelink-line">{linkLine(status, t0, time)}</p>
          {status.waitMs > 1500 && <p className="muted" style={{ margin: "4px 0" }}>{t("livelink.big").replace("{seconds}", () => String(Math.round(status.waitMs / 1000)))}</p>}
          <p className="muted" style={{ margin: "4px 0" }}>{t("livelink.d5")}</p>
        </div>
      ) : (
        <div style={{ margin: "10px 0" }}>
          <label className="field">
            <span>{t("livelink.format")}</span>
            <select className="units-select" value={format} onChange={(e) => setFormat(e.target.value as LinkFormat)}>
              {LINK_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
          <div className="row gap" style={{ alignItems: "center", margin: "8px 0" }}>
            <button className="btn small" onClick={() => void choose()}>{t("livelink.choose")}</button>
            <span className="muted" title={path ?? ""}>{path ? baseName(path) : t("livelink.nofile")}</span>
          </div>
          <p className="muted" style={{ margin: "4px 0" }}>{t("livelink.d5")}</p>
        </div>
      )}
      <SheetFoot>
        {status.on ? (
          <button className="btn primary" autoFocus onClick={() => (onStop(), onClose())}>{t("livelink.stop")}</button>
        ) : (
          <button className="btn primary" disabled={!path} autoFocus onClick={() => path && (onStart({ format, path }), onClose())}>{t("livelink.start")}</button>
        )}
      </SheetFoot>
    </Sheet>
  );
}
