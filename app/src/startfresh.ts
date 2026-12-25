// Starting from the welcome screen: a blank model or a template takes the place of the model that is open. When that one
// has work the person is asked first (the same question the finished examples ask), and what the start does is one undo step.
import type { Reply } from "./engine";

type T = (id: string) => string;

/** What the question says about the model that is open: it is kept in Backups (in the person's language). */
export const replaceHint = (t: T): string => t("replace.hint").replace("{restore}", () => `${t("menu.file")} › ${t("menu.restore")}`);

/** The parts of a scene that are work: anything drawn or placed, not the settings of an empty model. */
interface Held {
  faces?: unknown[];
  edgeList?: unknown[];
  groups?: unknown[];
  instances?: unknown[];
  components?: unknown[];
  clouds?: unknown[];
  annotations?: unknown[];
  guides?: unknown[];
  photoPoints?: unknown[];
  figures?: unknown[];
  cages?: Record<string, unknown>;
  loose?: number;
}

/** The model has work worth asking about (faces, lines, groups, components, point clouds, text and dimensions, guides, photo
 *  points, figures, subdivision cages): an empty one is replaced without a word. */
export const hasWork = (scene: Held | null | undefined): boolean => {
  if (!scene) return false;
  const lists = [scene.faces, scene.edgeList, scene.groups, scene.instances, scene.components, scene.clouds, scene.annotations, scene.guides, scene.photoPoints, scene.figures];
  return lists.some((l) => (l?.length ?? 0) > 0) || Object.keys(scene.cages ?? {}).length > 0 || (scene.loose ?? 0) > 0;
};

/** Ask first when the open model has work. `ask` is the app's yes/no question; true when the start may go on. */
export async function mayReplace(scene: Held | null | undefined, title: string, t: T, ask: (title: string, hint: string, ok: string) => Promise<boolean>, ok = t("replace.start")): Promise<boolean> {
  return !hasWork(scene) || ask(title, replaceHint(t), ok);
}

/** Run `build` (the new model and what goes in it) as one undo step: a batch of the engine's, closed whatever happens. */
export async function inOneStep<T>(exec: (cmd: Record<string, unknown>) => Promise<Reply>, build: () => Promise<T>): Promise<T> {
  const b = await exec({ cmd: "begin_batch" });
  try {
    return await build();
  } finally {
    if (b.ok) await exec(typeof b.batch === "number" ? { cmd: "end_batch", id: b.batch } : { cmd: "end_batch" });
  }
}
