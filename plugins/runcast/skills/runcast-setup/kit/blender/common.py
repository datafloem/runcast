"""Helpers a scene's set/build.py models its set with (Blender 4.2 or later).

Layout coordinates are the 3D runtime's: three.js metres, +Y up, the front of
the set toward +Z. Blender is +Z up, so `V(x, y, z)` maps a layout point to
Blender (x, -z, y), and the glTF export (+Y up) maps it back: an object placed
at layout (1, 0, -2) loads in the runtime at (1, 0, -2).

    from common import box, empty, join, mat, plane

    def build(layout):
        floor = plane("floor", 12, 8, (0, 0, 0), mat("floor", "#b8b4aa"), facing="+Y")
        counter = box("counter", (2.4, 1.0, 0.7), (0, 0, -1), mat("wood", "#8a6a4a"), bevel=0.02)
        empty("anchor_counter", (0, 1.0, -1))
        return [join("static_shop", [floor, counter])]
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector


def V(x, y, z):
    """A layout point (three.js, +Y up) as a Blender vector (+Z up)."""
    return Vector((x, -z, y))


# ---------------------------------------------------------------- materials

_MATS = {}


def srgb(hexstr):
    """A "#rrggbb" colour as linear RGB, the way Blender's colour inputs take it."""
    h = hexstr.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    out = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def _bsdf(material):
    for node in material.node_tree.nodes:
        if node.bl_idname == "ShaderNodeBsdfPrincipled":
            return node
    raise RuntimeError(f"Material {material.name} has no Principled BSDF node.")


def mat(name, color, rough=0.6, metal=0.0, emit=None, strength=1.0, alpha=1.0, transmission=0.0):
    """A Principled BSDF material, made once per name (a second call returns the first).

    Colours are "#rrggbb" (sRGB). `emit` is an emission colour, glowing at
    `strength`; `alpha` below 1 blends the surface; `transmission` makes glass.
    """
    if name in _MATS:
        return _MATS[name]
    m = bpy.data.materials.new(name)
    if m.node_tree is None:  # Blender 4.x makes materials without nodes
        m.use_nodes = True
    bsdf = _bsdf(m)
    bsdf.inputs["Base Color"].default_value = (*srgb(color), 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit is not None:
        bsdf.inputs["Emission Color"].default_value = (*srgb(emit), 1)
        bsdf.inputs["Emission Strength"].default_value = strength
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        m.surface_render_method = "BLENDED"
    if transmission:
        bsdf.inputs["Transmission Weight"].default_value = transmission
    _MATS[name] = m
    return m


# ---------------------------------------------------------------- objects

def link(obj, parent=None):
    """Put an object in the scene, under `parent` if given (its location is then local)."""
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def mesh_object(name, bm, material=None, parent=None):
    """An object from a bmesh (freed here), with one material or a list of them."""
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    if material is not None:
        for m in material if isinstance(material, (list, tuple)) else [material]:
            me.materials.append(m)
    return link(obj, parent)


def finish(obj, bevel=0.0, segments=2, smooth=True):
    """Bevel the hard edges and keep flat faces flat (weighted normals)."""
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    if bevel > 0:
        b = obj.modifiers.new("bevel", "BEVEL")
        b.width = bevel
        b.segments = segments
        b.limit_method = "ANGLE"
        b.angle_limit = math.radians(40)
        b.harden_normals = False
    if smooth:
        w = obj.modifiers.new("weighted", "WEIGHTED_NORMAL")
        w.keep_sharp = True
        w.weight = 100
    return obj


def box_uv(bm, scale=1.0):
    """Planar UVs per face from its dominant axis, in metres times `scale` (for tiling textures)."""
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        for loop in f.loops:
            co = loop.vert.co
            u, v = [(co.y, co.z), (co.x, co.z), (co.x, co.y)][ax]
            loop[uv].uv = (u * scale, v * scale)


def box(name, size, loc, material, bevel=0.0, parent=None, rot_z=0.0):
    """A box of `size` (layout width x, height y, depth z) standing on layout point `loc`.

    `rot_z` turns it about the vertical axis, in radians (counter-clockwise
    seen from above).
    """
    w, h, d = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(0, 0, h / 2), verts=bm.verts)
    box_uv(bm)
    obj = mesh_object(name, bm, material, parent)
    obj.location = V(*loc)
    obj.rotation_euler[2] = rot_z
    return finish(obj, bevel)


# The axis a cylinder runs along, from its base at `loc`, as a rotation of Blender's +Z.
_AXES = {
    "Y": Matrix.Identity(3),
    "X": Matrix.Rotation(math.radians(90), 3, "Y"),  # Blender +X = layout +X
    "Z": Matrix.Rotation(math.radians(90), 3, "X"),  # Blender -Y = layout +Z
}


def cylinder(name, radius, height, loc, material, segments=32, bevel=0.0, parent=None, axis="Y"):
    """A cylinder whose base centre is at layout point `loc`, running `height` along +`axis` ("X", "Y" or "Z")."""
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius, depth=height)
    bmesh.ops.translate(bm, vec=(0, 0, height / 2), verts=bm.verts)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=_AXES[axis], verts=bm.verts)
    box_uv(bm)
    obj = mesh_object(name, bm, material, parent)
    obj.location = V(*loc)
    return finish(obj, bevel)


# A grid lies in Blender XY facing +Z (layout +Y); these turn it to face a layout axis.
_FACING = {
    "+Y": Matrix.Identity(3),  # a floor
    "-Y": Matrix.Rotation(math.radians(180), 3, "X"),  # a ceiling
    "+Z": Matrix.Rotation(math.radians(90), 3, "X"),  # Blender -Y = layout +Z, toward the front
    "-Z": Matrix.Rotation(math.radians(90), 3, "X") @ Matrix.Rotation(math.radians(180), 3, "Y"),
    "+X": Matrix.Rotation(math.radians(90), 3, "Z") @ Matrix.Rotation(math.radians(90), 3, "X"),
    "-X": Matrix.Rotation(math.radians(-90), 3, "Z") @ Matrix.Rotation(math.radians(90), 3, "X"),
}


def plane(name, w, h, loc, material, facing="+Z", parent=None):
    """A w x h quad centred on layout point `loc`, facing a layout axis, with 0..1 UVs.

    Standing planes ("+Z", "-Z", "+X", "-X") are `w` wide and `h` tall; a
    floor ("+Y") or ceiling ("-Y") is `w` along x and `h` along z. Its UVs
    read upright from the side it faces.
    """
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5)
    bmesh.ops.scale(bm, vec=(w, h, 1), verts=bm.verts)
    uv = bm.loops.layers.uv.verify()
    for f in bm.faces:
        for loop in f.loops:
            loop[uv].uv = (loop.vert.co.x / w + 0.5, loop.vert.co.y / h + 0.5)
    bmesh.ops.rotate(bm, cent=(0, 0, 0), matrix=_FACING[facing], verts=bm.verts)
    obj = mesh_object(name, bm, material, parent)
    obj.location = V(*loc)
    return obj


def empty(name, loc, parent=None):
    """A named point. `empty("anchor_<name>", loc)` gives the runtime an anchor called <name>."""
    obj = bpy.data.objects.new(name, None)
    obj.empty_display_size = 0.3
    obj.location = V(*loc)
    return link(obj, parent)


def apply_modifiers(obj):
    """Bake the modifiers (bevel, weighted normals) into the mesh."""
    deps = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(obj.evaluated_get(deps), preserve_all_data_layers=True, depsgraph=deps)
    old = obj.data
    obj.modifiers.clear()
    obj.data = me
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return obj


def join(name, objects):
    """Join mesh objects into one named object (modifiers applied), keeping materials, UVs and normals.

    A static group is one joined object: it gets one lightmap. Objects keep
    where they are, parented or not; the result has the first object's origin.
    """
    objects = [o for o in objects if o is not None]
    if not objects:
        return None
    for o in objects:
        if o.type != "MESH":
            raise RuntimeError(f"join({name!r}): {o.name} is not a mesh.")
    bpy.context.view_layer.update()
    for o in objects:
        if o.data.users > 1:
            o.data = o.data.copy()
        apply_modifiers(o)
        world = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = world
    target = objects[0]
    if len(objects) > 1:
        with bpy.context.temp_override(active_object=target, selected_editable_objects=objects, selected_objects=objects):
            bpy.ops.object.join()
    target.name = name
    target.data.name = name
    return target
