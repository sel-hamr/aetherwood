"""The sea serpent, straight along Z with the head at -Z. The world bends it at run time.
blender -b --python tools/blender/models_serpent.py
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_carve import *  # noqa: E402,F403

LONG = 150.0
MATERIALS = {'serpent': baked('serpent'), 'plume': {'color': 'plume_color', 'normal': 'plume_normal', 'orm': 'plume_orm', 'cutout': 0.42, 'emissive': 'plume_color', 'glow': [0.16, 0.05, 0.10]}}
STRIP = 128  # texels at the foot of the plume sheet
HEAD = 13.0  # length of the sculpted head


def textures():
    """Body: u once around (0 = belly), v = 12 m along. Rows of overlapping scales, dark slate back, pale belly."""
    size = 2048
    y, x = np.mgrid[0:size, 0:size].astype(F) / size
    n = lambda sx, sy, k, kind='fbm': noise(kind, np.stack([x.ravel() * sx, y.ravel() * sy, np.full(x.size, k * 0.37, F)], 1), 1.0, k).reshape(size, size)
    rows, cols = 32, 48
    height, tone = np.zeros_like(x), np.zeros_like(x)
    for shift in (0, 1):
        gy = y * rows / 2 + 0.5 * shift
        row = np.floor(gy)
        gx = x * cols + 0.5 * shift
        fx, fy = np.mod(gx, 1) - 0.5, gy - row
        r = np.sqrt((fx / 0.62) ** 2 + ((fy - 0.18) / 0.82) ** 2)
        scale = np.clip(1 - r, 0, 1) ** 0.5 * (0.35 + 0.65 * fy) + 0.10 * np.exp(-(fx / 0.05) ** 2) * (r < 1)
        random = np.mod(np.sin(np.mod(np.floor(gx), cols) * 91.7 + np.mod(row, rows / 2) * 37.3 + shift * 11) * 43758.5, 1)
        tone = np.where(scale > height, random, tone)
        height = np.maximum(height, scale)
    belly = np.abs(np.mod(x + 0.5, 1) - 0.5) * 2  # 0 at the belly line, 1 on the back
    plates = np.mod(y * 24, 1)
    plate = np.clip(np.minimum(plates, 1 - plates) * 9, 0, 1) ** 0.5
    low = 1 - step(0.17, 0.24, belly)
    height = mix(height, 0.75 * plate, low)
    back = mix(np.array([0.030, 0.036, 0.075], F), np.array([0.105, 0.075, 0.165], F), step(-1.2, 1.4, n(16, 16, 3))[..., None])
    side = mix(np.array([0.17, 0.10, 0.23], F), np.array([0.34, 0.15, 0.30], F), step(-1, 1.5, n(16, 24, 5))[..., None])
    c = mix(side, back, step(0.35, 0.72, belly + 0.035 * n(16, 16, 7))[..., None])
    c = mix(np.array([0.50, 0.33, 0.40], F) * np.ones_like(c), c, step(0.14, 0.36, belly)[..., None])
    c = c * (0.62 + 0.5 * tone + 0.35 * height)[..., None] * (0.35 + 0.65 * step(0.03, 0.30, height))[..., None]
    fleck = step(0.80, 0.98, tone) * step(0.30, 0.50, belly)
    c = mix(c, np.array([0.62, 0.20, 0.42], F), 0.40 * fleck[..., None])
    k = 0.10
    normal = unit(np.stack([-(np.roll(height, -1, 1) - np.roll(height, 1, 1)) * k * 60, (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * k * 60, np.ones_like(height)], -1))
    save('serpent_color', srgb(c))
    save('serpent_normal', normal * 0.5 + 0.5)
    save('serpent_orm', np.stack([0.45 + 0.55 * step(0.02, 0.4, height), np.clip(0.42 - 0.12 * height + 0.05 * n(24, 24, 13), 0.2, 0.9), np.full_like(height, 0.15)], -1))

    # Plumes: four feathery fronds side by side; the strip below them holds the eye and a patch of ivory.
    size, tall = 1024, 1024 - STRIP
    colour_map, alpha, relief = np.zeros((size, size, 3), F), np.zeros((size, size), F), np.zeros((size, size), F)
    for i in range(4):
        w = size // 4
        yy, xx = np.mgrid[0:tall, 0:w].astype(F)
        t, u = 1 - yy / tall, (xx / w - 0.5) * 2
        spine = 0.10 * np.sin(t * 5 + i * 1.7)
        d = u - spine
        reach = 0.86 * np.sin(np.pi * np.clip(t * 0.94 + 0.05, 0, 1)) ** 0.75 * (0.85 + 0.15 * np.sin(t * 21 + i))
        lean = t - np.abs(d) * 0.16  # barbs sweep forward
        barb = np.mod(lean * 46 + 0.25 * np.sin(np.abs(d) * 9 + i) + (d > 0) * 0.5, 1)
        strand = np.abs(barb - 0.5) * 2
        k = np.abs(d) / np.maximum(reach, 1e-3)
        cover = np.clip((mix(1.25, 0.45, np.clip(k, 0, 1)) - strand) * 3, 0, 1) * np.clip((1.02 - k) * 9, 0, 1)
        rachis = np.clip((0.050 * (1.15 - t) - np.abs(d)) * w * 0.35 + 0.5, 0, 1) * (t < 0.97)
        a = np.maximum(cover, rachis)
        c = mix(np.array([0.30, 0.045, 0.20], F), np.array([0.95, 0.33, 0.60], F), np.clip(0.15 + 0.6 * k + 0.35 * t, 0, 1)[..., None])
        c = c * (1.05 - 0.45 * strand)[..., None]
        c = mix(c, np.array([0.28, 0.08, 0.25], F), rachis[..., None])
        s = np.s_[:tall, i * w:(i + 1) * w]
        colour_map[s], alpha[s], relief[s] = c, a, (1 - strand) * cover
    colour_map = fill(colour_map, alpha > 0.4)
    yy, xx = np.mgrid[0:STRIP, 0:STRIP].astype(F) / STRIP * 2 - 1
    r, a = np.hypot(xx, yy), np.arctan2(yy, xx)
    fibre = 0.5 + 0.5 * np.sin(a * 34 + 3 * np.sin(a * 11) + r * 5)
    iris = mix(np.array([1.0, 0.62, 0.10], F), np.array([0.62, 0.14, 0.015], F), step(0.12, 0.62, r)[..., None]) * (0.72 + 0.45 * fibre)[..., None]
    iris = iris * (1 - 0.92 * step(0.54, 0.64, r))[..., None]
    white = np.array([0.11, 0.045, 0.06], F) * (1.1 - 0.7 * r)[..., None]
    c = mix(iris, white, step(0.62, 0.70, r)[..., None])
    pupil = step(0.0, 0.05, np.abs(xx) - 0.15 * np.sqrt(np.clip(1 - (yy / 0.57) ** 2, 0, 1)))
    colour_map[tall:, :STRIP] = c * pupil[..., None] + 0.002
    grain_ = np.random.default_rng(1).normal(0, 1, (STRIP, size - STRIP))
    colour_map[tall:, STRIP:] = np.array([0.74, 0.66, 0.49], F) * (1 + 0.03 * grain_)[..., None]
    alpha[tall:] = 1
    rough = np.full((size, size), 0.55, F)
    rough[tall:, :STRIP], rough[tall:, STRIP:] = 0.07, 0.34
    save('plume_orm', np.stack([np.ones_like(rough), rough, rough * 0], -1))
    save('plume_color', np.concatenate([srgb(colour_map), np.clip(alpha, 0, 1)[..., None]], -1))
    normal = unit(np.stack([-(np.roll(relief, -1, 1) - np.roll(relief, 1, 1)) * 1.2, (np.roll(relief, -1, 0) - np.roll(relief, 1, 0)) * 1.2, np.ones_like(relief)], -1))
    save('plume_normal', normal * 0.5 + 0.5)
    print('TEXTURES serpent plume', flush=True)


def girth(z):
    """Body radius along z."""
    t = (z + LONG / 2) / LONG
    return np.interp(t, [0, 0.03, 0.06, 0.10, 0.18, 0.34, 0.52, 0.70, 0.85, 0.95, 1.0], [1.3, 2.0, 2.15, 2.0, 2.7, 3.7, 3.9, 3.2, 2.0, 0.95, 0.12])


def body(rings, sides):
    start = -LONG / 2 + HEAD * 0.80
    z = np.linspace(start, LONG / 2, rings)
    a = np.linspace(0, 2 * np.pi, sides + 1)
    r = girth(z)[:, None] * np.ones(sides + 1)
    down = -np.cos(a)  # u = 0 on the belly
    keel = 1 + 0.13 * np.clip(down, 0, 1) ** 6 - 0.10 * np.clip(-down, 0, 1) ** 2
    coil = 1 + 0.018 * np.sin(z * 0.9)[:, None]
    x, y = 0.90 * r * np.sin(a) * coil, r * down * keel * coil
    v = np.stack([x, y, np.broadcast_to(z[:, None], x.shape)], -1).reshape(-1, 3)
    uv = np.stack([np.broadcast_to(a / (2 * np.pi), x.shape), np.broadcast_to(z[:, None] / 12, x.shape)], -1).reshape(-1, 2)
    i = (np.arange(rings - 1)[:, None] * (sides + 1) + np.arange(sides)).ravel()
    t = np.concatenate([np.stack([i, i + 1, i + sides + 1], 1), np.stack([i + 1, i + sides + 2, i + sides + 1], 1)])
    if volume(v.astype(F), t) < 0:
        t = t[:, ::-1]
    n = normals(v.astype(F), t).reshape(rings, sides + 1, 3)
    n[:, 0] = n[:, -1] = unit(n[:, 0] + n[:, -1])
    p = Part('serpent', v, t, n.reshape(-1, 3), uv)
    p.col[:, 2] = np.broadcast_to(0.55 + 0.45 * np.clip(down * 0.6 + 0.75, 0, 1), x.shape).ravel()
    return p


def teeth(sides):
    """Curved ivory teeth, separate from the sculpted head so that the hide never runs onto them."""
    parts = []
    for side in (1, -1):
        for k in range(8):
            z = 0.95 + k * 0.62
            wide, long = 0.62 + 0.085 * z, (0.95 if k in (1, 4) else 0.58) * (1 - 0.07 * k)
            for x, y, way in ((wide, -0.18 + 0.02 * z, -1), (wide * 0.92, -1.28, 0.72)):
                if way > 0 and k == 0:
                    continue  # the lower jaw is shorter than the snout
                t = np.linspace(0, 1, 5 if sides > 4 else 3)
                at = z if way < 0 else z + 0.31
                path = np.stack([side * (x - 0.05 * t), y + way * long * t, at - LONG / 2 + 0.16 * t ** 2], 1)
                p = tube('plume', path, 0.12 * (1 - 0.93 * t ** 1.3), sides, (1, 1))
                p.uv[:] = [0.6, 1 - 0.5 * STRIP / 1024]
                parts.append(p)
    return parts


EYE = ((1.22, 1.18, 5.40), (0.50, 0.46, 0.54))


def head_field(p):
    """Head of an old eel-dragon, mouth a little open. Local: metres from the snout, facing -Z."""
    q = p.copy()
    q[:, 2] += LONG / 2
    m = q.copy()
    m[:, 0] = np.abs(m[:, 0])
    d = capsule(q, (0, 0.45, 9.0), (0, 0.0, 15), 2.15, 2.1)
    d = smin(d, ellipsoid(q, (0, 0.75, 7.4), (2.15, 1.75, 3.2)), 1.0)
    d = smin(d, capsule(q, (0, 0.72, 6.5), (0, 0.32, 1.35), 1.45, 0.82), 0.9)
    d = smin(d, capsule(m, (0.48, 0.50, 1.35), (0.95, 0.85, 5.0), 0.50, 0.55), 0.35)
    d = smin(d, capsule(m, (0.65, 1.55, 3.9), (1.75, 2.10, 7.6), 0.30, 0.52), 0.35)  # brow
    d = smin(d, ellipsoid(m, (1.75, 0.10, 8.2), (0.85, 1.25, 1.7)), 0.5)  # cheek
    jaw = smin(capsule(q, (0, -1.35, 7.6), (0, -1.62, 1.75), 1.12, 0.55), capsule(m, (0.55, -1.45, 2.2), (1.45, -1.05, 7.6), 0.42, 0.66), 0.4)
    mouth = np.maximum(np.abs(q[:, 1] + 0.62 + 0.035 * (q[:, 2] - 6)) - np.clip(0.42 - 0.050 * q[:, 2], 0.02, 1), q[:, 2] - 7.4)
    d = smin(d, jaw, 0.25)
    d = smax(d, -np.maximum(mouth, np.abs(q[:, 0]) - 2.6), 0.12)
    d = smax(d, -ellipsoid(m, (1.52, 1.22, 5.35), (0.62, 0.50, 0.72)), 0.16)
    d = np.minimum(d, ellipsoid(m, *EYE))
    d = smax(d, -capsule(m, (0.38, 0.92, 0.72), (0.52, 1.02, 1.25), 0.13, 0.10), 0.08)  # nostril
    for k in range(5):  # crest spines
        z = 4.2 + k * 1.5
        d = smin(d, capsule(q, (0, 1.7 + 0.12 * k, z), (0, 2.5 + 0.15 * k, z + 1.3), 0.26, 0.05), 0.2)
    return d + 0.05 * noise('ridge', p, 1.4, 3) + 0.028 * noise('near', p, 0.55, 4)


def eyeball(side, rows, cols):
    """Wet eye with the iris facing out and slightly forward."""
    (x, y, z), radii = EYE
    axis = unit(np.array([side * 0.90, 0.14, -0.36]))
    right = unit(np.cross([0, 1, 0], axis))
    up = np.cross(axis, right)
    p, a = np.meshgrid(np.linspace(0, 0.56 * np.pi, rows + 1), np.linspace(0, 2 * np.pi, cols + 1), indexing='ij')
    n = axis * np.cos(p)[..., None] + (right * np.cos(a)[..., None] + up * np.sin(a)[..., None]) * np.sin(p)[..., None]
    v = n * (np.array(radii) * 1.05 + 0.02) * (1 + 0.05 * np.exp(-(p / 0.5) ** 2))[..., None] + [side * x, y, z - LONG / 2]
    r = np.clip(p / (0.5 * np.pi), 0, 0.97) * 0.5
    uv = np.stack([(0.5 + r * np.cos(a)) * STRIP / 1024, 1 - (0.5 + r * np.sin(a)) * STRIP / 1024], -1)
    i = (np.arange(rows)[:, None] * (cols + 1) + np.arange(cols)).ravel()
    t = np.concatenate([np.stack([i, i + cols + 1, i + 1], 1), np.stack([i + 1, i + cols + 1, i + cols + 2], 1)])
    v, n = v.reshape(-1, 3), n.reshape(-1, 3)
    if (np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]) * n[t[:, 0]]).sum() < 0:
        t = t[:, ::-1]
    return Part('plume', v, t, n, uv.reshape(-1, 2))


def horn(points, r, sides):
    p = tube('serpent', np.asarray(points, float) + [0, 0, -LONG / 2], np.linspace(r, 0.03, len(points)), sides, (30, 12), 0)
    p.uv[:, 0] = 0.92 + 0.08 * np.mod(p.uv[:, 0], 1)
    return p


def plume(root, way, side, long, wide, strip, segments, curl):
    """One frond, built once per side so its normals always face the viewer's side."""
    t = np.linspace(0, 1, segments + 1)[:, None]
    root, way = np.asarray(root, float), unit(np.asarray(way, float))
    path = root + way * long * t + np.array([0, -0.30 * curl, 0.55 * curl]) * long * t ** 2
    side = unit(np.asarray(side, float))
    left, right = path - side * wide / 2, path + side * wide / 2
    v = np.concatenate([left, right])
    m = segments + 1
    i = np.arange(segments)
    f = np.concatenate([np.stack([i, i + m, i + 1], 1), np.stack([i + m, i + m + 1, i + 1], 1)])
    n = normals(v.astype(F), f)
    u0, u1 = strip * 0.25 + 0.004, strip * 0.25 + 0.246
    uv = np.concatenate([np.stack([np.full(m, u), (1 - t[:, 0]) * (1 - STRIP / 1024) * 0.995], 1) for u in (u0, u1)])
    p = Part('plume', np.concatenate([v, v]), np.concatenate([f, f[:, ::-1] + len(v)]), np.concatenate([n, -n]), np.concatenate([uv, uv]))
    p.col[:, 2] = np.tile(np.clip(0.35 + 0.9 * t[:, 0], 0, 1), 4)
    return p


def plumes(count, segments, grow):
    rng = np.random.default_rng(6)
    parts = []
    z = -LONG / 2 + 9 + (LONG - 9.5) * ((np.arange(count) + rng.random(count)) / count)
    z = np.where(rng.random(count) < 0.22, LONG / 2 - 0.5 - 24 * rng.random(count) ** 1.4, z)
    for k, at in enumerate(z):
        t = (at + LONG / 2) / LONG
        r = float(girth(at))
        tuft, mane = float(step(0.80, 0.97, t)), float(1 - step(0.07, 0.17, t))
        a = rng.normal(0, 0.42 + 1.1 * tuft + 0.45 * mane)
        long = (3.3 + 1.6 * np.sin(t * 23) ** 2 + 8.5 * tuft + 3.4 * mane) * rng.uniform(0.75, 1.25)
        out = np.array([np.sin(a), np.cos(a), 0])
        root = out * r * [0.88, 1.08, 1] + [0, 0, at]
        way = out * (0.62 - 0.30 * tuft) + np.array([rng.normal(0, 0.12), 0, 0.75 + 0.3 * tuft])
        side = np.cross(way, out) * np.cos(q := rng.normal(1.57, 0.5)) + out * np.sin(q)
        parts.append(plume(root - out * 0.15, way, side, long, long * 0.40 * grow, int(rng.integers(4)), segments, rng.uniform(0.1, 0.6)))
    for s in (1, -1):  # fins behind the head and along the flanks
        for k in range(5 if segments > 1 else 2):
            root = np.array([s * 1.95, -0.3 + 0.35 * k, -LONG / 2 + 10.2 + 0.25 * k])
            parts.append(plume(root, (s * (1.0 - 0.1 * k), 0.12 + 0.22 * k, 0.9), (0, 1, -0.2 * s), 5.6 - 0.4 * k, 2.3 * grow, k % 4, segments, 0.2))
    return parts


def serpent():
    textures()
    levels_head, _ = shape(head_field, [-3.4, -3.6, -LONG / 2 - 0.3], [3.4, 4.4, -LONG / 2 + HEAD], 0.075, lambda p, n: -fracture(p, 0.5, 9, 0.02), [9000, 2200, 420], 1)
    lods = []
    for level, (v, t) in enumerate(levels_head):
        ao = np.clip(0.15 + 0.92 * vertex_occlusion(v, t, 3), 0, 1)
        a = np.mod(np.arctan2(v[:, 0], -v[:, 1]) / (2 * np.pi), 1)
        corner = np.stack([a[t], v[t][..., 2] / 12], -1)
        wrap = np.ptp(corner[..., 0], axis=1) > 0.5
        corner[wrap, :, 0] = np.where(corner[wrap, :, 0] < 0.5, corner[wrap, :, 0] + 1, corner[wrap, :, 0])
        skull = Part('serpent', **weld(v, t, normals(v, t)[t], corner, col=np.stack([ao * 0, ao * 0 + 0.5, ao], 1)))
        sides = (9, 5, 3)[level]
        parts = [skull, *(teeth((7, 4)[level]) if level < 2 else []), body((236, 204, 200)[level], (22, 12, 6)[level])]
        for s in (1, -1):
            parts.append(eyeball(s, *((10, 20), (5, 10), (2, 6))[level]))
            parts.append(horn([(s * 1.2, 2.2, 8.2), (s * 1.9, 3.3, 10.0), (s * 2.3, 3.9, 12.6), (s * 2.1, 4.1, 15.4)], 0.42, sides))
            parts.append(horn([(s * 1.3, 0.75, 8.6), (s * 2.1, 1.0, 9.7), (s * 2.9, 1.2, 10.9), (s * 3.4, 1.1, 12.8)], 0.30, sides))
            if level < 2:
                k = np.linspace(0, 1, 14 if level == 0 else 6)
                feeler = np.stack([s * (0.55 + 3.6 * np.sin(k * 1.5) - 0.7 * k ** 3), 0.15 - 2.6 * np.sin(k * 2.4) + 1.1 * k ** 2, 1.1 - 1.0 * np.sin(k * 2.2) + 11.5 * k ** 1.7], 1)
                parts.append(horn(feeler, 0.085, 5 if level == 0 else 3))
        parts += plumes(*((470, 4, 1.0), (210, 2, 1.4), (90, 1, 2.1))[level])
        tail = max(p.v[:, 2].max() for p in parts)
        for p in parts:  # the world bends z = -75..75 only, so the tail plumes are drawn in to fit
            z = p.v[:, 2]
            p.v[:, 2] = np.where(z > 30, 30 + (z - 30) * 45 / (tail - 30), z)
        lods.append(parts)
    export('serpent', lods, MATERIALS, [ball((0, 0, z), float(girth(z)) + 0.2) for z in np.linspace(-LONG / 2 + 3, LONG / 2 - 6, 24)])


clear()
serpent()
