"""Light for a set, the lightmap bake and a preview still.

Lightmap convention (the 3D runtime's set loader, core/scene3d/set.ts, decodes
it; change both together):

- Each static group (one joined mesh object) gets one lightmap on its second
  UV set, the "lightmap" UV map: glTF TEXCOORD_1, three.js `channel = 1`. Its
  first UV set (TEXCOORD_0) stays the material's.
- A texel holds what Cycles bakes for DIFFUSE with direct and indirect light
  and no colour: the diffuse irradiance E over pi, so that albedo times the
  texel is the surface's outgoing light. Call it the irradiance.
- Stored value = irradiance / LIGHTMAP_SCALE (4), clipped to 0..1, then
  sRGB-encoded into an 8-bit RGB PNG: lightmaps/<group>.png, top row first,
  the usual glTF texture orientation (`flipY = false`).
- lightmaps.json maps each group's node name to its file:
  { "<group>": "<group>.png" }.
- The loader reads the PNG as sRGB (back to linear) and sets
  `lightMapIntensity = 4 * Math.PI`: 4 undoes the scale, pi undoes three.js's
  Lambert 1/pi, so a texel lights the surface exactly as Cycles did.
"""
import glob
import json
import math
import os
import time

import bpy
import numpy as np
from mathutils import Vector

from common import V, mat, srgb

LIGHTMAP_SCALE = 4.0
SEED = 0  # Cycles' sampling seed, fixed so a re-bake gives the same lightmaps (see bake()).

# Sky colours (zenith, horizon, ground) as "#rrggbb", and the sky's strength.
TIMES = {
    "morning": ("#7fa4d8", "#f2dcc4", "#5c5650", 0.7),
    "noon": ("#5f8fd6", "#cfe0f2", "#5f5a52", 1.0),
    "afternoon": ("#6a90cc", "#e6e2d8", "#5e574e", 0.9),
    "evening": ("#4a5f96", "#f0b483", "#4a3f3a", 0.5),
    "overcast": ("#b4bcc6", "#d8dce0", "#5a5a58", 1.2),
    "night": ("#0c1428", "#1e2a44", "#0a0a0c", 0.06),
}


# ---------------------------------------------------------------- light

def add_sky(time_of_day="afternoon"):
    """A sky for the bake and the preview: a zenith-to-horizon gradient, one of TIMES.

    The sky lights the set from every side (ambient and bounce); pair it
    with add_sun for direct light and shadows. Neither is exported.
    """
    if time_of_day not in TIMES:
        raise ValueError(f"add_sky: time_of_day is one of {', '.join(TIMES)}, not {time_of_day!r}.")
    zenith, horizon, ground, strength = TIMES[time_of_day]
    world = bpy.data.worlds.new(f"sky_{time_of_day}")
    if world.node_tree is None:  # Blender 4.x makes worlds without nodes
        world.use_nodes = True
    nodes = world.node_tree.nodes
    links = world.node_tree.links
    background = next(n for n in nodes if n.bl_idname == "ShaderNodeBackground")
    coords = nodes.new("ShaderNodeTexCoord")
    xyz = nodes.new("ShaderNodeSeparateXYZ")
    height = nodes.new("ShaderNodeMapRange")  # view direction z, -1..1 -> 0..1
    height.inputs["From Min"].default_value = -1.0
    height.inputs["From Max"].default_value = 1.0
    ramp = nodes.new("ShaderNodeValToRGB")
    stops = ramp.color_ramp.elements
    stops[0].position, stops[0].color = 0.0, (*srgb(ground), 1)
    stops[1].position, stops[1].color = 1.0, (*srgb(zenith), 1)
    stops.new(0.5).color = (*srgb(horizon), 1)
    links.new(coords.outputs["Generated"], xyz.inputs["Vector"])
    links.new(xyz.outputs["Z"], height.inputs["Value"])
    links.new(height.outputs["Result"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], background.inputs["Color"])
    background.inputs["Strength"].default_value = strength
    bpy.context.scene.world = world
    return world


def add_sun(direction, energy, color="#fff1de", angle=1.5):
    """A sun shining along layout `direction` (where its light travels, e.g. (1, -2, -1)).

    `energy` is Blender's sun strength (irradiance, about 2 to 6 for daylight
    with add_sky); `angle` (degrees) softens the shadow edges.
    """
    data = bpy.data.lights.new("sun", "SUN")
    data.energy = energy
    data.color = srgb(color)
    data.angle = math.radians(angle)
    obj = bpy.data.objects.new("sun", data)
    bpy.context.scene.collection.objects.link(obj)
    obj.rotation_euler = V(*direction).to_track_quat("-Z", "Y").to_euler()
    return obj


# ---------------------------------------------------------------- bake

def _device(scene):
    """The first GPU backend Cycles finds, else the CPU."""
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
        try:
            prefs.compute_device_type = kind
        except TypeError:  # not built into this Blender
            continue
        devices = [d for d in prefs.get_devices_for_type(kind) if d.type == kind]
        if devices:
            for d in prefs.devices:
                d.use = d.type == kind
            scene.cycles.device = "GPU"
            return kind
    prefs.compute_device_type = "NONE"
    scene.cycles.device = "CPU"
    return "CPU"


def _lightmap_size(obj):
    """Texels per side: obj["lightmap_size"] if set, else about 48 per metre of surface, 256..2048."""
    if "lightmap_size" in obj:
        return int(obj["lightmap_size"])
    scale = obj.matrix_world.to_scale()
    area = sum(p.area for p in obj.data.polygons) * abs(scale.x * scale.y * scale.z) ** (2 / 3)
    side = max(1.0, math.sqrt(area)) * 48
    return int(min(2048, max(256, 2 ** math.ceil(math.log2(side)))))


def _select_only(obj):
    for o in bpy.context.view_layer.objects:
        o.select_set(o == obj)
    bpy.context.view_layer.objects.active = obj


def _unwrap(obj, size):
    """A non-overlapping "lightmap" UV map as the mesh's second UV set."""
    me = obj.data
    if "lightmap" not in me.uv_layers:
        if len(me.uv_layers) > 1:
            raise RuntimeError(
                f"{obj.name} has {len(me.uv_layers)} UV maps; a baked group keeps one, the lightmap becomes the second."
            )
        if len(me.uv_layers) == 0:
            me.uv_layers.new(name="UVMap")
        me.uv_layers.new(name="lightmap")
    me.uv_layers.active = me.uv_layers["lightmap"]
    _select_only(obj)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    margin = 2.5 / size
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=margin, area_weight=0.0, scale_to_bounds=False)
    bpy.ops.uv.pack_islands(margin=margin, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")


def _save_encoded(img, path):
    """Write a float bake as the stored lightmap (see the convention above)."""
    px = np.empty(len(img.pixels), dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    rgb = np.clip(px[:, :3] / LIGHTMAP_SCALE, 0, 1)
    enc = np.where(rgb <= 0.0031308, rgb * 12.92, 1.055 * np.power(rgb, 1 / 2.4) - 0.055)
    out = bpy.data.images.new(os.path.basename(path), img.size[0], img.size[1], alpha=False)
    out.colorspace_settings.name = "Non-Color"  # already encoded: save the numbers as they are
    out.pixels.foreach_set(np.concatenate([enc, np.ones((enc.shape[0], 1), dtype=np.float32)], axis=1).ravel())
    out.filepath_raw = path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)


def clear_lightmaps(out_dir):
    """Remove lightmaps/*.png from an earlier build and write an empty lightmaps.json; return how many were removed."""
    files = glob.glob(os.path.join(out_dir, "lightmaps", "*.png"))
    for file in files:
        os.remove(file)
    _write_json(os.path.join(out_dir, "lightmaps.json"), {})
    return len(files)


def _write_json(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as f:
        json.dump(data, f, indent=2, sort_keys=True)
        f.write("\n")


def bake(statics, out_dir, samples=96):
    """Bake each static group's light into out_dir/lightmaps/<group>.png and write out_dir/lightmaps.json.

    `statics` is the list build() returns: mesh objects, one lightmap each,
    named by the object (its glTF node name).
    """
    groups = [o for o in statics if o is not None]
    for o in groups:
        if o.type != "MESH":
            raise RuntimeError(f"A static group must be a mesh (join it), not {o.type.lower()} {o.name}.")
    clear_lightmaps(out_dir)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    device = _device(scene)
    scene.cycles.samples = samples
    scene.cycles.seed = SEED
    scene.cycles.use_animated_seed = False
    # Cycles does not denoise bakes: smooth light needs samples. On the CPU a
    # re-bake is byte-identical; on a GPU a few texels may differ by one level.
    scene.render.bake.margin = 6
    scene.render.bake.use_pass_direct = True
    scene.render.bake.use_pass_indirect = True
    scene.render.bake.use_pass_color = False
    print(f"BAKE {len(groups)} group(s), {samples} samples on {device}", flush=True)

    result = {}
    for obj in groups:
        started = time.monotonic()
        size = _lightmap_size(obj)
        _unwrap(obj, size)
        if not obj.data.materials:
            obj.data.materials.append(mat("runcast_default", "#cccccc"))
        img = bpy.data.images.new(f"lightmap_{obj.name}", size, size, float_buffer=True)
        nodes = []
        for m in {m for m in obj.data.materials if m is not None}:
            if m.node_tree is None:
                m.use_nodes = True
            n = m.node_tree.nodes.new("ShaderNodeTexImage")
            n.image = img
            m.node_tree.nodes.active = n
            nodes.append((m, n))
        _select_only(obj)
        print(f"BAKE {obj.name} {size}x{size}", flush=True)
        bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, uv_layer="lightmap", margin=6, use_clear=True)
        file = f"{obj.name}.png"
        _save_encoded(img, os.path.join(out_dir, "lightmaps", file))
        for m, n in nodes:
            m.node_tree.nodes.remove(n)
        bpy.data.images.remove(img)
        # The material's UVs stay first (TEXCOORD_0), the lightmap second (TEXCOORD_1).
        obj.data.uv_layers.active = obj.data.uv_layers[0]
        result[obj.name] = file
        print(f"BAKE {obj.name} done in {time.monotonic() - started:.1f}s", flush=True)
    _write_json(os.path.join(out_dir, "lightmaps.json"), result)
    return result


# ---------------------------------------------------------------- preview

def _set_view_transform(scene):
    for name in ("AgX", "Filmic", "Standard"):
        try:
            scene.view_settings.view_transform = name
            return
        except TypeError:
            continue


def preview(path):
    """A Cycles still of the whole set from the front, above and to the right, to check proportions."""
    scene = bpy.context.scene
    meshes = [o for o in scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError("preview: the set has no meshes.")
    bpy.context.view_layer.update()
    corners = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
    low = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    high = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    centre = (low + high) / 2
    radius = max((high - low).length / 2, 0.5)

    scene.render.engine = "CYCLES"
    _device(scene)
    scene.cycles.samples = 32
    scene.cycles.seed = SEED
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    _set_view_transform(scene)
    cam_data = bpy.data.cameras.new("preview")
    cam_data.lens = 35
    cam = bpy.data.objects.new("preview", cam_data)
    scene.collection.objects.link(cam)
    toward = V(0.8, 0.6, 1.0).normalized()
    cam.location = centre + toward * radius * 2.6
    cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    scene.render.filepath = os.path.abspath(path)
    scene.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)
    scene.camera = None
    bpy.data.objects.remove(cam, do_unlink=True)
    bpy.data.cameras.remove(cam_data)
    print("BUILD preview", os.path.abspath(path), flush=True)
