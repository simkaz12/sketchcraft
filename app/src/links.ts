// The few web pages the menus link to. In the desktop app the address is picked by name in Rust (open_link), never
// taken from the page; in a browser tab it opens as a new tab.
import { invoke } from "@tauri-apps/api/core";

export const LINKS = {
  website: "https://trysketchcraft.com/",
  repo: "https://github.com/jasonsutter87/sketchcraft",
  license: "https://github.com/jasonsutter87/sketchcraft/blob/main/LICENSE",
  changelog: "https://github.com/jasonsutter87/sketchcraft/blob/main/CHANGELOG.md",
  issues: "https://github.com/jasonsutter87/sketchcraft/issues",
  plugins: "https://trysketchcraft.com/plugins/",
  "claude-code": "https://claude.com/claude-code",
  agents: "https://github.com/jasonsutter87/sketchcraft/blob/main/docs/dev/ai-recipes.md",
} as const;

export type LinkName = keyof typeof LINKS;

export function openLink(which: LinkName) {
  // looked up when asked, so this file loads where there is no window (the unit tests)
  if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) void invoke("open_link", { which });
  else window.open(LINKS[which], "_blank", "noopener,noreferrer");
}
