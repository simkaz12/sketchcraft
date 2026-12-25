# Changelog

What changed in each SketchCraft release, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **3Dconnexion's driver on Windows.** With 3DxWare installed, SketchCraft connects to it the way SketchUp does, so
  the two programs run side by side and each gets the 3D mouse while it has focus. Speed, axis directions, lock
  horizon, keys and the radial menu come from 3Dconnexion's settings program. Without the driver, SketchCraft reads
  the device itself as before.
- **What the model turns around.** **Window › 3D mouse…** has **Rotate around** (under the cursor, the centre of the
  screen, or the selection) and **Show the rotation point**. Both apply when the mouse is connected through 3DxWare.

### Changed
- **Blueprint trace reads scans far better.** On our test scans it now finds every staircase (it found about one in three),
  almost every door it reports is a door, and it sees more of the windows. Outside walls thicker than about 27 cm are found,
  with thin partitions beside them, and a room's name or a door's leaf is no longer taken for a wall (#530).

### Fixed
- **SpaceMouse Enterprise keys.** When SketchCraft reads the device itself, Fit, Top, Front, Right and ISO now do what
  their labels say, and Lock turns the rotation lock on or off. Before, Menu fitted the view and Fit went to iso.
- **LayOut pages look like they did in LayOut.** A `.layout` page now shows its coloured shapes and pictures on the sheet,
  not only its lines, with pictures the right way up. The page keeps its own border and title block, without one of ours
  drawn over it. (Refs #784, Refs #851)
- **Text from LayOut files keeps every character:** curly quotes, accents, symbols such as ⌀, and languages such as Korean.
  Line breaks inside the file no longer split a sentence. (Refs #784)
- **Bringing in a second LayOut file leaves the first alone.** A see-through fill no longer changes the same colour
  elsewhere in the model, and the new pages come after the ones already there. (Refs #784)
- **LayOut import says what it left out.** A page made only of SketchUp model views, which aren't read yet, says so and
  points to the `.skp`, instead of a message that didn't say why. (Refs #784)

## [0.3.27] - 2026-12-24

The hands-on version: your own AI agent works on what you pick, phones get a screen of their own, and components can be
opened inside components and swapped in place.

### Added
- **The AI panel: your own agent, in the model.** With Claude Code on your computer, open the **AI** tab, pick something
  and say what you want ("make it 5.2 m long and dark green"). Only what you picked can change, deleting needs your yes,
  and each answer shows what changed with an **Undo this** of its own. No SketchCraft account, credits or key (#947).
- **The desktop app is an MCP server too.** The installed program answers `mcp --doc ...`, and the server has
  `--only`, `--ask-deletes`, `--may-delete` and `--may-delete-also` to limit what an agent may change.
- **Night renders and lighting per scene.** Render after sunset with Real sun, or choose Night, Moonlight or Artificial
  lighting in More settings. Save a scene there to recall its camera, lighting, size and quality with the model.
- **A new screen for phones.** The model fills it. Your five main tools are under your thumb, with the rest behind
  **More tools**. Tap something to move, copy or delete it, or pull the drawer up for its properties. A tablet held upright
  gets the same screen; on its side it has bigger buttons and the workspace tabs.
- **Sharp corners on curves.** While you edit a curve, pick a point and choose **Sharp corner**: the curve is straight
  between two corners and bends through the other points.
- **Perspective on or off for a Layout view.** A 3D view on a page has a **Perspective** box; off, it is parallel and to scale.
- **Longest side.** Type one length under Size to set the longest side of what's picked; the other sides grow or shrink
  in the same proportion.
- **Open a component inside a component.** Double-click a desk, then a leg in it, and edit the leg: every desk
  changes. Esc or a click outside steps out one level. While a component is open you can select its parts, and placing
  from the Library puts the new part inside it.
- **Replace selected.** Select components, then right-click another one in the Library (one already in the model, a
  saved part or a built-in) to swap them in place, in one undo step. Each keeps its tag, its material and the name you
  gave it. A part inside a component keeps its top where it was. A part on its own in the model or in a group keeps its
  bottom, and doors and windows keep their head height. **Replace selected, keep bottom** keeps any part's own bottom.

### Changed
- The `close` command steps out one level; `{"cmd":"close","all":true}` goes back to the model. While a component is
  open, `edit` opens only what is inside it.
- **Make unique on several parts.** The selected copies of a component now get one new component to share. If you
  select every copy, that component stays as it is.
- **Make component from components.** Select components, alone or with faces and groups, to wrap them in a new one.

### Fixed
- **What a plugin builds stays selected.** On a slow computer or a big model, the part a plugin had just made could lose
  its selection.
- **Push/Pull opens the hole in more than one push.** A window or door pushed part way in, then on to the far side, goes
  right through, as it does in one push. Before, the bottom of the pocket slid out of the back of the solid.
- **Cut surfaces are filled inside their outlines only.** On a cut through parts that cross or touch themselves (a beam
  through a post, a frame from a SketchUp file) the dark fill ran across the room, in the view and in renders (#942).
- **No more black walls in parallel views.** The outline on the back of a thin board, such as drywall, was drawn in front of it.
- **Back on Android closes one thing at a time:** a menu, a window, the drawer, the tool in hand, then the open group. Before, it
  shut the app. With nothing open the app goes to the background and your model stays as it was.
- **Zoom to fit shows the whole model in an upright window.** On a phone the sides were cut off.
- **Renders show the section cut.** Photoreal pictures, videos and Blender renders are cut where the view is, with the cut
  surfaces of groups and components filled (a Blender video leaves them open).
  So is a perspective view on a Layout page.
- **Parallel views stay parallel.** Scenes from a SketchUp file keep a parallel camera, a parallel scene is placed on a
  Layout page to scale, and a parallel view renders without perspective.
- **A curve that closes a shape makes a face,** as lines do, whichever is drawn first. Before, a shape with more than about
  14 edges got none.
- **Editing a welded outline keeps its straight sides.** Lines welded to a curve stay lines when you move the curve's points.
- The copy of a component you double-click is the one you edit, not the first one placed.
- Exploding a component no longer loses the components placed inside it.
- Explode, Vertex Paint and listing components work while a component is open.
- **A typed part size is the size you get.** Typing a number into a placement's `lenx`, `leny` or `lenz` now gives that
  real length along its own axis, even when the placement was scaled before (a swapped table leg, say): the scale on
  that axis goes back to 1. Saved models draw as they did.
- **Resizing a turned part no longer skews it.** For a single component, Size shows and changes its dimensions along
  its own axes. `scale` takes `local: true` for the same from plugins and agents.
- **Resizing a part keeps it attached.** Inside a component or group, Size and Longest side hold still the face that
  touches the rest, so a leg stays under its tabletop and a handle stays on its front. Where both faces of an axis
  touch, the face against the neighbour with the larger face of its box holds (a leg between a foot pad and a tabletop
  stays under the top). Where nothing touches, or both neighbours' largest faces are equal, the part keeps its middle,
  and its bottom upright. A part that sits in no component or group resizes from its low corner as before. `scale` takes
  `keep_contact: true` for the same from plugins and agents.
- **Lengths typed with a comma or a unit are read.** Position, Size and the `lenx`, `leny` and `lenz` attributes take
  `0,6`, `650,5`, `450mm`, `60cm` and `0.6m`; a bare number in those attributes is still metres. Text that can't be
  read now shows a message and changes nothing, and `set_attrs` refuses such a length from plugins and agents too.
  Escape in these fields no longer applies what you had typed. A comma followed by exactly three digits (`1,500`) is
  refused, because it could mean a thousand.
- **Size and Position land where you typed, whatever changed meanwhile.** The engine works them out from the model as
  it is when they run, also after a plugin, a script or another program changed the part. Size on the flat side of
  something flat now says why it can't. In an opened component that is turned, they follow the axes on screen. `scale`
  takes `to: {axis: 0, 1, 2 or "longest", size}` instead of a factor, and `move` takes `to: {axis, value}` instead of
  `by`.

## [0.3.26] - 2026-12-23

The picture first version: windows show your model while you change it, there is a new welcome screen, and nine new plugins
build decks, fences, furniture, plants, tiles, panels, gears, bolts and boxes.

### Added
- **Drop a SketchUp file on the window.** A `.skp` dragged in from your files is imported into the model you have open.
  On a Mac, SketchCraft is also listed under **Open With** for `.skp` files; SketchUp stays the default if you have it.
  Thanks to Fenrir.
- **Nine new plugins to download**, from **Plugins** in the app or trysketchcraft.com/plugins. They are free and work offline.
  - **Deck builder.** A deck from a size or a face, with its framing, posts, stairs and railing. Every part is named, so
    Quantities and Cut list count them. The framing is a drawing aid: check your local building code.
  - **Fences and gates.** Picket, privacy, slat, post and rail, wrought iron or mesh along a path, following sloping ground,
    with single or double gates.
  - **Furniture.** Tables, desks, benches, beds and chairs in Shaker, mid-century or modern styles, with soft edges, drawers
    and wood grain.
  - **Trees and plants.** Broadleaf trees, conifers, palms, birches, willows, shrubs, hedges, grasses and potted plants grown
    from a seed, from low poly to detailed. Each is a component, so Scatter can spread it.
  - **Tile and paving patterns.** Ten patterns, from herringbone to crazy paving, cut to the outline of any face, with a count
    of whole and cut tiles and the waste.
  - **Panels and lattices.** Honeycomb, Voronoi, louvre, slat, perforated, diamond and star panels, each one closed solid
    ready for 3D printing.
  - **Gears.** Spur, helical, herringbone, ring, rack and bevel gears with true involute teeth, and pairs that mesh.
  - **Bolts, nuts and washers.** Metric M3 to M24 and inch 1/4 to 3/4 with real threads, a bolt set, and hole sizes. For parts
    that matter, check the maker's data.
  - **Finger-joint boxes.** Laser and CNC boxes with exact joints, lids and dividers, in one wood or two, put together or laid
    flat for the Cut plan.

### Changed
- **Windows with your model in them.** Simplify, Print check, Bend / Taper / Twist and Render now show your model beside
  the settings, and Simplify and Bend / Taper / Twist change it as you try things. Every window has one ✕ in its corner
  and its actions along the bottom, the main one last. On a phone, windows come up from the bottom.
- **A new welcome screen.** Pictures of the starter models, rendered in SketchCraft, with the one you point at shown
  large. Each look is one card, in feet or metres depending on your language and region; Units changes it.
- **Learn shows each lesson.** Lessons have their demo playing on the card.
- **Settings has a list of its sections** on the left.

### Fixed
- Leaving Play or the Animate workspace while the animation runs always puts the model back as it was drawn; now and then it stayed posed.
- **Textures from newer SketchUp files come in at the right size.** Floor tiles, wood and photos in files from SketchUp
  2021 and later could show up many times too small, repeated over and over. They now use the size saved in the file,
  and sit where they were placed on each face. Thanks to Fenrir.
- **A preview never costs you a real step.** While Simplify or Bend / Taper / Twist shows its preview, shortcuts wait until
  the window is closed, and Cancel takes back the preview and nothing else. If something else changed the model meanwhile,
  the window says the preview stays in the model, stops previewing, and Undo takes the newest changes back.
- In Build with friends, those windows no longer preview: each try used to change everybody's model, and a guest couldn't
  take it back. Apply works as usual.
- Simplify with nothing to cut (a box, say) no longer takes back your last edit when you close it.
- With a dialog open, Space presses the button it is on. The drawing area used to take it. (In the panels beside the
  drawing Space is still the Select tool.)
- Cancel, Escape and the corner ✕ close Simplify at once, even while a preview is still being made, and the model is put back
  as soon as it ends. Only the newest preview is made when you change the settings quickly.
- The picture beside the settings is taken once after a burst of changes instead of after each one, and is left out on a very
  big model (over 250,000 triangles), where it made the window freeze.
- Starting a new model or a template from the welcome screen asks first when the open model has anything in it (not only
  faces), as the finished examples do, in your language, and it is one Undo.
- What you draw on the scratchpad right after joining a friend's room no longer disappears when the host's sheet arrives.
- One odd picture size in a SketchUp file no longer stops the whole file from opening: that face just comes in without its picture, and the import report says so.
- A SketchUp file that can't be opened from Finder, Open With or File > Open no longer leaves an empty window: the model you had comes back, and the message says why. If something else changed the model meanwhile, nothing of it is lost: Undo goes back to the model you had.
- Opening or importing something that isn't an ordinary file (a folder, a device) now says so right away instead of freezing.

## [0.3.25] - 2026-12-22

The section cuts version: SketchUp files bring their section cuts with them, renders show what they are doing, and big
models stop slowing themselves down.

### Added
- **See that a render is working.** The Render window shows a sign and a timer as soon as you start, before the first
  picture is ready, which on a big model can take a while. As it sharpens, it says whether the graphics card (GPU) or
  the processor (CPU) did the last pass. **Preview** can now also render at 512 px, for a quicker look. Thanks to
  rsiqueira. (#914)

### Changed
- **Stop answers right away.** Stopping a render gives you the Render window back at once, even if the pass under way
  has to finish in the background. The window also keeps its buttons in view on small screens, and says Blender is
  optional instead of showing an error when it isn't installed. Thanks to rsiqueira. (#914)
- **Find things in the Library by any word.** Type the words in any order, with or without accents: "azuoline kede" finds
  "kėdė ąžuolinė". Thanks to simkaz12. (#913)

### Fixed
- **Big models no longer slow down on their own.** The check for a read-only file measured the whole model every second
  and a half, and on a very big one that work piled up in front of renders and edits. Thanks to rsiqueira. (#915)
- **The Library keeps up with your folder.** Files you add or change outside SketchCraft show up when you come back to
  the window, with a fresh picture. Thanks to simkaz12. (#913)
- **The app stays up on a slow start.** If something was selected before the model had finished loading, for example by
  a plugin, an error page could take the place of the whole app. (#917)
- **SketchUp section planes inside groups and components come across.** They used to be left out on import. Each now
  comes in where SketchUp shows it, named after the part it was in. They come in switched off, because in SketchUp they
  cut only that part and here a section plane cuts the whole model. One that matches a plane the model already has is
  not added twice. (Refs #831)
- **SketchUp scenes bring their section cut.** In a SketchUp 2021 or newer file, a scene saved cut by a section plane now
  turns that plane on here too, and a scene saved uncut turns it off. Section planes also keep their SketchUp names.
  (Refs #830)

### Security
- **SketchUp files made to cause trouble are stopped early.** A small file could hold an import for many seconds or take
  gigabytes of memory, through thousands of section planes or names millions of characters long. Both are limited now.
  One import brings in up to 200 of the model's own section planes and 200 from inside groups and components, and the
  import report says how many were left out.
- **Names from a SketchUp file can't hide anything.** Section and scene names lose invisible characters that could hide or
  reorder text. A section plane that is damaged or impossibly far away is left out, instead of the whole file being
  refused.
- **Library pictures can't be mixed up.** Two files with similar names no longer share a preview picture.

## [0.3.24] - 2026-12-21

The parity version: send a model back to SketchUp or out to Google Earth, open STL, 3MF and glTF files,
cut with several section planes at once, and draw text in any alphabet.

### Added
- **Save a copy for SketchUp.** File › Export › SketchUp (.skp) writes a SketchUp 2026 file with your groups,
  components, tags, smooth edges, colours and textures, so a model edited here can go back to SketchUp. It is
  experimental: before writing, it checks the model and, if anything would be lost, lists what, so keep your
  SketchCraft project as the master copy. It always writes a new file and never replaces one. Thanks to rsiqueira.
  (Refs #857)
- **Export to Google Earth, 3D Studio and USD.** File › Export now writes `.kmz` for Google Earth (placed at the
  model's location and turned to true north, when a location is set), `.3ds`, and `.usdz` (colours only, not yet
  textures). (Refs #857)
- **Open STL and 3MF files.** The two 3D-printing formats now come in through File › Open and Import, not only go out.
  Binary and text STL both work; a file comes in as one component named after it, with flat neighbouring triangles
  merged back into faces. STL carries no units, so it is read as millimetres. Thanks to ATechJake for the request.
  (Refs #883)
- **Open glTF and GLB files.** A self-contained `.gltf` or `.glb` scene opens, imports or drops in as an editable
  component with its groups, colours, metal and roughness and embedded pictures, on the desktop and in the browser.
  Moving (transform) animations come through too: they survive editing, saving the project and exporting again, and a
  model can now be exported as a single `.gltf` file as well as `.glb`. The view shows the model at rest; skinned and
  morphing animation isn't supported. Thanks to rsiqueira. (Refs #843, #885)
- **Several section cuts at once.** Shift-, Ctrl- or ⌘-click a section plane in the Scenes panel's list of section
  planes to add it to the cut, and the model shows only what is on the kept side of every active plane — a corner
  cut-away, say. The cut fill is drawn for the first plane, and saved scenes, Layout views and 2D DXF export still use
  that one plane. (Refs #858)
- **A different material on the back of a face.** A face can carry one material on its front and another on its
  back, as in SketchUp, and a SketchUp file painted that way now keeps both sides. The back shows its colour (not yet
  its texture). Painting the back from the toolbar isn't in yet; a script can set it. (Refs #858)
- **Text in any alphabet in your drawings.** Dimension labels, text, Layout sheets and PDFs now draw Cyrillic, Greek,
  Arabic, Hebrew, Thai, Devanagari, Chinese, Japanese and Korean instead of empty boxes, with the fonts built into the
  app so a drawing looks the same on every computer and in the browser. Letters are still placed left to right one at
  a time, so Arabic and Hebrew read in typed order with unjoined letters, and Thai and Devanagari marks aren't moved
  into place yet; rare Chinese characters and emoji still show a box. The app is about 1.6 MB larger. (Refs #854)
- **Scenes remember your drawing axes.** Saving a scene keeps the custom axes you set, and showing it brings them back;
  a scene saved with only a camera leaves the axes alone. (Refs #860)
- **Smoother renders.** The path tracer now shades curved surfaces smoothly instead of showing their facets, the way
  the view does, and renders the vertex colours of imported scans and meshes. Flat models render as before. (Refs #853)
- **Install with Homebrew on a Mac.** `brew install --cask jasonsutter87/sketchcraft/sketchcraft` for the app, and
  `brew install jasonsutter87/sketchcraft/sketchcraft-cli` for the command-line version (Apple silicon only). Both
  update with each release. Thanks to vesavlad for the request. (Refs #878)
- **File › Open Recent.** The desktop app lists your last 30 models under File › Open Recent, newest first, with
  their folders to tell apart files of the same name, and the same list shows on the Welcome screen. The list
  survives an update or a restart, a file that is out of reach for now (an unplugged drive) stays on it to try again,
  and clearing it asks first and never touches the models themselves. Thanks to rsiqueira. (Refs #902)
- **Set a location without importing terrain.** Add location (File › Add location…) now sets just the latitude and
  longitude by default, so the sun is real for your place without downloading ground or map tiles — handy when you
  only want correct light and shadows. Importing real terrain and map imagery is still there, one checkbox away.
  When no place is set, the "central US" note in Live render, the Render window and a sun-study clip now has an
  **Add location…** button that opens the dialog. (Refs #841)
- **True north.** Add location has a compass you drag (or type a number into) to say which way north really is, so a
  model that isn't built facing north still gets the sun from the right direction. The model never moves — only the
  sun turns — and the shown compass bearing stays true. Leave it at 0° if +Y already points north. (Refs #841)

### For scripts and agents
New engine commands with no toolbar button yet. Call them from a script (`run({ cmd: … })` in Window › Scripts) or
from an AI agent over MCP.
- **Print-ready PDF sheets.** `export_sheets` takes `bleed_mm` and `crop_marks` (the page stays the trim box, with a bleed
  box and corner marks outside it) and writes a bookmarks panel with one entry per page. Pages of a set can be different
  papers and orientations: saved sheets keep their own size, a described page takes `paper` ("a4 portrait"), and `legal`
  and "ANSI A" join the standard sizes. A JPEG picture is embedded as it came, a picture with opacity gets a soft mask,
  and a dimension's `style` can end its line with an arrow, dot, slash or nothing instead of the 45 degree tick.
  CMYK, PDF/X and PDF/A are not written yet. (Refs #855)
- **Angular, radial and diameter dimensions.** `sheet_dim` takes `angular` (three points: the corner and one on each
  side; a negative offset measures the outside angle), `radial` and `diameter` (pick an arc or circle; a second point
  aims the leader). They end with the same marks as the other dimensions. (Refs #859)
- **Gears and a clearance check.** `make_gear` builds an involute spur gear as a closed solid from a module, a tooth
  count, a width and a bore, and reports its pitch, tip, root and base diameters. `lint_clearance` lists parts that
  overlap or sit closer than a gap you choose (1 mm by default), without changing the model. Threads aren't in yet.
  (Refs #865)
- **Scene sun time, active tag and shadow flags.** A scene can store the shadow date and time and the active tag, and
  any object can be set not to cast or not to receive shadows (`save_view`, `scene_state`, `shadow_flags`). They are
  saved in the file and come back with the scene; the view and renders don't use them yet. (Refs #860)

### Changed
- **Exports carry much more of your model.** OBJ keeps one material per material (not per colour), with opacity, PBR
  maps and vertex colours, and shares vertices, so a cube is 8 points instead of 36. glTF and GLB are indexed and carry
  see-through materials and PBR maps. Collada (.dae) has normals, glossy, metal and see-through materials, and texture
  paths with spaces in them work. FBX keeps materials that differ only in name or opacity apart, writes glow and normal
  maps, and no longer leaves seams along a zero plane. 3D DXF hides the triangle diagonals across quads and larger
  faces, writes true face colours, and keeps layers whose names differ only in case apart. (Refs #852)
- **Bigger models.** A model can hold 3 million entities, up from 2 million. The 512 MB size limit is unchanged.
  (Refs #863)

### Fixed
- **Saving failed on Windows for people with a `HOME` variable set.** On Windows the model folder is now read from
  `USERPROFILE` first. A Unix-style `HOME` — set by Git for Windows, MSYS and many developer setups, often on another
  drive — was taken ahead of it, which pointed the Documents folder somewhere that doesn't exist, so every edit (and
  opening Settings) failed with "Couldn't save your model: The system cannot find the file specified." Thanks to
  bernbout for the report. (Refs #840)
- **An edge behind a face can't be picked through it.** Zoomed out, or on a small or thin model, hovering could pick
  an edge hidden behind a solid face. Now an edge is picked only where you can see it; with X-Ray or Back Edges on,
  edges behind faces are pickable, as those modes show them. Thanks to ATechJake for the report. (Refs #884)
- **Fixes from a code audit.** Rotate and Scale re-cut the door and window openings in a wall; resizing keeps section
  planes, axes, cages and texture placement; subdividing a group keeps its metadata and nested objects; a deleted
  object is taken out of classes and scene lists; two faces with the same number of holes in different places are no
  longer taken for duplicates; saved OpenSCAD scripts are no longer dropped when the app reloads; the Workspace editor
  keeps Door and Window when you switch tools on and off; the view recovers when the graphics card resets; rebuilding
  the Environment no longer deletes your own groups that happen to be named "Environment"; two models in one folder
  whose names differ only by extension no longer mix up their set-aside files; and shiny materials render with fewer
  bright specks. Thanks to Praveenduddu for the audit. (Refs #846)

### Security
- **Remote paths and the MCP server.** A Windows network path (`\\server\share`) or a drive-relative path (`c:file`)
  is now recognised as remote before it is resolved, and the MCP server caps each incoming message at 64 MB, so a
  client can't make it run out of memory. (Refs #846)
- **A small 3MF file can't blow up into a huge model.** Opening a 3MF now counts everything its components expand to
  — objects, points, triangles and build items — before building any of it, and refuses a file that would go past
  the limits, instead of a 47 KB file growing to a million groups and more than a gigabyte of memory, or a few hundred
  bytes of nested components running for hours. A 3MF may now list up to 2,000 build items and expand to 4 million
  points, and the model inside it is capped at 128 MB unpacked; a file that is really that big says which limit it
  passed.
- **The program's own hidden files are never written through a link.** A folder that came from an archive or a shared
  drive could hold a link named like SketchCraft's hidden backup list beside a model; opening a damaged model there
  then wrote the list through the link, over whatever file it pointed to. Those files now replace a link instead of
  following it, and a link is never read as the list.
- **Agents and files stay inside their limits.** What a face's back material, the shadow settings, the active
  section planes and a scene's sun time, tag and axes take up now counts toward the limits an agent, a plugin or an
  opened file must stay within; at most 12 section planes cut at once (a file listing more, or planes that aren't
  there, is trimmed as it opens); a scene's drawing axes are checked the way Set axes checks them; shadow settings
  respect locks; and the clearance check stops at an agent's time limit.
- **Homebrew publishing is tightened.** The tap's token is only given to the steps that push, the formula is made
  from the tagged release itself, downloads are checked against the release's published checksums, and a
  prerelease or an older tag can never replace the current formula.

## [0.3.23] - 2026-12-18

The Scripts & sections version: write a model in OpenSCAD, and carry a section cut from the model into your
scenes, your Layout pages and your CAD exports.

### Added
- **Section cuts carry into scenes, Layout and CAD.** A section cut is now part of a scene: cut the model, save the
  scene, and choosing it again brings the cut back; a scene saved without a cut turns the cut off. The cut shows
  wherever the scene is placed — on a Layout page the sliced faces are filled solid with their outline on top, so it
  reads as a section — and exporting that view to a 2D DXF comes out cut, not whole. (Refs #811)
- **Write a model in OpenSCAD.** Scripts (**Window › Scripts**) takes OpenSCAD as a third language, beside JavaScript
  and SketchUp Ruby: the solids and 2D shapes, the transforms, the booleans (`union`, `difference`, `intersection`),
  `linear_extrude` and `rotate_extrude`, `hull`, `minkowski`, `offset`, `text` and `projection`, with modules,
  functions, loops and `if`. Values named at the top become fields and sliders like any other script, one Undo takes a
  run back, and what it builds can be saved as a plugin. (Refs #815)
- **A protractor gizmo for Rotate.** The Rotate and Protractor tools now show a protractor you can turn, with 5°
  gradations and an axis you can lock, so setting an angle by hand or by typing is easier to see. (Refs #818)
- **Signed plugin and Warehouse downloads.** A plugin from the library and a model from the Warehouse are checked
  against the project's signature as they download, so a file changed on the way is refused. (Refs #816)
- **The app tells you when the open file changes on disk.** If another program rewrites the model you have open (a
  script, a sync folder), a bar over the view says so and offers **Reload** — open the version on disk, keeping your
  camera — or **Keep mine**. Nothing reloads on its own, and Save and the autosave still guard the file as before.
  Desktop only. (Refs #836)

### Fixed
- **SketchUp section planes come across on import.** Opening a SketchUp file used to drop its section planes; they now
  import as real, named section planes, from both the classic and the newer file formats. A file with a single section
  plane opens cut by it; with several, you choose. (Refs #803)
- **Save asks before writing over a file that changed on disk.** When another program changed, replaced or removed
  the file you opened (another copy of SketchCraft, a sync folder, a script), File › Save used to write your open model
  over it without a word, and so did the desktop autosave. Now Save checks the whole file first and asks: keep both
  with **Save As…**, **Save over it**, or cancel (and, for a file that is gone, whether to save it there again). The
  autosave doesn't write that file and says so once, until you save or open a model. A file remembered by an older
  version, whose state SketchCraft can't know, is treated the same way: Save asks before writing it. The check is made
  just before the new file is put in place, so another program (or another SketchCraft) that writes the file in
  that last instant can still be missed; the CLI and scripts save as before, without the check.
- **Dark skins: a small primary button keeps a legible label.** On a dark skin the label on a small primary button
  was too dark to read against its fill; it stays legible now. (Refs #819)

### Security
- **The browser autosave and the online viewer are hardened.** The /try autosave keeps several rotating copies with a
  replay log, so a single bad write can't strand your only copy, and the online viewer refuses a redirect outright
  instead of following it and checking afterwards. (Refs #817)

## [0.3.22] - 2026-12-17

The RenderCraft version: RenderCraft in one click, Scripts, Share a model, and SketchUp LayOut files.

### Added
- **Open in RenderCraft.** One click (**File › Open in RenderCraft**, or the button in the Render window) shows the
  model in RenderCraft, this project's free app for realistic pictures and films, from the view you are in. Unsaved
  changes come along. Choose it again after a change and the same window updates, with the lights and film you made
  there kept. If RenderCraft isn't on your computer, SketchCraft asks once, then downloads it from its releases page,
  checks that it is signed by its maker and opens it. On Mac, Windows and Linux.
- **Scripts.** **Window › Scripts** opens a workbench under the model: your scripts, the code, and what the last run
  said. Write one in JavaScript (the same commands plugins use) or SketchUp Ruby, or open a `.js` or `.rb` file, and
  press Run (or ⌘/Ctrl+Enter). Values named at the top of a script, like `const steps = 14; // [10:18]`, become fields
  and sliders, and changing one rebuilds what the script made, where it stands, with its copies following. One Undo takes
  a run back; a script that fails says which line and changes nothing. What a script builds carries the script along, so
  picking it in a file from someone else offers to open it (it never runs by itself). Scripts run in the same sandbox as
  plugins: no files, no network. On desktop and in the browser. (Refs #786)
- **Save a script as a plugin.** **Save as plugin…** in Scripts makes a script a command in File › Plugins, with its values
  as a form. Add it to your own plugins, or save a .zip to give to someone. (Refs #786)
- **Share a model.** **File › Share a model** offers a model you made to the Warehouse, whole or just what is selected.
  You see a picture of what will be sent and a list of what stays behind, put it in the public domain, sign in with
  GitHub, and it arrives as a pull request in your name. We look at each one before it is listed. Desktop app only. Once
  merged it appears in the Warehouse within minutes, in the app and on the website, under **Community › Shared by builders**
  with your name on its card (search finds it by your name too). The first one is a table die. (#298)
- **SketchUp LayOut files open.** A `.layout` file opens straight into SketchCraft: its linework, filled shapes, text,
  dimensions and pictures become parts of the model you can edit, its layers become tags, and every page becomes a sheet
  in the Layout workspace at its own size. From File › Open or Import, or a double-click on the file. Thanks to
  zevrochon-hash, who built it. (#784)
- **Edit curves by their points.** Double-click a curve made with the Curve tool and its points come back: drag one, press
  on the line to add one, or press Delete to remove it. The face it bounds follows, points snap to other corners, the
  arrow keys keep a move to one axis, and each change is one Undo. Arcs, circles, welded lines and curves from older files
  can be edited too: right-click, **Edit curve**. Curves also stay curves when you make a component. (Refs #770)
- **Master debugger.** Type ↑ ↑ ↓ ↓ ← → ← → B A in the model and a debugger opens: every error and warning since SketchCraft
  started, the commands that ran before each one and how long they took, and how fast the window draws. **Copy bug report**
  puts it on the clipboard for a GitHub issue. It is kept in a small, fixed amount of memory, nothing is sent, and file
  paths are taken out. The code again closes it.

- **See-through materials and glass.** Pick faces or groups and drag **See-through** (in Paint and textures): 0% is solid, 95%
  is nearly gone. Only what is picked changes. The Glass finish and the glass in SketchCraft's own windows are clear now in
  every colour style, new windows open right through so the room shows behind them, and materials that were see-through in
  a SketchUp file look it here. Rendering shows them as tinted glass. (Refs #797)

### Fixed
- **Making a component keeps everything in the group.** Loose lines, and components placed inside the group, were deleted
  when the group became a component. The same happened to lines drawn by a script. They go into the component now.
- **Plugins install in the browser version again.** Installing one from a file on the /try page ended in "engine stopped".
- **Get plugins opens the library in the app.** The button on the note about plugins that moved opened the website in front
  of SketchCraft, which looked as if the app had quit.
- **A photo scan that fails says why.** When the scanning program stopped, its last words (why it failed, which
  photos it skipped) could be missed, leaving a vague "could not be put together" message. SketchCraft now waits a
  moment for them.
- **A huge FBX or OBJ file is refused sooner.** A file over the size limits was read and built whole before it was refused,
  which could take a lot of memory. It stops at the limit now. Everything that could be opened still can.

### Security
- **Hardening for 0.3.22.**
  - LayOut files: a document is read within limits on its size, its text, its pictures, what it repeats and the time it
    takes, however its parts are put inside each other or cross and touch each other, and the model that was open is kept
    as a backup first. Large drawings open faster too.
  - See-through: a model with many look-alike material names no longer makes the slider slow.
  - Drawing over faces that overlap each other (which a file can hold) is refused when they cross too often to cut apart, instead
    of using up the computer's memory.
  - Section cuts: parts of one tag that cross each other very often no longer freeze the app when a cut priority is set;
    they are drawn unmerged instead.
  - Community feed: a stray or broken submission is left out and the last good feed stays up.
  - Agents and plugins: once an agent's own exported files fill its workspace, further writes are refused, so a runaway export loop can't fill the disk; the person's saves are unaffected.
  - RenderCraft: a release older than the one you already have is refused even if it's put up as the newest.
  - The bug report masks more kinds of secret (bearer tokens, JWTs, and token values in a web address) if one ever appears in a captured message.
  - Scripts: one that came with an object never runs before you press Run, whatever it calls itself; Stop ends a Ruby
    script at once, and a script that floods the window with messages is stopped.
  - Share a model: every name that will be public is listed before you agree, lines nobody can see stay behind, and a file that
    says one thing twice is refused.
  - Master debugger: the bug report leaves out more kinds of file names and paths.
  - RenderCraft: an older version than the one SketchCraft needs is never installed.

## [0.3.21] - 2026-12-15

### Fixed
- **A dimension deletes with the rest of a selection.** A dimension is a note beside the model, not geometry, so a
  rubber-band now picks every dimension it covers along with the groups, components, faces and edges inside it, and
  Delete takes them all together — selecting a component and a dimension drawn across it and pressing Delete removes
  both. Clicking a dimension's number still picks just that one.
- **A Layout viewport shows the scene you picked for it (Refs #769).** A viewport set to a scene now draws what that
  scene hides, what it shows alone and its section cut, on the page, in the PDF and while you orbit inside it. What
  the Model tab shows at the moment (another scene, something hidden by hand) no longer leaks onto the sheet, and
  saving the scene again updates the viewports that follow it. Picking a view for a viewport also centres it on
  that view, instead of where the old view was pinned, which could leave the drawing out of the frame.

### Security
- **Hardening for 0.3.21.**
  - Layout: a viewport that follows a scene never shows something already deleted, or a model from another file —
    the copies of the model it is drawn from are dropped with every change and whenever a file is opened or started.
  - Layout: a sheet with many scenes keeps its memory in check — its viewports are drawn one scene at a time, only a
    couple of copies are kept, and a drawing past its time limit stops making them.
  - Selection: Delete takes only the dimensions picked together with the current selection, never one picked earlier
    or in another file.

## [0.3.20] - 2026-12-15

### Added
- **SketchUp LayOut documents open directly.** File > Open and File > Import now read `.layout` packages natively: each page becomes editable linework, labels, dimensions and picture faces, with LayOut layers kept as tags. Every page also becomes a sheet in the Layout workspace, showing the page at its own size with its text and dimensions as editable paper items, so opening a `.layout` lands you on its pages. Double-clicking a `.layout` file opens it in the desktop app, and browser and phone imports use the same reader.
- **Photo scan (Refs #591).** Views > Photo scan…: photos taken all the way round a piece of furniture become a model at its
  real size, from one side you measured. On a Mac (macOS 13 or later) the photos are turned into a scan by Apple's Object
  Capture, on your own computer, with nothing uploaded. On any desktop, **Open a scan (.obj)…** takes a scan made elsewhere.
  Bring in the scan's points to trace, flat faces fitted to it, or both; the panel says how much of the scan the faces follow.
  Flat-sided things only: round parts come in as flats.
- **Measure from one photo (Refs #357).** Match photo takes one size you know and reads the others off the photo, on the front,
  the side and the top or floor. Done puts them in the model as dimensions, with guide points. Optional blue lines along two
  upright edges and a magnifier make it steadier. There is no correction for lens distortion.
- **Render on the graphics card (Refs #43).** Photoreal renders use Metal, DirectX 12 or Vulkan where there is one (3.5 to 4.4
  times faster on an M1), and the processor otherwise. `SKETCHCRAFT_GPU=0` turns it off. Not on Android or in the browser.
- **A learned denoiser (Refs #42).** Render's cleaning step is now the small network of Intel Open Image Denoise (Apache 2.0
  weights), run by SketchCraft's own code, offline, on every platform. Four samples now look better than 512 did.
- **Camera keys (Refs #615).** Key Camera on the animation timeline keys where the camera stands, what it looks at and its field
  of view. Play, GIF/MP4 export, the photoreal video and Blender's video follow it. The **Flythrough** plugin (a download)
  makes a camera move through saved views or along a path.
- **Tool sets and panels you can move (Refs #627).** On a desktop, drag a tool set by its handle to float it or dock it to an
  edge of the model; side panels float or change sides. Window > Lock tools and panels, and Window > Reset arrangement.
- **Layout: move the model inside a viewport (Refs #628).** Double-click a viewport (or Move view in the Inspector), then orbit,
  pan and zoom. A view to scale keeps its scale, the whole visit is one Undo, and Reset brings the standard view back.
- **Cut plan: parts list, edge banding and leftovers (Refs #565).** Parts that are the same are one line with a count, finished
  and sawn sizes, as CSV and in the PDF. Edge banding by side, grain direction per part, sheet sizes with their own prices,
  leftovers used first, and weights. A file that uses these opens read-only in older versions.
- **Handles for Scale.** 26 handles round what is selected: corners keep the proportions, edges and sides stretch. Shift keeps
  the proportions, Option/Ctrl scales about the middle, and a factor (`2`) or a size (`2m`) can be typed.
- **SketchUp extensions: mouse tools, and editing what is in the model (Refs #37).** An extension's own tool gets the mouse, the
  keys and the Measurements box, with one Undo step a click, and scripts can erase and change existing edges and faces:
  CleanUp³ with TT_Lib² installs and runs. Extensions' own HTML panels are not shown yet.
- **Community plugins, the authors' half (Refs #594).** `sketchcraft check-plugin PLUGIN.zip` checks a plugin the way the app
  would install it. How to write one: `docs/PUBLISH-A-PLUGIN.md`. The community registry itself opens later.
- **More Warehouse models (Refs #688).** 326 in all, with new packs for trim, roof parts, framing, site, garden, plants, fences,
  parking, transit, vehicles, boats, people, previs props, playground and sport.
- **PBR maps and HDRI in the app (Refs #44).** The Materials panel's **PBR set** (for a picture material) has Roughness and
  Metalness sliders and Choose / Remove for the roughness, metalness and normal pictures, with a Normal strength slider.
  The Render window's More settings has **HDRI lighting**: Choose HDRI… (a .hdr file), Rotation and Strength. Live render
  lights the model with the HDRI and shows it behind, and shows the maps on picture materials.
- **HDRI lighting (Refs #44).** A Radiance .hdr picture (equirectangular, up to 4096 x 2048) can light the photoreal render
  and Render with Blender instead of the plain sky, with a rotation and a strength. The path tracer samples it by
  brightness (importance sampling, weighed against the surface's own bounce), so a small bright sun in it renders cleanly.
  The picture is kept in the model; `hdri {data, rotation, strength, clear}` sets it for agents and plugins.
- **Roughness, metalness and normal maps (Refs #44).** A material with a picture can carry the other pictures of a free PBR
  set (ambientCG, Poly Haven). The photoreal renderer uses them (a GGX surface whose roughness and metalness vary across the
  picture, and a normal map with tangents from the picture's own layout), they go into .glb as the metallic-roughness and
  normal pictures (so Render with Blender builds a Principled BSDF from them), and a metalness number between 0 and 1 now
  blends dielectric and metal instead of switching at one half. Agents and plugins set them with
  `material {roughness_map, metalness_map, normal_map, normal_strength}`, within what `material` already allows. Files from
  before them open unchanged.
- **Scratchpad (#686).** Window > Scratchpad (or Sketch in the view bar) opens a panel beside the model to think on
  paper: pen and eraser, six colours that follow the skin, four widths, Undo stroke, and Clear (which asks first).
  Resize it by dragging its edge or with the arrow keys; Export PNG or SVG. Sketches are temporary: a new or opened model
  starts with an empty pad. Switch on "Save sketches with the model" and they are kept in the file (a small note that
  older versions leave alone). In Build with friends everyone draws on the same pad, each person in their own colour: a
  guest's Clear takes out only their own strokes, the host's takes out all, and a late joiner gets the pad with the model.
  An AI guest can draw on it through its control API.

### Changed
- **Moving app logic into Rust (Refs #729).** Snapping, units, box select, the SubD and texture paint previews, dimension lines
  and animation turns are one copy of Rust, shared by the window and the engine, so a preview is what you get. Box select and
  snapping are quicker in big models.
- **Guides (Refs #732).** The cursor locks onto a guide's crossings as firmly as onto an endpoint, and one guide can be deleted
  with Select and Delete or the Eraser.
- **The Editing · Done button is over the model**, where it is always visible, in every layout and language.
- **Scratchpad sketches kept with the model count as a change (Refs #686).** Temporary sketches (the default) never make
  the model changed, so nothing asks about them when you close. With "Save sketches with the model" on, a stroke drawn,
  cleared or switched on since the last save is an unsaved change: the browser asks before you leave, and autosave keeps the
  sketches with the model.

### Fixed
- **Delete removes a picked dimension**, with Delete, Backspace or Edit > Delete.
- **Moving a part no longer lags**, and it stays where you let go instead of jumping back for a moment.
- **"SketchCraft hit a problem drawing the window"** could appear when a viewport missed an update (since 0.3.17).
- **Shapes with corners on a face's side** no longer leave a side without its line or an old line under the new pieces.
- **Typed lengths:** `15/16"` is 15/16 of an inch (it was read as 1 5/16"), `10ft 6in` is one length in a list, and curly marks are
  accepted. Drawing sheets word a length the way the screen does.
- **Deleting an animated object takes its animation with it (Refs #404)**, so the movie no longer keeps its length.
- **Streaks in the grain of a photoreal render** are gone.
- **Runs on macOS 10.15 (Catalina) again (Refs #665).** On an older Mac whose web view is Safari 13 the app opened to a
  black window: the interface's script is lowered for the oldest web view it supports, and that was Safari 15, so
  any newer syntax was a parse error that stopped the whole script. It is now built for Safari 13 (a test builds the
  app and refuses syntax that browser cannot parse), the few built-ins Safari 13 lacks are filled in only where missing,
  and the installer states macOS 10.15 as its minimum. If the script still cannot start, the window now says so and shows
  the error to report instead of staying empty. Current macOS is unchanged.
- **Android: the Warehouse, the plugin library, plugins' downloads and Map region work (Refs #722).** They said
  "couldn't be reached" because every download ran the system's `curl`, and Android has none. On Android the app now
  downloads inside itself (rustls, no OpenSSL) under the same rules: https only, no redirect followed, a 15 second connect
  and 2 minute overall limit, a 32 MB cap read as it arrives. Desktop still uses `curl`, unchanged.
- **The Warehouse no longer stalls behind its pictures, and its tabs scroll (Refs #722).** Opening the Warehouse asked for
  every card's picture at once, and the engine took them one after another with everything else, so on a phone Insert
  and reopening the window ("Looking up the warehouse...") waited behind hundreds of downloads. Pictures are now asked
  for only when a card is near the screen, four at a time, and a card scrolled past before its turn is dropped from the
  line (the plugin library's pictures share the same line). The Warehouse's and the plugin library's web reads no longer
  hold the engine, so a slow download never delays an edit or an Insert. On Android the app keeps its connections to the
  site open between downloads. On a touch screen the Warehouse's category tabs (and the plugin tabs) scroll sideways when
  they don't fit, and a tab you pick comes fully into view; a computer's window is unchanged.

### Security
- **Hardening for 0.3.20.**
  - Plugins: a downloaded plugin runs in a tighter sandbox — code that reached for the process, the network, the file
    system or Node's own modules is turned away, and a second try through any object it can see is refused as well. A
    plugin zip with two `main.js` files, more than one `plugin.json`, or a doctored directory listing is refused
    instead of letting one file quietly win; all the library's plugins still load.
  - Ruby (SketchUp) extensions: when two installed extensions claim the same library folder the app now loads neither
    and says so — in either install order — so one extension can't stand in for another's libraries and read or
    overwrite its files; standard names such as `json` or `sketchup.rb` never resolve to an extension, and a single
    genuine provider still loads.
  - Importing a photo scan: a mesh with too many large surfaces nested inside one another is refused rather than run
    the memory out, each picture is read once so duplicates can't multiply it, and a scan is held to 32 pictures scaled
    down to 2048 px. An ordinary dense scan opens exactly as before.
  - Lighting images (HDRI): one whose header claims an enormous size is dropped as the model opens — in the engine and
    again before the browser loads it — so Render and Render with Blender never see it; a valid HDRI still works.
  - Limits: an agent's `.glb` export carrying many large texture maps now stops at the ten-second limit and writes
    nothing, rather than running past it.
  - Updates: a model saved with camera-animation keys records that it needs that feature, so an older SketchCraft opens
    it read-only with a clear message instead of dropping the keys when it saves.

## [0.3.19] - 2026-12-12

### Added
- **Ring / Torus tool (#358).** On the Draw menu and the tool bar, next to Circle and Polygon: click the center (on the
  ground or on a face), then set the ring's radius, then the tube's, and you get a closed, solid ring in its own group,
  smooth-shaded and a clean cage for SubD (`subdivide`). In the Value box type `0.6, 0.12` (ring radius, tube radius) to
  make one at once, `48s` or `48, 16s` for the pieces around the ring (and around the tube), and `270°` for a partial ring
  (a handle, an arch) that is closed with flat end caps; the tool's card also has the three numbers. Agents and plugins
  get `torus {center, major, minor, normal?, segments?=32, tube_segments?=16, sweep?=360}`: the tube radius must be under
  the ring radius, 3 to 256 pieces around the ring and 3 to 128 around the tube, a sweep above 0 to 360 degrees; anything
  else is refused and nothing is made. Translated into all 16 languages.
- **File > Warehouse… (#688).** Browse the free CC0 models on trysketchcraft.com (category, pack, model), search by name or
  tag, pick a size (shown in your units, with metric after feet and inches), and **Insert**: click in the model to place it,
  as with a Library file. The window (and a button at the top of the Library panel) uses the plugin library's gallery. The
  desktop app reads the site's `warehouse/index.json` (kept for offline), shows the pictures as data, and downloads a model
  only on Insert: https to trysketchcraft.com only, no redirects, size caps, and the file must match the index's SHA-256
  (checked again each time it is used from the cache beside the live document). Nothing in it is ever run. Plugins and
  agents can't use it; in a group build it runs on your own machine and never makes the host fetch anything.
- **Online viewer, steps 1 and 2 of #652.** File > Export > Web page now also offers **Model file only (for the online
  viewer)**: one `.json` file with the model (the data `model.js` carries, plus its `format` number) for a hosted viewer
  that loads it from any https link (`#src=`) or a file you drop on it, never uploading a local file. The viewer shell
  builds with `npm run build:viewer` into a static folder for trysketchcraft.com/view/ (deploying it comes separately).
  The shell always shows whose model it is, never lets the model rename the tab or add a link, fetches data only (no
  script), refuses non-https, loopback, private-network and other special hosts, and caps size and time. The folder
  export is unchanged and still opens offline. CORS notes for GitHub, S3 and R2: `docs/dev/online-viewer.md`.
- **File > Build with friends… (step 1 of #673).** Build one model together, live, through SketchCraft's free relay
  (`wss://partyparrot.jasonsutter87.workers.dev`, the default: no setup; over its daily quota it turns connections away and
  never bills) or a partyparrot server you run (<https://github.com/jasonsutter87/partyparrot>, see
  `docs/dev/group-build-server.md`). **Create a room** and share its eight-character code, or **join** with a code and a name;
  the server address, your name and your colour are remembered (a saved `ws://localhost:8787` moves to the relay once). Up to 6 builders. A bar shows
  who is here, the code and the connection; each builder's pointer is a coloured pin with their name and their selection is
  outlined in their colour. The host's model is the truth: a guest's change goes to the host, which runs it under the plugin
  command policy (modeling only: never files, plugins or Undo) and sends it to everyone, in order; a copy that falls behind
  asks for the whole model again. A late joiner gets the model as it is. If the host leaves, guests keep their copy and are
  offered Save as…. Desktop app and dev builds only; the browser build is unchanged.
  Undo and Redo belong to the host (a guest's are refused with a note, and the host's send everyone the whole model, so no
  copy can differ). Opening a group is shared too, so everyone is in the group the last person opened (locks come in step 2).
  The room code is the only gate. A remote server must be `wss://` (plain `ws://` only for `localhost` and `127.0.0.1`), and
  the desktop app's page policy allows exactly those (a plugin's worker still has no network). A full room says so.
  The host makes a signing key for each room (in memory, gone with the window) and signs what only it may say; a guest keeps
  the key from the first model it gets and believes only what is signed by it. The bar shows a short key (four groups of
  four) on every window: read it out to each other to check you are all in the same room. A guest says "This copy may be
  behind" when a busy host has gone quiet. The host's engine's own error text no longer goes to a guest.
- **Room chat in Build with friends (Refs #685).** A chat panel on the group bar: text only, 300 characters, rate-limited,
  and a late joiner sees the room's history. For developers, `tools/group/peer.ts` is a headless guest (the app's own
  session and the browser engine) with a local control API, the first step to an AI that builds alongside you as a guest; its
  changes go to the host like anyone's. Translated into all 16 languages.
- **The Warehouse's first 141 models (#688).** 14 packs (street, bathroom, living room, kitchen, bedroom, backyard, office,
  decor, shop furniture, cabinet boxes, joinery samples, jigs, doors and windows, stairs and railings), CC0, at
  trysketchcraft.com/warehouse/, each with a 3D preview in the online viewer (`#src=…&embed=1` is a small framed mode).
- **File > Export > 2D DXF (current view) (Refs #671).** The view as a flat drawing for LibreCAD, CADcraft or AutoCAD, as
  SketchUp's Export 2D graphic does: model millimetres, visible lines on layer 0 and, with hidden lines on, dashed ones on a
  HIDDEN layer. A perspective view is saved as a parallel one (the toast says so). Works on every platform, Android too.
- **Follow system appearance (Refs #656).** A Follow system box at the top of Themes: Classic when the system is light,
  Midnight when it is dark, switching live. On by default for new installs only; picking a theme turns it off.
- **Mac: the menus are in the system menu bar (Refs #655),** in every layout, with the usual app menu (About, Settings,
  Services, Hide, Quit), Window and Help. Shortcuts stay the app's own, so rebinding keeps working. Settings can bring the
  in-window menu bar back.

### Fixed
- **The dev bridge answers every connection of a browser's first burst (Refs #664).** The HTTP library's worker pool queued a connection for a worker that was already taken, so with five or more connections at once the last requests were never read: the page never got its first scene (the intermittent browser-suite failure). `vendor/tiny_http` is tiny_http 0.12.0 with that one change (`vendor/tiny_http/PATCH.md`). The desktop app does not use this server.
- **Sheet DXFs write each edge as one LINE (Refs #671)** instead of the hidden-line pass's short pieces.
- **The townhouse sample's Bed 2 door is clear of the bath wall (Refs #658).**
- **A guest's Build with friends bar shows the room's name.**
- **Copying a door or window onto another's opening is refused.** `duplicate` and `array` of a door or window whose copy
  would overlap or touch an opening already in the wall (an offset of up to its width) now say so, as placing one does,
  and change nothing; the wall was being left open with an `ok` reply. A copy right on its original still adds nothing.
- **The online viewer recovers from a model whose first scene can't be read.** The "Loading the model…" line gave way to
  the "could not be loaded" one and the Choose button works again, instead of the page staying stuck with a canvas behind it.
- **The Warehouse reads its index with a size limit** (a file in a local folder or kept copy is read up to the limit,
  never whole first).
- **Build with friends survives a dropped line (Refs #673).** A guest that is back on the line before the host asks for the
  model again every few seconds until it arrives (it used to ask once and give up 20 seconds later). A line that drops, or a
  relay that restarts, is retried with growing waits for a minute (it used to give up after a few seconds), and the host
  hands the room's model to everyone who comes back. If the host's own line drops, guests wait up to 30 seconds for the same
  host (the one whose key they hold) instead of leaving, then take its model again; a host that leaves on purpose still ends
  the room at once.
- **SketchUp files open with their hidden faces, edges and placements still hidden (#629).** The reader had read a
  placement's hidden flag in the 2021+ format only: a hidden face was left out of the model altogether (and its edges
  then showed as loose lines), a hidden edge showed as a plain line, and a classic (SketchUp 6 to 2020) file showed
  everything. Now all three come across hidden in both formats, kept in the model: Unhide All (or Edit > Unhide) brings
  back a face, an edge or a placement at the top of the model. Loose lines on a tag come in with that tag, so hiding the
  tag hides them. (The classic file's hidden flag is read from the one header byte the sample files never set, so it is
  inferred, not confirmed against a SketchUp-made file with hidden parts.)
- **Shapes that cross on one plane split each other's faces (#421).** A circle drawn across a freehand outline (or a
  rectangle across a rectangle) used to leave two faces overlapping, so whichever drew last hid the other (a painted eye
  that poked out past the body showed as a hollow ring). Now both are split where their edges cross, as in SketchUp: the
  outline only, the overlap and the shape only are three faces, in one Undo step. A shape wholly inside another is still a
  hole plus a face, and shapes that only touch are left alone.
- **Select drags a box from on top of a reference image (#597).** Drag-selecting what you traced over a reference image
  works from anywhere on the picture (the press still selects at once and a click still takes the picture; once it
  travels it is a box that replaces it), now covered by a browser story. Reported by timrowledge (Refs #597).
- **Scenes imported from SketchUp keep what they hide (#600).** A scene's own hidden groups and components now come
  across with it (SketchUp's "hidden geometry" page property), so picking a scene hides what that scene hid and shows the
  rest, as in SketchUp, next to the tag visibility it already brought. A part hidden inside a component shared by several
  placements can't be hidden per scene here; the import report says how many scenes hide such parts. Scenes made in
  SketchCraft already saved and restored hidden things, tag visibility, style and section (kept as a regression test and a
  browser story).
- **A door or window in a hand-drawn wall takes its hole with it (#608).** Moving a component that cuts its opening
  (a door or window from the Door and Window tools or `opening`) now fills the old hole, front, back and the sides between,
  and cuts a new one where it ends up; moving it off the wall just leaves the wall whole; deleting it fills the hole; and a
  copy of it cuts a hole of its own. Each is one Undo step and the wall stays a closed solid. A doorway cut down to the floor
  gets its floor back too. Walls the Wall tool made were already rebuilt this way in 0.3.18; walls edited by hand since are
  now filled the same way instead of keeping the hole. If a hole can't be filled cleanly it stays as it was, and the move or
  delete says `holes_left`.

### Security
- **Hardening for 0.3.19.**
  - Build with friends: the host signs what only it may say (changes, the model, Undo results, refusals, the room name and
    the end of a room) with a key made for that room, and guests believe only that key, so another member can't pose as the
    host. The host checks every guest request against the modeling-only policy again, presence and welcome messages are
    taken only from the server, a guest that reconnects keeps its host, and a model still being sent isn't queued again.
    Remote servers must be `wss://`.
  - Build with friends: room messages no longer travel on something one member can lock, so one member can't silence
    the room; a guest's selection is drawn for at most 20 groups and only when it changes; a guest gets a plain
    "not accepted" instead of the host engine's error text.
  - Online viewer: a link that redirects to a refused address reads like any other failed load, scene and section names
    lose direction-override characters, and a model whose first scene can't be read leaves the page ready to pick
    another.
  - Warehouse: the index and the kept copies are read only up to their size limit.
  - Drawing lines for DXF are joined in near-linear time and the join obeys the time limit, so an agent's 2D DXF export
    on a big model stops at its limit; an unknown view name is refused.
  - Moving or deleting doors and windows in a big model works on the faces near each opening (deleting 120 windows in a
    99,000-face model went from 19 s to under half a second), and a copied door or window that would overlap an
    existing hole is refused.
  - A torus sweep under 0.01° is refused.
  - The dev bridge answers every connection when a page opens many at once.

## [0.3.18] - 2026-12-10

### Added
- **Plugin library in the app** (Refs #594, #590): File › Plugins › Browse lists every plugin on trysketchcraft.com with
  pictures and an Install button, and an Installed tab. **Updates in one click**: a daily (and manual) check for newer
  versions of plugins installed from the library, with Update and Update all; automatic updates are a switch, off by default.
- **Tags panel** (Refs #558): one compact row per tag (colour, name, count, solo, eye, lock), line styles folded behind a
  switch, a row of colour presets, a sort order, and **lock**: a locked tag's geometry can't be edited.
- **Play mode: collectibles, checkpoints, a finish and a timer**: groups named `Collectible: …`, `Checkpoint` and `Finish`
  turn a model into a small game. **Render looks**: Clear day, Golden hour, Overcast, Hazy and Blue hour in Render › More
  settings, with warmth and haze in Blender too (Refs #593).
- **Plugins: `ctx.preview` lines can have a colour**, for the whole call or per line.
- **Lao** (ລາວ): the app in Lao, with its own fonts and line breaking.
- **New download plugins** (trysketchcraft.com/plugins, offline, no account): Cabinets 2 (bath, garage, bedroom, closet and
  built-ins, 21 presets; Refs #588), Openings (windows, doors and garage doors punched into a wall and framed like Stud wall;
  Refs #589), Roof framing (rafters or trusses; Refs #545), Stairs: L, U and spiral (Refs #593), Image to shape (a logo or
  silhouette traced into faces with holes; Refs #546), Elevations & sections (one sheet of drawings for one thing), Room from
  a 360° photo, Terrain builder (hills, mountains, canyons, islands or a heightmap; Refs #592), Block world, Kitbash, Backdrop
  ring, Cloth drape (Refs #547), Turntable and Walkers (Refs #593).
- **File > Export > Web page (#641).** One folder (or a .zip in the browser build) that shows the model in a view-only 3D page:
  turn, pan and zoom with mouse or touch, the saved scenes as buttons, Fit, the saved style and shadows, a background and
  auto-rotate of your choice, and a page title from the model name. Put it on any static host (Netlify Drop, GitHub Pages) and
  share the link. It opens straight from disk too. SketchCraft never uploads or hosts anything, the page loads only its own
  files, and the model carries nothing about where it came from.
  The page also has view controls, which you pick in the export dialog (Refs #641): Iso, Top, Front and Right with a smooth
  camera move, X-ray, Parallel, Shadows, Edges and Back edges, and the model's saved section planes with their cut fills, on or
  off and which one when there are several (view only: no planes can be moved or added). On a phone they fold into one View menu.
  Plan shows each floor's plan, cut 4 ft above the floor as the Floors panel cuts it, with the cut walls filled: it opens
  looking down, the floors (Main, Upper, ...) are one click apart, and Iso or a drag looks into the cut-away rooms in 3D.

### Changed
- **Bigger models open**: a model whose component copies add up to 4 million edges and faces opens (the limit was 2 million;
  a 60 MB SketchUp house placed one component 364 times).
- **Simplify uses every core** (Refs #465): gathering, the edge scan and shaping the result run in parallel, so more threads
  make it faster instead of slower on 2-million-triangle models.
- **Phones** (Refs #508, #619): every screen fits upright and sideways; Settings › Interface size (100 to 65%) on Android;
  a close button on every full-screen sheet, bigger rows, and on-screen keyboard fixes.
- **Big models: opening a group, a tag turned off and a group taken apart are much lighter.** Going into a group or out of
  it no longer copies the model for Undo or counts as an undo step (so the first Undo takes back your last change, not a
  visit to a group). A tag turned off or on, a group or component taken apart, a group hidden or moved, and the Undo of each
  now reach the view as what changed, not the whole model again (a 225,000-face interior sent 105 MB for a tag; it sends
  about 3 MB). On a slow Undo or Redo a short **Undone** / **Redone** note shows beside the Working sign. Refs #559.
- **Android: plugins are hidden.** The phone app no longer shows File › Plugins, Manage plugins, Install from file… or the plugin
  library (one switch, `HIDE_PLUGINS_ON_ANDROID` in `pluginsui.ts`, turns them back on). The built-ins, Cut list and Map region,
  are at the end of the Tools menu. Desktop and the browser build are unchanged. Refs #508.

### Fixed
- **The Tag picker and the View menu, now covered.** Both were fixed in 0.3.18 (the Tag value in the selection panel is the
  picker, no Set button; View no longer repeats Settings, Themes and Language, which live in Window > Settings) and now have
  tests: the menu model checks each of those has one home, and a browser story picks a tag for two groups at once, undoes
  it in one step, makes a new tag by typing a name, and opens Settings from Window. Reported by a Discord tester on 0.3.17
  (Refs #599, #602).
- **Move takes the corner you point at, and Select's hover no longer looks like a selection.** Fixed in 0.3.18 and now covered
  by a browser story on a mouse-drawn box (off-grid corners): with nothing selected, Move picks up just the corner under
  the pointer, not the whole edge; Select's hover is a thin outline while a selected face is filled, and a shape drawn on
  a grouped face picks the same thing every time. Reported by timrowledge (Refs #596, #598).
- **No Blender on phones and tablets.** The Android app offered Render with Blender (in the Render window, the File menu
  and the Previz panel), which can't work there: Blender runs beside the desktop app. It's left out on a phone or tablet
  and in the browser version, like PhotoCraft.
- **The flipbook no longer leaves a stray "Frame" group** in a model started (by an agent, say) while a flipbook model was
  opening.
- **Picking something no longer makes the whole view jump (#601).** In the Classic and Desktop layouts the strip of quick
  actions above the model wrapped to a second row when a selection filled it, pushing the model (and the axes) down a row.
  It stays one row now; what doesn't fit scrolls sideways, with the mouse wheel too.
- **Push/Pull (and Offset, Inset, Follow Me, Wall, Room, Roof) on a face inside a closed component** did nothing, silently.
  It now says which component the face is in and to double-click to open it (Refs #562).
- **Undo names a plugin by its name** ("from plugin “Cabinets”"), not its id; quitting while a plugin runs keeps its work
  (Refs #579).
- **Bug pass** from testers' reports: moving a single corner took the whole edge; picks at the same depth chose the wrong
  thing; dragging from a reference image; the View menu; the tag picker.
- **Linux without a GPU**: the window drew but took no clicks; the app now turns on WebKit's software paths there (Refs #619).
- **SketchUp import**: scenes past the shared tag budget are counted in the import report instead of silently dropped
  (Refs #580).
- Flaky tests: the Blender "Text file busy" test and two browser stories (Refs #583, #474).
- **Phones: a submenu replaces its menu.** Opening File › Plugins (or any submenu) on a phone drew it over the File menu with
  both showing; now only the submenu and its Back row show, upright and sideways. Computers still cascade. Refs #508.

### Security
- **Hardening for 0.3.18.**
  - A locked tag, group or component can't be changed by any tool or command: Push/Pull, Offset, Paint, Soften, Divide,
    Group, Explode, Resize, Raise walls, Rename and Make unique all refuse, and moving a door doesn't rebuild a locked wall.
  - Plugin updates: an update whose download names a host its library entry doesn't is refused, so an automatic update
    can never add a site you didn't agree to. The plugin library shows each download host in full.
  - Exported web pages: the model file escapes markup characters, the page builds only what it shows so a doctored
    model file can't exhaust a visitor's browser, and scene pictures stop at 64 MB (a model too big for a page is refused).
  - A tag named like a JavaScript built-in (`constructor`, `__proto__`) no longer crashes the window.
  - SketchUp files: the record reader walks records one at a time, so a crafted or broken file can't make it hold
    millions of records at once, and a big file's bytes are let go as soon as they're read.
  - Play mode ignores marker names over 256 characters, and checkpoint names are matched in linear time.
  - The triangles an agent or plugin can ask for are capped at 100,000, with points kept to a micrometre.
  - Big models free old copies one at a time, and on Android the daily plugin check doesn't run while plugins are hidden.

## [0.3.17] - 2026-12-07

### Added
- **Cabinets (a plugin download).** **Cabinet builder: new run…** splits a run along a wall (a picked edge, or a length) into
  base, wall or tall boxes, evenly or by widths you list, each with doors, a drawer stack, open shelves, a sink base or a
  filler; height, depth, toe kick, carcass and back thickness, face frame or frameless, the reveal and a front colour are
  settings, and base runs can have a countertop with an overhang and end panels. Every board is its own named solid group, so
  **Cut list** reads a kitchen straight away; a run is capped at 24 boxes and one Undo takes it away. **Cabinet builder: edit
  cabinet…** reads a cabinet's numbers back from the cabinet and rebuilds it in place, and **Cabinet builder: sample
  kitchen** builds a 3 m run with a sink base, a drawer stack, a countertop and wall cabinets. The plugin needs SketchCraft
  0.3.17. Refs #543.
- **Quantities (a plugin download).** **Quantities: report…** measures the selection or the whole model and groups it by
  tag, material, component or top-level group: a count, the face area, the volume of solids (a non-solid shows "—" and
  "not solid", never a guess), the length of edges, and a cost from a unit price per row (per area, volume, length or
  each). Copy the table or save it as CSV. The grouping and prices are kept in the model, so **Quantities: report again**
  is one click, and **Quantities: sample room** builds a 4 × 5 m room to try it on. The plugin needs SketchCraft 0.3.17.
  New engine commands `quantities` (read-only, the measuring) and `plugin_data` (a small text a plugin keeps in the model).
  Saved CSV files from any plugin now start with a UTF-8 byte order mark, so Excel reads "m²" and "×" right. Refs #544.
- **Render the animation as a video.** When a model has keys, the Render window has an **Image / Animation** switch.
  **Animation** adds **Frames … to …** (the Animate range to start with) at a frame rate, and keeps Size, Quality and
  Sun. **Render video…** asks where to save an .mp4, then draws every frame with the photoreal path tracer from the
  window's view (the model posed at each frame; nothing is edited and nothing goes on the Undo list), showing the newest
  frame and "N of M frames"; **Stop** saves nothing, and the .mp4 only appears once it is whole. Without ffmpeg it says
  so and offers to save the frames as pictures. **Render with Blender** in Animation mode hands Blender the animation as
  keyframes (nested groups, each turning about its centre; hidden objects as held hide keys) and Blender writes the .mp4
  itself. The Dope Sheet's Export now offers .mp4 as well as .gif. Refs #412.
- **Edges to tubes (a plugin download).** Select edges, an arc or a curve and choose **File › Plugins › Edges to tubes…**
  to get a solid round or square tube along each run: handrails, pipes, wires, cables and frames. Pick the diameter (or
  width and height), the sides around a round tube, **Mitred (joined)** corners or **Separate pieces** (a tube for every
  edge), **Capped**, **Open** or **Rounded** ends, **Each run in its own group** or **All in one group**, and whether to
  remove the original edges. It works on a bent run, an arc and a 3D path such as a stair rail; every tube is a closed
  solid, one Undo takes them all away, and a run takes at most 500 edges (1500 in one go). **Edges to tubes: sample rail**
  draws a bent run, an arc and a stair rail path to try it on. For plugins, `polygons` gains `exact`: each face is made as
  given, so a flat face looking down stays looking down and a face never cuts into a flat face beside it, which a
  complete closed shell needs; the plugin needs SketchCraft 0.3.17. Refs #532.
- **Unfold to flat (a plugin download).** Select faces, or a group (a box, a roof, a lampshade, a duct), and choose
  **File › Plugins › Unfold to flat…** to lay them flat on the ground beside the model as a net, for cutting patterns,
  cardboard models, papercraft and sheet metal. Faces unfold along the edges they share, the flattest folds first; where
  a net would run over itself it is cut there and carried on as another piece, and the pieces are laid out apart from
  each other. Each piece is a group of its own; the folds are marked with dashed lines, the cut edges can get glue tabs, and
  a sheet thickness makes each piece a solid sheet the Cut list can read. The model is not changed and one Undo removes the
  net. **Unfold to flat: sample** draws a hip roof to try it on. It needs SketchCraft 0.3.17. Refs #533.
- **Selection filters (a plugin download).** Narrow a selection or select everything of a kind: **Keep only edges / faces /
  groups / components**, **Keep only a tag…**, **Keep only a material…**, **Select all of the same component**, **Select all
  faces with this material**, **Invert the selection**, **Select connected** and **Select by size…** (faces under or over an
  area, edges shorter or longer than a length). With nothing selected a filter looks at the whole open group. Selecting only
  highlights: it never changes the model and is not an undo step. For plugin authors: `ctx.select({ faces, edges, groups,
  instances })` sets the selection, and the read-only `entities` command lists what is in the open group (faces with area,
  material and tag; edges with length; groups; components).
- **Blueprint trace (a plugin download).** Turn a floor-plan picture (a PNG or JPEG, a clean export or a scan) into a model.
  **File › Plugins › Blueprint trace…**: pick the picture (or **Use the sample**), click the two ends of a length you know
  on the plan and type it to set the scale, and a form says what was found (walls, doors, windows, passages, stairs) and
  how many rooms they close in, with the findings drawn over the picture, before anything is built. **Build** makes the
  rooms, walls, doors and windows with `floorplan_build` (stairs are optional, and climb to a floor you add later), then
  runs the model check and tells you about a room that isn't closed in or has no door to it. One Undo takes the build
  back. It is plain image analysis with no machine learning, for one floor of straight walls. On the 25 generated plans
  it was tuned on (so these are the optimistic end), walls are 94 to 100% right in every drawing style, doors and windows
  92 to 100% on clean drawings, and on blurry, rotated scans about 3 in 4 doors found are real and a scan's thin stair
  lines are mostly lost (36% found), so the preview is there to be looked at. For plugins and the AI/MCP, the engine gains `trace_plan` (read a plan picture:
  walls with thickness, door swings and widths, windows, stair runs, in pixels); the plugin needs SketchCraft 0.3.17.
  Refs #530.
- **Play mode (a plugin download).** Press **Play** (File > Plugins, or the tool bar button) and walk the model in first
  person: eye height, gravity, jumping, stairs and ramps up to a step, walls and tables that stop you, a fly toggle (F),
  Shift to run, Space to jump or fly up, the mouse to look (drag where the mouse can't be captured), Esc to leave with
  the view, the camera and the model as they were. The model's own animation plays while you walk, and what moves is
  solid where it is. **Place spawn point…** says where Play starts (else at the camera); **Add trigger…** and **Make
  trigger from group…** make volumes that show a message when you walk into them. Collision looks only at what is near,
  so a big model stays smooth. The walking and collision are adapted from Openworld. Needs SketchCraft 0.3.17. Refs #413.
- **Object animation in the engine (the start of the animation timeline plugin).** Groups and components can carry keyframes
  on position, rotation, scale and visibility, each key with its own curve (linear, stepped, auto spline or flat) and
  easing. The keys are saved in the model file (a file without them is unchanged, and older files open as before) and are
  changes on top of the model: working out a pose never edits it. New commands `anim_key`, `anim_clear`, `anim_range`,
  `anim_info` and `anim_eval` (a time in, poses out) work for plugins and the AI/MCP. Refs #412.
- **Animation timeline (a plugin download): the dope sheet.** Inside the Previz timeline (File > Timeline…): a time ruler and
  playhead, play, stop and loop, the frame rate and range, and one row per animated group or component with its keys.
  Pick groups or components and press **S** (or Set key) to key them at the playhead; type a value to key one channel;
  drag a key to another frame; change a key's curve and easing. Scrubbing and playing show the in-between poses without
  editing the model or adding undo steps (the new `anim_show` command), and Stop puts it back. The dope sheet shows when
  the plugin is installed, or when a model already has keys. The plugin adds **Set key…** (a form) and **Clear keys**, and
  needs SketchCraft 0.3.17. Refs #412.
- **Animation: graph editor, export, glTF tracks.** The dope sheet has a **Graph** view: one channel's curve of the picked
  object, drawn from the engine's own maths (the new read-only `anim_curve`), with its keys on it; picking a key opens the
  same inspector (value, curve, easing). **Export** renders every frame of the range, posed, to a GIF (or an MP4 with
  ffmpeg) with the new `anim_export` command, which is the person's alone like `animate`. GLB export now carries the
  animation: each animated group or component becomes a node (nested ones inside their parent) with translation,
  rotation and scale tracks, one sample per frame, and hidden is a scale of zero; a model with no keys exports exactly
  as before. A group animated inside another animated group now moves first and is then carried by the outer one. Refs #412.
- **Scatter (a plugin download).** Select a component (or several, to mix them) and the faces or terrain group to scatter
  them over, then **File › Plugins › Scatter…** places them at random spots on it: a number, or a number per square metre,
  with a seed (the same seed always gives the same layout), a minimum spacing, a size range, a random turn about up, and
  an option to lean with the surface or stay upright. Faces with a chosen material, or in groups on a chosen tag, can be
  kept out, and so can walls and undersides. A second form tells you how many will be placed, and how many didn't fit the
  spacing, before anything is built; one run is capped at 5000. It works on flat faces and on terrain made from
  contours; the copies are instances of your components, in one group, and one Undo takes them all away. **Scatter:
  sample hill** draws a hill, a tree and a painted path to try it on. For plugins, the engine gains `place_many` (many
  placements of one component in one go, each with a point, an up direction, a turn and a size) and `faces` reports each
  face's tag; the plugin needs SketchCraft 0.3.17. Refs #485.

### Fixed
- **SketchUp 2021+ files come in more completely.** Tags (layers) are read, so faces, groups and components land on their
  tags and hidden tags stay hidden; paint on a group or component placement goes onto the faces inside; objects SketchUp
  hides come in hidden; and more material pictures are found. Scenes come in as saved views, each with its camera and
  which tags it shows, and the model's own camera is read. Classic (2020 and older) files' scenes are not read yet.
  Refs #555, #563.
- **Opening a .skp puts its contents at the top level** instead of inside one group named after the file. Refs #564.
- **Big SketchUp files you open yourself load.** A 172 MB file was refused because its model unpacked past a 256 MB
  limit; a file you pick now gets up to 1.5 GB (2 GB in all, less in the browser) and up to 10 minutes, while files from
  plugins, agents and the library keep the old limits. The message now says whether a file was missing a part, damaged
  or too big. Refs #549.
- **Big models stay responsive.** On a model over 30,000 faces, opening and closing a group no longer resends the whole
  model, the file is written a moment after a change instead of during it, and a small **Working…** sign shows when
  something takes longer than a moment. Undo, erase and tag changes on textured models are faster but still redraw the
  view. Refs #559, #457.
- **Zoom reaches what's under the pointer.** Wheel, pinch and the Zoom tool no longer stop short of a surface behind the
  orbit point, and **Zoom Window** has a shortcut. The **Tags** panel shows with nothing selected. Refs #557, #556.
- **Windows: clicks no longer stop working after a model loads.** The app's background check for changes could queue up
  in front of every click; it no longer waits in line. Refs #551.
- **From testers on /try:**
  - The typed length shows in the Value box and on the line's length tag while you type. Refs #512.
  - Selected edges are drawn wide and selected faces tinted more strongly, in every style. Refs #513.
  - No black square at the origin after changing a line's width. Refs #514.
  - Rotate snaps its points, draws a protractor and shows the angle. Refs #515.
  - Lines no longer snap to points that are gone or leave the ground on an empty model. Refs #516.
  - /try speaks the website's language. Refs #517.
  - The start window has a Units picker (m, cm, mm, ft, in) for any template. Refs #518.
  - **Window › Settings…** gathers language, units, theme, selection look, background, autosave and the editors. Refs #519.
  - Drawing picks up an edge's direction: parallel to it, or carrying on past its end. Refs #520.
  - Autosave: every 2 minutes in the browser, with Restore on the next visit; on the desktop, an optional timed save. Refs #521.
- **Smaller fixes:**
  - The Style panel's Preset list shows the preset in use. Refs #553.
  - The Cut plan no longer shows "-0.00" board ft for sheet goods, and its Total names materials without a price. Refs #356.
  - A 0.01 mm rectangle or arc is accepted wherever it is drawn. Refs #498.
  - The "plugins moved" note shows only in the desktop app. Refs #509.
  - Flipbook opens frame 1 after an import, every time. Refs #474.

### Security
- **Hardening for 0.3.17.**
  - A pending save is written when the app quits or the window closes, waiting at most 3 seconds for a running command.
  - Scenes imported from a SketchUp file share a bounded tag budget and respect the command time limit.
  - Exporting an animation to glTF caps the total number of samples across all objects, and frame range counting no
    longer overflows.
  - Each plugin keeps and reads only its own data in the model, keyed by its id, and agents read it as text.
  - Video and Blender temporary folders are removed when a render is stopped, and stale ones are cleared at startup.
  - Copying a plugin's table guards cells that start like a formula, the same way saving a CSV does.
  - Scatter skips faces with more than 400 corners, Quantities only keeps finite saved prices, and Play trigger messages
    are cut to 200 characters.

## [0.3.16] - 2026-12-04

Your language: the app speaks seven more languages (Bahasa Indonesia, Nederlands, ไทย, Tiếng Việt, 한국어, Polski and
Türkçe), a new Copy along a path plugin, and fixes from your reports: small lengths, Offset's direction, corners that
wouldn't close, and typing sizes with a keyboard on Android and Chromebooks.

### Added
- **Seven more languages.** **Bahasa Indonesia**, **Nederlands**, **ไทย**, **Tiếng Việt**, **한국어**, **Polski** and **Türkçe**
  are in the Language menu, and the app picks them from your system language on first run (Malay systems get Bahasa
  Indonesia). Thai, Vietnamese and Korean text has its own font fallbacks, and Turkish capitals follow Turkish rules. All of
  the text is machine translated, so some wording will be off. Corrections are welcome: open an issue on GitHub. Refs #487.
- **Copy along a path (a plugin download).** Select a component (or a group) and a path of connected edges (a line, an
  arc, a curve or a closed loop), then **File › Plugins › Copy along a path…** places copies along it: every distance
  you give, or a number of copies spread evenly, with a start and an end offset and a choice of a copy at either end.
  Copies can turn to follow the path (with an extra turn if you want a rail across it) or keep the way the original
  faces, and can tip up and down with a sloping path. A second form tells you how many copies there will be and how far
  apart before anything is built; they come out as instances of one component, grouped, and one Undo takes them all
  away. **Copy along a path: sample fence** draws a post and a curve to try it on. For plugins, the engine gains
  `path_points` (the ordered points of connected edges) and `place` takes `center` and `tilt`; the plugin needs
  SketchCraft 0.3.16. Refs #484.

### Fixed
- **A hardware keyboard can type sizes on Android and Chromebooks.** With a keyboard on the Android build, R started a
  Rectangle but typing `600,400` and Enter did nothing. Android can report a key without saying which one it is, so the
  Value box now reads digits, `.`, `,`, `-`, `'`, `"`, unit letters, Backspace and Enter by the physical key and edits
  itself. Desktop typing is unchanged, and the on-screen keyboard on a phone works as before. Refs #489.
- **A small length you type or drag is no longer thrown away.** Typing `0.8mm` into the Offset tool made nothing, because
  every tool that takes a length treated anything under 1 mm as no length at all. Offset, Inset, Push/Pull, Wall pull,
  Rectangle and Circle now accept anything down to 0.01 mm (10 micrometers), and what they send to the engine is kept to a
  micrometer instead of being rounded to 0.1 mm. The Value box shows such a length as it is (`0.8 mm`, `0.08 cm`,
  `0.0008 m`); whole values read as before. A decimal comma works in the Value box too (`0,8`, `0,8mm`), as a European
  keyboard types it; `8,12` is still two lengths. Refs #476.
- **A line drawn onto a corner that is a hair off closes it.** Points were kept to 0.1 mm, so a corner you snapped to could
  land a few hundredths of a millimeter away from the one it was meant to join, and the loop could never be closed into a
  face (Weld then said "those edges branch"). Points are now kept to a micrometer, and the engine's `line` command puts an
  end that falls within 0.1 mm of an existing point onto that point, so files that already carry such a gap close when you
  draw a line across it. Refs #476.
- **Offset: a typed distance goes the side the mouse is on.** Typed before the mouse had moved,
  `5mm` went inside and `-5mm` outside, the reverse of SketchUp. A typed distance goes the way the preview goes (in or out)
  and a minus sign turns it round; with no mouse side yet, a plain value goes out and a minus goes in. Refs #476.
- **Every release has its Android APK again.** The release workflow now builds the arm64 APK, signs it with the release
  key and attaches it with the other downloads (and its checksum). 0.3.14 and 0.3.15 went out without one (#478); 0.3.15's
  is added to its release.

### Security
- **Hardening for 0.3.16.**
  - A very long pasted value no longer stalls the Value box: anything over 200 characters is ignored at once. A comma
    is a decimal comma only after nothing, `0` or `-0` (`0,8`, `0,8mm`); `2,5m` is two lengths, as in SketchUp.
  - A line with thousands of points no longer spends time snapping every point to existing corners first; its two ends
    snap, which is what closes a loop.
  - Inset, Offset, Circle, Arc, Rectangle and Push/Pull refuse a size under 0.01 mm with a message instead of drawing a
    face with no area, and Check lists any face with no area as a problem.
  - Copy along a path stops counting as soon as it passes its 2,000-copy limit.
  - The export note in the seven new languages keeps the layer name `POCKET_<depth>` as the file writes it.

## [0.3.15] - 2026-12-03

Big models: very large models open, draw and edit without freezing. The viewport gets the scene as bytes, an edit
sends only what changed, a component placed thousands of times is drawn as instances, heavy meshes can be simplified,
and the engine's heavy work uses every core.

### Added
- **Simplify: cut a heavy mesh's triangles and keep its shape.** **Tools › Simplify…** (and **Simplify…** in the right-click
  menu) takes the picked groups, components or faces, shows how many triangles they have, and keeps the share you choose
  (a slider, a field or a quick 50 / 25 / 10 / 5 % button) with the count it will aim for. Borders, sharp edges, texture
  seams and the pictures on the faces are kept, nothing turns inside out, and flat sides come back as single polygons. A
  component is simplified once, so every copy of it gets the result. It is one Undo. The command is `decimate` (see
  docs/dev/scripting.md); a scanned 2-million-triangle torus cut to 5% stays within 0.02% of its size from the original, with
  its outline unchanged from six sides (docs/dev/big-models-benchmark.md, "After #32"). Refs #32.
- **`check`, a read-only report on the model, for scripts and AI agents.** `{"cmd":"check"}` (or `{"group": id}` for one
  group) measures rather than assumes: each room's floor area, whether its walls are closed all round, which rooms connect
  through doorways and whether every room can be reached from an exterior door; whether each solid is closed or open;
  parts that float or overlap; overall and per-group sizes; counts by name, doors, windows and stairs. It changes nothing
  and agents may run it. See docs/dev/scripting.md.
- **Face-aligned, editable dimensions.** With the Dimension tool, once the line is measured, the dimension now lies in
  the plane of the face under the cursor (like On Face when drawing lines), and the hint says which plane it is in; the
  arrow keys lock it to a plane square to the red, green or blue axis. Without a face it behaves as before. Click a
  dimension's number to pick it: Entity Info then shows its offset, the gap and overshoot of its extension lines, and
  its plane (automatic, an axis, or the face's), and each change is one Undo step. A dimension that holds a plane or
  its own extension lengths is saved as format 2 (`dim_plane`); older files open unchanged. Dragging the dimension line
  to change the offset is not in yet. Thanks to acitd for the request. (#445)
- **Import a .sketchcraft model into the open one.** **File › Import…** now takes a .sketchcraft file, and so does
  dropping one on the window (desktop and the browser build). The model comes in as one component named after the file,
  with its groups, nested components, materials (textures too) and tags; a material with the same name as one already in
  your model keeps your model's. It is placed at the origin, selected so Move works at once, and is one Undo. No more
  exporting to OBJ first. Thanks to acitd for the request. (#443)

- **Live link.** **File › Live link…** keeps an exported copy of the model (FBX or glTF) up to date for D5 Render,
  Twinmotion, Lumion or Blender: a moment after you stop changing the model it is exported again to the same file, written
  whole so the renderer never reads half of it. A badge shows when it last updated and turns it off. Big models wait
  longer between exports. D5 publishes no open LiveSync protocol, so you use D5's own model update to pick the file up and
  keep your material assignments; names stay the same on every export. Thanks to iconixgroups for the request. (#299)

- **Built-in materials.** The Library (Design workspace) and the Materials panel now carry ready-made materials,
  grouped like SketchUp's: wood, brick, stone, tile, concrete, asphalt and ground, grass, roofing, metal, fabric,
  marble, plaster, and glass and water. 47 are photo textures (CC0, from ambientCG) at their real-world size with a
  matching finish; click one to paint with it, or to paint the picked faces. Search them by name. They work in the
  desktop app and in the browser build. Thanks to batoceragaming for the request. (#348)

### Changed
- **The engine uses every core.** Opening and redrawing the scene, OBJ, glTF and STL export, reading an OBJ, softening
  flat areas, Intersect, Simplify's set-up and solid booleans now split their work across the processor's cores. On an
  8-core M1, exports run about 2x faster, Intersect up to 2.9x, and a solid union is about 5x faster even on one core
  (it no longer copies every polygon as it sorts them). The result is the same, to the byte, at any number of
  threads: the work is cut into fixed pieces and put back together in order. `SKETCHCRAFT_THREADS=N` sets the count
  (`1` for the old one-at-a-time behaviour). The browser build stays on one thread. Numbers in
  docs/dev/big-models-benchmark.md, "After #31". (#31)
- **An edit sends the viewport only what changed.** After a move, a new face or a delete, the engine compares the
  model with the one the viewport already shows and sends just the changed pieces instead of the whole scene. On a
  150,000-face model a move now shows in about 1 s instead of 13 s, and on a million-triangle nested model in about
  10 s instead of 49 s (software graphics; a real GPU is much faster). Changes a delta cannot carry, such as tags,
  materials or hidden things, still send the whole scene. (#34)
- **Very large models load faster.** The scene now reaches the viewport as bytes instead of a long JSON text, on the
  desktop app, the dev bridge and the browser build, so the page reads it with no parsing: half the size, and a
  150,000-face model draws its first frame in about half the time. (#332)
- **No freeze on huge nested SketchUp models.** A model whose nested components multiply past what can be drawn (the
  one in #296 expands to 8 million entities) is refused when it opens, in a few milliseconds, with a message that
  names the component that multiplies. Engine commands also run off the window's thread, so the window keeps
  answering during long work. A public benchmark of big models, `tools/bench/big-models.mjs`, measures each stage
  from opening to the first frame (docs/dev/big-models-benchmark.md). (#296, #35)
- **A component placed many times is drawn as instances, and far copies are simplified.** A site with 10,000 trees used to
  be sent to the viewport, and drawn, as one big list of triangles; now the tree is sent once with a position for each
  copy, and the viewport draws every copy in one go (GPU instancing). Copies a long way off are drawn as a plain box of
  their size, and without their lines; copies out of view are not drawn. Clicking, hovering, selecting, tags, hiding and
  moving work as before. A component with fewer than 8 copies, a mirrored copy, a Dynamic Component, a hidden
  copy, and X-ray, Color by tag, the physically based and Live styles, sketchy lines, back edges and Hide Rest of Model
  still draw every triangle (so they cost what they did). To turn the simplifying off, set `sketchcraft.labs.noLod` to
  `"1"` in the console's localStorage; to draw every copy as plain triangles, `sketchcraft.labs.noInstancing`. The
  numbers are in docs/dev/big-models-benchmark.md. (#33)
- **Trace a GIF, Shelf unit and Stud wall are now free downloads** from trysketchcraft.com/plugins/ instead of coming
  inside the app, which keeps Cut list and Map region built in. The new **Get more plugins…** button in **File ›
  Plugins**, in **Manage plugins…** and in the command palette (Shift+S) opens that page in your browser; download a
  plugin, then **Manage plugins… › Install from file…**. Anyone updating from 0.3.14 sees a one-time note about it. A
  downloaded plugin can now include a sample file of its own, so Trace a GIF's **Use the sample** (the dancing bird)
  works once it is installed, and its Learn lesson starts with getting it. A plugin's `plugin.json` can say the
  least SketchCraft it needs (`"requires": "0.3.15"`); an older app refuses it and says why. Plugin authors: see
  docs/PLUGINS.md. Every future plugin will be a download.

### Fixed
- **Right-click menus on Windows.** On Windows the context menu opened and closed again in the same instant, because
  Windows sends its right-click event after the button comes up, which landed on the menu just opened and closed it.
  The menu now ignores that event for the same click. Thanks to machineabuse for the report. (#459)
- **No text on a Linux with no fonts.** On a bare Linux (a proot container on a tablet, a minimal Debian) every menu,
  button and label drew blank, because the interface used only system fonts and there were none. Inter, already shipped
  for the Layout paper, is now the last font in every stack, so it is used only when no system font is found and nothing
  changes anywhere else. Thanks to batoceragaming for the report. (#442)
- **Faces with holes export without T-junctions.** A face with two or more holes could be cut so that a triangle edge ran
  across the gap between the holes with the holes' corners sitting on it, leaving the OBJ, glTF and other meshes not
  watertight along that line. Every vertex of a face is now an endpoint of the triangle edges it lies on (the same
  goes for points on a straight run of the outline), so hole sides are real edges. Thanks to pietervanstee. (#430)
- **SketchUp import: glass, gravel and siding.** SketchUp paints a face on its front and on its back; the importer
  read only the front. A face painted only on its back (the shed's gravel ground) now wears that, and one painted both
  ways (siding outside, plywood inside) wears the side that faces away from the middle of its part, so walls no longer
  swap their textures. Materials SketchUp makes see-through (window glass, tinted roof lights) keep their opacity.
  (#345, #347)
- **Android: Save, Save As and exports write where you choose.** The file picker offers every folder the system file
  manager does (it was stuck on Downloads), and the model, images, PDF, OBJ, STL, GLB, DXF and the other exports are
  written there. (#418)

### Security
- **Hardening for 0.3.15.**
  - A model whose faces would draw as far more triangles than the scene can hold (a face with many corners and no
    edges, placed many times in nested components) is refused when it opens, imports or is placed, with a message,
    instead of using up memory. The lists the engine builds of every placed face and edge have a size budget too.
  - Faces with thousands of points along straight runs triangulate and export quickly, and many of them in one model
    stay quick. A face of more than 100,000 corners is refused on open and import.
  - Pictures over the size limit are removed from components nested at any depth, not just the first two levels.
  - OBJ import by path is limited to 256 MB, reads a block of lines at a time, and refuses one oversize face line
    before storing it.
  - GLB, FBX, OBJ, STL, DAE and the other exports and Live link write to a new, uniquely named temporary file and rename
    it into place. A link or file left at the old temporary name is ignored, and a link left at the destination is
    replaced, never written through.
  - The page checks what the engine sends before using it: the scene's columns must agree, a scene change must have a
    sensible number of whole, in-range operations, and instanced components must have one transform per copy and a
    bounded number of copies. Anything that does not add up falls back to fetching the whole scene.
  - On Android, cleaning up after a save removes only a folder that was staged for it, and at most 16 exports can wait
    at once. Those commands are now in the Android app only.
  - A plugin id shown in a "no plugin" message is cut to 40 characters.

## [0.3.14] - 2026-12-01

No extension tax: what used to need a paid extension is built in. Round corners, bend and taper, thicken, loft,
railings and profile sweeps, a live real-time render, a GIF tracer, painting in TextureCraft, and panels for the
Previz, Arch and Layout tabs.

### Added
- **Round corner.** **Tools › Round corner…** or the Shape strip: fillet or chamfer outside and inside edges, and
  round the corners where three edges meet, with a radius and a segment count. Too big a radius is cut back to what
  the faces allow, with a message. Solids stay closed, one Undo. Agents use `round_corner`. (#26)
- **Loft.** **Tools › Loft…**: a surface through two or more profiles (faces, groups, curves or edges), optionally
  along rails: a vase from circles, a boat hull from sections, a round-to-square duct. Closed profiles with caps make
  a solid, open ones a sheet. A loft keeps its profiles and settings: change them in Entity Info › Edit loft….
  Agents use `loft`. (#27)
- **Thicken and Joint Push/Pull.** **Tools › Thicken…** turns a surface (a curved roof shell, a dome patch) into a
  solid of one thickness, on one side or both. **Option/Alt + Push/Pull** with several faces picked pushes them along
  their joined normals, so the seams stay joined. A thickness the curve can't take is refused with the largest that
  works. Agents use `thicken` and `joint_pushpull`. (#28)
- **Bend, taper and twist.** **Tools › Bend / Taper / Twist…**: bend a bench along an arc (or one you drew), taper a
  column, twist a bar, with a live preview. Add segments first so a plain box bends smoothly. Solids stay solid; a
  shape that would cut through itself is refused. Agents use `deform`. (#29)
- **Railings and profile sweeps that keep their settings.** **Tools › Railing** (posts, balusters, a swept top rail
  and an optional bottom rail, along straight, cornered, closed or sloping paths) and **Tools › Profile sweep** (a
  handrail, gutter or trim profile, or one you drew, along picked edges). Stairs can carry a railing on either side.
  Change a stair's rise or a railing's spacing in Entity Info and it rebuilds in place; Cut list counts every post
  and baluster. Agents use `railing` and `profile_sweep`. (#30)
- **Live render.** **View › Live render**, or **Live** on the view bar: a real-time, Enscape-style picture of the
  model with lit materials, glass, glow, a physical sky and the real sun for the model's location, date and time,
  soft shadows, ambient occlusion and bloom. It sharpens while the camera rests (Draft, Good, Best), stays smooth on
  big models, and is never saved into the model or its style. Walk through it, take a screenshot, or open the Render
  window from it. In the Previz tab its controls sit in the Previz panel. (#297)
- **Trace a GIF.** **Plugins › Trace a GIF…** (built in) turns each frame of an animated GIF into a see-through,
  locked board. A flipbook bar steps through the frames, with onion skin, Play at the GIF's own timing, boards on
  and off, and Copy frame → next; what you draw goes in that frame's own group. **File › Export › Flipbook…** makes
  your tracing a GIF or an MP4. Saved in the model with no format change. **Use the sample** loads a dancing bird
  to practise on, and Learn has a lesson and a demo for it. (#361)
- **Paint in TextureCraft.** **Tools › Paint in TextureCraft…** (desktop, when TextureCraft is installed) sends the
  picked part to TextureCraft and brings the painted textures back as one Undo: the colour map becomes the
  material's picture, and roughness and metalness its Finish. (#395)
- **Previz, Arch and Layout tabs get their own panels.** Previz: cameras, sun and shadows, render, animation,
  environments and Live render. Arch: a Floors list (click for that floor's plan), wall, door, window and room
  settings, dimensions and notes, line weights and hatches. Layout: the page inspector split into Page, Title block,
  Blueprint look and Views, plus line styles. Customize workspace can still put anything back. (#353)
- **Mouse and trackpad settings.** **View › Scroll wheel › Customize…**: choose what scrolling, Shift and Ctrl/⌘
  scrolling, pinch and the middle and right buttons do, with SketchCraft, SketchUp, Blender and CreaBIM-like
  presets, zoom speed, invert and zoom toward the cursor. Two-finger scroll can now zoom, as in SketchUp. Thanks to
  batoceragaming for the request. (#402)
- **Plugins can offer a sample file.** A built-in plugin's `ctx.pickFile({ sample })` adds a **Use the sample**
  button that loads a file shipped with the app (docs/PLUGINS.md).

### Changed
- **The Vertical layout uses the window's height.** The tool strip runs down the whole left side in two tighter
  columns, and the view bar moves to the bottom of the model, leaving the top clear. Thanks to Optogram for the
  mockup. (#338)
- **Render with Blender finds Blender on Windows.** It looks in Steam, Microsoft Store and registry installs, and in
  Flatpak and `~/.local/bin` on Linux. **Locate Blender…** in the Render window takes the program or its folder and
  remembers it. A Blender that's found but won't start shows its real error. (#397)

### Fixed
- Toasts no longer hide behind toolbars and panels; error toasts stay long enough to read and close on a click.
  (#397)
- Drawing on a see-through picture (a GIF board or a reference image) lands on the picture, not on the ground behind
  it, and snaps no longer pull points off it. (#361)
- Round corner's "which side is inside the face" test now works for L-shaped faces and faces with holes. (#26)

### Security
- **Hardening for 0.3.14.**
  - Round corner on a model far from the origin no longer crashes the engine; it works near the edges it rounds.
  - Round corner works out how big a job is before starting and refuses one that would use gigabytes of memory, in a
    fraction of a second, with a message. Everyday rounds (boxes, L-shapes, cylinders) are unaffected.
  - Railings and stairs with many posts and balusters build in a fraction of a second instead of several seconds,
    and twisting a big sheet with Bend / Taper / Twist went from seconds to well under one.
  - Paint in TextureCraft always writes a fresh model file: a link left at that name is replaced, never written
    through.
  - Locate Blender checks the program you pick with a time limit, and remembers it only when it really is Blender.
    A "no Blender here" message shows a short, one-line path.
  - Playing a flipbook adds no Undo steps, however long it plays, and Pause then Play right away is safe.
  - Flipbook export hands each frame to the GIF or MP4 as it is rendered instead of holding them all, and keeps to
    its time limit frame by frame.
  - Pictures on faces are kept within the graphics card's limits and a memory budget: very large ones are drawn
    smaller, and a model with a great many big pictures shows the extra ones smaller or in their plain colour instead
    of running the page out of memory.
  - Loft counts the triangles a bent face can become toward its size limit.
  - Plugins can use Railing and Profile sweep with a list of points as the path; a path is still never a file for
    any other plugin command.

## [0.3.13] - 2026-11-30

The Modeler: mesh tools (select loops and rings, Insert Loop, Inset, Knife, merge and dissolve), Four Views,
workspace tabs with panels for their job (Model, Design), one-click Blender renders, and plugins that can take a
file or download from the sites they name, starting with Map region.

### Added
- **Map region plugin: a real place from OpenStreetMap.** **Plugins › Map region…**: drag a map so the square sits over
  the place you want (or paste coordinates, decimal or 37.7749° N, 122.4194° W), size it from 50 m to 1 km, pick what
  to bring in, and get buildings at their heights (OpenStreetMap's height, else floors × 3 m, else a guess) with
  courtyards cut out, roads and paths as strips by type, and water and green areas, each on its own tag. With a
  location from **Model › Add location** it sits on that terrain, lined up with its map. Downloads from
  overpass-api.de only (waiting up to two minutes for a busy city centre, retrying once when it's busy), cached for a
  month. Buildings mapped in parts (a tower on a podium, setbacks) stand at each part's own height. Map data ©
  OpenStreetMap contributors. (#362)
- **Plugin forms can show a map, section headings and hints.** A `region` field (the map picker above), a `section`
  heading over a field, a field's hint under it, and check boxes side by side. New engine command `polygons` (many
  faces in one command), and `info` says where the model is (`location`).
- **Plugins can take a file you pick, and download from sites they name.** A plugin's form can have a **file** field
  (or call `ctx.pickFile`): your own click opens the chooser, and the plugin gets that file's contents only, never a
  path. A plugin that lists hosts under `"network"` in its plugin.json can download from those (`ctx.fetch`) and
  nothing else: SketchCraft does the download and checks the plugin's installed plugin.json (https only, no
  redirects, 32 MB a reply), installing shows the hosts and what a new version adds, and **Manage plugins…** has a
  network switch per plugin. Also `ctx.progress` for long runs. The groundwork for the Map region plugin. (#360)
- **Dresser example.** A rustic pine chest of seven drawers, modeled from photos of a real piece, in **Starters and
  examples**: every board a named part (103 of them), grouped as the Case and seven Drawers, so a drawer pulls out as
  one and the cut plan, cutting diagrams and part labels come straight from it. Its pine is a photo of the real wood.
  Loaded when you pick it. Built by `examples/dresser_build.mjs`.
- **The Model tab is a modeler's screen.** No navigation panel on the left by default, so the model gets the room
  (Customize workspace brings it back). With something picked, the right panel shows its **Transform**: position and
  size along X, Y and Z (type a value and Enter to move or stretch it), turn by degrees, flip along an axis, and SubD
  smoothness for a SubD object. Below are the modeling actions and the **Layers** (tags); paint and textures are
  folded away. The other tabs keep their panels for now. (#353)
- **The Design tab is a materials studio.** The **Library** opens on the left (components, prebuilt parts, and now
  the model's own **textures**: click one to paint the picked faces, or to pick up the Paint Bucket with it). The
  right panel gives the room to **Fill**, **Finish** and **Textures**, then **Placing the texture** (Position,
  Project, New paint texture) and **UVs** (the UV editor, Export texture, a checker on unwrapped faces), with or
  without something picked. Arrange actions and the model's settings are folded away. The paint tools lead its tool
  bar. The **Shape** strip (solids, bevel and round) moves to the Model tab, where modeling lives. Learn: **"The
  Design tab: materials and assets"**. (#353)
- **Learn: six new demos**: Four Views, a chess board, your own texture, a roulette wheel, Insert Loop, and the
  Design tab.
- **SketchCraft in a browser tab.** The engine also builds as WebAssembly and runs in a web worker, so the website's
  **Try it** page is the real app with no install (no files from your computer beyond what you open, no plugins'
  downloads, no Blender).
- **Learn: "Copies that line up: a chess board"**, a lesson on components and Move copies with x3, which also
  says to build a part beside the model (a part drawn on another surface joins it). (#351)
- **Car model example.** A four-door sedan made of SubD panels (hood, fenders, bumpers, A/B/C-pillars, front and rear
  doors, roof, trunk, glass, lights, wheels) with real shut lines between them, in **Starters and examples**. Open a
  panel to reshape its cage. It loads when you pick it, so it doesn't slow the app's start.
- **Four views.** **View › Four views**, or **4 Views** on the view bar: Top, Perspective, Front and Right side by
  side, as in Maya or Blender. Click a pane to work in it (it's outlined); a line started in Top can still be
  finished in Front. Top, Front and Right pan and zoom but don't orbit; each pane keeps its own
  camera, Zoom Extents and the standard views work on the active pane (press Front in the Top pane and it's the Front
  pane, Iso and it orbits in perspective), each pane is named for what it shows, and turning it off leaves the active
  pane filling the view. Remembered for next time.
- **Select edge loops and rings, grow and shrink the selection.** With Select, **Option/Alt+click** an edge to add its
  edge loop (round a cylinder's rim, along a row of a grid, the four top edges of a box) and **Option/Alt+Shift+click**
  to add its ring (the edges across a strip of quads). **Edit › Grow selection** (⌘= / Ctrl+=) and **Shrink
  selection** (⌘- / Ctrl+-) take a step of neighbours. Agents use `select_loop`, `select_ring` and `select_grow`.
  (#312)
- **Insert Loop on ordinary geometry.** **Tools › Insert Loop**: hover an edge to see the loop it would cut across
  its strip of four-sided faces, click to cut it. Type a count first (`3`) for that many evenly spaced loops, or a
  fraction (`0.25`) for one loop that far along. Round a pushed cylinder, along the sides of a box, across a grid;
  closed solids stay closed, paint follows the split faces, and Undo is one step. Agents use `insert_loop`. (#313)
- **Inset.** **Tools › Inset**: click a face, move in and click, or type a distance (`0.1`), or a distance and a depth
  (`0.1, -0.05`) to inset and sink it in one step: panels, window frames, buttons, recesses. Click one of several
  picked faces to inset them as one region (no wall between neighbours); hold Option/Alt at that click to inset each
  on its own. Solids stay closed and paint carries to the border. Agents use `inset`. (#314)
- **Push/Pull several faces at once.** Pick faces (a loop, a ring, every other side of a cylinder), then Push/Pull one
  of them: they all go, as one block along their average normal with walls only round its outline; hold Shift at
  that click to push each along its own normal. Typed distances work as for one face. Agents use `extrude_faces`.
  (#315)
- **Tools › Mesh: merge, merge by distance, collapse, dissolve.** Merge the picked points (or the ends of picked edges)
  at their centre; merge every point within 0.1 mm of another (for messy SketchUp, OBJ and FBX imports); collapse an
  edge to a point; dissolve edges so the flat faces either side become one. Faces that end up with no area are removed
  and bent ones are folded flat. Agents use `merge_vertices`, `merge_by_distance`, `collapse_edge` and `dissolve`.
  (#316)
- **Knife.** **Tools › Knife**: click points across faces (they snap to corners, midpoints and edges), Enter cuts.
  A cut runs straight across each face and on over the edge into the next. **Shift+Enter** cuts through, splitting
  every face behind along the view as well. Backspace takes the last point back, Esc cancels. Solids stay closed.
  Agents use `knife`. (#317)
- **Follow Me is easier to find and use.** It's named **Follow Me: sweep (extrude) a profile along a path**, so
  searching for "sweep" or "extrude" finds it. With nothing picked, click the profile first and then the path: a line,
  arc or curve that needn't touch the profile (a loose line takes every line joined to it). The profile moves to the
  path's start, square to it, so a circle drawn anywhere and a 3D polyline make a clean closed pipe. Selecting the
  path first still works, as in SketchUp. Agents use `follow_me` with `align: true`. (#319)
- **Render with Blender.** File › Render… has a **Render with Blender** button: the same view, size, quality and sun,
  rendered by Blender's Cycles in the background (on the graphics card when there is one), with progress, Stop and
  Save PNG. SketchCraft finds Blender in the usual places (or `SKETCHCRAFT_BLENDER`); without it, the button says where
  to get it. The script Blender runs, `blender_render.py`, ships with the app and is short and commented. Glass and
  glowing materials now export to .glb as glass and lights, so they read right in Blender and other glTF viewers.
  (#318)
- **File › Render with Blender…** opens the Render window and starts Blender's render of the current view right away
  (the same as its Render with Blender button). (#318)
- **Side panels can be resized.** Drag a side panel's inner edge (the Outliner, the Entity Info side, the Vertical
  layout's sidebar, the Classic tray) to make it wider or narrower; the arrow keys do it too when the edge has focus,
  and a double-click puts it back. The width is kept between sessions, from 180 px up to half the window. (#338)
- **The tool bar can be made taller.** Along the bottom or the top, drag the small handle on the bar's edge for a
  second (or third) row of tools, so fewer of them are under "more"; a double-click shows every tool, and again goes
  back to one row. The rows are kept between sessions. (#338)
- **The paint color sits beside the Paint Bucket** in the tool bar, in every layout, so the tool and the color it
  paints with are together. (#338)

### Changed
- **SketchCraft opens with Select**, as SketchUp does: a stray click picks something instead of starting a rectangle.
- **Panels have no colored stripe down their left edge**: the accent shows where it means something (the active
  tab, the picked tool), not on every panel.
- **Plugins are quicker on big jobs.** The model on screen follows a plugin's work without being reloaded after every
  one of its commands, and a plugin run that's cut off inside a group leaves you outside it.

### Fixed
- **Push/Pull from straight above**: a typed distance goes toward you (up for a face on the ground) every time;
  seen square on, a tiny mouse wobble had sent it into the face half the time. (#350)
- **Insert Loop**: a count typed first is used by the next click without Enter, as the tool's hint says. (#352)
- **SketchUp files open on SketchUp's view.** File › Open of a .skp starts from the camera SketchUp saved with it
  (where it stood, where it looked, its field of view), so a model looks as it did in SketchUp; File › Import keeps
  your view. (#343)
- **SketchUp pictures sit where SketchUp puts them.** A face's texture placement was read the wrong way round, so the
  picture sat shifted: on the Rustic Pine Bed a pine picture's white tile edge ran down the posts and across the
  planks. Read the right way, each board sits inside its tile as in SketchUp. (#343)
- **SketchUp's "cut opening" components cut their face.** A component shaped like a hole (a bench dog hole, a socket)
  glued to a face shows the face with its outline cut out, as in SketchUp, so the hole can be seen into; before, the
  face's wood covered it. (#344)
- **Submenus show again in the desktop app.** In 0.3.12 the View menu grew taller than a laptop-height window, so it
  scrolls, and the Mac app's web view (WebKit, as in Safari) didn't draw a submenu opened from a scrolled menu. Every
  View submenu stayed invisible, so **View › Language** couldn't be changed, nor Workspaces, Face style, Background,
  Toolbar layout or Scroll wheel. Submenus are now drawn on their own, outside the menu they open from.
- **Zoom Extents shows loose lines too.** A line with no face near it (a path for Follow Me, a sketch) could end up
  off-screen after Zoom Extents, which only looked at faces. Lines now count, for the whole model and for a selection.

- **Sections keep parts cut through their corners.** A section plane running exactly through a part's corners (any
  plane through the middle of a round rod or hole) left that part out of the fill and the SVG; moving the plane a
  hair brought it back. Section planes, the Section tool and sheet section views all had it. Thanks to telcopro for
  the exact repro. (#375)
- **Far-away renders no longer show edges behind a face.** File › Render's edges let through lines a few millimeters
  behind a face, more the further away the camera was (a blind hole's bottom showed as a dash from 6 m). Thanks to
  telcopro for tracking it down. (#376)

- **Double-clicking a .sketchcraft file opens that file.** Opening a file from Explorer or Finder showed the last
  model opened instead, while the title could show the new file's name, so a save could land on the wrong file. Now
  the double-clicked file opens exactly as File › Open does, and a second file double-clicked while SketchCraft is
  open goes to the window already open. .sketchcraft files are also registered with the app when it's installed.
  Thanks to bigstation17 for the careful report. (#377)

- **SketchCraft opens on macOS 12.** On a Mac whose Safari is older than 16.4 (as macOS 12 Monterey can be), the
  window stayed white: one pattern for reading typed lengths used something that older web view can't read, and
  that stopped the whole app from loading. It's written another way now, and the app is built for that web view. Thanks to
  Adam Foizen for the report.

### Security
- **Hardening for 0.3.13.**
  - A plugin's download is fetched whole (up to its size limit) or not at all: a bigger answer was cut off and kept,
    which broke Map region on large areas. Redirects, empty answers and errors are never kept.
  - A plugin's download address is fetched exactly as written: one download can't turn into many requests.
  - A download from a site that never answers, or goes quiet, gives up after a minute, and all of a plugin run's
    downloads share three minutes. A **Stop** bar shows while a plugin runs.
  - Everything a plugin run changes is one Undo step, however it mixes commands, downloads and tool events.
  - A plugin run that ends inside a group or component it opened (or deleted) leaves you where you were.
  - Installing a plugin shows the full names of the sites it downloads from, and a site name can't be stretched to
    hide another. A plugin can't name a whole shared domain (such as every site under a hosting service) or a name
    that isn't on the public internet.
  - A plugin may open one form at a time, at most 20 per run, and stops after five cancels in a row. Map tiles for a
    downloaded plugin's map load only when you click **Show the map**.
  - Map region keeps to sane heights and sizes whatever the map data says, and cleans every name it makes.
  - Typing a long run of spaces into a length or a place no longer slows the app down.
  - File names in the Library, the Outliner and Entity Info are cleaned and kept to a readable width.
  - Plugin and map download caches are pruned: nothing older than 30 days, and no more than 500 MB.
  - The Blender render's working folder is private to you, with a name that can't be guessed, and Blender's output
    is read a line at a time with a limit.
  - Dissolve, Knife and Grow selection keep to an agent's time limit.
  - Big models: Inset and Push/Pull of thousands of faces, Insert Loop across long strips, Dissolve of many edges,
    Knife points, Merge of a huge selection, Map region's many footprints and SketchUp "cut opening" components on
    big groups went from seconds or minutes to well under a second.
  - Opening a double-clicked file in the window already open only takes a request from SketchCraft itself on the same
    computer: it proves who it is without sending its secret, only a real .sketchcraft file is accepted, and a flood of
    other connections can't block it. Each document has its own hand-off, and an update's restart never hands its file
    to the copy that's closing.
  - A section through a face with very many corners on the plane, and the ground grid of a model with a point very far
    away, no longer take minutes.

## [0.3.12] - 2026-11-28

### Added
- **Japanese, and every window in your language.** About 45 windows (Layout, render and timeline, Entity Info,
  Materials, Outliner, Learn, the import report and more) showed English whatever the language; they now follow it in
  every language. **日本語** is in the Language menu. All of the new text is machine translated. (#324)
- **View › Scroll wheel: Auto, Mouse or Trackpad.** Auto now tells a slow mouse wheel from a trackpad swipe (a slow
  notch used to orbit); Mouse makes every scroll zoom, Trackpad every swipe orbit. In all languages. (#232)
- **Tools › Solid Tools.** Outer Shell, Union, Intersect, Subtract, Trim and Split, as in SketchUp: with two solids
  picked it runs on them; otherwise click one solid (the one that cuts, for Subtract and Trim), then the other.
- **More SketchUp habits.** Push/Pull with Option/Ctrl (held or tapped) keeps the starting face and pulls a new one out.
  Move and Line take `[x,y,z]` (go to that point) and `<x,y,z>` (go by that much). A rotated copy followed by `x5`
  makes five copies round the centre, `/5` fills the angle. The Eraser erases everything you drag it over, in one
  undo step. Double-clicking the scroll wheel centres the view on that spot. A click on an edge with Dimension
  measures the whole edge. Saved scenes show as tabs on the view bar in every toolbar layout.
- **SketchUp tags come across** with SketchUp's visibility, on groups and components; faces drawn on a tag come in a
  group that carries it. SketchUp text labels are placed, with their leader to the point they mark.
- **Axes on groups and components.** A group or component keeps its own drawing axes. Open it and the Axes tool
  moves its axes, not the model's; drawing, inference and the axis lines use them until you close it. Right-click a
  face and pick **Align axes to this face** to draw straight onto a sloped roof. **Reset axes** on a group or component
  puts them back. Its axes move, turn and copy with it, and a component's are shared by all its copies. Agents use
  `set_axes` with an `id`, and `align_axes`. (#266)

### Changed
- **Tools feel like SketchUp's.** A tap of Option/Ctrl during Move or Rotate turns copying on and off. Esc in the
  Value box also cancels what you were doing. The arrow-key axis locks work before the first click. Make Component
  leaves the new component selected. Inside a group, Esc clears the pick before it closes the group. A typed
  Push/Pull or Offset goes the way you dragged (pushing a window into a wall and typing its thickness now makes a
  hole), and toward you when you didn't drag. Paste puts the copy on the cursor: one click sets it down. `*5` works
  like `x5`.
- **Orbiting out of a floor plan takes its cut away.** Plan cuts the model 1.22 m up and looks down; orbiting back
  into 3D now removes that cut (a note says so, and Undo brings it back), and the views bar says **Floor plan cut at**
  and **Floor plan ✕**. A section you made yourself stays. (#305)
- **SketchUp groups come across as groups.** Groups, and components that only hold other parts, become SketchCraft
  groups nested as in the file, so every part can be opened and edited. (#201)
- **Clearer messages for models too big to open.** A model whose components multiply past what SketchCraft can draw
  is refused with the components that make it so, how many copies each has, and what to do. A texture left out of a
  SketchUp import now says why: missing from the file, too big, damaged, or over the file's picture budget. (#296)

### Fixed
- **Stuck in Layout.** In the Web and Desktop toolbar layouts, Layout's paper covered the top bar, the menus or the
  workspace switch, so there was no way back to the model. (#306)
- **SketchUp textures sit where SketchUp puts them.** Each face's own texture placement is read, so wood grain runs
  along the boards and turned or moved copies keep it (it was a quarter turn off on level faces and shifted on
  copies). Paint on a whole group or component reaches the faces inside it. TIFF, BMP and GIF pictures load.
  (#188, #200, #201)
- **SketchUp 2017 models in one piece.** Many of a 2017 model's components were read as if they were the model itself,
  so they piled up at the origin and parts were placed from the wrong component; dimension ends inside components
  landed beside the model. Components a file keeps but doesn't use are left out. (#187)
- **Copying a face picked with a double-click** (the face and its edges) failed to paste or copy; Move could not pick a
  group or component up by its corner.
- **Doors and windows at a wall's corner.** A door or window placed past the end of a wall face, at a corner of a
  closed wall (inside or outside), used to be refused. It now slides along to where both faces of the wall are, clear
  of the corner. At the free end of a wall it can still go right to the end.
- **The solid safety net checks each solid on its own.** A cut that opened an ungrouped solid said ok if there was
  any open face anywhere else in the loose geometry (a stray rectangle, an imported plan). Each connected solid is now
  checked by itself, so that cut is refused and the model is put back.

### Security
- **Hardening for 0.3.12.**
  - A SketchUp import unfolds at most 20,000 groups and makes at most 200,000 groups and placements; the rest is left
    out and the import report says how many. A file whose components contain themselves is refused, and an import
    keeps to its time limit throughout.
  - An import makes at most 300,000 faces in groups and painted copies of components; past that, groups come across
    as components and a component keeps one copy whatever it is painted.
  - Importing big SketchUp models no longer slows down as they grow: 20,000 faces take well under a second.
  - Explaining why a model is too big to open no longer takes minutes on a model with many placements.
  - A turned array (`x5` after a turned copy) is one step in the engine and one undo step, at most 360 copies, held
    to the same size limits as a straight array.
  - Repeating or retyping your last step (`x5`, a typed length) undoes only that step: the engine checks the model
    hasn't changed since (`undo` takes `if_rev`), so an agent's, a plugin's or another program's work is never undone
    in its place.
  - Names and words from files, plugins or people are put into translated sentences exactly as they are; `$&` and
    the like in a name no longer change the sentence around it.
  - Text labels from a file are cleaned of control, direction and format characters and kept to a readable width,
    with the whole text in their tip.
  - A command made of several steps always closes its undo step, even when one of the steps fails, so Undo and saving
    can't be left off.
  - Erasing by dragging does the same work per edge however many edges it has already marked.
  - The closed-solid check on push/pull and cuts keeps to the command's time limit.

## [0.3.11] - 2026-11-26

### Added
- **A welcome screen.** When SketchCraft starts it offers a new model in a look and its units (Simple, Architectural
  or Visualization, each in metric or feet and inches), the starter models and examples, Open file, and the models you
  opened or saved lately. Learn is one click away. **Help › Welcome…** brings it back; a switch turns it off at start.
- **Door and Window tools.** In the **Arch** tab, pick **Door** or **Window**, hover the side of a wall to see where it
  goes, and click: it's centred where you clicked, a door on the floor and a window at its sill, cut through the
  wall and marked as an IFC door or window. Width, height and sill are in the card over the view. In a wall made with
  the Wall tool, select a placed one to change its size or sill in **Entity Info**. Agents use `opening`,
  `opening_info` and `opening_edit`. (#264)
- **Walls, stairs, roofs and columns keep their settings.** Select one you placed and change its thickness, height,
  rise, pitch or roof type in **Entity Info**: it's remade in place, with its doors and windows cut again. A wall
  you've edited by hand asks before your edits are replaced. While the Wall, Stairs, Roof, Column or Room tool is in
  use, its settings now show in a small card over the view instead of only below the library. Agents use `part_info`
  and `rebuild`. (#263)
- **Two themes for people coming from SketchUp.** **Themes › Harbor** has a Web layout: floating cards along the top,
  a one-column tool rail, and panel tiles on the right that slide out. **Harbor Desktop** has a docked tool bar, document
  tabs, a strip of saved views, the tray on the right and a status bar (in the desktop app on macOS its menus are in the
  Mac menu bar). Daylight and Studio grey backdrops come with them. The other layouts are unchanged.
- **Classic Color icons and a tray.** **Themes › Classic Color** draws every tool with an original colour icon, and the
  Classic layout can show a right-hand tray of collapsible panels: Entity Info, Materials, Components, Styles,
  Environments, Tags, Scenes and the Outliner. Turn the tray on under the Classic layout. (#228)
- **Orbit around the spot under the cursor.** Orbiting (the Orbit tool, the middle button, Space and drag, a trackpad
  or touch) now turns around the surface point where it starts, not the middle of the view; empty sky still turns
  around the middle. (#224)
- **See and bring back what you've hidden.** **View › Hidden geometry** (Shift+H) draws hidden things as faint dashed
  lines, and **Edit › Unhide all** has a key, Ctrl+Shift+H (⌘⇧H on a Mac). (#225)
- **Right-click on empty space.** Right-clicking the empty view opens a menu: Select all, Paste, Paste in place, Zoom
  extents, Unhide all, the camera views and projection, and the X-ray, Shadows and Edges switches. (#227)
- **Scenes that show only some things.** In **Views**, select the groups or objects a scene is about and click
  **Save showing only the selection**: that scene hides everything else, and things you draw later stay hidden in
  it too, so you no longer hide new work in every scene by hand. Other scenes show everything as before. Agents use
  `save_view` with `only`. (#229)
- **Smooth camera can be turned off.** **Camera › Smooth camera** (on by default) is the glide after an orbit or a
  pan; turn it off and the camera stops the moment you let go of the button. The choice is remembered. (#251)
- **More of SketchUp's Ruby API.** Scripts and extensions can now use `Sketchup::Tool` (mouse and key events, the
  VCB, input points), `UI::HtmlDialog`, observers, timers, Follow Me and textures, and can read the faces and groups
  that are already in the model. Solid Inspector² (the real extension) loads and inspects a group. A table of which
  popular free extensions run, and what each is missing, is in the guide
  ([SketchUp extensions: what runs](docs/guide/12-ruby-extensions.md)). The app does not yet show an extension's
  panel or feed its tool the mouse. The engine's `faces` command can also return each face's corners.
- **3D mouse support.** A 3Dconnexion SpaceMouse orbits, pans and zooms the view in the desktop app (macOS, Windows,
  and Linux, through `spacenavd` when it runs). **Window › 3D mouse…** sets the speed, dead zone, a flip for each axis
  and a lock for rotation or pan; the left button fits everything and the right goes to the iso view. The app reads the
  device directly, with no 3Dconnexion software bundled, and works the same without one. (#58)
- **A report after every SketchUp import.** When a `.skp` import finishes, a **SketchUp import report** opens with
  what came across (faces, components and how many were placed, materials and how many pictures, dimensions) and what
  did not, each with the reason: pictures that could not be read, text labels and screen texts, dimensions that could not
  be placed or will not follow edits, and SketchUp tags (not imported yet). Close it with Esc or **Close**; **Only show
  this when something was left out** keeps it quiet for complete imports. Agents get the same as `report` in the
  `import_skp` result. (#36)

### Changed
- **The standard views are flat.** Top, Front, Right, Back and Left switch to Parallel projection, and orbiting away
  switches back to perspective. Parallel projection you turn on yourself stays on. In Parallel projection the scroll
  wheel zooms toward the cursor, and changing from one standard view to another works again. (#232)
- **Opening a file in a browser.** **File › Open** and **File › Import** show the browser's own file chooser instead of
  asking for a path: `.sketchcraft`, `.skp`, `.fbx`, `.dxf` and `.obj` open from the file you pick. Save As and exports
  ask for a path in the app's own box. The desktop app keeps its system dialogs.
- **The view bar folds on a narrow window.** In the Vertical layout, when the model view is narrower than 960 px, X-ray,
  Edges, Shadows and the other style switches fold behind **⋯** so the bar stays one row. They are in the View and
  Camera menus too. (#226)

### Fixed
- **Undo after a refused change.** When a tool's change was refused, the next Undo did nothing and every Undo after
  it landed one step later than expected. A refused change is no longer an undo step. The Room tool's windows also
  stay under the top of the wall.
- **Cuts never leave a solid open without saying so.** A push/pull, a door or window (from the tools or placed from
  the library into a wall), an opening edit, a rebuilt wall or a Follow Me that would open a gap in a
  closed solid is now refused with a message, and the model stays as it was, instead of replying that all is well
  over a broken surface. Drawing or cutting a shape on a face that earlier lines or cuts had shaped no longer opens a
  seam along one of them, and an offset inside a group stays in that group.
- **Doors and windows keep a wall a closed solid.** A third door at the foot of a wall, or any door in a closed wall, no longer leaves the wall open or with a zero-area face; and a door or window moved, copied or arrayed on top of another no longer corrupts the wall when it is rebuilt (the overlapping one is left out and the reply says so).
- **The Room tool snaps to the rooms already there.** Its corners go onto a room's corners (where its walls meet) or
  line up with them, and otherwise onto the grid; the hint says which. A room drawn in the gap between two rooms
  shares both their walls instead of building a second wall beside each.
- **Ambient occlusion no longer blanks the view.** With Ambient occlusion on (the Architectural style), the model view
  could come up empty, with no model, grid or sky, after the view was set up again (a layout change; always in the dev
  build): the shading was drawn into the old view's canvas.
- **The "+N more tools" button reads when it's lit.** With the active tool inside it, the button was blue on blue; it is
  white on blue like every other active tool.
- **A door leaves the wall solid.** A door, from the Door tool or the library, used to leave a face lying across the
  doorway on the floor, so the wall showed as "Not solid: has open edges". The floor of the doorway is open now.
- **The tool settings card sits beside the tool tip** instead of on top of it.
- **Deleting a line across a face heals it.** Erase the edge between two faces that lie flat together and they
  become one face again, as in SketchUp, instead of both disappearing. Holes left by a shape drawn inside a face fill
  in the same way. An edge on a fold or a corner still takes its faces with it. (#262)
- **Cleaner ambient occlusion.** AO in the Architectural style no longer speckles along profile lines, now works in
  Parallel and the standard views, stays sharp on HiDPI screens, and scales its shading with the zoom, so it reads
  the same on a chair and on a whole building. (#265)
- **Push/Pull through a wall.** A shape drawn on a wall and pushed to the far side now opens a hole right through,
  instead of leaving a face on the far side. A push past the far wall, or within a millimetre of it, stops there. (#255)
- **No black specks or wedges with Profiles on.** The profile outline could show through faces it sat right behind:
  speckles inside open boxes and on the back of single walls, and black wedges on thin panels such as a 2.3 mm back
  panel. (#253, #254)
- **The floor no longer flickers through faces at ground level.** (#253)
- **Shift still snaps.** With the direction locked by Shift, you can still snap to a point on other geometry: the length
  is taken from where that point lines up on the locked direction, as in SketchUp. (#253)
- **Edges and guides win over From Point.** Hovering an edge says "On Edge" again, so the Tape Measure makes a parallel
  guide from it, and the drawing axes count as lines to snap to. (#231)
- **Distances without a leading zero.** Typing `.12` (or `12.`) into the Value box works. (#252)
- **Textures in perspective and in OBJ files.** The plain face under a picture is no longer drawn, so the two can't
  flicker against each other far away (clicking the face still selects it). An OBJ export now fails if a picture can't be
  written, says which pictures it couldn't read, and names its `.mtl` file and pictures folder without spaces. (#222)
- **Guides inside an open component show.**
- **Drawing around a hole, and pushing through at a part's edge.** A rectangle drawn around an opening that already
  goes through now takes that opening with it, instead of leaving two holes on top of each other, and a notch pushed
  through at the edge or corner of a part leaves a closed solid with no thin face across the notch. Cuts side by side
  (a pocket beside a hole, two notches in a row) and a cut around a pocket stay closed solids too, at any size and on
  parts turned off the axes.
- **SketchUp 2017-2020 files import their materials and the pictures on them.** These files came in with every face in
  the default color: their materials were not found at all. Now the names, colors and texture pictures come across
  (and the pictures of 2013-2016 files that share one between materials), each picture at the size SketchUp keeps for
  it. A picture that can't be read is named in the import's message and the material keeps its color. (#17)

### Security
- **Hardening for 0.3.11.**
  - Plugin and extension menus are cut to a fixed number of entries, each a clean one-line label, and a plugin adds at
    most 50 commands.
  - Text from plugins (names, menus, messages, command hints, the install dialog and every toast) is cleaned of control,
    direction and Unicode format characters wherever it is shown, so it can't read as something else.
  - Plugin messages are rate limited everywhere they are shown, and a plugin's result table is bounded.
  - The plugin install dialog checks a plugin's size before reading it.
  - The plugin sandbox closes network and storage on the worker's prototypes as well as on the worker itself, closes the
    old file-system entry points too, and is checked after setup: a plugin whose sandbox still has a name open is not run.
  - Extension file names, in single scripts as well as archives, may not carry control or direction characters or the
    names Windows keeps for devices (`con`, `nul`, `com1`...).
  - Files an agent or a plugin writes are opened without following links, links inside an agent's workspace are refused
    (for agents allowed any path too), and that rule lasts only for the one command.
  - DWG export is written the same safe way as every other export.
  - The SketchCraft AI helper works in an empty folder that only you can use: on a shared `/tmp` it never takes a folder
    or link another user made first, and its agents fall back to modeling only when no private folder can be made.
  - The 3D mouse trusts only a `spacenavd` socket owned by the system or by you, so another user on the computer can't
    steer the camera, and its reads no longer block the app.
  - Colours, finishes and vertex colours read from imported files, IFC files and saved models are brought into range,
    and material numbers are checked before saving.
  - Scene lists count toward a model's size estimates and have limits for agents and plugins.
  - Texture file names written with a model avoid the names Windows keeps for devices.
  - Cutting work keeps its time limit in every loop, so a push/pull's corner repair can't freeze the app.
  - In the browser build a file is checked against a 256 MB limit before it is read into memory.
  - Questions the app asks come one at a time, and closing one answers it, so a plugin or agent can't stack them.
  - Android: the app's data is left out of device backups.

## [0.3.10] - 2026-11-24

### Added
- **Cut plan: cutting diagrams, labels and cost.** **Tools › Cut plan…** (also a button on the Cut list's result) packs
  your parts onto real sheets and boards and shows each sheet drawn to scale with every part numbered, how much is waste,
  and what to buy. Set the saw kerf, the trim, the sheet size, the board lengths you can buy, and a price per sheet, per
  board or per board foot for each material, plus whether it has a grain (so parts are not turned the wrong way). All of
  it is saved with the model. **Export diagrams** writes a PDF (or SVG) with a page per sheet, and **Print labels**
  writes a sheet of part labels with the number, name, size, material, which sheet it is cut from and a grain arrow.
  Agents get `cut_stock`, a read-only `cut_plan`, `export_cut_diagrams` and `export_cut_labels`. (Makers, #24)
- **CNC files and joinery for the Cut plan.** **Cut plan… › CNC files** (the **Export CNC files…** button) saves a
  .zip with one DXF drawing per part, in millimeters and numbered like the cut plan (01-Side-left.dxf...). Each part is
  drawn flat: its edge on layer OUTLINE, holes that go all the way through on INSIDE, and dados and rabbets on layers
  named by depth (POCKET_6.0mm). Choose the cutter's diameter, and tick **Dog-bone corners** to add a round relief at
  every inside corner so a round bit can reach it. **Tools › Joinery** cuts a **Dado**, a **Rabbet** or a **Tenon and
  mortise** between two boards that touch (pick both, say which one is cut, and leave sizes blank for sensible
  defaults); each is one undo step, and the cut list reports the boards' new sizes (a tenon makes its board longer by the
  tenon). Agents get `export_cnc` (one .zip in their workspace), `dado`, `rabbet` and `tenon`. (Makers, #24)
- **An example to open: the Townhouse.** **Library › Examples** has a finished two-storey townhouse with its fixtures,
  to open, walk through and take apart. It takes the place of the model you have open (after asking; that one is kept
  in File › Restore from backup…), opens as Untitled, and File › Save As… keeps a copy. `open` takes a model's
  contents (`data`) as well as a path; it is checked exactly like a file.
- **Curve, Make faces and Flatten to height.** The new **Curve** tool (key **U**, on the Draw menu) draws a smooth curve
  through the points you click: double-click or press Enter to finish, click the first point to close it, and type a
  number to say how many pieces each stretch is cut into. For imported DWG and DXF linework, **Tools › Flatten to
  height…** moves what you picked to one height and joins the points that land together, and **Tools › Make faces**
  closes every closed loop of loose lines with a face, with loops inside loops becoming holes (loops that are not flat
  are skipped and counted). Each is one Undo. Agents get `spline`, `bezier` (cubic curves from handles),
  `make_faces` and `flatten`. (Makers, #25)
- **Print check and 3MF export.** **Tools › Print check…** tells you if a model is ready for a slicer: is it a closed
  solid, are any walls thinner than your limit, which faces overhang and need supports, how big it is in millimetres
  (with a nudge when it looks like the wrong units), and whether it fits your printer. If it is not solid, **Fix model**
  is one click away, and buttons pick the problem faces so you can see them. **File › Export › 3MF** writes a file that
  carries its units, one object per group and component, next to the existing STL. Agents get a read-only
  `print_check` and `export_3mf`. (Makers, #23)
- **Fix model.** **Tools › Fix model** cleans up and makes a messy model solid in one step: it closes holes, turns
  reversed faces back, joins flat faces that were split, and removes repeated faces, faces trapped inside a solid, fins
  on shared edges and stray lines. It works on what you picked, or the whole model, and one Undo takes it all back.
  **Tools › Check model** only tells you what is wrong. Agents get `fix_model` (with a look-first `dry_run`) and
  `check_solid`, each change listed with its ids and where it is. (Makers, #22)
- **Name things in Properties.** Select a group or component and type its name in **Properties › Name**; select loose
  faces and naming them groups them under that name.
- **SketchCraft AI (labs, hidden).** The local AI box is in the app but switched off while the model is trained and
  tested: the AI tab and top-bar button appear only with `localStorage.setItem("sketchcraft.labs.ai", "1")`. It runs a
  model on this machine (loopback only), as an agent limited to modeling commands, one undo step per answer, and keeps a
  debug log of every turn in `AI debug/` beside the model.
- **The cut list knows lumber.** A board whose cross-section is real dimensional lumber shows as **2×4**, **1×6**,
  **4×4** and so on (a 2×4 is 1½" × 3½"; either way round), in the list and in what to buy, and every board line has
  its **board feet**: by the nominal size for dimensional lumber, as lumber yards price it (an 8 ft 2×4 is 5.33), by the
  actual size for anything else, with a total. Sheet goods are left out of both. (Makers, #24)
- **Edit texture in PhotoCraft.** Select faces and choose **Tools › Edit texture in PhotoCraft…**: their picture opens
  in PhotoCraft with the UV layout on top as a guide layer. Paint, add layers, use filters; each time you save there
  (⌘S / Ctrl+S), the picture comes back onto the model, one Undo per save. Faces with only a colour first get a picture
  of their own (unwrapped if needed, their look kept). The file is an OpenRaster `.ora` in a `Textures` folder beside
  the model, so the next edit reopens it with your PhotoCraft layers. Desktop only; needs PhotoCraft (ArtCraft
  Launcher). Adjustment layers, styles and masks have to be merged before saving, since OpenRaster can't hold them.
- **Android tablets (early).** SketchCraft builds for Android: the same engine and interface as on a computer, made
  for tablets in either orientation. One finger draws (tap or drag), two fingers orbit, pinch zooms; the model is
  kept in the app's own folder, and the launcher icon is the beaver. Builds are a debug APK for testing for now;
  phones will get their own touch-first interface later. Building it: docs/dev/android.md. (#125)
- **Linux on arm64.** Releases now include ARM builds for Linux (Raspberry Pi 5, Ampere servers, Snapdragon
  laptops): `SketchCraft_…_aarch64.AppImage`, `…_arm64.deb`, `…-1.aarch64.rpm` and `sketchcraft-cli-linux-arm64.zip`,
  built natively on the same Ubuntu as the x64 build, signed for auto-update, and listed in the checksums and build
  attestations. CI runs the engine tests and builds those installers on arm64 before each release. (#160)
- **Help › About links the website,** [trysketchcraft.com](https://trysketchcraft.com/), above the source code, license and changelog.
- **French, Spanish, German, Portuguese and Simplified Chinese.** **View › Language** now offers **Français**,
  **Español**, **Deutsch**, **Português** (Brazilian) and **简体中文** beside English and Italian, and a new install starts
  in the system's language when there is a catalog for it (Traditional Chinese systems stay in English until there is a
  catalog for them). Chinese contributed by fanhui (#161); the others were asked for in #158, and corrections from
  native speakers are welcome.

### Changed
- **Print check measures every wall.** Print check used to measure wall thickness at only some places on any model
  over a few thousand triangles, so it could not say "Ready to print" for them. It now indexes the model and measures
  every triangle up to 600,000 of them (a 200,000-triangle model takes well under a few seconds); only a model past
  that is sampled, and says so.

### Fixed
- **SketchUp 6 files with guide lines open.** A SketchUp 6 model with a guide line in it (a "Shed" from 2007) failed
  with "this SketchUp file looks damaged": the reader didn't know guide lines and could not read the model's list past
  the first one. It now reads them and goes on (guide lines themselves are not brought in), so the model opens with
  all its parts and dimensions. Thanks to Tim Rowledge for the file. (Refs #200)
- **SketchUp 8 files open with all their components.** A SketchUp 8 model built from components inside components (a
  "Rustic Pine Bed") opened with only a couple of them: the reader expected an ID at the end of each placement that only
  SketchUp 2013 and later write, so it lost every placement after the first in each list. Thanks to Tim Rowledge for
  the file. (Refs #201)
- **SketchUp 2017 files with dimensions open.** A SketchUp 2017 model whose own list starts with a dimension failed
  with "this SketchUp file looks damaged": the reader didn't take a list that starts with a dimension or a text for the
  model's, and lost its way inside it. It also now reads what 2017 files add to a dimension (the components between it
  and the geometry it measures, an end on an edge), section planes, attribute values that are a length or empty, and
  groups holding only lines. Dimensions measured to geometry inside a component are still left out, and counted.
  (Refs #187)
- **SketchUp 7 files with components open, with all their components.** Files saved by SketchUp 7 and earlier failed
  with "this SketchUp file looks damaged" when they placed components, or opened with most of the placed components
  missing. The reader expected an ID at the end of each placement that only later versions write, and a model list
  holding nothing but placed components could run out the reader's budget. Thanks to Tim Rowledge for the file.
  (Refs #188)
- **Soften takes a group.** `soften` with a group softens the edges of every face inside it (nested groups too); it
  used to refuse a group as "not an edge or face".
- **SketchUp files open on Android.** File › Open and File › Import on the phone greyed out `.skp` files (Android
  has no file type for them) and, when one was picked anyway, handed the app a `content://` link it tried to read as an
  OBJ. The phone now picks through the app's own file chooser, which reads the file whatever its type, so `.skp`,
  `.fbx`, `.dxf` and `.obj` files import. Opening `.sketchcraft` files and importing scans or IFC on the phone still
  need a path and say so. (Refs #125)
- **Phones held upright show the model.** The side panels (248 and 272 px) left a 412 px-wide phone no room for
  the 3D view in portrait. On narrow touch screens the view now takes the top of the screen and the panels share the
  space under it. Computers and landscape are unchanged. (Refs #125)
- **Objects and Properties switches on the phone.** In portrait, two switches at the bottom left of the view show
  and hide the panels, so the model can have the whole screen. (Refs #125)
- **Plugins work on macOS and Linux again.** Before running a plugin, SketchCraft checks that the plugin sandbox can't
  reach the network or load outside code. On WebKit (the macOS app and the Linux builds) that check waited for
  violation reports WebKit never sends from inside a worker, so it decided the sandbox was open and turned plugins off
  with a confusing "security policy doesn't block fetch, import, eval" message, though the sandbox was holding. The
  check now judges each probe by whether it was actually blocked, and if plugins ever do have to stay off, the message
  says so plainly and that everything else still works.

### Security
- **WildLeopard review of 0.3.10.**
  - Work limits: curves from plugins and agents are limited by how many edges they make, and a curve that crosses itself
    many times is refused, so a long curve can't freeze the app. Long curves are drawn in one pass.
  - Fix model is much faster on big models: flat areas are joined in one pass and loose lines are cleared in one sweep,
    and a very long list of loose lines is counted instead of listed one by one.
  - Parts, Cut plan, Parts layout, CNC files and Lay out parts are fast on models with thousands of groups, and a Cut
    plan asked of an absurd number of parts says so before it starts.
  - Soften and Edge style ignore repeated ids, Soften coplanar is fast on big flat models, and drawing a polygon or
    pushing and pulling a face with many corners is no longer slowed by the size of the model.
  - Lay out parts: if a plugin or an agent switches the view on, your own next edit switches it off instead of being
    refused.
  - 3MF export cleans part names of characters XML can't hold. Print check no longer calls a big model "ready" when it
    could only check its walls at some places, and says so.
  - Editing a texture in PhotoCraft is safer with project folders from other people: SketchCraft no longer writes through
    links in the Textures folder, and reads back a limited number of layers. PhotoCraft edits are recognised reliably
    after updates: layers you made are kept, with no move to a backup on the first run after an update.
  - The SketchCraft AI box cleans names from the model before the local model reads them, and its debug log has a size
    limit and keeps only recent days.
  - The plugin safety check counts a probe as blocked only when the policy blocked it, not for any error, and a bare
    "load failed" counts only when the window's own policy was seen forbidding that load.
  - PhotoCraft reads its small bookkeeping file with a size limit and without following links. The AI box also drops
    hidden text characters from names and won't append to a debug file that has other links.
  - Updated a dependency (`cookie`) to its fixed release.
  - Android: the app shares less through its file provider.
  - More work limits: CNC files take a limited number of parts and are fast on big models; a curve or line from a plugin
    or an agent that crosses what is already drawn many times is refused (and any long drawing is stopped and put back);
    Print check stays quick on parts stacked in one place and says when it could only check some places; a list of ids
    names each thing once; and placing many components one after another is much faster (the undo list is no longer
    re-measured on every step).
  - Fix model joins a flat grid imported from a DXF into one face every time, and a plugin asking for Lay out parts again
    no longer takes over a view you switched on.
  - A model whose groups loop back on themselves opens safely: the loop is broken and you are told, instead of copying
    the group crashing the app. Grouping the group you are working in is refused, and copying a very deeply nested group
    works. Duplicating thousands of groups at once is fast, and a plugin or agent that asks for too much copying or
    solid work is stopped and put back. Solid tools treat a repeated id as one, a curve that crosses itself many times is
    refused even when other lines are nearby, the undo list keeps less memory for big pictures, and the SketchCraft AI box
    also drops invisible filler characters from names.
  - Groups can be nested up to 256 levels (far more than any real model); a file nested deeper opens with the extra
    levels brought up to the limit and tells you, and the Outliner draws any nesting without trouble. Opening a file
    with very many looping groups is fast, and the notice names the groups it repaired in your language, also for a
    restored backup or an inserted part. Making a component, exploding it and deleting many lines are fast on big models
    and stop cleanly when a plugin or agent takes too long. Selecting a group and a group inside it, then Duplicate,
    copies the outer group once with everything in it. One big solid operation from a plugin or agent is now stopped and
    put back instead of holding gigabytes of memory.
  - Bevel and Round are much faster on shapes with many edges (a 100-sided prism, all edges, takes a fraction of a
    second), and Bevel, Slice and the joinery cuts from a plugin or agent are stopped and put back when they take too
    long or grow too big. A very large model (tens of thousands of groups) reaches the window quickly, and the Outliner
    shows a limited number of rows with a translated "more rows" line (search to reach the rest). Copying a face together
    with its group copies it once, and hidden characters in group names no longer reach notices or replies.
  - Every command an agent or a plugin runs now has a time limit, and is undone if it runs out; a whole call from an agent
    has a limit too, and is undone as a whole if it runs out, so many quick commands can't add up to minutes. Your own
    commands have no limit. Intersect is fast on big models and a sweep (Follow me) too large for the model is refused
    before any of it is built. Text sent to an agent drops hidden characters (the stored names are unchanged), and Flip
    and Bevel are quicker on big models.
  - Intersect works again on many overlapping solids (a stale entry in a cache stopped it).
  - More hardening of those limits: a call that runs out of time can no longer discard what you saved in the app while it ran
    (it is taken back step by step instead, and a backup is kept first); the clock is checked before every command of a
    call, a call holds at most 1,000 commands and a plugin run at most 10,000 and 30 seconds of work, and a call is saved
    once instead of after every command. Reports, IFC export, Reverse, Paint, Move, Make component and Bevel are fast on
    models with thousands of groups, pictures drawn for a plugin or an
    agent are limited, and line breaks no longer get through in names.
  - Saving the model is safer when several programs edit it: every writer takes a lock and checks, right before the file
    is replaced, that nobody else saved first, and a call from an agent that runs out of time is now taken back exactly
    (only what the call changed, never your own saves, however big the call) and tells the agent plainly when part of it
    could not be. After an agent's save the app runs your next step again by itself instead of asking you to repeat it,
    files set aside are private to you, the notice says whose work was set aside, a backup is kept at the start of a long
    agent call, and Vertex colors on thousands of groups is fast.
  - Hardening of that saving: your saved work is never replaced when an agent's work can't be set aside first (the notice
    says so, and the agent is told plainly), a call that runs out of time is taken back even while you save every second or
    two, and you are told when it could not be fully taken back. Files set aside get a new name each time, never follow a
    link, and work with very long model names; backups and copies of unreadable files are private to you; a broken lock
    file is repaired (or you are told once that none can be used); and a file rewritten in place with its old time is
    noticed.

## [0.3.9] - 2026-11-20

### Added
- **A SketchUp-like Classic look, and a right-click that always works.** New models start in a **Classic** style: a light
  blue sky over a grey-green ground, thick dark profiles on outlines, thin dark edges elsewhere, no line weights, off-white
  front faces and blue-grey backs. It is the first entry in **Style > Preset** (the earlier look is **Default**, and every
  other preset is still there); the look you pick is remembered, and a saved scene keeps its own style.
  Right-clicking now opens the context menu even when the mouse jitters, a touchpad two-finger tap raises only a
  context-menu event, or the pointer is captured by the view; a real right-drag still pans. **Shift+F10** and the Menu key
  open it for the current selection. The menu on a selection now always says **Make group** (it used to say
  "Group these (nest them)" for groups).
- **Texture painting.** **Tools > Texture Paint** paints straight onto a model's texture picture. Select faces (or a group),
  make a **New paint texture** (512, 1024 or 2048 pixels, starting from a flat colour or from what the faces look like now;
  if they have no UVs, or UVs that overlap, one click unwraps them first) and drag over the model: the brush reaches every
  part of the picture it touches in 3D, even across the cuts between UV islands, and the picture updates as you drag.
  Size, hardness and opacity are in the panel; **[** and **]** change the size, **Alt** erases back to the base colour,
  **Cmd / Ctrl-click** picks up the colour under the cursor, **Fill** floods the selection. The UV editor has a **Paint**
  mode that paints the flat picture the same way. A stroke is one Undo step. The picture is saved inside the model like any
  texture (older versions open it fine), goes into glTF / GLB and is written beside OBJ, FBX and Collada files;
  **File > Export texture…** saves it as a PNG. Agents use `texture_paint_new`, `texture_paint_stroke`,
  `texture_paint_status` and `texture_pixels`.
- **UV editor: unwrap, pack and edit a model's UVs.** **Tools > UV editor** (or **Window > UV editor**) opens a floating
  2D view of the selected faces with the material's picture under their UVs. Mark seams on edges (**Mark seam** on edges
  you chose in the 3D view or here, or **Auto seams** for every hard edge), press **Unwrap** and the model is cut along
  the seams, each piece flattened without stretching it (and cut further where a surface cannot be flattened whole) and
  all pieces packed into the square. Click an island to select its faces in the 3D view (and the other way round), drag
  islands, points or edges, move / turn / scale with **G / R / S** or the arrow keys, flip and turn 90, **Pin** points and
  unwrap again to keep them where they are, **Pack** again after moving things, **Reset**. The **Checker** toggle shows a
  checker here and on the model so stretching is easy to see. Every edit is one Undo step. Seams show red in the 3D view.
  Seams and UVs are saved in the model (older versions open such a file read-only). Agents use `uv_seam`, `uv_unwrap`,
  `uv_pack`, `uv_set`, `uv_transform` and `uv_info`.
- **Lightmap UVs.** **Lightmap UVs** in the UV editor makes a second UV set with no overlaps, packed into the square, for
  baked light. It is never drawn on the model; glTF / GLB carries it as `TEXCOORD_1` and FBX as a second UV layer
  ("LightmapUV"). Agents use `uv_lightmap`.
- **Vertex painting.** **Tools > Vertex Paint** (or search for it) lays colour straight onto the corners of faces with a
  brush: drag over the model and every corner inside the brush circle moves toward the colour you picked, fading out
  toward the circle's edge. **[** and **]** change the brush size, the panel has Strength and the edge (soft, linear,
  hard) and Fill / Clear for the selection, and **Alt** brushes the colour away. A stroke is one Undo step. The colours
  blend smoothly across each face and multiply with its material, so a plain white face shows the colour as painted;
  **View > Vertex colours** hides them. They are saved in the model (a model that has them opens read-only in older
  versions, so they are not lost) and go into glTF / GLB as vertex colours, into FBX as a colour layer, and into renders.
  Agents use `vertex_paint`, `vertex_paint_clear` and `vertex_colors`.
- **Position Texture: move, rotate, scale and skew a picture on a face.** Right-click a face that has a picture and choose
  **Texture › Position** (or Tools › Position texture…). The whole picture shows see-through over the face with four pins:
  **red** moves it, **green** scales and turns it around the red pin, **blue** stretches or leans its height, **yellow**
  skews it; dragging the picture itself moves it too. The face follows live; **Enter** (or a click on empty space) keeps it
  as one Undo step, **Esc** takes it back. Right-click inside for Flip left/right, Flip up/down, Rotate 90/180/270 and
  Reset. It works on a plain, a painted-through and a projected face alike. Agents use `texture_position`.
- **Painted-through pictures are now marked in the file.** A model with a picture carried across faces by paint-through is
  saved so that older versions open it read-only instead of silently dropping the placement on their next save.
- **Export to FBX.** File > Export > FBX writes a model for Unity, Unreal, Blender and Maya: each group and component is
  its own object, nested as in your model and keeping its name, with normals, texture coordinates, materials and the
  pictures used as textures (saved in a folder beside the file). Metres, Y up. Agents use `export_fbx`.
- **Project texture: planar, box, cylinder and sphere.** Select faces, a group or a component and choose **Tools ›
  Project texture…** (or right-click, or search for it) to lay a picture on them. A small panel shows the result live
  while you pick the shape, the picture, its size and turn, and whether it fits the selection once; Apply keeps it as one
  Undo step. A cylinder wraps once around like a label on a can (caps stay flat), a sphere like a map on a globe, a box
  gives each face the side of the box that fits it. It is saved in the model, shows in renders, and goes into glTF, OBJ
  and Collada. A model that uses it is marked so older versions open it read-only instead of dropping it. Agents can use
  `texture_project`.
- **A texturing test set in the Library.** Six small models made to try textures on: the beaver, dice, a drinks can, a
  globe on a stand, a wooden crate of separate planks, and a soccer ball with 12 pentagons and 20 hexagons. Open the
  Library's **Texturing test set** section and click one to place it at its real size (Italian names included). The
  coming texturing features are built and tested on them.
- **Paint-through: a texture that carries on across faces.** Hold **Ctrl** (**Option** on a Mac) with the Paint Bucket
  to paint every touching face that has the same material, and a texture now runs on across the corners and folds as
  one sheet (same tile size, lined up on each edge) instead of restarting on every face. **Shift** paints every
  face with the same material, and **Ctrl+Shift** every matching face on the whole connected object. One click is one
  undo, the step hint beside the model lists the keys, and agents get the same reach with `scope` on the paint command.
- **The Vertical layout has one sidebar with four full-height tabs.** Outliner, Library and Views are joined by
  **Properties** (Document, Style, Paint, Finish and the selection details), which used to sit in a fixed panel below
  and squeeze everything. Now every tab uses the whole height, so there is less scrolling. A dot on Properties shows
  when something is selected (you stay on your tab), the arrow keys move between the tabs, and your last tab is
  remembered. Classic and Floating are unchanged.
- **A real menu bar: File, Edit, View, Camera, Draw, Tools, Window and Help.** It replaces the single File drop-down
  next to the logo. File holds New, Open, Save, Save As, Restore from backup, Import, Export, Render, blueprints,
  drawing sheets, Layout, Timeline, locations, 3D text, reports and Plugins; Edit has Undo and Redo, Cut, Copy, Paste
  (and Paste in place), Delete, Select all and none, Make group and component, Explode, Hide and Unhide; View has the
  workspaces, face styles, backgrounds, Shadows, X-Ray, Back edges and the other style switches, the section cut, the
  panels, the toolbar layout, Themes and Language; Camera has the standard views, Perspective and Parallel, Zoom extents
  and the Orbit, Pan, Walk and other camera tools; Draw and Tools list the drawing and editing tools; Window shows the
  Outliner, Library, Views and the right panel and opens the shortcut editor and the plugin manager; Help has the Learn
  center, Keyboard shortcuts, Search commands, Check for updates (desktop app), Report a bug and About. Each item shows
  its keyboard shortcut (the one you have set), and items that don't apply right now are greyed out. Click a name to
  open a menu, point at another name to move between menus, and use the keyboard: F10 (or a tap on Alt on Windows and
  Linux) focuses the bar, the arrow keys move and open submenus, Enter runs an item and Esc closes. Nothing that was in
  the old File menu is gone: Keyboard shortcuts and Check for updates moved to Help, Customize shortcuts to Window,
  Language to View, and the version to About. On narrow windows the workspace switch is hidden (View > Workspaces has
  the same choices). Italian wording for the menus and About is welcome from Italian speakers (Kad26 has been asked to
  review it).
- **Help > About SketchCraft.** The app's name and version, then "Always free. Never freemium. Never paid." and "It's
  a promise.", links to the source on GitHub, the MIT license and the changelog, and a **Thank you** to everyone who has
  written code for SketchCraft. That list is made when the app is built, from the authors in the project's git history
  (bots are left out), so it never needs updating by hand.
- **Fixtures & furniture for your rooms.** The Library has a new "Fixtures & furniture" section with 26 ready-made pieces
  at common US/EU sizes, in five rooms: Bath (toilet, 0.6 m and 1.2 m vanities with sinks, bathtub, shower stall, towel
  bar), Kitchen (base cabinet, sink base, wall cabinet, pantry, fridge, range, dishwasher, island), Bedroom (queen, king
  and twin beds, nightstand, dresser), Living & dining (3-seat sofa, armchair, coffee table, TV stand, dining table with
  four chairs) and Laundry (washer, dryer). Each shows its name and size (metric and inches) when you hover it, shows a
  thumbnail, and is found by searching for its name or its room. Each stands on the floor with the middle of its back edge
  at its origin, so it can sit against a wall. While you place one, bring the cursor within about 40 cm of a wall and it
  turns to face into the room and slides back flush against the wall ("Against the wall"); hold Shift to place it freely.
  One click is one Undo step. Italian wording is included; a review by Kad26 is welcome.
- **Room mode: draw a room by dragging it out, like in The Sims.** Pick **Room** in the Build panel (or on the Arch
  toolbar), press on the ground, drag a rectangle and let go: you get four walls of the usual height and thickness and a
  floor, snapped to a 0.1 m grid (6 in in feet and inches). While you drag, the inside width, depth and area show in
  your units (m² or ft²). Each room is a group named Room 1, Room 2 and so on (rename it in the Room options) on the
  "Rooms" tag, with its walls on the "Walls" tag, so it saves, exports and undoes like anything else, and one Undo
  removes a whole room. A room dragged against another shares that wall instead of doubling it, a side within one wall
  thickness of a neighbour's wall snaps onto it, and a room that would overlap another is refused with a message and
  nothing changes. While Room mode is on, every room shows its name and area, and they update as walls move. Dragging a
  wall in Room mode is Wall pull, so the rooms on both sides grow and shrink together; clicking a wall adds a door or a
  window (your choice in the Room options). **Walls down** shows the walls low so you can see inside; it only changes
  the view, never the model. Agents can use `room_rect`, `room_preview` and `rooms`. Italian wording for the new tool
  is welcome from Italian speakers.
- **Drag a room over another room to combine with it, or hold Alt (Option) to cut a notch out of it.** Rooms are no
  longer only rectangles. Drag a new room so it overlaps an existing one and the two become one room with an L-shaped
  (or T-shaped, or any square-cornered) outline: the walls inside the overlap disappear and walls run round the new
  outline. Hold Alt (Option) while you drag and the box is cut out of the room instead, leaving a notch. The preview
  shows the result, not the box you are dragging, the floating label says what will happen ("Combine with Kitchen",
  "Subtract from Kitchen") with the new area, and the step hint explains the Alt key. The room keeps its name, its other
  neighbours' walls are left alone, and doors and windows on walls that still exist are put back in the new walls (the
  ones whose wall is gone are removed, and you are told how many). A cut that would split the room in two or leave a
  hole in it is refused with a reason, and one Undo takes back the whole change. Room labels now sit inside L-shaped
  rooms instead of in the notch. Agents can pass `mode: "combine"` or `"subtract"` to `room_rect` and `room_preview`.
- **Pull a whole wall, like in The Sims.** The new **Pull wall** tool (in the Build panel) lights up a wall as one piece
  when you point at it, and drags it sideways; type a distance and press Enter for an exact pull, or Esc to cancel. The
  wall keeps its thickness, the walls joined to it at corners and T-junctions stretch or shrink to stay joined (so a
  room grows or shrinks), and the doors and windows in the wall go with it. Doors and windows in the walls that stretch
  stay where they are, and if one would no longer fit the pull is refused with a message and nothing changes. It works on
  walls made with the Wall tool and on plain box-shaped walls in other models; walls that are sloped, curved, or carry
  on in a straight line past their end are refused with a reason. The whole pull is one Undo step. Agents can use it
  as `wall_pull`. Italian wording for the new tool is welcome from Italian speakers.

### Fixed
- **A fast app on computers without a graphics card.** The model view now draws a picture only when something in it
  changes (the camera, the model, a highlight, a style), instead of redrawing it 60 times a second while nothing moves.
  On a virtual machine or an older laptop that draws 3D on the processor, an idle view used to keep every core busy and
  slow everything else down: a plugin's stud wall took a minute or more, and is now a few seconds again. With a graphics
  card nothing looks different; the computer just does less work while you think.
- On Linux, right-dragging to pan no longer opens the context menu, and clicking a submenu's name after hovering it no longer shuts it again.
- **The top bar fits a 1366-pixel laptop screen.** On wider system fonts (Linux) the menus ran under the workspace
  switch at that width. The product name now steps aside below 1400 pixels, and a long file name is shortened with an
  ellipsis before it can crowd the menus. Wider windows look as before.
- Security: hardened limits on texture painting, UV editing and texture export (WildLeopard).

### Security
- **WildLeopard review of 0.3.9.**
  - Texture coordinates: UV and texture commands refuse numbers that aren't real numbers, so a
    model you save always opens again.
  - Texture painting: each stroke has a work budget, and painting keeps to the 4,096-pixel
    picture limit; starting a paint texture no longer decodes every picture in the model.
  - Work limits: packing UVs, painting across faces, vertex paint and joining many points in one
    spot all have limits, so a very big model or a hostile command can't freeze the app.
  - Size and undo: the texture, UV and vertex colour data on each face counts toward the model's
    size, growth and undo limits.
  - Export: texture files written beside an export can't overwrite each other after their names
    are cleaned.
  - Soften and edge style on a list of faces no longer slow down sharply on big models.

## [0.3.8] - 2026-11-18

### Added
- **Build a whole house from a room list.** `floorplan_build` (for AI agents and plugins) takes floors of rooms, doors,
  windows, open-plan sides and stairs, in meters or feet, and builds the walls (shared walls once), cuts the openings,
  names each room and stacks the floors, as one undo step. `room_info` answers "how big is the master?" with the
  room's area in square feet and square meters.
- **Big drawing sets use far less memory and redraw faster.** The 52-page A1 permit set (about 200,000 faces) missed two
  of its budgets the first time it was measured: it peaked at 1.94 GB of memory (budget 1.5 GB) and its slowest drawing
  took 1.06 s to redraw after a wall moved (budget 1 s). Drawings kept for the pages now hold their plain lines packed
  (about a fifth of the memory, 92 MB instead of 540 MB for the set), and the hidden-line views skip the work for
  anything certainly hidden behind a big wall. The drawings, PDF, SVG and DXF files come out exactly the same as before.

### Fixed
- **Changes the app groups together now undo in one step.** When the app sent several changes as one group (reordering
  the intersection priorities of several tags, for example), the first change closed the group, so Undo had to be
  pressed once per change. A group of changes from one source is now one Undo and one Redo. Groups stay apart by
  source: an agent's group, the app's own group and a plugin's run never mix, a group that is left open is closed on its
  own, and opening a group inside a group or closing one that isn't open now says so. Agents can group their commands
  too, so a whole AI answer can be taken back with a single Undo while your own edits stay their own steps.
- **SketchUp 2013 to 2020 files with curves, pictures or text labels import again.** A SketchUp 2016 model (the
  "SpeedyBee" file from #1) was refused as damaged because SketchCraft stopped at the control points a Bézier curve
  keeps in its attributes; it also could not read the model's pictures (now placed like components) or its text labels
  (found and counted among the annotations left out, not placed). Parts that were turned (a quarter turn about an
  axis, say) in these files also came in turned the wrong way, so they sat scattered; they now sit where SketchUp has
  them, as the same fix already did for newer files. On that file the import now gives about 5,000 faces, 25,200 edges
  and 377 placements, against 4,990, 25,140 and 377 in SketchUp 2026's re-save. Dimensions in large classic files
  (over 32,767 objects) are read correctly too. (part of #70)
- Security: hardened limits on sheets, tables, rendering and imported text (WildLeopard).

### Added
- **Tables and text blocks on sheets.** A Table tool (B) in Layout: click for a table, or drag the size you want, and
  type straight into its cells (Tab goes across, Enter goes down, Alt+Enter starts a new line in a cell); double-click
  any cell to change it. Paste rows copied from a spreadsheet (or comma-separated text, quotes and all) onto the page
  for a new table, or into a picked table from the cell you clicked; it grows to fit. The inspector sets a title, adds
  and removes rows and columns, the header rows and a bold first column, the borders (grid, rules, outline or none),
  the text height, each column's width and the alignment. "Drawing index" fills a table with every sheet's number and
  name and keeps it up to date. Drag across with the Text tool for a text block whose paragraphs wrap to its width,
  left, centred or right aligned. Tables and text blocks print in the PDF (each table a real table for screen
  readers), SVG and DXF, are saved with the model, and every edit is one Undo. A 200-row schedule or a page of notes
  stays quick. Agents can make them too (`sheet_table`, `sheet_table_paste`, `sheet_text` with `width_mm`).
  (part of #7)
- **Lay out a sheet entirely by mouse.** Layout has a tool bar down the left of the paper: Select, Viewport, Line,
  Polyline, Rectangle, Arc, Text, Dimension, Trim, Extend, Offset and Delete, each with a key (V, W, L, P, R, A, T, D,
  X, E, O, K), its icon as the cursor, and a hint under the paper saying what to do next. Drag a frame with Viewport
  and pick what it shows (a floor plan, an elevation, a 3D view or a saved scene). With Select, drag a view to move it
  and its eight handles to resize it; arrow keys nudge it (Shift for a grid step), and the scale is set on the right.
  Everything snaps, with a marker saying to what: the paper grid (5 mm, or your own size; it can be turned off), the
  page's edges, margin and middle, the edges and middles of other views and the title block, the ends and middles of
  lines, and the model's corners and middles. Dimensions attach to the model: click its points, keep clicking to make
  a chain, Shift for a baseline set, and Enter or a double-click puts the line where the mouse is (Auto, Horizontal,
  Vertical or Aligned at the top). Text: click and type; double-click text to change it. Trim shows in red what a click
  would cut away (Shift extends instead), Extend shows where a line would run to, and Offset shows the copy and its
  distance (or type one). Double-click the title block to type the project or the page's name on the page. Escape
  cancels a step, every gesture is one Undo step, and it is all saved in the model. Everything on the page can be
  reached with Tab and the arrow keys, with a label for screen readers. Agents get `sheet_text` (paper text) and
  `preview: true` on `sheet_trim` and `sheet_extend`. (part of #9)
- **A Layout workspace for drawing sheets.** A fifth workspace, Layout, beside Model, Arch, Design and Previz. Pages
  are on the left: add, duplicate, rename (double-click or F2) and delete them, and drag them into order (or the
  arrows, or Alt+Up and Alt+Down). Each is one Undo step. The page you pick is in the middle, drawn on paper exactly
  as the PDF draws it: scroll to zoom, drag to pan, Fit to see the whole page. Click a view on the page to change it on
  the right: its caption, what it shows, its scale (1:50, or imperial like 1/4"=1'-0"), and an **opacity slider**
  from 0 to 100%, for tracing one view over another (#6). With no view picked, the right side has the page: its name,
  number, paper size, the title block's project and notes, and "Add view" to put a plan, an elevation or a 3D view
  on it. Your 3D model stays open underneath while you're there, so switching back is instant and the camera,
  selection and tool are as you left them. File > Open in Layout, the Arch strip's Layout button and the Drawing
  sheets dialog take you there. Agents get `sheet_ir` (a page's drawing as data), `sheet_duplicate` and
  `sheet_order`. (part of #63)
- **Cut intersection priority per tag: the wall wins where it runs into the slab.** When the cut surfaces of two tags
  overlap in a plan or a section (a wall into a slab, insulation inside a wall), the tag with the higher priority
  keeps the overlap and the other stops at its edge, with no seam. Cuts of one tag, or of tags with the same priority,
  join into one shape. In the Outliner, under Tags, "Intersection priority" lists the tags with the winner on top:
  drag to reorder, use the arrows (or Alt+Up and Alt+Down on a row), or type a number from 0 to 999. It shows on
  screen and on sheets (PDF, SVG, DXF), and agents set it with `tag_style {cut: {priority}}`. With every priority at
  0, which is the default, drawings look as they did. Suggested by a Reddit user. (part of #88)
- **Ask an agent to draw the sheets: lay out a permit set, dimension the plans, hatch, check.** `layout_preset`
  makes a permit set of ordinary saved sheets in one Undo step: a cover with the sheet index and a 3D view, a plan
  per floor, the four elevations, a section through the stairs (when there are stairs) and the door and window
  schedule, numbered G-001, A-101, A-201, A-301 and A-601, on the paper and at the scale you ask for. It refuses an
  empty model. `dimension_auto` puts attached chain dimensions on a plan, worked out the way the blueprint's are:
  the overall width and depth, a chain through both sides of every door and window, every wall face across the
  building, and column centres and guide points as grids. They follow the walls when you move them, a re-run never
  doubles them, and dimensions it didn't make are never touched. `viewport_points` lists what a drawing can be
  dimensioned to, with where each point is on the paper, and `sheet_render` (or the agent's render tool with a
  sheet) shows a sheet as a picture so an agent can look at its own work. The agent help now has a short drafting
  recipe: inspect, lay out, dimension, hatch by tag, render to check, fix. Each step is one Undo. (part of #10)
- **Hatches on screen at their true weight.** When a section plane cuts a tagged wall, its hatch is now painted by
  the graphics card: lines as thick on screen as the hatch's pen weight says (0.35 mm draws wider than 0.13 mm, 6
  pixels per paper millimetre, as edges and cut outlines are), with its dashes and dots, and no limit on how many
  lines a big or finely hatched cut can have (it used to stop at 60,000 lines and fill the rest with a flat tint).
  A pattern with more than 16 line families falls back to the old lines. (part of #8)
- **Big drawing sets stay fast.** SketchCraft now keeps each viewport's drawing once it has been drawn, and only
  redraws the ones a change can reach: move one wall in a 52-page A1 set and the plans, elevations and sections that
  show it are redrawn (30 of its 70 viewports in our test set), while everything else, and every page whose only
  change is a dimension, a line or a text, comes straight from what was kept. Hatches are kept per region too, so a
  redrawn plan reuses the hatching of the walls that didn't move. Nothing is drawn when a file opens; pages are
  drawn when you look at them or export. The pages you looked at last are redrawn in the background after a change,
  using at most two threads, and a result is thrown away if the model changed while it was being drawn, so nothing
  out of date is ever shown or exported. Memory for kept drawings is capped (1 GB), least recently used first. A
  set can now have up to 200 pages (it was 50). `drafting_status` tells the editor, agents and plugins how the kept
  drawings stand. A benchmark of a 52-page A1 permit set (about 200,000 faces, 2,000 dimensions, 400 text blocks,
  hatches on 8 tags) checks the timings against a budget on every release candidate and nightly. A saved viewport is
  now drawn exactly where its anchor says (it was re-centred on the building on every export, while its dimensions
  used the anchor). (part of #8)
- **Line work on sheets: draw, trim, extend and offset.** A sheet can hold plain lines, polylines, arcs and
  rectangles (`sheet_line`: a pen weight in paper millimetres, a colour, optional dashes), drawn in the PDF, SVG and
  DXF. `sheet_trim` cuts away the span you pick between the nearest places other things cross it: the other line work
  on the sheet, the lines a viewport draws of your model, and the edges of viewports. A span in the middle leaves two
  pieces, one at the end leaves one, and a rectangle opens into a polyline. The model's own lines are only ever
  boundaries, never cut. `sheet_extend` runs the end nearest your pick on, along the line (or round the circle for an
  arc), to the next boundary. `sheet_offset` makes a parallel copy: lines move over, polylines get mitred corners,
  arcs get a bigger or smaller radius, rectangles grow or shrink. When there is nothing to trim to or extend to, or a
  distance would collapse the shape, the command says so and changes nothing. Each one is a single Undo step, and
  agents and plugins can use them. There is no mouse editor for these yet (that is the sheet editor, #9); this is the
  engine and the commands it will use. A chain of dimensions was already one command: `sheet_dim` with more than two
  points measures every span in one go (or every span from the first point, as a baseline set), and is now written up
  in the agent help. (part of #19)
- **Dimensions from SketchUp files stay attached.** A dimension imported from a SketchUp file now holds on to the
  corners or edges it measures, so when you move a wall the dimension moves with it and shows the new length; undo
  puts both back in one step. An end that sits on nothing (within a thousandth of an inch, SketchUp's own tolerance)
  keeps its fixed point, and the import tells you how many dimensions attached and how many didn't. SketchUp text
  labels and screen texts are now read fully: they are still left out of the model (no sample file shows where a
  label's text sits against its leader), but the import counts them and lists their words so you can add them back.
  A file that holds only a screen text opens instead of being refused. Models with attached dimensions save in the
  0.3.8 file format (0.3.7 opens them read-only); dimensions you drew yourself, and older files, are unchanged.
  (part of #59)
- **Cut fill per tag.** Where a plan or section cuts something, each tag now decides how its cut looks: the usual
  dark fill, a solid colour of your choice, its hatch, or nothing at all (just the outline), with its own outline
  thickness. A section through walls, a slab and furniture on different tags shows each its own way, on drawing sheets
  (PDF, SVG and DXF) and on screen with a section plane. In the Outliner's Tags list, the new Cut button next to Hatch
  shows a swatch of the fill and opens the choices, each with a hint. A cut takes the tag of the innermost tagged
  group or component around it, so a tagged part inside a component (the glass in a desk) keeps its own fill. It is
  saved with the model and undoes in one step; agents and plugins can set it with `tag_style {cut}`. (part of #5)
- **Dimensions follow a group's copies.** When you group faces that share corners with other geometry, the group gets
  its own copy of those corners. A dimension on a sheet now moves onto the copies when everything it measures went
  into the group, so it stays with the group when you move it; a dimension that also measures something left outside
  stays where it was. It is one undo step with the group, and redo brings it back. (part of #18)
- **Hatch patterns per tag.** In the Outliner's Tags list, each tag has a Hatch button: pick a pattern and its walls
  are hatched wherever a plan or section cuts them, on drawing sheets (PDF, SVG and DXF) and on screen with a section
  plane. Set the hatch's colour, line thickness, scale and angle, and whether its size is fixed on paper or real size
  in the model. Eleven patterns come built in (diagonal, cross, steel, grid, dots, brick, concrete, earth,
  insulation, wood, sand), drawn by us and free to use (CC0), and **Import .pat…** loads AutoCAD-format `.pat` files,
  which are kept in the model so it opens the same anywhere. In a DXF the hatch stays a real hatch your CAD program can
  edit. A pattern too fine for its region prints as a light tint, and the export says so. Agents and plugins can do
  the same with `tag_style {hatch}`, `hatch_pattern` and `hatch_patterns`. (part of #4)
- **A viewport on a sheet can be faded.** Give a viewport an opacity from 0 to 1 (`viewport_edit` with `opacity`, or when
  you add it) and, in the PDF, it prints as one see-through drawing: lines that cross inside it don't darken each
  other, and viewports stacked on one another blend in the order they are stacked. SVG keeps the fade too. DXF has no
  opacity, so those viewports are drawn at full strength and the export result says so in `warnings`. A faded 3D
  view over a vector plan ("hybrid") isn't drawn yet. (part of #6)
- **Dimensions come in from SketchUp files.** Importing a SketchUp 6 to 2020 file now brings its linear dimensions
  along as dimensions on the model, measured between the same two points and drawn at the same offset; a dimension
  whose text was typed over (not the measured length) also gets a text label. Radial dimensions, free text labels with
  leaders, and the annotations in 2021 and later files still aren't imported (the import result says how many
  dimension records it had to leave out).
- **Line weight and line style per tag and per edge.** In the Outliner's Tags list, each tag has a weight menu
  (0.13 to 2 mm) and a style menu (solid, dashed, hidden, center). Select an edge and Entity Info has the same two
  menus for it; an edge's own setting beats its tag's, which beats the default. They show in the model view (with a
  new "Line weights" switch in Style) and print on sheets as real pen widths in paper millimetres, the same at
  any scale, in PDF, SVG and DXF (DXF gets true lineweights and linetypes). New commands `tag_style` and
  `edge_style` (agents and plugins may use them); they save in the model file, undo one step each, and a model that
  uses them opens read-only in older versions instead of losing them. (part of #3)
- **Customizable keyboard shortcuts, with SketchUp import.** Press ? › Customize… (or
  File › Customize shortcuts…): search a command, click its key and press a new one,
  swap or clear a key another command has, reset one or all. Tools, menu commands and
  plugin commands can all have keys. A **SketchUp** preset gives SketchUp's own defaults;
  **Import** reads a shortcuts file exported from SketchUp (and lists what it could not
  match), and your own keys export and import as JSON. Keys are saved per user and
  checked on load, so a bad saved value falls back to the defaults. Esc, Enter, Tab in
  SubD, the arrows and the measurement digits can't be taken. The ? sheet, tool tips,
  the command search and the Learn lessons show your own keys. (#60)
- **Drawing sheets are saved in the model file** (design step 1 of 0.3.8 "Drafting": the data only; drawing them
  and editing them come next). A model can hold sheets (page records: name, number, paper size, order), and
  viewports and other things on them as flat items, so Undo works one item at a time, even across another
  program's save. A viewport keeps its own anchor, scale, rotation and crop; nothing re-fits it when the model changes.
  New commands: `sheet_add`, `sheet_edit`, `sheet_delete`, `viewport_add`, `viewport_edit`, `sheet_item_delete`,
  `sheets_info`. `sheets` now creates saved sheets from its page description, and `export_sheets` writes the PDF
  (it still takes the old one-shot description). A model with sheets is saved as format 2 and
  needs `sheets`, so SketchCraft 0.3.7 opens it read-only instead of dropping them; a model without sheets is still
  format 1. Kinds of paper item a newer version adds are kept as they are and written back. Agents and plugins may
  edit sheets (at most 120 sheets, and 5,000 items in one command); only the person may issue a set. (#61)
- **Dimensions on sheets stay attached to the model.** A dimension on a sheet (`sheet_dim`) is attached to points of
  your model, not to fixed numbers: move a wall, refresh the sheet, and every dimension on it follows and shows the new
  length. A chain of dimensions follows every point in it; a baseline set measures each span from the first point.
  Splitting an edge keeps a dimension on the right place, and turning geometry into a component (or exploding one)
  carries its dimensions with it. Delete the geometry and the dimension shows **broken**: magenta, a "!" where it was,
  and "?" for the length (`sheets_info` lists the broken ones and the points near where they were). It is never moved
  or re-attached by itself; `sheet_reattach` attaches a broken one to a point you pick, or every broken one that has
  exactly one point where it was. Undo restores all of it in one step. Viewports keep their crop and scale however the
  model changes. (#18)
- **Crisp vector drawings.** Drawing sheets and blueprints are built from one paper-space
  display list that feeds the PDF, SVG and DXF writers. Elevations, sections and parallel 3D
  views are now vector line work with hidden lines removed (they were pictures), and the PDFs
  embed their fonts, so accents and other non-ASCII text work. Line weights are pens in paper
  millimeters (ISO 0.13 to 0.5), not scaled with the drawing. Viewports can show what's
  hidden behind other things, dashed. `export_sheets` writes one page as `.svg` or `.dxf` (AC1015,
  with lineweights) as well as a PDF. (#62)
- **More paper and imperial scales.** A1, A0, ARCH A to E and ANSI C to E sheets, and scales like
  `1/4"=1'-0"`, `1/8"=1'-0"` or `1"=20'`. (#62)

### Changed
- **A drawing stays where it was made.** A viewport can carry its own anchor, and drawings
  made without one are fitted to the building, not its environment, so adding a tree no longer
  moves every drawing. (#62)

### Fixed
- **The Vertical layout's tool bar keeps every tool on its background.** When the tools didn't fit one
  column, the second column spilled outside the bar with no background behind it, over the model. It's now
  laid out like Photoshop's tool bar: one column when there's room, two side by side when not (three or four
  on a short window), each group of tools in rows, and the bar exactly as wide as its columns. The view bar
  and the quick-action strip move over to stay clear of it.

### Security
- **WildLeopard review of 0.3.8.**
  - Sheets and tables: a table made by an agent or a plugin keeps to the same size limits as one
    you draw, sheet data in a model file is checked when the file opens, and the number of
    viewports on a sheet is limited.
  - Rendering: picture and drawing sizes are checked before memory is set aside for them.
  - Agents: text that comes from an opened file, such as names and labels, is marked as data in
    an agent's replies, so a hostile file can't pass itself off as instructions.
  - Batches of commands stop cleanly at their limits.
  - Export: DXF and SVG files keep imported text as plain text.

## [0.3.7] - 2026-11-17

### Added
- **Subdivide from the app.** Right-click a group or component (or Shift+S, or the
  Library's Smooth shapes) › **Subdivide…** turns it into a smooth surface and opens
  SubD mode to shape its cage (Tab to shape, Enter when done). **SubD box** starts from
  a cube cage. There's a Learn lesson for it. Before, a subdivided object couldn't be
  shaped at all. (#56)
- **A Vertical tools layout** (Themes › Layout): tools down the left in two columns,
  the Outliner and properties on the right. Classic and Floating stay. Contributed by
  Kad26. (#46)
- **Files from a newer SketchCraft open read-only, so an older copy can never damage
  them.** Model files now carry a format number. If a file has a higher one, asks for
  features this version doesn't have, or holds data this version doesn't know, it opens
  for looking only: a bar says "Saved by a newer SketchCraft — update to edit",
  Save, Save As, the live copy and the backups never write over it, and an AI agent
  or plugin that tries to change it gets an error saying why. Restoring from a backup
  and placing library parts follow the same rule. Files from before this check open
  as always. (#57)

### Fixed
- **Trim keeps nested hardware.** Trimming a door leaf with a handle no longer deletes
  the handle, and a solid with reversed faces is refused instead of giving a wrong
  result. Contributed by Kad26. (#45)
- **The axis gizmo is fully visible in every layout.** In the Vertical layout it sat
  under the view bar; the tool hint, the SubD bar and the Value box no longer collide
  either. (#55)
- **Typed lengths like `10' 6 1/2"` stay one length.** Feet, a space and inches used to
  be read as two lengths (a width and a height).
- **Flip edge works on terrain** without opening its group first, like the other
  Sandbox tools.

### For contributors
- **A test suite that grows with the app**, run in CI on every pull request: browser
  tests that drive every tool with a real mouse and keyboard, frontend unit tests,
  screenshot comparisons in each layout and theme, and SketchUp's own test files
  (versions 6 to 22) with a corruption run. See CONTRIBUTING.md. (#49–#54)

## [0.3.6] - 2026-11-17

### Fixed
- **SketchUp files from every version open.** Files saved by SketchUp 2013 to
  2020 were refused ("not a SketchUp 2013+ archive"); they now import with their
  geometry, components and colours. Files from SketchUp 2021 and later (including
  SketchUp 27 and SketchUp for Web) now place all their components; some came in
  looking empty. Tested on SketchUp's own test models from versions 6 to 27, and on
  hundreds of damaged files, which are refused in under a second. (Textures in
  2017-2020 files come in as colours for now; that's planned for 0.3.8.) (#1)
- **The window drags by its title bar while it's focused** on macOS. Before, it
  only moved when another window was in front. (#2)
- **Push/Pull repeat** (double-click a face to push it the same distance again)
  never worked; it does now.

### Security
- **WildLeopard review of 0.3.6.**
  - Plugins and agents: a plugin run that changes your model now says so
    ("Plugin X changed 3 things", with an Undo button), the Undo and Redo buttons
    say when the step is from a plugin, and when you open SketchCraft after an AI
    agent saved changes you're told. The plugin install preview shows the same
    kind (JavaScript or Ruby) and Ruby menu items that the installer uses, and a
    plugin that is both is refused. Agents can no longer start programs (animate, IFC and DWG are
    yours alone), every helper program has a time limit and is stopped with
    everything it started, `--any-path` keeps the Backups, Plugins and hidden-file
    rules, and long or odd names in an agent's replies are cut and marked as data.
  - Your files: a model no longer records the folder a library part came from (older
    files lose it when opened), built-in doors, windows and figures can't be
    swapped by a component with the same name, and a library part is reused only if
    it is the same file contents.
  - Releases: the Rust version is pinned (CI is green again on newer Rust), each
    platform's installers are checked for their own names and file types before
    signing, only the Tauri CLI is installed next to the signing key, release
    files get build-provenance attestations, and a vendored Opal's unused network
    loader is removed. CI also checks that dependencies come from public registries only and
    that what ships has no high npm advisory.
  - Smaller: the plugin warning banner stays readable under any theme, a
    remembered Save path must end in `.sketchcraft`, the dev bridge deletes its token
    file when it stops, and the committed MCP setup holds no personal folder.

- **WildLeopard review of 0.3.6.** Your model is safer: it's saved
  atomically with rolling backups, a file that can't be read is kept aside
  instead of replaced, and a bad command can no longer corrupt it. Plugins
  (JavaScript and SketchUp Ruby) and AI agents are held to modeling commands, the
  plugin sandbox is tighter, installing a plugin shows what it is first, MCP
  agents work inside one folder, and the dev bridge needs a token. Updates and
  releases are checked more strictly, and releases publish SHA-256 checksums.
- **WildLeopard review of 0.3.6.** Undo no longer steps back over
  work another client (Claude, a second window) saved, and a burst of New/Open
  can't push your last good backup out (backups are thinned instead of dropped,
  blank ones are skipped). A plugin run is now one Undo step. Opening a huge or
  booby-trapped DXF is refused quickly instead of freezing the app, and very
  long point lists or absurd stair/array counts are refused. AI agents write
  only the right kind of file with a new name (never over yours) and can't be
  steered out of their folder by an OBJ file. Plugin messages say which plugin
  they come from, and saved CSVs can't carry spreadsheet formulas.
- **WildLeopard review of 0.3.6.** Backups are safer: only SketchCraft's own backups are
  counted, the newest of each time slot is kept, the copy taken just before a
  New, Open or big delete is kept for a day, and another model in the same folder
  can't thin yours. If another program saves while a plugin runs, or while your
  own save was failing, your changes are set aside in a `.unsaved-` file next to
  the model (with a warning that stays until you deal with it) instead of being
  lost. A plugin run is never re-pointed at someone else's model mid-run, and a
  run that is never closed is saved after a couple of minutes. AI agents can't
  write into Backups or Plugins through the library, and can't replace library or
  export files that already exist. Huge copies and arrays, dense DXF drawings,
  text with many outlines and grouping part of a big mesh are bounded or fast
  instead of freezing the app. The report CSV can't carry formulas, plugin tool
  previews can't crash the window, and a long Ruby script has a time limit.

- **WildLeopard review of 0.3.6.** Backups can no longer be pushed out: forced backups are paced,
  your backups, an agent's and a plugin's each have their own small quota (with a byte
  limit too), a plugin run that wipes the model is backed up first, and the files set
  aside next to your model are only removed with a notice. Folder names such as
  `Backupſ` or `BACKUP~1` can't reach Backups or Plugins (they are compared by what
  they are on disk, not by spelling), and a name an agent has made is only "its own"
  while the file is still exactly what it wrote. A model can hold about 2 million
  points, edges and faces (was 8 million); a bigger one opens for viewing and cutting
  down instead of being refused. DXF wall layers and hatches, and 3D text, now stop at
  their time limit. A plugin run is closed on time even if the app is idle, and your
  own edits during a run are saved at once. The release workflow keeps the Apple
  secrets out of the job that compiles, and checks the file names it signs.

- **WildLeopard review of 0.3.6.** Undo after another program saved now works on ordinary models
  (it used to refuse most of the time once you had rotated, scaled or imported
  anything), carries your history across a save without a pause even on huge models,
  and keeps a step it had to refuse so it can be tried again (press Undo again to skip
  it). It also refuses an undo that would leave another program's work pointing at a
  colour, group or part that the undo removed. Restore no longer reuses part numbers
  and refuses a damaged backup. Images, photos and scans count against a size limit
  (256 MB in a model), so a runaway tool can't make the model unopenable or push your
  backups out; your own big imports (a 215,000-triangle OBJ, a 354,000-line DXF, a
  300 x 300 terrain) work again. Backups keep one copy per hour for a day and per day
  for a month however many deletes you make, a few huge backups can't push out all the
  others, and Restore lists only the set-aside files SketchCraft itself made.
  Plugins can no longer use Undo and Redo; the release workflow asks the `release`
  reviewer before the Apple signing secrets can be read.

- **WildLeopard review of 0.3.6.** One size limit now counts everything in a model (images, scans,
  names, notes, component attributes): about 512 MB of file, of which an AI agent or a
  plugin can take a model up to 160 MB, and no more than 32 MB at a time, so a runaway
  tool can no longer make your model unopenable. Models over the limits (made before
  this, or restored from a backup) now open for cutting down instead of being refused
  with a message you can't act on, and Restore is never blocked by the limit. A model
  SketchCraft saved always opens again (the open limit is 768 MB). If your model file
  can't be read when SketchCraft starts, nothing is saved over it until you restore a
  copy or start a new model. Opening a file (or a library part) whose part numbers
  were wrong no longer overwrites your drawing, and components are checked as
  thoroughly as the model. Huge pictures hidden in a small file are measured before
  they are opened, library thumbnails check the file size, and a face squashed to
  nothing can no longer stop the model drawing. Undo no longer lets a few millimetres
  of another program's edit be overwritten at survey-sized coordinates, and a Redo
  step survives a second save by another program. A recovery file whose note was lost
  is still listed in Restore ("not verified"). AI agents can no longer start the
  map and terrain download (Add location…); it stays yours. Very large models (over a
  million points, edges and faces) say so: each change takes a second or more.

- **WildLeopard review of 0.3.6.** Models with parts inside parts (most SketchUp imports and
  library parts) open, restore and reload again: the sixth review's consistency check
  wrongly refused them. A model with a very long text pool (hundreds of thousands of
  named placements) opens for cutting down instead of being refused, and an AI agent
  can no longer use up the room your own names, notes and colours need. The file-size
  estimate counts escaped text, so a model SketchCraft saved always reopens. Formulas
  in Dynamic Components are worked out once each (a long chain no longer hangs the
  app), and an id counter at the top of its range is refused instead of overwriting
  your drawing. If SketchCraft can't read your file at start, saving comes back by
  itself when the file can be read again or is moved, or when you choose New or Open.
  An agent's `open` and library reads have their own smaller size limits, and a
  large import now shows the big-model notice straight away.
- **WildLeopard review of 0.3.6.** A SketchUp file (or a saved model, or a library part) whose
  components contain themselves, nest more than 64 levels deep or multiply into
  millions of faces (a part placed 10 times inside a part placed 10 times, and so on)
  used to crash the app, and could crash it again on every start. They are now refused
  with a message, and a saved model like that is set aside like any damaged file
  instead of crashing the program on launch. Components can't be made, and SketchUp
  files can't be imported, while you are editing a component (close it first); that
  also fixes a bug where such an import could make a component contain itself. Opening
  a SketchUp 2021+ file is held to limits (archive size, pictures and time, at most 30
  seconds for any file), so a tiny booby-trapped file can't use up the computer's
  memory or freeze the app. A plugin tool that can't start now says so, and one that
  sends too many commands is stopped.
- **WildLeopard review of 0.3.6.** Double-click now works everywhere (it did
  nothing in Windows and in browser builds): double-click finishes a wall, opens a
  group or component, selects a face with its edges (triple-click: everything
  connected), and repeats your last Push/Pull distance. Escape closes the Learn,
  Themes, Plugins and every other dialog, and the File and right-click menus. A
  damaged classic SketchUp file (2020 and earlier) is now refused in well under a
  second instead of freezing the app for up to 30 seconds. A saved setting that has
  gone bad can no longer stop the app starting. Placing a component while you are
  editing one says "Close the component you're editing first" and leaves Place mode.
  Another program that opens your model while you are editing a group no longer
  draws into that group, which could make Undo refuse to take back your own step.
  File > New while editing a component now really starts a new model. Pictures in a
  SketchUp file that can't be read, or are over 64 MB, are named in the import notice.

### Changed
- **Bigger pictures.** Textures and photos may be up to 16,384 px on a side and 100
  million pixels (48 MP phone photos and 8K textures are fine; it was 8,192 px and 40
  million). A picture that is too large is refused when you add it, with its size in the
  message, and a picture left out of a render, a SketchUp import or an opened file is
  named in a message instead of being dropped silently.

### Added
- **Delete or replace a material.** In Materials (Textures): each picture shows its
  size, **Replace picture…** puts another image on every face that uses it, **Delete**
  takes a material and its picture out of the model (its faces go back to the plain
  look, or to a material you choose), and **Remove unused materials** clears out what
  nothing uses. They are yours only: AI agents and plugins can't delete materials. This
  is also how you cut down a model that is over the size limits.
- **Restore from backup…** (File menu, or Shift+S): the model's earlier copies,
  newest first, with their time, size and what they were taken before ("before New",
  "before a plugin run"). Restore one as a single Undo step (the model it replaces is
  backed up first) or save it as a copy beside the model. Work SketchCraft set aside
  (`.unsaved-` and `.damaged-` files) is listed there too.
- **Undo keeps your own history when another program saves.** Claude or a second
  window saving the model no longer wipes your Undo: it takes back your last step and
  never the other program's work. If the other program changed or built on the same
  objects, Undo says so and keeps that step (press Undo again to skip it) instead of guessing. A plugin run is
  still one step.
- **A library of scale figures** for paths and streets (Library › Scale
  figures): a walker, a shopper with a tote bag, a jogger, a child, a dog
  walker, someone pushing a stroller, a wheelchair user and a cyclist, all flat
  and always turning to face you, plus a flat car and a flat SUV in profile for
  elevations and sections (those stay put; rotate them along the road). Search
  "people" to find them all. Scripts can `insert` them by name.
- **Plugins window** (File › Plugins ▸ Manage plugins…, or Shift+S): every
  plugin with its version and author, turn each on or off, remove yours
  (moved aside, so it can come back), and **Install from file…** for a .zip.
  Installs are checked: safe file names only, plugin files only, size limits.
- **Plugin forms.** `ctx.ask()` shows a form (lengths in the model's units,
  numbers, text, choices, checkboxes) and returns the answers; time spent
  filling it in doesn't count toward the one-minute limit.
- **SketchUp Ruby scripts.** Many SketchUp extensions that build things run
  in SketchCraft: install a `.rbz` or `.rb` from the Plugins window and its
  menu items appear in File › Plugins. Input boxes become forms, lengths are
  SketchUp's inches, and what a script builds is undoable. It runs in the same
  sandbox as other plugins; what isn't supported yet stops with a clear
  message. See docs/dev/sketchup-ruby.md.
- **Plugin tools.** A plugin can add an interactive tool: it gets snapped
  clicks and moves, draws previews, shows its hint, and keeps going until Esc.
- **Framing** (a built-in example): the **Stud wall** tool. Click where a wall
  starts and ends; plates and studs at your spacing (16" on center by default),
  every board its own group, walls chaining corner to corner.
- **Plugin buttons on the tool bar.** A plugin command with an icon gets a
  button, in its own group at the end of the bar; Cut list and Shelves have one.
- **More help in the app.** Learn has three new lessons (move a single
  corner, plugins, making it look your way), every lesson can play its demo
  first, eleven demos to watch (recorded from the app in the Classic look), and
  **Read the guide** opens the new user guide.
- **A user guide** in ten chapters (docs/guide), and developer docs
  (docs/dev: scripting and every command, MCP, building, architecture).
- **Shelves** (a built-in example plugin): a shelf unit from width, depth,
  height and shelf count, every board its own group, ready for Cut list.

## [0.3.5] - 2026-11-16

### Added
- **Scale figures.** New models start with a person standing at the origin,
  a flat figure that always turns to face you, for a sense of size (as in
  SketchUp). Pick who it is under **Document › Scale figure**: a person, the
  SketchCraft beaver with a clipboard, or nobody. On April 1, the beaver
  clocks in. Both are in the Library, renders turn them to the camera too,
  and any component can be set to **Always face the camera**.
- **Move a single corner.** With nothing selected, the Move tool grabs the
  corner under the cursor: its edges stretch as you go, and the faces around
  it fold to stay flat (as in SketchUp).
- **Windows portable ZIP.** `SketchCraft_<version>_x64_portable.zip`: unzip
  anywhere and open SketchCraft.exe, no installer. When a new version is out,
  the portable copy links to the new ZIP instead of installing.
- **Classic layout.** The tool bar, view bar and workspace strip dock edge to
  edge above the model, outside it, like SketchUp, and the Value box sits in
  the corner. Themes › Layout, Shift+S › **Classic layout**, or per workspace under
  Customize › Toolbar.
- **Plugins.** Small JavaScript plugins add commands (File › Plugins ▸, and
  Shift+S). They run sandboxed: no network, no files, only engine commands,
  and what they change can be undone. Drop a folder in
  ~/Documents/SketchCraft/Plugins; see [docs/PLUGINS.md](docs/PLUGINS.md).
- **Cut list** (the first plugin). Lists the parts to cut, grouped by size and
  material, and roughly how many 4×8 sheets and 8 ft boards to buy. Copy the
  table or save it as CSV.
- **Icons in themes.** A theme can bring its own tool icons: Themes › Icons ›
  **Load icons…** takes image files named after the tools (line.svg,
  push.png…; **File names** lists them). They're saved in the theme file, so
  an icon set can be shared like any theme.

### Changed
- **Classic is the new default.** New installs start in the Classic theme
  (neutral greys, a blue accent) with the tool bars docked above the model,
  at home for SketchUp users. SketchCraft's own Workshop look and floating
  tool bars, and every other theme, are in the Themes gallery; picking one
  brings its layout. Your current theme is kept.
- Every field (dropdowns, text and number boxes) shares one look from the
  theme: corners, border and height.
- **Skins are now Themes.** The **Themes** button (top right, with a palette)
  opens one window for the look: **Theme** (the gallery), **Layout** (Classic
  or Floating, with a picture of each) and **Icons** (built in, or load your
  own). Theme files are still .sketchskin, so shared ones keep working.

## [0.3.4] - 2026-11-15

### Changed
- **Menus fit the window.** The File menu is shorter: every export is under
  one **Export ▸** entry. All menus scroll when the window is short, and the
  right-click menu opens upward or leftward near an edge instead of running
  off the screen.
- **Fields on brand.** Every dropdown, text box and number box shares one look
  from the skin: its border and corners, a brand chevron instead of the
  browser's arrow, a violet focus ring, and violet checkboxes, sliders and
  color wells. Dark skins follow along.
- **The side panel fits.** Dropdowns in the right panel (Style's Preset, Faces
  and Background) stay inside it and line up, instead of running off the edge.

### Added
- **Axis gizmo.** The red, green and blue axes sit in the model's top-right
  corner and turn with the view. Drag it to orbit; click an axis to look along
  it (Z for the top view, the hollow −Y for the front), and click the axis
  facing you again to look from the other side.
- **See your version.** The bottom of the File menu shows which SketchCraft
  you're running, and **About SketchCraft** in Shift+S says it too.

## [0.3.3] - 2026-11-15

### Added
- **Automatic updates.** The desktop app checks for a new version a few
  seconds after it opens (and every six hours), and offers **Update and
  restart**. Updates are signed and verified before they install. **Help ›
  Check for updates…** (in the File menu and Shift+S) checks right away. Where a
  copy can't update itself, it links to the download page.

### Changed
- **The tool bar fits the window.** Tools that don't fit go behind a
  **+N more** button instead of running off the edges. Its list is searchable:
  type a tool's name (or shortcut) and press Enter. **+ Add or remove tools…**
  at the bottom customizes the bar.

## [0.3.2] - 2026-11-15

### Added
- **Center and Origin snapping.** Drawing, Move and Tape Measure now snap to the
  center of any arc or circle (a green ring, "Center") and to the model's origin
  (a yellow square, "Origin"), so you can move an object from a circle's center
  or put it back at the origin. Thanks to Common User on the ArtCraft Discord
  for the report.
- **Render settings.** The Render dialog's new **More settings** holds the
  output size (HD, 4K, square, portrait or custom), exposure, sunlight, sky
  light, sun color (cool to golden hour), light bounces, a plain background
  color instead of the sky, the ground on or off and its color, and denoise.
  They're remembered between renders. The `photoreal` command takes the same
  options (`sky_strength`, `background`, `ground`, `ground_color`, `warmth`).

### Fixed
- **Windows: DWG and IFC helpers are found.** SketchCraft now finds
  `dwg2dxf.exe` and the ODA File Converter in its versioned
  `Program Files\ODA` folder, and finds Python for IFC as `python.exe`, `py` or
  `%LOCALAPPDATA%\SketchCraft\ifc`. Opening an IFC file without IfcOpenShell
  shows Windows setup steps.
- The README banner and brand images are in the repository (an ignore rule had
  kept them out).

## [0.3.1] - 2026-11-15

### Fixed
- **macOS:** the whole app is signed (ad hoc, with the hardened runtime), so a
  downloaded copy no longer looks "damaged". macOS still asks the first time,
  since it isn't notarized yet: **System Settings › Privacy & Security › Open
  Anyway**.
- The release workflow signs and notarizes with a Developer ID once the Apple
  secrets are set (see [docs/SIGNING.md](docs/SIGNING.md)).

## [0.3.0] - 2026-11-15

Open the files architects send you, and draw like SketchUp.

### Added
- **Files**
  - AutoCAD DWG, open and save (with LibreDWG or the free ODA File Converter
    installed). DXF brings in text, dimensions, splines, ellipses and hatches.
  - IFC, so Revit and ArchiCAD models open (with IfcOpenShell installed). Each
    element becomes a group, typed and tagged by storey.
  - Point clouds: PLY, LAS, XYZ and PTS scans, in color. Drawing tools snap to
    scan points.
- **Floor plans to 3D:** right-click an imported floor plan and choose
  **Raise walls** to pull its walls up, with window openings (sill and head).
  Imports land on the drawing, not the sheet border around it.
- **Drawing and selecting**
  - Arc from its center, 3-Point Arc, Pie, Rotated Rectangle and Freehand.
  - Double-click a face for it and its edges; triple-click for everything
    connected.
  - Doors and windows cut their opening in the wall they're placed on, through
    thick walls.
  - The Axes tool. Tape Measure rescales the model.
  - Shift+S searches every command. The outliner has search. Hide Rest of
    Model, Paste in Place.
- **Scenes and looks**
  - Scenes remember their style, tags, hidden things and section cut. Named
    section planes.
  - Physically based finishes (Matte, Satin, Gloss, Metal, Glass, Glow) in
    renders, glTF and a new view style.
  - Dynamic Components: position, rotation and Component Options.
  - Bundled Bricolage Grotesque and IBM Plex Mono.

### Changed
- IFC export validated with IfcOpenShell.

### Security
- The dev bridge refuses other websites and DNS rebinding; a strict content
  security policy; importers fuzzed (no crashes in 20,000-file runs);
  dependencies updated (`cargo audit`: no vulnerabilities). See
  [docs/SECURITY.md](docs/SECURITY.md).

## [0.2.0] - 2026-11-13

The first build with installers (never published as a release).

### Added
- The engine: welded vertices, edges and faces with holes, push/pull, face
  splitting, groups, components, tags, guides, soft edges and saved views, all
  driven by JSON commands with undo and redo.
- The desktop app (Tauri and React): SketchUp-style tools and shortcuts, an
  outliner, entity info, a measurement box, dimensions and text, and templates.
- An MCP server (`sketchcraft mcp`) and CLI that edit the same live model as
  the app.
- An asset library (doors, windows, trees, cars, streetlights and more), OBJ
  import and export, and PNG renders with dimensions and labels.
- Installers for macOS, Windows and Linux, and the CLI for each.

[Unreleased]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.27...HEAD
[0.3.27]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.26...v0.3.27
[0.3.26]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.25...v0.3.26
[0.3.25]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.24...v0.3.25
[0.3.24]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.23...v0.3.24
[0.3.23]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.22...v0.3.23
[0.3.22]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.21...v0.3.22
[0.3.21]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.20...v0.3.21
[0.3.20]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.19...v0.3.20
[0.3.19]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.18...v0.3.19
[0.3.18]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.17...v0.3.18
[0.3.17]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.16...v0.3.17
[0.3.16]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.15...v0.3.16
[0.3.15]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.14...v0.3.15
[0.3.14]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.13...v0.3.14
[0.3.13]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.12...v0.3.13
[0.3.12]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.11...v0.3.12
[0.3.11]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.10...v0.3.11
[0.3.10]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.9...v0.3.10
[0.3.9]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.8...v0.3.9
[0.3.8]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.7...v0.3.8
[0.3.7]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.6...v0.3.7
[0.3.6]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.5...v0.3.6
[0.3.5]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.4...v0.3.5
[0.3.4]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.3...v0.3.4
[0.3.3]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.2...v0.3.3
[0.3.2]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/jasonsutter87/sketchcraft/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/jasonsutter87/sketchcraft/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/jasonsutter87/sketchcraft/releases/tag/v0.2.0
