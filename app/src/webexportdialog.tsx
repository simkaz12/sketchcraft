// File > Export > Web page: choose how the page looks and where it opens, then write it (see webexport.ts, core/src/webexport.rs).
import { useEffect, useMemo, useState } from "react";
import { exec, inWasm, type Scene } from "./engine";
import { pickFolder, pickSave } from "./files";
import { LANGUAGE_TABLE } from "./languages";
import { useLocale } from "./locale";
import { BACKGROUNDS, bgLabel } from "./menumodel";
import { bytes } from "./restoreclean";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import type { Cam, Styles } from "./Viewport";
import { PAGE_CONTROLS, DEFAULT_PAGE_CONTROLS } from "./viewer/page";
import { CONTROL_LABELS, folderName, modelName, PAGE_WORDS, viewerAssets, webCommand, type PageBackground, type WebOptions } from "./webexport";

/** the folder's name beside its model's: "Desk lamp web page" */
const FOLDER_SUFFIX = "web page";
/** the model file for the online viewer: "Desk lamp.json" */
const MODEL_FILE_EXT = "json";

export function WebExportDialog({ scene, styles, camera, base, onClose, onToast }: { scene: Scene; styles: Styles; camera: () => Cam; base: string; onClose: () => void; onToast: (text: string, bad?: boolean) => void }) {
  const { t, language } = useLocale();
  const [options, setOptions] = useState<WebOptions>({ background: "model", autoRotate: false, start: "", controls: [...DEFAULT_PAGE_CONTROLS] });
  const [size, setSize] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const empty = scene.faces.length === 0 && scene.instances.length === 0;
  const name = folderName(base, FOLDER_SUFFIX);
  /** the viewer's files in the app's language, made once */
  const assets = useMemo(() => {
    const words: Record<string, string> = { lang: LANGUAGE_TABLE[language].tag };
    for (const [slot, id] of Object.entries(PAGE_WORDS)) words[slot] = t(id);
    return viewerAssets(words);
  }, [language]); // eslint-disable-line react-hooks/exhaustive-deps

  /** ask the engine (nothing is written) how big the page would be */
  useEffect(() => {
    if (empty) return;
    let live = true;
    void (async () => {
      try {
        const r = await exec(webCommand({ path: name, title: base, options, styles, camera: camera(), assets: await assets, dryRun: true }));
        if (live) r.ok ? setSize(Number(r.bytes)) : setErr(String(r.error ?? t("app.didntWork")));
      } catch {
        if (live) setErr(t("web.noViewer"));
      }
    })();
    return () => {
      live = false;
    };
    // the size does not change with these choices: asked once
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** write the page as a folder (a .zip in a browser), or with `fileOnly` just its data as one .json file for the online viewer */
  const go = async (fileOnly = false) => {
    setErr("");
    // the browser build has no folders to write to: one .zip of the page is downloaded
    const picked = fileOnly ? await pickSave(`${modelName(base)}.${MODEL_FILE_EXT}`, MODEL_FILE_EXT, "JSON") : inWasm ? await pickSave(`${name}.zip`, "zip", "ZIP") : await pickFolder(t("web.title"));
    if (!picked) return;
    const path = inWasm || fileOnly ? picked : `${picked.replace(/[\\/]+$/, "")}/${name}`;
    setBusy(true);
    try {
      const r = await exec(webCommand({ path, title: base, options, styles, camera: camera(), assets: fileOnly ? {} : await assets, fileOnly }));
      if (!r.ok) return setErr(String(r.error ?? t("app.didntWork")));
      onToast(t(fileOnly ? "web.fileOnly.done" : inWasm ? "web.zipDone" : "web.done").replace("{name}", () => path.split("/").pop() ?? path).replace("{size}", () => bytes(Number(r.bytes))));
      onClose();
    } catch {
      setErr(t("web.noViewer"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet onClose={onClose} label={t("web.title")} className="web-export" width={460}>
      <SheetHead title={t("web.title")} note={t("web.note")} />
      {empty && (
        <div className="muted" role="alert" data-testid="web-empty">
          {t("web.empty")}
        </div>
      )}
      <label className="field">
        <span>{t("web.background")}</span>
        <select className="units-select" value={options.background} onChange={(e) => setOptions({ ...options, background: e.target.value as PageBackground })} data-testid="web-background">
          <option value="model">{t("web.bg.model")}</option>
          {BACKGROUNDS.map((b) => (
            <option key={b} value={b}>
              {t(bgLabel(b))}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>{t("web.start")}</span>
        <select className="units-select" value={options.start} onChange={(e) => setOptions({ ...options, start: e.target.value })} data-testid="web-start">
          <option value="">{t("web.start.current")}</option>
          {scene.views.map((v) => (
            <option key={v.name} value={v.name}>
              {v.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>{t("web.autoRotate")}</span>
        <input type="checkbox" checked={options.autoRotate} onChange={(e) => setOptions({ ...options, autoRotate: e.target.checked })} data-testid="web-rotate" />
      </label>
      <fieldset className="web-controls" data-testid="web-controls">
        <legend>{t("web.controls")}</legend>
        {PAGE_CONTROLS.filter((c) => c !== "sections" || !!scene.sections?.length).map((c) => (
          <label key={c} className="web-control">
            <input type="checkbox" checked={options.controls.includes(c)} onChange={(e) => setOptions({ ...options, controls: PAGE_CONTROLS.filter((x) => (x === c ? e.target.checked : options.controls.includes(x))) })} data-testid={`web-control-${c}`} />
            <span>{t(CONTROL_LABELS[c])}</span>
          </label>
        ))}
      </fieldset>
      {!empty && (
        <p className="muted web-size" data-testid="web-size">
          {size == null ? t("web.sizing") : t("web.size").replace("{size}", () => bytes(size))}
        </p>
      )}
      {!inWasm && <p className="muted small">{t("web.where").replace("{name}", () => name)}</p>}
      <p className="muted small" data-testid="web-file-note">
        {t("web.fileOnly.note")}
      </p>
      {err && (
        <div className="muted" role="alert" data-testid="web-error">
          {err}
        </div>
      )}
      <SheetFoot>
        <button className="btn ghost" onClick={onClose}>
          {t("dialog.cancel")}
        </button>
        <button className="btn ghost" disabled={busy || empty} onClick={() => void go(true)} data-testid="web-file-only">
          {t("web.fileOnly")}
        </button>
        <button className="btn primary" disabled={busy || empty || size == null} onClick={() => void go()} data-testid="web-go">
          {busy ? t("web.working") : t("web.go")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
