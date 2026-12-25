// The welcome screen: when it shows at launch, and the recent files it lists.
import { expect, it } from "vitest";
import { recentHistory, recentFiles, type RecentFile } from "../src/recent";
import { withRecent } from "../src/recentmenu";
import { menusFor } from "../src/menumodel";
import { describeNativeMenuBar } from "../src/nativemenumodel";
import type { MenuAction } from "../src/menuactions";
import { STARTS, startsFor, startsInFeet, welcomeAtStart } from "../src/welcome";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

it("shows at launch unless turned off, and never in a test browser", () => {
  const s = store();
  expect(welcomeAtStart(s, false)).toBe(true);
  s.setItem("sketchcraft.welcome", "off");
  expect(welcomeAtStart(s, false)).toBe(false);
  expect(welcomeAtStart(store(), true)).toBe(false);
});

it("lists the last 30 models newest first, each once, and only model files", async () => {
  const s = store();
  const history = recentHistory(undefined, () => {}, s);
  for (let i = 0; i < 40; i++) await history.add(`/m/${i}.sketchcraft`, i);
  await history.add("/m/20.sketchcraft", 41);
  await history.add("/m/not-a-model.obj", 42);
  const list = recentFiles(s);
  expect(list).toHaveLength(30);
  expect(new Set(list.map((r) => r.path)).size).toBe(30);
  expect(list[0].path).toBe("/m/20.sketchcraft");
  expect(list[1].path).toBe("/m/39.sketchcraft");
  expect(list[29].path).toBe("/m/10.sketchcraft");
});

it("queues an Explorer open during migration, survives a stale webview and clears both lists", async () => {
  const s = store();
  const old = JSON.stringify([{ path: "C:/old.sketchcraft", at: 1 }]);
  s.setItem("sketchcraft.recent", old);
  let disk: RecentFile[] | null = null;
  let shown: RecentFile[] = [];
  const start = () => recentHistory(async (files) => {
    if (files) disk = files;
    return disk;
  }, (files) => { shown = files; }, s);
  const history = start();
  const path = String.raw`\\wsl.localhost\Ubuntu\Casa Kyoto.sketchcraft`;
  await Promise.all([history.load(), history.add(path, 2), history.add(path.toLowerCase(), 3)]);
  s.setItem("sketchcraft.recent", old);
  const restarted = start();
  await restarted.load();
  expect(shown.map((r) => r.path)).toEqual([path.toLowerCase(), "C:/old.sketchcraft"]);
  await restarted.clear();
  expect(recentFiles(s)).toEqual([]);
  s.setItem("sketchcraft.recent", old);
  await start().load();
  expect(shown).toEqual([]);
});

it("keeps working if the native store is unavailable", async () => {
  const s = store();
  const history = recentHistory(async () => { throw Error("offline"); }, () => {}, s);
  await history.add("/a/model.sketchcraft");
  expect(recentFiles(s)).toHaveLength(1);
});

it("places recent files after Open, distinguishes matching names and runs the chosen action", () => {
  const actions: Record<string, MenuAction> = {};
  const base = menusFor("animate");
  const files = ["a", "b"].map((dir, at) => ({ path: "/" + dir + "/house.sketchcraft", at }));
  let opened = "";
  const menus = withRecent(base, actions, files, (path) => { opened = path; }, () => { opened = ""; });
  const items = menus.find((m) => m.id === "file")!.items;
  const sub = items[items.findIndex((it) => "id" in it && it.id === "file.open") + 1];
  expect(sub).toMatchObject({ label: "menu.openRecent", items: [
    { text: "house.sketchcraft — /a/" }, { text: "house.sketchcraft — /b/" }, { sep: true }, { id: "file.clearRecent" }
  ] });
  const native = describeNativeMenuBar(menus, actions, [], (key) => key);
  const fileMenu = native.find((menu) => menu.text === "menu.file");
  expect(fileMenu?.items).toContainEqual(expect.objectContaining({ kind: "submenu", text: "menu.openRecent" }));
  actions["file.recent.1.1"].run();
  expect(opened).toBe(files[1].path);
  actions["file.clearRecent"].run();
  expect(opened).toBe("");
  withRecent(base, actions, [], () => {}, () => {});
  expect(actions["file.noRecent"].enabled).toBe(false);
  expect(JSON.stringify(base)).not.toContain("menu.openRecent");
});

it("reads junk in storage as no list", () => {
  const s = store();
  s.setItem("sketchcraft.recent", "{not json");
  expect(recentFiles(s)).toEqual([]);
  s.setItem("sketchcraft.recent", JSON.stringify([{ path: "/x/.hidden", at: 1 }, { path: 5, at: 2 }, "nope"]));
  expect(recentFiles(s).every((r) => r.path.endsWith(".sketchcraft"))).toBe(true);
});

it("offers each look in metric and in feet and inches", () => {
  for (const name of ["Simple", "Architectural", "Visualization"]) {
    const units = STARTS.filter((s) => s.name === name).map((s) => s.units);
    expect(units).toContain("ft");
    expect(units.some((u) => u === "m" || u === "mm")).toBe(true);
  }
});

it("offers one start per look, in feet where buildings are measured in feet", () => {
  expect(["en-US", "es-US", "en-GB", "de", ""].map((l) => startsInFeet(l))).toEqual([true, true, false, false, false]);
  expect(startsFor("", true).map((s) => s.id)).toEqual(["simple-ft", "arch-ft", "vis-ft"]);
  expect(startsFor("", false).map((s) => s.id)).toEqual(["simple-m", "arch-mm", "vis-m"]);
  // units picked by hand win over both
  expect(startsFor("cm", true).map((s) => s.units)).toEqual(["cm", "cm", "cm"]);
  expect(startsFor("cm", false).map((s) => s.name)).toEqual(["Simple", "Architectural", "Visualization"]);
});
