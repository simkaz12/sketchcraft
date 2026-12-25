# SketchCraft's one-click Blender render (#318).
#
# SketchCraft runs this inside Blender, in the background:
#
#     blender -b --factory-startup --python render.py -- scene.json
#
# scene.json says where the model is (a .glb SketchCraft just wrote), where the camera stands, where the sun is, how
# big a picture to make, how many samples, and where to write the PNG. This script builds that scene in an empty
# Blender, renders it with Cycles, and saves the PNG (and the scene as a .blend, to open in Blender afterwards).
#
# It's meant to be read and changed: everything SketchCraft asks for is in `cfg`, and each step below is one block.
# Lines starting with "SKETCHCRAFT:" are read back by SketchCraft to show progress.

import glob
import json
import math
import os
import sys

import bpy
from mathutils import Vector


def say(*parts):
    print("SKETCHCRAFT:", *parts, flush=True)


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if not args:
    raise SystemExit("usage: blender -b --python render.py -- scene.json")
with open(args[0], encoding="utf-8") as f:
    cfg = json.load(f)

# ---- an empty scene with the model in it --------------------------------------------------------------------------
say("importing the model")
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
anim = cfg.get("animation")  # set for a video: {start, end, fps, mp4, preview}
if anim:
    # the importer places each key at time x frame rate, so the rate is set first
    scene.render.fps = max(1, int(round(float(anim["fps"]))))
    scene.render.fps_base = scene.render.fps / float(anim["fps"])
bpy.ops.import_scene.gltf(filepath=cfg["glb"])
# glTF is Y-up; the importer turns it back to Blender's Z-up, which is SketchCraft's own axes (Z up, Y north).

# ---- the animation: real keyframes on the objects ------------------------------------------------------------------
# The .glb SketchCraft wrote carries one clip: every animated group or component is a node (nested the way they are in
# SketchCraft, each turning about the centre of its box) with its location, rotation and scale keyed at every frame, which
# the importer makes into keyframes on the objects. A hidden object is a scale of zero there; here it also gets
# hide_render and hide_viewport keys (held, never blended) on it and on everything inside it.
def key_animation(first, last):
    animated = [o for o in scene.objects if o.animation_data and o.animation_data.action]
    for ob in animated:
        scales = [fc for fc in ob.animation_data.action.fcurves if fc.data_path == "scale"]
        for fc in ob.animation_data.action.fcurves:
            for kp in fc.keyframe_points:
                kp.interpolation = "LINEAR"
        if len(scales) < 3:
            continue
        targets = [ob] + list(ob.children_recursive)
        shown = None
        for f in range(first, last + 1):
            hidden = all(abs(fc.evaluate(f)) < 1e-6 for fc in scales)
            if hidden == shown:
                continue
            shown = hidden
            for t in targets:
                t.hide_render = hidden
                t.hide_viewport = hidden
                t.keyframe_insert("hide_render", frame=f)
                t.keyframe_insert("hide_viewport", frame=f)
    for ob in scene.objects:
        if ob.animation_data and ob.animation_data.action:
            for fc in ob.animation_data.action.fcurves:
                if fc.data_path in ("hide_render", "hide_viewport"):
                    for kp in fc.keyframe_points:
                        kp.interpolation = "CONSTANT"
    say("animated objects:", len(animated))


if anim:
    # the clip starts at the animation's range start, which is frame `shift` of the Animate tab's count: Blender's frames
    # count from there, so the same moments are rendered
    shift = int(round(float(anim.get("shift", 0))))
    scene.frame_start, scene.frame_end = int(anim["start"]) - shift, int(anim["end"]) - shift
    key_animation(scene.frame_start, scene.frame_end)
    scene.frame_set(scene.frame_start)

# ---- the section cut: what is behind the plane is see-through, and the cut surfaces are filled ------------------------
# It is done in the materials, not the shapes, so a video's moving parts are cut where they are at every frame, and the
# cut can be moved or removed in the saved scene (the "Section cut" nodes).
def add_cut(cut):
    origin, keep = Vector(cut["origin"]), Vector(cut["keep"])
    bare = None
    for ob in scene.objects:
        if ob.type == "MESH":
            if not ob.data.materials:
                ob.data.materials.append(None)
            for slot in ob.material_slots:
                if slot.material is None:
                    if bare is None:
                        bare = bpy.data.materials.new("Default")
                        bare.use_nodes = True
                    slot.material = bare
    for mat in bpy.data.materials:
        mat.use_nodes = True
        mn, ml = mat.node_tree.nodes, mat.node_tree.links
        out = next((n for n in mn if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
        if out is None or not out.inputs["Surface"].is_linked:
            continue
        surface = out.inputs["Surface"].links[0].from_socket
        place = mn.new("ShaderNodeNewGeometry")
        side = mn.new("ShaderNodeVectorMath")
        side.operation = "DOT_PRODUCT"
        side.inputs[1].default_value = keep
        kept = mn.new("ShaderNodeMath")
        kept.operation = "GREATER_THAN"
        kept.inputs[1].default_value = origin.dot(keep) - 1e-5
        gone = mn.new("ShaderNodeBsdfTransparent")
        mix = mn.new("ShaderNodeMixShader")
        mix.label = kept.label = "Section cut"
        ml.new(place.outputs["Position"], side.inputs[0])
        ml.new(side.outputs["Value"], kept.inputs[0])
        ml.new(kept.outputs["Value"], mix.inputs[0])
        ml.new(gone.outputs["BSDF"], mix.inputs[1])
        ml.new(surface, mix.inputs[2])
        ml.new(mix.outputs["Shader"], out.inputs["Surface"])
    # (each see-through layer in front of the cut counts as one)
    scene.cycles.transparent_max_bounces = 256


if cfg.get("cut"):
    add_cut(cfg["cut"])
    for i, cap in enumerate(cfg.get("caps") or []):
        mesh = bpy.data.meshes.new("Section fill")
        verts = [p for t in cap["tris"] for p in t]
        mesh.from_pydata(verts, [], [(k, k + 1, k + 2) for k in range(0, len(verts), 3)])
        fill = bpy.data.materials.new("Section fill")
        fill.use_nodes = True
        p = fill.node_tree.nodes["Principled BSDF"]
        linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in cap["color"]]
        p.inputs["Base Color"].default_value = (*linear, 1.0)
        p.inputs["Roughness"].default_value = 1.0
        mesh.materials.append(fill)
        scene.collection.objects.link(bpy.data.objects.new("Section fill", mesh))
    say("section cut")

# ---- the camera: where SketchCraft's view is ----------------------------------------------------------------------
eye, target = Vector(cfg["eye"]), Vector(cfg["target"])
cam_data = bpy.data.cameras.new("SketchCraft view")
cam_data.sensor_fit = "VERTICAL"
cam_data.angle_y = math.radians(cfg.get("fov", 45.0))
cam_data.clip_start = 0.01
cam_data.clip_end = 100000.0
cam = bpy.data.objects.new("SketchCraft view", cam_data)
scene.collection.objects.link(cam)
cam.location = eye
cam.rotation_euler = (target - eye).to_track_quat("-Z", "Y").to_euler()
scene.camera = cam
# a keyed camera: where it is at every frame, as keyframes of Blender's own (they can be edited in the saved scene)
cameras = (anim or {}).get("cameras") or []
if cameras:
    cam.rotation_mode = "QUATERNION"
    turn = None
    for i, c in enumerate(cameras):
        at, to = Vector(c["eye"]), Vector(c["target"])
        q = (to - at).to_track_quat("-Z", "Y")
        # the short way round from the frame before
        if turn is not None and q.dot(turn) < 0:
            q.negate()
        turn = q
        cam.location, cam.rotation_quaternion = at, q
        cam_data.angle_y = math.radians(c["fov"])
        f = scene.frame_start + i
        cam.keyframe_insert("location", frame=f)
        cam.keyframe_insert("rotation_quaternion", frame=f)
        cam_data.keyframe_insert("lens", frame=f)
    say("camera keys:", len(cameras))
    scene.frame_set(scene.frame_start)

# ---- the sun, and a sky to match (or an HDRI, which is the light itself) ----------------------------------------------------------------------------------
to_sun = Vector(cfg["sun"]).normalized()  # pointing at the sun
sun_data = bpy.data.lights.new("Sun", "SUN")
hdri = cfg.get("hdri")  # {path, rotation (degrees, counter-clockwise seen from above), strength}: the picture is the light
sun_data.energy = 0.0 if hdri else float(cfg.get("sun_strength", 2.0))  # (the sun is in the picture)
sun_data.angle = math.radians(0.6)  # soft-edged shadows, like a real sun
# warmth: -1 a cool blue-hour light, 0 white daylight, 1 a warm golden-hour light
warmth = max(-1.0, min(1.0, float(cfg.get("warmth", 0.0))))
WARM, COOL = (1.0, 0.68, 0.42), (0.62, 0.78, 1.0)
tint = WARM if warmth > 0 else COOL
sun_data.color = tuple(1.0 + (c - 1.0) * abs(warmth) for c in tint)
sun = bpy.data.objects.new("Sun", sun_data)
scene.collection.objects.link(sun)
sun.rotation_euler = (-to_sun).to_track_quat("-Z", "Y").to_euler()

world = bpy.data.worlds.new("SketchCraft sky")
scene.world = world
world.use_nodes = True
nodes, links = world.node_tree.nodes, world.node_tree.links
background = nodes.get("Background")
background.inputs["Strength"].default_value = float(cfg.get("sky_strength", 0.15))
if hdri:
    # Blender's equirectangular world is laid the way SketchCraft's own renders lay it (the middle of the picture looks along +X),
    # so only the turn is added. A Mapping node turns the lookup, which turns the picture the other way: hence the minus.
    env = nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(hdri["path"])
    coords = nodes.new("ShaderNodeTexCoord")
    mapping = nodes.new("ShaderNodeMapping")
    mapping.inputs["Rotation"].default_value = (0.0, 0.0, -math.radians(float(hdri.get("rotation", 0.0))))
    links.new(coords.outputs["Generated"], mapping.inputs["Vector"])
    links.new(mapping.outputs["Vector"], env.inputs["Vector"])
    links.new(env.outputs["Color"], background.inputs["Color"])
    # Keep the HDRI at its own strength after sunset. Artificial lighting turns off both outdoor sources.
    lamps_only = cfg.get("sun_strength") == 0 and cfg.get("sky_strength") == 0
    background.inputs["Strength"].default_value = 0.0 if lamps_only else float(hdri.get("strength", 1.0))
    if cfg.get("background"):
        # a plain backdrop where the camera sees the sky, the picture still lights the model
        light = nodes.new("ShaderNodeLightPath")
        mix = nodes.new("ShaderNodeMixShader")
        plain = nodes.new("ShaderNodeBackground")
        r, g, b = cfg["background"]
        plain.inputs["Color"].default_value = (r, g, b, 1.0)
        links.new(light.outputs["Is Camera Ray"], mix.inputs["Fac"])
        links.new(background.outputs["Background"], mix.inputs[1])
        links.new(plain.outputs["Background"], mix.inputs[2])
        links.new(mix.outputs["Shader"], nodes["World Output"].inputs["Surface"])
elif cfg.get("background"):
    r, g, b = cfg["background"]
    background.inputs["Color"].default_value = (r, g, b, 1.0)
else:
    try:
        sky = nodes.new("ShaderNodeTexSky")
        sky.sky_type = "NISHITA"
        sky.sun_disc = False  # the sun lamp is the sun
        sky.sun_elevation = math.asin(max(-1.0, min(1.0, to_sun.z)))
        sky.sun_rotation = math.atan2(to_sun.x, to_sun.y)
        links.new(sky.outputs["Color"], background.inputs["Color"])
    except Exception as e:  # an older or newer Blender without this sky: a plain blue one
        say("plain sky:", e)
        background.inputs["Color"].default_value = (0.55, 0.7, 0.9, 1.0)

# ---- the ground: a big plane under the model ----------------------------------------------------------------------
if cfg.get("ground", True):
    lo = min((o.matrix_world @ Vector(c)).z for o in scene.objects if o.type == "MESH" for c in o.bound_box) if any(o.type == "MESH" for o in scene.objects) else 0.0
    size = max(200.0, (eye - target).length * 20.0)
    bpy.ops.mesh.primitive_plane_add(size=size, location=(target.x, target.y, lo - 0.002))
    ground = bpy.context.active_object
    ground.name = "Ground"
    mat = bpy.data.materials.new("Ground")
    mat.use_nodes = True
    r, g, b = cfg.get("ground_color", [0.55, 0.55, 0.52])
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (r, g, b, 1.0)
    mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    ground.data.materials.append(mat)

# ---- haze: a box of thin, slightly blue mist round the scene ------------------------------------------------------
# `haze` is how much of what is three times the camera's distance away the mist hides: 0 none, 1 nearly all.
# A box rather than the world's volume, so the sky above still shows through.
HAZE_REACH = 3.0  # in camera distances: where `haze` is measured
HAZE_BOX = 10.0  # and how far the mist reaches
HAZE_MOST = 0.95
HAZE_TALL = 0.08  # its height, of its reach: low, so the sky overhead stays clear
haze = max(0.0, min(1.0, float(cfg.get("haze", 0.0))))
if haze > 0.0:
    d = max(1.0, (eye - target).length)
    reach = max(50.0, d * HAZE_BOX)
    density = -math.log(1.0 - haze * HAZE_MOST) / (d * HAZE_REACH)  # how much it thins the light per metre
    floor = min(eye.z, target.z) - 1.0
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(target.x, target.y, floor + reach * HAZE_TALL / 2))
    box = bpy.context.active_object
    box.name = "Haze"
    box.scale = (reach * 2.0, reach * 2.0, reach * HAZE_TALL)
    mist = bpy.data.materials.new("Haze")
    mist.use_nodes = True
    mn, ml = mist.node_tree.nodes, mist.node_tree.links
    mn.remove(mn["Principled BSDF"])
    vol = mn.new("ShaderNodeVolumePrincipled")
    vol.inputs["Color"].default_value = (0.95, 0.96, 1.0, 1.0)
    vol.inputs["Density"].default_value = density
    vol.inputs["Anisotropy"].default_value = 0.3  # a glow toward the sun
    ml.new(vol.outputs["Volume"], mn["Material Output"].inputs["Volume"])
    box.data.materials.append(mist)
    box.visible_shadow = False  # the mist doesn't shade the model

# ---- Cycles -------------------------------------------------------------------------------------------------------
scene.render.engine = "CYCLES"
scene.cycles.samples = int(cfg.get("samples", 64))
scene.cycles.use_denoising = bool(cfg.get("denoise", True))
scene.cycles.use_adaptive_sampling = True
scene.render.resolution_x = int(cfg["width"])
scene.render.resolution_y = int(cfg["height"])
scene.render.resolution_percentage = 100
scene.render.film_transparent = False
scene.view_settings.exposure = math.log2(max(0.01, float(cfg.get("exposure", 1.0))))
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = cfg["png"]

# the graphics card when there is one (Metal on a Mac, OptiX / CUDA on NVIDIA, HIP on AMD, oneAPI on Intel)
device = "CPU"
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("METAL", "OPTIX", "CUDA", "HIP", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:
            continue
        prefs.get_devices()
        gpus = [d for d in prefs.devices if d.type != "CPU"]
        if gpus:
            for d in prefs.devices:
                d.use = True
            device = kind
            break
except Exception as e:
    say("no graphics card for Cycles:", e)
scene.cycles.device = "GPU" if device != "CPU" else "CPU"
say("rendering on", device, f"{scene.render.resolution_x}x{scene.render.resolution_y}", scene.cycles.samples, "samples")

# ---- render, and keep the scene ------------------------------------------------------------------------------------
if anim:
    # Blender writes the .mp4 itself (H.264); after each frame the newest picture is kept for the app's preview
    im = scene.render.image_settings
    im.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "HIGH"
    scene.render.ffmpeg.ffmpeg_preset = "GOOD"
    scene.render.ffmpeg.audio_codec = "NONE"
    scene.render.filepath = os.path.splitext(anim["mp4"])[0] + "-"
    total = scene.frame_end - scene.frame_start + 1
    finished = {"n": 0}

    def after_frame(sc, *_):
        finished["n"] += 1
        try:
            img = bpy.data.images["Render Result"]
            old = sc.render.image_settings.file_format
            sc.render.image_settings.file_format = "PNG"
            img.save_render(anim["preview"], scene=sc)
            sc.render.image_settings.file_format = old
        except Exception as e:
            say("no preview:", e)
        say(f"frame {finished['n']} of {total}")

    bpy.app.handlers.render_post.append(after_frame)
    say("frame 0 of", total)
    bpy.ops.render.render(animation=True)
    # Blender names a movie with its frame range; the app asks for one name
    made = sorted(glob.glob(os.path.splitext(anim["mp4"])[0] + "-*.mp4"))
    if not made:
        raise SystemExit("Blender made no video")
    os.replace(made[-1], anim["mp4"])
    say("saved", anim["mp4"])
else:
    bpy.ops.render.render(write_still=True)
    say("saved", cfg["png"])
if cfg.get("blend"):
    bpy.ops.wm.save_as_mainfile(filepath=cfg["blend"], compress=True)
    say("scene", cfg["blend"])
say("done")
