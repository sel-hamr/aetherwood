"""Trees, undergrowth, logs, kelp, shrub, grasses, flowers, litter and pebbles. Needs the textures of models_foliage.py.
blender -b --python tools/blender/models_plants.py [-- name ...]
Vertex colour: R sway in metres, G random phase, B occlusion. Every clump of a tree keeps its phase in all three levels, so the
game can swap the levels clump by clump instead of all at once.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_lib import *  # noqa: E402,F403

# Two-sided, drawn once: src/world keeps the normals of the far side from turning inwards, which would make those leaves black.
LEAF = {'color': 'foliage_color', 'normal': 'foliage_normal', 'cutout': 0.42, 'rough': 0.72, 'twoSided': True}
WILD = {**LEAF, 'color': 'wild_color', 'normal': 'wild_normal'}
MATERIALS = {'foliage': LEAF, 'wild': WILD, 'bark': baked('bark'), 'silverbark': baked('palebark', tint=(1.0, 0.97, 0.92))}
CELL = 0.25


GREEN, RED, FIR, SHRUB = [(0, 0), (1, 0), (2, 0)], [(3, 0), (0, 1)], [(1, 1), (2, 1)], [(3, 1)]
# cells of the second atlas
GOLD, OLIVE, WEEP, SILVER, PINE, FERN, MOSS, IVY = [(0, 0), (1, 0)], [(2, 0), (3, 0)], [(0, 1)], [(1, 1)], [(2, 1), (3, 1)], [(0, 2), (1, 2)], [(2, 2)], [(3, 2)]


def used(parts):
    """Only the materials that these parts need."""
    return {m: MATERIALS[m] for m in {p.material for level in parts for p in level}}


def cards(at, out, up, size, cells, phase, sway, light, soft, bend=0.18, pivot=0.5, atlas='foliage', fold=True):
    """Many bent leaf cards. out: facing, up: image up, soft: shading normal per card centre."""
    at, out, up = np.asarray(at, F), unit(np.asarray(out, F)), np.asarray(up, F)
    right = unit(np.cross(up, out))
    up = np.cross(out, right)
    n = len(at)
    size = np.broadcast_to(np.asarray(size, F), (n,))
    cells = np.asarray(cells, F)
    corners = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0]], F)
    v, uv = np.empty((n, 5, 3), F), np.empty((n, 5, 2), F)
    for k, (x, y) in enumerate(corners):
        h = size * 0.5
        v[:, k] = at + (right * (x * h)[:, None] + up * ((y + 1 - 2 * pivot) * h)[:, None]) + out * ((bend if k == 4 else -bend) * h)[:, None]
        uv[:, k] = (cells + [0.5 + 0.492 * x, 0.5 - 0.492 * y]) * CELL
    tris = np.array([[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]] if fold else [[0, 1, 2], [0, 2, 3]])
    t = (np.arange(n)[:, None, None] * 5 + tris).reshape(-1, 3)
    normal = unit(np.repeat(np.asarray(soft, F)[:, None], 5, 1) + 0.35 * unit(v - at[:, None]) * [[[1]]])
    col = np.stack([np.broadcast_to(np.asarray(a, F)[:, None], (n, 5)) for a in (sway, phase, light)], -1)
    return Part(atlas, v.reshape(-1, 3), t, normal.reshape(-1, 3), uv.reshape(-1, 2), col=col.reshape(-1, 3))


def curve(rng, a, b, bow, points):
    """Path from a to b that wanders like a branch."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    t = np.linspace(0, 1, points)[:, None]
    l = np.linalg.norm(b - a)
    off = rng.normal(0, 1, (2, 3)) * bow * l
    return a + (b - a) * t + off[0] * np.sin(t * np.pi) + off[1] * np.sin(t * 2 * np.pi) * 0.4 + [0, 0.10 * l, 0] * np.sin(t * np.pi) * (1 - t)


def root_flare(radius, trunk, sides, seed, bark='bark'):
    """Foot of the trunk with buttress roots that run into the ground."""
    rng = np.random.default_rng(seed)
    roots = int(rng.integers(5, 8))
    turn = np.arange(roots) * 2 * np.pi / roots + rng.normal(0, 0.25, roots)
    parts = []
    for a in turn:
        d = np.array([np.cos(a), 0, np.sin(a)])
        l = radius * rng.uniform(2.6, 4.2)
        path = [trunk[0] + d * radius * 0.35 + [0, 0.4 + radius * 2.4, 0], trunk[0] + d * radius * 0.95 + [0, 0.4 + radius * 0.95, 0], trunk[0] + d * l * 0.55 + [0, 0.4 + radius * 0.28, 0], trunk[0] + d * l + [0, 0.1, 0]]
        parts.append(tube(bark, path, radius * np.array([0.42, 0.46, 0.32, 0.12]), sides, (1.0, 1.4), 0, light=np.float32(0.6)))
    return parts


def leaf_tree(name, seed, cells, trunk_radius, fork, lean, masses, low_limbs, solids, atlas='foliage', bark='bark', counts=(1180, 430, 88), card=1.42, flat=0.0, hang=None):
    """A tree grown from its limbs: every mass of leaves hangs on its own bough, with sky between the masses.
    masses: (centre xyz, radius xyz) of each clump group. flat: how far leaves turn to the sky. hang: cells and share of cards that droop."""
    rng = np.random.default_rng(seed)
    fork_at = np.array([lean[0], fork, lean[1]], float)
    trunk = curve(rng, (0, -0.4, 0), fork_at, 0.05, 6)
    centre = np.mean([m[0] for m in masses], axis=0)
    boughs, puffs = [], []
    for c, r in masses:
        c, r = np.array(c, float), np.array(r, float)
        start = trunk[-1] if c[1] > fork else trunk[int(np.clip(np.searchsorted(trunk[:, 1], c[1] - 1.4), 2, 5))]
        main = curve(rng, start, c - [0, r[1] * 0.25, 0], 0.10, 7)
        thick = trunk_radius * np.clip(0.30 + 0.12 * r.mean(), 0.25, 0.72)
        boughs.append((main, np.linspace(thick, thick * 0.28, 7), 0))
        n = int(np.clip(round(3.4 * r.mean() ** 1.35), 3, 13))
        i = np.arange(n) + 0.5
        p, a = np.arccos(np.clip(1 - 1.75 * i / n, -1, 1)), i * 2.39996 + rng.random() * 6
        d = np.stack([np.sin(p) * np.cos(a), np.cos(p), np.sin(p) * np.sin(a)], 1)
        size = r.mean() * rng.uniform(0.36, 0.60, n)
        at = c + d * r * rng.uniform(0.52, 0.84, (n, 1))
        for k in range(n):
            puffs.append((at[k], size[k], c, r))
            boughs.append((curve(rng, main[3 + k % 3], at[k] + d[k] * size[k] * 0.5, 0.13, 5), np.linspace(thick * 0.36, 0.022, 5), 1))
    heaps, radius = np.array([p[0] for p in puffs]), np.array([p[1] for p in puffs])
    top = (heaps[:, 1] + radius).max()
    for _ in range(low_limbs):
        a, y = rng.random() * 2 * np.pi, rng.uniform(0.5, 0.95) * fork
        d = np.array([np.cos(a), 0.30, np.sin(a)])
        k = min(5, int(np.searchsorted(trunk[:, 1], y)))
        boughs.append((curve(rng, trunk[k], trunk[k] + d * rng.uniform(1.2, 2.4), 0.14, 5), np.linspace(trunk_radius * 0.2, 0.018, 5), 1))

    def leaves(count, size, spread, rough, fold):
        weight = radius ** 2 / (radius ** 2).sum()
        parts = []
        for k in range(len(heaps)):
            n = max(1, int(round(count * weight[k])))
            j = np.arange(n) + 0.5
            p, a = np.arccos(1 - 2 * j / n), j * 2.39996 + rng.random() * 6
            d = unit(np.stack([np.sin(p) * np.cos(a), np.cos(p) * 0.9 + 0.1, np.sin(p) * np.sin(a)], 1) + rng.normal(0, 0.22, (n, 3)))
            at = heaps[k] + d * (radius[k] * (0.55 + rough * (rng.random(n) - 0.35)))[:, None] * [1.12, 0.85, 1.12]
            out = unit(d * [1, 1 - flat, 1] * (1 - 0.6 * flat) + [0, 0.25 + 1.4 * flat, 0] + rng.normal(0, spread, d.shape))
            gap = np.linalg.norm(at[:, None] - heaps[None], axis=2) - radius[None]
            gap[:, k] = 9
            c, r = puffs[k][2], puffs[k][3]
            mass = np.clip(np.linalg.norm((at - c) / (r * 1.15), axis=1), 0, 1)
            open_ = step(-0.8, 0.8, np.sort(gap, 1)[:, :2].mean(1)) * (0.42 + 0.58 * step(-0.8, 0.6, d[:, 1])) * (0.55 + 0.45 * step(-0.8, 0.4, (at - c)[:, 1] / r[1]))
            above = step(0, 5.5, top - at[:, 1])
            light = np.clip(0.13 + 0.87 * open_ * mass ** 1.4 * (1 - 0.35 * above), 0, 1)
            soft = unit(0.55 * d + 0.5 * unit(at - c) + 0.25 * unit(at - centre) + [0, 0.18, 0])
            phase = (k * 0.618034 + 0.31) % 1
            sway = 0.08 + 0.20 * mass + 0.01 * at[:, 1]
            parts.append(cards(at, out, [0, 1, 0] + rng.normal(0, 0.9, d.shape), size * rng.uniform(0.75, 1.25, n), [cells[q] for q in rng.integers(len(cells), size=n)],
                               np.full(n, phase), sway, light, soft, atlas=atlas, fold=fold))
            if hang:
                low = np.argsort(d[:, 1])[:max(1, int(n * hang[1]))]
                side = unit(d[low] * [1, 0, 1] + rng.normal(0, 0.35, (len(low), 3)) * [1, 0, 1])
                parts.append(cards(at[low] + [0, radius[k] * 0.1, 0], side, np.tile([0.0, 1, 0], (len(low), 1)), size * hang[2] * rng.uniform(0.8, 1.3, len(low)), [hang[0][q] for q in rng.integers(len(hang[0]), size=len(low))],
                                   np.full(len(low), phase), sway[low] * 1.8, np.clip(light[low] * 1.15, 0, 1), unit(side + [0, 0.5, 0]), 0.10, 1.0, atlas=atlas, fold=fold))
        return parts

    def wood(sides, trunk_points, order, limb_sides, limb_points, share=1.0):
        keep = np.linspace(0, 5, trunk_points).round().astype(int)
        t = keep / 5
        out = [tube(bark, trunk[keep], trunk_radius * (1 - 0.30 * t) * (1 + 0.55 * np.exp(-t * 9)), sides, (1.3, 1.6), 0.10 if sides > 6 else 0, seed, sway=0.02 * t, light=np.float32(0.7))]
        for path, r, level in boughs:
            if level > order:
                continue
            pick = np.linspace(0, len(path) - 1, limb_points).round().astype(int)
            dim = 0.62 if level == 0 else 0.45
            out.append(tube(bark, path[pick], r[pick] * (1.0 if share == 1 else 1.3), limb_sides if level else limb_sides + 2, (0.8, 1.3), 0, sway=np.linspace(0.02, 0.12, limb_points) * (1 + level), light=np.float32(dim)))
        return out

    levels = [leaves(counts[0], card, 0.55, 0.75, True) + wood(12, 6, 1, 4, 5) + root_flare(trunk_radius, trunk, 6, seed, bark),
              leaves(counts[1], card * 1.34, 0.46, 0.68, False) + wood(6, 3, 0, 3, 3, 0) + root_flare(trunk_radius, trunk, 3, seed, bark),
              leaves(counts[2], card * 2.32, 0.32, 0.5, False) + wood(4, 2, -1, 3, 2, 0)]
    export(name, levels, used(levels), solids, plant=True)


# Three habits: a broad crown on heavy forks, a leaning tree with flat shelves, and a tall narrow one.
TREES = {
    'roundtree_1': dict(seed=1, cells=GREEN, trunk_radius=0.52, fork=4.1, lean=(0.3, -0.2), low_limbs=3, masses=[
        ((0.4, 11.6, -0.2), (3.0, 2.4, 2.8)), ((-3.1, 9.4, 0.9), (2.5, 2.0, 2.4)), ((3.4, 8.9, 1.2), (2.5, 1.9, 2.3)), ((0.6, 8.7, -3.5), (2.4, 1.9, 2.2)),
        ((-0.8, 7.9, 3.4), (2.3, 1.7, 2.1)), ((-3.6, 6.1, -2.0), (1.6, 1.1, 1.5)), ((3.9, 5.9, -1.6), (1.4, 0.9, 1.3))],
        solids=[pill((0, 0, 0), (0.3, 5, -0.2), 0.7), ball((0.3, 11.2, -0.2), 2.9), ball((-3.0, 9.2, 0.7), 2.1), ball((3.2, 8.8, 1.0), 2.1), ball((0.4, 8.6, -3.2), 2.0), ball((-0.6, 8, 3.0), 1.9)]),
    'roundtree_2': dict(seed=2, cells=GREEN, trunk_radius=0.46, fork=5.2, lean=(1.5, 0.5), low_limbs=2, masses=[
        ((2.6, 12.8, 0.6), (3.1, 1.6, 2.7)), ((-1.8, 10.9, -1.1), (2.9, 1.5, 2.6)), ((5.0, 9.9, -0.9), (2.4, 1.2, 2.2)), ((1.2, 9.2, 3.7), (2.6, 1.3, 2.1)),
        ((-3.3, 7.6, 1.8), (1.9, 1.0, 1.8)), ((2.6, 7.7, -3.3), (2.0, 1.0, 1.7))],
        solids=[pill((0, 0, 0), (1.5, 6, 0.5), 0.6), pill((1.4, 12.6, 0.4), (3.8, 12.6, 0.8), 1.7), pill((-3, 10.8, -1.2), (-0.6, 10.8, -1), 1.6), ball((4.9, 9.8, -0.8), 1.8), ball((1.2, 9.2, 3.5), 1.8)]),
    'roundtree_3': dict(seed=3, cells=GREEN, trunk_radius=0.38, fork=5.0, lean=(-0.2, 0.1), low_limbs=4, masses=[
        ((0.1, 13.0, 0.1), (1.6, 1.9, 1.5)), ((-1.0, 10.9, 0.7), (2.0, 1.7, 1.9)), ((1.3, 9.6, -0.7), (2.1, 1.7, 2.0)), ((-1.2, 8.1, -1.4), (2.0, 1.5, 1.8)),
        ((0.8, 7.0, 1.7), (1.9, 1.4, 1.7)), ((-2.0, 5.6, 0.9), (1.3, 0.9, 1.2)), ((1.9, 5.0, -0.9), (1.1, 0.8, 1.1))],
        solids=[pill((0, 0, 0), (0, 6, 0), 0.5), pill((0, 7.6, 0), (0, 12.4, 0), 2.1)]),
    'roundtree_red': dict(seed=6, cells=RED, trunk_radius=0.44, fork=3.2, lean=(-0.6, 0.3), low_limbs=2, masses=[
        ((-0.8, 9.6, 0.2), (2.6, 1.7, 2.5)), ((2.4, 8.0, -0.9), (2.5, 1.5, 2.3)), ((-3.5, 7.2, -0.6), (2.2, 1.4, 2.0)), ((0.4, 6.8, 3.2), (2.3, 1.3, 2.0)),
        ((-0.6, 6.4, -3.3), (1.9, 1.1, 1.8)), ((3.9, 5.4, 1.5), (1.4, 0.8, 1.4))],
        solids=[pill((0, 0, 0), (-0.5, 4, 0.2), 0.6), ball((-0.8, 9.2, 0.2), 2.2), ball((2.3, 7.9, -0.8), 1.9), ball((-3.3, 7.2, -0.5), 1.7), ball((0.4, 6.8, 2.9), 1.7)]),
    # the old ones: far wider than tall, hung with moss
    'oldtree': dict(seed=11, atlas='wild', cells=OLIVE, trunk_radius=1.25, fork=5.6, lean=(0.8, -0.5), low_limbs=2, counts=(1750, 640, 150), card=1.75, hang=(MOSS, 0.16, 1.5), masses=[
        ((0.6, 18.6, -0.4), (5.0, 3.1, 4.6)), ((-6.4, 15.2, 1.6), (4.4, 2.7, 4.1)), ((6.8, 14.8, 0.8), (4.5, 2.6, 4.0)), ((1.2, 14.4, -7.0), (4.2, 2.5, 3.8)), ((-0.8, 13.6, 6.9), (4.3, 2.4, 3.8)),
        ((-9.8, 10.6, -2.6), (3.0, 1.6, 2.8)), ((10.4, 10.2, 4.0), (2.9, 1.5, 2.7)), ((6.4, 10.0, -7.6), (2.6, 1.4, 2.4)), ((-6.0, 9.4, 7.6), (2.6, 1.3, 2.4))],
        solids=[pill((0, 0, 0), (0.7, 8, -0.4), 1.7), ball((0.6, 18.2, -0.4), 4.4), ball((-6.2, 15.0, 1.5), 3.6), ball((6.6, 14.6, 0.8), 3.6), ball((1.2, 14.2, -6.7), 3.4), ball((-0.8, 13.5, 6.6), 3.3), ball((-9.4, 10.5, -2.4), 2.1), ball((10, 10.1, 3.8), 2.0)]),
    # slender and golden, with pale bark
    'goldtree': dict(seed=21, atlas='wild', bark='silverbark', cells=GOLD, trunk_radius=0.27, fork=8.2, lean=(0.5, 0.3), low_limbs=3, counts=(940, 330, 74), card=1.15, masses=[
        ((0.5, 16.4, 0.3), (1.7, 2.1, 1.6)), ((-1.1, 13.8, 0.7), (1.9, 1.8, 1.8)), ((1.9, 13.0, -0.5), (1.8, 1.7, 1.7)), ((0.3, 11.2, -1.8), (1.8, 1.5, 1.7)), ((0.2, 10.4, 1.9), (1.7, 1.4, 1.6)), ((-1.9, 9.3, -0.7), (1.3, 1.0, 1.2))],
        solids=[pill((0, 0, 0), (0.4, 9, 0.2), 0.4), pill((0.3, 11.4, 0.1), (0.4, 16, 0.2), 1.9)]),
    # weeping, silver green, for wet ground
    'weeptree': dict(seed=31, atlas='wild', cells=SILVER, trunk_radius=0.50, fork=3.8, lean=(-0.7, 0.4), low_limbs=1, counts=(620, 230, 52), card=1.35, hang=(WEEP, 0.85, 2.5), masses=[
        ((-0.5, 9.6, 0.3), (2.8, 1.7, 2.7)), ((-3.8, 8.1, 0.9), (2.2, 1.4, 2.1)), ((3.1, 8.0, -0.4), (2.3, 1.4, 2.2)), ((0.1, 7.7, -3.5), (2.2, 1.3, 2.0)), ((-0.4, 7.4, 3.7), (2.1, 1.2, 2.0))],
        solids=[pill((0, 0, 0), (-0.6, 5, 0.3), 0.7), ball((-0.5, 9.0, 0.3), 2.5), ball((-3.6, 7.0, 0.8), 1.9), ball((3.0, 7.0, -0.4), 1.9), ball((0.1, 6.8, -3.3), 1.8), ball((-0.4, 6.6, 3.5), 1.7)]),
    # flat plates on a tall bare stem
    'pine': dict(seed=41, atlas='wild', cells=PINE, trunk_radius=0.44, fork=18.5, lean=(1.3, -0.6), low_limbs=6, counts=(1050, 390, 84), card=1.55, flat=0.7, masses=[
        ((1.4, 23.4, -0.6), (2.6, 0.75, 2.4)), ((-1.3, 21.2, 0.6), (3.1, 0.70, 2.6)), ((3.8, 20.2, -1.4), (2.7, 0.65, 2.4)), ((0.6, 18.2, -3.6), (2.7, 0.60, 2.2)), ((1.6, 17.0, 3.2), (2.8, 0.60, 2.3)),
        ((-2.7, 15.1, -1.2), (2.2, 0.50, 1.9)), ((3.9, 13.2, 1.2), (1.7, 0.40, 1.5))],
        solids=[pill((0, 0, 0), (1.2, 19, -0.5), 0.6), pill((-1.2, 21, 0.6), (3.4, 20.6, -1.2), 1.7), ball((1.4, 22.6, -0.6), 1.9), pill((0.6, 17.8, -3), (1.6, 17, 2.8), 1.3)]),
    # man-high tangle at the edge of the wood
    'thicket': dict(seed=51, atlas='wild', cells=IVY + OLIVE + IVY, trunk_radius=0.12, fork=0.9, lean=(0.1, 0.1), low_limbs=0, counts=(360, 130, 34), card=1.05, masses=[
        ((0.2, 2.9, 0.1), (1.6, 1.1, 1.5)), ((-1.9, 1.9, 0.6), (1.4, 0.95, 1.3)), ((1.9, 1.7, -0.5), (1.4, 0.85, 1.2)), ((0.3, 1.5, 1.8), (1.3, 0.8, 1.1)), ((-0.3, 1.5, -1.8), (1.3, 0.8, 1.1))],
        solids=[]),
}


def spiretree():
    rng = np.random.default_rng(5)
    height = 20.0
    stems = [(np.array([0, 0, 0]), 1.0, 0.0), (np.array([0.7, 0, 0.35]), 0.66, 0.16), (np.array([-0.55, 0, 0.5]), 0.5, -0.2)]

    def width(t):
        return 1.75 * (0.30 + 0.70 * step(0.0, 0.22, t)) * (1 - t) ** 0.55 + 0.12

    def build(count, size, sides, points, fold=False):
        parts = []
        for base, scale, lean in stems:
            h = height * scale
            t = np.linspace(0, 1, points)
            path = base + np.stack([lean * h * 0.16 * t ** 1.5 + 0.16 * np.sin(t * 7 + lean * 9), t * h * 0.93 - 0.3, lean * 0.4 * t + 0.13 * np.cos(t * 6)], 1)
            parts.append(tube('bark', path, np.linspace(0.27, 0.03, points) * scale ** 0.5, sides, (0.8, 1.2), 0, sway=0.5 * t ** 2 * scale, light=np.float32(0.5)))
            n = max(6, int(count * scale))
            k = np.linspace(0.05, 1, n) ** 0.9
            a = np.arange(n) * 2.39996 + rng.normal(0, 0.3, n)
            d = np.stack([np.cos(a), np.zeros(n), np.sin(a)], 1)
            stem = np.stack([np.interp(k, t, path[:, c]) for c in range(3)], 1)
            stem[:, 1] = np.minimum(stem[:, 1], h - size * 0.55 * np.where(k > 0.8, 0.9, 0.7))
            spread = width(k) * scale ** 0.6 * rng.uniform(0.35, 1, n)
            rise = unit(d * (0.75 * (1 - k ** 3))[:, None] + [0, 1, 0] + rng.normal(0, 0.12, (n, 3)))
            at = stem + d * (spread * 0.45)[:, None]
            face = unit(np.cross(rise, np.cross(d, rise)) + rng.normal(0, 0.35, (n, 3)))
            whirl = 0.5 + 0.5 * np.sin(k * 46)
            light = np.clip(0.25 + 0.5 * spread / width(k) + 0.25 * whirl, 0, 1) * (0.55 + 0.45 * step(0, 0.3, k))
            parts.append(cards(at, face, rise, size * (1.05 - 0.45 * k) * rng.uniform(0.85, 1.2, n), [FIR[c] for c in rng.integers(2, size=n)], rng.random(n), 0.08 + 0.5 * k ** 1.6, light,
                               unit(d + [0, 0.45, 0]), 0.12, 0.12, fold=fold))
        return parts

    export('spiretree', [build(330, 1.75, 8, 12, True), build(95, 2.7, 5, 6), build(34, 3.3, 3, 3)], MATERIALS, [pill((0, 0, 0), (0, 17.5, 0), 1.0)], plant=True)


def blade(path, side, wide, box, segments, phase, sway, light, cup=0.0, soft=None):
    """Ribbon along a path; box = u0, v0, u1, v1 with the root at v1."""
    path = np.asarray(path, float)
    s = np.linspace(0, len(path) - 1, segments + 1)
    i = np.minimum(s.astype(int), len(path) - 2)
    p = path[i] + (path[i + 1] - path[i]) * (s - i)[:, None]
    way = unit(np.gradient(p, axis=0))
    side = np.asarray(side, float) * np.ones((segments + 1, 1))
    side = unit(side - way * (side * way).sum(1, keepdims=True))
    face = np.cross(side, way)
    t = np.linspace(0, 1, segments + 1)
    u0, v0, u1, v1 = box
    rows = [(-1, u0), (1, u1)] if not cup else [(-1, u0), (0, (u0 + u1) / 2), (1, u1)]
    v, n, uv, col = [], [], [], []
    for x, u in rows:
        w = np.broadcast_to(wide, segments + 1)[:, None]
        v.append(p + side * (x * w / 2) + face * (cup * w * abs(x)))
        n.append(unit((face if soft is None else unit(face + soft)) - side * x * cup * 1.5))
        uv.append(np.stack([np.full(segments + 1, u), v1 + (v0 - v1) * t], 1))
        col.append(np.stack([sway * t ** 1.6, np.full(segments + 1, phase), np.clip(light * (0.35 + 0.65 * np.minimum(1, t * 1.6)), 0, 1)], 1))
    k, m = len(rows), segments + 1
    tris = [np.array([[c * m + j, (c + 1) * m + j, c * m + j + 1], [(c + 1) * m + j, (c + 1) * m + j + 1, c * m + j + 1]]) for c in range(k - 1) for j in range(segments)]
    return Part('foliage', np.concatenate(v), np.concatenate(tris), np.concatenate(n), np.concatenate(uv), col=np.concatenate(col))


def kelp():
    """Tall sea-grass: slender rising stems, each with long thin blades that peel off, twist and curl over."""
    def build(stems, per_stem, segments, wide, smooth):
        rng = np.random.default_rng(8)
        parts = []
        for s in range(stems):
            a = s * 2.4 + rng.normal(0, 0.3)
            base = np.array([np.cos(a), 0, np.sin(a)]) * 0.95 * np.sqrt((s + 0.2) / stems)
            h = 7.7 * (1 - 0.58 * (s / stems) ** 1.2) * rng.uniform(0.92, 1.05)
            t = np.linspace(0, 1, 15)
            f = rng.uniform(4, 6.5)
            path = base * (1 + 0.45 * t[:, None]) + np.stack([0.24 * np.sin(t * f + a) * t ** 0.5, t * h * 0.80 - 0.15, 0.24 * np.cos(t * f * 0.9 + a) * t ** 0.5], 1)
            phase = rng.random()
            parts.append(blade(path, (np.cos(a + 1.4), 0, np.sin(a + 1.4)), 0.11 * smooth, (0.02, 0.5, 0.045, 1), max(4, segments), phase, 0.9, 0.7))
            for j in range(per_stem):
                k = 0.04 + 0.95 * (j + rng.random() * 0.8) / per_stem
                root = np.array([np.interp(k, t, path[:, c]) for c in range(3)])
                b = j * 2.4 + a + rng.normal(0, 0.4)
                d = np.array([np.cos(b), 0, np.sin(b)])
                l = (1.0 + 1.7 * np.sin(np.pi * min(1, k * 0.7 + 0.18))) * rng.uniform(0.7, 1.2)
                q = np.linspace(0, 1, 17)[:, None]
                curl = rng.uniform(0.25, 1.5) ** 1.3
                side = np.cross(d, [0, 1, 0])
                leaf = root + d * l * 0.42 * np.sin(q * 1.9) + np.array([0, 1, 0]) * l * (1.0 * q - 0.40 * curl * q ** 3.2) + side * (0.13 * l * np.sin(q * rng.uniform(4, 7) + b))
                roll = (rng.uniform(-1, 1) + rng.uniform(-2.2, 2.2) * np.linspace(0, 1, segments + 1))[:, None]
                strip = rng.integers(4) * 0.0625
                part = blade(leaf, side * np.cos(roll) + d * np.sin(roll), wide * rng.uniform(0.6, 1.15) * l ** 0.5 * (1 - 0.88 * np.linspace(0, 1, segments + 1) ** 3.5), (strip + 0.002, 0.5, strip + 0.0605, 1), segments, phase, 0.30, 0.42 + 0.58 * k, 0, d * 0.7 + [0, 0.75, 0])
                part.col[:, 0] += 0.9 * k ** 1.6
                parts.append(part)
        high = max(p.v[:, 1].max() for p in parts)
        for p in parts:
            p.v[:, 1] *= 8 / high
        return parts

    export('kelp', [build(10, 25, 12, 0.155, 1), build(9, 20, 4, 0.18, 1.5), build(7, 9, 2, 0.30, 3)], {'foliage': {**LEAF, 'rough': 0.40}}, [], plant=True)


def shrub():
    shoots = [((0.0, 0.0), 1.42, 0.40), ((0.42, 0.18), 0.98, 0.34), ((-0.38, 0.28), 1.12, 0.33), ((-0.12, -0.44), 0.86, 0.34), ((0.35, -0.38), 0.66, 0.28)]

    def build(count, size, stems):
        rng = np.random.default_rng(3)
        parts = []
        share = np.array([h * r for _, h, r in shoots])
        for (x, z), h, r in shoots:
            n = max(2, int(round(count * h * r / share.sum())))
            k = (np.arange(n) + rng.random(n)) / n
            a = np.arange(n) * 2.39996 + rng.random() * 6
            d = np.stack([np.cos(a), np.zeros(n), np.sin(a)], 1)
            y = h * (0.10 + 0.80 * k)
            wide = r * (0.45 + 0.55 * np.sin(np.pi * np.clip(k * 0.8 + 0.25, 0, 1))) * (1 - 0.72 * k ** 2) * rng.uniform(0.45, 1.05, n)
            at = np.stack([x * (1 + 0.5 * k), y, z * (1 + 0.5 * k)], 1) + d * wide[:, None]
            rise = unit(d * (0.9 - 0.5 * k)[:, None] + [0, 1, 0] + rng.normal(0, 0.25, (n, 3)))
            face = unit(np.cross(rise, np.cross(d, rise)) + rng.normal(0, 0.5, (n, 3)))
            light = np.clip(0.14 + 0.55 * wide / r + 0.45 * k, 0, 1)
            cells = [SHRUB[0] if q < 0.6 else GREEN[2] for q in rng.random(n)]
            parts.append(cards(at, face, rise, size * (1.15 - 0.4 * k) * rng.uniform(0.75, 1.2, n), cells, rng.random(n), 0.02 + 0.12 * y, light, unit(d * 0.9 + [0, 0.65, 0]), 0.16, 0.35, fold=stems))
            if stems:
                parts.append(tube('bark', [[x * 0.3, -0.05, z * 0.3], [x * 0.9, h * 0.4, z * 0.9], [x * 1.4, h * 0.85, z * 1.4]], [0.022, 0.014, 0.004], 3, (0.3, 0.4), 0, sway=[0, 0.04, 0.12], light=np.float32(0.4)))
        top = max(p.v[:, 1].max() for p in parts)
        for p in parts:
            p.v *= [1, 1.5 / top, 1]
            p.v[:, 1] = np.maximum(p.v[:, 1], -0.05)
        return parts

    export('shrub', [build(260, 0.44, True), build(72, 0.70, False), build(22, 0.95, False)], MATERIALS, [], plant=True)


def grass(name, strips, tuft, tall, wide):
    def tussock(count, segments, seed):
        rng = np.random.default_rng(seed)
        parts = []
        for k in range(count):
            a, r = k * 2.39996, 0.30 * np.sqrt((k + 0.5) / count)
            b = a + rng.normal(0, 0.9)
            d = np.array([np.cos(b), 0, np.sin(b)])
            h = tall * rng.uniform(0.55, 1.0) * (1 - 0.35 * r / 0.3)
            reach = h * rng.uniform(0.15, 0.62)
            t = np.linspace(0, 1, 7)[:, None]
            root = np.array([r * np.cos(a), -0.03, r * np.sin(a)])
            path = root + d * reach * t ** 2 + np.array([0, 1, 0]) * h * (t - 0.22 * (reach / h) * t ** 3)
            s = strips[rng.integers(len(strips))]
            parts.append(blade(path * [1, 1.22, 1], np.cross(d, [0, 1, 0]) + d * rng.normal(0, 0.5), wide * rng.uniform(0.8, 1.3), (s + 0.002, 0.5, s + 0.029, 1), segments, rng.random(), 0.26, rng.uniform(0.75, 1), 0, np.array([0, 1.1, 0])))
        return parts

    def crossed(count, width):
        parts = []
        for k in range(count):
            a = np.pi * k / count + 0.3
            d = np.array([np.cos(a), 0, np.sin(a)])
            off = np.array([-d[2], 0, d[0]]) * 0.10 * (k - (count - 1) / 2)
            path = [off + [0, -0.02, 0], off + [0, tall * 1.02, 0]]
            parts.append(blade(path, d, width, (tuft + 0.003, 0.503, tuft + 0.247, 0.7485), 1, 0.3 * k, 0.24, 1, 0, np.array([0, 1.6, 0])))
        return parts

    export(name, [tussock(28, 2, 2), crossed(3, 0.95), crossed(2, 0.98)], {'foliage': {**LEAF, 'rough': 0.6}}, [], plant=True)


def redflower():
    def build(count, petals, segments):
        rng = np.random.default_rng(4)
        parts = []
        for k in range(count):
            a, r = k * 2.4, 0.17 * np.sqrt((k + 0.4) / count)
            d = np.array([np.cos(a), 0, np.sin(a)])
            h = 0.345 * rng.uniform(0.72, 1.0)
            t = np.linspace(0, 1, 5)[:, None]
            path = d * r + d * 0.05 * t ** 2 + np.array([0, 1, 0]) * (h * t - 0.02)
            phase = rng.random()
            parts.append(blade(path, (np.sin(a), 0, -np.cos(a)), 0.012, (0.252, 0.5, 0.279, 1), 2, phase, 0.10, 0.8, 0, np.array([0, 1, 0])))
            for j in range(2):
                b = a + 2 + j * 2.6
                e = np.array([np.cos(b), 0, np.sin(b)])
                parts.append(blade(d * r + e * 0.14 * np.sin(t * 1.4) + np.array([0, 1, 0]) * 0.13 * np.sin(t * 2.2), np.cross(e, [0, 1, 0]), 0.03, (0.252, 0.5, 0.279, 1), 2, phase, 0.03, 0.6, 0, np.array([0, 1, 0])))
            tip = path[-1]
            tilt = unit(d * 0.35 + [0, 1, 0] + rng.normal(0, 0.15, 3))
            x = unit(np.cross(tilt, [0.3, 0.2, 1]))
            z = np.cross(x, tilt)
            for j in range(petals):
                b = j * 2 * np.pi / petals + rng.normal(0, 0.12)
                e = x * np.cos(b) + z * np.sin(b)
                l = 0.062 * rng.uniform(0.9, 1.15)
                q = np.linspace(0, 1, 5)[:, None]
                leaf = tip + e * l * np.sin(q * 1.5) + tilt * l * (0.75 * q - 0.45 * q ** 2.5)
                cell = 0.5 + 0.125 * (j % 2)
                p = blade(leaf, np.cross(e, tilt), 0.078, (cell + 0.002, 0.752, cell + 0.123, 0.873), segments, phase, 0, 1, 0.12 if segments > 2 else 0, tilt * 0.8)
                p.col[:, 0] = 0.10
                parts.append(p)
        return parts

    def crossed(count):
        return [blade([[0, -0.01, 0], [0, 0.42, 0]], (np.cos(a), 0, np.sin(a)), 0.44, (0.753, 0.753, 0.997, 0.998), 1, 0.4, 0.10, 1, 0, np.array([0, 1.5, 0])) for a in np.arange(count) * np.pi / count + 0.2]

    export('redflower', [build(9, 6, 3), crossed(3), crossed(2)], {'foliage': {**LEAF, 'rough': 0.6}}, [], plant=True)


def deadtree():
    """A bleached snag: broken top, bare limbs, moss in the forks."""
    def build(depth, sides, points, veils):
        rng = np.random.default_rng(61)
        parts, tips = [], []

        def limb(a, way, length, radius, level):
            b = a + unit(way) * length
            path = curve(rng, a, b, 0.09, 7)
            keep = np.linspace(0, 6, points if level < 2 else max(2, points - 2)).round().astype(int)
            parts.append(tube('silverbark', path[keep], np.linspace(radius, radius * (0.55 if level == 0 else 0.10), 7)[keep], max(3, sides - 2 * level), (1.1, 1.8), 0.08 if level == 0 and sides > 6 else 0, 3, close=level == 0, sway=np.linspace(0.01, 0.10, len(keep)) * level, light=np.float32(0.85)))
            count = (7, 4, 3)[min(level, 2)]
            for k in range(count):
                t = (0.42 + 0.56 * (k + 0.5) / count) if level == 0 else 0.3 + 0.65 * (k + 0.5) / count
                at = path[int(t * 6)] + (path[min(6, int(t * 6) + 1)] - path[int(t * 6)]) * (t * 6 % 1)
                turn = k * 2.4 + rng.uniform(-0.5, 0.5) + level * 1.3
                d = np.array([np.cos(turn), rng.uniform(0.1, 0.75), np.sin(turn)]) + unit(way) * (0.2 if level == 0 else 0.9)
                state = rng.bit_generator.state
                if level < depth:
                    limb(at, d, length * rng.uniform(0.34, 0.55) * (1 - 0.3 * t if level == 0 else 1), radius * (0.40 if level == 0 else 0.45), level + 1)
                if level == 0:
                    tips.append(at + unit(d) * 0.9)
                    rng.bit_generator.state = state
                    rng.random(40)

        limb(np.array([0, -0.4, 0.0]), np.array([0.12, 1, -0.05]), 12.5, 0.50, 0)
        trunk = np.array([[0, -0.4, 0], [0, 2, 0]])
        parts.extend(root_flare(0.50, trunk, max(3, sides // 2), 5, 'silverbark'))
        n = len(tips) * veils
        if n:
            at = np.repeat(np.array(tips), veils, 0) + rng.normal(0, 0.4, (n, 3)) * [1, 0.2, 1]
            out = unit(rng.normal(0, 1, (n, 3)) * [1, 0, 1])
            parts.append(cards(at, out, np.tile([0.0, 1, 0], (n, 1)), rng.uniform(1.4, 2.6, n), [MOSS[0]] * n, rng.random(n), np.full(n, 0.22), np.full(n, 0.9), unit(out + [0, 0.6, 0]), 0.1, 1.0, atlas='wild'))
        return parts

    levels = [build(2, 11, 7, 3), build(1, 6, 4, 2), build(1, 3, 3, 1)]
    export('deadtree', levels, used(levels), [pill((0, 0, 0), (1.3, 11.5, -0.5), 0.55)], plant=True)


def logs():
    """A fallen trunk with torn ends, and a stump; both overgrown."""
    def trunk(length, radius, sides, points, green, seed):
        rng = np.random.default_rng(seed)
        t = np.linspace(0, 1, points)
        path = np.stack([(t - 0.5) * length, radius * (0.72 + 0.10 * np.sin(t * 5)), 0.25 * np.sin(t * 4 + seed)], 1)
        parts = [tube('bark', path, radius * (1.05 - 0.38 * t), sides, (1.2, 1.7), 0.12 if sides > 6 else 0, seed, close=True, light=np.float32(0.8)),
                 tube('bark', path[::-1][-2:], radius * np.array([1.05, 1.10]), sides, (1.2, 1.7), 0, seed, close=True, light=np.float32(0.5))]
        for k in range(4):
            at, a = path[int((0.3 + 0.17 * k) * (points - 1))], rng.uniform(0.2, 2.9)
            d = np.array([0.35, np.sin(a), np.cos(a)])
            parts.append(tube('bark', curve(rng, at, at + d * radius * rng.uniform(2.2, 4.2), 0.08, 4), radius * np.linspace(0.26, 0.06, 4), max(3, sides // 2), (0.8, 1.2), 0, close=True, light=np.float32(0.7)))
        if green:
            x = rng.uniform(-0.46, 0.46, green)
            a = rng.normal(np.pi / 2, 0.6, green)
            d = np.stack([np.zeros(green), np.sin(a), np.cos(a)], 1)
            at = np.stack([x * length, np.full(green, radius * 0.75), 0 * x], 1) + d * (radius * (1.0 - 0.38 * (x + 0.5)))[:, None]
            size = (1.0 if green > 20 else 1.7) * rng.uniform(0.7, 1.4, green)
            parts.append(cards(at, unit(d + rng.normal(0, 0.35, d.shape)), rng.normal(0, 1, d.shape), size, [(IVY + OLIVE)[q % 2] for q in range(green)], rng.random(green), np.full(green, 0.03), 0.5 + 0.4 * d[:, 1], unit(d + [0, 0.5, 0]), 0.22, atlas='wild'))
        return parts

    levels = [trunk(9.5, 0.62, 14, 12, 46, 7), trunk(9.5, 0.62, 7, 5, 16, 7), trunk(9.5, 0.62, 4, 3, 5, 7)]
    export('log', levels, used(levels), [pill((-4.3, 0.45, 0), (4.3, 0.45, 0), 0.6)], plant=True)

    def stump(sides, green):
        rng = np.random.default_rng(8)
        base = np.array([[0, -0.3, 0], [0, 1.5, 0]])
        parts = [tube('bark', [[0, -0.3, 0], [0, 0.35, 0], [0.02, 1.0, 0], [0.05, 1.45, 0.03]], [0.95, 0.80, 0.70, 0.74], sides, (1.2, 1.7), 0.14 if sides > 6 else 0, 4, close=True, light=np.float32(0.75))] + root_flare(0.75, base, max(3, sides // 2), 9)
        for k in range(5):
            a = k * 1.3
            at = np.array([0.6 * np.cos(a), 1.3, 0.6 * np.sin(a)])
            parts.append(tube('bark', [at, at + [0.04, rng.uniform(0.3, 1.0), 0.02]], [0.16, 0.02], 3, (0.8, 1.2), 0, light=np.float32(0.8)))
        if green:
            a = rng.random(green) * 6.283
            d = np.stack([np.cos(a), np.full(green, 0.5), np.sin(a)], 1)
            at = d * [0.85, 0, 0.85] + np.stack([0 * a, rng.uniform(0.1, 1.5, green), 0 * a], 1)
            parts.append(cards(at, unit(d), rng.normal(0, 1, d.shape), rng.uniform(0.6, 1.2, green), [IVY[0]] * green, rng.random(green), np.full(green, 0.02), np.full(green, 0.7), unit(d), 0.2, atlas='wild'))
        return parts

    levels = [stump(14, 18), stump(7, 7), stump(4, 0)]
    export('stump', levels, used(levels), [pill((0, 0, 0), (0, 1.1, 0), 0.8)], plant=True)


def frond(root, turn, length, lift, wide, cell, segments, phase, light):
    """One arching fern leaf."""
    d = np.array([np.cos(turn), 0, np.sin(turn)])
    t = np.linspace(0, 1, 9)[:, None]
    path = np.asarray(root) + d * length * (0.25 * t + 0.75 * t ** 1.5) * np.cos(lift * 0.6) + np.array([0, 1, 0]) * length * (np.sin(lift) * t * 1.25 - 0.62 * t ** 2.4)
    u, v = cell[0] * CELL, cell[1] * CELL
    part = blade(path, np.cross(d, [0, 1, 0]), wide, (u + 0.03, v + 0.004, u + CELL - 0.03, v + CELL - 0.003), segments, phase, 0.16, light, 0.10 if segments > 2 else 0, np.array([0, 1.2, 0]))
    part.material = 'wild'
    return part


def fern():
    def build(count, segments, wide):
        rng = np.random.default_rng(14)
        return [frond((0.05 * np.cos(k * 2.4), 0.0, 0.05 * np.sin(k * 2.4)), k * 2.39996 + rng.normal(0, 0.15), rng.uniform(0.85, 1.25) * (1 - 0.35 * k / count), rng.uniform(0.75, 1.0) + 0.45 * k / count, wide * rng.uniform(0.85, 1.1),
                      FERN[k % 2], segments, rng.random(), rng.uniform(0.75, 1)) for k in range(count)]

    export('fern', [build(12, 5, 0.52), build(8, 2, 0.60), build(5, 1, 0.80)], {'wild': {**WILD, 'rough': 0.6}}, [], plant=True)


def ground_cover():
    """Clumps that src/world/meadow.ts repeats by the thousand."""
    def lying(cell, size, pieces, seed):
        rng = np.random.default_rng(seed)
        parts = []
        for k in range(pieces):
            a = rng.random() * 6.283
            at = np.array([[np.cos(a) * 0.35 * (pieces > 1), 0.05 + 0.02 * k, np.sin(a) * 0.35 * (pieces > 1)]])
            p = cards(at, [[0.0, 1, 0]], [[np.cos(a), 0, np.sin(a)]], size, [cell], [0.5], [0.0], [1.0], [[0.0, 1, 0]], 0.05, atlas='wild')
            parts.append(p)
        return parts

    for name, cell, seed in (('litter', (1, 3), 1), ('litter_red', (2, 3), 2)):
        export(name, [lying(cell, 1.15, 2, seed), lying(cell, 1.3, 1, seed), lying(cell, 1.9, 1, seed)], {'wild': {**WILD, 'rough': 0.85}}, [], plant=True)

    def crossed(count):
        out = []
        for a in np.arange(count) * np.pi / count + 0.5:
            p = blade([[0, -0.01, 0], [0, 0.5, 0]], (np.cos(a), 0, np.sin(a)), 0.52, (0.753, 0.753, 0.997, 0.997), 1, 0.4, 0.11, 1, 0, np.array([0, 1.5, 0]))
            p.material = 'wild'
            out.append(p)
        return out

    export('daisy', [crossed(3), crossed(2), crossed(2)], {'wild': {**WILD, 'rough': 0.6}}, [], plant=True)

    def stones(count, triangles):
        rng = np.random.default_rng(15)
        out = []
        for k in range(count):
            size = np.array([1, 0.62, 0.8]) * 0.21 * rng.uniform(0.22, 1.0) ** 1.4
            planes = unit(rng.standard_normal((13, 3))).astype(F)
            reach = np.linalg.norm(planes * size, axis=1) * rng.uniform(0.75, 1, 13)
            v, t = sculpt(lambda p: (p @ planes.T - reach).max(1), -size * 1.2, size * 1.2, float(size.min()) / 7)
            v, t = decimate(v, t, triangles)
            n = normals(v, t)
            a, r = k * 2.4, 0.52 * np.sqrt((k + 0.3) / count)
            uv = np.stack([0.12 + 0.25 * (k % 2) * 2 + (v[:, 0] + 0.3 * v[:, 1]) * 0.45, 0.14 + v[:, 2] * 0.45 + 0.2 * v[:, 1]], 1)
            light = np.clip(0.35 + (v[:, 1] + size[1]) / (2 * size[1]), 0, 1)
            out.append(Part('stones', v + np.array([r * np.cos(a), size[1] * 0.35, r * np.sin(a)], F), t, n, uv, col=np.stack([0 * light, 0 * light + 0.5, light], 1)))
        return out

    export('pebbles', [stones(9, 22), stones(5, 14), stones(3, 10)], {'stones': baked('stones')}, [], plant=True)


JOBS = {
    **{name: (lambda name=name, plan=plan: leaf_tree(name, **plan)) for name, plan in TREES.items()},
    'spiretree': spiretree, 'kelp': kelp, 'shrub': shrub, 'redflower': redflower, 'deadtree': deadtree, 'log': logs, 'fern': fern, 'cover': ground_cover,
    'grass': lambda: grass('grass', [0.25, 0.28125, 0.3125], 0.5, 0.8, 0.022),
    'grass_gold': lambda: grass('grass_gold', [0.34375, 0.375, 0.40625], 0.75, 0.9, 0.020),
}
clear()
for job in wanted(JOBS):
    JOBS[job]()
