# 8. Plugins

![The Shelves and Cut list plugins](../demos/shelves-cut-list.gif)

Plugins add commands to SketchCraft. Find them in **File › Plugins ▸** or by
name in **Shift+S**.

Two plugins come with the app (Cut list and Map region). The rest are free
downloads: pick one in **Window › Manage plugins… › Browse** and press **Install**, or use **File › Plugins ▸ Get more
plugins…**, which opens [trysketchcraft.com/plugins](https://trysketchcraft.com/plugins/) in your browser; download one,
then **Manage plugins… › Install from file…** (see [Adding and managing plugins](#adding-and-managing-plugins)). Trace a GIF, Shelf unit,
Stud wall, Copy along a path, Scatter, Terrain builder, Cabinets, Quantities, Blueprint trace, Edges to tubes, Unfold to flat and Selection filters are downloads, described below. A downloaded plugin may come with a
sample file of its own (Trace a GIF has a dancing bird).

## The plugins

- **Cut list:** select the boards (each its own group or component), or select
  nothing for the whole model. It lists every part to cut, grouped by size and
  material, and roughly how many 4×8 sheets and 8-foot boards to buy. Boards
  that are real dimensional lumber show by name (2×4, 1×6, 4×4…), and every
  board line has its board feet, with a total. Copy the table or save it as CSV.
  The **Cut plan…** button on its result (also **Tools › Cut plan…**) goes on from
  there: see [Cut plan](#cut-plan).
- **Shelf unit** (a download): a bookcase from a few sizes, every board its own group, ready
  for the cut list.
- **Stud wall** (a download): click where a wall starts and ends; plates and studs at your
  spacing, every board its own group, ready for the cut list.
- **Copy along a path** (a download): select a component (or a group) and a path of connected
  edges (a line, an arc, a curve or a closed loop), then **File › Plugins › Copy along a path…**.
  Place copies **every distance** or as a **number of copies** spread evenly, with a start and end
  offset and a choice of a copy at either end (on a closed loop the copies go all the way round).
  Each copy can **turn to follow the path** (its red axis along it), with an extra turn if the part
  should sit across the path, and can **tip up and down with a sloping path**. A second form shows
  how many copies there will be and how far apart before anything is built; **Build** places them as
  instances of the same component, grouped together, in one Undo. A group you pick is made into a
  component first, and **Remove the original** takes the one you picked away. **Copy along a path:
  sample fence** draws a post and a curve to try it on.
- **Scatter** (a download): click a component (a tree, a rock, a tuft of grass; Shift-click more to mix them) and then the
  faces or terrain group to scatter them over, and choose **File › Plugins › Scatter…**. Place **a number** or **a number
  per square metre**, with a **seed** (the same seed gives the same layout), a **minimum spacing**, a size range, random
  turning, and **Lean to follow the surface** for slopes. **Keep out** a material or a tag (a path, the house footprint),
  and skip walls and undersides with **Only faces that look up**. A second form tells you how many will be placed (and how
  many didn't fit the spacing) before anything is built; there is a cap of 5000 in one go. They come out as instances of
  your components, in one group, and one Undo takes them all away. It works on flat faces and on terrain made from
  contours. **Scatter: sample hill** draws a hill, a tree and a painted path to try it on.
- **Terrain builder** (a download): **File › Plugins › Terrain builder…** builds a landscape in one go: **Rolling hills**,
  **Mountains**, a **Canyon**, an **Island**, **Dunes**, a **Plateau**, or **From a heightmap picture** (a greyscale picture,
  asked for when you build: white is high, black is low, the top of the picture is the far side). Give a **size**, a
  **height**, a **detail** and a **seed** (the same seed gives the same terrain). **Smooth** makes softened ground;
  **Blocks** makes a voxel world of cubes. It is painted sand, grass, rock and snow by height and slope, with an optional
  **water** sheet at the level you choose (with sand at its shore). **Terrain builder: backdrop ring…** puts a ring of
  distant mountains round your model, sized to it, for renders and concept art. **Terrain builder: sample valley** builds a
  mountain valley with a lake. Each is one group with a group per material, and one Undo takes it away; Scatter can plant
  trees on it. No account and no network.
- **Cabinets** (a download): **File › Plugins › Cabinet builder: new run…** builds kitchen and casework cabinets from a few
  numbers. Pick an edge along a wall first (the backs of the cabinets sit against it) or give a length, choose **Base**,
  **Wall** or **Tall**, and either a widest box (the run is cut evenly) or each box's width (`600, 900, 450`). Each box gets
  doors (one or two by width), a drawer stack, open shelves, a sink base or a filler, all at once or box by box. A second form
  sets the height, depth, toe kick, carcass and back thickness, face frame or frameless, the reveal between fronts, a front
  colour, shelves and drawer heights, and, on base runs, a countertop with an overhang and end panels where the run stops.
  A run is at most 24 boxes, and one Undo takes a build away. Every board is its own named solid group (Side, Bottom, Back,
  Door, Drawer front, Shelf, Toe kick, Countertop…) inside a group for the cabinet, so **Cut list** reads them at once. A cabinet remembers its
  numbers: pick the whole cabinet and **Cabinet builder: edit cabinet…** asks for new ones and rebuilds it where it
  stood (its neighbours and the countertop stay as they are). **Cabinet builder: sample kitchen** builds a 3 m run with a
  sink base, a drawer stack, a countertop and wall cabinets above it.
- **Quantities** (a download): **File › Plugins › Quantities: report…** counts and measures what is in the model and lists it
  as a table. Choose what to measure (the selection, or the whole model) and how to group it: by **Tag**, **Material**,
  **Component** or **Top-level group**. Each row has a count (instances for components, objects otherwise), the face area, the
  volume of its solids, the total length of its edges, and a cost from a unit price you type for the row: per area, per volume,
  per length or each, picked row by row (the form lists the 24 biggest rows). Sizes are in m², m³ and m, or ft², ft³ and ft when the model's units are feet
  or inches. A volume is only given for a closed solid; an open surface or a lone face shows **—** and "not solid" rather
  than a wrong number. Area is every face of an object (a slab's top, bottom and edges count), so to get one surface, such as
  the floor to tile, paint just that face and group by material. **Copy table** puts the table on the clipboard and **Save
  CSV…** writes a file with a header row (units in it), quoted cells and a byte order mark so Excel reads it right. The grouping and prices are kept in the
  model, so **Quantities: report again** shows the same table in one click. **Quantities: sample room** builds a 4 × 5 m room
  (a slab, four walls, three windows, a rug) to try it on. Hidden things are left out.
- **Edges to tubes** (a download): select edges, an arc or a curve (a stair rail path will do) and choose **File › Plugins ›
  Edges to tubes…** to get a solid tube along each run. Pick **Round** (a diameter, and how many sides around) or **Square**
  (a width and a height; the width lies level where the run is level). **Mitred (joined)** corners carry one tube through the
  bends; **Separate pieces** makes a tube for every edge. The ends can be **Capped**, **Open** (a hollow shell, not a solid) or
  **Rounded** (round tubes). **Each run in its own group** keeps the runs apart; **All in one group** puts them in a group
  called Tubes. **Remove the original edges** takes the lines away. A bend sharper than 135 degrees ends the tube there and
  starts another. There is a cap of 500 edges in a run and 1500 in one go. One Undo takes it all away. **Edges to tubes:
  sample rail** draws a bent run, an arc and a stair rail path to try it on.
- **Unfold to flat** (a download): click a group, or pick faces, and choose **File › Plugins › Unfold to flat…** to lay
  them flat on the ground beside the model as a net: a cutting pattern, a cardboard model, a papercraft kit, sheet metal. The
  faces unfold along the edges they share. Where a net would run over itself (a ball, say) it is cut there and carried on as
  another piece; each piece is a group, laid out apart from the others. **Dash the fold lines** marks the folds, **Glue tabs
  on cut edges** adds a tab of the size you give to one side of each edge that is glued, and **Sheet thickness** makes each
  piece a solid sheet (for the Cut list). A table lists the pieces and their areas, which add up to the area of the faces.
  The model is not changed, and one Undo removes the net. **Unfold to flat: sample** draws a hip roof to try it on.
- **Selection filters** (a download): narrow what is selected, from **File › Plugins**. **Keep only edges / faces / groups /
  components** drops the other kinds from the selection (or selects every one of that kind when nothing is selected);
  **Keep only a tag…** and **Keep only a material…** ask which; **Select all of the same component** and **Select all faces
  with this material** start from one selected thing; **Invert the selection** flips what is selected (in the open group);
  **Select connected** adds everything joined to the selection; **Select by size…** finds faces under or over an area, or edges
  shorter or longer than a length. Filters only highlight: they don't change the model and aren't undo steps.
- **Blueprint trace** (a download): turn a floor-plan picture into a model. Choose **File › Plugins › Blueprint trace…**,
  pick a PNG or JPEG (a clean export or a scan; **Use the sample** is a small house with its top dimension, 9.76 m, to
  try it on), and the plan is laid flat on the ground. Click the two ends of a length you know (a dimension string, a
  door, a wall) and type how long it is: that is the scale. The engine traces the picture (walls, door and window
  openings, stairs) and a form says how many of each it found and how many rooms they close in, with the findings drawn
  over the picture, before anything is built. **Build** makes the rooms, walls, doors and windows (set the wall height and
  thickness first; stairs are optional) and runs the model check, which tells you if a room isn't closed in or has no
  door to it. One Undo takes the build back. It is plain image analysis, not a person's eye: one floor, straight walls,
  and it reads walls best. Doors, windows and stairs are right nearly every time on clean plans; on a blurry scan one can
  be missed or misread, so look at the preview, then at the result.

- **Map region:** a real place from OpenStreetMap. Drag the map so the square
  sits over the place you want (or paste a latitude and longitude from any map
  app), size the square (50 m to 1 km) and pick what to bring in: buildings pushed up to their height
  (from OpenStreetMap's height or number of floors, else a guess), roads, paths,
  water and green areas, each on its own tag. If the model has a location
  (**Model › Add location**), it starts there and everything sits on that terrain,
  lined up with its map. It downloads from overpass-api.de only, and you can turn
  that off in **Manage plugins…**. Map data © OpenStreetMap contributors (ODbL):
  the model gets a note saying so, and work you share from it should too.
- **Trace a GIF** (a download): pick an animated GIF (up to 120 frames) and trace it frame by
  frame, the way animators rotoscope. Each frame becomes a see-through, locked board
  (the same as **Add reference image**) that keeps its delay, and a **flipbook bar**
  appears over the model: **◀ ▶** step between frames (and open that frame's own
  **Frame N** group, so what you draw with Line, Arc, Freehand or Curve goes in it),
  **Play** runs the frames at the GIF's timing, **Onion skin** shows the frame before
  (and **Next frame too** the one after) faintly, **Boards** shows or hides the
  pictures, and **Copy frame → next** starts the next frame from this one. Nothing
  extra is saved: the frames, their order, delays and which board shows are in the
  model's groups and tags, so a reopened model brings the bar back. **File ›
  Export › Flipbook…** writes your tracing as an animated **GIF** or an **MP4**
  (needs ffmpeg), at the GIF's own timing or a frame rate you type; a frame with
  nothing traced is still a frame. It needs no network.

## Cut plan

**Tools › Cut plan…** packs the cut list's parts onto real sheets and boards, for
what you have picked or the whole model. It has five views:

- **Parts list:** what to cut, by material and thickness. Parts that are the same
  (a copy counts as the same part) are one line with a count, their finished size
  and the size to saw. For each line you can:
  - put **edge banding** on: pick or type a banding, then click a side of the
    little part. The part is sawn smaller by the banding's thickness, so it
    comes out at the size you drew;
  - say which way it lies on the sheet: **Along** or **Across** the grain, or
    **Any way** (it starts as its material says);
  - untick **Cut** to leave it out, for things you buy ready made.

  These stay with the part: copies have them too, and so does every placement of
  a component. **Export parts list (CSV)** saves the list for a spreadsheet.
- **Cutting diagram:** each sheet and board drawn to scale with every part
  numbered and sized. Parts are numbered longest first, the same order as the
  Parts view. Parts that fit nowhere (bigger than a sheet, or longer than any
  board) are listed in red, never dropped quietly.
- **Stock & prices:** the saw **kerf**, the **trim** cut away around a sheet's
  edge, the sheet size (default 4×8 ft, 2440 × 1220 mm), the board lengths you
  can buy, and per material a price per sheet, per board or per board foot, and
  whether it has a **grain**. A material with grain keeps every part's length
  along the sheet's length; without it parts may turn a quarter turn to fit
  better. A price per board foot wins over a price per board. Each material can
  also say more:
  - **Cut from:** by each part's size, always sheets, always boards, or **solid
    wood**, which is bought by the board foot with some extra and gets no diagram;
  - an **allowance** added to every part, to trim or plane off later;
  - **other sheet sizes** it is sold in, each for one thickness if you like, with
    its own price. The plan buys whichever comes out cheapest;
  - **leftovers** you have. They are used first and cost nothing;
  - a **density**, for the weight of the parts.

  Edge bandings have a thickness and a price by the meter (or foot). All of it is saved
  with the model, and **Update plan** is one Undo step.
- **What to buy:** sheets, boards, leftovers used, board feet, weight and the cost
  per material, the length of each edge banding, and the total. A material without a price is marked, and counts as zero.
- **CNC files:** one DXF per part for a router (see [CNC files](#cnc-files)).

**Export diagrams (PDF)** writes a summary page, the parts list, a page for each sheet and pages of
boards; **Export diagrams (SVG)** writes the same pages one under another.
**Print labels (PDF)** writes sheets of 63.5 × 38.1 mm labels (21 to an A4 page),
one for each part: its number, name, size, material, which sheet or board it is
cut from, and a grain arrow. Sheets are packed so every cut runs from edge to
edge, which a panel saw can do.

### CNC files

**Export CNC files…** (the last view of the Cut plan) saves a `.zip` with **one
DXF drawing per part**, in millimeters, named by the part's number and name
(`01-Side-left.dxf`; the number is the one on the cutting diagram and the
labels). Each part is drawn flat, seen from the side that faces up when it lies
on the table, with its lower left corner at the origin:

- layer **OUTLINE**: the part's edge;
- layer **INSIDE**: holes that go all the way through;
- layers **POCKET_6.0mm** and so on: floors cut from the top, named by their
  depth, such as a dado or a rabbet (**POCKET_BOTTOM_…** when cut from the
  underside; if every pocket is on the underside the part is turned over so they
  are cut from the top).

Type the **tool diameter**. With **Dog-bone corners** ticked, every inside
corner gets a relief arc of the tool's radius centered on the corner, so a
round bit can reach it: the corners of pockets and holes, and notches in the
outline. A pocket corner at the edge of the part (a dado that runs off the
board) is left alone, because the bit can leave there.

### Joinery

**Tools › Joinery** cuts joints between **two boards that touch** (pick both,
then choose; you say which one is cut and the other one fits into it). Each is
one Undo step, leaves a solid, and keeps the cut list right: a dado or a rabbet
does not change a board's size, and a tenon makes its board longer by the tenon,
which is the length to cut.

- **Dado:** a groove in the face of one board, as wide as the other is thick,
  where it stands on it. Depth defaults to a third of the board. A groove
  that would run into the board's edge is refused (use a rabbet).
- **Rabbet:** a step along the nearest edge of one board, out to the far side of
  the other board, where it stands near that edge. Depth defaults to half.
- **Tenon and mortise:** a tongue on the end of one board (length, thickness
  and **shoulder**, how far in from each edge of its width) and the slot for it
  in the board it meets; **clearance** gives the slot a little room all round.

Boards that don't touch, that overlap, or where a board lies flat instead of
standing on an edge or an end, are refused with a message, and nothing changes.

## Examples to load

**Library › Examples** has a **Townhouse**, a **Dresser** and a **Car model**. Click one to load it (it loads when you
pick it, so it doesn't slow the app's start). The Dresser is a rustic pine chest of seven drawers modeled from photos of a
real piece: every board is a named part, grouped as the Case and seven Drawers, so a drawer pulls out as one and the
[Cut plan](#cut-plan) and part labels come straight from it. The Car is a four-door sedan made of smooth (SubD) panels
with real gaps between them: open a panel to reshape its cage.

## Adding and managing plugins

![The plugin gallery](images/plugin-gallery.jpg)

**Window › Manage plugins…** (or **File › Plugins ▸ Manage plugins…**) opens the plugin gallery. Its header says how many
plugins there are, and that they are all free, run offline and need no account.

- **Browse** shows every plugin as a card with a picture, a one-line description, who made it, a badge (**Official**, for
  example) and its topics. Narrow it with **Search plugins**, the **All / Official / Reviewed / Community**
  buttons, or a topic: **Architecture**, **Concept art**, **Game dev**, **Utilities**, **Woodworking**, **Terrain**, **Drawings**, **Mechanical**. **Install**
  adds the plugin.
- **Installed** lists what you have. Turn each plugin on or off with its tick box, run its commands from here, and
  remove ones you added (they're moved aside, not deleted). **Check for updates** looks now; **Check for plugin updates once a
  day** and **Update plugins automatically when the update adds no web addresses** are tick boxes. A plugin that fetches
  anything from the web says where from (Map region: overpass-api.de).

At the bottom of the window, **Install from file…** adds a plugin someone sent you as a `.zip` (or a SketchUp Ruby extension, `.rbz`
or `.rb`), and **Open plugins folder** shows where they live. Every plugin runs in a sandbox: it changes only your model and
opens only the files you pick. **Get more plugins…** (also under **File › Plugins ▸**) opens
[trysketchcraft.com/plugins](https://trysketchcraft.com/plugins/) in your browser.

## SketchUp Ruby scripts

Many SketchUp extensions that **build** things (stairs, framing, fences,
shelves, houses) run in SketchCraft. Install the `.rbz` (or `.rb`) with
**Install from file…**; its menu items appear in **File › Plugins**. Input boxes
become SketchCraft forms, and what the script builds can be undone.

An extension's own mouse tool works as well: pick its command, follow the hint, and
press Esc twice to put it down.

Extensions that need windows of their own or files won't run
yet; they stop with a message saying what's missing.
[What works](../dev/sketchup-ruby.md).

## Are plugins safe?

They run in a sandbox: no access to your files, no way to run other programs, and a minute at most. SketchUp Ruby
scripts run in the same sandbox. They can change your model, and **⌘Z** undoes that like anything else.

Two things can come in, and you decide both:

- **A file you pick.** A plugin that needs one (a picture, an animation) shows a form with a **Choose file** button.
  It gets that file's contents only: never where it is, never any other file.
- **Downloads from sites it names.** A plugin that needs data from the web (map data, say) lists the sites when you
  install it ("Downloads from: overpass-api.de"). It can reach those and nothing else, and **Manage plugins…** has a
  switch beside it to turn its network off. Plugins that list no sites can't download at all.

## Write your own

A plugin is a little JavaScript. See [Writing a plugin](../PLUGINS.md), or
[write one in 10 minutes and publish it](../PUBLISH-A-PLUGIN.md) so others find it under **Browse**.

Next: [Keyboard shortcuts](09-shortcuts.md)
