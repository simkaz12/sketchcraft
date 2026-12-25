// File › Restore from backup…: the model's earlier copies, newest first. Restoring is one undo step
// (and the model it replaces is kept as a backup first); "Save a copy" leaves the model alone and puts the
// old version in a Restored folder beside it. Work SketchCraft set aside (a plugin run another program cut
// across, a model file it couldn't read) is listed here too.

import { useEffect, useState } from "react";
import { exec, type Reply } from "./engine";
import { Icons } from "./icons";
import { useLocale } from "./locale";
import { ago, bytes, cleanItems, type Item } from "./restoreclean";
import { Sheet } from "./sheet";

type Run = (cmd: Record<string, unknown>) => Promise<Reply>;

export function RestoreDialog({ run, onClose, onToast }: { run: Run; onClose: () => void; onToast: (t: string, bad?: boolean) => void }) {
  const { t } = useLocale();
  const [items, setItems] = useState<Item[] | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    exec({ cmd: "list_backups" }).then(
      (r) => {
        if (!live) return;
        if (r.ok) setItems(cleanItems(r.items));
        else setProblem(String(r.error ?? t("restore.listFail")));
      },
      (e) => live && setProblem(String(e))
    );
    return () => {
      live = false;
    };
  }, []);

  const act = async (it: Item, mode: "replace" | "copy") => {
    setBusy(`${it.kind}:${it.name}:${mode}`);
    try {
      const r = await run({ cmd: "restore_backup", kind: it.kind, name: it.name, mode });
      if (!r.ok) return;
      if (mode === "replace") {
        onToast(t("restore.doneToast"));
        onClose();
      } else {
        const p = String(r.path ?? "");
        onToast(t("restore.copyToast").replace("{file}", () => String(String(p.split("/").pop()))));
        await exec({ cmd: "reveal", path: p });
      }
    } finally {
      setBusy(null);
    }
  };

  const backups = (items ?? []).filter((i) => i.kind === "backup");
  const aside = (items ?? []).filter((i) => i.kind !== "backup");
  const row = (it: Item) => {
    const d = new Date(it.secs * 1000);
    return (
      <li key={`${it.kind}:${it.name}`} className="restore-row">
        <span className="restore-when">
          <b>{ago(it.secs, undefined, t)}</b>
          <span className="muted small">{d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
        </span>
        <span className="restore-what">{it.label}</span>
        <span className="restore-size muted small" title={it.size > 100 * 1024 * 1024 ? t("restore.bigTip") : undefined}>{bytes(it.size)}{it.size > 100 * 1024 * 1024 ? ` ${t("restore.big")}` : ""}</span>
        <span className="restore-acts">
          <button className="btn small" disabled={busy !== null} onClick={() => act(it, "replace")} title={t("restore.restoreTip")}>
            {t("restore.restore")}
          </button>
          <button className="btn small" disabled={busy !== null} onClick={() => act(it, "copy")} title={t("restore.copyTip")}>
            {t("restore.copy")}
          </button>
        </span>
      </li>
    );
  };
  return (
    <Sheet onClose={onClose} label={t("restore.title")} width={720}>
      <div className="sheet-head">
        <b>{t("restore.title")}</b>
        <span className="muted">{t("restore.versions")}</span>
      </div>
      {(problem || (items && !items.length)) && (
        <div className="restore-empty">
          <Icons.undo />
          <p>{problem || t("restore.none")}</p>
        </div>
      )}
      {!problem && items === null && <p className="muted">{t("restore.loading")}</p>}
      {backups.length > 0 && <ul className="restore-list">{backups.map(row)}</ul>}
      {aside.length > 0 && (
        <>
          <h4 className="restore-sub">{t("restore.aside")}</h4>
          <p className="muted small">{t("restore.asideNote")}</p>
          <ul className="restore-list">{aside.map(row)}</ul>
        </>
      )}
      {!!items?.length && <p className="muted small">{t("restore.help")}</p>}
    </Sheet>
  );
}
