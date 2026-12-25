# SketchCraft community plugins

The list of community plugins for [SketchCraft](https://github.com/jasonsutter87/sketchcraft). People find them in the app
under **File › Plugins ▸ Manage plugins… › Browse**, and at <https://trysketchcraft.com/plugins/>.

## Add your plugin

You need a GitHub account. You don't need Git: all of this works in the browser.

1. Make the plugin. [Write a plugin in 10 minutes](https://github.com/jasonsutter87/sketchcraft/blob/main/docs/PUBLISH-A-PLUGIN.md)
   starts from a template that builds the zip for you.
2. Publish a release of it. The release page shows the entry to copy, filled in.
3. Here: **Add file › Create new file**, name it `plugins/<id>.json`, and paste the entry.
4. In the same pull request, add a picture: **Add file › Upload files**, `pictures/<id>-1.jpg` (up to six, 3 MB each).

A bot downloads the zip and checks it. Open **Details › Summary** to read what it says; if something is wrong, it says what to
change. A maintainer merges it, and it is in the app after the next update of the site.

```json
{
  "id": "board-feet",
  "author": "Your name",
  "summary": "Totals the board feet of the selected parts.",
  "tags": ["Woodworking"],
  "repo": "https://github.com/you/board-feet",
  "license": "MIT",
  "version": "1.0.0",
  "url": "https://github.com/you/board-feet/releases/download/v1.0.0/board-feet.zip",
  "sha256": "the zip's SHA-256",
  "changes": "First version."
}
```

`tags` are up to four of: Architecture, Woodworking, Game dev, Concept art, Terrain, Drawings, Utilities, Mechanical.

**A new version** is the same: edit your entry's `version`, `url`, `sha256` and `changes`.

## Community and Reviewed

- **Community**: it passed the bot. Nobody has read its code, and the app says so before installing it.
- **Reviewed**: a maintainer read the code of *that exact zip*. A new version is Community again until it is read.

Every plugin runs in SketchCraft's sandbox: it can use modeling commands, see only files you pick, and download only from the
hosts it lists, which the app shows before you install it.

## For maintainers

- Merge when the check is green and the entry is honest: the name and picture aren't somebody else's, and the repository's
  owner is who opened the pull request. The bot says loudly when an entry's repository changes.
- To mark a version Reviewed, read the code **in the zip** (not the repository, which can differ), then add its SHA-256 to
  `reviewed.json`: `{ "board-feet": ["<sha256>"] }`.
- To take a plugin down, delete its entry and pictures and rebuild the site. Copies people installed stay on their computers.
- The site's copy is made with SketchCraft's own tools, which check every plugin again:

  ```
  node tools/plugins/check-community.mjs build <this repository> <out>
  node tools/plugins/build-library.mjs <out> --community <out>/community.json
  ```
