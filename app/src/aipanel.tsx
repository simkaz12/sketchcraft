// The AI tab (#947): pick something, say what you want, and the agent you already have does it in the model.
import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { allowed, chatNow, chooseAgent, chosenAgent, compare, hear, listed, newChat, notSignedIn, opensAll, setChat, setTurn, useChat, working, type AgentEvent, type Change, type Part, type Pin, type Turn, type Yes } from "./agentchat";
import { exec, inTauri, type Reply, type Scene } from "./engine";
import { openLink } from "./links";
import { useLocale } from "./locale";
import type { Sel } from "./selection";
import { isAndroidUA } from "./typedkeys";
import { formatLength } from "./units";

/** The panel runs a program on the computer: not in a browser, and not on a phone. */
export const aiHere = () => inTauri && !isAndroidUA();

type Agent = { id: string; name: string; found: boolean };

const nameOf = (scene: Scene | null, id: number): string | null => {
  const g = scene?.groups.find((x) => x.id === id);
  if (g) return g.name;
  const i = scene?.instances.find((x) => x.id === id);
  return i ? i.name || "" : null;
};

/** What is picked, as pins (loose faces and lines can't be one: they belong to nothing). */
export const pinsOf = (scene: Scene | null, sel: Sel): Pin[] => [...sel.groups, ...sel.instances].flatMap((id) => {
  const name = nameOf(scene, id);
  return name == null ? [] : [{ id, name }];
});

const partsNow = async (pins: Pin[]): Promise<Part[]> => {
  const r: Reply = await exec({ cmd: "parts", ...(pins.length ? { ids: pins.map((p) => p.id) } : {}) });
  return r.ok ? ((r.parts as Part[]) ?? []) : [];
};

export function AiPanel({ scene, sel, refresh }: { scene: Scene | null; sel: Sel; refresh: () => Promise<void> }) {
  const { t } = useLocale();
  const chat = useChat();
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agent, setAgent] = useState(chosenAgent);
  const look = useCallback(() => void invoke<Agent[]>("agent_list").then(setAgents, () => setAgents([])), []);
  useEffect(() => {
    look();
  }, [look]);
  const cur = agents?.find((a) => a.id === agent && a.found);
  const sceneNow = useRef(scene);
  sceneNow.current = scene;

  const busy = working(chat);
  const picked = pinsOf(scene, sel);
  // the pin follows what is picked until something is asked; from then on it stays, so "make it wider" means the same thing
  const pins = chat.pins.length ? chat.pins : chat.whole ? [] : picked;
  const other = chat.pins.length > 0 && picked.length > 0 && picked.some((p) => !chat.pins.some((q) => q.id === p.id));

  const ask = async (text: string, on: Pin[], yes: Yes = { mayDelete: [], mayDeleteAlso: [] }) => {
    if (!text.trim() || working(chatNow())) return;
    const at = chatNow().turns.length;
    const turn: Turn = { ask: text.trim(), said: [], steps: [], changes: [], state: "working", began: Date.now() };
    setChat((c) => ({ turns: [...c.turns, turn], pins: on, whole: on.length === 0, draft: "" }));
    const units = scene?.units ?? "m";
    const size = (e: number[]) => e.map((x) => formatLength(x, units)).join(" × ");
    const before = await partsNow(on);
    const events = new Channel<AgentEvent>();
    let last: AgentEvent | null = null;
    events.onmessage = (e) => {
      if (e.kind === "session") setChat({ session: e.id });
      // the end is shown once the model's changes are known too
      else if (e.kind === "done") last = e;
      else setTurn(at, (x) => hear(x, e, (id) => nameOf(sceneNow.current, id)));
    };
    try {
      const id = await invoke<number>("agent_ask", { ask: { text: text.trim(), session: chatNow().session, only: on.map((p) => p.id), may_delete: yes.mayDelete, may_delete_also: yes.mayDeleteAlso, run: turn.began }, on: events });
      await refresh();
      const after = await partsNow(on);
      setTurn(at, (x) => ({ ...hear(x, last ?? { kind: "done", ok: true }, () => null), id, changes: compare(before, after, size) }));
    } catch (e) {
      setTurn(at, (x) => ({ ...x, state: "failed", error: String(e) }));
      await refresh();
    }
  };

  const undo = async (at: number, id: number) => {
    const r = await invoke<Reply & { kept?: number }>("agent_undo", { turn: id }).catch((e): Reply => ({ ok: false, error: String(e) }));
    setTurn(at, (x) => (r.ok ? { ...x, state: "undone", error: r.kept ? t("ai.keptYours") : undefined } : { ...x, error: r.error }));
    await refresh();
  };

  if (!aiHere()) return <p className="ai-note">{t("ai.desktopOnly")}</p>;
  if (!agents) return null;
  if (!cur) return <First agents={agents} onUse={(id) => (chooseAgent(id), setAgent(id))} look={look} />;

  return (
    <div className="ai" data-testid="ai-panel">
      <div className="ai-who">
        <i className="ai-dot" />
        <b>{cur.name}</b>
        <span className="muted">{busy ? t("ai.working") : t("ai.ready")}</span>
        {chat.turns.length > 0 && <button className="btn small ghost" disabled={busy} onClick={newChat} data-testid="ai-new">{t("ai.new")}</button>}
      </div>
      <Log turns={chat.turns} onUndo={undo} onYes={(x) => { const a = allowed(x.wants!, chat.pins); void ask(t("ai.yes"), a.pins, a); }} pins={chat.pins} />
      <form className="ai-ask" onSubmit={(e) => (e.preventDefault(), void ask(chat.draft, pins))}>
        <div className="ai-pins">
          {pins.length ? (
            <span className="ai-chip" data-testid="ai-pin">
              <b>{pins.map((p) => p.name || t("ai.unnamed")).join(", ")}</b>
              <small>{t("ai.onlyThis")}</small>
              <button type="button" disabled={busy} aria-label={t("ai.unpin")} title={t("ai.unpin")} onClick={() => setChat({ pins: [], whole: true })}>✕</button>
            </span>
          ) : (
            <span className="ai-chip all" data-testid="ai-pin"><b>{t("ai.whole")}</b></span>
          )}
          {(other || (chat.whole && picked.length > 0)) && !busy && (
            <button type="button" className="btn small ghost" data-testid="ai-pin-this" onClick={() => setChat({ pins: picked, whole: false })}>{t("ai.pin").replace("{name}", () => picked.map((p) => p.name || t("ai.unnamed")).join(", "))}</button>
          )}
        </div>
        <div className="ai-row">
          <textarea
            rows={2}
            value={chat.draft}
            aria-label={t("ai.input")}
            placeholder={t("ai.placeholder")}
            data-testid="ai-input"
            onChange={(e) => setChat({ draft: e.target.value })}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void ask(chat.draft, pins));
            }}
          />
          {busy ? (
            <button type="button" className="btn" data-testid="ai-stop" onClick={() => void invoke("agent_stop", { run: chatNow().turns.at(-1)?.began ?? 0 })}>{t("ai.stop")}</button>
          ) : (
            <button type="submit" className="btn primary" data-testid="ai-send" disabled={!chat.draft.trim()}>{t("ai.send")}</button>
          )}
        </div>
      </form>
    </div>
  );
}

function First({ agents, onUse, look }: { agents: Agent[]; onUse: (id: string) => void; look: () => void }) {
  const { t } = useLocale();
  // back from installing it: found without asking again
  useEffect(() => {
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [look]);
  return (
    <div className="ai ai-first" data-testid="ai-first">
      <h3>{t("ai.title")}</h3>
      <p>{t("ai.about")}</p>
      {agents.map((a) => (
        <div key={a.id} className="ai-agent">
          <i className={`ai-dot${a.found ? "" : " off"}`} />
          <span><b>{a.name}</b><small>{a.found ? t("ai.found") : t("ai.missing")}</small></span>
          {a.found ? <button className="btn small primary" onClick={() => onUse(a.id)} data-testid={`ai-use-${a.id}`}>{t("ai.use")}</button> : <button className="btn small" onClick={() => openLink("claude-code")}>{t("ai.get")}</button>}
        </div>
      ))}
      <button className="btn small ghost" onClick={() => openLink("agents")}>{t("ai.another")}</button>
    </div>
  );
}

function Log({ turns, pins, onUndo, onYes }: { turns: Turn[]; pins: Pin[]; onUndo: (at: number, id: number) => Promise<void>; onYes: (t: Turn) => void }) {
  const { t } = useLocale();
  const end = useRef<HTMLDivElement>(null);
  const [no, setNo] = useState(-1);
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [turns]);
  return (
    <div className="ai-log" role="log" aria-live="polite" data-testid="ai-log">
      {turns.length === 0 && <p className="ai-note">{t("ai.start")}</p>}
      {turns.map((x, i) => {
        const last = i === turns.length - 1;
        const over = x.state !== "working";
        const names = x.wants?.things.map((w) => w.name || t(w.kind === "loose" ? "ai.loose" : "ai.unnamed")) ?? [];
        // a yes that lets go of the pin says so
        const things = [listed(names), ...(x.wants && opensAll(x.wants, pins) ? [t("ai.whole")] : [])].filter(Boolean).join(", ");
        return (
          <div key={i} className="ai-turn">
            <div className="ai-me">{x.ask}</div>
            {x.said.map((s, k) => <p key={k} className="ai-said">{s}</p>)}
            {!over && <Working turn={x} />}
            {over && (x.changes.length > 0 || x.steps.length > 0) && (
              <div className="ai-did" data-testid="ai-did">
                {x.changes.length > 0 && <Changes rows={x.changes} />}
                {x.state === "undone" ? <span className="muted">{t("ai.undone")}</span> : x.id != null && x.changes.length + x.steps.length > 0 && <button className="btn small" data-testid="ai-undo" onClick={() => void onUndo(i, x.id!)}>{t("ai.undo")}</button>}
                {x.steps.length > 0 && <details><summary>{t("ai.steps").replace("{n}", () => String(x.steps.length))}</summary><code>{x.steps.join("\n")}</code></details>}
              </div>
            )}
            {x.state === "failed" && <p className="ai-bad" role="alert">{x.error === "unconnected" ? t("ai.unconnected") : notSignedIn(x.error) ? t("ai.signIn") : t("ai.failed").replace("{why}", () => x.error || "?")}</p>}
            {x.state === "stopped" && <p className="ai-note">{t("ai.stopped")}</p>}
            {(x.state === "done" || x.state === "undone") && x.error && <p className="ai-note">{x.error}</p>}
            {over && last && x.wants && no !== i && x.state !== "undone" && (
              <div className="ai-wants" data-testid="ai-wants">
                <b>{x.wants.delete ? (things ? t("ai.wantsDelete").replace("{things}", () => things) : t("ai.wantsDeleteSome")) : t("ai.wantsMore").replace("{things}", () => things)}</b>
                <div>
                  <button className="btn small primary" data-testid="ai-yes" onClick={() => onYes(x)}>{x.wants.delete ? t("ai.goAhead") : t("ai.letIt")}</button>
                  <button className="btn small" onClick={() => setNo(i)}>{t("ai.leaveIt")}</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}

function Working({ turn }: { turn: Turn }) {
  const { t } = useLocale();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <p className="ai-working" data-testid="ai-working">
      <i />
      {t("ai.progress").replace("{n}", () => String(turn.steps.length)).replace("{s}", () => String(Math.round((Date.now() - turn.began) / 1000)))}
    </p>
  );
}

function Changes({ rows }: { rows: Change[] }) {
  const { t } = useLocale();
  return (
    <table>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <th scope="row">{"of" in r && r.of ? `${r.of}: ` : ""}{t(`ai.row.${r.kind}`)}</th>
            <td>{"was" in r && r.was && <><s>{r.was}</s><br /></>}{r.kind === "material" && /^#[0-9a-f]{6}$/i.test(r.now) && <i className="ai-swatch" style={{ background: r.now }} />}{r.now || "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
