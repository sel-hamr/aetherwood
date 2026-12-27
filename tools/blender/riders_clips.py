"""Rebuild only the clips in riders.blend and export the raw GLB again. Much faster than riders_build.py when just the motion changed.

blender -b --python tools/blender/riders_clips.py
Then: node tools/blender/riders_pack.mjs
"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import bpy  # noqa: E402

import riders_anim as anim  # noqa: E402
from riders_base import SOURCE  # noqa: E402

bpy.ops.wm.open_mainfile(filepath=str(SOURCE / "riders.blend"))
rig = bpy.data.objects["rider_skeleton"]
rig.animation_data_clear()
for action in list(bpy.data.actions):
    bpy.data.actions.remove(action)
drift = anim.build_clips(rig)
print(f"{len(anim.CLIPS)} clips, largest foot drift {drift * 1000:.3f} mm", flush=True)
bpy.context.scene.render.fps = anim.FPS
bpy.ops.wm.save_mainfile(compress=True)
anim.export([bpy.data.objects[n] for n in ("rider", "glider")], SOURCE / "build" / "raw.glb")
