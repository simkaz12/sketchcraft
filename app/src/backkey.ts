// Android's Back button (or the swipe from the edge), handed over by MainActivity.kt. It does what Escape does: closes what
// is open, one thing at a time. When there is nothing left to close it answers false, and Android puts the app away.
declare global {
  interface Window {
    sketchcraftBack?: () => boolean;
  }
}

/** Press Escape for the page: true when a window or a menu took it (they all stop the key's own action). */
export function pressEscape(): boolean {
  (document.activeElement as HTMLElement | null)?.blur?.();
  const e = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  return e.defaultPrevented;
}

/** `step` closes one thing and says whether there was one. */
export function onBackKey(step: () => boolean): () => void {
  window.sketchcraftBack = step;
  return () => {
    if (window.sketchcraftBack === step) delete window.sketchcraftBack;
  };
}
