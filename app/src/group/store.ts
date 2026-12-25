// Build with friends: the one room this window is in, if any. The page reads it (the bar, the dialog, the view's
// presence) and the engine's gate (engine.ts) asks it about every command. Not in a room: nothing here is active.
import { setInRoom } from "../inroom";
import { useSyncExternalStore } from "react";
import { execHere, execPluginHere, modelText, setRoomGate } from "../engine";
import { generateCode, hostIdFor, normalizeCode, roomIdFor } from "./code";
import { pad } from "../scratchpad/store";
import { savePrefs, type GroupPrefs } from "./prefs";
import { GroupSession, RoomError, type Deps, type SocketLike } from "./session";

/** How many codes to try when a made-up one happens to be in use already. */
const CODE_TRIES = 5;

let room: GroupSession | null = null;
const watchers = new Set<() => void>();
let unwatch: (() => void) | null = null;

const publish = () => watchers.forEach((cb) => cb());
const subscribe = (cb: () => void) => (watchers.add(cb), () => void watchers.delete(cb));

/** The room this window is in (also after the host has left: the person still holds their copy and may save it). */
export const currentRoom = (): GroupSession | null => room;
export const useRoom = (): GroupSession | null => useSyncExternalStore(subscribe, currentRoom);

/** What the session needs from the page: the engine, the clock, a real socket. */
export interface PageDeps {
  t: (key: string) => string;
  notify: (key: string, bad?: boolean, vars?: Record<string, string>) => void;
  /** the model on screen should be drawn again */
  changed: () => void;
}

const timers: Deps["timers"] = {
  every: (fn, ms) => {
    const id = window.setInterval(fn, ms);
    return () => window.clearInterval(id);
  },
  after: (fn, ms) => {
    const id = window.setTimeout(fn, ms);
    return () => window.clearTimeout(id);
  },
};

const depsFor = (page: PageDeps): Deps => ({
  open: (url) => new WebSocket(url) as unknown as SocketLike,
  now: () => Date.now(),
  timers,
  // the room's commands run the way a plugin's would: through the engine's allowlist and checks
  runShared: (cmd, label) => execPluginHere(cmd, label),
  modelText,
  openModel: (text) => execHere({ cmd: "open", data: text }),
  changed: page.changed,
  t: page.t,
  notify: page.notify,
  pad,
});

export interface EnterOptions extends Pick<GroupPrefs, "server" | "name" | "color"> {
  mode: "create" | "join";
  roomName: string;
  /** the code typed (join) */
  code?: string;
}

/** Make or join a room. Rejects with a `RoomError` (its `reason` says why). On success the window is in the room. */
export async function enterRoom(o: EnterOptions, page: PageDeps): Promise<GroupSession> {
  if (room?.active) throw new RoomError("closed");
  const deps = depsFor(page);
  for (let tries = 0; ; tries++) {
    const code = o.mode === "join" ? normalizeCode(o.code ?? "") : generateCode();
    if (!code) throw new RoomError("no-room");
    const session = new GroupSession({ server: o.server, code, roomId: await roomIdFor(code), hostId: await hostIdFor(code), role: o.mode === "create" ? "host" : "guest", name: o.name, color: o.color, roomName: o.roomName }, deps);
    try {
      await session.connect();
    } catch (e) {
      // a made-up code that is already a room: try another
      if (e instanceof RoomError && e.reason === "taken" && o.mode === "create" && tries < CODE_TRIES) continue;
      throw e;
    }
    savePrefs({ server: o.server, name: o.name, color: o.color });
    unwatch?.();
    room = session;
    setRoomGate((cmd, real) => session.gate(cmd, real));
    setInRoom(true);
    // a room that has ended (the host left, or the connection is gone for good) hands the model back to its person
    unwatch = session.onView((v) => {
      if (v.phase === "closed" || v.phase === "host-left") (setRoomGate(null), setInRoom(false));
      publish();
    });
    publish();
    return session;
  }
}

/** Leave the room, and forget it (after a host-left or closed room too: the copy stays in the window). */
export function leaveRoom(): void {
  room?.leave();
  unwatch?.();
  unwatch = null;
  room = null;
  setRoomGate(null);
  setInRoom(false);
  publish();
}
