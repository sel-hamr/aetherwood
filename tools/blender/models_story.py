"""What the people of this land left behind: a broken viaduct, a watchtower, a gate, stone keepers, terraces and paving,
then the driftwood of the wreck, camps and banners, and the great roots of the Pale Tree.
blender -b --python tools/blender/models_story.py [-- viaduct watch keepers terrace timber roots]
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_carve import *  # noqa: E402,F403
from models_ruins import bricks, masonry, ring, shaft, stone_look  # noqa: E402
from models_ship import LONG, box, plank, skin, spar  # noqa: E402

# Coals and lit windows. The game lights this material at dusk.
LAMP = {'lamp': {'tint': [0.05, 0.035, 0.02], 'rough': 0.8, 'glow': [1.0, 0.55, 0.2]}}
WOOD = {'ship': baked('ship'), 'sail': {'color': 'sail_color', 'normal': 'sail_normal', 'cutout': 0.42, 'rough': 0.9, 'twoSided': True}}


def chisel(size, amount, seed):
    return lambda p, n: -fracture(p, size, seed, amount) + grain(p, size * 0.7, amount * 0.35, seed)


def slab(p, at, turn, half):
    """Distance to a squared stone."""
    return (np.abs((p - np.asarray(at, F)) @ turn) - np.asarray(half, F)).max(1)


def rubble(p, d, seed, count, place, sizes):
    """Fallen blocks added to a field; place(rng) gives the middle of each."""
    rng = np.random.default_rng(seed)
    for _ in range(count):
        at = place(rng)
        d = np.minimum(d, slab(p, at, rotation(rng.normal(0, 1, 3), rng.uniform(0, 1.1)), rng.uniform(*sizes, 3)))
    return d


def lamps(name, levels, uvs, set_name, solids, glow):
    """Like finish(), with an extra glowing part that is the same in all levels."""
    lods = [[Part(set_name, **weld(v, t, normals(v, t)[t], uv))] + glow for (v, t), uv in zip(levels, uvs)]
    export(name, lods, {set_name: baked(set_name), **LAMP}, solids)


def pane(at, right, up, half_w, half_h):
    """One flat glowing panel."""
    at, right, up = (np.asarray(a, float) for a in (at, right, up))
    v = np.array([at - right * half_w - up * half_h, at + right * half_w - up * half_h, at + right * half_w + up * half_h, at - right * half_w + up * half_h])
    return Part('lamp', v, [[0, 1, 2], [0, 2, 3]], np.tile(np.cross(right, up), (4, 1)))


# ---------------------------------------------------------------- viaduct
def viaduct():
    """Three arches along X, the third one fallen. The deck is 23 m up."""
    def field(p):
        x, y, z = p.T
        q = warp(p, 9, 0.25, 3)
        side, _ = masonry(x, y, 2.3, 0.95, 4, 0.12)
        front, _ = masonry(z, y, 2.0, 0.95, 5, 0.12)
        wide = 3.9 + 0.05 * (20 - np.minimum(y, 20)) * 0.6
        wall = np.maximum(np.abs(z) - wide + side, np.abs(x) - 42)
        d = np.maximum(wall, y - 23)
        for c in (-26.0, 0.0, 26.0):  # openings with a ring of wedge stones
            dx, dy = x - c, np.maximum(y - 9.0, 0)
            r = np.hypot(dx, dy)
            angle = np.arctan2(dy, dx)
            joint = np.abs(np.mod(angle * 11 / np.pi, 1) - 0.5)
            d = np.maximum(d, 10.0 - r + 0.12 * (joint > 0.46))
            band = np.maximum(np.maximum(10.0 - r + 0.10 * (joint > 0.46), r - 11.7), np.maximum(np.abs(z) - wide - 0.28, 8.9 - y))
            d = np.minimum(d, band)
        for c in (-39.0, -13.0, 13.0, 39.0):  # piers with a pointed foot against the water
            foot = np.maximum(np.abs(x - c) + np.maximum(np.abs(z) - 3.6, 0) * 0.85 - 3.35, np.maximum(np.abs(z) - 7.6, y - 9.5 + 0.8 * np.maximum(np.abs(z) - 4, 0)))
            d = np.minimum(d, foot + front * 0.8)
        d = np.minimum(d, np.maximum(np.maximum(np.abs(np.abs(z) - 3.95) - 0.62, np.maximum(y - 23.5, 21.9 - y)), np.abs(x) - 42.2))
        tooth = np.mod(x / 3.0 + 0.5, 1) - 0.5
        rail = np.maximum(np.maximum(np.abs(np.abs(z) - 3.75) - 0.38, y - 25.0 + 0.7 * (np.abs(tooth) > 0.36)), np.maximum(23 - y, np.abs(x) - 42))
        rail = np.maximum(rail, 0.5 - np.abs(noise('soft', p * [1, 0, 0] + [0, 7, 0], 8, 9)) * 2.2 + 0.25)
        d = np.minimum(d, rail)
        # the gap where the last arch came down, and bites along the top
        torn = np.maximum(np.maximum(17.5 + 0.10 * (y - 10) - q[:, 0], q[:, 0] - 36.5 + 0.22 * (y - 12)), 7.2 - y) + 1.5 * noise('facet', p, 3.4, 6) + 0.6 * noise('fbm', p, 2.2, 7)
        d = np.maximum(d, -torn)
        bite = 0.9 * step(0.7, 2.0, noise('fbm', p, 5.5, 11)) + 0.10 * noise('facet', p, 1.8, 12)
        d = rubble(p, d + bite, 8, 34, lambda r: [r.uniform(15, 38), r.uniform(0.1, 1.5), r.normal(0, 3.4)], (0.5, 1.5))
        return np.maximum(d, -y - 3)

    levels, hi = shape(field, [-43.5, -3.2, -9], [43.5, 26, 9], 0.20, chisel(0.9, 0.05, 14), [22000, 5200, 1100])
    uvs = arrange(levels, (0, 0, 1, 1))
    paint('viaduct', [(levels, hi, uvs)], 2048, 2048, stone_look(12, 0.36, 21), 0.5, 5)
    solids = [block((c, 8.5, 0), (3.2, 10.5, 4.4)) for c in (-39, -13, 13)] + [block((39, 5.5, 0), (3.2, 7, 4.4)), block((-14.5, 21.4, 0), (28, 2.2, 4.2)), block((15.2, 21.4, 0), (2.6, 2.0, 4.2)), block((40.2, 16, 0), (2.0, 7, 4.2))]
    for c in (-26, 0):
        solids += [block((c + s * 8.6, 17.2, 0), (2.0, 2.4, 4.2)) for s in (-1, 1)]
    finish('viaduct', levels, uvs, 'viaduct', solids)


# ---------------------------------------------------------------- watchtower and gate
def watch():
    windows = [(0.4, 9.5), (2.5, 14.5), (4.6, 19.5), (0.9, 23.5), (3.3, 7.6), (5.6, 13.2)]

    def tower_field(p):
        x, y, z = p.T
        r, a = np.hypot(x, z), np.arctan2(z, x)
        body = 5.6 - 1.25 * step(0, 27, y) + 1.3 * np.exp(-np.maximum(y, 0) / 1.8) + 0.9 * step(25.0, 27.2, y)
        relief, _ = masonry(a * 5.0, y, 1.5, 0.72, 6, 0.10)
        top = 31.5 - 6.5 * step(-0.4, 0.9, np.cos(a - 2.2)) + 1.0 * noise('facet', p, 2.0, 5)
        d = np.maximum(r - body + relief, y - top)
        merlon = np.abs(np.mod(a * 8 / (2 * np.pi), 1) - 0.5) > 0.27
        d = np.maximum(d, np.where(merlon, y - 29.4, -9))
        d = np.maximum(d, -np.maximum(r - body + 1.35, 24.8 - y))  # hollow at the top
        for low in (6.2, 17.2, 24.9):  # string courses
            d = np.minimum(d, np.maximum(np.hypot(np.maximum(r - body - 0.05, 0), y - low) - 0.36, np.where(y > top, 9, -9)))
        for t, h in windows:  # pointed slots
            off = np.angle(np.exp(1j * (a - t))) * body
            up = y - h
            slot = np.maximum(np.abs(off) - 0.62 + 0.42 * np.maximum(up - 0.6, 0), np.maximum(np.abs(up) - 1.5, body - 1.0 - r))
            frame = np.maximum(np.maximum(np.abs(off) - 1.0 + 0.40 * np.maximum(up - 0.7, 0), np.abs(up) - 2.0), np.maximum(r - body - 0.22, body - 0.8 - r))
            d = np.maximum(np.minimum(d, frame), -slot)
        # a stair that winds up outside, half of it gone
        climb = (a + np.pi) / (2 * np.pi) * 14.0
        for turn in (0, 1):
            h = climb + turn * 14.0
            k = np.floor(h / 0.62)
            stair = np.maximum(np.maximum(r - body - 1.75, body - 0.5 - r), np.maximum(y - k * 0.62 - 0.62, k * 0.62 - 0.55 - y))
            gone = step(0.35, 0.6, noise('soft', np.stack([h, 0 * h, 0 * h], 1), 5, 4)) if turn == 0 else step(17.5, 18.5, h)
            d = np.minimum(d, stair + 3 * gone)
        door = np.maximum(np.maximum(np.abs(np.angle(np.exp(1j * (a + 1.2)))) * body - 1.15, y - 3.6 + 0.5 * np.abs(np.angle(np.exp(1j * (a + 1.2)))) * body), body - 1.6 - r)
        d = np.maximum(d, -door)
        d = d + 0.4 * step(0.8, 2.0, noise('fbm', p, 3.0, 8)) + 0.05 * noise('facet', p, 1.1, 9)
        d = rubble(p, d, 4, 22, lambda g: [6.5 * np.cos(2.2 + g.normal(0, 0.7)) * g.uniform(0.9, 1.5), 0.2, 6.5 * np.sin(2.2 + g.normal(0, 0.7)) * g.uniform(0.9, 1.5)], (0.35, 0.95))
        return np.maximum(d, -y - 2)

    def gate_field(p):
        x, y, z = p.T
        relief, _ = masonry(x, y, 1.8, 0.85, 7, 0.10)
        end, _ = masonry(z, y, 1.5, 0.85, 8, 0.10)
        s = np.abs(x)
        batter = 0.030 * np.maximum(20 - y, 0)
        pier = np.maximum(np.maximum(np.abs(s - 9.0) - 2.6 - batter + end, np.abs(z) - 2.3 - batter + relief), y - 22)
        # two arcs that meet in a point
        inner, outer = np.hypot(s + 5.5, np.maximum(y - 11, 0)) - 11.9, np.hypot(s + 5.5, np.maximum(y - 11, 0)) - 15.2
        joint = np.abs(np.mod(np.arctan2(np.maximum(y - 11, 0), s + 5.5) * 9, 1) - 0.5) > 0.45
        arch = np.maximum(np.maximum(-inner + 0.10 * joint, outer), np.maximum(np.abs(z) - 1.9, 11 - y))
        gable = np.maximum(np.maximum(-outer + 0.2, y - 29.5 + 1.15 * s), np.maximum(np.abs(z) - 1.35 + relief, 15 - y))
        cap = np.maximum(np.maximum(np.abs(y - 22.6) - 0.65, np.abs(s - 9.0) - 3.3), np.abs(z) - 3.0)
        spike = np.maximum(np.abs(s - 9.0) + np.abs(z) - 2.4 + 0.42 * (y - 23.2), 23.2 - y)
        niche = np.maximum(np.maximum(np.abs(s - 9.0) - 1.05, np.abs(y - 9.5) - 2.6 + 0.6 * np.abs(s - 9.0)), 1.75 - np.abs(z))
        d = np.minimum(np.minimum(np.maximum(pier, -niche), arch), np.minimum(np.minimum(gable, cap), spike))
        base = np.maximum(np.maximum(np.abs(s - 9.0) - 3.9, np.abs(z) - 3.6), y - 1.3)
        d = np.minimum(d, base)
        torn = 0.75 * (x - 4.2) + (y - 21.5) + 2.2 * noise('facet', p, 3.2, 3) + 0.8 * noise('fbm', p, 2.0, 4)
        d = np.maximum(d, np.where(x > 0, torn, -9))
        d = d + 0.5 * step(0.8, 2.0, noise('fbm', p, 3.2, 12)) + 0.06 * noise('facet', p, 1.1, 13)
        d = rubble(p, d, 5, 18, lambda g: [g.uniform(3, 15), 0.3, g.normal(0, 3.6)], (0.4, 1.3))
        return np.maximum(d, -y - 2)

    jobs = []
    for field, low, high, cell, counts, half in ((tower_field, [-10.5, -2.1, -10.5], [10.5, 33.5, 10.5], 0.125, [15000, 3600, 760], (0, 0, 0.5, 1)), (gate_field, [-17, -2.1, -6.5], [17, 30.5, 6.5], 0.135, [12000, 3000, 640], (0.5, 0, 1, 1))):
        levels, hi = shape(field, low, high, cell, chisel(0.6, 0.032, 17), counts)
        jobs.append((levels, hi, arrange(levels, half)))
    paint('watch', jobs, 2048, 2048, stone_look(8, 0.30, 31), 0.35, 3)
    glow = []
    for t, h in windows:
        out, body = np.array([np.cos(t), 0, np.sin(t)]), 5.6 - 1.25 * float(step(0, 27, np.array([h]))[0])
        glow.append(pane(out * (body - 0.72) + [0, h, 0], np.array([np.sin(t), 0, -np.cos(t)]), (0, 1, 0), 0.62, 1.45))
    lamps('watchtower', jobs[0][0], jobs[0][2], 'watch', [pill((0, 1, 0), (0, 22, 0), 5.7), pill((0, 22, 0), (-0.4, 25.5, -0.5), 5.0), ball((1.6, 28.2, -2.4), 2.6)], glow)
    finish('gate', jobs[1][0], jobs[1][2], 'watch', [block((-9, 11.5, 0), (3.0, 12, 2.7)), block((9, 8.5, 0), (3.0, 9, 2.7)), pill((-9, 24, 0), (-9, 27.5, 0), 0.9), pill((-5.6, 20.5, 0), (-1.6, 24.2, 0), 2.6), pill((-1.6, 24.2, 0), (1.2, 24.4, 0), 2.5)])


# ---------------------------------------------------------------- stone keepers
def hood(p, at, size, tilt):
    """A pointed cowl with a smooth, sleeping mask in its shadow."""
    q = (p - np.asarray(at, F)) @ tilt / size
    x, y, z = q.T
    shell = ellipsoid(q, (0, 0, 0), (1.0, 1.25, 1.12))
    shell = smin(shell, capsule(q, (0, 0.75, 0.25), (0, 1.55, 0.75), 0.55, 0.12), 0.35)
    shell = smin(shell, capsule(q, (0, -0.7, 0.15), (0, -1.5, 0.2), 0.95, 1.35), 0.4)
    shell = shell + 0.035 * np.cos(np.arctan2(x, y + 0.4) * 14) * step(-0.4, 0.6, z + 0.6)
    opening = ellipsoid(q, (0, -0.12, -1.05), (0.66, 0.92, 0.95))
    shell = smax(shell, -opening, 0.10)
    face = ellipsoid(q, (0, -0.10, -0.42), (0.56, 0.80, 0.42))
    face = smin(face, capsule(q, (0, 0.10, -0.80), (0, -0.20, -0.96), 0.055, 0.10), 0.10)
    for s in (-1, 1):
        face = smin(face, capsule(q, (s * 0.12, 0.17, -0.80), (s * 0.40, 0.13, -0.70), 0.05, 0.04), 0.06)
        face = smax(face, -ellipsoid(q, (s * 0.25, 0.02, -0.92), (0.15, 0.07, 0.12)), 0.05)
        face = smin(face, ellipsoid(q, (s * 0.25, 0.0, -0.76), (0.13, 0.05, 0.06)), 0.03)
    face = smin(face, ellipsoid(q, (0, -0.43, -0.82), (0.16, 0.045, 0.07)), 0.05)
    return np.minimum(shell, face) * size


def keepers():
    def keeper_field(p):
        x, y, z = p.T
        a = np.arctan2(z, x)
        plinth = np.maximum(np.maximum(np.abs(x), np.abs(z)) - 5.0 + masonry(np.where(np.abs(x) > np.abs(z), z, x), y, 2.2, 1.1, 5, 0.10)[0], y - 3.4)
        plinth = np.minimum(plinth, np.maximum(np.maximum(np.abs(x), np.abs(z)) - 5.5, np.abs(y - 3.8) - 0.45))
        plinth = np.minimum(plinth, np.maximum(np.maximum(np.abs(x), np.abs(z)) - 5.8, y - 0.9))
        k = np.clip((y - 4.2) / 18.5, 0, 1)
        fold = np.cos(a * 11 + 0.9 * np.sin(y * 0.22) + noise('soft', p * [0.4, 0.15, 0.4], 4, 3) * 1.1)
        wide = 4.35 - 1.55 * k ** 0.8 + 0.25 * np.exp(-((k - 0.92) / 0.12) ** 2)
        robe = (np.hypot(x, z * 1.18) - wide - (0.42 * (1 - k) + 0.10) * fold) * 0.8
        robe = np.maximum(robe, np.maximum(4.1 - y, y - 23.4))
        d = smin(robe, ellipsoid(p, (0, 21.6, 0.3), (4.1, 2.5, 2.7)), 1.5)
        d = smin(d, hood(p, (0, 26.0, -0.4), 2.35, rotation((1, 0, 0), -0.16)), 0.7)
        for s in (-1, 1):  # sleeves that hang from the wrists, and the hands around the bowl
            elbow, wrist = (s * 4.2, 16.6, -1.6), (s * 1.75, 16.4, -5.2)
            d = smin(d, capsule(p, (s * 3.3, 21.6, 0), elbow, 1.35, 1.25), 0.8)
            sleeve = smin(capsule(p, elbow, wrist, 1.20, 1.15), capsule(p, (s * 3.0, 14.6, -3.5), (s * 2.2, 12.9, -4.6), 1.15, 0.45), 1.2)
            d = smin(d, sleeve + 0.10 * np.cos((x * 0.7 + y) * 4.2), 0.45)
            for f in range(4):
                d = smin(d, capsule(p, (s * 1.65, 16.5 - 0.1 * f, -5.6 - 0.25 * f), (s * (0.65 - 0.12 * f), 15.9 - 0.12 * f, -6.6 - 0.32 * f), 0.30, 0.20), 0.12)
        bowl = np.maximum(ellipsoid(p, (0, 17.5, -6.6), (2.25, 1.75, 2.25)), y - 17.6)
        bowl = np.maximum(bowl, -ellipsoid(p, (0, 17.9, -6.6), (1.9, 1.35, 1.9)))
        bowl = np.minimum(bowl, np.hypot(np.hypot(x, z + 6.6) - 2.15, y - 17.55) - 0.22)
        d = np.minimum(np.minimum(d, bowl), plinth)
        d = np.maximum(d, -(slab(p, (4.6, 22.6, 1.8), rotation((0.4, 1, 0.3), 0.7), (1.6, 1.8, 1.8)) + 0.5 * noise('facet', p, 1.6, 7)))
        d = d + 0.32 * step(0.9, 2.1, noise('fbm', p, 2.6, 4)) + 0.04 * noise('facet', p, 1.0, 5)
        d = rubble(p, d, 6, 10, lambda g: [g.uniform(4, 8), 0.2, g.uniform(-3, 6)], (0.3, 0.9))
        return np.maximum(d, -y - 2)

    def head_field(p):
        d = hood(p, (0, 3.6, 0), 4.0, rotation((0.25, 0.1, 1), 1.12) @ rotation((1, 0, 0), 0.5))
        broken = p @ unit(np.array([0.82, -0.42, 0.25], F)) - 5.2 + 0.7 * noise('facet', p, 2.4, 3)
        d = np.maximum(d, broken) + 0.25 * step(0.9, 2.1, noise('fbm', p, 2.4, 8)) + 0.04 * noise('facet', p, 1.0, 9)
        d = rubble(p, d, 3, 9, lambda g: [g.uniform(2, 9), 0.1, g.normal(0, 4)], (0.4, 1.0))
        return np.maximum(d, -p[:, 1] - 1.6)

    def paving_field(p):
        x, y, z = p.T
        d, rng = np.full(len(p), 99, F), np.random.default_rng(12)
        for i in range(7):
            for j in range(7):
                c = np.array([(i - 3) * 2.25 + 0.8 * (j % 2) + rng.normal(0, 0.14), 0, (j - 3) * 2.05 + rng.normal(0, 0.14)])
                if np.hypot(c[0], c[2]) > 8.2 * rng.uniform(0.72, 1.05):
                    continue
                m = rotation((0, 1, 0), rng.normal(0, 0.06)) @ rotation(rng.normal(0, 1, 3) * [1, 0, 1] + [0.01, 0, 0], rng.normal(0, 0.05))
                near = np.hypot(x - c[0], z - c[2]) < 2.6
                if near.any():
                    c[1] = rng.uniform(-0.14, 0.05)
                    s = slab(p[near], c, m, (1.05 * rng.uniform(0.85, 1.02), 0.32, 0.95 * rng.uniform(0.85, 1.02)))
                    d[near] = np.minimum(d[near], s)
        return np.maximum(d + 0.05 * noise('facet', p, 1.1, 2) + 0.18 * step(0.9, 2.0, noise('fbm', p, 1.6, 3)), -y - 0.4)

    jobs = []
    for field, low, high, cell, detail, counts, part in (
            (keeper_field, [-9.5, -2.1, -10], [9.5, 31.5, 7.8], 0.115, chisel(0.7, 0.022, 9), [15000, 3600, 760], (0, 0, 0.62, 1)),
            (head_field, [-8.5, -1.8, -9], [10.5, 10.5, 9], 0.10, chisel(0.7, 0.022, 10), [8000, 2000, 420], (0.62, 0, 1, 0.55)),
            (paving_field, [-9.8, -0.5, -9.2], [9.8, 0.7, 9.2], 0.075, chisel(0.5, 0.018, 11), [3600, 900, 200], (0.62, 0.55, 1, 1))):
        levels, hi = shape(field, low, high, cell, detail, counts)
        jobs.append((levels, hi, arrange(levels, part)))
    paint('keeper', jobs, 2048, 2048, stone_look(8, 0.34, 41), 0.35, 3)
    a = np.linspace(0, 2 * np.pi, 13)[:-1]
    disc = np.concatenate([[[0, 17.55, -6.6]], np.stack([1.75 * np.cos(a), 17.30 + 0.10 * np.cos(a * 5), -6.6 + 1.75 * np.sin(a)], 1)])
    coals = Part('lamp', disc, [[0, 1 + (k + 1) % 12, 1 + k] for k in range(12)], np.tile([0.0, 1, 0], (13, 1)))
    lamps('keeper', jobs[0][0], jobs[0][2], 'keeper', [block((0, 1.9, 0), (5.2, 2.4, 5.2)), pill((0, 6, 0), (0, 19, 0), 3.7), pill((-2.2, 21.2, 0.2), (2.2, 21.2, 0.2), 2.4), ball((0, 25.8, -0.3), 2.8), ball((0, 28.6, 1.0), 1.0), pill((-3.0, 16.4, -3), (3.0, 16.4, -3), 1.6), ball((0, 16.9, -6.4), 2.3)], [coals])
    finish('keeper_head', jobs[1][0], jobs[1][2], 'keeper', fit_balls(*jobs[1][0][0], 6))
    finish('paving', jobs[2][0], jobs[2][2], 'keeper', [])


# ---------------------------------------------------------------- terraces
def terrace():
    """Three retaining walls with a stair between them; the slope is behind, at +Z."""
    def field(p):
        x, y, z = p.T
        d = np.full(len(p), 99, F)
        for k in range(3):
            front, top, half = -9.0 + 6.0 * k, 3.6 * (k + 1), 24.0 - 2.2 * k
            relief, _ = masonry(x, y, 2.4, 0.9, 3 + k, 0.12)
            end, _ = masonry(z, y, 2.0, 0.9, 8 + k, 0.12)
            lean = 0.07 * (top - y)
            butt = np.maximum(np.abs(np.mod(x / 6.4 + 0.5, 1) - 0.5) * 6.4 - 0.75, front - 0.75 - lean - z)
            face = np.minimum(front - lean - z + relief, butt)
            crumble = 1.7 * step(0.2, 1.4, noise('soft', p * [1, 0, 0.3] + [0, 9 * k, 0], 9, 5)) + 0.35 * noise('facet', p, 2.2, 6)
            tier = np.maximum(np.maximum(face, np.abs(x) - half + end), y - top + crumble * step(0.3, 0.6, np.abs(x) / half))
            d = np.minimum(d, tier)
            lip = np.maximum(np.maximum(np.abs(y - top - 0.05) - 0.24, np.abs(z - front + 0.05) - 0.65), np.abs(x) - half - 0.2)
            d = np.minimum(d, np.maximum(lip, 3.2 * noise('soft', p * [1, 0, 0] + [0, 5 * k, 3], 6, 8) - 0.8))
        rise, run = 0.60, 1.0
        n = np.clip(np.floor((z + 14.2) / run), 0, 17)
        joint, r = bricks(x + n * 0.9, 0 * y + 0.3, 2.3, 0.62, 3, 0.02)
        stair = np.maximum(np.maximum(y - (n + 1) * rise + 0.08 * (r - 0.4), np.abs(x) - 4.4), -14.4 - z) + 0.08 * (1 - step(0, 0.07, joint))
        cheek = np.maximum(np.abs(np.abs(x) - 5.1) - 0.75, np.maximum(y - np.clip((z + 14.2) * rise + 1.5, 1.6, 12.2), -14.9 - z))
        d = np.minimum(np.maximum(d, 4.5 - np.abs(x)), np.minimum(stair, cheek + masonry(z, y, 1.8, 0.9, 9, 0.08)[0]))
        for s in (-1, 1):  # posts at the foot of the stair
            q = np.maximum(np.abs(x - s * 5.1), np.abs(z + 15.2))
            d = np.minimum(d, np.minimum(np.maximum(q - 0.95, y - 3.4), np.maximum(q - 1.2, np.abs(y - 3.6) - 0.28)))
            d = np.minimum(d, ellipsoid(p, (s * 5.1, 4.6, -15.2), (0.8, 0.95, 0.8)))
        d = d + 0.45 * step(0.8, 2.0, noise('fbm', p, 3.4, 12)) + 0.07 * noise('facet', p, 1.4, 13)
        d = rubble(p, d, 7, 26, lambda g: [g.uniform(-22, 22), 0.3, g.uniform(-15.5, -10)], (0.35, 1.1))
        return np.maximum(np.maximum(d, z - 10.5), -y - 2.5)

    levels, hi = shape(field, [-26, -2.6, -18], [26, 13.5, 11], 0.17, chisel(0.8, 0.04, 19), [17000, 4200, 880])
    uvs = arrange(levels, (0, 0, 1, 1))
    paint('terrace', [(levels, hi, uvs)], 2048, 2048, stone_look(10, 0.40, 51), 0.4, 4)
    solids = [block((s * (4.9 + (24 - 2.2 * k - 4.9) / 2), 1.7 * (k + 1), 0.8 + 3 * k), ((24 - 2.2 * k - 4.9) / 2, 1.8 * (k + 1), 9.6 - 3 * k)) for k in range(3) for s in (-1, 1)]
    solids += [block((0, 0.62 * (3 * k + 1.8), -1.8 + 1.5 * k), (5.6, 0.62 * (3 * k + 1.8), 12.2 - 1.5 * k)) for k in range(6)]
    finish('terrace', levels, uvs, 'terrace', solids)


# ---------------------------------------------------------------- timber and cloth
def shade(levels, reach=3.0):
    """Occlusion for parts that have no baked texture of their own."""
    for parts in levels:
        v = np.concatenate([p.v for p in parts])
        t = np.concatenate([p.t + o for p, o in zip(parts, np.cumsum([0] + [len(p.v) for p in parts]))])
        ao, k = vertex_occlusion(v, t, reach), 0
        for p in parts:
            p.col[:, 2] = np.clip(0.10 + 0.95 * ao[k:k + len(p.v)], 0, 1) if p.material == 'ship' else np.clip(0.5 + 0.5 * ao[k:k + len(p.v)], 0, 1)
            k += len(p.v)
    return levels


def sheet(corners, rows, cols, belly, seed, box_=(0.06, 0.06, 0.94, 0.86), sway=None):
    """Cloth between four corners (top left, top right, bottom right, bottom left) that sags by belly (xyz)."""
    tl, tr, br, bl = (np.asarray(c, float) for c in corners)
    u, v = np.meshgrid(np.linspace(0, 1, cols + 1), np.linspace(0, 1, rows + 1))
    p = (tl * (1 - u[..., None]) + tr * u[..., None]) * (1 - v[..., None]) + (bl * (1 - u[..., None]) + br * u[..., None]) * v[..., None]
    w = np.sin(u * np.pi) * np.sin(np.clip(v * 1.15, 0, 1) * np.pi)
    p = p + np.asarray(belly, float) * w[..., None] + np.asarray(belly, float) * (0.35 * np.sin(u * 9 + seed) * v)[..., None]
    i, j = np.meshgrid(np.arange(rows), np.arange(cols), indexing='ij')
    q = (i * (cols + 1) + j).ravel()
    t = np.concatenate([np.stack([q, q + cols + 1, q + 1], 1), np.stack([q + 1, q + cols + 1, q + cols + 2], 1)])
    uv = np.stack([box_[0] + (box_[2] - box_[0]) * u, box_[1] + (box_[3] - box_[1]) * v], -1).reshape(-1, 2)
    flat = p.reshape(-1, 3)
    col = np.stack([np.zeros(len(flat)) if sway is None else (sway * v ** 1.3).ravel(), np.full(len(flat), 0.5), np.ones(len(flat))], 1)
    return Part('sail', flat, t, normals(flat.astype(F), t), uv, col=col)


def barrel(at, turn, detail):
    y = np.linspace(-0.62, 0.62, 7 if detail == 0 else 3)
    path = np.stack([0 * y, y, 0 * y], 1) @ np.asarray(turn).T + at
    return [spar(path, 0.34 + 0.12 * np.cos(y / 0.62 * 1.35), (12, 7, 5)[detail], True), spar(path[::-1][-2:], [0.36, 0.37], (12, 7, 5)[detail], True)]


def timber():
    def ribs(level):
        """The bare skeleton of another ship, sunk to its bilge in the sand."""
        rng, parts = np.random.default_rng(3), []
        steps = (9, 6, 3)[level]
        parts.append(spar([[0, 0.3 + 2.4 * max(0, abs(z) - 9) ** 1.5 / 14, z] for z in np.linspace(-15.5, 14.5, (12, 8, 5)[level])], np.full((12, 8, 5)[level], 0.42), (7, 5, 4)[level], True))
        for k, u in enumerate(np.linspace(0.08, 0.94, 15)):
            for s in (-1, 1):
                reach = np.clip(1.02 - 0.7 * rng.random() ** 2.4 - (0.45 if s > 0 and 5 < k < 10 else 0), 0.25, 1)
                line = skin(np.full(steps, u), np.linspace(0.02, reach, steps)) * [s, 1, 1] - [0, 0.6, 0]
                parts.append(spar(line, np.linspace(0.30, 0.17, steps), (6, 4, 3)[level], True))
        for s in (-1, 1):
            for k, h in enumerate((0.22, 0.33, 0.44, 0.60, 0.74, 0.90)):
                a = rng.uniform(0.06, 0.45)
                b = min(0.95, a + rng.uniform(0.16, 0.44))
                n = (7, 4, 2)[level]
                u = np.linspace(a, b, n)
                low, high = skin(u, h, -0.16) * [s, 1, 1] - [0, 0.6, 0], skin(u, h + 0.055, -0.16) * [s, 1, 1] - [0, 0.6, 0]
                parts.append(plank((low, high), np.array([s, 0, 0.0]), 0.12, 0.066 * k, (rng.random(), 0)))
        parts.append(spar([[-2.5, 0.5, 3], [0.6, 6.2, 2.0], [3.9, 11.6, 1.2]], [0.36, 0.32, 0.22], (8, 5, 4)[level], True))
        parts.append(spar([[0.2, 9.2, -2.6], [2.9, 9.9, 1.4], [5.4, 10.6, 5.2]], [0.12, 0.17, 0.10], (6, 4, 3)[level], True))
        parts.append(sheet([[0.6, 9.4, -2.2], [5.0, 10.4, 4.6], [5.6, 5.0, 4.4], [1.6, 4.2, -1.0]], (8, 4, 2)[level], (8, 4, 2)[level], [-0.7, -0.3, 0.6], 2))
        return parts

    levels = shade([ribs(k) for k in range(3)])
    solids = [pill((0, 0.3, -14), (0, 0.3, 13.5), 0.7)]
    for u in (0.2, 0.36, 0.5, 0.66, 0.82):
        for s in (-1, 1):
            a, b = skin(u, 0.35) * [s, 1, 1] - [0, 0.6, 0], skin(u, 0.9 if u != 0.5 else 0.6) * [s, 1, 1] - [0, 0.6, 0]
            solids.append(pill(a, b, 0.55))
    export('ribs', levels, WOOD, solids + [pill((-2.5, 0.5, 3), (3.9, 11.6, 1.2), 0.5)])

    def flotsam(level):
        """Cargo and broken timber thrown up by the sea."""
        rng, parts = np.random.default_rng(5), []
        for k in range(5):
            a = k * 2.1
            lying = rotation((1, 0, 0), 1.57) if k % 2 else rotation((1, 0, 0.4), 0.12)
            parts += barrel(np.array([2.2 * np.cos(a) + 1.2, 0.36 if k % 2 else 0.6, 2.0 * np.sin(a)]), rotation((0, 1, 0), a) @ lying, level)
        for k in range(4):
            h = rng.uniform(0.38, 0.72)
            parts.append(box((-2.4 + 1.3 * (k % 2) + rng.normal(0, 0.2), h * 0.9 + (1.15 if k == 3 else 0), -1.2 + 1.5 * (k // 2)), (h, h, h * 1.1), rotation((0.1, 1, 0.05), rng.uniform(-0.5, 0.5))))
        for k in range(9 if level < 2 else 5):
            a = rng.uniform(0, 3.14)
            parts.append(box((rng.uniform(-4, 4), 0.12 + 0.04 * k, rng.uniform(-3, 3)), (rng.uniform(1.0, 2.6), 0.05, 0.16), rotation((0, 1, 0), a) @ rotation((0, 0, 1), rng.normal(0.05, 0.12))))
        parts.append(spar([[-4.8, 0.2, 2.6], [0, 0.75, 1.2], [4.6, 1.7, -0.6]], [0.27, 0.25, 0.17], (8, 5, 4)[level], True))
        parts.append(sheet([[-1.6, 1.2, 1.2], [2.6, 1.6, 0.0], [3.0, 0.08, 2.6], [-1.0, 0.08, 3.4]], (6, 3, 1)[level], (6, 3, 1)[level], [0, -0.15, 0.2], 4))
        return parts

    export('flotsam', shade([flotsam(k) for k in range(3)], 2), WOOD, [pill((-4.6, 0.3, 2.6), (4.4, 1.4, -0.6), 0.4), block((-1.8, 0.7, -0.4), (1.5, 0.8, 1.6)), ball((1.4, 0.5, 0), 1.6)])

    def camp(level):
        """A traveller's tent under a pole for a lantern, with a bench, crates and a rack."""
        rng, parts = np.random.default_rng(9), []
        n, m = (8, 5, 4)[level], (7, 4, 2)[level]
        for z in (-2.6, 2.6):
            for s in (-1, 1):
                parts.append(spar([[s * 2.5, -0.1, z], [s * -0.35, 3.95, z]], [0.08, 0.06], n, True))
        parts.append(spar([[0, 3.6, -3.5], [0, 3.55, 0], [0, 3.6, 3.4]], [0.07, 0.08, 0.07], n))
        parts.append(sheet([[0, 3.68, -3.2], [0, 3.68, 3.2], [2.9, 0.12, 3.0], [2.9, 0.12, -3.0]], m, m, [-0.35, -0.25, 0], 1))
        parts.append(sheet([[0, 3.68, 3.2], [0, 3.68, -3.2], [-2.9, 0.9, -3.0], [-2.9, 0.12, 3.0]], m, m, [0.35, -0.25, 0], 2))
        parts.append(spar([[3.6, -0.3, -4.4], [3.7, 4.0, -4.5], [3.75, 4.7, -4.9], [3.8, 4.75, -5.7]], [0.11, 0.09, 0.07, 0.05], n, True))
        for k in range(3):
            h = rng.uniform(0.32, 0.5)
            parts.append(box((-3.9 + 0.95 * k, h, -3.9 + 0.3 * k), (h, h, h), rotation((0, 1, 0), k * 0.5)))
        parts += barrel(np.array([-4.3, 0.6, -2.4]), np.eye(3), level)
        parts.append(spar([[1.6, 0.35, -6.8], [4.6, 0.38, -7.6]], [0.26, 0.24], n, True))
        for a in np.arange(5) * 1.257:
            parts.append(spar([[0.55 * np.cos(a), 0.05, -5.6 + 0.55 * np.sin(a)], [0.06 * np.cos(a), 0.75, -5.6 + 0.06 * np.sin(a)]], [0.07, 0.045], max(3, n // 2), True))
        return parts

    export('camp', shade([camp(k) for k in range(3)], 2), WOOD, [pill((0, 1.0, -2.4), (0, 1.0, 2.4), 1.7), pill((0, 3.0, -2.8), (0, 3.0, 2.8), 0.6), pill((3.6, 0, -4.4), (3.7, 4.4, -4.6), 0.2)])

    def banner(level):
        """A tall standard with a torn cloth."""
        n = (8, 5, 3)[level]
        parts = [spar([[0, -0.6, 0], [0.05, 6, 0], [0, 13.6, 0]], [0.20, 0.16, 0.10], n, True), spar([[-0.5, 12.6, 0], [3.4, 12.9, 0]], [0.09, 0.07], n, True)]
        parts.append(spar([[0, 13.6, 0], [0, 14.0, 0], [0, 14.9, 0]], [0.10, 0.24, 0.01], n))
        for p in parts:
            p.col[:, 2] = 0.9
        cols, rows = (6, 3, 1)[level], (14, 6, 2)[level]
        parts.append(sheet([[0.25, 12.6, 0], [3.2, 12.8, 0], [3.0, 5.0, 0.2], [0.35, 4.6, 0.1]], rows, cols, [0, 0, 0.5], 3, (0.08, 0.04, 0.92, 0.86), sway=2.4))
        parts[-1].col[:, 1] = 0.5
        parts[-1].col[:, 0] = np.clip(parts[-1].col[:, 0] / 2.4, 0, 1)
        return parts

    export('banner', [banner(k) for k in range(3)], WOOD, [pill((0, 0, 0), (0, 13.5, 0), 0.25)], plant=True)


# ---------------------------------------------------------------- roots of the great tree
def roots():
    def grow(plan, level, seed):
        rng, parts = np.random.default_rng(seed), []
        sides, count = (13, 8, 5)[level], (26, 13, 7)[level]
        for knots, radii in plan:
            knots = np.asarray(knots, float)
            t = np.linspace(0, len(knots) - 1, count)
            path = np.stack([np.interp(t, np.arange(len(knots)), knots[:, c]) for c in range(3)], 1)
            for _ in range(3):
                path[1:-1] = (path[:-2] + 2 * path[1:-1] + path[2:]) / 4
            radius = np.interp(t, np.arange(len(knots)), radii)
            parts.append(tube('palebark', path, radius, sides, (7, 14), 0.24 if sides > 6 else 0.10, seed, light=np.float32(0.9)))
            for s in range((6, 3, 0)[level]):  # thinner roots that wind around the great one
                turn, lean = rng.uniform(0, 6.28), rng.choice([-1, 1]) * rng.uniform(1.6, 3.2)
                way, side, up = rail(path)
                a = turn + lean * np.linspace(0, 1, count)
                around = np.cos(a)[:, None] * side + np.sin(a)[:, None] * up
                parts.append(tube('palebark', path + around * (radius * 0.93)[:, None], radius * rng.uniform(0.14, 0.34) + 0.05, max(4, sides // 2), (3, 8), 0, seed + s, light=np.float32(0.8)))
            for k in range((7, 4, 0)[level]):  # rootlets that hang down
                at = path[int(rng.uniform(0.2, 0.8) * count)]
                if at[1] < 6:
                    continue
                fall = at[1] * rng.uniform(0.25, 0.7)
                q = np.linspace(0, 1, 5)[:, None]
                parts.append(tube('palebark', at + np.array([rng.normal(0, 2.5), 0, rng.normal(0, 2.5)]) * q ** 0.7 - np.array([0, fall, 0]) * q, np.linspace(0.42, 0.05, 5), 4, (2, 6), 0, light=np.float32(0.75)))
        return parts

    def shapes(plan):
        out = []
        for knots, radii in plan:
            knots = np.asarray(knots, float)
            t = np.linspace(0, len(knots) - 1, 9)
            path = np.stack([np.interp(t, np.arange(len(knots)), knots[:, c]) for c in range(3)], 1)
            path[1:-1] = (path[:-2] + 4 * path[1:-1] + path[2:]) / 6
            r = np.interp(t, np.arange(len(knots)), radii)
            out += [pill(path[k], path[k + 1], 0.96 * (r[k] + r[k + 1]) / 2) for k in range(8)]
        return out

    arch = [([[-34, -4, 3], [-27, 13, 2], [-13, 27, -1], [4, 30, -2], [19, 20, 1], [27, 5, 3], [31, -4, 4]], [4.4, 3.7, 3.1, 2.7, 2.4, 2.1, 1.8]),
            ([[-30, -3, -6], [-20, 8, -8], [-7, 13, -9], [6, 7, -10], [13, -3, -10]], [2.6, 2.2, 1.7, 1.4, 1.1])]
    coil = [([[-26, -3, -2], [-15, 3.5, 2], [-3, 1.8, 4], [8, 4.6, 0], [19, 1.2, -4], [29, -2, -3]], [3.0, 2.7, 2.3, 2.0, 1.5, 0.9]),
            ([[-14, -2, 9], [-5, 5.5, 5], [5, 6.0, -4], [12, -2, -11]], [1.7, 1.5, 1.3, 0.9]),
            ([[-8, -2, -10], [1, 2.8, -7], [12, 2.2, 5], [18, -2, 11]], [1.4, 1.2, 1.0, 0.7])]
    for name, plan, seed in (('root_arch', arch, 4), ('root_coil', coil, 6)):
        levels = shade([grow(plan, level, seed) for level in range(3)], 6)
        for parts in levels:
            for p in parts:
                p.col[:, 2] = np.clip(p.col[:, 2] * 1.1, 0, 1)
        export(name, levels, {'palebark': baked('palebark')}, shapes(plan))


if __name__ == '__main__':
    clear()
    for job in wanted(['viaduct', 'watch', 'keepers', 'terrace', 'timber', 'roots']):
        globals()[job]()
