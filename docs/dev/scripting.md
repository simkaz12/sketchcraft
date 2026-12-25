# Scripting and the CLI

Everything SketchCraft does is a JSON command. The mouse, the CLI, plugins and
AI agents all send the same ones, so a script reproduces exactly what you'd do
by hand.

## A script

One command per line (`.jsonl`). Lines starting with `#` are comments. Units
are meters, Z is up. `"as": "name"` remembers a result's id; use `"@name"`
later.

```json
{"cmd":"rect","from":[0,0,0],"to":[8,12,0],"as":"lot"}
{"cmd":"pushpull","face":"@lot","distance":6}
{"cmd":"insert","asset":"door","at":[3.5,0,0]}
{"cmd":"dimension","from":[0,-1,0],"to":[8,-1,0],"offset":[0,0,-1]}
{"cmd":"render","out":"house.png","view":"iso"}
```

Every reply is JSON with `"ok": true` (and whatever the command returns, such
as `face`, `group` or `instance` ids) or `"ok": false` with an `error`.

## The CLI

Download `sketchcraft-cli-<platform>.zip` from the releases, or build it
(`cargo build --release -p sketchcraft-core`; the binary is
`target/release/sketchcraft`).

```sh
sketchcraft run examples/craftsman_house.jsonl     # run a script
sketchcraft serve                                  # JSON lines in, JSON lines out (stdio)
sketchcraft mcp --doc model.sketchcraft            # MCP server for AI agents
sketchcraft bridge                                 # the app's UI in a browser (localhost)
```

The `examples/` folder has full models built this way: a Craftsman house, a
townhouse, a row of houses, a retail center and the asset lineup.

## Commands

| Area | Commands |
| --- | --- |
| Draw | `rect`, `polygon`, `polygons` (many at once), `line`, `circle`, `arc`, `offset`, `text_3d` |
| Shape | `pushpull`, `follow_me`, `loft`, `bevel`, `round_corner`, `divide`, `slice`, `subd`, `subdivide`, `cage_edit`, `decimate` |
| Transform | `move` (faces, edges, groups, components or single points), `rotate`, `scale`, `duplicate`, `array`, `copy`, `flip` |
| Solids | `solid` (union, subtract, intersect, trim, split, outer shell), `intersect` |
| Organize | `begin_group` / `end_group`, `group`, `triangles` (the world-space triangles of groups and placements), `ungroup`, `set_parent`, `lock`, `edit` / `close`, `make_component`, `place` (`center`, `tilt`), `place_many` (many placements of one component at once: each `{at, up, rotate, scale}`, up to 5000), `polygons` (many flat faces at once; with `exact: true` each is made as given: its winding kept, so a flat face looking down stays down, and never cut into a flat face beside it, for building a closed shell), `path_points` (the ordered points of connected edges), `explode`, `make_unique` (`ids`, or one `id`), `replace_component` (`ids` and a `component` in the model or a built-in `asset`; `align`: `auto`, the default, decides per placement: a door or window keeps its depth on the wall and its head height, but its bottom never goes below the foot of that wall; a part whose nearest container is a component keeps its top centre; one at the model root or whose nearest container is a group keeps its bottom centre. `top` and `bottom` force the top or bottom centre of each part's own bounding box, as placed (a flipped part's drawn top or bottom; on a part lying on its side these are not its highest and lowest points); `origin` puts origin on origin, as SketchUp does. A part with nothing drawn, or one whose inner formulas read `parent!x/y/z/rot*`, goes origin to origin), `components`, `rename`, `connected`, `same_as`, `entities` (read-only: what is in the open group: `faces` with `area`, `material`, `tag`; `edges` with `length`, `curve`; `groups`; `instances`; `kinds` limits it, each list stops at 100,000) |
| Components | `component_cuts`, `component_face_me`, `set_attrs`, `options` |
| Library | `insert` (door, window, garage_door, tree, palm, car, streetlight, bench, hydrant, person, beaver; the texturing test set dice, can, globe, crate, soccer_ball; scale figures walker, shopper, jogger, child, dog_walker, stroller, wheelchair, cyclist, car_flat, suv_flat), `assets`, `wall`, `stairs`, `roof`, `column`, `library`, `save_to_library`, `replace_component_file` (`ids` and a library file `path`; `align` as for `replace_component`) |
| Paint | `paint` (a color or material), `material` (color, texture, roughness, metalness, glass, emission), `texture`, `opacity`, `finish` (`opacity` 0.05–1 makes just what is picked see-through) |
| Visibility | `hide`, `unhide`, `tag`, `tag_visible`, `tag_color`, `rename_tag`, `soften`, `weld`, `explode_curve`, `curve_points`, `curve_edit` |
| Notes and views | `dimension`, `dimension_edit`, `text`, `guide`, `clear_guides`, `save_view`, `show_view`, `delete_view`, `section`, `section_plane`, `section_off`, `set_axes`, `align_axes` |
| Terrain and site | `terrain_from_contours`, `terrain_grid`, `smoove`, `stamp`, `drape`, `flip_edge`, `add_location`, `environment`, `sun` |
| Photos and scans | `match_photo`, `photo_solve`, `project_photo`, `import_cloud`, `cloud`, `cloud_data`, `photo_scan`, `photo_scan_status`, `photo_scan_stop`, `photo_scan_info`, `import_scan` |
| Inspect | `info`, `faces`, `pick`, `parts`, `parts_layout`, `quantities` (area, edge length and the volume of solids per group, component and loose geometry), `plugin_data` (a small text a plugin keeps in the model), `volume`, `report`, `classify`, `units`, `check` |
| Pictures and video | `render`, `photoreal`, `animate`, `timeline`, `timeline_frames`, `export_sheets` (a PDF of the saved sheets), `blueprint` |
| Animation | `anim_key` (keys groups and components; `camera: true` keys the camera at an `eye`, `target` and `fov`, or at a saved `view`), `anim_clear`, `anim_range`, `anim_show`, `anim_info`, `anim_eval`, `anim_curve`, `anim_export` and `anim_render` (seen through the keyed camera; `fixed_camera: true` stays with one) |
| Drawing sheets (saved in the model) | `sheets` (makes sheets from a page description), `sheet_add`, `sheet_edit`, `sheet_delete`, `viewport_add`, `viewport_edit`, `viewport_look` (orbit, pan and zoom the model inside a viewport), `sheet_item_delete`, `sheet_dim` (two anchors, or more for a chain), `sheet_reattach`, `sheet_line`, `sheet_trim`, `sheet_extend`, `sheet_offset`, `sheets_info`, `viewport_points`, `dimension_auto`, `layout_preset`, `sheet_render` (a sheet as a PNG) |
| Files | `new` (optionally with a `figure`), `save`, `open`, `import_skp`, `import_layout`, `import_dxf`, `import_dwg`, `import_ifc`, `import_fbx`, `import_stl`, `import_3mf`, `import_obj`, `export_glb`, `export_fbx`, `export_obj`, `export_stl`, `export_dae`, `skp_export_report` (read-only counts under `report.geometry`, `report.changed`, `report.omitted`), `export_skp` (experimental SketchUp 2026 copy, new path only), `export_dxf`, `export_view_dxf` (flat 2D lines of one parallel view), `export_dwg`, `export_ifc`, `export_pdf`, `raise_walls` |
| Plugins | `plugins`, `plugin_enable`, `install_plugin` (`preview: true` describes a plugin without installing it; replacing an installed one needs `replace: true`), `pack_plugin` (`files: {"plugin.json": …, "main.js": …}` to a checked .zip, at `path` or as base64), `remove_plugin` |

Scripts, the CLI and the app run every command. Plugin code and AI agents run
under a narrower allowlist (see [Security](../SECURITY.md)); every caller's numbers
(within +/-1e9), strings and paths are checked.
| History | `undo`, `redo` |
| Backups (the app only: not plugins or agents) | `list_backups`, `restore_backup` (`kind`: `backup`/`unsaved`/`damaged`, `name`, `mode`: `replace` or `copy`) |

### `check`: measured facts about a model

`{"cmd":"check"}` (or `{"cmd":"check","group":ID,"tolerance":0.01}` for one group and what is inside it) is read-only: it
changes nothing, takes no time-dependent input and gives the same answer for the same model. Agents may run it. It is what
the minimodel eval and the AI box test claims against ("three bedrooms", "every room has a door", "the shed is closed").

| Field | What it holds |
| --- | --- |
| `bounds`, `groups` | the overall box, and `min`/`max`/`size`/`closed` for every group (with its subgroups) |
| `parts` | the model cut into parts: each connected shell of faces in a group (or loose geometry), and each placed component; `closed` per part |
| `counts` | groups and components by name, `doors`, `windows`, `stairs` |
| `stairs` | each stair group: `rise_m`, `steps`, `step_rise_m` |
| `rooms` | `count`, `list` (name, level, `area_m2`, size, `enclosed`, `exterior_door`, `connects_to`, `reachable`), `connections` (with doorway width), `levels`, `unreachable`, `all_reachable`, `all_enclosed` |
| `solids` | parts that are not flat sheets: `closed` vs `open` (with `open_edges`) |
| `floating` | parts resting on nothing: not on the ground (z = 0) and not touching, directly or through other parts, anything that is |
| `overlaps` | parts whose boxes penetrate by more than the tolerance and whose surfaces really meet (`pairs`), and those that only the boxes say (`bbox_only`) |
| `problems`, `clean` | the above as sentences, and whether there were none |

Rooms are the groups on the "Rooms" tag with a floor (`floorplan_build` and Room mode make them). A doorway is where a short
walk through the wall touches no face at knee height and at head height; walls not along x or y are not seen, and the roof is
not considered. Lists are capped (200 items) and past 2000 shells the parts are whole groups (`caps`).

### `decimate`: fewer triangles, the same shape

`{"cmd":"decimate","ids":[...],"ratio":0.05}` (or `"triangles":N` for a count over everything named) cuts the triangles
of heavy imported meshes (furniture, scans, entourage) by quadric error metric edge collapse (Garland and Heckbert), in one
undo step. `ids` are groups (with what is nested in them), faces, placed components or component definitions: a definition
is simplified once and every placement of it gets the result. `dry_run: true` only counts (`triangles_before`, and the
count it would aim for as `triangles_after`). Agents and plugins may run it.

- **Kept:** open boundaries, material borders and texture seams (a plane across each is added to the points' quadrics, so
  leaving one costs a lot), sharp edges and corners (two planes meet there, so the quadrics hold them), faces' sides (nothing
  turns over: a collapse that would turn a triangle by more than about 78 degrees is not done, and one that would pinch the
  surface is not either), texture coordinates and vertex colours (read off each old triangle's own plane at the new place),
  and the model around it: points shared with faces or lines outside the selection never move or disappear.
- **Faces come back as polygons.** The model keeps planar polygons, so neighbouring triangles in one plane (and one picture
  mapping and material) are joined again wherever they make one outline; anything else stays triangles. A faceted table of
  18,432 triangles comes back as 36 faces.
- **Reply:** `triangles_before`, `triangles_after`, `faces_before`, `faces_after`, `pieces` (meshes simplified: one per group,
  per component definition, or per set of faces), `definitions`, `max_error` (the largest collapse's error, as a distance in
  metres: how far the new point sat from the planes around the two it replaced) and `skipped` (what was left alone and why: locked groups, groups a building tool made, subdivision objects, meshes
  under 12 triangles).
- **Limits:** a collapse stops short of the target when nothing more may be collapsed (borders, seams and pinned points
  hold), so `triangles_after` can be above the target; non-manifold edges (three faces on one edge) pin their points; a mesh
  with texture seams everywhere keeps them (each is an edge the surface must keep), so a heavily seamed scan reaches the
  target less far than a smooth one. Hidden faces and each material stay as they were; a face's `tex` placement stays only
  where the face still lies in the same plane. The measurement tools are `core/src/shapecheck.rs` (surface distance and
  silhouette overlap) and `docs/dev/big-models-benchmark.md` ("After #32").

The engine's own list (and each command's fields) lives in
[core/src/commands/command.rs](../../core/src/commands/command.rs): every command is one
variant of the `Command` enum, with a doc comment.
