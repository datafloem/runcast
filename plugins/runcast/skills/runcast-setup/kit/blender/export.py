"""glTF export of the set: one binary .glb, +Y up for the 3D runtime."""
import os

import bpy


def export_glb(path):
    """Export every object in the scene to `path` (.glb), modifiers applied.

    Meshes keep all their UV sets (a baked group's lightmap is TEXCOORD_1)
    and empties stay as nodes (anchor_* points). Lights and cameras exist only
    for the bake and the preview, so they are left out.
    """
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_draco_mesh_compression_enable=False,
        use_selection=False,
        use_visible=False,
        use_renderable=False,
    )
    return path
