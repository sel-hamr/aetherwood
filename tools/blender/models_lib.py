"""Shared tools for the Aetherwood model library: noise, sculpting, unwrapping, baking and the hand-over to models_pack.mjs.

All coordinates are game coordinates (metres, y up, forward -Z). Blender is used as a mesh and bake engine only.
UVs follow glTF: v = 0 is the top row of the image.
"""
import json
import math
import os

import bpy
import numpy as np
import openvdb
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SOURCE = os.path.join(ROOT, 'source_assets', 'models')
BUILD = os.path.join(SOURCE, 'build')
os.makedirs(os.path.join(BUILD, 'textures'), exist_ok=True)

F = np.float32
UP = np.array([0, 1, 0], F)


# ---------------------------------------------------------------- maths
def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def capsule(p, a, b, ra, rb):
    """Distance to a tapered capsule."""
    a, b = np.asarray(a, F), np.asarray(b, F)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * ab, axis=1) - (ra + (rb - ra) * t)


def ellipsoid(p, c, r):
    q = (p - np.asarray(c, F)) / np.asarray(r, F)
    k = np.linalg.norm(q, axis=1)
    return (k - 1) * float(min(r))


def rotation(axis, angle):
    x, y, z = unit(np.asarray(axis, float))
    c, s, t = math.cos(angle), math.sin(angle), 1 - math.cos(angle)
    return np.array([[t*x*x+c, t*x*y-s*z, t*x*z+s*y], [t*x*y+s*z, t*y*y+c, t*y*z-s*x], [t*x*z-s*y, t*y*z+s*x, t*z*z+c]], F)


def linear(srgb):
    s = np.asarray(srgb, F)
    return np.where(s <= 0.04045, s / 12.92, ((np.maximum(s, 0) + 0.055) / 1.055) ** 2.4).astype(F)


def srgb(lin):
    v = np.clip(lin, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * np.maximum(v, 1e-9) ** (1 / 2.4) - 0.055).astype(F)


def colour(code):
    """'#rrggbb' as linear rgb."""
    return linear([int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)])


# ---------------------------------------------------------------- periodic noise volumes, sampled anywhere
VOLUME = 128


def _spline(size, cells):
    """Matrix that turns `cells` periodic lattice values into `size` cubic B-spline samples."""
    m = np.zeros((size, cells), F)
    for i in range(size):
        x = i / size * cells
        k, t = int(x), x - int(x)
        for o, w in enumerate(((1-t)**3/6, (3*t**3-6*t*t+4)/6, (-3*t**3+3*t*t+3*t+1)/6, t**3/6)):
            m[i, (k + o - 1) % cells] += w
    return m


def _octave(rng, cells):
    m = _spline(VOLUME, cells)
    a = rng.standard_normal((cells,) * 3).astype(F)
    a = np.tensordot(m, a, (1, 0))
    a = np.tensordot(m, a, (1, 1)).transpose(1, 0, 2)
    return np.tensordot(a, m, (2, 1))


def _volumes():
    path = os.path.join(BUILD, 'noise.npz')
    if os.path.exists(path):
        return dict(np.load(path))
    rng = np.random.default_rng(7)
    soft = _octave(rng, 8)
    fbm = sum(_octave(rng, 8 * 2 ** o) * 0.5 ** o for o in range(3))
    ridge = sum((1 - 2.2 * np.abs(_octave(rng, 8 * 2 ** o))) * 0.5 ** o for o in range(3))
    cells = 8
    seeds = rng.random((cells,) * 3 + (3,)).astype(F)
    tilt = unit(rng.standard_normal((cells,) * 3 + (3,))).astype(F)
    level = rng.random((cells,) * 3).astype(F)
    g = np.stack(np.meshgrid(*[np.arange(VOLUME, dtype=F) / VOLUME * cells] * 3, indexing='ij'), -1).reshape(-1, 3)
    base = np.floor(g).astype(int)
    f1, f2 = np.full(len(g), 9, F), np.full(len(g), 9, F)
    facet, cell = np.zeros(len(g), F), np.zeros(len(g), F)
    for o in np.ndindex(3, 3, 3):
        c = base + np.array(o) - 1
        w = tuple((c % cells).T)
        d = g - (c + seeds[w])
        r = np.linalg.norm(d, axis=1)
        near = r < f1
        f2 = np.where(near, f1, np.minimum(f2, r))
        f1 = np.where(near, r, f1)
        facet = np.where(near, (d * tilt[w]).sum(1) + level[w] - 0.5, facet)
        cell = np.where(near, level[w], cell)
    shape = (VOLUME,) * 3
    out = {k: ((v - v.mean()) / v.std()).astype(F) for k, v in dict(soft=soft, fbm=fbm, ridge=ridge).items()}
    out |= {'facet': facet.reshape(shape), 'edge': (f2 - f1).reshape(shape), 'cell': cell.reshape(shape), 'near': f1.reshape(shape)}
    np.savez(path, **out)
    return out


NOISE = _volumes()


def noise(kind, p, scale=1.0, seed=0, nearest=False):
    """Sample a volume at points p. `scale` (number or xyz) is the size of one feature in metres."""
    offset = np.array([seed * 0.3719 + 0.13, seed * 0.7131 + 0.41, seed * 0.5377 + 0.77], F) * VOLUME
    q = np.asarray(p, F) / np.asarray(scale, F) * (VOLUME / 8) + offset
    v = NOISE[kind].ravel()
    m = VOLUME - 1
    if nearest:
        i = np.round(q).astype(np.int64) & m
        return v[(i[:, 0] * VOLUME + i[:, 1]) * VOLUME + i[:, 2]]
    f = np.floor(q)
    t = q - f
    i = f.astype(np.int64)
    a, b = i & m, (i + 1) & m
    out = np.zeros(len(q), F)
    for x, wx in ((a[:, 0], 1 - t[:, 0]), (b[:, 0], t[:, 0])):
        for y, wy in ((a[:, 1], 1 - t[:, 1]), (b[:, 1], t[:, 1])):
            h = (x * VOLUME + y) * VOLUME
            w = wx * wy
            out += w * (v[h + a[:, 2]] * (1 - t[:, 2]) + v[h + b[:, 2]] * t[:, 2])
    return out


def warp(p, scale, amount, seed=0):
    return p + amount * np.stack([noise('soft', p, scale, seed + k) for k in (11, 23, 37)], 1)


# ---------------------------------------------------------------- sculpting
def sculpt(field, low, high, cell):
    """Mesh the zero surface of field(points) -> distance inside a box. Returns vertices, triangles."""
    low, high = np.asarray(low, float), np.asarray(high, float)
    n = np.ceil((high - low) / cell).astype(int) + 1
    ys, zs = np.meshgrid(np.arange(n[1]), np.arange(n[2]), indexing='ij')
    sheet = np.stack([np.zeros(ys.size), ys.ravel(), zs.ravel()], 1)
    grid = np.empty(n, F)
    slab = max(1, int(1_500_000 / sheet.shape[0]))
    for x in range(0, n[0], slab):
        k = min(slab, n[0] - x)
        p = np.concatenate([sheet + [x + i, 0, 0] for i in range(k)]) * cell + low
        grid[x:x + k] = field(p.astype(F)).reshape(k, n[1], n[2])
    edge = 0.5 * cell
    for a in range(3):
        for s in (0, -1):
            np.moveaxis(grid, a, 0)[s] = np.maximum(np.moveaxis(grid, a, 0)[s], edge)
    vdb = openvdb.FloatGrid(background=float(4 * cell))
    vdb.copyFromArray(np.clip(grid, -4 * cell, 4 * cell))
    vdb.gridClass = openvdb.GridClass.LEVEL_SET
    points, quads = vdb.convertToQuads(0.0)
    tris = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]]).astype(np.int64)
    v = (points * cell + low).astype(F)
    if volume(v, tris) < 0:
        tris = tris[:, ::-1]
    return keep_large(v, tris)


def volume(v, t):
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    return float((a * np.cross(b, c)).sum() / 6)


def keep_large(v, t, share=0.02):
    """Drop loose crumbs smaller than `share` of the biggest piece."""
    root = np.arange(len(v))
    while True:
        low = np.minimum(np.minimum(root[t[:, 0]], root[t[:, 1]]), root[t[:, 2]])
        new = root.copy()
        for k in range(3):
            np.minimum.at(new, t[:, k], low)
        new = new[new]
        if (new == root).all():
            break
        root = new
    count = np.bincount(root[t[:, 0]], minlength=len(v))
    return compact(v, t[count[root[t[:, 0]]] >= share * count.max()])


def compact(v, t):
    used, inverse = np.unique(t, return_inverse=True)
    return v[used], inverse.reshape(-1, 3)


def normals(v, t):
    n = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    out = np.zeros_like(v)
    for k in range(3):
        for a in range(3):
            out[:, a] += np.bincount(t[:, k], n[:, a], len(v)).astype(F)
    return unit(out)


def displace(v, t, amount):
    """Push vertices along their normals by amount(points, normals)."""
    n = normals(v, t)
    return v + n * amount(v, n)[:, None]


# ---------------------------------------------------------------- Blender bridge
def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def to_object(v, t, name='work', uv=None):
    m = bpy.data.meshes.new(name)
    m.vertices.add(len(v))
    m.vertices.foreach_set('co', np.asarray(v, F).ravel())
    m.loops.add(len(t) * 3)
    m.loops.foreach_set('vertex_index', np.asarray(t, np.int32).ravel())
    m.polygons.add(len(t))
    m.polygons.foreach_set('loop_start', np.arange(len(t), dtype=np.int32) * 3)
    if uv is not None:
        flipped = np.asarray(uv, F).copy()
        flipped[..., 1] = 1 - flipped[..., 1]
        m.uv_layers.new(name='uv').data.foreach_set('uv', flipped.ravel())
    m.update(calc_edges=True)
    m.shade_smooth()
    o = bpy.data.objects.new(name, m)
    bpy.context.scene.collection.objects.link(o)
    return o


def select(*objects):
    for o in bpy.context.scene.objects:
        o.select_set(o in objects)
    bpy.context.view_layer.objects.active = objects[-1]


def apply_modifiers(o):
    graph = bpy.context.evaluated_depsgraph_get()
    done = bpy.data.meshes.new_from_object(o.evaluated_get(graph), depsgraph=graph)
    old = o.data
    o.modifiers.clear()
    o.data = done
    bpy.data.meshes.remove(old)


def read_triangles(o):
    m = o.data
    m.calc_loop_triangles()
    v = np.empty(len(m.vertices) * 3, F)
    m.vertices.foreach_get('co', v)
    t = np.empty(len(m.loop_triangles) * 3, np.int32)
    m.loop_triangles.foreach_get('vertices', t)
    return v.reshape(-1, 3), t.reshape(-1, 3).astype(np.int64)


def remove(*objects):
    for o in objects:
        m = o.data
        bpy.data.objects.remove(o)
        bpy.data.meshes.remove(m)


def decimate(v, t, triangles):
    if len(t) <= triangles:
        return v, t
    o = to_object(v, t)
    d = o.modifiers.new('d', 'DECIMATE')
    d.ratio = triangles / len(t)
    apply_modifiers(o)
    out = read_triangles(o)
    remove(o)
    return out


def unwrap(v, t, angle=66, margin=0.004):
    """Smart projection. Returns uv per corner, shape (triangles, 3, 2)."""
    o = to_object(v, t)
    select(o)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, area_weight=0.6)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(o.data.loops) * 2, F)
    o.data.uv_layers[0].data.foreach_get('uv', uv)
    remove(o)
    uv = uv.reshape(-1, 3, 2)
    uv[..., 1] = 1 - uv[..., 1]
    return uv


def _cycles(samples):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    p = bpy.context.preferences.addons['cycles'].preferences
    p.compute_device_type = 'OPTIX'
    p.refresh_devices()
    for d in p.devices:
        d.use = d.type == 'OPTIX'
    s.cycles.device = 'GPU'
    s.cycles.samples = samples
    s.cycles.use_denoising = False
    if s.world is None:
        s.world = bpy.data.worlds.new('w')


def bake(low, uv, high, width, height, kind, reach, samples=1, distance=None):
    """Bake `kind` from high (v, t) onto low (v, t) with uv. Returns an array with row 0 at the top."""
    _cycles(samples)
    if distance:
        bpy.context.scene.world.light_settings.distance = distance
    hi, lo = to_object(*high, 'high'), to_object(*low, 'low', uv)
    image = bpy.data.images.new('bake', width, height, float_buffer=True, alpha=True)
    material = bpy.data.materials.new('bake')
    material.use_nodes = True
    node = material.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = image
    material.node_tree.nodes.active = node
    lo.data.materials.append(material)
    select(hi, lo)
    options = dict(normal_space='OBJECT', normal_r='POS_X', normal_g='POS_Y', normal_b='POS_Z') if kind == 'NORMAL' else {}
    bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=reach, max_ray_distance=reach * 2.5, margin=0, use_clear=True, **options)
    data = np.empty(width * height * 4, F)
    image.pixels.foreach_get(data)
    remove(hi, lo)
    bpy.data.images.remove(image)
    bpy.data.materials.remove(material)
    return data.reshape(height, width, 4)[::-1]


def vertex_occlusion(v, t, distance, samples=64):
    """Ambient occlusion per vertex, 0..1."""
    _cycles(samples)
    bpy.context.scene.world.light_settings.distance = distance
    o = to_object(v, t)
    o.data.color_attributes.new('ao', 'FLOAT_COLOR', 'POINT')
    o.data.materials.append(bpy.data.materials.new('ao'))
    select(o)
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    c = np.empty(len(v) * 4, F)
    o.data.color_attributes['ao'].data.foreach_get('color', c)
    remove(o)
    return np.clip(np.nan_to_num(c.reshape(-1, 4)[:, 0], nan=1), 0, 1)


# ---------------------------------------------------------------- images
def load(asset, kind, size=None):
    """A source texture as float array, row 0 at the top, colour maps in linear light."""
    folder = os.path.join(SOURCE, asset)
    if kind in ('diff', 'nor', 'arm', 'disp'):
        path = os.path.join(folder, kind + '.jpg')
    else:
        path = os.path.join(folder, next(f for f in os.listdir(folder) if f.endswith(kind + '.jpg')))
    image = bpy.data.images.load(path)
    image.colorspace_settings.name = 'Non-Color'
    if size:
        image.scale(*size)
    w, h = image.size
    data = np.empty(w * h * 4, F)
    image.pixels.foreach_get(data)
    bpy.data.images.remove(image)
    data = data.reshape(h, w, 4)[::-1, :, :3]
    return linear(data) if kind in ('diff', 'Color') else data.copy()


def save(name, data):
    """Write source_assets/models/build/textures/<name>.png. Data is 0..1 as it should be stored."""
    h, w, c = data.shape
    full = np.ones((h, w, 4), F)
    full[..., :c] = np.clip(data, 0, 1)
    image = bpy.data.images.new(name, w, h, alpha=c == 4)
    image.colorspace_settings.name = 'Non-Color'
    image.alpha_mode = 'CHANNEL_PACKED'
    image.pixels.foreach_set(full[::-1].ravel())
    image.filepath_raw = os.path.join(BUILD, 'textures', name + '.png')
    image.file_format = 'PNG'
    image.save()
    bpy.data.images.remove(image)


def shrink(a):
    return 0.25 * (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2])


def fill(data, mask):
    """Spread the values inside mask over the empty texels, so mip levels never pick up black."""
    weight = mask.astype(F)[..., None]
    levels = [(data * weight, weight)]
    while min(levels[-1][0].shape[:2]) > 1:
        levels.append(tuple(shrink(x) for x in levels[-1]))
    value = levels[-1][0] / np.maximum(levels[-1][1], 1e-6)
    for d, w in reversed(levels[:-1]):
        value = value.repeat(2, 0).repeat(2, 1)
        value = np.where(w > 1e-4, d / np.maximum(w, 1e-4), value)
    return value


def lookup(image, u, v):
    """Bilinear, repeating sample at uv."""
    h, w = image.shape[:2]
    x, y = u * w - 0.5, v * h - 0.5
    x0, y0 = np.floor(x), np.floor(y)
    fx, fy = (x - x0)[:, None].astype(F), (y - y0)[:, None].astype(F)
    x0, y0 = x0.astype(np.int64) % w, y0.astype(np.int64) % h
    x1, y1 = (x0 + 1) % w, (y0 + 1) % h
    flat = image.reshape(h * w, -1)
    return (flat[y0*w+x0]*(1-fx) + flat[y0*w+x1]*fx)*(1-fy) + (flat[y1*w+x0]*(1-fx) + flat[y1*w+x1]*fx)*fy


class Layer:
    """One scanned material, projected from three sides."""

    def __init__(self, asset, metres, tint=(1, 1, 1), grey=0.0, bump=1.0):
        self.metres, self.bump = metres, bump
        c = load(asset, 'diff')
        c = mix(c, c.mean(-1, keepdims=True), grey) * np.asarray(tint, F)
        arm = load(asset, 'arm')
        self.image = np.concatenate([c, load(asset, 'nor') * 2 - 1, arm[..., :2], load(asset, 'disp')[..., :1]], -1)

    def sample(self, p, n):
        """colour (3), normal (3), occlusion, roughness, height"""
        w = np.abs(n) ** 6
        w /= w.sum(1, keepdims=True)
        colour_out, normal_out, rest = np.zeros((len(p), 3), F), np.zeros((len(p), 3), F), np.zeros((len(p), 3), F)
        for a, (i, j) in enumerate(((2, 1), (0, 2), (0, 1))):
            on = w[:, a] > 0.01
            if not on.any():
                continue
            s, k = lookup(self.image, p[on, i] / self.metres, -p[on, j] / self.metres), w[on, a, None]
            colour_out[on] += s[:, :3] * k
            rest[on] += s[:, 6:9] * k
            d = np.zeros((len(s), 3), F)
            d[:, i], d[:, j] = s[:, 3] * self.bump, s[:, 4] * self.bump
            normal_out[on] += d * k
        return colour_out, unit(n + normal_out), rest[:, 0], rest[:, 1], rest[:, 2]


# ---------------------------------------------------------------- texel frames
def frames(v, t, n, uv, width, height):
    """Position, normal and tangent frame (as Three.js derives it) for every covered texel."""
    shape = (height, width)
    mask = np.zeros(shape, bool)
    pos, nor, tan, bit = (np.zeros(shape + (3,), F) for _ in range(4))
    size = np.array([width, height], float)
    corners = uv.astype(float) * size - 0.5
    for k in range(len(t)):
        a, b, c = corners[k]
        lo = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int), 0)
        hi = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 1, [width, height])
        e1, e2 = b - a, c - a
        det = e1[0] * e2[1] - e1[1] * e2[0]
        if abs(det) < 1e-9 or (hi <= lo).any():
            continue
        x, y = np.meshgrid(np.arange(lo[0], hi[0]) - a[0], np.arange(lo[1], hi[1]) - a[1])
        wb, wc = (x * e2[1] - y * e2[0]) / det, (y * e1[0] - x * e1[1]) / det
        slack = 0.75 * max(abs(e1).max(), abs(e2).max()) / abs(det)
        inside = (wb >= -slack) & (wc >= -slack) & (wb + wc <= 1 + slack)
        if not inside.any():
            continue
        wb, wc = wb[inside][:, None], wc[inside][:, None]
        ys, xs = np.nonzero(inside)
        ys, xs = ys + lo[1], xs + lo[0]
        pa, pb, pc = v[t[k]]
        na, nb, nc = n[k] if n.ndim == 3 else n[t[k]]
        nn = unit(na + wb * (nb - na) + wc * (nc - na))
        p1, p2 = pb - pa, pc - pa
        face = np.cross(p1, p2)
        area = face @ face
        if area < 1e-14:
            continue
        g1, g2 = np.cross(p2, face) / area, np.cross(face, p1) / area
        gu = (e1[0] * g1 + e2[0] * g2) / width
        gv = -(e1[1] * g1 + e2[1] * g2) / height
        tu, tv = gu - nn * (nn @ gu)[:, None], gv - nn * (nn @ gv)[:, None]
        scale = 1 / np.sqrt(np.maximum(np.maximum((tu**2).sum(1), (tv**2).sum(1)), 1e-20))[:, None]
        mask[ys, xs] = True
        pos[ys, xs], nor[ys, xs] = pa + wb * p1 + wc * p2, nn
        tan[ys, xs], bit[ys, xs] = tu * scale, tv * scale
    return mask, pos, nor, tan, bit


def to_tangent(n, nor, tan, bit):
    """Object-space normals as tangent-space values 0..1."""
    t, b = unit(tan), unit(bit)
    x, y, z = (n * t).sum(-1), (n * b).sum(-1), np.maximum((n * nor).sum(-1), 0.05)
    return unit(np.stack([x, y, z], -1)) * 0.5 + 0.5


# ---------------------------------------------------------------- modelling
def rail(points):
    """Two directions across a path that never twist suddenly."""
    points = np.asarray(points, float)
    way = unit(np.gradient(points, axis=0))
    side = np.zeros_like(points)
    s = np.cross(way[0], [0, 0, 1] if abs(way[0][2]) < 0.8 else [1, 0, 0])
    for i, w in enumerate(way):
        s = s - w * (s @ w)
        side[i] = s = s / max(np.linalg.norm(s), 1e-9)
    return way, side, np.cross(side, way)


def tube(material, points, radii, sides, metres=(1, 1), lumps=0.0, seed=0, close=False, sway=None, phase=0.5, light=1.0):
    """Round, slightly uneven tube along a path. metres: size of the texture around and along."""
    points, radii = np.asarray(points, float), np.asarray(radii, float)
    way, side, up = rail(points)
    n = len(points)
    a = np.linspace(0, 2 * np.pi, sides + 1)
    around = np.cos(a)[None, :, None] * side[:, None] + np.sin(a)[None, :, None] * up[:, None]
    r = radii[:, None] * np.ones(sides + 1)
    if lumps:
        k = noise('fbm', (points[:, None] + around * radii[:, None, None]).reshape(-1, 3), max(radii[0] * 1.5, 0.05), seed).reshape(n, -1)
        k[:, -1] = k[:, 0]
        r = r * (1 + lumps * k)
    v = points[:, None] + around * r[..., None]
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))])
    repeat = max(1, round(2 * np.pi * radii.max() / metres[0]))
    uv = np.stack([np.broadcast_to(a / (2 * np.pi) * repeat, (n, sides + 1)), np.broadcast_to(-(s / metres[1])[:, None], (n, sides + 1))], -1)
    i, j = np.meshgrid(np.arange(n - 1), np.arange(sides), indexing='ij')
    q = (i * (sides + 1) + j).ravel()
    t = np.concatenate([np.stack([q, q + sides + 1, q + 1], 1), np.stack([q + 1, q + sides + 1, q + sides + 2], 1)])
    taper = np.gradient(radii) / np.maximum(np.gradient(s), 1e-9)
    nn = unit(around - way[:, None] * taper[:, None, None])
    v, nn, uv = v.reshape(-1, 3), nn.reshape(-1, 3), uv.reshape(-1, 2)
    if volume(np.concatenate([v, [points[0]]]), t) == 0 or (np.cross(v[t[0, 1]] - v[t[0, 0]], v[t[0, 2]] - v[t[0, 0]]) @ nn[t[0, 0]]) < 0:
        t = t[:, ::-1]
    if close:
        c = len(v)
        ring = np.arange((n - 1) * (sides + 1), n * (sides + 1))
        v, nn, uv = np.concatenate([v, v[ring], [points[-1]]]), np.concatenate([nn, np.tile(way[-1], (sides + 2, 1))]), np.concatenate([uv, uv[ring], [[0.5, uv[-1, 1]]]])
        cap = np.stack([c + np.arange(sides), c + np.arange(sides) + 1, np.full(sides, c + sides + 1)], 1)
        if (np.cross(v[cap[0, 1]] - v[cap[0, 0]], v[cap[0, 2]] - v[cap[0, 0]]) @ way[-1]) < 0:
            cap = cap[:, ::-1]
        t = np.concatenate([t, cap])
    col = np.zeros((len(v), 3), F)
    col[:, 1], col[:, 2] = phase, light
    if sway is not None:
        col[:, 0] = np.resize(np.repeat(np.asarray(sway, F), sides + 1), len(v)) if np.ndim(sway) else sway
    return Part(material, v, t, nn, uv, col=col)


# ---------------------------------------------------------------- collision shapes
def rounded(values):
    return [round(float(x), 3) for x in values]


def ball(at, r):
    return {'kind': 'ball', 'at': rounded(at), 'r': round(float(r), 3)}


def pill(a, b, r):
    return {'kind': 'pill', 'a': rounded(a), 'b': rounded(b), 'r': round(float(r), 3)}


def block(at, half, turn=(0, 0, 0, 1)):
    return {'kind': 'block', 'at': rounded(at), 'half': rounded(half), 'turn': rounded(turn)}


def fit_balls(v, t, count, grow=1.04, cells=22):
    """Greedy sphere packing: each ball swallows as much uncovered inside volume as possible."""
    tree = BVHTree.FromPolygons(v.tolist(), t.tolist())
    low, high = v.min(0), v.max(0)
    size = (high - low).max() / cells
    axes = [np.arange(low[a] + size / 2, high[a], size) for a in range(3)]
    p = np.stack(np.meshgrid(*axes, indexing='ij'), -1).reshape(-1, 3)
    depth = np.zeros(len(p))
    for i, q in enumerate(p):
        hit, n, _, d = tree.find_nearest(Vector(q))
        if hit is not None and (Vector(q) - hit).dot(n) < 0:
            depth[i] = d
    inside = depth > 0
    p, depth = p[inside], depth[inside] * grow
    open_, out = np.ones(len(p), bool), []
    for _ in range(count):
        order = np.argsort(-depth)[:: max(1, len(p) // 600)]
        gains = [(open_ & (((p - p[i]) ** 2).sum(1) < depth[i] ** 2)).sum() for i in order]
        best = order[int(np.argmax(gains))]
        if max(gains) < max(2, 0.004 * len(p)):
            break
        out.append(ball(p[best], depth[best]))
        open_ &= ((p - p[best]) ** 2).sum(1) >= depth[best] ** 2
    return out


# ---------------------------------------------------------------- hand-over to models_pack.mjs
class Part:
    """Triangles of one material. Every array is per vertex; col is sway in metres, random phase, occlusion;
    models_pack.mjs keeps only the occlusion unless the model is a plant."""

    def __init__(self, material, v, t, n=None, uv=None, uv1=None, col=None):
        self.material = material
        self.v, self.t = np.asarray(v, F), np.asarray(t, np.int64)
        self.n = normals(self.v, self.t) if n is None else np.asarray(n, F)
        self.uv = np.zeros((len(self.v), 2), F) if uv is None else np.asarray(uv, F)
        self.uv1 = None if uv1 is None else np.asarray(uv1, F)
        self.col = np.tile(np.array([0, 0.5, 1], F), (len(self.v), 1)) if col is None else np.asarray(col, F)

    def moved(self, turn=None, by=(0, 0, 0), size=1.0):
        turn = np.eye(3, dtype=F) if turn is None else turn
        return Part(self.material, self.v * size @ turn.T + np.asarray(by, F), self.t, self.n @ turn.T, self.uv, self.uv1, self.col)


def join(parts):
    """One Part per material."""
    out = []
    for name in dict.fromkeys(p.material for p in parts):
        same = [p for p in parts if p.material == name]
        offsets = np.cumsum([0] + [len(p.v) for p in same])
        out.append(Part(name, np.concatenate([p.v for p in same]), np.concatenate([p.t + o for p, o in zip(same, offsets)]),
                        np.concatenate([p.n for p in same]), np.concatenate([p.uv for p in same]),
                        np.concatenate([p.uv1 for p in same]) if same[0].uv1 is not None else None, np.concatenate([p.col for p in same])))
    return out


def weld(v, t, corner_n, corner_uv, corner_uv1=None, col=None):
    """Turn corner data into shared vertices. Returns arguments for Part after the material."""
    flat = t.ravel()
    pieces = [flat[:, None].astype(np.int64), np.round(corner_n.reshape(-1, 3) * 200).astype(np.int64), np.round(corner_uv.reshape(-1, 2) * 16384).astype(np.int64)]
    if corner_uv1 is not None:
        pieces.append(np.round(corner_uv1.reshape(-1, 2) * 16384).astype(np.int64))
    _, first, inverse = np.unique(np.concatenate(pieces, 1), axis=0, return_index=True, return_inverse=True)
    return dict(v=v[flat[first]], t=inverse.reshape(-1, 3), n=corner_n.reshape(-1, 3)[first], uv=corner_uv.reshape(-1, 2)[first],
                uv1=None if corner_uv1 is None else corner_uv1.reshape(-1, 2)[first], col=None if col is None else col[flat[first]])


def corner_normals(v, t, angle):
    """Normals per corner, split where faces meet at more than `angle` degrees."""
    o = to_object(v, t)
    o.data.set_sharp_from_angle(angle=math.radians(angle))
    n = np.empty(len(t) * 9, F)
    o.data.corner_normals.foreach_get('vector', n)
    remove(o)
    return n.reshape(-1, 3, 3)


def export(name, lods, materials, solids, targets=None, plant=False, notes=None):
    """lods: one list of Parts per level. With `targets`, missing levels are simplified to those triangle counts by models_pack."""
    blob, table = bytearray(), []

    def put(a):
        start = len(blob)
        blob.extend(a.tobytes())
        blob.extend(b'\0' * (-len(blob) % 4))
        return {'at': start, 'count': len(a)}

    for parts in lods:
        level = []
        for p in join(parts):
            used, inverse = np.unique(p.t, return_inverse=True)
            entry = {'material': p.material, 'index': put(inverse.astype('<u4').ravel()), 'position': put(p.v[used].astype('<f4')),
                     'normal': put(p.n[used].astype('<f4')), 'uv': put(p.uv[used].astype('<f4')), 'color': put(np.clip(p.col[used], 0, 1).astype('<f4'))}
            if p.uv1 is not None:
                entry['uv1'] = put(p.uv1[used].astype('<f4'))
            level.append(entry)
        table.append(level)
    with open(os.path.join(BUILD, name + '.bin'), 'wb') as f:
        f.write(blob)
    with open(os.path.join(BUILD, name + '.json'), 'w') as f:
        json.dump({'name': name, 'lods': table, 'materials': materials, 'solids': solids, 'targets': targets, 'plant': plant, 'notes': notes}, f)
    print('MODEL', name, [sum(len(p.t) for p in parts) for parts in lods], flush=True)


def baked(name, **more):
    """Material that uses one texture set: <name>_color, <name>_normal and <name>_orm."""
    return {'color': name + '_color', 'normal': name + '_normal', 'orm': name + '_orm', **more}


def wanted(names):
    """Names given after -- on the command line, or everything."""
    import sys
    chosen = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    return [n for n in names if not chosen or n in chosen]
