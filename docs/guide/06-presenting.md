# 6. Presenting

## Styles

**Style** in the right panel: shaded, shaded with textures, physically based,
monochrome, hidden line or wireframe, on a sky and ground, a plain grid, paper, blueprint or night
background. Add profiles, sketchy edges, extensions or ambient occlusion. The
**Preset** list has ready-made looks.

New models start in the **Classic** look, a SketchUp-like one: a light blue sky over a grey-green ground, thick dark
profiles on the outlines of shapes, thin dark edges elsewhere, no line weights, off-white front faces and blue-grey
backs. Pick any other preset and SketchCraft remembers your choice for next time; a saved scene keeps the style it was
saved with. (Choose **Default** for the earlier look: a plain grid, no profiles, line weights on.)

## Painting (B)

![Add your own picture as a texture and paint it on](../demos/own-texture.gif)

Pick a color or a texture on the right, then click a face or a group with the
**Paint Bucket**. The paint color sits beside the Paint Bucket in the tool bar.
To use your own picture, add it with the **+** under **Textures** and paint with it. On the
**Design** tab, the model's textures also show in the **Library** on the left: click one to paint the picked
faces with it, or to pick up the Paint Bucket loaded with it. Modifier keys reach further, as in SketchUp:

| Hold | What gets painted |
| --- | --- |
| nothing | the face (or group) you click |
| **Ctrl** (Option on a Mac) | every face touching it that has the same material. The spread stops at a face with any other material and crosses hard and soft edges alike |
| **Shift** | every face in the same group with the same material (a replace) |
| **Ctrl + Shift** | every face with the same material on the whole connected object, even past faces of other materials |
| **Alt** (Windows, Linux) or **Cmd** (Mac) | pick up the color or texture under the pointer |

**Paint-through.** When a texture is painted across touching faces, it runs on
as one sheet: around a corner or along a folded strip, each face's picture is
unrolled from its neighbour's across the shared edge, with the same tile size,
lined up on the edge, so bricks and wood grain keep going instead of restarting
on every face. The clicked face keeps the texture's usual placement and the
rest continue from it. A closed shape such as a box can't unroll flat, so the
seam where the sheet meets itself again can still step. Plain colors just fill.
Each click is one undo step. Agents reach the same thing with
`paint {ids, material, scope: "connected" | "all" | "object", through}`.

## See-through materials and glass

Pick faces or groups and drag **See-through** in **Attributes › Paint and textures** (in the other workspaces it sits with
the textures). 0% is solid, 95% is nearly gone. Only what you picked changes: it gets a material of its own, named
after the one it had, like `Oak (50%)`. The **Glass** finish next to it is clear to begin with, and so is the glass in the
windows of the Library. To change the glass of one window, double-click into it and pick the pane.

What is behind shows in every colour style, and renders show it as tinted glass. A closed box has a near and a far side, so
it looks more solid than a single sheet. Agents: `finish {ids, opacity}`, from 0.05 to 1.

## Vertex painting

**Tools > Vertex Paint** (or press `Shift+S` and search for it) paints colour onto the *corners* of faces, the way a game
artist tints a mesh. Pick a colour with the paint colour chip, then drag over the model: a circle on the surface shows
the brush, and every corner inside it moves toward the colour, most at the middle and less toward the rim. The faces
blend the corner colours smoothly across themselves, and the colour multiplies with the face's material (a plain white
face shows it as painted; a picture shows through it).

| Do | What happens |
| --- | --- |
| drag | paint a stroke; letting go finishes it, and one Undo takes the whole stroke back |
| **[** / **]** | a smaller / bigger brush (or use the panel's Size) |
| **Alt** + drag | brush the colour away |
| the panel's **Strength** and **Edge** | how hard the brush pushes, and whether it fades (soft, linear) or stops dead (hard) |
| **Fill selection** / **Clear selection** | colour every corner of the selected faces, groups or components, or take the colours off |
| **View > Vertex colours** | show or hide them (on by default) |

Colour lives on corners, so a big flat face with only four corners can only be tinted from corner to corner. Cut it up
(or use a finer model such as the globe) to get a soft, local brush. The colours are saved with the model, appear in
renders, and go into glTF / GLB (as vertex colours) and FBX (as a colour layer). Agents reach the same thing with
`vertex_paint`, `vertex_paint_clear` and `vertex_colors`.

## Painting on a texture

**Tools > Texture Paint** paints on the model's *picture* (its texture image), the way Substance or Blender's Texture Paint do,
so the paint stays with the model when you export it. It works on an unwrapped model (see the UV editor): every face needs a
place on the picture, and no two faces may share one.

1. Select the faces, group or component you want to paint, then open **Tools > Texture Paint**.
2. In the panel's **New paint texture** block pick a size (1024 is a good start) and what to start from: the colour chip, or
   what the faces look like now (their picture or colour is baked into the new one). Press **Create and paint it on**. If the
   faces have no UVs, or UVs that overlap, the panel says so and the button becomes **Unwrap and create**.
3. Pick a colour with the paint colour chip and drag over the model. Letting go finishes the stroke, and one Undo takes the
   whole stroke back.

| Do | What happens |
| --- | --- |
| drag | paint a stroke; the brush reaches every part of the picture it touches in 3D, even across the cuts between UV islands |
| **[** / **]** | a smaller / bigger brush (or use the panel's Size) |
| **Alt** + drag | paint back to the base colour |
| **Cmd / Ctrl** + click | pick up the colour of the picture under the cursor |
| the panel's **Hardness** and **Opacity** | a hard or soft edge, and how strongly one pass covers |
| **Fill** | flood the selected faces' part of the picture with the colour |
| **UV editor** > **Paint** (key 4) | paint on the flat picture instead, with the same brush |
| **Export…** or **File > Export texture…** | save the picture as a PNG |

The picture is saved inside the model and goes into glTF / GLB; OBJ, FBX and Collada write it beside the file. Agents use
`texture_paint_new`, `texture_paint_stroke`, `texture_paint_status` and `texture_pixels`.

## Scenes

In the **Views** tab, name the view and click **Save**: it remembers the camera,
and the style, hidden things, tags and section cut that go with it (in the
Previz strip, **+ Scene** does the same). Click a saved view to glide back. **Save showing only the selection** (in the **Views** tab,
grayed out until you pick something) saves a scene that shows just the picked groups or objects.

## Sections and plans

**X** (Section cut) and click a face to slice the model open. **Plan** in the
view bar cuts a floor plan; in the **Arch** workspace, the floor buttons cut
each floor.

## Settings around the model

![Environments](../demos/environments.gif)

**Library › Environments** (or Setting in the Arch and Previz strips) puts the
model on a suburban lot, a city block, a park, a desert or a waterfront.

## Photoreal renders

![Studio renders](../demos/studio-render.gif)

**Render** (top right) makes a photoreal picture that sharpens while you
watch. Pick a quality (**Preview**, **Good** or **Final**), place the sun (for this view, by hand, or the real sun at
a date and time), and **More settings** has size (HD, 4K, square, portrait,
custom), exposure, sunlight, sky light, sun color, light bounces, a plain
background color and the ground. **Remove grain** (on at first) clears the speckles with a trained denoiser, on this
computer and offline, so a **Preview** is often all you need. **Finish** in the right panel sets each
material: matte, satin, gloss, metal, glass, glow.

A timer starts as soon as you request a picture, including while the first image is being prepared.
After each pass the progress bar shows how many samples have finished. **CPU** or **GPU** tells you which
device traced the latest pass. Hover over that label to see the total time the engine reported for this run.
If you click **Stop**, the current pass may need to finish before the picture stops changing.

If a section cut is on, the render is cut in the same place and the cut surfaces are filled, in Render, Render with Blender
and videos. As in the view, only groups and components are filled. Pick a scene with a cut, or use **X**, before you open Render. A video made with Blender leaves the cut
surfaces open.

### Night lighting and saved scenes

**Real sun** covers the whole day. After sunset there is no direct sunlight. The plain sky dims through twilight,
while an HDRI keeps its own brightness. To light a room, give a material the **Glow** finish.

In **More settings › Look**, **Night** leaves faint sky light, **Moonlight** places a cool directional light
you can turn by hand, and **Artificial lighting** leaves only the model's lights. Moonlight is an artistic preset.
An embedded HDRI supplies the direction of the light instead, so use **Rotation** to turn it.

Choose **Save as scene…**, name the scene, then save the model. Select that scene before opening **Render** to
restore the camera, quality, size, sun, exposure, sky and other picture settings. Use a custom size to keep the
same framing on a different screen. Scenes can remember different rotations and strengths of the same HDRI.
The model shares the image and materials across scenes. RenderCraft has its own controls.

### PBR sets: roughness, metalness and normal maps

A material with a picture can also carry the other pictures of a free PBR set (for example a CC0 set from
[ambientCG](https://ambientcg.com) or Poly Haven). Pick the picture material in the **Materials** panel (Textures) and use
its **PBR set** section: **Roughness** and **Metalness** sliders, and **Choose…** / **Remove** for each of the **roughness
map**, a **metalness map** and a **normal map** (the
OpenGL kind, green up). They are laid the way the colour picture is, so the set lines up. A roughness or metalness map
multiplies the material's own **Roughness** / **Metalness** number (with no number set, the map alone decides); the
normal map's **Strength** (0 to 4) scales its bumps. The photoreal render and Render with Blender use them (Blender gets
them as the .glb's metallic-roughness and normal pictures, which it makes into a Principled BSDF), and so do glTF/GLB
exports. Agents and plugins set them with `material {name, roughness_map, metalness_map, normal_map, normal_strength}`
(PNG or JPEG data: URLs; `""` takes one off). The material needs its picture first (`texture`).

### HDRI lighting

In the Render window, **More settings › HDRI lighting › Choose HDRI…** takes a file; **Rotation** and **Strength** appear
under it, and **Remove** goes back to the plain sky. **Live render** shows the picture behind the model and lights it with
it. A **Radiance .hdr** picture (an equirectangular HDRI, up to 4096 x 2048; free ones at [Poly Haven](https://polyhaven.com/hdris)
are CC0) can light the render in place of the plain sky: the model is lit by what is in the picture and the picture shows
behind it. It has a **rotation** (degrees, counter-clockwise seen from above; the middle of the picture looks along the red
axis) and a **strength**. The sun lamp is off while an HDRI is set (the sun is in the picture). The path tracer samples the
picture by brightness, so a small bright sun in it still lights cleanly. Render with Blender gets the same picture as its
world. `.exr` files aren't read: convert them to .hdr first. The picture is kept in the model file (a model with one opens
read-only in older versions). Agents and plugins use `hdri {data, rotation, strength, clear}`.

### Live render

**Live render** (a checkbox at the top of the **Previz** right panel, also **View › Live render**) shows the model lit by
the real sun as you work: soft shadows, sky and ground. It sharpens when the view stops moving. Below it, **Sun and shadows**
has **Shadows**, **Ambient occlusion** and the **Background**. Real sun angles come from a place you set with **File › Add
location…** (or **Add location…** here) and from the date and time in the render window.

### Standing in the model

In **Previz**, the left panel's **Views** tab has **Cameras**: **Position camera** (click where to stand), **Look around**
(drag to turn your head) and **Walk** (drag, or the arrow keys or WASD; Shift runs). Frame the shot, name it and **Save** it as
a scene. **Match photo…**, **Model from photos…** and **Reference image…** sit below, under **From photos**.

### Open in RenderCraft

**RenderCraft** is this project's own free app for realistic pictures and films: it has its own lights, a timeline for
camera moves and a day going by, and it works offline without an account. **File › Open in RenderCraft**, or the button
in the Render window, shows your model there from the view you are in, unsaved changes included.

- **Not installed yet?** SketchCraft asks once, then downloads the latest version from
  [its releases page](https://github.com/jasonsutter87/rendercraft/releases), checks that it is the file that was
  released, puts it with your own apps and opens it. Nothing asks for an administrator password.
- **Changed the model?** Choose **Open in RenderCraft** again. The window that is open takes the new version in, and
  keeps the lights and the film you made there.
- **It's somewhere else?** Set `SKETCHCRAFT_RENDERCRAFT` to the full path of the program.
- It works on a Mac, Windows or Linux computer, not on a phone or in the browser.

### Render with Blender

The Render window also has **Render with Blender**. It renders the same view, size, quality and sun with Blender's
Cycles, in the background (on the graphics card when there is one). **File › Render with Blender…** opens the Render
window and starts it at once. The window shows progress, a **Stop** button while it
runs, and **Save PNG…** when it is done; **Render again** runs it again.

SketchCraft looks for Blender in the usual places. Without it, the button says where to get it. The script it hands
Blender, `blender_render.py`, comes with the app. Glass and glowing materials go out in a .glb as glass and lights,
so they look right in Blender and other glTF viewers.

## Video and sun studies

The **Timeline** (Previz workspace) makes turntables, walkthroughs and sun
studies, exported as MP4.

## A moving camera

In the **Animate** workspace the camera has keys too, on the same time slider as the things you animate. Go to a frame,
set the view the way you want it and press **Key Camera** (at the right of the time slider, in the Key menu and in the
Dope Sheet). Go to a later frame, change the view, and press it again. The camera's keys are the short purple marks on
the slider; in the Dope Sheet and the Graph Editor it is the row called **Camera**, where its eye, target and field of
view are curves you can edit like any other.

Play looks through the camera. Turn **Through camera** off to watch from where you are instead. **Render video…**, the
Dope Sheet's **Export** and Blender all follow it; in the Render window, turn **Move with the camera keys** off to film
the whole thing from the view as it is now.

The **Flythrough** plugin (a download) sets the keys for you: through your saved views in order, so many seconds
apart, or along a path you drew, looking ahead or at something.

## Drawings

The **Layout** tab (or **File › Open in Layout**) is a sheet of paper with views of your model on it: plans,
elevations and 3D views, to scale. **+ Add page** adds another page of the same paper. The pages stay live: change the
model and they follow, and your 3D model stays open, so switch back to **Model** any time. A 3D view starts in perspective:
clear its **Perspective** box, or give it a scale, for a parallel view drawn to scale.

**File › Make blueprint (PDF)** and **Drawing sheets (PDF)** lay out views at
true scale with a title block. Plans, elevations, sections and parallel 3D views are
drawn as crisp vector lines with the hidden lines removed (add `"beyond": true` to a
viewport in `sheets`/`export_sheets` to show them dashed), so they stay sharp at any size
and print or open in a CAD program. Sheets come in A4 to A0, Letter, Tabloid, ARCH A to E
and ANSI C to E; a scale is `1:100` or imperial like `1/4"=1'-0"`. Line weights are pens
in paper millimeters (0.13 to 0.5), so they don't change with the scale. The `export_sheets`
command writes a `.pdf` (every page), or one page as `.svg` or `.dxf` (`"page": 2`).

Next: [Themes and workspaces](07-themes.md)
