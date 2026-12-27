"""Rotunda, wall, column and steps: carved stone, broken and overgrown.
blender -b --python tools/blender/models_ruins.py [-- rotunda props]
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_carve import *  # noqa: E402,F403


def bricks(across, up, width, height, seed, slack=0.03):
    """Masonry on a face with coordinates (across, up): distance to the nearest joint, and a random value per block."""
    row = np.floor(up / height)
    hash_ = lambda a, b: np.mod(np.sin(a * 127.1 + b * 311.7 + seed * 17.3) * 43758.547, 1).astype(F)
    x = across / width + 0.5 * np.mod(row, 2) + 0.22 * hash_(row, 5)
    col = np.floor(x)
    fx, fy = (x - col) * width, up - row * height
    joint = np.minimum(np.minimum(fx, width - fx), np.minimum(fy, height - fy))
    return joint - slack, hash_(row, col)


def masonry(across, up, width, height, seed, depth):
    """Relief of a block wall: open joints and stones that stand out by different amounts."""
    joint, r = bricks(across, up, width, height, seed)
    return depth * (1 - step(0, 0.10 * height, joint)) + depth * 0.9 * (r - 0.5), r


def shaft(r, a, y, radius, low, high, flutes, depth):
    """Fluted column shaft with a slight swelling."""
    k = np.clip((y - low) / (high - low), 0, 1)
    body = radius * (1 - 0.14 * k ** 1.6) - depth * (0.5 - 0.5 * np.cos(a * flutes)) ** 0.6 * step(0, 0.03, k) * (1 - step(0.97, 1, k))
    return np.maximum(r - body, np.maximum(low - y, y - high))


def ring(r, y, inner, outer, low, high):
    return np.maximum(np.maximum(inner - r, r - outer), np.maximum(low - y, y - high))


STONE = [dict(asset='worn_rock_natural_01', metres=3.0, tint=(0.80, 0.80, 0.80), grey=0.55, bump=1.2), dict(asset='large_sandstone_blocks_01', metres=9.0, tint=(0.80, 0.82, 0.82), grey=0.35, bump=0.5)]


def stone_look(size, moss_amount, seed):
    a, b = (Layer(**k) for k in STONE)
    return rock_look(a, b, Layer('aerial_grass_rock', size * 0.35, tint=(0.60, 0.76, 0.60), grey=0.25, bump=1.2), size, moss_amount, 0.5, seed=seed)


def rotunda():
    count, lap = 12, 15.2
    turn = np.arange(count) * 2 * np.pi / count
    # height at which each column is broken; 0 keeps it whole
    broken = [0, 0, 0, 0, 0, 0, 0, 0, 9.5, 4.2, 6.4, 0]

    def field(p):
        x, y, z = p.T
        r, a = np.hypot(x, z), np.arctan2(z, x)
        rough = 0.35 * noise('fbm', p, 3.5, 3) + 0.5 * noise('facet', p, 2.8, 4)
        d = np.full(len(p), 99, F)
        for radius, top in ((19.8, 0.9), (18.6, 1.75), (17.4, 2.6)):
            relief, _ = masonry(a * radius, y + 0.2, 2.7, 0.9, int(radius * 10), 0.10)
            chip = 0.45 * step(0.5, 1.8, noise('fbm', p, 2.4, int(radius)))
            d = np.minimum(d, np.maximum(np.maximum(r - radius + relief + chip, y - top + 0.4 * chip), -y - 2))
        for k, b in enumerate(broken):
            cx, cz = lap * np.cos(turn[k]), lap * np.sin(turn[k])
            qx, qz = x - cx, z - cz
            q = np.hypot(qx, qz)
            if b:
                top = b + 0.9 * noise('facet', p, 1.7, k) + 0.5 * qx
            near = q < 3
            c = np.full(len(p), 99, F)
            s = p[near]
            if not len(s):
                continue
            sy, sq, sa = y[near], q[near], np.arctan2(qz[near], qx[near])
            part = shaft(sq, sa, sy, 1.12, 3.4, 15.2, 16, 0.12)
            for low, high, wide in ((2.4, 3.0, 1.62), (3.0, 3.35, 1.42), (15.0, 15.3, 1.18), (15.3, 15.75, 1.45)):
                part = np.minimum(part, np.maximum(sq - wide, np.maximum(low - sy, sy - high)))
            square = np.maximum(np.maximum(np.abs(qx[near]), np.abs(qz[near])) - 1.75, np.maximum(15.7 - sy, sy - 16.4))
            part = np.minimum(part, square)
            if b:
                part = np.maximum(part, sy - top[near])
            c[near] = part
            d = np.minimum(d, c)
        # ring beam and half a dome, torn open
        gap = np.abs(np.mod(a - (turn[9] + 0.05) + np.pi, 2 * np.pi) - np.pi)
        torn = gap - 0.72 - 0.10 * noise('facet', p, 2.4, 9) - 0.05 * noise('fbm', p, 1.6, 9)
        relief, _ = masonry(a * 16, y - 16.3, 3.1, 1.25, 5, 0.09)
        beam = np.minimum(np.minimum(ring(r, y, 13.7, 16.7, 16.3, 17.6), ring(r, y, 13.8, 17.1, 17.6, 18.0)), np.minimum(ring(r, y, 13.7, 16.7, 18.0, 19.3), ring(r, y, 13.6, 17.7, 19.3, 20.0)))
        teeth = np.maximum(ring(r, y, 15, 17.45, 18.85, 19.35), 0.16 - np.abs(np.mod(a * 16 / 0.9, 1) - 0.5) * 0.9)
        d = np.minimum(d, np.maximum(np.minimum(beam + relief, teeth), -torn * 14))
        shell = np.hypot(r, (y - 19.5) * 1.12)
        dome = np.maximum(np.abs(shell - 15.1) - 0.75, 19.5 - y)
        rib = np.abs(np.mod(a / (2 * np.pi) * 12, 1) - 0.5)
        relief, _ = masonry(a * 12, y, 2.6, 1.3, 6, 0.10)
        dome = dome + relief * 0.8 - 0.35 * (rib < 0.055)
        edge = 1.45 - gap + 0.26 * noise('facet', p, 4.5, 12) + 0.10 * noise('fbm', p, 2.2, 13) + 0.03 * (y - 20)
        d = np.minimum(d, np.maximum(dome, np.maximum(edge * 12, y - 32.5)))
        # fallen blocks inside and in front of the gap
        rng = np.random.default_rng(4)
        for k in range(16):
            t = turn[9] + rng.normal(0, 0.55)
            o = np.array([rng.uniform(4, 18) * np.cos(t), 0, rng.uniform(4, 18) * np.sin(t)])
            o[1] = 2.9 if np.hypot(o[0], o[2]) < 16.5 else 1.4
            m = rotation(rng.normal(0, 1, 3), rng.uniform(0, 1.2))
            q = np.abs((p - o.astype(F)) @ m) - rng.uniform(0.5, 1.25, 3)
            d = np.minimum(d, q.max(1))
        return d + 0.07 * rough

    def detail(p, n):
        return -fracture(p, 0.9, 18, 0.06) + grain(p, 0.8, 0.022, 2)

    levels, hi = shape(field, [-21, -2.1, -21], [21, 34, 21], 0.17, detail, [30000, 8500, 1900], 1)
    across = max(np.ptp(levels[0][0][:, 0]), np.ptp(levels[0][0][:, 2]))
    fit(levels, hi, (0, 0, 0), 40 / across)
    uvs = arrange(levels, (0, 0, 1, 1))
    paint('rotunda', [(levels, hi, uvs)], 2048, 2048, stone_look(14, 0.32, 3), 0.7, 6)
    solids = [block((0, 0.3, 0), (13.8, 2.2, 13.8)), block((0, 0.3, 0), (13.8, 2.2, 13.8), (0, 0.3827, 0, 0.9239))]
    for k, b in enumerate(broken):
        c, s = lap * np.cos(turn[k]), lap * np.sin(turn[k])
        solids.append(pill((c, 2, s), (c, (b or 17) - 1, s), 1.35))
        if k not in (8, 9, 10):
            n = turn[k] + np.pi / count
            solids.append(pill((c, 18.2, s), (lap * np.cos(n + np.pi / count), 18.2, lap * np.sin(n + np.pi / count)), 1.9))
    for k in range(6):
        a, up = turn[9] + np.pi + (k - 2.5) * 0.55, 0.62
        solids += [ball((14.0 * np.cos(a), 23.5, 14.0 * np.sin(a)), 2.4), ball((9.5 * np.cos(a), 29.6, 9.5 * np.sin(a)), 2.6)]
    finish('rotunda', levels, uvs, 'rotunda', solids)


def props():
    jobs = []

    def wall_field(p):
        x, y, z = p.T
        top = 4.7 - 0.95 * step(0.5, 5, np.abs(x + 1.2)) - 1.6 * step(2.6, 5.6, x) + 0.7 * noise('soft', p * [1, 0, 0], 3, 4)
        joint, r = bricks(x, y + 0.25, 1.25, 0.62, 3)
        course = np.floor((y + 0.25) / 0.62) * 0.62 + 0.31
        out = np.maximum(np.abs(z) - 0.82 - 0.17 * (r - 0.5) + 0.03 * y, np.abs(x) - 5.75 - 0.30 * (r - 0.5))
        out = out + 0.15 * (1 - step(0, 0.09, joint))
        gone = course - top + 0.9 * (r - 0.5)
        d = np.maximum(out, gone * 0.6)
        rng = np.random.default_rng(6)
        for k in range(12):
            c = np.array([rng.uniform(-5, 5.4), 0.14, rng.choice([-1, 1]) * rng.uniform(1.0, 1.75)], F)
            m = rotation(rng.normal(0, 1, 3), rng.uniform(0, 0.8))
            d = np.minimum(d, (np.abs((p - c) @ m) - rng.uniform(0.18, 0.46, 3)).max(1))
        return np.maximum(d + 0.05 * noise('facet', p, 0.8, 5) + 0.02 * noise('fbm', p, 0.6, 5), -y - 0.4)

    def column_field(p):
        x, y, z = p.T
        r, a = np.hypot(x, z), np.arctan2(z, x)
        square = np.maximum(np.abs(x), np.abs(z))
        d = np.maximum(square - 1.18, np.maximum(-y - 0.4, y - 0.42))
        for low, high, wide in ((0.42, 0.68, 1.10), (0.68, 0.82, 0.96), (0.82, 1.02, 1.03), (8.55, 8.68, 0.80), (8.68, 8.8, 0.76)):
            m = (low + high) / 2
            d = np.minimum(d, np.hypot(np.maximum(r - wide + 0.10, 0), np.maximum(np.abs(y - m) - (high - low) / 2 + 0.08, 0)) - 0.09)
        d = np.minimum(d, shaft(r, a, y, 0.88, 1.0, 8.6, 18, 0.085))
        k = np.clip((y - 8.75) / 0.95, 0, 1)
        leaves = 0.13 * np.abs(np.cos(a * 4)) ** 0.7 * np.sin(np.pi * np.clip(k * 1.25, 0, 1)) + 0.08 * np.abs(np.sin(a * 4)) * step(0.35, 0.8, k)
        d = np.minimum(d, np.maximum(r - 0.74 - 0.30 * k ** 1.8 - leaves, np.maximum(8.75 - y, y - 9.72)))
        d = np.minimum(d, np.maximum(square - 1.14, np.maximum(9.68 - y, y - 10)))
        chips = 0.22 * step(0.75, 2.0, noise('fbm', p, 1.1, 8)) + 0.05 * noise('facet', p, 0.9, 7)
        drum = 0.05 * (1 - step(0, 0.035, np.abs(np.mod(y - 1.0, 2.55) - 1.27)))
        return d + chips + drum

    def steps_field(p):
        x, y, z = p.T
        rise, run, count = 0.62, 1.0, 12
        k = np.clip(np.floor((6.3 - z) / run), -1, count)
        d = np.full(len(p), 99, F)
        for o in (-1, 0, 1):
            n = np.clip(k + o, 0, count - 1)
            high, front = (n + 1) * rise, 6.3 - n * run
            joint, r = bricks(x + n * 0.9, y * 0 + 0.31, 3.1, 0.62, int(3), 0.02)
            t = np.maximum(np.maximum(y - high + 0.10 * (r - 0.3), z - front + 0.08 * (r - 0.5)), np.abs(x) - 12.6)
            d = np.minimum(d, t + 0.10 * (1 - step(0, 0.07, joint)))
        d = np.maximum(d, -6.6 - z)
        cheek, r = masonry(z, y + 0.1, 1.9, 0.95, 8, 0.07)
        side = np.maximum(np.abs(np.abs(x) - 13.7) - 1.15, np.maximum(np.abs(z + 0.2) - 6.6, y - np.maximum(1.9, np.minimum(8.1, 8.6 - 0.55 * (z + 6.4)))))
        d = np.minimum(d, side + cheek)
        bite = 0.7 * step(0.7, 2.0, noise('fbm', p, 3.2, 11)) + 0.13 * noise('facet', p, 1.8, 12)
        rng = np.random.default_rng(9)
        for _ in range(9):
            c = np.array([rng.uniform(-12, 12), 0, 0], F)
            c[2] = rng.uniform(-3, 6)
            c[1] = (6.8 - c[2]) * rise + 0.1
            m = rotation(rng.normal(0, 1, 3), rng.uniform(0, 1))
            d = np.minimum(d, (np.abs((p - c) @ m) - rng.uniform(0.25, 0.7, 3)).max(1))
        return np.maximum(d + bite, -y - 1)

    def chisel(size, amount, seed):
        return lambda p, n: -fracture(p, size, seed, amount) + grain(p, size * 0.7, amount * 0.35, seed)

    plans = [('wall', wall_field, ([-6.6, -0.5, -2.4], [6.6, 5.6, 2.4]), 0.050, chisel(0.42, 0.028, 3), [7000, 1800, 380], (0, 0, 0.5, 0.5), (0, 12)),
             ('column', column_field, ([-1.5, -0.5, -1.5], [1.5, 10.2, 1.5]), 0.030, chisel(0.35, 0.016, 5), [5000, 1300, 260], (0.5, 0, 1, 0.5), (1, 10)),
             ('steps', steps_field, ([-15.4, -1.1, -7.4], [15.4, 8.8, 7.6]), 0.105, chisel(0.8, 0.045, 7), [9000, 2300, 460], (0, 0.5, 1, 1), (0, 30))]
    for name, field, (low, high), cell, detail, counts, box, (axis, size) in plans:
        levels, hi = shape(field, low, high, cell, detail, counts)
        v = levels[0][0]
        fit(levels, hi, (0, 0, 0), size / (v[:, 1].max() if axis == 1 else np.ptp(v[:, axis])))
        jobs.append((levels, hi, arrange(levels, box)))
    paint('ruins', jobs, 2048, 2048, stone_look(5, 0.34, 11), 0.16, 1.6)
    solids = [[block((-1.6, 2.1, 0), (4.2, 2.2, 0.95)), block((4.2, 1.3, 0), (1.7, 1.5, 0.95))], [pill((0, 0.5, 0), (0, 9.4, 0), 1.0)],
              [block((0, 0.62 * (2 * k + 1), -0.2 - k * 0.98), (12.6, 0.62, max(0.5, 6.4 - k * 0.98))) for k in range(6)] + [block((s * 13.7, 3.2, -1.6), (1.2, 3.4, 5.2)) for s in (1, -1)]]
    for (name, *_), (levels, _, uvs), shapes in zip(plans, jobs, solids):
        finish(name, levels, uvs, 'ruins', shapes)


if __name__ == '__main__':
    clear()
    for job in wanted(['rotunda', 'props']):
        globals()[job]()
