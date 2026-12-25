# Roadmap

Where SketchCraft is going next, and why. Each release has a theme, built from
what people who use SketchUp every day say is missing: in forums, reviews, on
Reddit and Discord, and in the issues here.

Every item is a GitHub issue in its release's
[milestone](https://github.com/jasonsutter87/sketchcraft/milestones). 👍 the ones
you want, and open a [feature request](https://github.com/jasonsutter87/sketchcraft/issues/new/choose)
for anything missing. Plans change as we learn; the order below is our best
guess today.

| Release | Theme | In a sentence |
| --- | --- | --- |
| **0.3.6** | Opens your files | SketchUp files from any version (6 to 27), a security review, faster and steadier everywhere |
| **0.3.7** | Safety & polish | Older versions can't damage newer files, a Subdivide button, a contributor's Trim fix and Vertical layout, and the full test suite in CI |
| **0.3.8** | Drafting | LayOut-class drawings: line weights, hatches and cut fills per tag, dimensions that stay attached, big documents that stay fast |
| **0.3.9** | Texturing | A blocky beaver to paint, then put textures exactly where you want them, unwrap UVs, paint vertices, export to game engines |
| **0.3.10** | Makers | Fix model, 3D printing checks, cut plans with diagrams and CNC files, more languages, Android tablets (early) |
| **0.3.11** | Architects | A welcome screen, Door and Window tools, and the dead-code finder |
| **0.3.12** | Feels like SketchUp | SketchUp habits all through the tools, SketchUp files that look right, Japanese |
| **0.3.13** | The Modeler | Mesh tools, Four Views, Model and Design tabs, Render with Blender, the Map region plugin, a signed Android APK |
| **0.3.14** | No extension tax | The add-ons people pay for most, built in, plus a live render view, the GIF tracer, TextureCraft and tabs made for each job |
| **0.3.15** | Big models | Every CPU core, lighter imports, smooth orbiting on huge sites |
| **0.3.16** | Your own AI | AI without credits, and an open asset library |
| **0.3.17** | Rendering | Clean, fast renders on the GPU with HDRI lighting, no paid plugin |
| **Later** | Phone and tablet | A touch-first SketchCraft for phones and tablets, building on the Android preview |

SketchCraft stays on **0.3.x** while it grows: each release is the next number, named for its theme. The milestones
on GitHub use the same names.

## 0.3.7: Safety & polish

A small, solid release before drafting:

1. **Format guard**: an older SketchCraft opens a newer file read-only instead of silently dropping what it doesn't understand
2. **Subdivide button** and a SubD box starter
3. **Trim keeps nested hardware** and the **Vertical tools layout** (thanks, Kad26)
4. **The test suite in CI**: UI tests on every PR, a test for every tool, unit tests, screenshot comparisons, SketchUp's own test files

## 0.3.8: Drafting

The biggest reason professionals stay on SketchUp is LayOut, and the biggest
complaint about LayOut is that it's slow and loses your dimensions. So:

1. **Big documents stay fast**: A1 size, 50+ pages
2. **Dimensions and viewports stay attached** when the model changes
3. **Line weight and line style per tag and per edge**
4. **.pat hatches per tag**, with colour, thickness, scale and angle
5. **Cut fill per tag** in sections
6. **Opacity per viewport**, for hybrid drawings without fog
7. **Trim, extend and continuous dimensions** on sheets
8. **An interactive sheet editor**
9. **AI drafting**: "dimension this plan", "lay out a permit set"
10. **Tables and text blocks**

## 0.3.9: Texturing

1. **Blocky Beaver** and a **texturing test set** (dice, can, globe, crate, soccer ball): every feature below is built and tested on them
2. **Paint-through** across connected faces
3. **Projection mapping**: planar, box, cylinder, sphere
4. **Position Texture**: move, rotate, scale and skew a texture on a face
5. **UV editor**: seams, unwrap, packing, a 2D UV view, and a **lightmap UV channel**
6. **Texture painting**: paint straight onto a model's texture, in 3D and in the UV editor
7. **Vertex painting**
8. **glTF / GLB export** with UVs, vertex colours and lightmap UVs, plus **FBX export**

Also in 0.3.9: **Wall pull**, **Room mode** (draw rooms, combine and subtract them), a **menu bar**, a
**fixtures and furniture** pack, the **Properties** tab, and **Italian** (thanks, Kad26).

## 0.3.10: Compatibility

1. **Textures in SketchUp 2017–2020 imports** (moved from 0.3.9)
2. **A SketchUp import report**: what came in and what didn't
3. **Save as older SketchUp versions** (researching)
4. **Run the top free SketchUp extensions**, with a compatibility table
5. **Coming from SketchUp Make 2017** guide

## 0.3.14: No extension tax

The add-ons people pay for most, built in:

1. **Round corners** on any edge and corner, concave too (#26)
2. **Loft** between profiles (#27)
3. **Thicken** and **Joint Push/Pull** (#28)
4. **Bend, taper and twist** (#29)
5. **Parametric profiles, railings and stairs** that remember their settings (#30)

Also in 0.3.14:
- **Live render**, our own Enscape-style real-time view (#297).
- **Trace a GIF**, frame by frame, into an animation (#361).
- **Paint in TextureCraft** (#395).
- **Previz, Arch and Layout tabs** with panels for their job (#353).
- The **Vertical layout** using the height (#338).
- **Mouse & trackpad settings** with a SketchUp preset (#402).
- **Render with Blender** finding Blender on Windows, with readable errors (#397).
- A first **dead-code pass** (#404).

## Shipped in 0.3.10: Makers

1. **Fix model**: holes, stray edges, internal faces, reversed faces, merged coplanar faces, in one undoable step
2. **3D printing check** and **3MF export**
3. **Woodworker pack**: cutting diagrams, labels, cost, CNC parts, joinery helpers
4. **Small tools**: Bezier curves, make faces, flatten to a height

## 0.3.15: Big models

1. **Multithreaded** booleans, imports, scene building and exports
2. **Decimate heavy imports**
3. **Instancing and level of detail** in the viewport
4. **Incremental viewport updates**
5. **A public benchmark**, run on every release

## 0.3.16: Your own AI

1. **Bring your own AI**: connect Claude, Cursor or a local model, no credits, with ready-made recipes
2. **An open CC0 asset library**

## 0.3.17: Rendering

1. **AI denoiser**: clean renders in a fraction of the time
2. **GPU path tracing**
3. **HDRI lighting** and **roughness, metalness and normal maps**

## Later: Phone and tablet

SketchCraft already runs on Android: a signed APK for 64-bit phones and tablets ships with every release since 0.3.13,
with the same engine as on a computer, and a phone has a screen made for a thumb. Still to come is iOS. It would use the same `.sketchcraft` files, work offline, and need no
account; F-Droid is the next place to publish it.

## Always

- **Free and open source**, offline, on macOS, Windows and Linux. No subscription,
  no account, no credits.
- **Your files are yours**: open any SketchUp version, save in an open format.
- **Every release is attacked before it ships** (see [SECURITY.md](SECURITY.md)).
