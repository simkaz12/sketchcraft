// The two 3D mouse choices SketchCraft makes itself when 3Dconnexion's driver (3DxWare) moves the camera through its
// Navigation Library: what the model turns around, and whether that point is drawn. Speed, axes and keys belong to
// the driver's own settings program. Changes save and apply at once.

import { useSyncExternalStore } from "react";
import { savedSettings, store } from "./skins";

export const NAVLIB_PIVOTS = ["cursor", "centre", "selection"] as const;
export type NavlibPivot = (typeof NAVLIB_PIVOTS)[number];

export interface NavlibSettings {
  /** what the model turns around: the point under the pointer, the middle of the screen, or the selection */
  pivot: NavlibPivot;
  /** draw that point while the model turns */
  showPivot: boolean;
}

export const DEFAULT_NAVLIB: NavlibSettings = { pivot: "cursor", showPivot: true };

export const NAVLIB_KEY = "sketchcraft.navlib";

/** The saved settings; a missing, unknown or unreadable value falls back to its default, one at a time. */
export function loadNavlibSettings(): NavlibSettings {
  return savedSettings(NAVLIB_KEY, DEFAULT_NAVLIB, { pivot: NAVLIB_PIVOTS });
}

let current = loadNavlibSettings();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export const navlibSettings = {
  get: () => current,
  /** change a setting (saved straight away) */
  set(next: NavlibSettings) {
    current = next;
    store.set(NAVLIB_KEY, JSON.stringify(next));
    listeners.forEach((l) => l());
  },
  subscribe,
};

/** Re-render when the settings change. */
export function useNavlibSettings(): NavlibSettings {
  return useSyncExternalStore(subscribe, navlibSettings.get);
}
