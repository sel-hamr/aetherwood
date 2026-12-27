"""The two great landmarks: the pale tree and the ember tower. Needs `palebark` and `ember` from models_tiles.py.
blender -b --python tools/blender/models_landmarks.py [-- pale_tree ember_tower]
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_carve import *  # noqa: E402,F403


# ---------------------------------------------------------------- pale tree
GATE_X, GATE_LOW, GATE_HIGH = 50.0, 170.0, 290.0  # clear passage along Z


def outside_gate(points, radius):
    """Pushes a branch sideways out of the passage, softly, before it gets there."""
    p = np.array(points, float)
    r = np.broadcast_to(np.asarray(radius, float) * 1.3 + 2.5, len(p))
    inside = np.minimum(p[:, 1] + r - GATE_LOW, GATE_HIGH + r - p[:, 1])
    need = (GATE_X + r) * np.clip((inside + 14) / 14, 0, 1)
    side = np.where(p[:, 0] >= 0, 1, -1) if abs(p[:, 0]).max() == 0 else np.full(len(p), np.sign(p[np.argmax(np.abs(p[:, 0])), 0]))
    move = np.where(need > 0, np.maximum(need - side * p[:, 0], 0), 0)
    p[:, 0] += side * move
    return p


WEIGHTS = np.array([(i, j, 30 - i - j) for i in range(31) for j in range(31 - i)], F) / 30


def in_gate(p):
    """Triangles with any part inside the passage."""
    c = p.v[p.t]
    low, high = c.min(1), c.max(1)
    out = (low[:, 0] < GATE_X) & (high[:, 0] > -GATE_X) & (high[:, 1] > GATE_LOW) & (low[:, 1] < GATE_HIGH)
    near = np.nonzero(out)[0]
    q = np.einsum('sk,tka->tsa', WEIGHTS, c[near])
    out[near] = ((np.abs(q[..., 0]) < GATE_X + 0.3) & (q[..., 1] > GATE_LOW - 0.3) & (q[..., 1] < GATE_HIGH + 0.3)).any(1)
    return out


def clear_gate(p):
    """Moves the last faces out past the nearest corner of the passage; twigs torn across it are dropped."""
    p.t = p.t[np.ptp(p.v[p.t][..., 0], axis=1) < 45]
    for _ in range(80):
        bad = np.unique(p.t[in_gate(p)])
        if not len(bad):
            return
        p.v[bad, 0] += np.where(p.v[bad, 0] < 0, -0.5, 0.5)
        p.v[bad, 1] += np.where(p.v[bad, 1] < (GATE_LOW + GATE_HIGH) / 2, -0.5, 0.5) * ((p.v[bad, 1] < GATE_LOW + 25) | (p.v[bad, 1] > GATE_HIGH - 25))
    p.t = p.t[~in_gate(p)]


def beside_gate(a, b, r):
    """Pill with its radius cut down to what the passage leaves, or nothing."""
    q = np.asarray(a) + (np.asarray(b) - np.asarray(a)) * np.linspace(0, 1, 60)[:, None]
    room = np.hypot(np.maximum(np.abs(q[:, 0]) - GATE_X, 0), np.maximum(np.maximum(GATE_LOW - q[:, 1], q[:, 1] - GATE_HIGH), 0)).min() - 0.1
    return [pill(a, b, min(r, room))] if room > 0.8 else []


def spline(knots, count):
    """Smooth path through points, evenly spaced."""
    k = np.asarray(knots, float)
    pad = np.concatenate([[2 * k[0] - k[1]], k, [2 * k[-1] - k[-2]]])
    out = []
    for i in range(1, len(pad) - 2):
        t = np.linspace(0, 1, 24, endpoint=i == len(pad) - 3)[:, None]
        a, b, c, d = pad[i - 1:i + 3]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3))
    p = np.concatenate(out)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    q = np.linspace(0, s[-1], count)
    return np.stack([np.interp(q, s, p[:, a]) for a in range(3)], 1)


def pale_tree():
    rng = np.random.default_rng(17)
    branches = []  # path, radii, level

    def bough(knots, core, strands, spread, seed):
        """A limb made of grown-together strands. core and spread: (share of the length, metres)."""
        n = 64
        axis, t = spline(knots, n), np.linspace(0, 1, n)
        at = lambda table: np.interp(t, *zip(*table))
        axis = outside_gate(axis, at(core) + at(spread) * 0.6)
        branches.append((axis, at(core), 0))
        _, u, w = rail(axis)
        for k in range(strands):
            angle = (k + 0.5) / strands * 2 * np.pi + seed + 2.6 * t + 0.35 * np.sin(t * 9 + k * 2)
            off = at(spread) * (1 + 0.12 * np.sin(t * 13 + k * 1.7))
            path = axis + (u * np.cos(angle)[:, None] + w * np.sin(angle)[:, None]) * off[:, None]
            thick = at(core) * rng.uniform(0.36, 0.56)
            branches.append((path, thick, 0))
        return axis

    bough([(9, -8, 4), (6, 22, 1), (-5, 52, 5), (-2, 82, -3), (5, 108, 2), (2, 134, -2), (6, 152, -6)],
                  [(0, 44), (0.15, 34), (0.45, 29), (0.7, 27), (0.88, 15), (1, 5)], 17, [(0, 36), (0.2, 29), (0.5, 24), (0.75, 21), (0.9, 10), (1, 3)], 0.0)
    taper = lambda r: [(0, r), (0.25, r * 0.86), (0.5, r * 0.62), (0.75, r * 0.38), (1, r * 0.09)]
    wide = lambda r: [(0, r * 0.95), (0.25, r * 0.74), (0.5, r * 0.5), (0.75, r * 0.27), (1, r * 0.05)]
    # nine limbs of different weight: height, depth and side all differ, so the way through opens and closes as you fly round
    plans = [
        (19, [(-4, 74, 2), (-20, 112, 4), (-46, 146, -4), (-78, 176, -16), (-94, 222, -34), (-122, 268, -30), (-150, 312, -8)]),
        (17, [(4, 70, 0), (22, 116, 8), (44, 142, 22), (72, 168, 30), (92, 210, 48), (90, 258, 66), (126, 304, 70)]),
        (12.5, [(-8, 58, 6), (-44, 84, 32), (-98, 112, 58), (-142, 124, 62), (-168, 158, 76), (-182, 200, 68)]),
        (13.5, [(8, 72, -8), (46, 100, -34), (104, 118, -66), (150, 156, -72), (168, 180, -88), (184, 224, -80)]),
        (12.5, [(0, 80, 8), (-12, 116, 50), (-44, 134, 98), (-72, 170, 126), (-68, 216, 152), (-96, 258, 160)]),
        (13, [(2, 84, -8), (20, 122, -50), (38, 138, -96), (76, 178, -118), (74, 236, -146), (98, 280, -150)]),
        (10, [(-90, 206, -28), (-86, 244, -6), (-66, 284, 30), (-46, 310, 58), (-4, 318, 72)]),
        (9.5, [(90, 204, 46), (120, 236, 12), (112, 276, -24), (74, 304, -58), (34, 322, -84)]),
        (8.5, [(4, 112, -4), (16, 136, -14), (10, 156, -26)]),
    ]
    limbs = [(bough(knots, taper(r), 6 if r < 15 else 8, wide(r), i * 1.7), r) for i, (r, knots) in enumerate(plans)]

    # roots run out over the ground, fork and dive
    for k in range(15):
        a, high = k * 2 * np.pi / 15 + rng.normal(0, 0.12), rng.uniform(20, 44)
        length, thick = rng.uniform(62, 118), rng.uniform(6.5, 11)
        t = np.linspace(0, 1, 18)
        turn = a + rng.normal(0, 0.30) * t ** 1.5 + 0.10 * np.sin(t * 9 + k)
        r = 27 + (length - 27) * t
        r[0] = 20
        y = high * (1 - t) ** 3.4 + thick * 0.25 - (thick * 0.9 + 3) * t ** 2 + 1.6 * np.sin(t * 11 + k) * t * (1 - t)
        path = np.stack([r * np.cos(turn) + 5 * (1 - t), y, r * np.sin(turn) + 2 * (1 - t)], 1)
        branches.append((path, thick * (1 - 0.86 * t ** 0.8), 0))
        for j in range(3):
            i = 6 + j * 3
            q, bend = np.linspace(0, 1, 7), rng.choice([-1, 1]) * rng.uniform(0.35, 0.7)
            way = np.array([np.cos(turn[i] + bend), 0, np.sin(turn[i] + bend)])
            branches.append((path[i] + way * (q * rng.uniform(16, 34))[:, None] - np.array([0, 1, 0]) * (5 * q ** 2)[:, None], branches[-1 - j][1][i] * 0.62 * (1 - 0.8 * q), 1))

    def grow(start, way, length, thick, level, crooked):
        n = {1: 11, 2: 8, 3: 6, 4: 4}[level]
        p, d, path = np.array(start, float), unit(np.array(way, float)), [np.array(start, float)]
        bend = rng.normal(0, crooked, 3)
        for i in range(n):
            bend = 0.55 * bend + rng.normal(0, crooked, 3)
            d = unit(d + bend * 0.55 + [0, 0.045 if i > n * 0.35 else -0.035, 0])
            d = unit(d - np.array([0, 0.9, 0]) * float(step(292, 328, p[1])) * max(d[1], 0))
            p = p + d * length / n
            path.append(p)
        radii = thick * (1 - np.linspace(0, 1, n + 1) ** 0.85 * 0.90)
        path = outside_gate(path, radii)
        branches.append((path, radii, level))
        if level == 4:
            return
        count = {1: 6, 2: 4, 3: 3}[level]
        for j in range(count):
            t = 0.22 + 0.78 * (j + rng.uniform(0.2, 0.9)) / count
            k = min(n - 1, int(t * n))
            here = path[k] + (path[k + 1] - path[k]) * (t * n - k)
            along = unit(path[k + 1] - path[k])
            across = unit(np.cross(along, rng.normal(0, 1, 3)))
            grow(here, along * 0.72 + across * rng.uniform(0.6, 1.0) + [0, 0.12, 0], length * rng.uniform(0.42, 0.70), max(0.17, np.interp(t * n, np.arange(n + 1), radii) * 0.66), level + 1, crooked * 1.15)

    for m, (axis, r) in enumerate(limbs[:-1]):
        reach = np.linalg.norm(np.diff(axis, axis=0), axis=1).sum()
        count = int(round(reach / 17))
        for j, t in enumerate(np.linspace(0.30, 0.99, count)):
            k = min(62, int(t * 63))
            along = unit(axis[k + 1] - axis[k - 1])
            turn = j * 2.4 + m
            across = unit(np.cross(along, [np.cos(turn), 0.2, np.sin(turn)]))
            out = across + [0.6 * np.sign(axis[k][0]) if 150 < axis[k][1] < 296 else 0, 0.25, 0]
            grow(axis[k], out + along * 0.55, np.interp(t, [0.3, 1], [66, 32]) * rng.uniform(0.7, 1.25), np.interp(t, *zip(*taper(r))) * rng.uniform(0.42, 0.62) + 0.9, 1, 0.24)
    for a, y, length in ((1.3, 96, 64), (-1.7, 112, 70), (0.2, 62, 40), (3.3, 48, 34), (4.4, 84, 52)):
        grow((0, y, 0), (np.cos(a), 0.10, np.sin(a)), length, 5.5, 1, 0.26)
    branches = [(outside_gate(p, r) if level == 0 else p, r, level) for p, r, level in branches]
    lift = 330 / max((p[:, 1] + r).max() for p, r, _ in branches)
    print('lift', lift, 'branches', np.bincount([b[2] for b in branches]))

    def build(sides, share, most):
        parts = []
        for i, (path, radii, level) in enumerate(branches):
            if level > most:
                continue
            n = max(2, int(round(len(path) * share[level])))
            pick = np.linspace(0, len(path) - 1, n).round().astype(int)
            parts.append(tube('palebark', path[pick], radii[pick] * (1.5 if level == most and most < 4 else 1), sides[level], (14, 14), 0.13 if level == 0 and sides[0] > 6 else 0, i))
            parts[-1].uv += [0, (i * 0.618) % 1]
        p = join(parts)[0]
        need = (GATE_X + 0.5) * np.clip((np.minimum(p.v[:, 1] - GATE_LOW, GATE_HIGH - p.v[:, 1]) + 14) / 12, 0, 1)
        p.v[:, 0] = np.where(np.abs(p.v[:, 0]) < need, np.where(p.v[:, 0] < 0, -need, need), p.v[:, 0])
        p.v[:, 1] = np.where(p.v[:, 1] > GATE_HIGH, GATE_HIGH + (p.v[:, 1] - GATE_HIGH) * (330 - GATE_HIGH) / (330 / lift - GATE_HIGH), p.v[:, 1])
        clear_gate(p)
        p.col[:, 2] = np.clip(0.08 + 1.0 * vertex_occlusion(p.v, p.t, 22), 0, 1)
        return [p]

    levels = [build({0: 8, 1: 6, 2: 5, 3: 3, 4: 3}, {0: 0.52, 1: 0.8, 2: 0.6, 3: 0.55, 4: 0.4}, 4), build({0: 5, 1: 4, 2: 3, 3: 3}, {0: 0.26, 1: 0.5, 2: 0.4, 3: 0.3}, 3), build({0: 4, 1: 3, 2: 3}, {0: 0.12, 1: 0.35, 2: 0.3}, 2)]
    solids = [pill((6, 0, 0), (-4, 52, 3), 44), pill((-4, 52, 3), (2, 112, 0), 40), pill((2, 112, 0), (4, 140, -4), 22)]
    for axis, r in limbs:
        reach = np.interp(np.linspace(0, 1, 64), *zip(*taper(r * 1.6)))
        cuts = np.linspace(8, 63, 8 if r > 15 else 6 if r > 9 else 3).astype(int)
        for a, b in zip(cuts[:-1], cuts[1:]):
            solids += beside_gate(axis[a], axis[b], reach[(a + b) // 2])
    for p, r, level in branches:
        if level == 1 and r[0] > 2.4 and p[len(p) // 2][1] > 40:
            solids += beside_gate(p[0], p[int(len(p) * 0.6)], r[0] * 0.9)
    export('pale_tree', levels, {'palebark': baked('palebark')}, solids)


# ---------------------------------------------------------------- ember tower
FACE_AT, FACE_SIZE = np.array([0, 71, -21], F), 14.0


def stroke(q, points, r):
    d = np.full(len(q), 9, F)
    for a, b in zip(points[:-1], points[1:]):
        d = np.minimum(d, capsule(q, a, b, r, r))
    return d


def face_field(p):
    """A sleeping face under a cowl. Local units: half the head height, x right, y up, z out of the wall."""
    q = (p - FACE_AT) / FACE_SIZE * np.array([1, 1, -1], F)
    q = q @ rotation((1, 0, 0), 0.13)
    m = q.copy()
    m[:, 0] = np.abs(m[:, 0])
    d = smin(ellipsoid(q, (0, 0.14, 0), (0.66, 0.86, 0.70)), ellipsoid(q, (0, -0.40, 0.14), (0.43, 0.52, 0.50)), 0.20)
    d = smin(d, ellipsoid(m, (0.33, -0.12, 0.44), (0.20, 0.17, 0.19)), 0.16)
    d = smin(d, stroke(m, [(0.07, 0.235, 0.685), (0.24, 0.31, 0.64), (0.45, 0.22, 0.46)], 0.045), 0.11)
    d = smax(d, -ellipsoid(m, (0.265, 0.105, 0.735), (0.175, 0.115, 0.13)), 0.09)
    d = smin(d, ellipsoid(m, (0.262, 0.075, 0.555), (0.158, 0.098, 0.118)), 0.022)
    d = smax(d, -stroke(m, [(0.115, 0.055, 0.68), (0.20, 0.018, 0.685), (0.31, 0.015, 0.655), (0.405, 0.055, 0.575)], 0.013), 0.014)
    d = smin(d, capsule(q, (0, 0.24, 0.655), (0, -0.115, 0.83), 0.050, 0.085), 0.085)
    d = smin(d, ellipsoid(m, (0.080, -0.135, 0.735), (0.058, 0.050, 0.075)), 0.035)
    d = smax(d, -ellipsoid(m, (0.045, -0.185, 0.775), (0.026, 0.022, 0.05)), 0.018)
    d = smin(d, stroke(m, [(0, -0.312, 0.725), (0.055, -0.298, 0.722), (0.170, -0.350, 0.625)], 0.038), 0.045)
    d = smin(d, stroke(m, [(0, -0.412, 0.705), (0.09, -0.402, 0.685), (0.155, -0.368, 0.625)], 0.045), 0.045)
    d = smax(d, -stroke(m, [(0, -0.357, 0.775), (0.09, -0.350, 0.735), (0.185, -0.362, 0.64)], 0.012), 0.014)
    d = smin(d, ellipsoid(q, (0, -0.655, 0.53), (0.150, 0.115, 0.13)), 0.12)
    # neck, cowl with folds, shoulders
    d = smin(d, capsule(q, (0, -0.65, 0.05), (0, -1.5, 0.0), 0.34, 0.42), 0.12)
    turn = np.arctan2(q[:, 0], q[:, 1] - 0.05)
    around = np.hypot(q[:, 0] / 0.86, (q[:, 1] - 0.05) / 1.10)
    folds = 0.011 * np.sin(np.abs(turn) * 13 + 3.5 * q[:, 2] + 6 * around)
    cowl = np.maximum(np.abs(np.sqrt(around ** 2 + (np.minimum(q[:, 2], 0.30) / 1.0) ** 2) - 1) - 0.085 + folds, np.maximum(q[:, 2] - 0.40 - 0.10 * np.cos(turn), -1.15 - q[:, 1])) * 0.8
    d = np.minimum(d, cowl)
    gown = ellipsoid(q, (0, -1.72, -0.12), (1.25, 0.88, 0.62)) + 0.045 * np.sin(q[:, 0] * 15 + 5 * np.abs(q[:, 0]) * q[:, 1])
    d = smin(d, gown, 0.06)
    return d * FACE_SIZE * 0.85 + 0.10 * noise('fbm', p, 5, 3) + 0.22 * step(1.1, 2.1, noise('ridge', p, 9, 5))


def cracks(p):
    """0..1 where the tower has split open, thin lines feeding wide ones."""
    w = warp(p, 34, 5.5, 3)
    wide = 1 - step(0.012, 0.042, noise('edge', w, (27, 40, 27), 6))
    fine = 1 - step(0.008, 0.036, noise('edge', warp(p, 13, 2.2, 5), (11, 16, 11), 7))
    zone = step(0.1, 1.2, noise('soft', p, 52, 9) + 1.25 * np.exp(-((p[:, 1] - 155) / 58) ** 2) + 0.55 * np.exp(-((p[:, 1] - 58) / 30) ** 2) * (np.hypot(p[:, 0], p[:, 1] - 72) > 24))
    keep = 1 - (1 - step(23, 27, np.hypot(p[:, 0], np.maximum(np.abs(p[:, 1] - 66) - 12, 0)))) * (p[:, 2] < 0)
    return wide * zone * keep, fine * step(0.35, 0.9, zone * (0.5 + 0.5 * step(-0.5, 0.8, noise('fbm', p, 22, 2)))) * keep


def tower_field(p):
    x, y, z = p.T
    q = warp(p, 30, 3.2, 1)
    r = np.hypot(q[:, 0], q[:, 2])
    # broken foot
    foot = 29 + 19 * np.exp(-np.maximum(y, 0) / 26) + 5.5 * step(118, 60, y) - 9 * step(80, 122, y)
    d = np.maximum(r - foot, y - 122)
    d = d + 5.5 * noise('facet', warp(p, 26, 2.5, 6), (13, 24, 13), 2)
    # upright splinters, each with its own broken top
    flat = warp(p, 34, 1.6, 1) * [1, 0.04, 1]
    pick = noise('cell', flat, 14.5, 8, True)
    rim = noise('edge', flat, 14.5, 8)
    top = 234 - 1.35 * np.maximum(r - 7, 0) - 82 * pick ** 1.4 * step(4, 11, r) + 3.5 * noise('facet', p, 8, 4) + 9 * (r < 6.5)
    girth = 29 - 7.5 * np.clip((y - 100) / 135, 0, 1) + 9 * (pick - 0.5) + 3.0 * noise('soft', p, 24, 12)
    spire = np.maximum(np.maximum(r - girth, y - top), 60 - y) + 4.5 * (1 - step(0, 0.13, rim)) * step(95, 135, y)
    spire = spire + 2.2 * noise('facet', p, (9, 34, 9), 5)
    d = smin(d, spire, 3)
    # the alcove on the -Z side
    a = np.arctan2(x, y - 80)
    ring_r = np.hypot(x, np.maximum(y - 80, 0))
    face = np.maximum(ring_r - 25.5, np.maximum(np.abs(z + 24) - 12.5, 36 - y))
    d = smin(d, face + 0.9 * noise('facet', p, 7, 14), 2.5)
    stones = np.mod(a / 0.2244, 1)
    joint = np.minimum(stones, 1 - stones) * 0.2244 * ring_r
    arch = np.maximum(np.maximum(16.0 - ring_r, ring_r - 23.2 - 0.6 * np.mod(np.floor(a / 0.2244), 2)), np.maximum(np.abs(z + 26) - 12.6, 80 - y)) + 0.7 * (1 - step(0, 0.5, joint))
    course = np.mod(y / 4.6, 1)
    jamb = np.maximum(np.abs(np.abs(x) - 19.6) - 3.6 - 0.5 * np.mod(np.floor(y / 4.6), 2), np.maximum(np.abs(z + 26) - 12.6, np.maximum(y - 80, 38 - y))) + 0.7 * (1 - step(0, 0.5, np.minimum(course, 1 - course) * 4.6))
    d = np.minimum(d, np.minimum(arch, jamb))
    niche = np.maximum(np.maximum(ring_r - 16.2, 44 - y), z + 13 + 0.05 * ring_r ** 1.6)
    d = np.maximum(d, -niche)
    sill = np.maximum(np.maximum(np.abs(x) - 24, np.abs(y - 41.5) - 2.8), np.abs(z + 28) - 13.5) + 0.5 * noise('facet', p, 5, 3)
    d = np.minimum(d, sill)
    wide, fine = cracks(p)
    d = d + 2.0 * wide + 0.7 * fine + fracture(p, 5.5, 11, 1.0) + ledges(p, 6.5, 1.5, 5, 0.2)
    return np.maximum(d * 0.75, -y - 4)


def box_uv(v, t, metres):
    """Tile coordinates from the main direction of every face."""
    n = np.abs(np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]))
    c = v[t] / metres
    options = np.stack([np.stack([c[..., 2], -c[..., 1]], -1), np.stack([c[..., 0], -c[..., 2]], -1), np.stack([c[..., 0], -c[..., 1]], -1)])
    return options[n.argmax(1), np.arange(len(t))]


def ember_tower():
    def detail(p, n):
        return -fracture(p, 2.6, 18, 0.35) - ledges(p, 2.2, 0.35, 14, 0.2) + grain(p, 2.2, 0.10, 2)

    body, _ = shape(tower_field, [-62, -5, -62], [62, 246, 62], 0.85, detail, [52000, 13000, 2700], 1)
    head, head_high = shape(face_field, FACE_AT - [20, 28, 16], FACE_AT + [20, 18, 13], 0.20, lambda p, n: grain(p, 1.0, 0.015, 4), [15000, 3200, 500], 1)
    lift = 240 / body[0][0][:, 1].max()
    for v, _ in (*body, *head, head_high):
        v[:, 1] = np.where(v[:, 1] > 120, 120 + (v[:, 1] - 120) * (240 - 120) / (240 / lift - 120), v[:, 1])
    uv_body = arrange(body, (0, 0, 1, 0.9))
    size = 4096
    glow, covered = np.zeros((size, size, 3), F), np.zeros((size, size), bool)
    for (v, t), uv in zip(body, uv_body):
        mask, pos, nor, *_ = frames(v, t, normals(v, t), uv, size, size)
        p = pos[mask]
        wide, fine = cracks(p)
        heat = np.clip(wide * (0.85 + 0.2 * noise('fbm', p, 9, 3)) + 0.6 * fine, 0, 1)
        halo = np.clip(1 - noise('edge', warp(p, 34, 5.5, 3), (27, 40, 27), 6) / 0.16, 0, 1) ** 2 * (step(0.2, 1.2, noise('soft', p, 52, 9) + 1.25 * np.exp(-((p[:, 1] - 155) / 58) ** 2)))
        halo = halo * step(24, 29, np.where(p[:, 2] < 0, np.hypot(p[:, 0], np.maximum(np.abs(p[:, 1] - 66) - 12, 0)), 99))
        glow[mask] = mix(np.array([1.0, 0.33, 0.05], F), np.array([1.0, 0.78, 0.38], F), (heat ** 2)[:, None]) * heat[:, None] + np.array([0.12, 0.030, 0.003], F) * halo[:, None]
        covered[mask] = True
    save('ember_glow', srgb(fill(glow, covered)))
    uv_head = arrange(head, (0, 0, 1, 1))
    stone = rock_look(Layer('worn_rock_natural_01', 7, tint=(0.62, 0.50, 0.36), grey=0.45, bump=1.1), Layer('rock_face_03', 12, tint=(0.55, 0.48, 0.38), grey=0.4, bump=0.8),
                      Layer('dark_rock', 9, tint=(2, 1.9, 1.7), grey=0.4), 26, 0.05, 0.55, seed=4)
    paint('sleeper', [(head, head_high, uv_head)], 1024, 1024, stone, 0.5, 7)
    levels = []
    for i in range(3):
        (v, t), (fv, ft) = body[i], head[i]
        parts = [Part('ember', **weld(v, t, normals(v, t)[t], box_uv(v, t, 22), uv_body[i])), Part('sleeper', **weld(fv, ft, normals(fv, ft)[ft], uv_head[i]))]
        light = np.clip(0.10 + 0.98 * vertex_occlusion(np.concatenate([p.v for p in parts]), np.concatenate([parts[0].t, parts[1].t + len(parts[0].v)]), 24), 0, 1)
        parts[0].col[:, 2], parts[1].col[:, 2] = light[:len(parts[0].v)], light[len(parts[0].v):]
        levels.append(parts)
    v, t = body[0]
    export('ember_tower', levels, {'ember': baked('ember', emissive='ember_glow', emissiveSet=1, glow=[1, 1, 1], strength=5), 'sleeper': baked('sleeper')}, fit_balls(v, t, 34, 1.03, 34) + [ball(FACE_AT, 12)])


clear()
for job in wanted(['pale_tree', 'ember_tower']):
    globals()[job]()
