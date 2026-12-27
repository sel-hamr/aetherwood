"""Seamless 2K materials for the large models: basalt, pale bark and ember rock, each layered from several scans.
blender -b --python tools/blender/models_tiles.py
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_lib import *  # noqa: E402,F403

SIZE = 2048


class Scan:
    """A scan repeated `times` (1, 2 or 4) across the tile."""

    def __init__(self, asset, times=1, turn=False):
        def grab(kind):
            a = load(asset, kind, (SIZE // times,) * 2)
            if turn:
                a = np.rot90(a).copy()
            return np.tile(a, (times, times, 1))
        self.colour, self.normal, self.arm, self.height = grab('diff'), grab('nor') * 2 - 1, grab('arm'), grab('disp')[..., 0]
        if turn:
            x = self.normal[..., 0].copy()
            self.normal[..., 0], self.normal[..., 1] = -self.normal[..., 1], x
        self.height = (self.height - self.height.mean()) / (self.height.std() + 1e-6)


def cloud(scale, seed, kind='fbm'):
    """Seamless 2D noise with `scale` features across the tile (8, 16, 24 ... keep it seamless); scale may be (x, y)."""
    sx, sy = scale if isinstance(scale, tuple) else (scale, scale)
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(F) / SIZE
    p = np.stack([x.ravel() * sx, y.ravel() * sy, np.full(x.size, 0.37 * seed, F)], 1)
    return noise(kind, p, 1.0, seed).reshape(SIZE, SIZE)


def overlay(a, b, k=1.0):
    return unit(np.stack([a[..., 0] + b[..., 0] * k, a[..., 1] + b[..., 1] * k, a[..., 2] * mix(1, b[..., 2], k)], -1))


def slope(h, strength):
    """Normal from a seamless height map (row 0 at the top)."""
    return unit(np.stack([-(np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strength, np.ones_like(h)], -1))


def store(name, c, n, ao, rough, metal=None):
    save(name + '_color', srgb(c))
    save(name + '_normal', unit(n) * 0.5 + 0.5)
    save(name + '_orm', np.stack([ao, np.clip(rough, 0.05, 1), np.zeros_like(ao) if metal is None else metal], -1))
    print('TEXTURES', name, flush=True)


def basalt():
    """Tile of 10 m. Dark, fine-grained rock with long rain streaks, rust and pale lichen."""
    a, b, c = Scan('seaside_rock', 4), Scan('dark_rock_02', 2, True), Scan('quarry_wall_02', 2)
    m = step(-0.5, 0.8, cloud((16, 8), 1))[..., None]
    grey = lambda x, k: mix(x, x.mean(-1, keepdims=True), k)
    base = mix(grey(a.colour, 0.75) * 1.05, grey(b.colour, 0.75) * 2.3, m)
    base = mix(base, grey(c.colour, 0.75) * 0.95, 0.3)
    streak = cloud((48, 8), 3)
    base = base * (1 + 0.20 * streak + 0.12 * cloud(8, 4))[..., None]
    rust = step(1.2, 2.4, cloud((24, 8), 5) + 0.3 * c.height)[..., None]
    base = mix(base * np.array([0.93, 0.98, 1.06], F), base * np.array([1.6, 1.1, 0.78], F), 0.4 * rust)
    lichen = step(1.35, 1.9, cloud(24, 6) + 0.35 * a.height)[..., None]
    base = mix(base, np.array([0.155, 0.165, 0.14], F), 0.55 * lichen)
    n = overlay(overlay(mix(a.normal, b.normal, m), c.normal, 0.8), slope(cloud((32, 8), 7), 1.3), 1)
    wet = step(0.2, 1.5, streak)
    store('basalt', base, n, a.arm[..., 0] * mix(1, b.arm[..., 0], m[..., 0]), mix(0.80, 0.46, wet) + 0.12 * lichen[..., 0])


def pale_bark():
    """Tile of 14 m. Bone-grey, deeply furrowed wood."""
    a, b = Scan('bark_willow_02', 1), Scan('tree_bark_03', 2)
    grey = lambda x, k: mix(x, x.mean(-1, keepdims=True), k)
    m = step(-0.8, 0.9, cloud((16, 8), 2))[..., None]
    base = mix(grey(a.colour, 0.7) * 1.35, grey(b.colour, 0.85) * 1.0, m)
    furrow = cloud((40, 8), 3, 'ridge')
    base = base * np.array([1.0, 1.02, 1.0], F) * (1 - 0.32 * step(0.2, 1.8, -furrow) + 0.10 * cloud(8, 5))[..., None]
    silver = step(0.7, 1.9, furrow + 0.4 * a.height)[..., None]
    base = mix(base, np.array([0.50, 0.50, 0.47], F), 0.4 * silver)
    n = overlay(mix(a.normal, b.normal, m) * [1.3, 1.3, 1], slope(furrow, 5.0), 1)
    store('palebark', base, n, np.clip(a.arm[..., 0] * (1 - 0.35 * step(0.2, 2, -furrow)), 0, 1), np.clip(0.86 - 0.2 * silver[..., 0], 0, 1))


def ember_rock():
    """Tile of 22 m. Scorched ochre stone that catches gold on its edges."""
    a, b, c = Scan('marble_cliff_03', 1), Scan('dark_rock', 1), Scan('rock_face_03', 4)
    m = step(-0.4, 1.3, cloud(8, 3) - 0.35 * a.height)[..., None]
    warm = mix(a.colour, a.colour.mean(-1, keepdims=True), 0.35)
    base = mix(warm * np.array([0.62, 0.56, 0.44], F), b.colour * 2.2 + 0.012, m * 0.9)
    base = mix(base, c.colour * [0.62, 0.55, 0.44], 0.3) * (1 + 0.15 * cloud(16, 5))[..., None]
    gilt = step(0.9, 2.2, a.height + 0.5 * cloud(16, 8))
    base = mix(base, np.array([0.78, 0.49, 0.16], F), 0.55 * gilt[..., None])
    n = overlay(overlay(a.normal * [1.3, 1.3, 1], b.normal, 0.5), c.normal, 0.7)
    store('ember', base, n, a.arm[..., 0], mix(0.82, 0.42, gilt), 0.7 * gilt)


clear()
for job in wanted(['basalt', 'pale_bark', 'ember_rock']):
    globals()[job]()
