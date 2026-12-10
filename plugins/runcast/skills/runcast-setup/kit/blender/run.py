"""Builds a scene's 3D set in headless Blender: the kit runs it for `scene assets`.

    blender -b --factory-startup --python-exit-code 1 -P <kit>/blender/run.py -- \
        --build <set>/build.py --layout <set>/layout.json --out <assets> \
        [--no-bake] [--samples N] [--preview out.png]

build.py defines `build(layout: dict) -> list`: it models the set with the
helpers in common.py (and lights it with bake.add_sky / bake.add_sun), and
returns the static groups to bake, one joined mesh each. Anchors are
`empty("anchor_<name>", ...)`. This script bakes the groups' light (unless
--no-bake) and writes <assets>/set.glb, lightmaps.json and lightmaps/*.png.

It reads and writes local files only: nothing is downloaded or installed.
"""
import argparse
import importlib.util
import json
import os
import sys

sys.dont_write_bytecode = True  # no __pycache__ in the kit or the set folder
HERE = os.path.dirname(os.path.abspath(__file__))
MIN_BLENDER = (4, 2)


def fail(message):
    print(f"Error: {message}", flush=True)
    sys.exit(1)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(prog="run.py", description="Build, bake and export a 3D set.")
    p.add_argument("--build", required=True, help="the set's build.py")
    p.add_argument("--layout", help="the set's layout.json (default: {})")
    p.add_argument("--out", required=True, help="the assets folder to write")
    p.add_argument("--no-bake", action="store_true", help="skip the bake (fast; the light is not final)")
    p.add_argument("--samples", type=int, default=96, help="Cycles samples per texel (default 96)")
    p.add_argument("--preview", help="also render a still of the set to this PNG")
    return p.parse_args(argv)


def load_build(path):
    spec = importlib.util.spec_from_file_location("build", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["build"] = module
    spec.loader.exec_module(module)
    if not callable(getattr(module, "build", None)):
        fail(f"{path} has no build(layout) function.")
    return module.build


def main():
    a = parse_args()
    build_path = os.path.abspath(a.build)
    out = os.path.abspath(a.out)
    if not os.path.isfile(build_path):
        fail(f"Missing file: {build_path}")
    layout = {}
    if a.layout:
        if not os.path.isfile(a.layout):
            fail(f"Missing file: {os.path.abspath(a.layout)}")
        with open(a.layout, encoding="utf-8") as f:
            layout = json.load(f)

    import bpy

    if bpy.app.version < MIN_BLENDER:
        fail(f"Blender {bpy.app.version_string} is too old: 3D sets need Blender {MIN_BLENDER[0]}.{MIN_BLENDER[1]} or later.")
    for folder in (os.path.dirname(build_path), HERE):
        if folder not in sys.path:
            sys.path.insert(0, folder)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"

    import bake
    import export

    print(f"BUILD {build_path} (Blender {bpy.app.version_string})", flush=True)
    statics = load_build(build_path)(layout)
    if statics is None:
        statics = []
    if not isinstance(statics, (list, tuple)):
        fail(f"build(layout) returns a list of static groups (mesh objects), not {type(statics).__name__}.")
    statics = [o for o in statics if o is not None]
    for o in statics:
        if not isinstance(o, bpy.types.Object) or o.type != "MESH":
            fail(f"build(layout) returned {o!r}: static groups are mesh objects (join them with common.join).")

    scene = bpy.context.scene
    if scene.world is None and not any(o.type == "LIGHT" for o in scene.objects):
        print("BUILD build.py adds no light: using add_sky() and a default sun", flush=True)
        bake.add_sky()
        bake.add_sun((1, -2, -1), 3.0)

    os.makedirs(out, exist_ok=True)
    if a.no_bake:
        removed = bake.clear_lightmaps(out)
        if removed:
            # The new build's UVs may differ: the old lightmaps would not fit it.
            print(
                f"BUILD --no-bake removed the last bake's {removed} lightmap(s): run without --no-bake to bake the light again",
                flush=True,
            )
    else:
        bake.bake(statics, out, samples=a.samples)
    if a.preview:
        bake.preview(a.preview)
    glb = os.path.join(out, "set.glb")
    if os.path.exists(glb):
        os.remove(glb)  # an old set.glb must not pass for this build's
    export.export_glb(glb)
    # The glTF exporter can return CANCELLED without raising.
    if not os.path.isfile(glb) or os.path.getsize(glb) == 0:
        fail(f"Blender's glTF export did not write {glb} (the exporter stopped without raising an error).")
    print("BUILD OK", glb, flush=True)


main()
