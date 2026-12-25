// File > Build with friends…: make a room (an eight-character code to share) or join one, and the server the room is on.
import { useState, type CSSProperties } from "react";
import { useLocale } from "./locale";
import { Sheet, SheetFoot, SheetHead } from "./sheet";
import { MAX_BUILDERS } from "./group/code";
import { cleanServer, loadPrefs } from "./group/prefs";
import { RoomError, type RoomErrorReason } from "./group/session";
import { MAX_ROOM_NAME, PALETTE, cleanName } from "./group/wire";
import type { EnterOptions } from "./group/store";

type Mode = EnterOptions["mode"];

const ERROR_KEY: Record<RoomErrorReason, string> = {
  unreachable: "group.dlg.err.unreachable",
  "no-room": "group.dlg.err.noRoom",
  full: "group.err.full",
  taken: "group.dlg.err.taken",
  closed: "group.dlg.err.closed",
};

export function GroupDialog({ onEnter, onClose }: { /** makes or joins the room; resolves with its code */
  onEnter: (o: EnterOptions) => Promise<string>; onClose: () => void }) {
  const { t } = useLocale();
  const [prefs] = useState(loadPrefs);
  const [mode, setMode] = useState<Mode>("create");
  const [roomName, setRoomName] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState(prefs.name);
  const [color, setColor] = useState<string>(prefs.color);
  const [server, setServer] = useState(prefs.server);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // a room just made: the dialog now shows its code to share
  const [made, setMade] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const go = async () => {
    const address = cleanServer(server);
    const who = cleanName(name);
    if (!address) return setProblem(t("group.dlg.err.server"));
    if (!name.trim()) return setProblem(t("group.dlg.err.name"));
    setBusy(true);
    setProblem(null);
    try {
      const entered = await onEnter({ mode, roomName: roomName.trim(), code, server: address, name: who, color });
      if (mode === "create") (setMade(entered), setBusy(false));
      else onClose();
    } catch (e) {
      setProblem(t(e instanceof RoomError ? ERROR_KEY[e.reason] : "group.dlg.err.unreachable"));
      setBusy(false);
    }
  };

  const copy = () => void navigator.clipboard?.writeText(made ?? "").then(() => setCopied(true), () => {});

  if (made)
    return (
      <Sheet onClose={onClose} label={t("group.title")} className="group-dialog" width={440}>
        <SheetHead title={t("group.title")} note={t("group.made")} />
        <div className="group-big" data-testid="group-made-code" aria-label={t("group.code")}>
          {made}
        </div>
        <p className="muted group-fine">{t("group.madeHelp")}</p>
        <SheetFoot>
          <button className="btn ghost" onClick={onClose}>
            {t("group.done")}
          </button>
          <button className="btn primary" autoFocus onClick={copy} data-testid="group-copy">
            {t(copied ? "group.copied" : "group.copy")}
          </button>
        </SheetFoot>
      </Sheet>
    );

  return (
    <Sheet onClose={onClose} label={t("group.title")} className="group-dialog" width={440}>
      <SheetHead title={t("group.title")} note={t("group.note").replace("{max}", () => String(MAX_BUILDERS))} />
      <div className="group-tabs" role="tablist">
        {(["create", "join"] as const).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)} data-testid={`group-tab-${m}`}>
            {t(`group.tab.${m}`)}
          </button>
        ))}
      </div>
      {mode === "create" ? (
        <label className="field">
          {t("group.roomName")}
          <input value={roomName} maxLength={MAX_ROOM_NAME} onChange={(e) => setRoomName(e.target.value)} data-testid="group-room-name" />
        </label>
      ) : (
        <label className="field">
          {t("group.code")}
          <input className="group-code-input" value={code} maxLength={12} autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(e) => setCode(e.target.value.toUpperCase())} data-testid="group-code-input" />
        </label>
      )}
      <label className="field">
        {t("group.name")}
        <input value={name} maxLength={24} onChange={(e) => setName(e.target.value)} data-testid="group-name" />
      </label>
      <div className="field">
        {t("group.color")}
        <span className="group-swatches" role="radiogroup" aria-label={t("group.color")}>
          {PALETTE.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={c === color} className={`group-swatch${c === color ? " on" : ""}`} style={{ "--peer": c } as CSSProperties} onClick={() => setColor(c)} aria-label={c} />
          ))}
        </span>
      </div>
      <label className="field">
        {t("group.server")}
        <input className="group-server-input" value={server} spellCheck={false} onChange={(e) => setServer(e.target.value)} data-testid="group-server" />
      </label>
      <p className="muted group-fine">{t("group.serverHelp")}</p>
      {mode === "join" && <p className="muted group-fine">{t("group.joinWarn")}</p>}
      {problem && (
        <p className="group-problem" role="alert" data-testid="group-problem">
          {problem}
        </p>
      )}
      <SheetFoot>
        <button className="btn ghost" onClick={onClose}>
          {t("group.cancel")}
        </button>
        <button className="btn primary" disabled={busy} onClick={() => void go()} data-testid="group-go">
          {busy ? t("group.connecting") : t(mode === "create" ? "group.go.create" : "group.go.join")}
        </button>
      </SheetFoot>
    </Sheet>
  );
}
