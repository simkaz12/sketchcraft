# Writing a SketchCraft plugin

New to this? [Write a plugin in 10 minutes, and publish it](PUBLISH-A-PLUGIN.md) starts from a template.

(Have a SketchUp Ruby extension instead? Many run as they are: see
[SketchUp Ruby scripts](dev/sketchup-ruby.md).)

(Just want to try something? **Window › Scripts** runs code without a folder or a `plugin.json`: see
[Scripts](SCRIPTS.md).)

A plugin adds commands to SketchCraft. It's a folder with two files:

```
~/Documents/SketchCraft/Plugins/
  my-plugin/
    plugin.json
    main.js
```

**File › Plugins ▸ Open plugins folder…** opens that folder. New plugins show up
the next time you open the Plugins menu, and in Shift+S.

## plugin.json

Only two plugins ship inside the app: **Cut list** and **Map region**. Every other plugin is a
download: **File › Plugins ▸ Get more plugins…** (also in Manage plugins… and Shift+S) opens the
library at <https://trysketchcraft.com/plugins/>, and **Manage plugins… › Install from file…** installs
the `.zip` you downloaded. Trace a GIF, Shelf unit, Stud wall, Copy along a path, Animation timeline, Scatter, Cabinets, Quantities, Play mode, Blueprint trace, Edges to tubes, Unfold to flat, Selection filters, Deck builder, Fences and gates, Furniture, Trees and plants, Tile and paving patterns, Panels and lattices, Gears, Finger-joint boxes, and Bolts, nuts and washers are downloads; their source stays in
`core/plugins/`, and the website zips it from there (everything in the folder at the top of the zip).

```json
{
  "name": "Board feet",
  "version": "1.0.0",
  "author": "You",
  "description": "Totals the board feet of the selected parts.",
  "requires": "0.3.15",
  "commands": [
    { "id": "board-feet", "label": "Board feet…", "hint": "Board feet of the selection" }
  ]
}
```

### `requires`: the least SketchCraft it works with

`"requires": "0.3.15"` (optional) says the plugin needs that version of SketchCraft or a later one: one to
three whole numbers separated by dots. Installing it on an older app is refused (`Trace a GIF needs SketchCraft
0.3.15 or later (you have 0.3.14)`), and one already in the Plugins folder is listed under the plugins as a
problem instead of running. A value that isn't a version is refused too. SketchCraft 0.3.14 and older ignore
the field, so it only protects newer apps.

### A tool bar button

Give a command an `"icon"` and it gets a button on the tool bar (in its own
group at the end, kept visible when the bar is short of room):

```json
{ "id": "board-feet", "label": "Board feet…", "icon": "board-feet.svg" }
```

The icon is an SVG or PNG file beside `main.js` (up to 256 KB), or SVG written
inline (`"icon": "<svg xmlns=…>…</svg>"`). Draw it on a 24 × 24 grid; a
mid-grey stroke reads on light and dark themes.

## main.js

```js
sketchcraft.command("board-feet", async (ctx) => {
  const ids = [...ctx.selection.groups, ...ctx.selection.instances];
  const { parts } = await ctx.run({ cmd: "parts", ids });
  const inches = (m) => m / 0.0254;
  const bf = parts.reduce((t, p) => t + (inches(p.size[0]) * inches(p.size[1]) * inches(p.size[2])) / 144, 0);
  ctx.show({
    title: "Board feet",
    text: `${bf.toFixed(1)} board feet in ${parts.length} parts.`,
    table: { columns: ["Part", "Board feet"], rows: parts.map((p) => [p.name, ((inches(p.size[0]) * inches(p.size[1]) * inches(p.size[2])) / 144).toFixed(2)]) },
  });
});
```

The built-in **Cut list** plugin is a longer example:
[core/plugins/cutlist/main.js](../core/plugins/cutlist/main.js).

## The API

`sketchcraft.command(id, fn)` adds a command. `fn(ctx)` runs when it's picked,
and can be `async`. `ctx` has:

| | |
| --- | --- |
| `ctx.selection` | `{ faces, edges, groups, instances }`: ids of what's selected |
| `ctx.units` | the model's units: `"m"`, `"cm"`, `"mm"`, `"ft"` or `"in"` (sizes are always meters) |
| `ctx.run(cmd)` | run an engine command, returns its reply (`{ ok, ... }` or `{ ok: false, error }`) |
| `ctx.show({ title, text, table })` | show a result; `table` is `{ columns: [...], rows: [[...], ...] }`, which people can copy or save as CSV |
| `ctx.ask(form)` | shows a form and returns the answers, or `null` if cancelled (below) |
| `ctx.toast(text)` | a short message at the top of the model |
| `ctx.select({ faces, edges, groups, instances })` | select these things (lists of ids; a kind left out is empty). Only the highlight changes: the model and the undo history are untouched. At most 200 times a run. Read what is in the open group with the `entities` command |
| `ctx.pickFile({ accept, title, text })` | the person picks a file; `{ name, bytes }` or `null` (below) |
| `ctx.fetch(url)` | download from a host your plugin.json lists (below) |
| `ctx.progress(text, fraction)` | say how far a long run has got (`fraction` 0–1 is optional) |

### Forms: `ctx.ask`

```js
const a = await ctx.ask({
  title: "Shelf unit",
  text: "A line or two about what happens.",
  ok: "Build",
  fields: [
    { id: "width", label: "Width", type: "length", value: 0.8, min: 0.2, max: 4 },
    { id: "count", label: "Shelves", type: "number", value: 3 },
    { id: "wood", label: "Wood", type: "choice", options: ["Pine", "Oak", "Birch ply"] },
    { id: "back", label: "Add a back", type: "check", value: true },
    { id: "note", label: "Label", type: "text", value: "" },
  ],
});
if (!a) return; // cancelled
```

A `length` is typed in the model's units (`2.4m`, `8'`, `90cm`) and comes back
in meters; `min` and `max` are checked before the form closes. Time spent on a
form doesn't count toward the one-minute limit.

A `file` field lets the person choose a file with the system's chooser (their
own click opens it). It comes back as `{ name, bytes }` (a `Uint8Array`), never
a path, and at most 25 MB. `accept` lists the extensions it takes:

```js
{ id: "gif", label: "Animation", type: "file", accept: ["gif"] }
```

A `region` field is a map: the person drags it so a square sits over the place
they want, sizes the square, or pastes a latitude and longitude. It comes back as
`{ lat, lon, size }` (size in meters, between `min` and `max`). Give `value`
to start somewhere; otherwise it opens where the last one was left.

```js
{ id: "area", label: "Area", type: "region", value: { lat: 47.6097, lon: -122.3422, size: 300 }, min: 50, max: 1000 }
```

Any field can have a `section` (a small heading above it), and check boxes in a
row are shown side by side. A field's `hint` shows under it.

## Files: `ctx.pickFile`

`ctx.pickFile(opts)` is a form with one file field, for when a file is all you
need:

```js
const f = await ctx.pickFile({ title: "Trace a GIF", accept: ["gif"] });
if (!f) return; // cancelled
ctx.toast(`${f.name}: ${f.bytes.length} bytes`);
```

A plugin gets only the files the person picks, one at a time. It can't list
folders, read anything else or write files.

A plugin can also ship a sample file: put it in the plugin's own folder, next to
`main.js` (a download's zip carries it), and name it:
`ctx.pickFile({ accept: ["gif"], sample: "dancing-bird.gif" })` adds a **Use the
sample** button next to the file chooser (Trace a GIF's Learn lesson starts from
it). The name must be a plain file name (lowercase letters, digits and dashes, then
a dot and a short extension: no folders, no `..`), and the file at most 4 MB. The app
reads that one file from the plugin's folder through the engine, never anything else
there; the zip installs `.gif`, `.png` and `.jpg` files along with `.json`, `.js`,
`.svg`, `.md`, `.txt` and `.rb`. The two built-in plugins' samples would come from the
app's own `samples/` folder. In the browser build a plugin installs only for the
session (its folder is in memory), and its sample works the same way.

## Downloads: `ctx.fetch` and `"network"`

A plugin that needs data from the web lists the hosts in plugin.json:

```json
{ "name": "Map region", "network": ["overpass-api.de", "*.openstreetmap.org"], "commands": [ ... ] }
```

`"*.example.org"` covers example.org and every name under it. At most 10 hosts;
addresses, ports and IP numbers aren't allowed, nor names that aren't on the public
internet (`localhost`, `.local`, `.lan`, `.internal`, `.test`, …), nor a `*.` over a name
that many owners share (`*.co.uk`, `*.github.io`: list your own name under it). Installing shows them ("Downloads
from: …"), installing a new version says which hosts it adds, and **File ›
Plugins** has a switch per plugin to turn its network off.

```js
const r = await ctx.fetch("https://overpass-api.de/api/interpreter?data=" + encodeURIComponent(query));
if (!r.ok) return ctx.toast(r.error);
const data = JSON.parse(r.text); // r.bytes (a Uint8Array) when the reply isn't text
```

SketchCraft does the download, not your plugin's worker (which still has no
`fetch` of its own), and checks every request against the plugin's **installed**
plugin.json: https only, a listed host, the usual port, no user name or password
in the address, redirects not followed, at most 32 MB a reply and 500 downloads a
run. Replies are kept for a month (older ones are cleaned out), so a plugin that ran
once works offline. Time spent downloading doesn't count toward the one-minute
limit, but one run has three minutes of downloading in all, and a site that doesn't
answer is given up on after 15 seconds (a minute if it goes quiet mid-way). While a
plugin runs, the window shows it with a Stop button; a plugin may show up to 20 forms
a run, one at a time, and is stopped after 5 cancelled in a row. Downloads need the
desktop app (the browser version has no network for plugins).

`ctx.run({ cmd: "gif_frames", data: <base64> })` reads an animated GIF's bytes (what `pickFile`
gave you, as base64) into `{ width, height, frames: [{ data: <PNG data: URL>, delay_ms }] }`:
at most 120 frames, a 4096 × 4096 canvas and 160 million pixels in all, pictures scaled to
800 px. The [Trace a GIF](../core/plugins/giftracer/main.js) plugin uses it.

`ctx.run({ cmd: "trace_plan", data: <base64> })` does the same for a floor-plan picture (a PNG or JPEG, base64, at
most 36 million pixels): it decodes it, shrinks it to 2400 px on its longer side if it is bigger, straightens a tilted
scan and answers `{ width, height, deskew_deg, image: <PNG data: URL> }`, the picture every later answer is measured in.
Send that `image` back with `scale` (pixels per metre of it, 4 to 2000; the person's two clicks and a typed length give
it) and `deskew: false` to trace it: `{ walls: [{ x0, y0, x1, y1, thickness }], doors, passages, windows: [{ x, y, width,
horizontal, swing }], stairs: [{ x, y, width, depth, direction, treads }], hollow, thickness }`, in pixels, y down. It is
plain image analysis, no machine learning: straight (horizontal and vertical) walls on one floor. The
[Blueprint trace](../core/plugins/blueprint-trace/main.js) plugin builds rooms from it with `floorplan_build`.

## Tools: `sketchcraft.tool`

A command with `"tool": true` in plugin.json starts an interactive tool instead
of running once. The plugin stays running while the tool is in use and gets
every move and click, snapped like SketchCraft's own tools:

```js
let start = null;
sketchcraft.tool("fence", {
  start(ctx) { ctx.hint("Click where the fence starts."); },
  move(ctx, at) { if (start) ctx.preview([[start, at.point]]); },
  async click(ctx, at) {
    if (!start) { start = at.point; ctx.anchor(start); return ctx.hint("Click where it ends."); }
    // ... build with ctx.run, then carry on from here
    start = at.point;
    ctx.anchor(start);
  },
  stop(ctx) {},
});
```

`at` is `{ point: [x, y, z], snap, face, normal, shift, alt }`: `snap` says what
it locked to (`endpoint`, `midpoint`, `center`, `origin`, `on-edge`, `face`,
`ground`, `axis`…) and `face` is the id of the face under the cursor. A tool's
`ctx` also has:

| | |
| --- | --- |
| `ctx.preview(lines, { color })` | lines to draw: `[[from, to], ...]`, in meters; `[]` clears them. They're the accent colour (the selection's) unless `color` names one for all of them; a line written `{ from, to, color }` has its own. A colour is `"red"`, `"orange"`, `"yellow"`, `"green"`, `"blue"`, `"black"`, `"white"`, `"accent"` or `"#rrggbb"` / `"#rgb"`; anything else is the accent. Needs 0.3.18: an older app draws `[from, to]` lines in the accent and leaves out `{ from, to }` ones |
| `ctx.anchor(point)` | where the rubber band and the arrow-key axis locks start (`null`: none) |
| `ctx.hint(text)` | the hint in the corner while the tool runs |
| `ctx.finish()` | leave the tool (Esc or picking another tool does too) |

Each move or click gets ten seconds; moves that arrive while the last one is
still busy are skipped, so keep `move` quick. The
[Stud wall](../core/plugins/framing/main.js) plugin is a full example.

`ctx.run` takes the same commands as the CLI and the MCP server: draw, push/pull,
move, paint, group, place components and more (see the README's command
reference). Changes a plugin makes can be undone like any other. Four read-only
commands (and a notebook, `plugin_data`) are handy for plugins:

- `{"cmd": "parts", "ids": [...]}`: each group's or component's name, material
  and `size` as `[length, width, thickness]` in meters, measured along its own
  faces (so a turned board reads right). No ids: every group with nothing
  grouped inside it, and every component. Each part also says where it is and
  which way it lies: `origin` (a corner of its box), `axes` (`u` along its
  length, `w` its width, `n` its thickness, in model space) and `extent` (how
  far it reaches along each). The part fills `origin + a·u + b·w + c·n`.
- `{"cmd": "quantities", "ids": [...]}`: what the model holds, object by object (every group, component placement and
  the loose geometry; hidden things left out; `ids` limits it to groups, which take what is inside them, and
  placements). Each object has `area` (m², all its faces), `materials` (that area by material name, `""` for none),
  `edge_length` (m), `tag`, `component`, `top` (the top-level group it sits in), `solid` and `volume` (m³, only for a
  closed solid: otherwise `null`). The [Quantities](../core/plugins/quantities/main.js) plugin groups and prices them.
- `{"cmd": "plugin_data", "plugin": "my-plugin", "value": "..."}`: a small text (at most 64 KB) the model keeps for
  your plugin, saved with the file and undone with it; no `value` reads it, an empty one clears it. Use it for settings
  that should travel with the model.
- `{"cmd": "parts_layout", "ids": [...], "gap": 0.05}`: where each part would
  lie if the model were taken apart and laid flat on the ground: on its biggest
  face, length along red, longest first, parts of the same size and material
  next to each other. Each part comes with a `transform` (16 numbers, a 4 × 4
  matrix by columns: a turn and a move from where the part is to where it
  lies) and the `min` and `max` corners of its box there. Nothing in the model
  moves. `gap` is optional (4% of the longest part, 5 to 100 mm).
- `{"cmd": "info"}`: counts, groups and materials.

## Panels a plugin turns on: the flipbook bar and the dope sheet

A plugin can't add a panel of its own that stays on screen, but the app can have one that is there for what a plugin
makes. The **flipbook bar** shows when a model has flipbook frames (Trace a GIF makes them). The **dope sheet** inside
the Previz timeline (File > Timeline…) shows when the *Animation timeline* plugin is installed and on, or when the model
already holds object keyframes, so a model somebody sends you still plays without the plugin. The keys live in the model
(`anim`), set with `anim_key` / `anim_clear` / `anim_range` and read with `anim_info` / `anim_eval`; `anim_show` makes
the view (and pictures) show the model posed at a time without changing it; `anim_curve` reads a channel's values over
time. `anim_key {camera: true, view: "Front door", time: 4}` keys the camera at a saved view (or give it an `eye`, a
`target` and a `fov`), and videos are then seen through it. All seven are allowed for plugins. `anim_export` (the animation as a GIF or MP4) is not: it writes a file, so it
is the person's alone, like `animate`.

## A mode a plugin turns on: Play

**Play** (the *Play mode* plugin) walks the model in first person. A plugin can't take over the view, so the walking is
app code (`app/src/play/`); the plugin's `play` command is what the app answers by starting it (and it is offered only
when the plugin is installed and on, like the dope sheet). The plugin's other commands make the game pieces with
ordinary groups, found by name, so they save with the model: **Spawn point** (`Spawn point 90`: the way it faces, in
degrees from red toward green) and **Trigger: a message**. Both are left out of the picture and are not solid while
Play runs. From 0.3.18 there are three more: **Collectible: Coin** (drawn until walked into, then picked up), a
**Checkpoint** (where R brings you back to) and the **Finish** (it stops the clock; without one, the last collectible
does). The time and the count show while you play; the rules are `app/src/play/goals.ts`. None of them is solid.
Playing never edits the model: the model's animation is shown with `anim_show`, as in the dope sheet.

## What plugins can't do

Each run gets a fresh, sandboxed worker, and the engine checks every command it
sends:

- no access to the page, the network (`fetch`, `Worker` and friends are gone) or your files.
  The only ways in are a file the person picks (`ctx.pickFile`, a `file` field) and
  downloads from the hosts the plugin lists (`ctx.fetch`), both carried out by SketchCraft;
- the engine only runs modeling and inspection commands for a plugin: drawing,
  editing, grouping, materials, views, measuring. Anything that reads or writes
  files (`save`, `open`, `import_*`, `export_*`, anything with a `path` or
  `out`), launches a program (`animate`, `photoreal`, `add_location`), manages
  plugins (`install_plugin`, `plugin_enable`, `remove_plugin`) or touches your
  skins and library is refused. This is enforced in the engine, so it holds for
  JavaScript plugins and SketchUp Ruby scripts alike;
- a run that takes over a minute is stopped (a tool: ten seconds per click or move);
- what a plugin shows (results, forms) is checked and cut down, and always
  carries a note saying it comes from that plugin.

So a plugin can change your model (and you can undo that), but it can't touch
other files, and it can only reach the sites it told you about when you installed it.
A download is a request, so a plugin with network can still put data in its
addresses: install plugins that download only from people you trust. Installing one shows what it is (kind,
files, a fingerprint) first, and replacing an installed plugin asks.
