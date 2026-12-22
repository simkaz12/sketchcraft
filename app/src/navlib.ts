// Joins the desktop shell's connection to 3Dconnexion's Navigation Library (app/src-tauri/src/navlib) to the view's
// camera host (viewport/navlibpose.ts): what the view shows goes to the shell, and the driver's camera moves, motion,
// commands and rotation point come back. The view is only watched while the driver is the one connected.

import { useEffect, useRef, type RefObject } from "react";
import { inTauri } from "./engine";
import type { MenuAction } from "./menuactions";
import { NAVLIB_COMMANDS } from "./navlibcommands";
import { navlibSettings, type NavlibSettings } from "./navlibsettings";
import { spaceMouse } from "./spacemousestore";
import type { CameraHost } from "./viewport/navlibpose";
import type { ViewportApi } from "./viewport/types";

export interface NavlibTransport {
  listen(event: string, cb: (payload: unknown) => void): () => void;
  invoke(command: "navlib_state" | "navlib_commands", args: Record<string, unknown>): void;
}

export interface NavlibDeps {
  transport: NavlibTransport;
  host: () => CameraHost | null;
  actions: () => Record<string, MenuAction>;
  status: {
    status: () => { connected: boolean; via: string };
    subscribe: (cb: () => void) => () => void;
  };
  settings: {
    get: () => NavlibSettings;
    subscribe: (cb: () => void) => () => void;
  };
  schedule: (fn: () => void) => () => void;
}

interface PivotMark {
  visible: boolean;
  position: [number, number, number];
}

const COMMAND_IDS = new Set(NAVLIB_COMMANDS.map((c) => c.id));

/** Returns the way to disconnect. */
export function connectNavlib(deps: NavlibDeps): () => void {
  const { transport, settings } = deps;
  let watched: { host: CameraHost; stop: () => void } | null = null;
  let queued: (() => void) | null = null;
  let moving = false;
  let mark: PivotMark | null = null;

  function cancelQueued() {
    queued?.();
    queued = null;
  }

  function push(motionStart = false) {
    cancelQueued();
    const host = deps.host();
    if (!host) return;

    const snapshot = host.snapshot();
    const mode = settings.get().pivot;
    const underPointer = mode === "cursor" || (mode === "selection" && !snapshot.selectionBox);
    const pivot = underPointer ? snapshot.pivot : host.pivotFor(mode);

    transport.invoke("navlib_state", { snapshot: { ...snapshot, pivot, ...(motionStart && { motionStart }) } });
  }

  function queue() {
    queued ??= deps.schedule(() => {
      queued = null;
      push();
    });
  }

  function drawMark() {
    const shown = mark?.visible && settings.get().showPivot;
    deps.host()?.showPivot(shown ? mark!.position : null);
  }

  function setMotion(active: boolean) {
    moving = active;
    deps.host()?.motion(active);
    if (active) push(true);
  }

  function unwatch() {
    if (!watched) return;
    cancelQueued();
    watched.stop();
    if (moving) setMotion(false);
    mark = null;
    watched.host.showPivot(null);
    watched = null;
  }

  function follow() {
    const { connected, via } = deps.status.status();
    if (!connected || via !== "navlib") return unwatch();
    if (watched) return;

    const host = deps.host();
    if (!host) return;
    watched = { host, stop: host.subscribe(queue) };
    push();
  }

  const stops = [
    transport.listen("navlib-view", (payload) => {
      deps.host()?.apply(payload as Parameters<CameraHost["apply"]>[0]);
      if (!moving && watched) queue();
    }),
    transport.listen("navlib-motion", (payload) => setMotion(payload === true)),
    transport.listen("navlib-command", (payload) => {
      if (typeof payload !== "string" || !COMMAND_IDS.has(payload)) return;
      const action = deps.actions()[payload];
      if (action?.enabled) action.run();
    }),
    transport.listen("navlib-pivot", (payload) => {
      mark = payload as PivotMark;
      drawMark();
    }),
    deps.status.subscribe(follow),
    settings.subscribe(() => {
      drawMark();
      if (watched) queue();
    }),
  ];

  transport.invoke("navlib_commands", { commands: NAVLIB_COMMANDS });
  follow();

  return () => {
    unwatch();
    cancelQueued();
    stops.forEach((stop) => stop());
  };
}

async function tauriNavlibTransport(): Promise<NavlibTransport> {
  const [{ listen }, { invoke }] = await Promise.all([import("@tauri-apps/api/event"), import("@tauri-apps/api/core")]);

  return {
    listen: (event, cb) => {
      const listening = listen<unknown>(event, (e) => cb(e.payload));
      return () => void listening.then((stop) => stop());
    },
    invoke: (command, args) => void invoke(command, args).catch(() => {}),
  };
}

/** Connects the Navigation Library to the view in the desktop app; nothing happens in a browser. */
export function useNavlib(api: RefObject<ViewportApi | null>, actions: Record<string, MenuAction>) {
  const latest = useRef(actions);
  latest.current = actions;

  useEffect(() => {
    if (!inTauri) return;
    let gone = false;
    let stop: (() => void) | null = null;

    void tauriNavlibTransport().then((transport) => {
      if (gone) return;
      stop = connectNavlib({
        transport,
        host: () => api.current?.cameraHost ?? null,
        actions: () => latest.current,
        status: spaceMouse,
        settings: navlibSettings,
        schedule: (fn) => {
          const id = requestAnimationFrame(fn);
          return () => cancelAnimationFrame(id);
        },
      });
    });

    return () => {
      gone = true;
      stop?.();
    };
  }, [api]);
}
