"""Human base for the riders: MakeHuman CC0 mesh, targets, skeleton joints and skin weights as plain arrays.

Blender axes: +X is the rider's right, +Y forward, +Z up, metres. The skeleton stands in an A-pose, feet on z = 0.
"""
import gzip
import json
import pathlib

import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / "source_assets/riders"
MPFB = SOURCE / "mpfb"
HEIGHT = 1.80
TARGETS = [
    ("caucasian-male-young", 0.75),
    ("caucasian-female-young", 0.25),
    ("universal-male-young-maxmuscle-averageweight", 0.35),
    ("universal-male-young-averagemuscle-minweight", 0.2),
    ("male-young-averagemuscle-averageweight-idealproportions", 0.55),
]


class Base:
    """verts (n,3), quads per group, corner uv, weights {bone: (ids, values)}, joints {cube: position}."""

    def __init__(self):
        verts, uvs, self.faces, self.face_uvs, cubes = [], [], {}, {}, {}
        group = ""
        for line in (MPFB / "base.obj").read_text().splitlines():
            bits = line.split()
            if not bits:
                continue
            if bits[0] == "v":
                verts.append([float(x) for x in bits[1:4]])
            elif bits[0] == "vt":
                uvs.append([float(x) for x in bits[1:3]])
            elif bits[0] == "g":
                group = bits[1]
            elif bits[0] == "f":
                corner = [b.split("/") for b in bits[1:]]
                ids = [int(c[0]) - 1 for c in corner]
                if group.startswith("joint-"):
                    cubes.setdefault(group, set()).update(ids)
                    continue
                if len(ids) == 4 and ids[0] == ids[3]:
                    ids, corner = ids[:3], corner[:3]
                self.faces.setdefault(group, []).append(ids)
                self.face_uvs.setdefault(group, []).append([int(c[1]) - 1 for c in corner])
        v = np.array(verts)
        for name, amount in TARGETS:
            with gzip.open(MPFB / f"{name}.target.gz", "rt") as file:
                for line in file:
                    bits = line.split()
                    if len(bits) == 4 and bits[0].isdigit():
                        v[int(bits[0])] += amount * np.array([float(b) for b in bits[1:]])
        v = np.stack([-v[:, 0], v[:, 2], v[:, 1]], axis=1)
        body = np.unique(np.concatenate([np.array(f) for f in self.faces["body"]]))
        low, high = v[body, 2].min(), v[body, 2].max()
        v[:, 2] -= low
        v *= HEIGHT / (high - low)
        self.v, self.uv = v, np.array(uvs)
        self.joints = {k: v[list(ids)].mean(axis=0) for k, ids in cubes.items()}
        self.rig = json.loads((MPFB / "rig.game_engine.json").read_text(encoding="utf8"))
        raw = json.loads((MPFB / "weights.game_engine.json").read_text(encoding="utf8"))["weights"]
        self.bones = [b for b in self.rig if b != "Root"]
        self.w = np.zeros((len(v), len(self.bones)), dtype=np.float32)
        for i, bone in enumerate(self.bones):
            for vert, weight in raw.get(bone, []):
                self.w[vert, i] = weight
        self.w /= np.maximum(self.w.sum(axis=1, keepdims=True), 1e-6)

    def end(self, bone, side):
        spec = self.rig[bone][side]
        if spec["strategy"] == "CUBE":
            return self.joints[spec["cube_name"]]
        return self.v[spec["vertex_indices"]].mean(axis=0)

    def mesh(self, name, group, keep=None):
        """Mesh of one obj group, or only the faces whose corners all pass keep(positions)."""
        faces, face_uvs = self.faces[group], self.face_uvs[group]
        if keep is not None:
            ok = keep(self.v)
            chosen = [i for i, f in enumerate(faces) if all(ok[j] for j in f)]
            faces, face_uvs = [faces[i] for i in chosen], [face_uvs[i] for i in chosen]
        used = sorted({j for f in faces for j in f})
        index = {j: i for i, j in enumerate(used)}
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.v[used].tolist(), [], [[index[j] for j in f] for f in faces])
        layer = mesh.uv_layers.new(name="atlas")
        layer.data.foreach_set("uv", self.uv[[j for f in face_uvs for j in f]].ravel())
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        self.skin(obj, self.w[used])
        mesh.shade_smooth()
        return obj

    def skin(self, obj, weights):
        for i, bone in enumerate(self.bones):
            ids = np.nonzero(weights[:, i] > 0.002)[0]
            if len(ids):
                group = obj.vertex_groups.new(name=bone)
                for j in ids:
                    group.add([int(j)], float(weights[j, i]), "REPLACE")


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"


def preview(path, objects=None, views=("front", "side", "back"), size=(700, 1000), centre=(0, 0, 0.95), span=2.0, shading="solid"):
    """Contact sheet of orthographic views, for judging shapes while working."""
    scene = bpy.context.scene
    path = pathlib.Path(path).resolve()
    hidden = {}
    if objects is not None:
        for o in scene.objects:
            hidden[o] = o.hide_render
            o.hide_render = o not in objects and o.type == "MESH"
    camera = bpy.data.objects.new("preview", bpy.data.cameras.new("preview"))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = span
    camera.data.clip_end = 50
    scene.collection.objects.link(camera)
    scene.camera = camera
    lights = []
    if shading != "solid":
        for angle, power, colour in (((0.9, 0.2, 2.4), 3.5, (1, 0.93, 0.82)), ((1.2, 0, -0.9), 1.5, (0.75, 0.86, 1)), ((1.1, 0, 0.6), 1.2, (0.9, 0.95, 1))):
            sun = bpy.data.objects.new("preview", bpy.data.lights.new("preview", "SUN"))
            sun.data.energy, sun.data.color, sun.data.angle, sun.rotation_euler = power, colour, 0.2, angle
            scene.collection.objects.link(sun)
            lights.append(sun)
        scene.world = scene.world or bpy.data.worlds.new("preview")
        scene.world.use_nodes = True
        scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.42, 0.46, 0.5, 1)
    scene.render.engine = "BLENDER_WORKBENCH" if shading == "solid" else "BLENDER_EEVEE"
    if shading == "solid":
        scene.display.shading.light = "STUDIO"
        scene.display.shading.show_cavity = True
        scene.display.shading.show_shadows = True
        scene.display.shading.color_type = "OBJECT"
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    directions = {"front": (0, 1, 0), "back": (0, -1, 0), "side": (1, 0, 0), "left": (-1, 0, 0), "top": (0, -0.01, 1), "under": (0, -0.01, -1),
                  "back3": (0.7, -0.8, 0.5), "front3": (-0.6, 0.8, 0.25), "chase": (0, -1, 0.35)}
    tiles = []
    for view in views:
        d = Vector(directions[view]).normalized()
        camera.location = Vector(centre) + d * 10
        camera.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
        scene.render.filepath = str(path) + ".part.png"
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        tiles.append(np.array(image.pixels[:], dtype=np.float32).reshape(size[1], size[0], 4))
        bpy.data.images.remove(image)
    pathlib.Path(scene.render.filepath).unlink()
    sheet = np.concatenate(tiles, axis=1)
    image = bpy.data.images.new("sheet", sheet.shape[1], sheet.shape[0])
    image.pixels.foreach_set(sheet.ravel())
    image.filepath_raw, image.file_format = str(path), "PNG"
    image.save()
    bpy.data.images.remove(image)
    for o in [camera, *lights]:
        bpy.data.objects.remove(o)
    for o, state in hidden.items():
        o.hide_render = state


def rest_frame(head, tail, side):
    """Bone matrix with Y along the bone and Z as close as possible to side."""
    y = (Vector(tail) - Vector(head)).normalized()
    x = y.cross(Vector(side)).normalized()
    m = Matrix((x, y, x.cross(y))).transposed().to_4x4()
    m.translation = head
    return m
