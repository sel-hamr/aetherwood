"""Boulders, floating stones, cliffs, sky shards and the stalked island.
blender -b --python tools/blender/models_rock.py [-- boulders stones odd_stones cliff_1 cliff_2 cliff_3 shards stalk_island]
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_carve import *  # noqa: E402,F403


QUARTERS = [(0, 0, .5, .5), (.5, 0, 1, .5), (0, .5, .5, 1), (.5, .5, 1, 1)]


def boulders():
    jobs = []
    sizes = [(3.3, 2.3, 2.7), (2.7, 3.0, 2.5), (3.6, 1.9, 2.9), (2.6, 2.7, 3.0)]
    for k, size in enumerate(sizes):
        rng = np.random.default_rng(40 + k)
        extra = [(rng.uniform(-0.6, 0.6, 3) * size * [1, 0.5, 1], np.array(size) * rng.uniform(0.4, 0.8)) for _ in range(4)]
        state = [int(rng.integers(1 << 30)) for _ in range(5)]

        def field(p):
            q = warp(p, 4, 0.18, k)
            d = polytope(np.random.default_rng(state[0]), q, (0, 0, 0), size, 13, 0.03)
            for s, (c, r) in zip(state[1:], extra):
                d = smin(d, polytope(np.random.default_rng(s), q, c, r, 9, 0.03), 0.07)
            return d + fracture(p, 1.9, k + 3, 0.15) + ledges(p, 1.1, 0.10, k)

        def detail(p, n):
            return -fracture(p, 0.7, k + 8, 0.05) - 0.03 * ledges(p, 0.22, 1, k + 4) + grain(p, 0.5, 0.016, k)

        levels, hi = shape(field, [-4.6] * 3, [4.6] * 3, 0.055, detail, [6500, 1500, 280])
        v = levels[0][0]
        fit(levels, hi, (0, -np.quantile(v[:, 1], 0.16), 0), 6 / np.ptp(v, axis=0).max())
        jobs.append((levels, hi, arrange(levels, QUARTERS[k])))
    look = rock_look(Layer('rock_face_03', 3.0, **ROCK), Layer('mossy_rock', 2.6, grey=0.5, tint=(0.8, 0.8, 0.78)), Layer('aerial_grass_rock', 5, **MOSS), 5, 0.46)
    paint('boulders', jobs, 2048, 2048, look, 0.3, 2.5)
    for k, (levels, _, uvs) in enumerate(jobs):
        finish(f'boulder_{k + 1}', levels, uvs, 'boulders', fit_balls(*levels[0], 5))


def stones():
    jobs = []
    for k, size in enumerate([(0.75, 0.55, 0.6), (0.5, 0.75, 0.48), (0.75, 0.38, 0.62), (0.62, 0.6, 0.72)]):
        state = 80 + k

        def field(p):
            return polytope(np.random.default_rng(state), warp(p, 0.9, 0.05, k), (0, 0, 0), size, 15, 0.05) + fracture(p, 0.6, k + 1, 0.045)

        def detail(p, n):
            return -fracture(p, 0.22, k + 5, 0.02) + grain(p, 0.16, 0.005, k)

        levels, hi = shape(field, [-1.05] * 3, [1.05] * 3, 0.015, detail, [290, 110, 36])
        v = levels[0][0]
        fit(levels, hi, -(v.min(0) + v.max(0)) / 2, 1.5 / np.ptp(v, axis=0).max())
        jobs.append((levels, hi, arrange(levels, QUARTERS[k], 80)))
    look = rock_look(Layer('rock_face_03', 1.6, **ROCK), Layer('quarry_wall_02', 1.4, grey=0.5, tint=(1.3, 1.3, 1.3)), Layer('mossy_rock', 1.5, **MOSS), 1.4, 0.12)
    paint('stones', jobs, 1024, 1024, look, 0.1, 0.7)
    for k, (levels, _, uvs) in enumerate(jobs):
        finish(f'stone_{k + 1}', levels, uvs, 'stones', fit_balls(*levels[0], 1, 1.1))


def odd_stones():
    """Stones with a history: a splinter, a flat slab, three grown together, and a block that was once carved."""
    def splinter(p):
        q = warp(p, 0.8, 0.05, 3)
        return polytope(np.random.default_rng(91), q, (0, 0, 0), (0.30, 0.78, 0.24), 12, 0.04) + fracture(p, 0.5, 4, 0.05) + 0.03 * np.sin(p[:, 1] * 16)

    def flat(p):
        q = warp(p, 0.8, 0.05, 5)
        return polytope(np.random.default_rng(97), q, (0, 0, 0), (0.78, 0.17, 0.60), 11, 0.03) + ledges(p, 0.10, 0.07, 6) + fracture(p, 0.5, 6, 0.04)

    def grown(p):
        q = warp(p, 0.7, 0.05, 7)
        d = polytope(np.random.default_rng(101), q, (-0.22, 0.05, 0), (0.50, 0.46, 0.44), 12, 0.05)
        d = smin(d, polytope(np.random.default_rng(102), q, (0.36, -0.16, 0.12), (0.38, 0.32, 0.36), 11, 0.05), 0.05)
        d = smin(d, polytope(np.random.default_rng(103), q, (0.10, 0.36, -0.24), (0.26, 0.24, 0.24), 10, 0.05), 0.04)
        return d + fracture(p, 0.5, 8, 0.05)

    def carved(p):
        a = np.abs(p)
        d = np.maximum(np.maximum(a[:, 0] - 0.62, a[:, 1] - 0.40), a[:, 2] - 0.46)
        d = np.maximum(d, -np.maximum(0.045 - np.abs(np.abs(p[:, 1]) - 0.24), 0.40 - a[:, 2]))  # two bands along the face
        rosette = np.hypot(p[:, 0] - 0.05, p[:, 1])
        d = np.where((p[:, 2] < -0.3) & (rosette < 0.2), d + 0.03 * np.cos(np.arctan2(p[:, 1], p[:, 0] - 0.05) * 6), d)
        broken = p @ unit(np.array([0.8, 0.45, 0.35], F)) - 0.42 + 0.10 * noise('facet', p, 0.45, 5)
        return np.maximum(d, broken) + 0.03 * noise('facet', p, 0.3, 9) + 0.05 * step(0.9, 2, noise('fbm', p, 0.4, 3))

    jobs = []
    for k, field in enumerate((splinter, flat, grown, carved)):
        levels, hi = shape(field, [-1.05] * 3, [1.05] * 3, 0.015, lambda p, n: -fracture(p, 0.2, k + 5, 0.016) + grain(p, 0.16, 0.005, k), [290, 110, 36])
        v = levels[0][0]
        fit(levels, hi, -(v.min(0) + v.max(0)) / 2, 1.5 / np.ptp(v, axis=0).max())
        jobs.append((levels, hi, arrange(levels, QUARTERS[k], 80)))
    look = rock_look(Layer('rock_face_03', 1.6, **ROCK), Layer('worn_rock_natural_01', 1.4, grey=0.5), Layer('mossy_rock', 1.5, **MOSS), 1.4, 0.30, warm=np.array([1.3, 1.02, 0.75], F), seed=8)
    paint('oddstones', jobs, 1024, 1024, look, 0.1, 0.7)
    for k, (levels, _, uvs) in enumerate(jobs):
        finish(f'stone_{k + 5}', levels, uvs, 'oddstones', fit_balls(*levels[0], 3 if k == 0 else 1, 1.1))


CLIFFS = {
    'cliff_1': dict(seed=3, half=(23, 12), lean=0.10, joint=(7, 17, 7), bed=5.5),
    'cliff_2': dict(seed=5, half=(17, 15), lean=0.05, joint=(6, 22, 6), bed=8),
    'cliff_3': dict(seed=9, half=(28, 11), lean=0.16, joint=(8.5, 11, 8.5), bed=3.8),
}


def cliff(name):
    c = CLIFFS[name]
    s, (hx, hz) = c['seed'], c['half']

    def field(p):
        q = warp(p, 16, 2.0, s)
        y = p[:, 1]
        crown = 35 + 5.5 * noise('soft', p * [1, 0, 1], 15, s) + 4 * noise('facet', p * [1, 0, 1], 11, s + 2)
        taper = 1.05 - c['lean'] * (y / 40) - 0.10 * step(22, 40, y)
        d = np.maximum(np.abs(q[:, 0]) - hx * taper, np.abs(q[:, 2]) - hz * taper)
        corner = (np.abs(q[:, 0]) / (hx * taper)) ** 3 + (np.abs(q[:, 2]) / (hz * taper)) ** 3
        d = smax(d, (corner - 1.15) * 6, 3)
        d = smax(d, y - crown, 1.2)
        w = warp(p, 20, 1.5, s + 20)
        d = d + 4.2 * noise('facet', w, c['joint'], s) + 1.6 * (1 - step(0, 0.12, noise('edge', w, c['joint'], s)))
        d = d + ledges(p, c['bed'], 2.4, s) + fracture(p, 4.2, s + 6, 0.9)
        return np.maximum(d * 0.8, -y - 3)

    def detail(p, n):
        return -fracture(p, 1.5, s + 8, 0.26) - ledges(p, 0.8, 0.30, s + 4) + grain(p, 1.3, 0.07, s)

    levels, hi = shape(field, [-hx - 9, -3.2, -hz - 9], [hx + 9, 47, hz + 9], 0.27, detail, [16000, 4200, 900])
    fit(levels, hi, (0, 0, 0), 40 / levels[0][0][:, 1].max())
    uvs = arrange(levels, (0, 0, 1, 1))
    look = rock_look(Layer('rock_face_03', 9, **ROCK), Layer('aerial_rocks_02', 26, grey=0.45, tint=(0.95, 0.98, 0.95)), Layer('aerial_grass_rock', 14, **MOSS), 26, 0.44,
                     warm=np.array([1.35, 1.02, 0.7], F), seed=s)
    paint(name, [(levels, hi, uvs)], 2048, 2048, look, 1.4, 9)
    finish(name, levels, uvs, name, fit_balls(*levels[0], 14))


def shards():
    """Torn-off pieces of land: turf and beds of rock above, a deep broken root below."""
    jobs = []
    plans = [dict(seed=2, blocks=[((-34, -6, 4), (52, 22, 34)), ((26, -4, -5), (60, 18, 30)), ((4, -22, 2), (34, 26, 24)), ((62, 0, 6), (26, 11, 17))], fangs=13),
             dict(seed=6, blocks=[((-8, -14, 0), (50, 36, 32)), ((40, -6, 8), (46, 20, 26)), ((-54, -3, -6), (34, 15, 22)), ((8, -44, 2), (22, 24, 17))], fangs=11),
             dict(seed=11, blocks=[((-24, -4, -10), (62, 14, 34)), ((34, -8, 14), (50, 20, 32)), ((-6, -16, 6), (40, 22, 26)), ((66, -2, -8), (24, 9, 18))], fangs=15)]
    for c, box in zip(plans, [(0, 0, .5, .5), (.5, 0, 1, .5), (0, .5, 1, 1)]):
        s = c['seed']
        rng = np.random.default_rng(s)
        fangs = []
        for k in range(c['fangs']):
            at, size = c['blocks'][k % len(c['blocks'])]
            x, z = at[0] + rng.uniform(-0.62, 0.62) * size[0], at[2] + rng.uniform(-0.55, 0.55) * size[2]
            top = at[1] - 0.45 * size[1]
            fangs.append(((x, top, z), (x + rng.normal(0, 4), top - rng.uniform(10, 34), z + rng.normal(0, 4)), rng.uniform(5, 10)))

        def field(p):
            q = warp(p, 46, 5, s)
            d = np.full(len(p), 999, F)
            for k, (at, size) in enumerate(c['blocks']):
                d = smin(d, polytope(np.random.default_rng(s * 10 + k), q, at, size, 14, 0.05), 5)
            for a, b, r in fangs:
                d = smin(d, capsule(q, a, b, r, 0.8) + 1.6 * noise('facet', p, (7, 16, 7), s + 3), 4)
            top = 6 + 3.0 * noise('soft', p * [1, 0, 1], 40, s) + 2.6 * noise('facet', p * [1, 0, 1], 24, s + 4)
            d = smax(d, p[:, 1] - top, 2)
            return (d + 3.4 * noise('facet', q, (15, 19, 15), s + 5) + fracture(p, 8, s + 6, 1.7) + ledges(p, 6.5, 2.6, s, 0.16)) * 0.75

        def detail(p, n):
            return -fracture(p, 3.4, s + 8, 0.6) - ledges(p, 1.7, 0.55, s + 4, 0.16) + grain(p, 3, 0.13, s)

        levels, hi = shape(field, [-112, -96, -66], [112, 22, 66], 0.92, detail, [11000, 2700, 520])
        v = levels[0][0]
        fit(levels, hi, -(v.min(0) + v.max(0)) / 2, 180 / np.ptp(v[:, 0]))
        jobs.append((levels, hi, arrange(levels, box)))
    look = rock_look(Layer('rock_face_03', 22, **ROCK), Layer('dark_rock_02', 24, tint=(1.5, 1.52, 1.55), grey=0.6, bump=1.3), Layer('aerial_grass_rock', 34, **MOSS), 60, 0.42, warm=np.array([1.35, 1.02, 0.72], F), seed=12)
    paint('shards', jobs, 2048, 2048, look, 5, 30)
    for k, (levels, _, uvs) in enumerate(jobs):
        finish(f'shard_{k + 1}', levels, uvs, 'shards', fit_balls(*levels[0], 18))


def island_field(p):
    y = p[:, 1]
    q = warp(p, 22, 2.4, 4)
    r = np.hypot(q[:, 0] + 2.5 * np.sin(y / 17), q[:, 2])
    turn = np.arctan2(q[:, 2], q[:, 0])
    ring = np.stack([np.cos(turn) * 9, y * 0, np.sin(turn) * 9], 1)
    stalk = 8.2 + 8 * np.exp(-np.maximum(y + 1, 0) / 9) + 6 * step(38, 60, y) + 1.5 * noise('ridge', p * [1, 0.16, 1], 6, 3)
    d = np.maximum((r - stalk) * 0.8, y - 66)
    rim = 23.5 + 3.2 * noise('facet', ring, 6, 2) + 1.8 * noise('fbm', ring, 5, 5)
    k = np.clip(r / rim, 0, 1.4)
    top = 76 + 2.2 * noise('soft', p * [1, 0, 1], 14, 8) - 5 * k ** 4 + 4.5 * np.exp(-((p[:, 0] - 7) ** 2 + (p[:, 2] + 6) ** 2) / 60)
    under = 50 + 11 * k ** 2 + 2.5 * noise('soft', p * [1, 0, 1], 9, 9)
    cap = smax(smax(y - top, under - y, 1.5), (r - rim) * 0.7, 2.5)
    d = smin(d, cap, 3.5)
    for i in range(26):
        a, s = i * 2.399, 0.5 + 0.5 * np.sin(i * 5.1)
        at = 11 + 11.5 * np.mod(i * 0.618, 1)
        x, z = at * np.cos(a), at * np.sin(a)
        d = smin(d, capsule(p, (x, 60, z), (x * 1.02, 51 - 13 * s, z * 1.02), 3.1 + s, 0.25), 1.6)
    return (d + 1.9 * noise('facet', warp(p, 14, 1, 7), (6, 11, 6), 6) + ledges(p, 4.6, 1.3, 7) + fracture(p, 3.4, 9, 0.7)) * 0.8


def stalk_island():
    def detail(p, n):
        return -fracture(p, 1.3, 18, 0.2) - ledges(p, 0.8, 0.22, 14) + grain(p, 1.2, 0.06, 2)

    levels, hi = shape(lambda p: np.maximum(island_field(p), -p[:, 1] - 3), [-32, -3.2, -32], [32, 88, 32], 0.36, detail, [26000, 7000, 1500])
    v = levels[0][0]
    across = max(np.ptp(v[:, 0]), np.ptp(v[:, 2]))
    fit(levels, hi, (0, 0, 0), (55 / across, 85 / v[:, 1].max(), 55 / across))
    uvs = arrange(levels, (0, 0, 1, 1))
    look = rock_look(Layer('rock_face_03', 9, **ROCK), Layer('aerial_rocks_02', 24, grey=0.45, tint=(0.95, 0.98, 0.95)), Layer('aerial_grass_rock', 12, **MOSS), 24, 0.5,
                     warm=np.array([1.35, 1.02, 0.7], F), seed=5)
    paint('stalk_island', [(levels, hi, uvs)], 2048, 2048, look, 1.4, 9)
    finish('stalk_island', levels, uvs, 'stalk_island', fit_balls(*levels[0], 24))


clear()
for job in wanted(['boulders', 'stones', 'odd_stones', *CLIFFS, 'shards', 'stalk_island']):
    cliff(job) if job in CLIFFS else globals()[job]()
