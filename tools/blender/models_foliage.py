"""The shared leaf atlases `foliage` and `wild` (2K each) and the bark of the small plants (1K).
blender -b --python tools/blender/models_foliage.py

Alpha is soft across every edge and crosses 0.42 on the outline, which is what alphaToCoverage needs.
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_lib import *  # noqa: E402,F403

SIZE, FINE = 2048, 2
rng = np.random.default_rng(12)


def blur(a, r):
    """Box blur, repeated twice for a round falloff."""
    for _ in range(2):
        for axis in (0, 1):
            pad = [(0, 0)] * a.ndim
            pad[axis] = (r + 1, r)
            c = np.cumsum(np.pad(a, pad, mode='edge'), axis=axis, dtype=np.float64)
            n = a.shape[axis]
            a = ((np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis) - np.take(c, np.arange(n), axis)) / (2 * r + 1)).astype(F)
    return a


class Leaves:
    """Single leaves cut from a scanned set. Boxes are x0, y0, x1, y1 in the image, stem side named."""

    def __init__(self, asset, boxes, stem, tint, grey=0.0):
        colour_map, alpha, normal = load(asset, '_Color'), load(asset, 'Opacity')[..., :1], load(asset, 'NormalGL')
        self.items = []
        h, w = colour_map.shape[:2]
        for x0, y0, x1, y1 in boxes:
            s = np.s_[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]
            c = mix(colour_map[s], colour_map[s].mean(-1, keepdims=True), grey)
            a = np.concatenate([c, alpha[s], normal[s] * 2 - 1], -1)
            turns = {'down': 0, 'right': 3, 'left': 1}[stem]
            a = np.rot90(a, turns).copy()
            nx, ny = a[..., 4].copy(), a[..., 5].copy()
            if turns == 3:
                a[..., 4], a[..., 5] = ny, -nx
            solid = a[..., 3] > 0.5
            ys, xs = np.nonzero(solid)
            a = a[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
            level = a[..., :3][a[..., 3] > 0.5].mean(0)
            a[..., :3] *= np.asarray(tint, F) / level
            self.items.append(a)


class Sheet:
    """A picture made of leaves laid over each other, drawn at double size."""

    def __init__(self, width, height):
        self.w, self.h = width * FINE, height * FINE
        self.colour = np.zeros((self.h, self.w, 3), F)
        self.normal = np.zeros((self.h, self.w, 3), F)
        self.normal[..., 2] = 1
        self.alpha = np.zeros((self.h, self.w), F)

    def put(self, leaf, x, y, length, angle, wide=1.0, lean=(0, 0), light=1.0, tint=(1, 1, 1), shade=0.5):
        """Stem end at x, y (pixels, final scale), pointing to `angle` (0 = up, clockwise)."""
        x, y, length = x * FINE, y * FINE, length * FINE
        lh, lw = leaf.shape[:2]
        width = length * lw / lh * wide
        c, s = np.cos(angle), np.sin(angle)
        reach = int(np.hypot(length, width)) + 4
        x0, x1, y0, y1 = max(0, int(x) - reach), min(self.w, int(x) + reach), max(0, int(y) - reach), min(self.h, int(y) + reach)
        if x1 <= x0 or y1 <= y0:
            return
        gx, gy = np.meshgrid(np.arange(x0, x1) - x, np.arange(y0, y1) - y)
        along, across = gx * s - gy * c, gx * c + gy * s
        u, v = across / width + 0.5, 1 - along / length
        on = (u > 0) & (u < 1) & (v > 0) & (v < 1)
        if not on.any():
            return
        px = leaf[np.minimum((v[on] * lh).astype(int), lh - 1), np.minimum((u[on] * lw).astype(int), lw - 1)]
        a = px[:, 3]
        box = np.s_[y0:y1, x0:x1]
        cover = np.zeros(on.shape, F)
        cover[on] = a
        if shade:
            shadow = np.roll(blur(cover, max(2, int(length * 0.05))), (int(length * 0.05), int(-length * 0.03)), (0, 1))
            self.colour[box] *= (1 - shade * shadow)[..., None]
        k = a[:, None]
        bow = (u[on] - 0.5) * 1.1
        n = np.stack([px[:, 4] * c + px[:, 5] * s + lean[0] + bow * c, -px[:, 4] * s + px[:, 5] * c + lean[1] - bow * s, px[:, 6]], 1)
        crease = 1 - 0.18 * np.exp(-((u[on] - 0.5) / 0.05) ** 2)
        for target, value in ((self.colour, px[:, :3] * np.asarray(tint, F) * (light * crease)[:, None]), (self.normal, unit(n))):
            part = target[box]
            part[on] = part[on] * (1 - k) + value * k
        part = self.alpha[box]
        part[on] = np.maximum(part[on], a)

    def finish(self, soften=1):
        """colour, normal, alpha at final size; colours run on under the transparent parts."""
        mask = self.alpha > 0.5
        size = 2 ** int(np.ceil(np.log2(max(self.w, self.h))))
        def spread(a):
            full, m = np.zeros((size, size, a.shape[-1]), F), np.zeros((size, size), bool)
            full[:self.h, :self.w], m[:self.h, :self.w] = a, mask
            return fill(full, m)[:self.h, :self.w]
        colour_out, normal_out = shrink(spread(self.colour)), unit(shrink(spread(self.normal)))
        alpha = shrink(self.alpha[..., None])[..., 0]
        return colour_out, normal_out, np.clip(0.92 * blur(alpha, soften) * 1.05, 0, 1)


atlas_colour = np.zeros((SIZE, SIZE, 3), F)
atlas_normal = np.zeros((SIZE, SIZE, 3), F)
atlas_normal[..., 2] = 1
atlas_alpha = np.zeros((SIZE, SIZE), F)


def place(sheet, x, y, soften=1):
    c, n, a = sheet.finish(soften)
    s = np.s_[y:y + a.shape[0], x:x + a.shape[1]]
    atlas_colour[s], atlas_normal[s], atlas_alpha[s] = c, n, a


NINE = [(i / 3 + 0.005, j / 3 + 0.005, i / 3 + 0.328, j / 3 + 0.328) for j in range(3) for i in range(3)]
SIX = [(i / 6 + 0.003, 0.0, i / 6 + 0.163, 1.0) for i in range(6)]
SPRIG = [(0.25, 0.03, 0.75, 0.29), (0.05, 0.30, 0.93, 0.62), (0.02, 0.64, 0.97, 1.0)]
beech = Leaves('LeafSet024', NINE, 'down', (0.052, 0.092, 0.032), 0.18)
crimson = Leaves('LeafSet024', NINE, 'down', (0.125, 0.012, 0.016), 0.6)
long_leaf = Leaves('LeafSet013', SIX, 'down', (0.050, 0.095, 0.036), 0.2)
sprig = Leaves('LeafSet019', SPRIG, 'right', (0.060, 0.105, 0.045), 0.25)


def stick(sheet, a, b, wide, colour_):
    """A twig from a to b in final pixels."""
    a, b = np.array(a) * FINE, np.array(b) * FINE
    low, high = np.maximum(np.minimum(a, b) - 6 * FINE, 0).astype(int), np.minimum(np.maximum(a, b) + 6 * FINE, [sheet.w, sheet.h]).astype(int)
    x, y = np.meshgrid(np.arange(low[0], high[0]), np.arange(low[1], high[1]))
    d = b - a
    t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / max(d @ d, 1), 0, 1)
    on = np.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1]) < wide * FINE * (1 - 0.5 * t)
    box = np.s_[low[1]:high[1], low[0]:high[0]]
    sheet.colour[box][on] = colour_
    sheet.alpha[box][on] = 1


def spray(leaves, size, twigs, length, tints, bark=(0.05, 0.038, 0.026)):
    """The end of a bough: a forked twig with many small leaves, ragged at the rim, with holes to look through."""
    s = Sheet(size, size)
    c = size / 2
    ends = []
    for i in range(twigs):
        a = rng.random() * 2 * np.pi
        r = size * (0.17 + 0.29 * rng.random() ** 0.8)
        root = np.array([c, c]) + rng.normal(0, size * 0.07, 2)
        tip = np.array([c + r * np.sin(a), c - r * np.cos(a)])
        ends.append((root, tip, i / twigs))
    for root, tip, t in ends:
        bend = (root + tip) / 2 + rng.normal(0, size * 0.03, 2)
        for a, b in ((root, bend), (bend, tip)):
            stick(s, a, b, 1.7, np.array(bark, F))
        way = tip - root
        reach = np.linalg.norm(way)
        heading = np.arctan2(way[0], -way[1])
        n = int(4 + reach / (length * 0.36))
        tilt, light = rng.normal(0, 0.38, 2), 0.38 + 0.78 * t + rng.normal(0, 0.10)
        tint = np.array(tints[rng.integers(len(tints))])
        for j in range(n):
            k = 0.22 + 0.80 * j / n
            p = (1 - k) ** 2 * root + 2 * k * (1 - k) * bend + k * k * tip + rng.normal(0, length * 0.16, 2)
            angle = heading + (0.85 if j % 2 else -0.85) * (1.1 - 0.7 * k) + rng.normal(0, 0.35)
            l = length * rng.uniform(0.65, 1.2)
            q = p + l * np.array([np.sin(angle), -np.cos(angle)])
            if np.abs(q - c).max() > size * 0.485:
                continue
            out = (q - c) / (size * 0.5)
            s.put(leaves.items[rng.integers(len(leaves.items))], *p, l, angle, rng.uniform(0.6, 1.05), (0.45 * out[0] + tilt[0], -0.45 * out[1] + tilt[1]),
                  light * rng.uniform(0.85, 1.15), tint * rng.uniform(0.92, 1.08, 3), 0.30)
    return s


GREENS = [(1, 1, 1), (0.85, 0.98, 1.05), (1.25, 1.1, 0.8), (0.75, 0.86, 0.85), (1.1, 1.0, 0.9)]
REDS = [(1, 1, 1), (0.62, 0.7, 0.9), (0.45, 0.8, 1.0), (1.25, 1.9, 1.0), (0.8, 0.6, 0.7)]
for i, twigs in enumerate((150, 120, 84)):
    place(spray(beech, 512, twigs, 31, GREENS), i * 512, 0)
place(spray(crimson, 512, 135, 31, REDS), 1536, 0)
place(spray(crimson, 512, 88, 33, REDS), 0, 512)


def fir(size):
    """Upright sprig for the spire trees."""
    s = Sheet(size, size)
    for k in range(26):
        t = k / 26
        y = size * (0.97 - 0.62 * t)
        side = 1 if k % 2 else -1
        s.put(sprig.items[rng.integers(3)], size / 2 + side * 3, y, size * (0.44 - 0.2 * t), side * (0.95 - 0.5 * t) + rng.normal(0, 0.1), 0.9,
              (side * 0.4, 0.2), 0.62 + 0.5 * t, (1, 1, 1), 0.35)
    s.put(sprig.items[2], size / 2, size * 0.5, size * 0.47, 0, 1, (0, 0.2), 1.15)
    return s


place(fir(512), 512, 512), place(fir(512), 1024, 512)
place(spray(long_leaf, 512, 110, 46, GREENS), 1536, 512)


def ribbon(width, height, tint_low, tint_high, edge, seed, veins=9):
    """One long blade that fills its strip, wavy at the rim."""
    s = Sheet(width, height)
    y, x = np.mgrid[0:s.h, 0:s.w].astype(F)
    t, u = 1 - y / s.h, x / s.w * 2 - 1
    wave = edge * (np.sin(t * 37 + seed) * 0.5 + np.sin(t * 83 + seed * 3) * 0.3 + np.sin(t * 171 + seed) * 0.2)
    half = np.clip(np.minimum(0.86, 0.35 + 6 * t) * np.sqrt(np.clip(1 - t ** 5, 0, 1)) - 0.10 + wave, 0.02, 0.92)
    p = np.stack([u.ravel() * 0.7, t.ravel() * 9, np.full(u.size, seed, F)], 1)
    mottled = noise('fbm', p, (0.8, 1.6, 1), seed).reshape(u.shape)
    lines = np.cos(u / half * np.pi * veins * 0.5) * 0.5 + 0.5
    rib = np.exp(-(u / 0.09) ** 2)
    base = mix(np.asarray(tint_low, F), np.asarray(tint_high, F), step(0, 1, t)[..., None])
    s.colour[:] = base * (0.88 + 0.13 * mottled + 0.16 * lines + 0.22 * rib - 0.25 * (np.abs(u) / half) ** 6 * 0.5)[..., None]
    s.normal[:] = unit(np.stack([0.22 * np.sin(u / half * np.pi * veins * 0.5) + 0.5 * u * rib * 4 + 0.35 * u, 0.06 * mottled, np.ones_like(u)], -1))
    s.alpha[:] = np.clip((half - np.abs(u)) * width * 0.35 + 0.5, 0, 1)
    return s


for i in range(4):
    place(ribbon(128, 1024, (0.035, 0.115, 0.095), (0.20, 0.40, 0.315), 0.045, i + 1, 7), i * 128, 1024)
for i in range(3):
    place(ribbon(64, 1024, (0.045, 0.060, 0.018), (0.21, 0.235, 0.075), 0.02, i + 7, 5), 512 + i * 64, 1024)
for i in range(3):
    place(ribbon(64, 1024, (0.10, 0.085, 0.028), (0.52, 0.375, 0.115), 0.02, i + 17, 5), 704 + i * 64, 1024)


def tuft(size, tall, low, high, count, seeds):
    """Grass seen from the side, for the simpler levels."""
    s = Sheet(size, tall)
    blade = []
    for k in range(3):
        c, n, a = ribbon(48, 512, low, high, 0.02, seeds + k, 5).finish()
        blade.append(np.concatenate([c, a[..., None], n], -1))
    for k in range(count):
        t = k / count
        x = size * (0.5 + 0.34 * rng.normal(0, 0.55))
        lean = (x / size - 0.5) * 1.1 + rng.normal(0, 0.16)
        s.put(blade[k % 3], x, tall - 1, tall * rng.uniform(0.55, 0.96), lean, 0.42, (lean, 0.3), 0.6 + 0.5 * t, shade=0.3)
    return s


place(tuft(512, 512, (0.045, 0.060, 0.018), (0.21, 0.235, 0.075), 60, 31), 1024, 1024)
place(tuft(512, 512, (0.10, 0.085, 0.028), (0.52, 0.375, 0.115), 60, 41), 1536, 1024)


def petal(size, seed):
    s = Sheet(size, size)
    y, x = np.mgrid[0:s.h, 0:s.w].astype(F)
    t, u = 1 - y / s.h, x / s.w * 2 - 1
    half = np.clip(0.9 * np.sin(np.clip(t * 0.92 + 0.05, 0, 1) ** 0.75 * np.pi) ** 0.7 + 0.04 * np.sin(t * 40 + seed), 0.05, 0.93)
    fold = np.cos(u * 11 + np.sin(t * 9) * 0.6)
    s.colour[:] = mix(np.array([0.05, 0.004, 0.006], F), np.array([0.46, 0.022, 0.028], F), step(0.02, 0.45, t)[..., None]) * (0.9 + 0.14 * fold)[..., None]
    s.normal[:] = unit(np.stack([0.3 * np.sin(u * 11), np.zeros_like(u), np.ones_like(u)], -1))
    s.alpha[:] = np.clip((half - np.abs(u)) * size * 0.3 + 0.5, 0, 1)
    return s


for i in range(2):
    place(petal(256, i * 2), 1024 + i * 256, 1536)


def bloom(size, count):
    """A handful of red flowers from the side."""
    s = Sheet(size, size)
    p = petal(128, 1).finish()
    p = np.concatenate([p[0], p[2][..., None], p[1]], -1)
    c, n, a = ribbon(48, 256, (0.04, 0.06, 0.02), (0.10, 0.13, 0.04), 0, 3).finish()
    stem = np.concatenate([c, a[..., None], n], -1)
    for k in range(count):
        x, lean, tall = size * rng.uniform(0.3, 0.7), rng.normal(0, 0.22), size * rng.uniform(0.45, 0.8)
        s.put(stem, x, size - 1, tall, lean, 0.12)
        hx, hy = x + tall * np.sin(lean), size - tall * np.cos(lean)
        for j in range(7):
            s.put(p, hx, hy, size * 0.12, (j - 3) * 0.62 + lean, 0.95, (0.2 * (j - 3), 0.4), 0.8 + 0.06 * j)
    return s


place(bloom(512, 9), 1536, 1536)

save('foliage_color', np.concatenate([srgb(atlas_colour), atlas_alpha[..., None]], -1))
save('foliage_normal', unit(atlas_normal) * 0.5 + 0.5)

# ---------------------------------------------------------------- second atlas: the other trees, ferns, moss and litter
atlas_colour[:], atlas_normal[:], atlas_alpha[:] = 0, (0, 0, 1), 0
rng = np.random.default_rng(77)
OCHRES = [(1, 1, 1), (1.25, 1.05, 0.7), (0.8, 0.9, 0.9), (1.1, 0.72, 0.6), (0.72, 0.95, 0.8)]
SAGES = [(1, 1, 1), (0.85, 0.95, 1.05), (1.15, 1.12, 0.95), (0.75, 0.85, 0.85)]
OLIVES = [(1, 1, 1), (1.2, 1.05, 0.8), (0.8, 0.95, 1.0), (1.35, 1.0, 0.6), (0.7, 0.8, 0.75)]
gold = Leaves('LeafSet024', NINE, 'down', (0.27, 0.165, 0.028), 0.35)
olive = Leaves('LeafSet024', NINE, 'down', (0.085, 0.105, 0.028), 0.25)
silver = Leaves('LeafSet013', SIX, 'down', (0.135, 0.175, 0.115), 0.45)
needle = Leaves('LeafSet013', SIX, 'down', (0.030, 0.062, 0.030), 0.3)
moss = Leaves('LeafSet013', SIX, 'down', (0.105, 0.125, 0.050), 0.5)
frond = Leaves('LeafSet013', SIX, 'down', (0.060, 0.120, 0.028), 0.2)
rust = Leaves('LeafSet013', SIX, 'down', (0.165, 0.085, 0.030), 0.4)
ivy = Leaves('LeafSet024', NINE, 'down', (0.034, 0.070, 0.026), 0.2)

place(spray(gold, 512, 112, 28, OCHRES, (0.10, 0.09, 0.075)), 0, 0)
place(spray(gold, 512, 70, 28, OCHRES, (0.10, 0.09, 0.075)), 512, 0)
place(spray(olive, 512, 140, 30, OLIVES), 1024, 0)
place(spray(olive, 512, 92, 32, OLIVES), 1536, 0)


def drape(leaves, size, strands, length, tints, spread=0.40):
    """Strands that hang from the top edge, for weeping boughs and moss."""
    s = Sheet(size, size)
    for i in range(strands):
        x = size * (0.5 + rng.uniform(-spread, spread))
        fall = size * rng.uniform(0.35, 0.95) * (1 - 0.45 * abs(x / size - 0.5) / spread)
        lean, light, tint = rng.normal(0, 0.06), 0.45 + 0.65 * i / strands, np.array(tints[rng.integers(len(tints))])
        y = 6.0
        for j in range(int(fall / (length * 0.33))):
            side = 1 if j % 2 else -1
            s.put(leaves.items[rng.integers(len(leaves.items))], x, y, length * rng.uniform(0.7, 1.15), np.pi - side * rng.uniform(0.15, 0.6), 0.75, (side * 0.4, -0.3), light * rng.uniform(0.8, 1.15), tint, 0.25)
            x += lean * length + rng.normal(0, 1.5)
            y += length * 0.33
            if y + length > size - 6 or not 12 < x < size - 12:
                break
    return s


def pine(size, count):
    """Needles that burst from every shoot, for the flat plates of a pine."""
    s = Sheet(size, size)
    c = size / 2
    for i in range(count):
        a = i * 2.39996
        r = size * 0.36 * np.sqrt((i + 0.5) / count)
        x, y = c + r * np.sin(a), c - r * np.cos(a)
        for j in range(15):
            b = a + rng.normal(0, 1.1)
            s.put(needle.items[rng.integers(6)], x, y, size * rng.uniform(0.075, 0.125), b, 0.28, (0.5 * np.sin(b), 0.5 * np.cos(b)), (0.42 + 0.75 * r / (size * 0.36)) * rng.uniform(0.8, 1.2), (1, 1, 1), 0.12)
    return s


def fern(size, leaves, pairs, lean):
    """One frond, root at the bottom."""
    s = Sheet(size, size)
    for i in range(pairs):
        t = i / pairs
        x, y = size * (0.5 + lean * t * t), size * (0.985 - 0.93 * t)
        l = size * 0.40 * (np.sin(np.pi * min(1, 0.16 + 0.86 * t)) ** 0.8) * (1 - 0.25 * t)
        for side in (-1, 1):
            s.put(leaves.items[rng.integers(6)], x, y, max(l, 8), side * (1.32 - 0.65 * t) + rng.normal(0, 0.05), 0.62, (side * 0.3, 0.35), 0.62 + 0.45 * t + rng.normal(0, 0.05), (1, 1, 1), 0.3)
    for i in range(24):
        t = i / 24
        stick(s, (size * (0.5 + lean * t * t), size * (0.985 - 0.93 * t)), (size * (0.5 + lean * (t + 0.05) ** 2), size * (0.985 - 0.93 * (t + 0.05))), 2.6 * (1 - 0.7 * t), np.array((0.10, 0.09, 0.03), F))
    return s


def carpet(size, sets, count, length):
    """Fallen leaves seen from above."""
    s = Sheet(size, size)
    for i in range(count):
        a, r = rng.random() * 6.283, size * 0.42 * rng.random() ** 0.62
        group, tint = sets[rng.integers(len(sets))]
        s.put(group.items[rng.integers(len(group.items))], size / 2 + r * np.sin(a), size / 2 - r * np.cos(a), length * rng.uniform(0.6, 1.25), rng.random() * 6.283, rng.uniform(0.5, 1), (rng.normal(0, 0.3), rng.normal(0, 0.3)), rng.uniform(0.5, 1.1), tint, 0.45)
    return s


def daisies(size, count):
    """Pale flowers from the side."""
    s = Sheet(size, size)
    c, n, a = ribbon(48, 256, (0.04, 0.06, 0.02), (0.10, 0.13, 0.04), 0, 3).finish()
    stem = np.concatenate([c, a[..., None], n], -1)
    for k in range(count):
        x, lean, tall = size * rng.uniform(0.25, 0.75), rng.normal(0, 0.24), size * rng.uniform(0.4, 0.8)
        s.put(stem, x, size - 1, tall, lean, 0.10)
        hx, hy = x + tall * np.sin(lean), size - tall * np.cos(lean)
        for j in range(9):
            s.put(silver.items[j % 6], hx, hy, size * 0.075, j * 0.698, 0.9, (0, 0.5), 1, (3.6, 3.0, 4.2) if k % 3 else (3.9, 3.2, 2.2), 0.1)
    return s


place(drape(silver, 512, 46, 42, SAGES), 0, 512)
place(spray(silver, 512, 105, 40, SAGES), 512, 512)
place(pine(512, 74), 1024, 512)
place(pine(512, 52), 1536, 512)
place(fern(512, frond, 30, 0.10), 0, 1024)
place(fern(512, frond, 26, -0.14), 512, 1024)
place(drape(moss, 512, 60, 30, SAGES), 1024, 1024)
place(spray(ivy, 512, 150, 26, GREENS), 1536, 1024)
place(fern(512, rust, 24, 0.12), 0, 1536)
place(carpet(512, [(gold, (1, 1, 1)), (gold, (0.7, 0.5, 0.5)), (olive, (1, 0.9, 0.8)), (rust, (1, 1, 1))], 150, 34), 512, 1536)
place(carpet(512, [(crimson, (1, 1, 1)), (crimson, (1.6, 1.8, 1.4)), (rust, (0.8, 0.7, 0.7))], 150, 34), 1024, 1536)
place(daisies(512, 13), 1536, 1536)
save('wild_color', np.concatenate([srgb(atlas_colour), atlas_alpha[..., None]], -1))
save('wild_normal', unit(atlas_normal) * 0.5 + 0.5)

c, n, arm = load('bark_brown_02', 'diff', (1024, 1024)), load('bark_brown_02', 'nor', (1024, 1024)), load('bark_brown_02', 'arm', (1024, 1024))
grey = c.mean(-1, keepdims=True)
save('bark_color', srgb(mix(c, grey, 0.35) * np.array([0.85, 0.82, 0.78], F)))
save('bark_normal', n)
save('bark_orm', arm * [1, 1, 0])
print('TEXTURES foliage wild bark', flush=True)
