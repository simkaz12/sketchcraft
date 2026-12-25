// Scripts (#786): the "Save as plugin" window. Add the script to your own plugins, or save the .zip to give to someone.
import { useState } from "react";
import { confirm } from "../ask";
import { exec } from "../engine";
import { pickSave } from "../files";
import { useLocale } from "../locale";
import { cleanLabel } from "../pluginclean";
import { Sheet, SheetFoot, SheetHead } from "../sheet";
import type { Script } from "./run";
import { editScript, lastAuthor } from "./store";
import { nextVersion, pluginFiles, VERSION, type About } from "./toplugin";

const WIDTH = 440;

export function PluginDialog({ script, failed, reload, onClose, onToast }: { script: Script; /** its last run went wrong */ failed: boolean; /** read the plugins again */ reload: () => Promise<unknown>; onClose: () => void; onToast: (text: string, bad?: boolean) => void }) {
  const { t } = useLocale();
  const was = script.plugin;
  const [about, setAbout] = useState<About>({ name: script.name, description: was?.description ?? "", author: was?.author ?? lastAuthor(), version: was ? nextVersion(was.version) : "1.0.0" });
  const [bad, setBad] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (change: Partial<About>) => (setBad(""), setAbout((a) => ({ ...a, ...change })));
  const ready = about.name.trim() !== "" && VERSION.test(about.version.trim());
  const files = () => pluginFiles(script, { ...about, version: about.version.trim() }, __APP_VERSION__);
  const keep = () => editScript(script.id, { plugin: { description: about.description, author: about.author, version: about.version.trim() } });
  const wrong = (error: unknown) => setBad(cleanLabel(error, 300) || t("scripts.plugFailed"));

  const work = async (job: () => Promise<void>) => {
    if (busy || !ready) return;
    setBusy(true);
    setBad("");
    try {
      await job();
    } finally {
      setBusy(false);
    }
  };
  const install = () =>
    work(async () => {
      const zip = await exec({ cmd: "pack_plugin", files: files() });
      if (!zip.ok) return wrong(zip.error);
      const look = await exec({ cmd: "install_plugin", data: zip.data, preview: true });
      if (!look.ok) return wrong(look.error);
      const old = look.installed as { version?: string | null; sha256?: string } | null;
      if (old) {
        const what = t("plugins.replaces")
          .replace("{version}", () => cleanLabel(old.version, 40) || t("plugins.unknown"))
          .replace("{same}", () => t(old.sha256 === look.sha256 ? "plugins.identical" : "plugins.different"));
        if (!(await confirm(t("plugins.replaceQ").replace("{name}", () => cleanLabel(look.name, 60)), what, t("plugins.replace")))) return;
      }
      const r = await exec({ cmd: "install_plugin", data: zip.data, replace: !!old });
      if (!r.ok) return wrong(r.error);
      keep();
      await reload();
      onToast(t(r.replaced ? "plugins.updated" : "plugins.installed").replace("{name}", () => cleanLabel(r.name, 60)));
      onClose();
    });
  const save = () =>
    work(async () => {
      // checked before a place is asked for
      const all = files();
      const look = await exec({ cmd: "pack_plugin", files: all });
      if (!look.ok) return wrong(look.error);
      const file = about.name.trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase() || "plugin";
      const path = await pickSave(`${file}-${about.version.trim()}.zip`, "zip", t("scripts.plugZipKind"));
      if (!path) return;
      const r = await exec({ cmd: "pack_plugin", files: all, path });
      if (!r.ok) return wrong(r.error);
      keep();
      onToast(t("render.saved").replace("{file}", () => String(path.split(/[\\/]/).pop())));
      onClose();
    });

  const text = (key: "name" | "description" | "author" | "version", label: string, max: number) => (
    <label className="field">
      <span>{t(label)}</span>
      <input value={about[key]} maxLength={max} data-testid={`plug-${key}`} onChange={(e) => set({ [key]: e.target.value })} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()} />
    </label>
  );
  return (
    <Sheet onClose={onClose} label={t("scripts.toPluginTitle")} width={WIDTH} className="script-plugin">
      <SheetHead title={t("scripts.toPluginTitle")} note={t("scripts.toPluginNote")} />
      {text("name", "scripts.plugName", 60)}
      {text("description", "scripts.plugDescription", 300)}
      {text("author", "scripts.plugAuthor", 80)}
      {text("version", "scripts.plugVersion", 14)}
      {!VERSION.test(about.version.trim()) && <p className="sp-bad">{t("scripts.plugVersionBad")}</p>}
      {failed && <p className="sp-bad" data-testid="plug-warning">{t("scripts.plugLastFailed")}</p>}
      {script.lang === "ruby" && script.object && <p className="muted">{t("scripts.plugRuby")}</p>}
      <p className="muted">{t("scripts.plugShare")}</p>
      {bad && <p className="sp-bad" role="alert" data-testid="plug-error">{bad}</p>}
      <SheetFoot>
        <button className="btn ghost" disabled={busy || !ready} data-testid="plug-zip" onClick={() => void save()}>
          {t("scripts.plugZip")}
        </button>
        <button className="btn primary" disabled={busy || !ready} data-testid="plug-install" onClick={() => void install()}>
          {t("scripts.plugInstall")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
