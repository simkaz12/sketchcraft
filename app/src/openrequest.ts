// A .sketchcraft, .layout or .skp file the system asked the app to open (double-click in Explorer or Finder, "Open with", a
// second launch): the app's backend queues the path; the page opens each one exactly as File > Open does, so the title,
// currentFile and the save destination all follow the document that is really loaded (#377).

/** Open every queued file in order; the last one that opens is the one left showing. `failed` hears about each that couldn't be opened. */
export async function drainOpenRequests(take: () => Promise<string | null>, open: (path: string) => Promise<boolean>, failed: (path: string) => void): Promise<number> {
  let opened = 0;
  for (let guard = 0; guard < 32; guard++) {
    const path = await take();
    if (!path) break;
    if (await open(path)) opened++;
    else failed(path);
  }
  return opened;
}
