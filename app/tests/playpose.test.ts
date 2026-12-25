// Leaving Play while a pose is still on its way (#413): the model must end up as it was drawn, not posed.
import { expect, it, vi } from "vitest";
import { PlaySession, type PlayOptions } from "../src/play/session";

it("puts the pose back after the one still on its way", async () => {
  vi.stubGlobal("document", { pointerLockElement: null });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  let shown: number | null = null;
  const slow: (() => void)[] = [];
  const show = (t: number | null) =>
    new Promise<void>((done) => {
      const land = () => ((shown = t), done());
      // a pose takes a while; putting it back is quick
      if (t == null) land();
      else slow.push(land);
    });
  const ended = vi.fn();
  const rig = { controls: { enabled: false, update: () => {} }, el: {} };
  const s = new PlaySession({ rig, scene: {}, onHud: () => {}, onEnd: ended, anim: { range: [0, 2], show } } as unknown as PlayOptions);
  s.active = true;
  (s as unknown as { animate(now: number): void }).animate(1000);
  expect(slow).toHaveLength(1);
  s.stop();
  slow[0]();
  await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
  expect(shown).toBeNull();
  vi.unstubAllGlobals();
});
