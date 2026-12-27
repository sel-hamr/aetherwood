"""The four ability orbs and the ice that closes around a frozen rider, with their texture sets.

Made for the live Blender (MCP). In its Python:
    exec(compile(open(r'<repo>/tools/blender/models_abilities.py').read(), r'<repo>/tools/blender/models_abilities.py', 'exec'), {'__file__': r'<repo>/tools/blender/models_abilities.py', 'JOBS': ['orb_gate']})
Headless: blender -b --python tools/blender/models_abilities.py [-- textures orb_surge orb_thunder orb_gate orb_frost ice_1 ice_2]
It works in a scene of its own called Abilities and leaves everything else in the open file alone. Then: node tools/blender/models_pack.mjs orb_surge ...
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_lib import *  # noqa: E402,F403

BRONZE = {'bronze': baked('bronze')}  # built by models_relics.py: v 0..0.5 gilded ornament, 0.5..1 plain old bronze
STAGE = 'Abilities'
TAU = 2 * math.pi


# ---------------------------------------------------------------- the stage
def stage():
    """Our own scene, emptied. Nothing else in the open file is touched."""
    scene = bpy.data.scenes.get(STAGE) or bpy.data.scenes.new(STAGE)
    if bpy.context.window:
        bpy.context.window.scene = scene
    return scene


def wipe(name):
    for o in [o for o in bpy.data.scenes[STAGE].objects if o.name.startswith(name)]:
        mesh = o.data
        bpy.data.objects.remove(o)
        if mesh and not mesh.users:
            bpy.data.meshes.remove(mesh)


def paint(name, table):
    """Blender material that shows what the game will show."""
    m = bpy.data.materials.get('abilities ' + name) or bpy.data.materials.new('abilities ' + name)
    m.use_nodes = True
    tree = m.node_tree
    tree.nodes.clear()
    out, bsdf = tree.nodes.new('ShaderNodeOutputMaterial'), tree.nodes.new('ShaderNodeBsdfPrincipled')
    tree.links.new(bsdf.outputs[0], out.inputs[0])

    def image(key, space):
        node = tree.nodes.new('ShaderNodeTexImage')
        node.image = bpy.data.images.load(os.path.join(BUILD, 'textures', table[key] + '.png'), check_existing=True)
        node.image.colorspace_settings.name = space
        node.image.reload()
        return node.outputs[0]

    bsdf.inputs['Base Color'].default_value = (*table.get('tint', (1, 1, 1)), 1)
    bsdf.inputs['Roughness'].default_value, bsdf.inputs['Metallic'].default_value = table.get('rough', 1), table.get('metal', 0)
    if 'color' in table:
        tree.links.new(image('color', 'sRGB'), bsdf.inputs['Base Color'])
    if 'orm' in table:
        split = tree.nodes.new('ShaderNodeSeparateColor')
        tree.links.new(image('orm', 'Non-Color'), split.inputs[0])
        tree.links.new(split.outputs[1], bsdf.inputs['Roughness'])
        tree.links.new(split.outputs[2], bsdf.inputs['Metallic'])
    if 'normal' in table:
        bump = tree.nodes.new('ShaderNodeNormalMap')
        tree.links.new(image('normal', 'Non-Color'), bump.inputs['Color'])
        tree.links.new(bump.outputs[0], bsdf.inputs['Normal'])
    if 'glow' in table:
        bsdf.inputs['Emission Strength'].default_value = table.get('strength', 1)
        bsdf.inputs['Emission Color'].default_value = (*table['glow'], 1)
        if 'emissive' in table:
            tree.links.new(image('emissive', 'sRGB'), bsdf.inputs['Emission Color'])
    return m


def show(name, lods, materials, at):
    """Leaves the finished levels in the scene, side by side, with y up turned into Blender's z up."""
    for level, parts in enumerate(lods):
        for p in join(parts):
            o = to_object(p.v, p.t, f'{name}_lod{level}_{p.material}', p.uv[p.t])
            o.data.normals_split_custom_set_from_vertices(p.n.tolist())
            o.data.materials.append(paint(f'{name} {p.material}' if p.material == 'glow' else p.material, materials[p.material]))
            o.matrix_world = Matrix.Translation((at, level * 5, 0)) @ Matrix.Rotation(math.pi / 2, 4, 'X')


# ---------------------------------------------------------------- textures
def sheet(w, h, scale, seed, kind='fbm', bend=0.0):
    """Periodic noise picture. Scales are multiples of 8, the period of the noise volumes."""
    y, x = np.mgrid[0:h, 0:w].astype(F)
    p = np.stack([x.ravel() / w * scale[0], y.ravel() / h * scale[1], np.full(x.size, seed * 0.37, F)], 1)
    if bend:
        p[:, :2] += bend * np.stack([noise('fbm', p, 1.0, seed + 5), noise('fbm', p, 1.0, seed + 9)], 1)
    return noise(kind, p, 1.0, seed).reshape(h, w)


def relief(h, texel):
    n = np.stack([-(np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * texel), (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / (2 * texel), np.ones_like(h)], -1)
    return unit(n) * 0.5 + 0.5


def ice_textures():
    """u around a crystal, repeating; v = 0 at the foot, where frost has grown, 1 at the clear tip."""
    w, h = 1024, 1024
    v = np.linspace(0, 1, h, dtype=F)[:, None] * np.ones((1, w), F)
    y, x = np.mgrid[0:h, 0:w].astype(F)
    # broken planes inside: thin bright edges of a few warped cell walls
    crack, plane = np.zeros((h, w), F), np.zeros((h, w), F)
    rng = np.random.default_rng(4)
    for k in range(26):  # straight broken planes at steep angles, sharp on one side and fading on the other
        cx, cy, a, long = rng.random() * w, rng.uniform(0.2, 1.0) * h, rng.choice([-1, 1]) * rng.uniform(0.15, 0.75), rng.uniform(0.10, 0.34) * h
        px, py = np.mod(x - cx + w / 2, w) - w / 2, y - cy
        along, off = px * math.sin(a) + py * math.cos(a), px * math.cos(a) - py * math.sin(a) + 5 * np.sin(py * 0.02 + k)
        there = step(1, 0.6, np.abs(along) / long)
        plane = np.maximum(plane, there * np.exp(-np.maximum(off, 0) / (0.09 * w)) * step(-2, 0, off) * rng.uniform(0.35, 1))
        crack = np.maximum(crack, there * np.exp(-(off / 2.2) ** 2) * rng.uniform(0.4, 1))
    fine = np.exp(-(sheet(w, h, (16, 32), 7, 'edge', 0.16) / 0.03) ** 2) * step(0.9, 1.8, sheet(w, h, (8, 16), 8))
    milk = step(-0.6, 1.9, sheet(w, h, (8, 16), 11, bend=0.3))
    streak = sheet(w, h, (64, 8), 13)
    frost = np.clip(1.15 - v * 3.4 + 0.30 * sheet(w, h, (24, 24), 15) + 0.12 * sheet(w, h, (72, 72), 17), 0, 1)
    frost = np.maximum(frost, 0.7 * step(1.35, 2.2, sheet(w, h, (24, 24), 19)))
    grain = np.exp(-(sheet(w, h, (96, 96), 21, 'near') / 0.30) ** 2)
    deep, clear, white = np.array([0.055, 0.27, 0.46], F), np.array([0.32, 0.66, 0.84], F), np.array([0.90, 0.96, 1.0], F)
    body = mix(deep, clear, (np.clip(0.65 * plane + 0.45 * milk, 0, 1))[..., None])
    c = mix(body, white, np.clip(0.75 * crack + 0.5 * fine + 0.85 * frost + 0.10 * np.maximum(streak, 0), 0, 1)[..., None])
    save('ice_color', srgb(c))
    save('ice_normal', relief(0.0022 * streak * (1 - frost) + 0.016 * sheet(w, h, (8, 16), 23) + 0.004 * sheet(w, h, (24, 32), 27) + frost * (0.0035 * grain + 0.003 * sheet(w, h, (48, 48), 25)) - 0.0035 * crack, 1.6 / w))
    rough = np.clip(0.13 + 0.16 * milk + 0.05 * sheet(w, h, (24, 48), 29) + 0.62 * frost + 0.18 * crack, 0.05, 0.9)
    save('ice_orm', np.stack([np.ones_like(rough), rough, 0 * rough], -1))
    glow = mix(np.array([0.004, 0.05, 0.15], F), np.array([0.03, 0.26, 0.50], F), np.clip(0.7 * plane + 0.4 * milk, 0, 1)[..., None])
    glow = glow * (0.35 + 0.65 * step(0.05, 0.5, v) + 0.8 * step(0.75, 1.0, v))[..., None]
    glow += (0.40 * crack + 0.15 * fine)[..., None] * np.array([0.30, 0.72, 1.0], F) + (0.16 * frost)[..., None] * np.array([0.45, 0.75, 1.0], F)
    save('ice_glow', srgb(glow))


def bolt_textures():
    """u = 0 at the cutting edge, 1 on the ridge; v along the blade."""
    w, h = 256, 1024
    u = np.linspace(0, 1, w, dtype=F)[None] * np.ones((h, 1), F)
    v = np.linspace(0, 1, h, dtype=F)[:, None] * np.ones((1, w), F)
    p = np.stack([u.ravel() * 1.5, v.ravel() * 8, np.zeros(u.size, F)], 1)
    n = noise('fbm', p, 1.0, 31).reshape(h, w)
    vein = sum(a * np.exp(-((u - c - 0.13 * noise('fbm', np.stack([0 * v.ravel(), v.ravel() * f, np.full(v.size, k, F)], 1), 1.0, 40 + k).reshape(h, w)) / s) ** 2)
               for k, (c, s, a, f) in enumerate(((0.80, 0.035, 1.0, 8), (0.52, 0.022, 0.8, 12), (0.34, 0.015, 0.55, 16), (0.95, 0.07, 1.0, 5))))
    ember, amber, white = np.array([0.42, 0.045, 0.002], F), np.array([1.0, 0.30, 0.012], F), np.array([1.0, 0.80, 0.34], F)
    heat = np.clip(0.18 + 0.52 * u ** 1.4 + 0.10 * n, 0, 1)
    c = mix(ember, amber, step(0.05, 0.75, heat)[..., None])
    c = mix(c, white, np.clip(vein * 0.9 + 0.55 * np.exp(-(u / 0.045) ** 2), 0, 1)[..., None])
    save('bolt_glow', srgb(c * (0.55 + 0.45 * step(0, 0.25, heat))[..., None]))


def sigil_textures():
    """Upper half: a band of cut signs, repeating in u. Lower half: the slow whirl inside the core."""
    w, h, big = 2048, 512, 2
    y, x = np.mgrid[0:h // 2, 0:w].astype(F)
    s, r = x / w * 16, (y + 0.5) / (h // 2)
    rng = np.random.default_rng(12)
    light = np.zeros_like(s)

    def stroke(a, b, width=0.030):
        nonlocal light
        a, b = np.array(a, F), np.array(b, F)
        d = b - a
        px, py = np.mod(s - a[0] + 8, 16) - 8, r - a[1]
        t = np.clip((px * d[0] + py * d[1]) / (d @ d), 0, 1)
        light = np.maximum(light, 1 - step(width, width + 0.022, np.hypot(px - t * d[0], py - t * d[1])))

    for k in range(16):  # signs of our own: a stem, a hook and one or two rays each
        at = k + 0.5
        top, low = 0.27 + 0.05 * rng.random(), 0.73 - 0.05 * rng.random()
        side, kind = rng.choice([-1, 1]), k % 5
        if kind != 3:
            stroke((at, top), (at, low))
        if kind in (0, 2):
            stroke((at, top), (at + side * 0.24, 0.46)); stroke((at + side * 0.24, 0.46), (at, 0.60))
        if kind in (1, 4):
            stroke((at - 0.22, 0.40), (at + 0.22, 0.56)); stroke((at + 0.22, 0.56), (at + 0.22, low))
        if kind == 3:
            ring = np.hypot(np.mod(s - at + 8, 16) - 8, r - 0.5)
            light = np.maximum(light, 1 - step(0.03, 0.05, np.abs(ring - 0.18)))
            light = np.maximum(light, 1 - step(0.045, 0.07, ring))
        stroke((k, 0.44), (k, 0.56), 0.022)
    for line in (0.12, 0.88):
        light = np.maximum(light, 1 - step(0.022, 0.045, np.abs(r - line)))
    bed = 0.05 + 0.05 * step(-1, 1, sheet(w, h // 2, (64, 8), 51))
    band = np.maximum(light, bed)[..., None] * mix(np.array([1.0, 0.27, 0.02], F), np.array([1.0, 0.60, 0.18], F), light[..., None])
    a, q = x / w * TAU, (y + 0.5) / (h // 2)
    swirl = sheet(w, h // 2, (24, 8), 53, 'ridge', 0.35)
    arms = 0.5 + 0.5 * np.sin(a * 5 + q * 9 + 0.7 * sheet(w, h // 2, (8, 8), 55))
    hot = np.clip(0.30 + 0.5 * arms * step(-1.2, 1.4, swirl) + 0.25 * step(0.6, 1.6, swirl), 0, 1)
    core = mix(np.array([0.75, 0.10, 0.004], F), np.array([1.0, 0.72, 0.30], F), step(0.3, 0.95, hot)[..., None]) * (0.35 + 0.65 * hot[..., None])
    save('sigil_glow', srgb(np.concatenate([band, core])))


def textures():
    ice_textures()
    bolt_textures()
    sigil_textures()
    print('TEXTURES', flush=True)


# ---------------------------------------------------------------- bronze craft
def surface(material, grid, uv, angle=40):
    """Closed-around skin over a grid of points (rows, columns, 3); the last column repeats the first."""
    rows, cols = grid.shape[:2]
    m = cols - 1
    i, j = (a.ravel() for a in np.meshgrid(np.arange(rows - 1), np.arange(m), indexing='ij'))
    corner = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
    ids, uvs = np.stack([a * m + b % m for a, b in corner], 1), np.stack([uv[a, b] for a, b in corner], 1)
    pick = np.array([[0, 1, 2], [0, 2, 3]])
    t, cu = ids[:, pick].reshape(-1, 3), uvs[:, pick].reshape(-1, 3, 2)
    v = grid[:, :m].reshape(-1, 3)
    keep = np.linalg.norm(np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]), axis=1) > 1e-9
    t, cu = t[keep], cu[keep]
    if volume(v - v.mean(0), t) < 0:
        t, cu = t[:, ::-1], cu[:, ::-1]
    return Part(material, **weld(v, t, corner_normals(v, t, angle), cu))


def lathe(material, profile, sides, angle=38, low=0.55, metres=2.2):
    """Turned shape from (radius, y) pairs, on the plain half of the bronze sheet."""
    p = np.asarray(profile, float)
    a = np.linspace(0, TAU, sides + 1)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    grid = np.stack([p[:, :1] * np.cos(a), np.broadcast_to(p[:, 1:2], (len(p), sides + 1)), p[:, :1] * np.sin(a)], -1)
    turns = max(1, round(TAU * p[:, 0].max() / metres * 2)) / 2
    uv = np.stack([np.broadcast_to(np.linspace(0, turns, sides + 1), grid.shape[:2]), np.broadcast_to(low + np.mod(s, 2.4)[:, None] / 6, grid.shape[:2])], -1)
    return surface(material, grid, uv, angle)


def band(material, section, sides, repeats, angle=35, bounds=None):
    """Ring around the y axis from a closed section of (radius, height, v) points."""
    q = np.asarray(section, float)
    a = np.linspace(0, TAU, sides + 1)
    grid = np.stack([np.cos(a)[:, None] * q[None, :, 0], np.broadcast_to(q[None, :, 1], (sides + 1, len(q))), np.sin(a)[:, None] * q[None, :, 0]], -1)
    uv = np.stack([np.broadcast_to(np.linspace(0, repeats, sides + 1)[:, None], grid.shape[:2]), np.broadcast_to(q[None, :, 2], grid.shape[:2])], -1)
    rows, cols = grid.shape[:2]
    i, j = (x.ravel() for x in np.meshgrid(np.arange(rows - 1), np.arange(cols - 1), indexing='ij'))
    m, n = rows - 1, cols
    corner = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
    ids, uvs = np.stack([(a % m) * n + b for a, b in corner], 1), np.stack([uv[a, b] for a, b in corner], 1)
    pick = np.array([[0, 1, 2], [0, 2, 3]])
    t, cu = ids[:, pick].reshape(-1, 3), uvs[:, pick].reshape(-1, 3, 2)
    v = grid[:m].reshape(-1, 3)
    # outward is away from the middle of the section
    middle = np.array([q[:, 0].mean(), q[:, 1].mean()]) if bounds is None else np.asarray(bounds, float)
    centre = v[t].mean(1)
    radial = np.hypot(centre[:, 0], centre[:, 2])
    away = np.stack([centre[:, 0] / radial * (radial - middle[0]), centre[:, 1] - middle[1], centre[:, 2] / radial * (radial - middle[0])], 1)
    if (np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]) * away).sum() < 0:
        t, cu = t[:, ::-1], cu[:, ::-1]
    return Part(material, **weld(v, t, corner_normals(v, t, angle), cu))


def rod(points, radii, sides):
    """Bronze bar on the plain half of the sheet, closed at the end."""
    p = tube('bronze', points, radii, sides, (1.2, 7), 0, close=True)
    p.uv[:, 1] = 0.55 + np.abs(np.mod(p.uv[:, 1], 0.8) - 0.4)
    return p


def curve(points, n):
    """Smooth path through a few points."""
    p = np.asarray(points, float)
    t = np.linspace(0, len(p) - 1, n)
    i = np.clip(t.astype(int), 0, len(p) - 2)
    x = (t - i)[:, None]
    tangent = np.gradient(p, axis=0)
    return (2*x**3-3*x**2+1)*p[i] + (x**3-2*x**2+x)*tangent[i] + (-2*x**3+3*x**2)*p[i+1] + (x**3-x**2)*tangent[i+1]


def shade(parts, reach):
    """Bake occlusion over all parts together. The Cycles device of the user is put back."""
    prefs = bpy.context.preferences.addons['cycles'].preferences
    device = prefs.compute_device_type
    v = np.concatenate([p.v for p in parts])
    t = np.concatenate([p.t + o for p, o in zip(parts, np.cumsum([0] + [len(p.v) for p in parts]))])
    ao, k = vertex_occlusion(v, t, reach), 0
    prefs.compute_device_type = device
    for m in [m for m in bpy.data.materials if m.name.startswith('ao') and not m.users]:
        bpy.data.materials.remove(m)
    for p in parts:
        p.col[:, 2] = np.clip(0.15 + 0.92 * ao[k:k + len(p.v)], 0, 1)
        k += len(p.v)
    return parts


# ---------------------------------------------------------------- cut crystals and blades
def flat_normals(bm):
    """After bevelling, every corner of a facet has a vertex of its own: it takes the normal of the largest facet it
    touches, so facets stay flat and only the narrow bevels are rounded."""
    out = np.zeros((len(bm.verts), 3), F)
    owner = []
    for v in bm.verts:
        f = max(v.link_faces, key=lambda f: f.calc_area())
        out[v.index] = f.normal
        owner.append(f.index)
    return out, owner


def crystal(material, length, radius, rng, bevel=0.02, sides=6, foot=0.62, uv_metres=0.8, squash=0.75, point=1.0):
    """An ice crystal along +y from the origin: a block cut by planes, like a grown one, with all edges bevelled."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.transform(bm, matrix=Matrix.Translation((0, length / 2, 0)) @ Matrix.Diagonal((radius * 4, length, radius * 4, 1)), verts=bm.verts)

    def cut(point, normal):
        g = bm.verts[:] + bm.edges[:] + bm.faces[:]
        res = bmesh.ops.bisect_plane(bm, geom=g, dist=1e-5, plane_co=point, plane_no=normal, clear_outer=True)
        edges = [e for e in res['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
        if edges:
            bmesh.ops.contextual_create(bm, geom=edges)

    start = rng.random() * TAU
    reach = []
    for k in range(sides):
        a = start + (k + rng.uniform(-0.16, 0.16)) * TAU / sides
        r = radius * rng.uniform(0.80, 1.08) * (1 - (1 - squash) * abs(math.cos(a - start)))
        reach.append((a, r))
        # widest at two thirds, narrower at the foot
        cut((math.cos(a) * r, length * 0.62, math.sin(a) * r), (math.cos(a), -(1 - foot) * r / (length * 0.62), math.sin(a)))
    tip = np.array([rng.uniform(-0.35, 0.35) * radius, length, rng.uniform(-0.35, 0.35) * radius])
    for k, (a, r) in enumerate(reach):  # the point: steep faces, no two alike
        if k % 2 and rng.random() < 0.35:
            continue
        slope = point * (rng.uniform(0.9, 1.7) if k % 3 else rng.uniform(0.5, 0.8))
        cut(tuple(tip - [0, rng.uniform(0, 0.07) * length * (k > 1), 0]), (math.cos(a) * slope, 1, math.sin(a) * slope))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, profile=0.5, affect='EDGES', clamp_overlap=True, miter_outer='SHARP')
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=bevel * 0.08)
    bm.normal_update(); bm.verts.index_update(); bm.faces.index_update(); bm.faces.ensure_lookup_table()
    n, owner = flat_normals(bm)
    v = np.array([x.co for x in bm.verts], F)
    shift = rng.random()
    uv = np.zeros((len(v), 2), F)
    for i, k in enumerate(owner):
        f = bm.faces[k].normal
        across = Vector((f.z, 0, -f.x))
        across = across.normalized() if across.length > 1e-3 else Vector((1, 0, 0))
        uv[i] = (across.dot(Vector(v[i])) / uv_metres + shift + 0.37 * k, np.clip(v[i, 1] / length, 0.004, 0.996))
    t = np.array([[l.vert.index for l in tri] for tri in bm.calc_loop_triangles()])
    bm.free()
    return Part(material, v, t, n, uv)


def aim(direction, spin=0.0):
    """Turn that lays +y along a direction."""
    d = unit(np.asarray(direction, float))
    axis = np.cross([0, 1, 0], d)
    turn = rotation((1, 0, 0), 0 if d[1] > 0 else math.pi) if np.linalg.norm(axis) < 1e-6 else rotation(axis, math.acos(np.clip(d[1], -1, 1)))
    return turn @ rotation((0, 1, 0), spin)


def blade(points, widths, thick, bevel, edge_step=True):
    """A bolt of lightning as a forged glass blade: zigzag in the xy plane, sharp edges, a raised ridge front and back."""
    p, w = np.asarray(points, float), np.asarray(widths, float)
    way = unit(np.diff(p, axis=0))
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('uv')
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    s /= s[-1]
    rings, coords = [], []
    across = [(0, 0.0), (0.42, 0.55), (1, 1.0)] if edge_step else [(0, 0.0), (1, 1.0)]  # share of the way to the ridge, height
    profile = [(-1 + f, z, f) for f, z in across] + [(1 - f, z, f) for f, z in across[::-1][1:]]
    profile += [(x, -z, f) for x, z, f in profile[::-1][1:-1]]
    for i in range(len(p)):
        a, b = way[max(i - 1, 0)], way[min(i, len(way) - 1)]
        side = np.array([-(a + b)[1], (a + b)[0]])
        side /= max(np.linalg.norm(side), 1e-6)
        mitre = min(1.9, 1 / max(0.35, abs(side @ np.array([-b[1], b[0]]))))
        ring = []
        for x, z, f in profile:
            q = p[i] + side * x * w[i] * mitre
            ring.append(bm.verts.new((q[0], q[1], z * thick * (w[i] / w.max()) ** 0.7)))
        rings.append(ring)
        coords.append([(f, s[i]) for _, _, f in profile])
    n = len(profile)
    for i in range(len(p) - 1):
        for k in range(n):
            j = (k + 1) % n
            f = bm.faces.new((rings[i][k], rings[i][j], rings[i + 1][j], rings[i + 1][k]))
            for loop, c in zip(f.loops, (coords[i][k], coords[i][j], coords[i + 1][j], coords[i + 1][k])):
                loop[uv_layer].uv = c
    for ring, c, flip in ((rings[0], coords[0], True), (rings[-1], coords[-1], False)):
        f = bm.faces.new(ring[::-1] if flip else ring)
        for loop in f.loops:
            loop[uv_layer].uv = c[0]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        sharp = [e for e in bm.edges if e.is_manifold and e.calc_face_angle(0) > 0.30]
        bmesh.ops.bevel(bm, geom=sharp, offset=bevel, segments=1, profile=0.5, affect='EDGES', clamp_overlap=True, loop_slide=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.normal_update(); bm.verts.index_update()
    v = np.array([x.co for x in bm.verts], F)
    tris = bm.calc_loop_triangles()
    t = np.array([[l.vert.index for l in tri] for tri in tris])
    cu = np.array([[l[uv_layer].uv[:] for l in tri] for tri in tris], F)
    bm.free()
    return Part('glow', **weld(v, t, corner_normals(v, t, 24), cu))


# ---------------------------------------------------------------- the four orbs
def orb_surge():
    """Blades of amber lightning thrown forward out of a bronze basket."""
    def zigzag(length, kinks, rng, width, reach):
        """Long strokes forward, short ones back."""
        t = np.linspace(0, 1, kinks + 2)
        y = t * length
        x = np.where(np.arange(kinks + 2) % 2, 1, -1) * reach * (0.55 + 0.45 * t) * rng.uniform(0.75, 1.15, kinks + 2)
        x[0] = 0
        x[-1] *= 0.4
        y[1:-1] += np.where(np.arange(1, kinks + 1) % 2, 0.055, -0.055) * length / kinks * 3
        return np.stack([x, y], 1), width * np.concatenate([[0.55], 1.0 - 0.55 * t[1:-1], [0.05]])

    def build(d):
        parts, rng = [], np.random.default_rng(5)
        plan = [(2.75, 5, 0.21, 0.22, 0.0, -0.42), (2.35, 5, 0.17, 0.19, 0.46, -0.56), (2.25, 5, 0.17, 0.19, -0.50, -0.54), (1.85, 4, 0.135, 0.17, 0.90, -0.70), (1.75, 4, 0.135, 0.17, -0.95, -0.68),
                (2.05, 5, 0.14, 0.16, 0.20, -0.98), (1.75, 4, 0.125, 0.15, -0.30, -1.16)]
        for k, (length, kinks, width, reach, roll, pitch) in enumerate(plan):
            pts, wide = zigzag(length, kinks, rng, width, reach)
            b = blade(pts, wide, 0.085, (0.011, 0.010, 0)[d], d < 2)
            turn = rotation((0, 0, 1), -roll) @ rotation((1, 0, 0), pitch) @ rotation((0, 1, 0), (k % 3 - 1) * 0.5)
            parts.append(b.moved(turn, (0, -1.02, 0.18)))
        ribs, n = (7, 6, 4)[d], (15, 8, 4)[d]
        for k in range(ribs):
            a = (k + 0.5) * TAU / ribs
            knots = [(0.09, -1.16, 0), (0.34, -1.02, 0.15), (0.50, -0.70, 0.42), (0.52, -0.38, 0.72), (0.60, -0.14, 0.95), (0.82, 0.02, 1.12)]
            path = np.array([(r * math.cos(a + q), y, r * math.sin(a + q) - 0.42 * (y + 1.1)) for r, y, q in knots])
            path = curve(path, n)
            parts.append(rod(path, np.interp(np.linspace(0, 1, n), [0, 0.5, 0.86, 1], [0.055, 0.036, 0.030, 0.008]), (7, 5, 3)[d]))
        for r, y, size in ((0.515, -0.66, 0.042), (0.535, -0.36, 0.034)):
            section = [(math.cos(q) * size * 0.8 + r, y + math.sin(q) * size * 1.5, 0.57 + 0.10 * k / 8) for k, q in enumerate(np.linspace(0, TAU, (9, 7, 4)[d]))]
            hoop = band('bronze', section, (36, 18, 8)[d], 2, 60)
            parts.append(hoop.moved(None, (0, 0, -0.42 * (y + 1.1))))
        foot = [(0.0, -1.50), (0.035, -1.46), (0.055, -1.40), (0.03, -1.345), (0.075, -1.31), (0.13, -1.27), (0.10, -1.22), (0.17, -1.17), (0.25, -1.08), (0.27, -1.00), (0.20, -0.95), (0.0, -0.93)]
        parts.append(lathe('bronze', foot if d < 2 else foot[::3] + [foot[-1]], (16, 9, 5)[d]))
        return centred(parts)

    glow = {'glow': {'tint': [0.55, 0.22, 0.04], 'rough': 0.16, 'metal': 0.0, 'glow': [1, 1, 1], 'emissive': 'bolt_glow', 'strength': 2.2}}
    return [build(0), build(1), build(2)], {**BRONZE, **glow}, 0.4


def centred(parts, size=1.5):
    """Middle of the box at the origin, longest half side `size`."""
    v = np.concatenate([p.v for p in parts])
    low, high = v.min(0), v.max(0)
    k = 2 * size / (high - low).max()
    return [p.moved(None, -(low + high) / 2 * k, k) for p in parts]


def orb_gate():
    """Golden rings in rings, cut with signs, around a burning core."""
    def ring(r, wide, thick, d, repeats):
        """Ornament outside, a glowing row of signs inside."""
        c, sides = 0.014, (64, 32, 14)[d]
        g = lambda t: (0.85 + 1.95 * t) / 14.4  # over the scrolls of the ornament sheet
        out, inn, h = r + thick, r - thick, wide / 2
        if d == 2:
            section = [(inn, h, g(0)), (out, h, g(0.1)), (out, -h, g(0.9)), (inn, -h, g(1))]
        else:
            section = [(inn, h - 0.030, 0.262), (inn, h - c, 0.268), (inn + c, h, 0.268), (out - 2 * c, h, 0.232), (out, h - 2 * c, g(0)), (out + 0.012, h - 0.05, g(0.12)), (out + 0.012, 0.05 - h, g(0.88)), (out, 2 * c - h, g(1)),
                       (out - 2 * c, -h, 0.232), (inn + c, -h, 0.268), (inn, c - h, 0.268), (inn, 0.030 - h, 0.262)]
        metal = band('bronze', section, sides, repeats, 30, (r, 0))
        dent = 0.006 if d < 2 else 0.0
        light = band('glow', [(inn + dent, h - 0.030 * (d < 2), 0.02), (inn + dent, 0.030 * (d < 2) - h, 0.48)], sides, max(1, round(repeats / 2)), 60, (r + 9, 0))
        return [metal, light]

    def build(d):
        parts = []
        plan = [(1.38, 0.34, 0.066, 8, rotation((1, 0, 0), 1.33)), (1.07, 0.27, 0.054, 6, rotation((0, 0, 1), 0.95) @ rotation((1, 0, 0), 0.55)), (0.78, 0.21, 0.044, 5, rotation((0, 0, 1), -0.80) @ rotation((1, 0, 0), 0.75))]
        for r, wide, thick, repeats, turn in plan:
            parts += [p.moved(turn) for p in ring(r, wide, thick, d, repeats)]
            for s in (1, -1):  # the pins the rings turn on
                pin = [(0.0, 0.16), (0.030, 0.145), (0.045, 0.11), (0.030, 0.085), (0.075, 0.07), (0.095, 0.045), (0.085, 0.0), (0.0, -0.02)]
                boss = lathe('bronze', pin if d < 2 else [pin[0], pin[5], pin[-1]], (12, 7, 4)[d])
                parts.append(boss.moved(turn @ rotation((0, 0, 1), -s * math.pi / 2), (turn @ np.array([s * (r + thick), 0, 0], F))))
                if d < 2:
                    stud = lathe('bronze', [(0.0, 0.05), (0.04, 0.04), (0.06, 0.012), (0.075, 0.0)], (10, 6)[d])
                    for q in (math.pi / 2, math.pi / 4, 3 * math.pi / 4):
                        at = np.array([math.cos(q) * s, 0, math.sin(q) * s], F) * (r + thick + 0.012)
                        parts.append(stud.moved(turn @ aim(at), turn @ at))
        # the core: a cut stone with the whirl inside, held in a claw of four thin leaves
        rows, cols = ((13, 24), (7, 12), (4, 7))[d]
        q, a = np.linspace(0, math.pi, rows), np.linspace(0, TAU, cols + 1)
        rr = 0.40 * (1 + 0.05 * np.sin(4 * q))
        grid = np.stack([np.sin(q)[:, None] * rr[:, None] * np.cos(a), np.cos(q)[:, None] * rr[:, None] * np.ones_like(a), np.sin(q)[:, None] * rr[:, None] * np.sin(a)], -1)
        uv = np.stack([np.broadcast_to(a / TAU, grid.shape[:2]), np.broadcast_to(0.52 + 0.46 * (q / math.pi)[:, None], grid.shape[:2])], -1)
        parts.append(surface('glow', grid, uv, 60))
        if d < 2:
            for k in range(6):
                a = k * TAU / 6
                path = curve([(math.sin(q) * 0.47 * math.cos(a + 0.9 * q), -math.cos(q) * 0.52, math.sin(q) * 0.47 * math.sin(a + 0.9 * q)) for q in (0.05, 0.8, 1.6, 2.4, 3.09)], (13, 6)[d])
                parts.append(rod(path, 0.012 + 0.014 * np.sin(np.linspace(0, math.pi, len(path))), (6, 4)[d]))
            for s in (1, -1):
                parts.append(lathe('bronze', [(0.0, 0.70), (0.02, 0.67), (0.035, 0.62), (0.018, 0.585), (0.06, 0.565), (0.085, 0.53), (0.07, 0.49), (0.0, 0.47)], (12, 7)[d]).moved(np.diag([1, s, s]).astype(F)))
        return parts

    glow = {'glow': {'tint': [0.30, 0.10, 0.03], 'rough': 0.35, 'metal': 0.0, 'glow': [1, 1, 1], 'emissive': 'sigil_glow', 'strength': 3.2}}
    return [centred(build(d)) for d in range(3)], {**BRONZE, **glow}, 0.5


def orb_frost():
    """A star of clear ice needles grown out of a frosted heart, held by one bronze girdle."""
    def build(d):
        rng, parts, ways = np.random.default_rng(23), [], []
        golden = math.pi * (3 - math.sqrt(5))
        for k in range(16):
            y = 1 - 2 * (k + 0.5) / 16
            r = math.sqrt(1 - y * y)
            ways.append(np.array([math.cos(k * golden) * r, y, math.sin(k * golden) * r]) + rng.normal(0, 0.10, 3))
        long = [1.55, 1.02, 1.42, 0.86]
        for k, way in enumerate(ways):
            length = long[k % 4] * rng.uniform(0.96, 1.03)
            c = crystal('glow', length, 0.085 + 0.050 * length, rng, (0.011, 0.011, 0)[d], (6, 6, 4)[d], foot=0.60, point=2.9)
            parts.append(c.moved(aim(way, rng.random() * 6)))
        for k in range((22, 12, 0)[d]):  # small needles between them
            c = crystal('glow', rng.uniform(0.52, 0.78), 0.055, rng, 0.007 if d == 0 else 0, 5 if d == 0 else 4, foot=0.7, point=3)
            parts.append(c.moved(aim(unit(rng.normal(0, 1, 3)), 0)))
        # the heart: a lump of frozen snow, all of it in the white end of the picture
        def lump(p):
            return np.linalg.norm(p, axis=1) - 0.42 - 0.05 * noise('fbm', p, 0.22, 3) + 0.05 * np.abs(noise('facet', p, 0.26, 4))
        v, t = sculpt(lump, (-0.7,) * 3, (0.7,) * 3, 0.03)
        v, t = decimate(v, t, (900, 260, 60)[d])
        n = normals(v, t)
        parts.append(Part('glow', v, t, n, np.stack([np.arctan2(v[:, 2], v[:, 0]) / TAU * 2, 0.02 + 0.06 * (v[:, 1] + 0.5)], 1)))
        section = [(0.56 + 0.045 * math.cos(q), 0.085 * math.sin(q), 0.57 + 0.1 * k / 8) for k, q in enumerate(np.linspace(0, TAU, (9, 7, 4)[d]))]
        tilt = rotation((0, 0, 1), 0.32) @ rotation((1, 0, 0), 0.25)
        parts.append(band('bronze', section, (40, 20, 9)[d], 2, 60).moved(tilt))
        if d < 2:
            for k in range(6):
                a = k * TAU / 6 + 0.2
                for s in (1, -1):  # leaves that clasp the heart
                    path = curve([(0.57 * math.cos(a), 0, 0.57 * math.sin(a)), (0.60 * math.cos(a + 0.1), s * 0.16, 0.60 * math.sin(a + 0.1)), (0.50 * math.cos(a + 0.3), s * 0.33, 0.50 * math.sin(a + 0.3)), (0.36 * math.cos(a + 0.5), s * 0.40, 0.36 * math.sin(a + 0.5))], (9, 5)[d])
                    parts.append(rod(path, np.linspace(0.036, 0.008, len(path)), (6, 4)[d]).moved(tilt))
                boss = lathe('bronze', [(0.0, 0.075), (0.03, 0.065), (0.045, 0.035), (0.07, 0.02), (0.08, 0.0)], (10, 6)[d])
                at = np.array([math.cos(a + 0.5) * 0.60, 0, math.sin(a + 0.5) * 0.60], F)
                parts.append(boss.moved(tilt @ aim(at), tilt @ at))
        return centred(parts)

    glow = {'glow': {**baked('ice'), 'glow': [1, 1, 1], 'emissive': 'ice_glow', 'strength': 1.6}}
    return [build(0), build(1), build(2)], {**BRONZE, **glow}, 0.5


def orb_thunder():
    """A lump of black storm stone, split open by the lightning that is still in it."""
    rng = np.random.default_rng(41)
    # the ways of the bolt: three great clefts through the stone and finer branches, as distance to warped planes
    planes = [(unit(np.array(n, F)), c, w) for n, c, w in (((0.93, 0.25, 0.28), 0.06, 0.040), ((-0.32, 0.86, 0.42), 0.10, 0.034), ((0.15, -0.45, 0.88), -0.06, 0.030))]

    def clefts(p):
        q = warp(p, 0.42, 0.055, 6) + 0.05 * np.stack([noise('facet', p, 0.30, s) for s in (7, 8, 9)], 1)
        great = np.min([np.abs(q @ n - c) - w for n, c, w in planes], axis=0)
        fine = noise('edge', warp(p, 0.3, 0.05, 12), 0.40, 14) * 0.16 - 0.004 + 0.05 * step(-0.2, 0.9, noise('fbm', p, 0.5, 15))
        return great, fine

    def field(p):
        lump = field_outer(p, ways, chip) - 0.010 * noise('fbm', p, 0.14, 4)
        great, fine = clefts(p)
        lump = smax(lump, -(great + 0.012), 0.03)
        lump = np.maximum(lump, -(fine * 1.2 + np.maximum(0, -lump - 0.07)))
        return smin(lump, np.linalg.norm(p, axis=1) - 0.86 + 0.03 * noise('fbm', p, 0.2, 5), 0.02)  # the burning inside

    ways = rng.normal(0, 1, (16, 3))
    chip = rng.uniform(0.86, 1.04, 16)
    v, t = sculpt(field, (-1.4,) * 3, (1.4,) * 3, 0.020)
    size = 1024
    low, lt = decimate(v, t, 3600)
    uv = unwrap(low, lt)
    uv = uv * [1, 0.90] + [0, 0.095]  # the top strip belongs to the frozen lightning
    cn = corner_normals(low, lt, 60)
    mask, pos, nor, tan, bit = frames(low, lt, cn, uv, size, size)
    high = bake((low, lt), uv, (v, t), size, size, 'NORMAL', 0.04)[..., :3] * 2 - 1
    p, sharp = pos[mask], unit(high[mask])
    blank = np.linalg.norm(high[mask], axis=1) < 0.2
    sharp[blank] = nor[mask][blank]
    great, fine = clefts(p)
    depth = np.clip(-field_outer(p, ways, chip), 0, 1)
    vein = np.maximum(np.exp(-np.maximum(great, 0) / 0.030) * 1.0, 0.9 * np.exp(-np.maximum(fine, 0) / 0.008))
    halo = np.maximum(np.exp(-np.maximum(great, 0) / 0.13), 0.6 * np.exp(-np.maximum(fine, 0) / 0.035))
    inside = step(0.10, 0.26, depth)
    storm = 0.5 + 0.22 * noise('ridge', warp(p, 0.4, 0.1, 21), 0.35, 22)
    grit, tone = noise('fbm', p, 0.05, 23), noise('fbm', p, 0.5, 24)
    stone = mix(np.array([0.020, 0.024, 0.034], F), np.array([0.085, 0.100, 0.130], F), step(-1.6, 1.8, tone + 0.45 * grit)[:, None])
    stone = mix(stone, np.array([0.20, 0.25, 0.32], F), (0.55 * step(0.8, 1.8, noise('ridge', p, 0.22, 25)))[:, None])
    glass = np.array([0.30, 0.42, 0.55], F)
    c = mix(stone, glass, (0.8 * step(0.25, 0.9, halo))[:, None])
    blue, white = np.array([0.035, 0.22, 1.0], F), np.array([0.62, 0.86, 1.0], F)
    hot = np.clip(np.maximum(vein, inside * storm * 1.1), 0, 1)
    e = mix(blue, white, step(0.45, 1.0, hot)[:, None]) * (hot ** 1.3 + 0.10 * halo ** 2)[:, None]
    sheets = {}
    for key, data in (('color', c), ('glow', e), ('normal', to_tangent(sharp + 0.10 * np.stack([noise('fbm', p, 0.035, s) for s in (31, 32, 33)], 1) * (1 - inside)[:, None], nor[mask], tan[mask], bit[mask])),
                      ('orm', np.stack([np.ones(len(p), F), np.clip(0.62 + 0.10 * grit - 0.40 * step(0.2, 0.8, halo), 0.12, 1), 0.12 * np.ones(len(p), F)], 1))):
        full = np.zeros((size, size, 3), F)
        full[mask] = data
        full = fill(full, mask)
        strip = int(size * 0.085)
        across = np.linspace(-1, 1, strip, dtype=F)[:, None] * np.ones((1, size), F)
        if key == 'glow':
            core = np.exp(-(across / 0.45) ** 2) * (0.75 + 0.25 * np.sin(np.arange(size, dtype=F) / size * TAU * 9)[None])
            full[:strip] = mix(blue, white, step(0.25, 0.9, core)[..., None]) * (0.35 + 0.65 * core[..., None])
        else:
            full[:strip] = {'color': glass, 'normal': (0.5, 0.5, 1), 'orm': (1, 0.14, 0)}[key]
        sheets[key] = full
    for key, full in sheets.items():
        save('storm_' + key, srgb(full) if key in ('color', 'glow') else full)

    def branch(d):
        """Fulgurite: forked glass that the lightning left standing out of the clefts."""
        rng, parts = np.random.default_rng(8), []
        for k in range(7):
            n = planes[k % 3]
            way = unit(rng.normal(0, 1, 3))
            way = unit(way - n[0] * (way @ n[0]))
            side = unit(np.cross(way, n[0]))
            length = (0.95, 0.60, 0.78)[k % 3] * rng.uniform(0.9, 1.15)
            pts, at = [way * 0.72 + n[0] * n[1]], way * 0.72 + n[0] * n[1]
            for j in range(5):
                at = at + (way + side * (0.75 if j % 2 else -0.75) * rng.uniform(0.6, 1.1) + n[0] * rng.uniform(-0.25, 0.25)) * (0.28 + length) / 5.4
                pts.append(at)
            jobs = [(pts, 0.066)]
            if d < 2:
                jobs += [([pts[j], pts[j] + (way * 0.5 + side * s) * 0.16, pts[j] + (way * 1.1 + side * s * 1.1) * 0.27], 0.034) for j, s in ((2, 1), (3, -1))]
            for path, radius in jobs:
                b = tube('glow', path, np.linspace(radius, 0.005, len(path)), (6, 4, 3)[d], (9, 1), 0)
                b.uv[:] = np.stack([b.uv[:, 1] * 0.4, 0.008 + 0.068 * np.mod(b.uv[:, 0], 1.0001)], 1)
                parts.append(b)
        return parts

    def harness(d):
        """Two bronze straps that keep the halves together."""
        parts = []
        for turn, r in ((rotation((0, 0, 1), 0.42) @ rotation((1, 0, 0), 0.15), 1.12), (rotation((0, 0, 1), 0.42 + math.pi / 2) @ rotation((1, 0, 0), -0.12), 1.155)):
            g = lambda t: (0.85 + 1.95 * t) / 14.4
            h, c = 0.085, 0.014
            section = [(r - 0.02, h, 0.6), (r + 0.030, h, 0.58), (r + 0.044, h - c, g(0.02)), (r + 0.050, 0, g(0.5)), (r + 0.044, c - h, g(0.98)), (r + 0.030, -h, 0.58), (r - 0.02, -h, 0.6), (r - 0.02, h, 0.6)]
            parts.append(band('bronze', section if d < 2 else [section[0], section[2], section[4], section[6], section[0]], (56, 26, 12)[d], 8, 32, (r, 0)).moved(turn))
        cross = rotation((0, 0, 1), 0.42)
        for s in (1, -1):
            boss = lathe('bronze', [(0.0, 0.20), (0.03, 0.18), (0.05, 0.14), (0.035, 0.115), (0.09, 0.10), (0.15, 0.07), (0.17, 0.03), (0.22, 0.015), (0.235, -0.03)] if d < 2 else [(0, 0.2), (0.15, 0.07), (0.235, -0.03)], (16, 9, 5)[d])
            at = cross @ np.array([0, 0, s * 1.165], F)
            parts.append(boss.moved(aim(at), at))
        return parts

    def stone_part(count):
        if count == len(lt):
            data = weld(low, lt, cn, uv.astype(F))
            return Part('glow', **data)
        return simpler(Part('glow', **weld(low, lt, cn, uv.astype(F))), count)

    lods = [centred([stone_part(c)] + branch(d) + harness(d)) for d, c in enumerate((len(lt), 1100, 240))]
    glow = {'glow': {**baked('storm'), 'glow': [1, 1, 1], 'emissive': 'storm_glow', 'strength': 3}}
    return lods, {**BRONZE, **glow}, 0.5


def field_outer(p, ways, chip):
    """Distance to the uncut outside of the storm stone, chipped flat like flint."""
    r = p * np.array([1.0, 0.92, 1.06], F)
    lump = np.linalg.norm(r, axis=1) - 1.12 - 0.12 * noise('soft', p, 0.8, 2)
    for k in range(16):
        lump = smax(lump, r @ unit(ways[k]) - chip[k], 0.03)
    return lump - 0.035 * noise('facet', p, 0.34, 3)


def simpler(part, count):
    """Coarser copy that keeps its place in the picture: Blender's collapse with the uvs protected."""
    o = to_object(part.v, part.t, 'work', part.uv[part.t])
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bm.to_mesh(o.data)
    bm.free()
    m = o.modifiers.new('d', 'DECIMATE')
    m.ratio = count / len(part.t)
    apply_modifiers(o)
    v, t = read_triangles(o)
    uv = np.empty(len(o.data.loops) * 2, F)
    o.data.uv_layers[0].data.foreach_get('uv', uv)
    corners = np.empty(len(t) * 3, np.int32)
    o.data.loop_triangles.foreach_get('loops', corners)
    remove(o)
    uv = uv.reshape(-1, 2)[corners].reshape(-1, 3, 2)
    uv[..., 1] = 1 - uv[..., 1]
    return Part(part.material, **weld(v, t, corner_normals(v, t, 60), uv))


# ---------------------------------------------------------------- the ice around a frozen rider
def shell(seed, crown):
    """Crystals that burst out of the glider and close around the rider. uv1: share of the growth at which a crystal
    starts, and how far a point lies along it. The game scales each crystal from the deck."""
    def build(d):
        rng, parts = np.random.default_rng(seed), []

        def put(way, start, length, radius, late):
            detail = (0.022 if length > 1.2 else 0.013, 0.02 if length > 1.2 else 0, 0)[d]
            c = crystal('ice', length, radius, rng, detail, 6 if d < 2 else 5, foot=0.60, point=1.7)
            c.uv1 = np.stack([np.full(len(c.v), late, F), np.clip(c.v[:, 1] / length, 0, 1)], 1)
            parts.append(c.moved(aim(way, rng.random() * 6), start))

        # The great fan: long ones to the sides and behind, low in front of the face.
        for k in range(crown):
            a = (k + rng.uniform(-0.25, 0.25)) / crown * TAU
            front = max(0.0, -math.sin(a))  # -z is forward
            rise = rng.uniform(0.30, 1.25) * (1 - 0.55 * front)
            length = rng.uniform(2.1, 3.0) * (1 - 0.22 * abs(math.sin(a)) - 0.15 * front) * (1 - 0.12 * rise)
            way = np.array([math.cos(a), rise * 0.85, math.sin(a) * 0.62])
            put(way, (math.cos(a) * 0.25, -0.35, math.sin(a) * 0.35), length, rng.uniform(0.15, 0.25), rng.uniform(0, 0.5))
        # Pillars that lock the figure in: close to the body, almost upright.
        for k in range(7):
            a = (k + rng.uniform(-0.2, 0.2)) / 7 * TAU + 0.4
            put((math.cos(a) * 0.20 + rng.normal(0, 0.10), 1, math.sin(a) * 0.20 + rng.normal(0, 0.10)), (math.cos(a) * 0.72, -0.25, math.sin(a) * 0.70), rng.uniform(1.0, 1.35) if math.sin(a) < -0.2 else rng.uniform(1.5, 2.15), rng.uniform(0.14, 0.22), 0.25 + rng.uniform(0, 0.3))
        # Roots below the deck, and splinters on the wings.
        for k in range(8):
            a = rng.random() * TAU
            put((math.cos(a) * 0.9, rng.uniform(-1.3, -0.35), math.sin(a) * 0.8), (math.cos(a) * 0.3, 0.0, math.sin(a) * 0.3), rng.uniform(0.9, 1.7), rng.uniform(0.12, 0.20), rng.uniform(0.1, 0.4))
        for k in range((20, 12, 5)[d]):
            x = rng.choice([-1, 1]) * rng.uniform(0.5, 1.45)
            put((x * 0.35 + rng.normal(0, 0.4), rng.choice([1, 1, -0.8]), rng.normal(0, 0.6)), (x, -0.10, rng.uniform(-0.15, 0.22)), rng.uniform(0.4, 0.95), rng.uniform(0.07, 0.13), 0.35 + rng.uniform(0, 0.35))
        # A lump of frosted ice that swallows deck and boots.
        def lump(p):
            q = p - [0, -0.02, 0.02]
            return ellipsoid(q, (0, 0, 0), (0.80, 0.19, 0.44)) - 0.09 * noise('facet', p, 0.34, seed) - 0.03 * noise('fbm', p, 0.3, seed + 1)
        v, t = sculpt(lump, (-1.4, -0.7, -1.0), (1.4, 0.7, 1.0), 0.05)
        v, t = decimate(v, t, (700, 260, 90)[d])
        base = Part('ice', v, t, normals(v, t), np.stack([v[:, 0] * 0.9 + v[:, 2] * 0.5, 0.16 + 0.30 * (v[:, 1] + 0.4)], 1))
        base.uv1 = np.stack([np.zeros(len(v)), np.full(len(v), 0.12)], 1).astype(F)
        parts.append(base)
        # six metres across, the rider's deck stays at the origin
        every = np.concatenate([p.v for p in parts])
        k = 6.0 / np.ptp(every[:, 0])
        out = []
        for p in parts:
            q = p.moved(size=k)
            q.uv1 = p.uv1
            out.append(q)
        return out

    return [build(0), build(1), build(2)], {'ice': {**baked('ice'), 'glow': [1, 1, 1], 'emissive': 'ice_glow', 'strength': 0.6}}, 0.0


def ice_1():
    return shell(61, 13)


def ice_2():
    return shell(78, 11)


# ---------------------------------------------------------------- run
JOBS_IN_ORDER = ['textures', 'orb_surge', 'orb_thunder', 'orb_gate', 'orb_frost', 'ice_1', 'ice_2']
stage()
for number, job in enumerate(JOBS_IN_ORDER):
    if job not in (globals().get('JOBS') or wanted(JOBS_IN_ORDER)):
        continue
    if job == 'textures':
        textures()
        continue
    wipe(job)
    levels, table, reach = globals()[job]()
    if reach:
        levels = [shade(level, reach) for level in levels]
    export(job, levels, table, [ball((0, 0, 0), 1.4)] if job.startswith('orb') else [])
    show(job, levels, table, (number - 1) * 5)
