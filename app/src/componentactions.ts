import type { MenuItem } from "./contextmenu";
import type { Scene } from "./engine";

export function hasSharedOutside(scene: Pick<Scene, "instances" | "components">, ids: number[]): boolean {
  const chosen = new Map<number, number>();
  for (const i of scene.instances) {
    if (ids.includes(i.id)) chosen.set(i.component, (chosen.get(i.component) ?? 0) + 1);
  }
  if (!chosen.size) return false;

  return scene.components.some((c) => {
    const picked = chosen.get(c.id);
    return picked !== undefined && c.placed + (c.inside ?? 0) > picked;
  });
}

export function replaceCommand(tile: string, ids: number[]): Record<string, unknown> {
  if (tile.startsWith("component:")) return { cmd: "replace_component", ids, component: Number(tile.slice("component:".length)) };
  if (tile.startsWith("file:")) return { cmd: "replace_component_file", ids, path: tile.slice("file:".length) };
  return { cmd: "replace_component", ids, asset: tile };
}

export function replaceItems(tile: string, ids: number[], run: (command: Record<string, unknown>) => unknown): MenuItem[] {
  const command = replaceCommand(tile, ids);
  return [
    { label: "Replace selected", labelId: "library.replaceSelected", run: () => void run(command) },
    {
      label: "Replace selected, keep bottom",
      labelId: "library.replaceSelectedBottom",
      tipId: "library.replaceSelectedBottomTip",
      run: () => void run({ ...command, align: "bottom" }),
    },
  ];
}
