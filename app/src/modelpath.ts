/** A path that ⌘S may write to: a SketchCraft model file, never something else the storage was made to name. */
export function isModelPath(p: string | null | undefined): p is string {
  return !!p && p.length < 4096 && !p.includes("\0") && p.toLowerCase().endsWith(".sketchcraft");
}

/** Both containers use the same engine command, for picked files and drops. */
export const isGltf = (name: string) => /\.(gltf|glb)$/i.test(name);

/** What a drop on the window brings into the open model; anything else is pointed to File > Import. */
export const isDroppable = (name: string) => isGltf(name) || /\.(sketchcraft|skp|layout)$/i.test(name);
