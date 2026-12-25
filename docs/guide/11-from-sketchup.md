# 11. Coming from SketchUp

SketchCraft is an independent program that works the way SketchUp does and reads its files. This page is for someone
who already knows SketchUp, including the free SketchUp Make 2017: what carries over, what to do first, and what is
different. It is not affiliated with Trimble or SketchUp.

## Your first ten minutes

1. **Open a model.** **File › Open…** (⌘O) and pick your `.skp`. See [what opens](#importing-your-old-models) below.
2. **Bring your shortcuts.** Press **?**, then **Customize…**, and choose the **SketchUp** preset
   ([Keyboard shortcuts](09-shortcuts.md)).
3. **Draw and type sizes as you always did.** Type the size while a tool is running and press Enter (`5,4`, `8'6"`,
   `250cm`): see [Drawing](02-drawing.md).
4. **Find anything by name** with **Shift+S** if you can't find a command.

## Tools side by side

| SketchUp | SketchCraft | Key | Notes |
| --- | --- | --- | --- |
| Select | Select | Space | hold Space to orbit |
| Line | Line | L | closing a loop makes a face |
| Rectangle | Rectangle | R | type `width,depth` |
| Rotated Rectangle | Rotated Rectangle | | |
| Circle | Circle | C | type `24s` for 24 sides |
| Polygon | Polygon | N | the SketchUp preset leaves this key off, as SketchUp does |
| Arc, 2 Point Arc, Pie | 2-Point Arc, Arc (center), 3-Point Arc, Pie | A (2-Point) | the others are on the tool bar or Shift+S |
| Freehand | Freehand | | |
| Push/Pull | Push/Pull | P | |
| Move | Move | M | Option/Ctrl copies; `x5` makes five copies |
| Rotate | Rotate | Q | |
| Scale | Scale | S | |
| Follow Me | Follow Me | J | the SketchUp preset leaves this key off |
| Offset | Offset | F | |
| Tape Measure | Tape Measure | T | a click on an edge, then pull out for a guide line |
| Protractor | Protractor | | an angled guide |
| Dimensions | Dimension | D | |
| Text | Text | W | |
| Paint Bucket | Paint | B | Ctrl/Option, Shift and Ctrl+Shift work as in SketchUp ([Presenting](06-presenting.md)) |
| Eraser | Erase | E | Shift hides an edge instead of deleting it |
| Section Plane | Section cut | X | |
| Orbit, Pan, Zoom | Orbit, Pan, Zoom | O, H, Z | |
| Zoom Extents | Zoom to fit | Shift+Z | |

Sources: the tool tables in [Drawing](02-drawing.md), [Shaping](03-shaping.md) and [Keyboard shortcuts](09-shortcuts.md).

## Shortcuts

SketchCraft's default keys are SketchUp's. The **SketchUp** preset is SketchUp's own set: the same as SketchCraft's,
except Polygon, Follow Me, Dimension, Text and Section Plane, which SketchUp leaves without a key. You can also read a
shortcuts file exported from SketchUp (Preferences › Shortcuts › Export) with **Import / export**; SketchCraft lists
the commands it could not match. Details are in [Keyboard shortcuts](09-shortcuts.md#make-them-yours).

## Importing your old models

**File › Open…** and **File › Import…** (⌘I) read `.skp` files from SketchUp 6 to 8 and from 2013 onward, which covers
files saved by SketchUp Make 2017. You get the geometry, groups, components, colors and textures (the pictures, at the size SketchUp gives them)
([Files](05-files.md#opening-other-formats)). Also:

- **Dimensions** (linear ones) come in as dimensions attached to what they measure. Radial dimensions, free text labels
  with leaders and annotations in 2021 and later files are left out; the import result says how many.
- **The import report.** When an import finishes, a **SketchUp import report** opens: what came across (faces,
  components, materials and how many pictures, dimensions) and anything that did not, each with the reason: a picture
  that could not be read, text labels, dimensions that could not be placed, SketchUp tags. Close it with Esc or
  **Close**, and tick **Only show this when something was left out** to see it less. Scenes, styles and extension data
  in a `.skp` file are not imported.
- **Section planes** come in as named section planes. If the model itself has just one, it opens cut by it. In SketchUp a
  plane inside a group or component cuts only that part; here a section plane cuts the whole model, so those come in
  switched off, named after what they were in. Turn one on in the **Scenes** panel.
  In files from SketchUp 2021 and later, a scene saved with a section cut turns that plane on when you show it.
- **Guide lines** are read so the file opens, but they are not placed in the model.
- Save your project as `.sketchcraft`. To try an experimental [SketchUp 2026 copy](05-files.md#saving-a-sketchup-copy),
  choose **File › Export › SketchUp (.skp)**. Keep the original. Scenes keep cameras and visibility.
  Scene styles, photos, cuts, annotations and extension data are omitted.
- **SketchUp LayOut documents.** `.layout` files open directly in the desktop, browser and phone apps, and the Layout
  workspace opens with them: every page is a sheet showing the page at its own size. The page's linework and filled
  shapes are geometry, text and dimensions are editable annotations, and pictures are textured faces. LayOut layers become
  tags. Linear dimensions keep the values and drawing scale shown on the sheet; SketchUp model views (open the
  `.skp` itself for those), radial dimensions and other LayOut-only entities are not imported yet.
- Other CAD and BIM formats: DXF, DWG and IFC ([Files](05-files.md)).

If a file does not open, write it up on the [issue tracker](https://github.com/jasonsutter87/sketchcraft/issues) (there
is an import problem form); the original `.skp` is what helps most.

## Extensions that run

SketchCraft runs SketchUp Ruby scripts (`.rb`) and extensions (`.rbz`) that **build** geometry, such as generators for
stairs, framing, shelves and fences. Install one with **File › Plugins ▸ Manage plugins… › Install from file…**; its
menu items appear in **File › Plugins** and in Shift+S. They run in a sandbox with no network or file access, and ⌘Z
undoes what they build ([Plugins](08-plugins.md#sketchup-ruby-scripts)).

It is a subset of SketchUp's Ruby API. Extensions with a mouse tool of their own work too: pick the command,
then click in the model. These do not run yet: panels (`UI::HtmlDialog` and `WebDialog`), erasing or changing single
edges that are already in the model, files, and `eval` of strings. A script that needs one stops with a message saying what is missing.
The full list is in [SketchUp Ruby scripts in SketchCraft](../dev/sketchup-ruby.md).

## What is different

- **Tags** are SketchUp's layers: select something, give it a tag in the Outliner, then hide, show, solo or color by
  tag ([Organizing](04-organizing.md#tags)).
- **The Outliner** is on the left and is where you drag things into groups.
- **The right panel** holds Style, paint and, for components with attributes, Component Options (like Dynamic Components).
- **The Classic look** is the default for new models: a SketchUp-like sky, ground and edges. Other looks are under
  Style and Themes ([Presenting](06-presenting.md#styles), [Themes](07-themes.md)).
- **Drawing sheets** (a LayOut-like PDF at true scale) are built in, but with fewer features than LayOut: the
  [parity list](../PARITY.md) says what is still missing.
- **Backups and Undo.** SketchCraft keeps earlier copies of your model; **File › Restore from backup…** brings one back
  ([Files](05-files.md#restoring-an-earlier-version)).
- **AI agents.** Every action is also a command an AI agent can run ([AI agents over MCP](../dev/mcp.md)).

For everything that SketchUp has and SketchCraft does not yet, read [SketchUp feature parity](../PARITY.md).

Which SketchUp extensions run is in [SketchUp extensions: what runs](12-ruby-extensions.md).

Next: [Troubleshooting](10-troubleshooting.md)
