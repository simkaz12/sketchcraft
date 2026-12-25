# 5. Files

## Your models

**File › Save** writes a `.sketchcraft` file. SketchCraft also keeps a live
copy as you work, so a crash doesn't lose your model.

On desktop, **File › Open Recent** lists the last 30 models you opened or saved.
The welcome screen shows the same list. Hover over a name to see its full path.
**Clear Recent Files** clears both lists and leaves your files on disk.

## Files from a newer SketchCraft

Every `.sketchcraft` file says which version of the file format it uses. If you open a
file saved by a **newer** SketchCraft (for example on a computer that updated before
this one), this version can't know everything in it, and saving would quietly throw
away what it doesn't know. So the file opens **read-only**, and a bar across the top
says: "Saved by a newer SketchCraft — update to edit. You can look, but changes won't
be saved here." Files from a newer SketchCraft open read-only, so an older copy can
never damage them.

While it is read-only:

- You can orbit, measure, render and export as usual.
- Drawing, editing, Undo, **Save** and **Save As** are refused, the file on disk is
  never written to, and the live copy and the timed backups leave it alone.
- AI agents and plugins get an error that says why, instead of a silent no.
- **Restore from backup…** won't put anything over it, and a backup that is itself from
  a newer SketchCraft can't be restored by this version. **Save a copy** in that list
  still works: it copies the file byte for byte, so nothing is lost.
- A part from a newer SketchCraft can't be placed in a model from the library.
- **File › New** or **File › Open…** of another model ends it. To edit the file, update
  SketchCraft. There is no "Save a copy" of the open model itself: the copy would have
  to be made from what this version understood, which is the thing that loses data. Copy
  the file in Finder if you want a spare.

Files from before this check (with no version in them) open and save as always.

## Restoring an earlier version

SketchCraft keeps earlier copies of your model in a `Backups` folder beside it:
one every few minutes while you work (older ones are thinned to about one an hour,
then one a day), and an extra one just before anything that removes a lot: New,
Open, a big delete, or a plugin run that wiped much of the model.

**File › Restore from backup…** (or **Shift+S**, type "restore") lists them, newest
first, with the time, the size and what the copy was taken before ("before New",
"before a big shrink", "before a plugin run"). For each one:

- **Restore** puts that version in place as one step. **Undo (⌘Z) takes the restore
  back**, and the model it replaced is kept as a backup first, so you can't lose
  anything by trying.
- **Save a copy** leaves your model alone and puts that version in a `Restored`
  folder beside it, so you can open it with **File › Open…** and compare.

The same list shows work SketchCraft **set aside** for you: a `.unsaved-` file
(your changes, kept when another program saved over the model while a plugin was
running or your own save was failing) and a `.damaged-` file (a copy of a model
file that couldn't be read). Restoring from those works the same way. SketchCraft
never deletes these without telling you.

Backups made because an AI agent or a plugin did something big are kept in their
own small share (at most ten each, for a week), so they can't push out your own. Your
own keep one copy per hour for a day and one per day for a month, however many deletes
you make. A restore reads files up to 768 MB, and it works on a model over the size limits too (it opens for cutting down, see below). If the model file can't be read when SketchCraft starts, nothing is saved over it until you choose: File › Restore from backup… lists the copy that was set aside, and File › New or File › Open starts over. A set-aside file whose note was lost is still listed, marked "not verified".

If two programs edit the same model (for example Claude over MCP), **Undo** takes
back only *your* last step, never the other program's work. If the other program has
since changed or built on the same objects (or something the step would remove, such
as a colour or group, is now used by the other program), Undo says so and keeps that
step: try again after the other program takes its change back, or press Undo again to
skip the step and go one further back. Nothing is guessed.

## Models that are too big

A model can hold about two million points, edges and faces, and its file may be
about 512 MB in all (everything counts: images, photos, scans, names, notes and
component attributes; a scan is roughly 16 bytes a point, so about 30 million). An AI
agent or a plugin can take a model up to 160 MB and add 32 MB in one command; only you
can go past that. A bigger model (an enormous import, or one made before these limits)
still opens, for looking at and for cutting down; it can't be saved over your file
until it is under the limits, and the file on disk isn't touched meanwhile. To cut it
down, delete geometry or placements, and in the **Materials** panel (Textures) delete or
replace the pictures that take the most room (each shows its size) or choose **Remove
unused materials**. Names and notes may add up to 64 MB (an AI agent or a plugin may
take that no further than 2 MB, so your own naming always has room). A model that
SketchCraft saved always opens again.
Over about a million points, edges and faces everything still works, but each change
takes a second or more to save and the view takes a few seconds to redraw.

Pictures (textures, photos on a view) go up to 16,384 pixels on a side and 100 million
pixels (a 48 megapixel phone photo and an 8K texture are fine). A bigger picture is not
taken, and when one is left out of a render, an import or a file you open, the message
says which one and why.

## Opening other formats

**File › Open…** or **Import…** (⌘I):

| Format | From | Notes |
| --- | --- | --- |
| `.sketchcraft` | SketchCraft | your own models (**Import…** is named for it: **Import SketchCraft, SketchUp, glTF/GLB, LayOut, CAD or OBJ…**) |
| `.skp` | SketchUp 6 to 8 and 2013 onward | geometry, groups, components, colors and textures |
| `.layout` | SketchUp LayOut | each page becomes editable linework, labels, dimensions, filled shapes and picture faces; layers become tags |
| `.dwg`, `.dxf` | AutoCAD and most CAD apps | DXF works on its own. DWG needs a free helper (below) |
| `.ifc` | Revit, ArchiCAD and other BIM apps | needs a free helper (below). Each element becomes a group, tagged by storey |
| `.gltf`, `.glb` | glTF 2.0 | static triangle meshes with embedded buffers and images |
| `.fbx`, `.obj` | Blender, game and 3D apps | |
| `.ply`, `.las`, `.xyz`, `.pts` | 3D scans | point clouds in color; drawing tools snap to scan points |

**File › Open…** of a `.skp` starts from the camera SketchUp saved with it (where it stood, where it looked), so
the model looks as it did in SketchUp. **Import…** keeps your current view. Pictures sit where SketchUp puts them, and
a component shaped like a hole (a socket, a bench dog hole) shows its face with the outline cut out, so you can see into it.

You can also drop a **glTF 2.0** file on the view. The selected scene comes in as one component, with
nested groups for the nodes. Meshes keep their placement, base colors, blend opacity, roughness, metalness
and first UV set with embedded PNG or JPEG base-color textures. For a file with separate images or a
`.bin` file, export a self-contained GLB or glTF with embedded resources first.
The view shows the rest pose. Imported translation, rotation and scale clips stay with the component
when you save and reopen a SketchCraft file. Use **File › Export › glTF (.gltf)** or **glTF (.glb)** to
write the edited geometry and those clips together. Choose a new name to keep your original.
These clips are separate from the Animate timeline. Keep the imported component and its animated groups intact.
The import notice counts unsupported channels. Skinning, morph targets, lights and cameras are left out.
Compressed meshes and sparse accessors are not supported.

After importing from SketchUp, glTF, OBJ or FBX, **Tools › Mesh › Merge by distance** joins points that sit on top of each other.

A SketchUp LayOut `.layout` file opens as a new, unsaved SketchCraft model and the Layout workspace opens with it: every
page is a sheet showing the page at its own size, with its text and dimensions as editable items on the paper. The page's
linework is an editable group, LayOut layers are tags, and text and dimensions remain editable annotations. Linear
dimensions keep the measurement shown on the LayOut sheet (including its drawing scale). Pictures become textured faces.
**SketchUp model views are not read yet**: a page that shows your model through a LayOut viewport comes in without that
picture, so open the `.skp` itself for the model. What was left out is counted in the import message.

### The DWG and IFC helpers

- **DWG:** install [LibreDWG](https://www.gnu.org/software/libredwg/) (on a
  Mac: `brew install libredwg`) or the free ODA File Converter. SketchCraft
  finds either one.
- **IFC:** SketchCraft uses [IfcOpenShell](https://ifcopenshell.org). Open an
  IFC file without it and SketchCraft shows the exact commands to set it up.

## From a floor plan to walls

Import a 2D floor plan (DWG or DXF), right-click it and choose **Raise walls**:
the walls go up, with openings where the windows are.

## Live link: keep a renderer's copy up to date

**File › Live link…** (desktop app) keeps an exported copy of your model up to date while you work, for a renderer that
can reload a file: D5 Render, Twinmotion, Lumion, Blender. These renderers have no open live protocol for other
programs to talk to, so SketchCraft does the part it can: a moment after you stop changing the model it exports the
whole model again to the same file. Writing is all-or-nothing (a temporary file, then a rename), so the renderer never
reads half a file.

**With D5 Render, step by step**

1. In SketchCraft choose **File › Live link…**, pick **FBX** (or glTF `.glb`), click **Choose file…** and pick a place
   that stays put (a project folder, not a temporary one). Click **Turn on**. The file is written at once.
2. In D5 Render, import that file as a model (FBX is the best choice: every group and component keeps its name as an
   object, and every material keeps its name).
3. Give the materials D5 materials in D5. D5 keys them by the material and object names, and SketchCraft keeps those
   the same on every export.
4. Keep modelling. The blue **Live link** badge at the top shows when the file was last updated. When it says
   *Updated*, use D5's model update (re-import or "update" on the imported model) so D5 reads the new file and keeps your
   material assignments. D5 does not pull changes by itself.
5. Turn it off from the badge (the ×) or from **File › Live link…**.

It works the same way with Twinmotion, Lumion and Blender: point their reload / re-import at the same file. For
FBX, keep the `<name>_textures` folder beside it.

**Good to know**

- The first export is made when you turn it on; after that, one export about 1.5 seconds after the last change, never two
  at once, and not for selecting or moving the camera.
- A big model takes longer to export. SketchCraft measures it and waits longer between exports (up to a minute) so
  the app stays responsive, and the Live link window says so.
- If an export fails (disk full, file locked) the badge turns red with the reason, and the next change tries again.
- Your format and file are remembered for this model; the link itself starts off each time you open SketchCraft, so
  nothing writes files until you ask.
- OBJ is not offered: it is several files, which cannot be swapped in as one step.

## Exporting

**File › Export ▸**: glTF (`.glb` or embedded `.gltf`), FBX (`.fbx`), OBJ, STL and 3MF (for 3D printing, in millimetres: see [Print check](03-shaping.md#print-check-ready-for-a-slicer)), Collada
(`.dae`), 3D DXF, DWG, IFC, a PDF or PNG of the view, **Export texture…**, a scene tour (MP4), a flipbook (GIF or MP4), a web
page, and section cuts (SVG, DXF). **2D DXF (current view)…** writes the view you are looking at as flat lines for CAD
(greyed out in the Layout workspace, which has no model view to write). Also on the File menu: **Make blueprint (PDF)**,
**Drawing sheets (PDF)** at true scale, **Timeline (video)…**, **Add location…**, **3D Text…** and **Generate report (CSV)**.

### Saving a SketchUp copy

Choose **File › Export › SketchUp (.skp)** and give the copy a new name. This experimental
export targets the SketchUp 2026 file format. The engine refuses to replace an existing file.
Keep your original and save your work as a `.sketchcraft` file too. Export leaves the project
open and your usual Save command still writes the project.

If the exporter detects a loss, it lists affected features and counts before you choose a
destination. For example, a staircase keeps its geometry but loses its step controls. A saved
scene keeps its camera even when its style is omitted. The warning also flags texture mappings that need a fallback.
Shared definitions are counted once. Cancel to save the native project first, or continue
to write the copy. With no known losses, the file picker opens directly on desktop.

The copy includes edges, faces with holes, groups, component placements, tags, colors and
embedded texture images. Curves become edges. Non-affine UVs can revert to planar mapping.
Saved scenes keep their order, names, cameras and tag and object visibility. A scene that
shows only a selection stores the result at export time. Scene photos and cuts are omitted.
Check the copy in SketchUp before sharing it. Annotations, guides, section planes,
styles, advanced rendering settings, dynamic behavior and extension data are omitted.
Anything lost on import also stays out of the copy.

### Other formats

**FBX** is for game engines and 3D tools (Unity, Unreal, Blender, Maya). Every group and
component becomes its own object, nested the way it is nested in your model and
keeping its name. Faces come out as triangles with normals, texture coordinates and
materials (colour, finish). Pictures used as textures are saved beside the file in a
`<name>_textures` folder and linked by a relative path, so keep the two together.
Units are metres and Y is up. It is binary FBX (7.4); agents can ask for the text
version with `binary: false` (Blender doesn't open text FBX).

## Building together

![Build with friends](images/build-with-friends.jpg)

**File › Build with friends…** is for building one model together, live, with up to 6 builders. It opens a small window with
two tabs.

- **Create a room:** give the room a **Room name**, your own **Your name** and a **Your colour** (eleven to choose from, so
  others can tell you apart), then **Create room**.
- **Join a room:** type the **Room code** you were given, your name and colour, then **Join room**. Joining replaces the model
  in your window with the room's model.

**Server** is the address everyone in a room has to share. Leave it as it is to use SketchCraft's free server; if you run your
own, put its `wss://` address there instead.

Next: [Presenting](06-presenting.md)
