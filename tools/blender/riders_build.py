"""Build the rider and the glider from nothing: model, texture layout, bake, skeleton, clips, .blend and raw GLB.

blender -b --python tools/blender/riders_build.py -- [--fast] [--keep-bake]
Then: node tools/blender/riders_pack.mjs
--fast bakes small, --keep-bake reuses the last baked pictures.
"""
import pathlib
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import riders_anim as anim  # noqa: E402
import riders_bake as baker  # noqa: E402
import riders_base as base  # noqa: E402
from riders_body import Rider  # noqa: E402
from riders_glider import OUTLETS, Glider  # noqa: E402
from riders_shape import finish, join, store  # noqa: E402

FAST = "--fast" in sys.argv
KEEP = "--keep-bake" in sys.argv
OUT = base.SOURCE / "build"
SIZES = {"rider": {"base": 4096, "normal": 4096, "orm": 2048, "mask": 2048}, "glider": {"base": 2048, "normal": 2048, "orm": 2048, "mask": 1024}}


def assemble(name, parts, shaders):
    for o in parts:
        for layer in ("edge", "rib"):
            if layer not in o.data.attributes:
                store(o, layer, np.ones(len(o.data.vertices)))
    baker.lay_out(parts, 0.0016)
    solid = []
    for o in parts:
        kind = o["kind"]
        if kind not in shaders:
            shaders[kind] = baker.surface(kind)
        o.data.materials.clear()
        o.data.materials.append(shaders[kind].material)
        solid += finish(o)
    return join(name, solid)


def main():
    started = time.time()
    OUT.mkdir(parents=True, exist_ok=True)
    base.clear()
    human = base.Base()
    rider = Rider(human)
    rider_parts = rider.build()
    glider = Glider()
    glider_parts = glider.build()
    for helper in (rider.body, rider.skull):
        bpy.data.objects.remove(helper)
    shaders = {}
    models = {"rider": assemble("rider", rider_parts, shaders), "glider": assemble("glider", glider_parts, shaders)}
    print(f"modelled in {time.time() - started:.0f} s", {k: sum(len(p.vertices) - 2 for p in o.data.polygons) for k, o in models.items()}, flush=True)

    if not KEEP:
        for name, obj in models.items():
            for other in models.values():
                other.hide_render = other is not obj
            sizes = {k: v // 4 if FAST else v for k, v in SIZES[name].items()}
            baker.bake(obj, list(shaders.values()), name, sizes, OUT)

    rig = anim.build_skeleton(human, rider.chains, glider.bones())
    drift = anim.build_clips(rig)
    print(f"clips {list(anim.CLIPS)}, largest foot drift {drift * 1000:.3f} mm", flush=True)
    for name, obj in models.items():
        obj.hide_render = False
        obj.data.materials.clear()
        obj.data.materials.append(baker.final_material(name, OUT))
        obj.data.polygons.foreach_set("material_index", np.zeros(len(obj.data.polygons), dtype=np.int32))
        obj.data.uv_layers.remove(obj.data.uv_layers["metric"])
        for layer in ("edge", "rib"):
            obj.data.attributes.remove(obj.data.attributes[layer])
        obj.parent = rig
        obj.modifiers.new("skeleton", "ARMATURE").object = rig
    for k, place in enumerate(OUTLETS):
        outlet = bpy.data.objects.new(f"engine_{k}", None)
        outlet.empty_display_size, outlet.location = 0.1, place
        bpy.context.scene.collection.objects.link(outlet)

    bpy.context.scene.render.fps = anim.FPS
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(base.SOURCE / "riders.blend"), compress=True)
    anim.export(models.values(), OUT / "raw.glb")
    print(f"done in {time.time() - started:.0f} s", flush=True)


main()
