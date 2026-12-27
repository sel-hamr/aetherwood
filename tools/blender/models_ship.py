"""The stranded ship: planked hull with a breach, frames, decks, broken rigging and torn sails.
blender -b --python tools/blender/models_ship.py
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_lib import *  # noqa: E402,F403

LONG = 35.0  # hull without the bowsprit; bow at -Z
STRAKES = 15
WOOD = 5.0
MATERIALS = {'ship': baked('ship'), 'sail': {'color': 'sail_color', 'normal': 'sail_normal', 'cutout': 0.42, 'rough': 0.9}}


def textures():
    size = 2048
    a = [load('weathered_brown_planks', k) for k in ('diff', 'nor', 'arm')]
    b = [load('wood_planks_grey', k) for k in ('diff', 'nor', 'arm')]
    b = [np.rot90(x).copy() for x in b]
    b[1][..., 0], b[1][..., 1] = 1 - b[1][..., 1].copy(), b[1][..., 0].copy()
    y, x = np.mgrid[0:size, 0:size].astype(F) / size
    n = lambda sx, sy, k, kind='fbm': noise(kind, np.stack([x.ravel() * sx, y.ravel() * sy, np.full(x.size, k * 0.37, F)], 1), 1.0, k).reshape(size, size)
    m = step(-0.3, 1.2, n(8, 16, 3))[..., None]
    grey = lambda c, k: mix(c, c.mean(-1, keepdims=True), k)
    c = mix(grey(a[0], 0.35) * 0.62, grey(b[0], 0.5) * 0.85, m)
    damp = step(0.1, 1.6, n(24, 8, 5))[..., None]
    c = c * mix(np.array([1, 1, 1], F), np.array([0.68, 0.70, 0.69], F), damp)
    moss = step(1.0, 2.0, n(16, 16, 7) + 0.4 * n(48, 48, 8))[..., None]
    c = mix(c, np.array([0.055, 0.085, 0.045], F), 0.45 * moss)
    salt = step(1.2, 2.2, n(32, 24, 9))[..., None]
    c = mix(c, np.array([0.36, 0.37, 0.35], F), 0.08 * salt)
    save('ship_color', srgb(c))
    save('ship_normal', unit(mix(a[1], b[1], m) * 2 - 1) * 0.5 + 0.5)
    arm = mix(a[2], b[2], m)
    save('ship_orm', np.stack([arm[..., 0], np.clip(arm[..., 1] - 0.22 * damp[..., 0], 0.3, 1), arm[..., 0] * 0], -1))

    size = 1024
    weave, normal = load('rough_linen', 'diff', (size, size)), load('rough_linen', 'nor', (size, size))
    y, x = np.mgrid[0:size, 0:size].astype(F) / size
    k = lambda s, q, kind='fbm': noise(kind, np.stack([x.ravel() * s, y.ravel() * s, np.full(x.size, q * 0.37, F)], 1), 1.0, q).reshape(size, size)
    lum = weave.mean(-1)
    lum = lum / lum.mean()
    c = mix(np.array([0.125, 0.235, 0.225], F), np.array([0.25, 0.36, 0.33], F), step(-1.5, 1.5, k(6, 3))[..., None]) * lum[..., None]
    c = c * (1 - 0.45 * step(0.4, 1.8, k(5, 5)) - 0.35 * step(0.55, 1.0, y) * step(-0.5, 1.0, k(9, 6)))[..., None]
    seam = np.abs(np.mod(x * 7, 1) - 0.5)
    c = c * (1 - 0.35 * (seam < 0.012) - 0.12 * (np.abs(seam - 0.03) < 0.006))[..., None]
    # torn foot and sides, frayed holes
    ragged = 0.035 * k(12, 11) + 0.02 * k(40, 12) + 0.07 * k(4, 13, 'soft')
    edge = np.minimum(np.minimum(x, 1 - x) - 0.035 + ragged * 0.5, 0.90 - y + ragged * 1.8 - 0.10 * np.exp(-((x - 0.7) / 0.10) ** 2))
    hole = 1.25 - k(5, 17) - 0.5 * step(0.1, 0.9, y)
    alpha = np.clip(np.minimum(edge * 60, hole * 9) + 0.45, 0, 1)
    fringe = step(0.0, 0.05, np.minimum(edge, hole * 0.15))
    c = c * mix(0.6, 1, fringe)[..., None]
    save('sail_color', np.concatenate([srgb(c), alpha[..., None]], -1))
    ripple = 0.5 * k(10, 21)
    n = normal * 2 - 1
    n[..., 0] -= (np.roll(ripple, -1, 1) - np.roll(ripple, 1, 1)) * 14
    n[..., 1] += (np.roll(ripple, -1, 0) - np.roll(ripple, 1, 0)) * 14
    save('sail_normal', unit(n) * 0.5 + 0.5)
    print('TEXTURES ship sail', flush=True)


# ---------------------------------------------------------------- hull
def beam(u):
    return np.where(u < 0.38, 5.3 * (1 - np.clip(1 - u / 0.38, 0, 1) ** 2.3), 5.3 * (1 - 0.30 * np.clip((u - 0.38) / 0.62, 0, 1) ** 2))


def rail_height(u):
    return 6.4 + 2.9 * np.clip(1 - u / 0.4, 0, 1) ** 2 + 3.6 * np.clip((u - 0.45) / 0.55, 0, 1) ** 1.7


def keel_height(u):
    return 5.6 * np.clip(1 - u / 0.17, 0, 1) ** 2 + 2.6 * np.clip((u - 0.80) / 0.20, 0, 1) ** 2


def skin(u, s, inset=0.0):
    """Point on the side of the hull: u bow to stern, s keel to rail."""
    u, s = np.broadcast_arrays(np.asarray(u, float), np.asarray(s, float))
    wide = np.maximum(beam(u) * (1.09 * s ** 0.52 - 0.11 * s ** 4) - inset, 0.02)
    y = keel_height(u) + (rail_height(u) - keel_height(u)) * s ** 1.18 + inset * 0.4
    rake = -2.6 * np.clip(1 - u / 0.2, 0, 1) ** 1.5 * s + 1.7 * np.clip((u - 0.9) / 0.1, 0, 1) * s
    return np.stack([wide, y, (u - 0.5) * LONG + rake], -1)


def plank(points, thick_way, thick, uv_at, grain):
    """Board from two rows of points (lower, upper): front, both edges and back."""
    low, high = np.asarray(points[0], float), np.asarray(points[1], float)
    n = len(low)
    back = thick_way * thick
    rows = [low - back, low, high, high - back]
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(low, axis=0), axis=1))]) / WOOD
    wide = np.linalg.norm(high - low, axis=1).mean() / WOOD
    v, t, nn, uv = [], [], [], []
    for a, b, va, vb in ((0, 1, 0, 0.03), (1, 2, 0.03, 0.03 + wide), (2, 3, 0.03 + wide, 0.06 + wide), (3, 0, 0, wide)):
        o = sum(len(x) for x in v)
        pa, pb = rows[a], rows[b]
        way = unit(np.gradient(pa, axis=0))
        normal = unit(np.cross(way, pb - pa))
        middle = (rows[0] + rows[1] + rows[2] + rows[3]) / 4
        if ((normal * ((pa + pb) / 2 - middle)).sum(1)).mean() < 0:
            normal = -normal
        v += [pa, pb]
        nn += [normal, normal]
        uv += [np.stack([s + grain[0], np.full(n, uv_at + va + grain[1])], 1), np.stack([s + grain[0], np.full(n, uv_at + vb + grain[1])], 1)]
        i = np.arange(n - 1) + o
        f = np.concatenate([np.stack([i, i + 1, i + n], 1), np.stack([i + 1, i + n + 1, i + n], 1)])
        q = [pa, pb]
        if np.cross(pa[1] - pa[0], pb[0] - pa[0]) @ normal[0] < 0:
            f = f[:, ::-1]
        t.append(f)
    return Part('ship', np.concatenate(v), np.concatenate(t), np.concatenate(nn), np.concatenate(uv))


def spar(points, radii, sides=8, close=False):
    """Round timber with the grain along it."""
    p = tube('ship', points, radii, sides, (WOOD, WOOD), 0.04 if sides > 5 else 0, int(abs(np.asarray(points)[0][1] * 7)), close)
    p.uv = np.stack([p.uv[:, 1], p.uv[:, 0] * 0.5], 1)
    return p


def box(at, half, turn=None):
    """Squared timber, grain along its longest side."""
    at, half = np.asarray(at, float), np.asarray(half, float)
    turn = np.eye(3) if turn is None else turn
    v, t, n, uv = [], [], [], []
    long = int(np.argmax(half))
    for a in range(3):
        for s in (-1, 1):
            b, c = (a + 1) % 3, (a + 2) % 3
            if c == long:
                b, c = c, b
            o = len(v)
            for x, y in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                q = np.zeros(3)
                q[a], q[b], q[c] = s * half[a], x * half[b], y * half[c]
                v.append(turn @ q + at)
                n.append(turn[:, a] * s)
                uv.append([(q[b] + at.sum()) / WOOD, (q[c] + at[1] * 0.7) / WOOD])
            f = [[o, o + 1, o + 2], [o, o + 2, o + 3]]
            if np.cross(v[o + 1] - v[o], v[o + 2] - v[o]) @ n[o] < 0:
                f = [x[::-1] for x in f]
            t += f
    return Part('ship', np.array(v), np.array(t), np.array(n), np.array(uv))


def cloth(corners, across, down, belly, seed, way):
    """Hanging sail between four corners (top left, top right, bottom left, bottom right)."""
    a, b, c, d = (np.asarray(x, float) for x in corners)
    u, w = np.meshgrid(np.linspace(0, 1, across + 1), np.linspace(0, 1, down + 1))
    top, low = a + (b - a) * u[..., None], c + (d - c) * u[..., None]
    p = top + (low - top) * w[..., None]
    p[..., 1] -= 0.5 * np.abs(np.sin(u * np.pi * 4)) * (1 - w) * 0.35
    flat = np.stack([u.ravel() * 4, w.ravel() * 3, np.full(u.size, seed * 0.4)], 1)
    swell_ = belly * np.sin(u * np.pi) * np.sin(np.clip(w * 0.85 + 0.12, 0, 1) * np.pi) + 0.55 * w * noise('soft', flat, 1.4, seed).reshape(u.shape) + 0.20 * np.sin(u * 23 + seed) * w
    p = p + np.asarray(way, float) * swell_[..., None]
    v = p.reshape(-1, 3)
    i = (np.arange(down)[:, None] * (across + 1) + np.arange(across)).ravel()
    t = np.concatenate([np.stack([i, i + across + 1, i + 1], 1), np.stack([i + 1, i + across + 1, i + across + 2], 1)])
    n = normals(v.astype(F), t)
    uv = np.stack([u.ravel(), w.ravel()], 1)
    return Part('sail', np.concatenate([v, v]), np.concatenate([t, t[:, ::-1] + len(v)]), np.concatenate([n, -n]), np.concatenate([uv, uv]))


def build(level):
    rng = np.random.default_rng(5)
    parts = []
    along = (34, 14, 7)[level]
    strakes = (STRAKES, 7, 4)[level]
    # torn planks: side, strake share, from, to along the hull
    gaps = [(1, 0.30, 0.44, 0.60), (1, 0.37, 0.41, 0.63), (1, 0.44, 0.45, 0.66), (1, 0.51, 0.47, 0.58), (1, 0.77, 0.20, 0.27), (-1, 0.58, 0.66, 0.76), (-1, 0.65, 0.69, 0.74), (-1, 0.24, 0.24, 0.34), (1, 0.90, 0.70, 0.79)]
    for side in (1, -1):
        for k in range(strakes):
            s0, s1 = 0.02 + 0.98 * k / strakes, 0.02 + 0.98 * (k + 1) / strakes
            runs, start = [], 0.0
            for g in sorted(g for g in gaps if g[0] == side and s0 - 0.01 <= g[1] < s1 - 0.01):
                runs.append((start, g[2] + rng.uniform(-0.01, 0.01)))
                start = g[3] + rng.uniform(-0.01, 0.01)
            runs.append((start, 1.0))
            boards = []  # butt-jointed planks, each cut from another part of the texture, so nothing repeats
            for a, b in runs:
                while level < 2 and b - a > 0.20:
                    cut = a + rng.uniform(0.09, 0.15)
                    boards.append((a, cut - 0.0008))
                    a = cut
                boards.append((a, b))
            for a, b in boards:
                u = np.linspace(a, b, max(3, int(along * (b - a)) + 2))
                low, high = skin(u, s0), skin(u, s1)
                low[:, 0] += 0.10 if level < 2 else 0  # clinker lap
                sag = 0.05 * noise('soft', np.stack([u * 9, u * 0 + k, u * 0 + side], 1), 1, 3)
                out = unit(np.stack([np.ones(len(u)), np.full(len(u), -0.35 * (1 - (s0 + s1) / 2)), np.zeros(len(u))], 1))
                low, high = low + out * sag[:, None], high + out * sag[:, None]
                for x in (low, high, out):
                    x[:, 0] *= side
                parts.append(plank((low, high), out * rng.uniform(0.9, 1.0), 0.14, 0, rng.random(2)))
                parts[-1].tone = rng.uniform(0.62, 1.0)
        if level < 2:  # wales and rail
            for s, r in ((0.60, 0.17), (0.80, 0.15), (1.0, 0.20)):
                p = skin(np.linspace(0.02, 1, along + 1), s) * [side, 1, 1]
                parts.append(spar(p + np.array([side * 0.10, 0, 0]), np.full(len(p), r), 6 if level == 0 else 4))
            count = 26 if level == 0 else 9
            for u in np.linspace(0.05, 0.97, count):  # posts and hand rail
                foot = skin(u, 1.0) * [side, 1, 1]
                if level == 0 and rng.random() < 0.16:
                    continue
                parts.append(box(foot + [0, 0.55, 0], (0.09, 0.60, 0.09), rotation((0, 0, 1), rng.normal(0, 0.05))))
            for a, b in ((0.03, 0.36), (0.42, 0.70), (0.76, 0.99)):
                p = skin(np.linspace(a, b, 8), 1.0) * [side, 1, 1] + [0, 1.15, 0]
                parts.append(spar(p, np.full(8, 0.11), 5))
    # frames
    for u in np.linspace(0.07, 0.95, (17, 8, 0)[level]):
        s = np.linspace(0.04, 0.99, 9 if level == 0 else 5)
        for side in (1, -1):
            parts.append(spar(skin(np.full(len(s), u), s, 0.32) * [side, 1, 1], np.full(len(s), 0.17), 4))
    # inner skin keeps the hull dark and closed from outside, except at the breach
    u, s = np.meshgrid(np.linspace(0.02, 0.99, along), np.linspace(0.02, 0.97, 9), indexing='ij')
    for side in (1, -1):
        v = (skin(u, s, 0.55) * [side, 1, 1]).reshape(-1, 3)
        m = s.shape[1]
        i = (np.arange(u.shape[0] - 1)[:, None] * m + np.arange(m - 1)).ravel()
        t = np.concatenate([np.stack([i, i + m, i + 1], 1), np.stack([i + 1, i + m, i + m + 1], 1)])
        n = normals(v.astype(F), t)
        if (n[:, 0] * side).mean() > 0:
            t, n = t[:, ::-1], -n
        uv = np.stack([v[:, 2] / WOOD, v[:, 1] / WOOD], 1)
        parts.append(Part('ship', v, t, n, uv))
    # decks: main, forecastle and quarterdeck
    for a, b, share, lift in ((0.05, 0.99, 0.80, 0), (0.05, 0.27, 0.97, 0.05), (0.70, 0.99, 0.97, 0.05)):
        cuts = np.linspace(a, b, max(4, int(along * (b - a)) + 1))
        rows = (12, 6, 2)[level]
        wide = skin(cuts, share, 0.25)
        for r in range(rows):
            f0, f1 = -1 + 2 * r / rows, -1 + 2 * (r + 1) / rows - (0.012 if level == 0 else 0)
            p0, p1 = wide * [f0, 1, 1] + [0, lift, 0], wide * [f1, 1, 1] + [0, lift, 0]
            keep = np.ones(len(cuts), bool)
            parts.append(plank((p0[keep], p1[keep]), np.tile([0, 1.0, 0], (len(cuts), 1)), 0.12, 0, rng.random(2)))
        if share > 0.9 and level < 2:  # bulkhead under the raised deck
            u = b if a < 0.1 else a
            c, d = skin(u, 0.80, 0.25), skin(u, 0.97, 0.25)
            for r in range(9):
                x = (-1 + 2 * (r + 0.5) / 9) * d[0]
                parts.append(box((x, (c[1] + d[1]) / 2, d[2]), (d[0] / 9 * 0.97, (d[1] - c[1]) / 2 + 0.05, 0.08)))
    # transom with a row of windows
    s = np.linspace(0.06, 1, 8)
    edge = skin(np.ones(8), s)
    for k in range(7):
        low, high = edge[k], edge[k + 1]
        parts.append(plank((np.stack([low * [-1, 1, 1], low]), np.stack([high * [-1, 1, 1], high])), np.array([[0, 0, 1.0]] * 2), 0.16, 0, rng.random(2)))
    if level < 2:
        for x in (-2.1, -0.7, 0.7, 2.1):
            c = np.array([x, edge[5][1], (edge[5][2] + edge[4][2]) / 2 + 0.28])
            for dx, dy, hx, hy in ((0, 0.62, 0.62, 0.08), (0, -0.62, 0.62, 0.08), (0.56, 0, 0.07, 0.62), (-0.56, 0, 0.07, 0.62), (0, 0, 0.04, 0.6), (0, 0, 0.55, 0.04)):
                parts.append(box(c + [dx, dy, 0.03], (hx, hy, 0.10)))
        for y in (3, 6):
            parts.append(spar(skin(np.ones(5), 0.8 if y == 3 else 0.99) * np.linspace(-1, 1, 5)[:, None] ** [1, 0, 0] + [0, 0, 0.12], np.full(5, 0.16), 5))
    # keel, stem, rudder
    u = np.linspace(0, 1, 14)
    parts.append(spar(np.stack([u * 0, keel_height(u) - 0.10, (u - 0.5) * LONG], 1), np.full(14, 0.36), 6 if level == 0 else 4))
    stem = skin(np.zeros(6), np.linspace(0, 1.05, 6)) * [0, 1, 1]
    parts.append(spar(stem + [0, 0, -0.15], np.linspace(0.38, 0.26, 6), 6 if level == 0 else 4))
    parts.append(box((0, 3.4, LONG / 2 + 1.1), (0.14, 2.6, 0.75), rotation((1, 0, 0), 0.16)))
    # masts and spars
    sides = (10, 6, 4)[level]
    deck = lambda z: float(skin(z / LONG + 0.5, 0.80)[1])
    main, fore, mizzen = np.array([0, 0, -0.6]), np.array([0, 0, -9.6]), np.array([0, 0, 10.6])
    top_main = main + [1.0, 29.5, 1.6]
    parts.append(spar([main + [0, 1.5, 0], main + [0.2, 11, 0.4], main + [0.5, 20, 0.9], top_main], [0.52, 0.46, 0.33, 0.13], sides, True))
    parts.append(spar([fore + [0, 2, 0], fore + [-0.1, 9, -0.2], fore + [-0.2, 14.2, -0.5]], [0.44, 0.40, 0.36], sides, True))
    parts.append(spar([fore + [-0.1, 14.6, -0.6], fore + [2.3, 12.0, -3.4], fore + [5.4, 7.6, -7.0]], [0.34, 0.27, 0.16], sides, True))  # snapped, hanging over the side
    parts.append(spar([mizzen + [0, 4, 0], mizzen + [0.1, 13, 0.6], mizzen + [0.3, 20.5, 1.2]], [0.36, 0.30, 0.12], sides, True))
    tip = stem[-1] + [0, 0.1, 0]
    parts.append(spar([tip + [0, -0.7, 3.5], tip + [0, 1.0, -1.5], tip + [0, 3.2, -6.4]], [0.36, 0.28, 0.12], sides, True))
    yards = [(main + [0.35, 16.0, 0.35], (8.4, -2.7, 1.1), 0.24), (main + [0.65, 23.6, 0.9], (5.6, 1.0, -0.4), 0.17), (mizzen + [0.1, 14.4, 0.2], (4.6, 1.3, 0.8), 0.15)]
    for at, reach, r in yards:
        reach = np.array(reach)
        parts.append(spar([at - reach, at - reach * 0.5, at, at + reach * 0.5, at + reach], [r * 0.45, r * 0.85, r, r * 0.85, r * 0.45], max(4, sides - 2), True))
    parts.append(spar([mizzen + [0, 8.4, 0.5], mizzen + [1.6, 8.0, 7.5]], [0.17, 0.09], max(4, sides - 2), True))
    if level < 2:  # top platform
        c = main + [0.42, 18.4, 0.8]
        for k in range(8 if level == 0 else 5):
            a = k * 2 * np.pi / (8 if level == 0 else 5)
            parts.append(box(c + [np.cos(a) * 0.75, 0, np.sin(a) * 0.75], (0.72, 0.07, 0.30), rotation((0, 1, 0), -a)))
            if level == 0:
                parts.append(box(c + [np.cos(a) * 1.35, 0.42, np.sin(a) * 1.35], (0.05, 0.42, 0.05)))
        if level == 0:
            a = np.linspace(0, 2 * np.pi, 13)
            parts.append(spar(c + np.stack([np.cos(a) * 1.35, a * 0 + 0.85, np.sin(a) * 1.35], 1), np.full(13, 0.06), 4))

    def rope(a, b, sag, r=0.035):
        t = np.linspace(0, 1, 7 if level == 0 else 3)
        p = np.asarray(a) + (np.asarray(b) - np.asarray(a)) * t[:, None]
        p[:, 1] -= sag * np.sin(t * np.pi)
        parts.append(spar(p, np.full(len(t), r * (1 if level == 0 else 1.5)), 3))

    if level < 2:
        for mast, high, spots in ((main, main + [0.45, 18.6, 0.8], (0.40, 0.44, 0.48, 0.52, 0.56)), (mizzen, mizzen + [0.1, 13.4, 0.6], (0.76, 0.81, 0.86))):
            for side in (1, -1):
                feet = [skin(u, 1.0) * [side, 1, 1] + [side * 0.2, 0, 0] for u in (spots if level == 0 else spots[::2])]
                for f in feet:
                    rope(f, high, 0.15)
                if level == 0:
                    for t in np.linspace(0.08, 0.86, 13):
                        if rng.random() < 0.85:
                            rope(feet[0] + (high - feet[0]) * t, feet[-1] + (high - feet[-1]) * t, 0.05, 0.022)
        rope(top_main, tip + [0, 3.2, -6.4], 1.8, 0.045)
        rope(top_main, mizzen + [0.3, 20, 1.2], 0.9)
        rope(mizzen + [0.3, 20, 1.2], skin(1.0, 1.0) + [-1, 0.4, 0], 0.7)
        if level == 0:
            for at, reach, _ in yards:
                for s in (-0.95, -0.5, 0.45, 0.92):
                    p = at + np.array(reach) * s
                    rope(p, p + [rng.normal(0, 0.6), -rng.uniform(2.5, 7), rng.normal(0, 0.7)], 0.0, 0.03)
            for _ in range(9):  # loose boards beside the breach
                parts.append(box((rng.uniform(5.4, 9.5), rng.uniform(0.2, 0.7), rng.uniform(-3, 5)), (rng.uniform(0.9, 2.1), 0.05, 0.17), rotation(rng.normal(0, 1, 3) * [0.2, 1, 0.2], rng.uniform(0, 3))))
    grid = ((16, 12), (8, 6), (3, 3))[level]
    y0, reach = main + [0.35, 15.8, 0.35], np.array([8.4, -2.7, 1.1])
    parts.append(cloth((y0 - reach * 0.94, y0 + reach * 0.94, y0 - reach * 0.86 + [0.6, -10.4, -1.2], y0 + reach * 0.99 + [1.4, -7.2, -2.2]), *grid, 1.9, 3, (0.1, 0, -1)))
    y1, reach = main + [0.65, 23.4, 0.9], np.array([5.6, 1.0, -0.4])
    parts.append(cloth((y1 - reach * 0.2, y1 + reach * 0.95, y1 - reach * 0.05 + [0, -5.6, -0.6], y1 + reach * 1.1 + [0.2, -4.4, -0.9]), *grid, 1.0, 7, (0, 0, -1)))
    b0, b1 = mizzen + [0.05, 8.6, 0.6], mizzen + [1.55, 8.2, 7.3]
    parts.append(cloth((mizzen + [0.1, 13.6, 0.6], mizzen + [1.2, 11.6, 5.2], b0, b1), *grid, 0.9, 11, (1, 0, 0)))
    # stranded: heeled over, bow up, keel sunk into the shingle
    turn = rotation((0, 0, 1), -0.20) @ rotation((1, 0, 0), 0.055)
    return [seat(p, turn) for p in parts], turn


def seat(part, turn):
    out = part.moved(turn, (-1.2, -0.5, 1.2))
    out.tone = getattr(part, 'tone', 1)
    return out


def ship():
    textures()
    levels, turn = [], None
    for level in range(3):
        parts, turn = build(level)
        v = np.concatenate([p.v for p in parts])
        t = np.concatenate([p.t + o for p, o in zip(parts, np.cumsum([0] + [len(p.v) for p in parts]))])
        ao, k = vertex_occlusion(v, t, 3.5), 0
        for p in parts:
            p.col[:, 2] = np.clip(0.10 + 0.95 * ao[k:k + len(p.v)], 0, 1) if p.material == 'ship' else 0.9
            p.col[:, 2] *= p.tone
            k += len(p.v)
        levels.append(parts)
    v = np.concatenate([p.v for p in levels[0]])
    grow = 42 / np.ptp(v[:, 2])
    middle = (v[:, 2].max() + v[:, 2].min()) / 2 * grow
    for parts in levels:
        for p in parts:
            p.v = (p.v * grow - [0, 0, middle]).astype(F)
    at = lambda x, y, z: (turn @ np.array([x, y, z]) + [-1.2, -0.5, 1.2]) * grow - [0, 0, middle]
    solids = [pill(at(0, 3.9, -10.5), at(0, 3.8, -4), 3.9 * grow), pill(at(0, 4.0, -4), at(0, 4.6, 9), 4.7 * grow), pill(at(0, 7, 12), at(0, 7.4, 15), 4.1 * grow), pill(at(0, 6.4, -14.5), at(0, 9.6, -21), 0.9),
              pill(at(0, 8, -0.6), at(1, 29, 1), 0.7), pill(at(0, 8, -9.6), at(-0.2, 14, -10), 0.6), pill(at(0, 9, 10.6), at(0.3, 20, 11.8), 0.55), pill(at(-8, 18.6, -1), at(8.7, 13.3, 1), 0.6)]
    export('ship', levels, MATERIALS, solids)


if __name__ == '__main__':
    clear()
    ship()
