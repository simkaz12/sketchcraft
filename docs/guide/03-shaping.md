# 3. Shaping

## Push/Pull (P)

Click a face and move: it grows into a solid, or cuts in when you push. Push
a window outline right through a wall to make a hole. Type a distance for an
exact one.

To push several faces at once, pick them first (a loop, a ring, every other side
of a cylinder), then Push/Pull one of them. They all go together as one block,
along their average direction, with walls only round the block's outline. Hold
**Shift** at that click to push each face along its own direction instead. Typed
distances work as for one face.

## Move, Rotate, Scale

| Tool | Key | Notes |
| --- | --- | --- |
| Move | M | Option/Ctrl makes a copy; type `x5` after for five copies |
| Rotate | Q | click the center, a start direction, then the angle (snaps to 15°) |
| Scale | S | drag a handle: corners keep the proportions, the others stretch one or two ways. **Shift** keeps the proportions, **Option/Ctrl** scales about the middle; type `2` for twice the size, or `2m` for that size |
| Offset | F | a face's outline, moved in or out |
| Follow Me | J | sweep (extrude) a shape along a path: trim, cornices, gutters, pipes (see below) |

### Follow Me: sweep a shape along a path

**Follow Me** (**J**, or **Tools › Follow Me**; search for "sweep" or "extrude" and it
shows up too) pulls a flat shape along a line.

1. With nothing picked, press **J** and click the **profile** (the shape).
2. Click the **path**: a line, arc or curve. It doesn't have to touch the profile.
   If it is a loose line, every line joined to it is taken too.

The profile moves to the start of the path, square to it, so a circle drawn
anywhere and a 3D polyline make a clean closed pipe. Picking the path first, then
the profile, works as it does in SketchUp.

### Type a position or size

Pick something on the **Model** tab and the right panel starts with **Transform**:
its **Position** and **Size** along X, Y and Z, in the model's units. Type a number
and press Enter to move it or stretch it. **Longest side**, under Size, takes one
length and scales every side by the same ratio: a 700 × 60 × 60 mm leg set to 750
becomes 750 × 64.29 × 64.29 mm. When you resize a part inside a component or group,
the face where it touches the rest stays where it is, so a leg stays under its
tabletop. If it touches on both sides of an axis, the side against the neighbour
whose box has the larger face stays (a leg between a foot pad and a tabletop stays
under the top); if nothing touches, or both neighbours' largest faces are equal, the
part keeps its middle, and its bottom upright. A thing outside any component or
group keeps its low corner. These fields read a decimal comma (`650,5`) and the
units mm, cm and m (`60cm`), and say so when they can't read what you typed. The
`lenx`, `leny` and `lenz` attributes read the same, with a bare number in metres.
A comma followed by exactly three digits (`1,500`) is refused, because it could mean
a thousand: type `1500` or `1.5`.
**Turn by** rotates it by that many
degrees around X, Y or Z, and **Flip** mirrors it along an axis. Below are
**Make group**, **Make component**, **Hide** and **Delete**, then **Layers**
(tags). Paint and textures are folded away under **Paint and textures**.

### Move a single corner

![Move grabs the corner under the cursor](../demos/move-corner.gif)

With nothing selected, Move grabs the corner under the cursor. Its edges
stretch as you go, and the faces around it fold so every face stays flat. Good
for roofs, ramps and tapered shapes.

## Mesh tools

For shaping surfaces face by face, the way a mesh modeler does. All are one Undo
step, and closed solids stay closed.

### Pick loops and rings

![Insert Loop](../demos/insert-loop.gif)

With **Select**, **Option/Alt + click** an edge to add its **edge loop**: round a
cylinder's rim, along a row of a grid, the four top edges of a box.
**Option/Alt + Shift + click** adds its **ring**, the edges across a strip of
four-sided faces. **Edit › Grow selection** (**⌘=**, Ctrl+= on Windows and
Linux) adds a step of neighbours to what is picked, and **Edit › Shrink
selection** (**⌘-**) takes a step back.

### Insert Loop

**Tools › Insert Loop**: hover an edge and the loop it would cut across its strip of
four-sided faces shows. Click to cut it. Type a count first (`3`) for that many
evenly spaced loops, or a fraction (`0.25`) for one loop that far along. Paint
follows the split faces.

### Inset

![Inset with a depth sinks the bowl of a roulette wheel](../demos/roulette-wheel.gif)

**Tools › Inset**: click a face, move in and click, or type a distance (`0.1`). Type a
distance and a depth (`0.1, -0.05`) to inset and sink the face in one step:
panels, window frames, buttons, recesses. With several faces picked, click one
of them to inset them as one region, with no wall between neighbours; hold
**Option/Alt** at that click to inset each on its own. Paint carries to the border.

### Knife

**Tools › Knife**: click points across faces (they snap to corners, midpoints and
edges), then press **Enter** to cut. A cut runs straight across each face and on
over the edge into the next. **Shift+Enter** cuts through, splitting every face
behind it along your view too. **Backspace** takes the last point back, **Esc**
cancels.

### Merge and dissolve

**Tools › Mesh** has four commands:

- **Merge points**: join the picked points (or the ends of picked edges) at their center.
- **Merge by distance**: join every point within 0.1 mm of another. Good for messy
  SketchUp, OBJ and FBX imports.
- **Collapse edge**: squeeze an edge to a point.
- **Dissolve edges**: remove picked edges so the flat faces on either side become one.

Faces left with no area are removed, and bent ones are folded flat.

## Solids and more

Select two solids (closed groups or components) and right-click: **Union**,
**Subtract**, **Intersect**, **Trim**, **Split** or **Outer shell**. Also:
**Intersect Faces**, **Flip Along**, **Soften** edges, and **Bevel**. On the **Model** tab,
the **Shape** strip under the view bar has the solid tools: it tells you what to pick (two solids to
combine them, or edges to bevel or round).

### Joinery (dado, rabbet, tenon)

For woodworking, **Tools › Joinery** cuts a **Dado**, a **Rabbet** or a **Tenon
and mortise** between two boards that touch: pick both boards, choose the joint,
say which board is cut, and leave the sizes blank for sensible defaults. It is
one Undo step. See [Cut plan](08-plugins.md#joinery) for what each one does.

## Fix model (clean up and make solid)

**Tools › Fix model** repairs a messy model in one step: it closes holes, turns reversed faces the right way round,
joins flat faces that were split, and removes repeated faces, faces trapped inside a solid, fins hanging off shared
edges and stray lines. Pick a group or some faces first to fix only those; pick nothing to fix the whole model
(components too). The message says how many of each it did, and **Undo** takes the whole repair back in one go.
**Tools › Check model** only reports what is wrong and changes nothing. Things it cannot settle by itself (a hole
that is too big, an edge shared by three shapes, a flat sheet that is meant to be open) are listed as still wrong.
Faces with different paint or pictures stay separate, and locked groups are left alone. Agents can run `fix_model`
with `dry_run: true` to look first, and `check_solid` to list the problems with their places.

## Make faces and Flatten to height (imported CAD linework)

DWG and DXF drawings often arrive as lines with no faces: loops that do not quite close, or lines drawn at slightly
different heights. Two commands on the **Tools** menu sort that out, and each is one Undo.

**Flatten to height…** moves what you picked (lines, faces or groups) to one height. It asks for the height in the
model's units, and 0 is the ground. Points that land on each other are joined, lines that collapse to nothing and
repeated lines are removed, a wall seen from above (a face that collapses to a line) is removed, and faces that end up
level face up. The toast says how many of each.

**Make faces** closes every closed loop of loose lines with a face. It works on the lines or groups you picked, or on
every loose line if nothing is picked. Lines that cross, or end on the middle of another line, are cut there first so
they can form loops. A loop inside another loop becomes a hole in it, and the shape inside the hole gets a face of its
own (as when you import a DXF); delete it if you want the hole open. Loops that are not flat are skipped and counted,
and the toast says to flatten first. Lines that are not part of any closed loop are left alone. Loops are found
within one group (a DXF layer), so a hole drawn on a different layer from its plate is not cut out of it.

Typical use: import the drawing, select it, **Flatten to height…** `0`, then **Make faces**. Agents have both as
`flatten {ids?, z}` and `make_faces {ids?, open_holes?}`.

## Print check (ready for a slicer)

**Tools › Print check…** looks at the selection (or the whole model) and says, in millimetres: whether it is a closed
solid with no holes, whether any walls are thinner than a limit (0.8 mm to start with), which faces overhang past an
angle (45° from vertical) and will need supports, how big it is, and whether that size looks like the wrong units (a
model under 1 mm or over 3 m across). The two limits can be changed in the box. When the model is not solid, **Fix
model** is one click away in the same box (the same repair as Tools › Fix model, one Undo step). **Select open edges**,
**Select thin faces** and **Select overhangs** pick the problem spots so you can see them.

Then **File › Export › 3MF (mm)…** (or STL) and open the file in your slicer. A 3MF carries its units, so the part
comes in at its real size; each group and each placed component is its own object. If the model is not solid, the
export still works but tells you to run the check first. Thin walls are measured straight through the surface, so a
sloped wall reads thicker than it is across, and very thin slivers between sample points can be missed: treat the check
as a safety net, and look at the slicer's preview before a long print. Agents can run `print_check` (read-only) and
`export_3mf`.

## Curved and organic shapes

![Subdivision surfaces](../demos/subdivision.gif)

**Subdivision** smooths a rough cage of faces into a soft shape, the way
Blender's Subdivision modifier does. There are two ways to start one, both in
the app:

- **SubD box**: a cube cage, ready to shape. Library › Smooth shapes (SubD) ›
  SubD box, or right-click empty space › SubD box (or Shift+S, type *SubD*).
- **Subdivide…** on something you already modeled: select a group or component,
  right-click › Subdivide… (or Library › Smooth shapes › Subdivide…). Choose how
  smooth (1 light, 2 usual, 3 very smooth) and whether sharp edges stay sharp,
  then Subdivide. A component is made a group first (just that one). Faces with
  holes can't be subdivided: split them first.

Either way you land in SubD mode on the object's cage. Drag points, edges or
faces; the smooth surface follows. **Tab to shape, Enter when done**: Enter
leaves SubD mode, and later, select the object and press Tab (or double-click
it) to shape it again. Undo takes back the Subdivide in one step.

Inside SubD mode, 1, 2 and 3 pick points, edges or faces; L adds a loop, E
extrudes, C creases; Tab switches between the cage and the smooth surface.

![SubD mode](../demos/subd-mode.gif)

## Pictures on shapes (projection mapping)

Add a picture in the **Materials** panel (the **+** under Textures), select the faces, group or component it should go
on, and choose **Tools › Project texture…** (also in the right-click menu and the command search). A small panel opens
beside the model and the picture appears at once:

- **Planar** shines the picture straight through the selection, like a slide projector (from where you are looking, or
  from above, the front or the right).
- **Box** gives every face the flat side of an imaginary box that fits it best: good for crates, dice and walls.
- **Cylinder** wraps the picture once around, like the label on a can; the ends get it flat.
- **Sphere** wraps it like a map on a globe.

**Size** and **Turn** change it as you watch (on a cylinder or sphere, Turn moves the seam), **Fit once** makes the
picture cover the selection exactly once instead of repeating at its own size, and **Axis and center…** moves the
projection. **Apply** keeps it (one Undo takes it back), **Cancel** drops it, **Remove projection** goes back to the
picture's own placement. The result is saved with the model and goes into glTF, OBJ and Collada exports. A model that
uses it is saved so that older SketchCraft versions open it read-only rather than lose it.

## Moving a picture on a face (Position Texture)

Right-click a face that has a picture and choose **Texture › Position** (or **Tools › Position texture…**). The whole
picture appears see-through over the face, with four pins on its corners:

- **Red** moves the picture. So does dragging the picture itself.
- **Green** scales and turns it around the red pin.
- **Blue** stretches or leans its height.
- **Yellow** skews it.

The face follows as you drag. Press **Enter** (or click empty space) to keep the result as one Undo step, **Esc** to take it
back. Right-click inside for **Flip left/right**, **Flip up/down**, **Rotate 90/180/270**, **Reset** and **Done**. You can
still orbit by dragging away from the picture. It works on faces painted with the Paint Bucket, carried on by paint-through
or laid by a projection. The yellow pin skews rather than bending the picture in perspective.

## Unwrapping a model (the UV editor)

To put a picture exactly where you want it on a whole model, unwrap it. Select the faces (or a group) and choose **Tools ›
UV editor**. A window opens with the picture, or a checker, under the outlines of the selected faces' UVs.

1. **Mark seams** where the surface should be cut, like the seam of a shirt: choose edges in the 3D view (or in the UV
   window) and press **Mark seam**. **Auto seams** marks every hard edge for you. Seams show red in the 3D view.
2. Press **Unwrap**. The model is cut along the seams, each piece is flattened without stretching it, and the pieces
   (islands) are fitted into the square. A surface that cannot be flattened in one piece, such as a closed sphere with no
   seams, is cut further for you.
3. Click an island to select it, and its faces in the 3D view. Drag it, or press **G** to move, **R** to turn and **S** to
   scale (click to keep, **Esc** to cancel); the arrow keys nudge. **1 / 2 / 3** switch between points, edges and islands.
   **Pin** (**P**) holds points in place so the next **Unwrap** leaves them where they are. **Pack** fits the islands in again
   after you move things. Every change is one Undo step.
4. Turn on **Checker** to see how the picture stretches, on the model too.

**Lightmap UVs** makes a second set for baked light: no overlaps, packed into the square. It is not shown on the model;
glTF / GLB (as `TEXCOORD_1`) and FBX (a second UV layer) carry it, so Blender, Unity and Unreal can bake into it.

## Painting in TextureCraft (wood, rust, worn paint)

[TextureCraft](https://github.com/storytold/texturecraft) is a free, open-source texture painter: layers, masks, baked
wear and dirt, and PBR textures out. SketchCraft models are good shapes with flat colours; a round trip gives them a real
look. **Tools › Paint in TextureCraft…** is there when TextureCraft is installed (it is a separate download, and on a
computer only). To use a copy somewhere unusual, set `SKETCHCRAFT_TEXTURECRAFT` to its program (on a Mac, the `.app`).

1. Select a group (or the faces of one) and choose **Tools › Paint in TextureCraft…**. Faces with only a colour first get
   a picture of their own, unwrapped if needed (one Undo step, as in the PhotoCraft round trip). SketchCraft writes the
   selection as a GLB with UVs into **`Textures/<group name>/`** beside your model and opens it in TextureCraft. The next
   time, it reopens the **`.tcraft`** project saved in that folder, so your layers are still there.
2. Paint in TextureCraft. Save the project (**Ctrl+S**) into that same folder if you want the layers kept.
3. Choose **File › Export Textures…** (**Ctrl+Shift+E**), pick the **glTF PBR Metal Roughness** preset, set the output
   directory to that folder, and export.
4. SketchCraft notices the finished export and applies it, as **one Undo step**: the **base colour** becomes the group's
   picture, and the packed roughness and metallic map sets the material's **Finish** (the average over the picture). The
   **normal map** stays in the folder: SketchCraft's materials don't show normal maps yet, so use it from the GLB or a
   Blender export.

Notes: a placed component can't be painted from outside (open it and select its faces, as with the other texture tools).
If the export holds several texture sets, name the one you mean after the material, or export only that one. Pictures
over 48 MB, 8192 pixels a side or 64 million pixels are refused with a message. Nothing is sent anywhere: the files stay
in the folder beside your model.

## Terrain

The Sandbox tools shape ground: **Smoove** raises and lowers it, **Stamp**
presses in a flat pad for a building, **Drape** lays lines onto it, and
**Flip edge** fixes a triangle. **Add location…** brings in real terrain and
map imagery.

## Model from photos

![Model from photos](../demos/photo-modeling.gif)

Match two photos of the same building, mark the same corners in both, and
SketchCraft works out where they are in 3D. Views › Match photo…, then Model
from photos…

## Measure from one photo

![Measure furniture from a photo](../demos/measure-from-photo.gif)

One photo and one size you know are enough to measure a piece of furniture, a window or a wall. Take the photo from a corner,
so that two sides show. Then, in **Previz**, choose **Views › Match photo…** and pick it.

1. Drag the **yellow dot** to the nearest corner, where the faces you want to measure meet.
2. Drag the two **red** lines along edges of the front, and the two **green** ones along edges of the side, all starting at the
   corner. A magnifier shows what is under the handle you drag.
3. Choose **Add blue lines** and put them on two upright edges. You can leave them out, but sizes come out about twice as exact
   with them.
4. Drag the **purple** line along the size you know, type its real length (`36in`, `90cm`) and say which face it is on.
5. **Measure another size** adds a line. Put it on an edge, pick its face, and read its length.

**Done** saves the photo as a scene to model over, and adds the sizes to the model as dimensions with points to snap to.

A line can be measured on the three faces that meet at the yellow dot: the **front** (red and blue), the **side** (green and
blue), and the **top or floor** (red and green). Something that stands out from its face, like a knob, reads a little large.
With the lines placed to within a pixel, sizes are usually within one or two percent. Wide-angle photos that bend straight
edges are less exact.

## Photo scan

![Photo scan](../demos/photo-scan.gif)

Photograph a piece of furniture from every side and SketchCraft makes it into a model, on your own computer: nothing is
uploaded, and there is no account. In **Previz**, choose **Views › Photo scan…**.

1. Walk round the thing and take 40 photos or more: some from low down, some level with it and some from above. Each photo
   should show much of what the one before showed. Matte things work best. Shiny, plain white and see-through ones don't.
2. Put the photos in a folder of their own, choose it, and press **Make the scan**. It takes a few minutes, and the very first
   one a few minutes more. You can go on modeling meanwhile.
3. Photos don't say how big a thing is. Measure one side with a tape and type it.
4. **Tip over** and **Turn** stand it the right way.
5. Choose what to bring in: the **points** (the scan itself, in color, to trace and snap to), the **flat faces** (a clean model
   to push, pull and measure), or both.

The flat faces suit things with straight sides at right angles: chests, cabinets, shelves, tables. Small steps show only if the
scan shows them, so narrow gaps between drawers are usually yours to draw, over the points. Round things are better traced.

Making a scan from photos needs a Mac with macOS 13 or newer for now. On Windows and Linux (or if you used a scanning app on your
phone), press **Open a scan (.obj)…** and go on from step 3.

Next: [Organizing](04-organizing.md)
