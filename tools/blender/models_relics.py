"""Twisted bronze jars, lanterns, the race ring and the pick-up relic, with their two bronze texture sets.
blender -b --python tools/blender/models_relics.py [-- textures jars lanterns ring relic]
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_lib import *  # noqa: E402,F403

SIZE = 2048
BRONZE = {'bronze': baked('bronze')}
ARC = 2 * np.pi * 21.1 / 16  # length of one of the sixteen ring sections
GIRTH = 7.2


# ---------------------------------------------------------------- textures
def soften(h, r):
    for _ in range(2):
        for axis in (0, 1):
            k = np.pad(h, [(r + 1, r) if a == axis else (0, 0) for a in (0, 1)], mode='wrap')
            c = np.cumsum(k, axis=axis, dtype=np.float64)
            n = h.shape[axis]
            h = ((np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis) - np.take(c, np.arange(n), axis)) / (2 * r + 1)).astype(F)
    return h


def plane(scale, seed, kind='fbm'):
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(F) / SIZE
    p = np.stack([x.ravel() * scale[0], y.ravel() * scale[1], np.full(x.size, seed * 0.37, F)], 1)
    return noise(kind, p, 1.0, seed).reshape(SIZE, SIZE)


def bronze_set(name, h, texel, extra_patina, drip, polish=0.85, gilded=0):
    """Colour, normal and roughness of old bronze from a relief h in metres."""
    pits = -0.004 * step(0.9, 2.2, plane((64, 64), 3)) + 0.0016 * plane((32, 32), 5)
    full = h + pits * texel[2]
    n = np.stack([-(np.roll(full, -1, 1) - np.roll(full, 1, 1)) / (2 * texel[0]), (np.roll(full, -1, 0) - np.roll(full, 1, 0)) / (2 * texel[1]), np.ones_like(h)], -1)
    near, wide = h - soften(h, 5), h - soften(h, 28)
    cavity = np.clip(-near / (0.35 * near.std() + 1e-6) * 0.22 - wide / (wide.std() + 1e-6) * 0.45, -1.5, 1.5)
    crest = np.clip(near / (near.std() + 1e-6) * 0.4 + wide / (wide.std() + 1e-6) * 0.4, 0, 1.6)
    grime = plane((16, 16), 7) + 0.6 * plane((32, 32), 9)
    patina = step(0.35, 1.25, cavity + 0.42 * grime + extra_patina + drip * step(0, 2, plane((48, 8), 11)))
    worn = step(0.55, 1.35, crest + 0.22 * plane((24, 24), 13)) * (1 - patina)
    brown = mix(np.array([0.115, 0.050, 0.026], F), np.array([0.21, 0.098, 0.043], F), step(-1.5, 1.5, plane((24, 24), 15))[..., None])
    gold = np.array([0.60, 0.36, 0.145], F)
    gilded = np.asarray(gilded, F) * np.ones_like(h)  # the race ring: brighter, and not fully metallic so it holds up under a grey sky
    brown = mix(brown, np.array([0.50, 0.275, 0.085], F), (0.85 * gilded)[..., None])
    gold = mix(gold, np.array([0.95, 0.66, 0.27], F), gilded[..., None])
    green = mix(np.array([0.060, 0.150, 0.105], F), np.array([0.16, 0.31, 0.22], F), step(-1.2, 1.8, plane((32, 32), 17))[..., None])
    c = mix(mix(brown, gold, (polish * worn)[..., None]), green, (0.92 * patina)[..., None])
    c = c * (1 - 0.45 * step(0.7, 1.5, cavity))[..., None]
    rough = np.clip(mix(mix(0.42, 0.27, worn), 0.82, patina) + 0.05 * plane((64, 64), 19), 0.2, 0.95)
    ao = np.clip(1 - 0.55 * step(0.1, 1.5, cavity), 0, 1)
    save(name + '_color', srgb(c))
    save(name + '_normal', unit(n) * 0.5 + 0.5)
    save(name + '_orm', np.stack([ao, rough, (1 - 0.95 * patina) * (1 - 0.4 * gilded)], -1))
    print('TEXTURES', name, flush=True)


def swell(d, width, height):
    """Rounded rib around a line at distance d."""
    return height * np.sqrt(np.clip(1 - (d / width) ** 2, 0, 1))


def textures():
    # Jars: four flutes across, 12 m up. u follows the flutes, so patina always sits in the grooves.
    y, x = np.mgrid[0:SIZE, 0:SIZE].astype(F) / SIZE
    phase = np.mod(x * 4, 1)
    flute = np.abs(np.sin(phase * np.pi)) ** 0.8
    hammered = plane((48, 32), 21, 'near')
    lines = 0.02 * (np.exp(-((phase - 0.5) / 0.05) ** 2) - 0.7 * np.exp(-((np.abs(phase - 0.5) - 0.13) / 0.03) ** 2))
    h = 0.30 * flute + lines + 0.012 * hammered + 0.03 * plane((8, 24), 23)
    bronze_set('jar', h, (12 / SIZE, 12 / SIZE, 6), 0.10, 0.45, 0.5)

    # Ornament sheet: rows 0..1/2 are one ring section, the rest is plain old bronze, 4 m wide.
    s, r = x * ARC, y * 2 * GIRTH
    h = 0.012 * plane((24, 48), 25)
    for sign in (0, 1):  # the band is the same on both faces
        g = r if not sign else GIRTH - r
        rope = np.mod(s / (ARC / 14) + (g - 0.55) * 1.3, 1)
        h += np.where((g > 0.25) & (g < 0.85), 0.085 * np.sqrt(np.abs(np.sin(rope * np.pi))) * np.sqrt(np.clip(1 - ((g - 0.55) / 0.31) ** 2, 0, 1)), 0)
        for line in (0.98, 2.62):
            h += swell(g - line, 0.07, 0.05)
        middle, wave = 1.80, 2 * np.pi / ARC * 2
        stem = g - middle - 0.36 * np.sin(s * wave)
        h = np.maximum(h, swell(stem / np.sqrt(1 + (0.36 * wave * np.cos(s * wave)) ** 2), 0.065, 0.075))
        for k in range(4):
            c, up = (k + 0.5) * ARC / 4, 1 if k % 2 == 0 else -1
            ds = np.mod(s - c + ARC / 2, ARC) - ARC / 2
            dg = g - middle + up * 0.10
            rr, a = np.hypot(ds, dg), np.arctan2(dg * up, ds)
            curl = np.mod(np.log(np.maximum(rr, 0.02) / 0.4) * 1.15 + a / (2 * np.pi), 1) - 0.5
            h = np.maximum(h, np.where(rr < 0.40, swell(curl * rr * 0.9, 0.05 + 0.09 * rr, 0.085), 0))
            h = np.maximum(h, swell(rr, 0.085, 0.12))
            for j, (turn, long) in enumerate(((0.5, 0.52), (1.15, 0.42), (2.0, 0.46), (2.7, 0.40))):
                ca, sa = np.cos(turn), np.sin(turn) * up
                px, py = ds * ca + dg * sa - 0.40, -ds * sa + dg * ca
                t = np.clip(px / long, 0, 1)
                half = 0.13 * np.sin(np.pi * t ** 0.8) + 1e-3
                leaf = np.where((px > 0) & (px < long), swell(py, half, 0.07) * (0.55 + 0.45 * np.clip(np.abs(py) / half, 0, 1)), 0)
                h = np.maximum(h, leaf)
        bead = np.mod(s / (ARC / 26), 1) - 0.5
        h = np.maximum(h, 0.07 * np.sqrt(np.clip(1 - (bead / 0.42) ** 2 - ((g - 2.95) / 0.14) ** 2, 0, 1)))
    lower = y >= 0.5
    plain = 0.010 * plane((24, 48), 27) + 0.02 * plane((40, 80), 29, 'near')
    h = np.where(lower, plain, h)
    bronze_set('bronze', h, (ARC / SIZE, 2 * GIRTH / SIZE, 1.5), np.where(lower, 0.12, -0.75), 0.15, 0.95, np.where(lower, 0, 1))


# ---------------------------------------------------------------- parts
def surface(material, grid, uv, angle=40, wrap=True):
    """Mesh of a grid of points (rows, columns, 3), outward side by orientation of the closed shape."""
    rows, cols = grid.shape[:2]
    m = cols - 1 if wrap else cols
    i, j = np.meshgrid(np.arange(rows - 1), np.arange(cols - 1), indexing='ij')
    i, j = i.ravel(), j.ravel()
    point = lambda a, b: a * m + b % m if wrap else a * m + b
    corner = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
    ids, uvs = np.stack([point(a, b) for a, b in corner], 1), np.stack([uv[a, b] for a, b in corner], 1)
    pick = np.array([[0, 1, 2], [0, 2, 3]])
    t, cu = ids[:, pick].reshape(-1, 3), uvs[:, pick].reshape(-1, 3, 2)
    v = grid[:, :m].reshape(-1, 3)
    keep = (t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (np.linalg.norm(np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]), axis=1) > 1e-9)
    t, cu = t[keep], cu[keep]
    if volume(v - v.mean(0), t) < 0:
        t, cu = t[:, ::-1], cu[:, ::-1]
    return Part(material, **weld(v, t, corner_normals(v, t, angle), cu))


def lathe(material, profile, sides, uv_low=0.5, angle=35, metres=4.0, turn=0.0, twist=0.0):
    """Turned shape from (radius, y) pairs, mapped on the plain half of the bronze sheet."""
    p = np.asarray(profile, float)
    a = np.linspace(0, 2 * np.pi, sides + 1) + turn
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    t = (a[None] + twist * p[:, 1:2])
    grid = np.stack([p[:, :1] * np.cos(t), np.broadcast_to(p[:, 1:2], t.shape), p[:, :1] * np.sin(t)], -1)
    around = max(0.25, 2 * np.pi * p[:, 0].max() / metres)
    uv = np.stack([np.broadcast_to(np.linspace(0, around, sides + 1), t.shape), np.broadcast_to(uv_low + 0.02 + np.mod(s, 6.5)[:, None] / (2 * GIRTH) * 0.96, t.shape)], -1)
    return surface(material, grid, uv, angle)


def hoop(material, radius, thick, sides, around, turn=None, at=(0, 0, 0), flat=1.0):
    """Ring standing in the XY plane."""
    a, b = np.linspace(0, 2 * np.pi, sides + 1), np.linspace(0, 2 * np.pi, around + 1)
    r = radius + thick * np.cos(b)[None]
    grid = np.stack([r * np.cos(a)[:, None], r * np.sin(a)[:, None], np.broadcast_to(thick * flat * np.sin(b)[None], (sides + 1, around + 1))], -1)
    uv = np.stack([np.broadcast_to(a[:, None] * radius / 4, grid.shape[:2]), np.broadcast_to(0.55 + 0.1 * b[None] / 6.283, grid.shape[:2])], -1)
    p = surface(material, grid, uv, 60)
    return p.moved(turn, at)


def shade(parts, reach):
    """Bake occlusion over all parts together."""
    v = np.concatenate([p.v for p in parts])
    t = np.concatenate([p.t + o for p, o in zip(parts, np.cumsum([0] + [len(p.v) for p in parts]))])
    ao, k = vertex_occlusion(v, t, reach), 0
    for p in parts:
        p.col[:, 2] = np.clip(0.12 + 0.95 * ao[k:k + len(p.v)], 0, 1)
        k += len(p.v)
    return parts


# ---------------------------------------------------------------- jars
FLUTES = 16


def jar_parts(profile, twist, depth, turn, by, sides, rows, inner=7):
    """profile: (t along the axis 0..1, radius) knots, foot first. Length 32 m along +Y before turning."""
    k = np.asarray(profile, float)
    t = np.linspace(0, 1, rows)
    t = np.interp(t, [0, 0.82, 1], [0, 0.80, 1])
    # smooth curve through the knots
    slopes = np.gradient(k[:, 1], k[:, 0])
    i = np.clip(np.searchsorted(k[:, 0], t, 'right') - 1, 0, len(k) - 2)
    h = k[i + 1, 0] - k[i, 0]
    x = (t - k[i, 0]) / h
    r = (2*x**3-3*x**2+1)*k[i, 1] + (x**3-2*x**2+x)*h*slopes[i] + (-2*x**3+3*x**2)*k[i+1, 1] + (x**3-x**2)*h*slopes[i+1]
    y = t * 32
    fade = step(0.0, 0.05, t) * (1 - step(0.86, 0.915, t))
    a = np.linspace(0, 2 * np.pi, sides + 1)
    turned = twist(t)
    ridge = np.abs(np.sin(a[None] * FLUTES / 2)) ** 0.7 - 0.62
    rr = r[:, None] + depth * ridge * (fade * np.clip(r / r.max(), 0.35, 1))[:, None]
    angle = a[None] + turned[:, None]
    grid = np.stack([rr * np.cos(angle), np.broadcast_to(y[:, None], rr.shape), rr * np.sin(angle)], -1)
    s = np.concatenate([[0], np.cumsum(np.hypot(np.diff(y), np.diff(r)))])
    uv = np.stack([np.broadcast_to(a / (2 * np.pi) * FLUTES / 4, rr.shape), np.broadcast_to(-s[:, None] / 12, rr.shape)], -1)
    # rolled lip, then down inside the neck
    lip, neck = r[-1], []
    for q in np.linspace(0, np.pi, 5)[1:]:
        neck.append((lip - 0.55 * (1 - np.cos(q)), y[-1] + 0.62 * np.sin(q)))
    neck += [(lip - 1.15 + 0.12 * j ** 1.8, y[-1] - 1.1 * j) for j in range(1, inner)] + [(0.01, y[-1] - 1.1 * inner)]
    neck = np.array(neck)
    ang = a[None] + turned[-1]
    extra = np.stack([neck[:, :1] * np.cos(ang), np.broadcast_to(neck[:, 1:], (len(neck), sides + 1)), neck[:, :1] * np.sin(ang)], -1)
    extra_uv = np.stack([np.broadcast_to(a / (2 * np.pi) * FLUTES / 4, extra.shape[:2]), np.broadcast_to(-(s[-1] + np.arange(1, len(neck) + 1)[:, None]) / 12, extra.shape[:2])], -1)
    foot = np.zeros((1, sides + 1, 3))
    foot[..., 1] = 0.6
    grid, uv = np.concatenate([foot, grid, extra]), np.concatenate([uv[:1] + [0, 0.1], uv, extra_uv])
    p = surface('jar', grid.astype(F), uv, 75)
    return p.moved(turn, by)


def jars():
    lying = dict(profile=[(0, 1.0), (0.10, 1.9), (0.28, 3.4), (0.48, 5.8), (0.66, 7.5), (0.80, 6.9), (0.88, 4.3), (0.925, 3.0), (0.965, 3.1), (1.0, 3.9)],
                 twist=lambda t: 4.6 * t ** 1.15 - 0.4 * np.sin(t * 6), depth=0.85, turn=rotation((0, 1, 0), 0.0) @ rotation((0, 0, 1), np.radians(66)), by=(15.2, 2.2, 0))
    standing = dict(profile=[(0, 4.2), (0.06, 5.1), (0.22, 5.9), (0.38, 4.9), (0.48, 4.5), (0.62, 5.6), (0.78, 6.5), (0.87, 5.6), (0.925, 3.7), (0.96, 3.3), (1.0, 4.2)],
                    twist=lambda t: 4.4 * np.abs(t - 0.45) ** 1.25, depth=0.95, turn=rotation((0, 0, 1), np.radians(-7)), by=(-1.6, -0.9, 0))
    for name, plan in (('jar_lying', lying), ('jar_standing', standing)):
        levels = [jar_parts(**plan, sides=s, rows=n) for s, n in ((160, 74), (80, 32), (32, 15))]
        size = np.ptp(levels[0].v, axis=0)
        grow = 32 / (size[0] if name == 'jar_lying' else levels[0].v[:, 1].max())
        for p in levels:
            p.v *= grow
        turn = plan['turn']
        at = lambda t, r=0: ((np.array([0, t * 32, 0]) @ turn.T) + plan['by']) * grow
        if name == 'jar_lying':
            solids = [ball(at(0.68), 7.2 * grow), ball(at(0.52), 5.9 * grow), pill(at(0.05), at(0.4), 2.9 * grow), pill(at(0.86), at(0.98), 3.6 * grow)]
        else:
            solids = [pill(at(0.12), at(0.34), 5.4 * grow), pill(at(0.6), at(0.82), 5.9 * grow), pill(at(0.9), at(0.98), 3.8 * grow)]
        export(name, [shade([p], 7) for p in levels], {'jar': baked('jar')}, solids)


# ---------------------------------------------------------------- lanterns
GLASS = {'glass': {'tint': [0.10, 0.20, 0.21], 'rough': 0.16, 'metal': 0.0, 'glow': [0.05, 0.13, 0.13]}}


def bars(points, wide, sides=4):
    return tube('bronze', points, [wide] * len(points), sides, (4, 14.4), 0)


def plainly(part):
    """Move tube uvs onto the plain half of the sheet."""
    part.uv[:, 1] = 0.55 + np.mod(part.uv[:, 1], 0.4)
    return part


def lanterns():
    def street(sides, detail):
        turn = np.pi / sides
        roof = [(0.0, 1.25), (0.045, 1.22), (0.075, 1.15), (0.03, 1.07), (0.06, 1.0), (0.13, 0.95), (0.10, 0.90), (0.20, 0.80), (0.44, 0.62), (0.56, 0.54), (0.58, 0.47), (0.50, 0.46), (0.47, 0.42)]
        base = [(0.32, -0.62), (0.37, -0.65), (0.37, -0.72), (0.27, -0.77), (0.16, -0.84), (0.20, -0.92), (0.12, -1.0), (0.05, -1.08), (0.09, -1.15), (0.0, -1.25)]
        if not detail:
            roof, base = roof[::4] + [roof[-1]], base[::3]
        parts = [lathe('bronze', roof, sides, turn=turn, angle=25), lathe('bronze', base, sides, turn=turn, angle=25), lathe('glass', [(0.44, 0.44), (0.29, -0.64)], sides, turn=turn, angle=10)]
        if detail:
            for k in range(sides):
                a = turn + k * 2 * np.pi / sides
                d = np.array([np.cos(a), 0, np.sin(a)])
                parts.append(plainly(bars([d * 0.465 + [0, 0.44, 0], d * 0.315 + [0, -0.64, 0]], 0.028 if detail > 1 else 0.034)))
                if detail > 1:
                    b = a + 2 * np.pi / sides
                    e = np.array([np.cos(b), 0, np.sin(b)])
                    parts.append(plainly(bars([d * 0.42 + [0, 0.10, 0], e * 0.42 + [0, 0.10, 0]], 0.014)))
                    parts.append(plainly(bars([d * 0.58 + [0, 0.50, 0], d * 0.70 + [0, 0.60, 0], d * 0.66 + [0, 0.70, 0]], 0.018)))
        return parts

    def urn(sides, detail):
        lid = [(0.0, 1.25), (0.05, 1.21), (0.08, 1.14), (0.04, 1.06), (0.10, 1.02), (0.15, 0.93), (0.10, 0.85), (0.08, 0.80), (0.24, 0.74), (0.40, 0.62), (0.47, 0.50), (0.44, 0.44)]
        foot = [(0.44, -0.10), (0.48, -0.14), (0.46, -0.20), (0.36, -0.36), (0.19, -0.50), (0.12, -0.58), (0.22, -0.66), (0.26, -0.75), (0.18, -0.86), (0.08, -0.94), (0.14, -1.02), (0.16, -1.10), (0.07, -1.19), (0.0, -1.25)]
        if not detail:
            lid, foot = lid[::4] + [lid[-1]], foot[::4] + [foot[-1]]
        parts = [lathe('bronze', lid, sides, angle=40), lathe('bronze', foot, sides, angle=40), lathe('glass', [(0.42, 0.46), (0.47, 0.2), (0.42, -0.12)], sides, angle=60)]
        if detail:
            for k in range(6):
                a = k * np.pi / 3
                d = np.array([np.cos(a), 0, np.sin(a)])
                parts.append(plainly(bars([d * 0.45 + [0, 0.46, 0], d * 0.505 + [0, 0.18, 0], d * 0.45 + [0, -0.12, 0]], 0.024)))
                if detail > 1:
                    parts.append(plainly(bars([d * 0.30 + [0, -0.45, 0], d * 0.52 + [0, -0.42, 0], d * 0.55 + [0, -0.28, 0], d * 0.46 + [0, -0.2, 0]], 0.02)))
        return parts

    export('lantern_1', [shade(street(6, 2), 0.6), shade(street(6, 1), 0.6), street(5, 0)], {**BRONZE, **GLASS}, [pill((0, -0.7, 0), (0, 0.7, 0), 0.5)])
    export('lantern_2', [shade(urn(14, 2), 0.6), shade(urn(8, 1), 0.6), urn(5, 0)], {**BRONZE, **GLASS}, [pill((0, -0.7, 0), (0, 0.7, 0), 0.45)])


# ---------------------------------------------------------------- race ring
GLOW = {'glow': {'tint': [1.0, 0.86, 0.60], 'rough': 0.4, 'metal': 0.0, 'glow': [1.0, 0.62, 0.24], 'strength': 3}}


def ring():
    """Bronze hoop in the XY plane, flown through along Z. Clear radius 20 m."""
    # cross-section: (radius, z, girth coordinate), outer rim first, front face, inner lip
    half = [(22.45, 0.0, 0.0), (22.42, 0.30, 0.30), (22.20, 0.62, 0.62), (21.95, 0.80, 0.92), (21.55, 0.95, 1.32), (21.10, 1.00, 1.80), (20.74, 1.00, 2.24), (20.50, 0.95, 2.62), (20.32, 0.86, 2.92), (20.30, 0.74, 3.20)]
    back = [(r, -z, GIRTH - g) for r, z, g in half[::-1][:-1]] + [(22.45, 0.0, GIRTH)]

    def band(steps, pick):
        section = np.array([half[k] for k in pick] + [back[len(half) - 1 - k] if k else back[-1] for k in pick[::-1]])
        a = np.linspace(0, 2 * np.pi, 16 * steps + 1)
        grid = np.stack([section[None, :, 0] * np.cos(a)[:, None], section[None, :, 0] * np.sin(a)[:, None], np.broadcast_to(section[None, :, 1], (len(a), len(section)))], -1)
        uv = np.stack([np.broadcast_to((a / (2 * np.pi) * 16)[:, None], grid.shape[:2]), np.broadcast_to(section[None, :, 2] / (2 * GIRTH), grid.shape[:2])], -1)
        # the section is open along the glow channel
        p = surface('bronze', grid.astype(F), uv, 50, wrap=False)
        outward = p.v - np.stack([p.v[:, 0], p.v[:, 1], p.v[:, 2] * 0], 1) * (21.2 / np.maximum(np.hypot(p.v[:, 0], p.v[:, 1]), 1))[:, None]
        if (p.n * outward).sum(1).mean() < 0:
            p.t, p.n = p.t[:, ::-1], -p.n
        return p

    def light(steps):
        a = np.linspace(0, 2 * np.pi, 16 * steps + 1)
        grid = np.stack([np.stack([r * np.cos(a), r * np.sin(a), np.full(len(a), z)], 1) for r, z in ((20.34, 0.80), (20.10, 0.55), (20.10, -0.55), (20.34, -0.80))], 1)
        p = surface('glow', grid.astype(F), np.zeros(grid.shape[:2] + (2,)), 80, wrap=False)
        if (p.n[:, :2] * p.v[:, :2]).sum(1).mean() > 0:
            p.t, p.n = p.t[:, ::-1], -p.n
        return p

    def ornaments(detail):
        parts = []
        for k in range(16):
            a, big = k * np.pi / 8 + np.pi / 16, k % 4 == 1
            turn = rotation((0, 0, 1), a - np.pi / 2)
            size = 1.45 if big else 0.9
            top = [(0.0, 1.55), (0.05, 1.40), (0.13, 1.18), (0.09, 1.02), (0.20, 0.90), (0.26, 0.74), (0.17, 0.60), (0.22, 0.48), (0.46, 0.34), (0.56, 0.14), (0.60, -0.1)]
            finial = lathe('bronze', top if detail > 1 else top[::3] + [top[-1]], 12 if detail > 1 else 6, angle=45)
            parts.append(finial.moved(turn, np.array([np.cos(a), np.sin(a), 0]) * 22.25, size))
            for z in (1, -1):
                boss = lathe('bronze', [(0.0, 0.34), (0.16, 0.31), (0.25, 0.20), (0.27, 0.12), (0.40, 0.14), (0.47, 0.06), (0.50, -0.05)] if detail > 1 else [(0.0, 0.33), (0.27, 0.14), (0.5, -0.05)], 14 if detail > 1 else 6, angle=45)
                face = rotation((1, 0, 0), np.pi / 2 * z)
                parts.append(boss.moved(face, np.array([np.cos(a) * 21.05, np.sin(a) * 21.05, 0.97 * z]), size * 1.15))
                if big and detail:
                    gem = lathe('glow', [(0.0, 0.18), (0.15, 0.10), (0.2, -0.02)], 8 if detail > 1 else 5, angle=30)
                    parts.append(gem.moved(face, np.array([np.cos(a) * 21.05, np.sin(a) * 21.05, (0.97 + 0.42) * z]), size * 1.1))
            if big and detail:
                for side in (1, -1):  # curled wings beside the large finials
                    q = np.linspace(0, 1, 9 if detail > 1 else 5)
                    s = side * (0.5 + 2.6 * q - 0.35 * np.sin(q * np.pi * 1.6))
                    rise = 0.25 + 1.15 * np.sin(q * np.pi * 0.86) ** 1.1
                    path = np.stack([s, 22.3 + rise - s ** 2 / 44, 0 * q], 1) @ turn.T
                    parts.append(plainly(tube('bronze', path, 0.27 * (1 - 0.8 * q) + 0.03, 8 if detail > 1 else 4, (4, 14.4), 0)))
        return parts

    everything = list(range(10))
    export('ring', [shade([band(12, everything), light(8)] + ornaments(2), 1.2), shade([band(5, [0, 2, 4, 5, 7, 9]), light(4)] + ornaments(1), 1.2), [band(2, [0, 3, 6, 9]), light(2)] + ornaments(0)],
           {**BRONZE, **GLOW}, [pill(np.array([np.cos(a), np.sin(a), 0]) * 21.3, np.array([np.cos(a + np.pi / 12), np.sin(a + np.pi / 12), 0]) * 21.3, 1.05) for a in np.arange(24) * np.pi / 12])


def relic():
    """Pick-up: a cut crystal held by three bronze hoops."""
    def build(detail):
        around, sides = ((40, 8), (18, 5), (9, 3))[detail]
        crystal = lathe('glow', [(0.0, 0.62), (0.24, 0.26), (0.30, 0.05), (0.27, -0.12), (0.0, -0.66)], (8, 6, 4)[detail], angle=5)
        parts = [crystal, hoop('bronze', 1.10, 0.070, around, sides, None, flat=2.2), hoop('bronze', 0.94, 0.045, around, sides, rotation((0, 1, 0), 1.25) @ rotation((1, 0, 0), 0.5), flat=1.6),
                 hoop('bronze', 0.80, 0.036, around, sides, rotation((1, 0, 0), 1.35), flat=1.6)]
        for s in (1, -1):
            cap = lathe('bronze', [(0.0, 0.34), (0.03, 0.27), (0.07, 0.20), (0.04, 0.14), (0.11, 0.08), (0.15, 0.0), (0.10, -0.09), (0.0, -0.10)] if detail < 2 else [(0, 0.34), (0.13, 0.0), (0, -0.1)], (10, 6, 4)[detail], angle=40)
            parts.append(cap.moved(np.diag([1, s, s]).astype(F), (0, s * 1.06, 0)))
            if detail < 2:
                claw = [[0, s * 0.98, 0], [0.12, s * 0.80, 0], [0.10, s * 0.55, 0]]
                parts += [plainly(tube('bronze', np.array(claw) @ rotation((0, 1, 0), a).T, [0.05, 0.035, 0.012], 5, (4, 14.4), 0)) for a in np.arange(3) * 2.094]
        scale = 1.25 / 1.40
        return [p.moved(size=scale) for p in parts]

    export('relic', [shade(build(0), 0.5), shade(build(1), 0.5), build(2)], {**BRONZE, **GLOW}, [ball((0, 0, 0), 1.2)])


clear()
for job in wanted(['textures', 'jars', 'lanterns', 'ring', 'relic']):
    globals()[job]()
