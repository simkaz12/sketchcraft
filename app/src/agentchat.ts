// The AI panel's conversation (#947): what was asked, what the person's own agent said, and what changed in the model.
// It lives here and not in the panel, so it goes on while another tab is open. The agent itself is run by
// src-tauri/src/agents.rs; what it may change is checked by the engine (core/src/agentscope.rs), not here.
import { useSyncExternalStore } from "react";

/** Something pinned: the only thing the agent may change. */
export type Pin = { id: number; name: string };
/** One thing the agent was stopped at, or asked for. No id: loose lines and faces, a material, a setting. */
export type Thing = { kind: string; id?: number; name: string; /** what a yes to deleting it is given by, without an id */ key?: string };
/** A part before and after (the engine's `parts`). */
export type Part = { id: number; name: string; material?: string | null; extent?: number[]; origin?: number[] };
export type Change = { kind: "size" | "material" | "name"; of?: string; was: string; now: string } | { kind: "moved"; of?: string; now: string } | { kind: "added" | "removed"; now: string };

export type Turn = {
  ask: string;
  said: string[];
  /** the commands it ran, as text, for "See the steps" */
  steps: string[];
  /** what it wants a yes for */
  wants?: { delete?: boolean; things: Thing[] };
  changes: Change[];
  state: "working" | "done" | "stopped" | "failed" | "undone";
  error?: string;
  /** the answer's number, for Undo (once it is over) */
  id?: number;
  began: number;
};

export type AgentEvent =
  | { kind: "session"; id: string }
  | { kind: "unconnected" }
  | { kind: "text"; text: string }
  | { kind: "step"; looking: boolean; commands: string[] }
  | { kind: "refused"; word: string; things: Thing[] }
  | { kind: "needs"; ids?: number[]; delete?: boolean }
  | { kind: "done"; ok: boolean; stopped?: boolean; error?: string | null };

const MOST_STEPS = 400;

/** The turn after `e`. `name` says what an id is in the model now (null: nothing), so the agent can't make a name up. */
export function hear(turn: Turn, e: AgentEvent, name: (id: number) => string | null): Turn {
  switch (e.kind) {
    case "text":
      return { ...turn, said: [...turn.said, e.text] };
    case "step":
      return { ...turn, steps: [...turn.steps, ...e.commands].slice(-MOST_STEPS) };
    case "refused":
      return { ...turn, wants: merged(turn.wants, e.word === "delete", e.things) };
    case "needs": {
      const things = (e.ids ?? []).flatMap((id) => {
        const n = name(id);
        return n == null ? [] : [{ kind: "object", id, name: n }];
      });
      return things.length ? { ...turn, wants: merged(turn.wants, !!e.delete, things) } : turn;
    }
    case "unconnected":
      return { ...turn, state: "failed", error: "unconnected" };
    case "done":
      if (turn.state === "failed") return turn;
      return { ...turn, state: e.ok ? "done" : e.stopped ? "stopped" : "failed", error: e.error ?? undefined };
    default:
      return turn;
  }
}

function merged(old: Turn["wants"], del: boolean, things: Thing[]): Turn["wants"] {
  const all = [...(old?.things ?? [])];
  for (const t of things) if (!all.some((x) => x.kind === t.kind && x.id === t.id && x.name === t.name && x.key === t.key)) all.push(t);
  return { delete: !!old?.delete || del, things: all };
}

/** What may be deleted: ids, and the engine's keys for what has none. */
export type Yes = { mayDelete: number[]; mayDeleteAlso: string[] };

/** What a yes allows: more pins, the whole model (when something without an id is meant), or deleting just what was named. */
export function allowed(wants: NonNullable<Turn["wants"]>, pins: Pin[]): { pins: Pin[] } & Yes {
  const more = wants.things.filter((t) => t.kind === "object" && t.id != null);
  const yes = { mayDelete: wants.delete ? more.map((t) => t.id!) : [], mayDeleteAlso: wants.delete ? wants.things.flatMap((t) => t.key ?? []) : [] };
  if (!pins.length || more.length < wants.things.length) return { pins: [], ...yes };
  return { pins: [...pins, ...more.filter((t) => !pins.some((p) => p.id === t.id)).map((t) => ({ id: t.id!, name: t.name }))], ...yes };
}

/** How many things a button names; the rest are "…". */
const MOST_NAMES = 6;
export const listed = (names: string[]) => {
  const all = [...new Set(names)];
  return all.length > MOST_NAMES ? `${all.slice(0, MOST_NAMES).join(", ")}…` : all.join(", ");
};

/** Would a yes let go of the pin? The button says so then. */
export const opensAll = (wants: NonNullable<Turn["wants"]>, pins: Pin[]) => pins.length > 0 && allowed(wants, pins).pins.length === 0;

/** How many changed things are told one by one; the rest would only push the words away. */
const MOST_ROWS = 6;

/** What is different between two lists of parts: sizes, materials and names of what stayed, then what came and went. */
export function compare(before: Part[], after: Part[], size: (extent: number[]) => string): Change[] {
  const was = new Map(before.map((p) => [p.id, p]));
  const is = new Set(after.map((p) => p.id));
  const rows: Change[] = [];
  const several = after.filter((p) => was.has(p.id)).length > 1;
  for (const p of after) {
    const b = was.get(p.id);
    if (!b || rows.length >= MOST_ROWS) continue;
    const of = several ? p.name : undefined;
    if (b.name !== p.name) rows.push({ kind: "name", was: b.name, now: p.name });
    const [sb, sp] = [b.extent ? size(b.extent) : "", p.extent ? size(p.extent) : ""];
    if (sb !== sp) rows.push({ kind: "size", of, was: sb, now: sp });
    // a part that was stretched has moved in a way its size already tells
    const far = b.origin && p.origin && sb === sp ? Math.hypot(...p.origin.map((x, i) => x - b.origin![i])) : 0;
    if (far > 1e-6) rows.push({ kind: "moved", of, now: size([far]) });
    if ((b.material ?? "") !== (p.material ?? "")) rows.push({ kind: "material", of, was: b.material ?? "", now: p.material ?? "" });
  }
  const names = (list: Part[]) => {
    const count = new Map<string, number>();
    for (const p of list) count.set(p.name, (count.get(p.name) ?? 0) + 1);
    const all = [...count].map(([n, c]) => (c > 1 ? `${c} × ${n}` : n));
    return all.length > MOST_ROWS ? `${all.slice(0, MOST_ROWS).join(", ")}…` : all.join(", ");
  };
  const added = names(after.filter((p) => !was.has(p.id)));
  const removed = names(before.filter((p) => !is.has(p.id)));
  if (added) rows.push({ kind: "added", now: added });
  if (removed) rows.push({ kind: "removed", now: removed });
  return rows;
}

/** Does this error mean the agent has no sign-in of its own yet? */
export const notSignedIn = (error?: string) => /not logged in|\/login|log ?in again|sign ?in|invalid api key|authenticat/i.test(error ?? "");

export type Chat = { turns: Turn[]; session: string | null; pins: Pin[]; /** the ✕: work anywhere, whatever is picked */ whole: boolean; draft: string };

const START: Chat = { turns: [], session: null, pins: [], whole: false, draft: "" };
let chat: Chat = START;
const heard = new Set<() => void>();

export const chatNow = () => chat;
export function setChat(next: Partial<Chat> | ((c: Chat) => Partial<Chat>)): void {
  chat = { ...chat, ...(typeof next === "function" ? next(chat) : next) };
  heard.forEach((f) => f());
}
export const newChat = () => setChat({ ...START });
export const setTurn = (at: number, f: (t: Turn) => Turn) => setChat((c) => ({ turns: c.turns.map((t, i) => (i === at ? f(t) : t)) }));
export const working = (c: Chat) => c.turns.at(-1)?.state === "working";

export const useChat = () =>
  useSyncExternalStore((f) => {
    heard.add(f);
    return () => void heard.delete(f);
  }, chatNow);

/** The agent the person chose; nothing runs before that. */
const AGENT_KEY = "sketchcraft.agent";
export function chosenAgent(store: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): string | null {
  try {
    return store?.getItem(AGENT_KEY) || null;
  } catch {
    return null;
  }
}
export function chooseAgent(id: string | null): void {
  try {
    if (id) localStorage.setItem(AGENT_KEY, id);
    else localStorage.removeItem(AGENT_KEY);
  } catch {
    // (it is asked again next time)
  }
}
