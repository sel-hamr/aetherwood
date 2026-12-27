"""Basalt pillar walls and the great arch over the route. Needs `basalt` from models_tiles.py.
blender -b --python tools/blender/models_basalt.py [-- pillars_1 pillars_2 pillars_3 pillar_arch]
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from models_lib import *  # noqa: E402,F403

TILE = 10.0


def cells(rng, half_x, half_z, pitch):
    """Slightly irregular honeycomb: centres, corner polygons and, per edge, the neighbour behind it."""
    pts = []
    rows = int(np.ceil((half_z + 3 * pitch) / (pitch * 0.866)))
    cols = int(np.ceil((half_x + 3 * pitch) / pitch))
    for j in range(-rows, rows + 1):
        for i in range(-cols, cols + 1):
            pts.append([(i + 0.5 * (j % 2)) * pitch, j * pitch * 0.866])
    pts = np.array(pts) + rng.normal(0, 0.12 * pitch, (len(pts), 2))
    polys, links = [], []
    for k, p in enumerate(pts):
        d = ((pts - p) ** 2).sum(1)
        near = np.argsort(d)[1:13]
        poly = [(p + 2 * pitch * np.array([np.cos(a), np.sin(a)]), -1) for a in np.arange(8) * np.pi / 4]
        for q in near:
            n, m = pts[q] - p, (pts[q] + p) / 2
            out = []
            for (a, tag), (b, _) in zip(poly, poly[1:] + poly[:1]):
                da, db = (a - m) @ n, (b - m) @ n
                if da <= 0:
                    out.append((a, tag))
                if (da < 0) != (db < 0):
                    x = a + (b - a) * da / (da - db)
                    out.append((x, q) if da <= 0 else (x, tag))
            poly = out
        polys.append(np.array([a for a, _ in poly]))
        links.append(np.array([t for _, t in poly]))
    return pts, polys, links


def prism(poly, bottoms, top, cuts, rng, bevel, tip, cap_bottom):
    """One column. bottoms: where each side starts; cuts: heights of the joints; tip: slant of the broken top."""
    n = len(poly)
    centre = poly.mean(0)
    shrunk = centre + (poly - centre) * 0.997
    if bevel:
        ring, face = [], []
        for k in range(n):
            a, b, c = shrunk[k - 1], shrunk[k], shrunk[(k + 1) % n]
            ra, rc = min(0.16, 0.25 * np.linalg.norm(a - b)), min(0.16, 0.25 * np.linalg.norm(c - b))
            ring += [b + unit(a - b) * ra, b + unit(c - b) * rc]
            face += [(k - 1) % n, k]
        ring = np.array(ring)
    else:
        ring, face = shrunk, list(range(n))
    m = len(ring)
    v, nn, uv, t = [], [], [], []
    shift = rng.random(2) * 7

    def add(p, q, w):
        v.append(p), nn.append(q), uv.append(w)
        return len(v) - 1

    edges = [(k, (k + 1) % m) for k in range(m)]
    length = np.array([np.linalg.norm(ring[b] - ring[a]) for a, b in edges])
    run = np.concatenate([[0], np.cumsum(length)])
    out = np.array([unit(np.array([ring[b][1] - ring[a][1], ring[a][0] - ring[b][0]])) for a, b in edges])
    if (out[0] @ ((ring[0] + ring[1 % m]) / 2 - centre)) < 0:
        out = -out
    levels = [c for c in cuts if c < top - 1.2] + [top]
    low_all = bottoms.min()
    offset = [rng.normal(0, 0.018, 2) for _ in levels]
    slant = lambda q: tip @ (q - centre)
    for s, high in enumerate(levels):
        low = levels[s - 1] if s else None
        for k, (a, b) in enumerate(edges):
            side = face[b] if bevel else k
            if bevel and k % 2 == 0:
                start = min(bottoms[face[a]], bottoms[face[b]])
                na, nb = unit(out[k - 1] + 0.35 * out[k]), unit(out[(k + 1) % m] + 0.35 * out[k])
            else:
                start = bottoms[side]
                na = nb = out[k]
            y0 = start if low is None else max(start, low - 0.12)
            if y0 >= high - 0.05:
                continue
            pa, pb = ring[a] + offset[s], ring[b] + offset[s]
            ha, hb = (high + slant(ring[a]), high + slant(ring[b])) if high == top else (high, high)
            la, lb = (y0 + slant(ring[a]), y0 + slant(ring[b])) if low is None and cap_bottom else (y0, y0)
            i = [add([p[0], y, p[1]], [q[0], 0, q[1]], [(run[k] + e * length[k]) / TILE + shift[0], shift[1] - y / TILE + 0.13 * s])
                 for p, q, y, e in ((pa, na, la, 0), (pb, nb, lb, 1), (pb, nb, hb, 1), (pa, na, ha, 0))]
            t += [[i[0], i[1], i[2]], [i[0], i[2], i[3]]]
    tops = [(top, 1, offset[-1])] + ([(low_all, -1, offset[0])] if cap_bottom else [])
    for y, sign, o in tops:
        inset = 0.10 if bevel and sign > 0 else 0
        up = unit(np.array([-tip[0], 1, -tip[1]]) * sign)
        rim = [add([ring[k][0] + o[0], y + slant(ring[k]), ring[k][1] + o[1]], unit(up + (0.55 * np.array([ring[k][0] - centre[0], 0, ring[k][1] - centre[1]]) if inset else 0)), ring[k] / TILE + shift) for k in range(m)]
        inner = rim
        if inset:
            inner = [add([p[0] + o[0], y + slant(p) + inset, p[1] + o[1]], up, p / TILE + shift) for p in centre + (ring - centre) * 0.86]
            for a, b in edges:
                t += [[rim[a], rim[b], inner[b]], [rim[a], inner[b], inner[a]]]
        t += [[inner[0], inner[k], inner[k + 1]] for k in range(1, m - 1)]
    v, nn, uv, t = np.array(v, F), np.array(nn, F), np.array(uv, F), np.array(t)
    if not len(t):
        return None
    wrong = (np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]) * nn[t].mean(1)).sum(1) < 0
    t[wrong] = t[wrong][:, ::-1]
    return Part('basalt', v, t, nn, uv)


def field(seed, half_x, half_z, pitch, top, under, bevel, joints):
    """All columns of a wall. top(p) gives the height or 0 for no column; under(p) the lower end or 0 for the ground."""
    rng = np.random.default_rng(seed)
    pts, polys, links = cells(rng, half_x, half_z, pitch)
    high, low = top(pts), under(pts)
    exists = (high > 1) & (high > low + 2)
    parts = []
    jitter = rng.random(len(pts))
    for k in np.nonzero(exists)[0]:
        q = links[k]
        behind = (q >= 0) & exists[q]
        same_low = np.where(behind, low[q] <= low[k] + 0.3, False)
        starts = np.where(same_low, np.maximum(low[k], np.minimum(high[q], high[k]) - 1.0), low[k])
        if low[k] <= 0:
            starts = np.where(starts <= 0, -2.0, starts)
        cuts = np.cumsum(rng.uniform(*joints, 40)) + low[k] if joints else []
        tip = rng.normal(0, 0.10, 2) * (1 if jitter[k] < 0.75 else 3)
        p = prism(polys[k], starts, high[k], cuts, rng, bevel, tip, low[k] > 0)
        if p is not None:
            parts.append(p)
    return parts, pts[exists], high[exists], low[exists]


def shade(parts, reach):
    """Occlusion baked per vertex."""
    p = join(parts)[0]
    p.col[:, 2] = np.clip(0.10 + 0.95 * vertex_occlusion(p.v, p.t, reach), 0, 1)
    p.col[:, 1] = 0.5
    return [p]


def boxes(pts, high, low, step_x, step_z, half_x, half_z, gate=0.0):
    """Blocks that follow the skyline."""
    out = []
    nx, nz = max(1, round(2 * half_x / step_x)), max(1, round(2 * half_z / step_z))
    for i in range(nx):
        for j in range(nz):
            x0, z0 = -half_x + i * 2 * half_x / nx, -half_z + j * 2 * half_z / nz
            w, d = 2 * half_x / nx, 2 * half_z / nz
            on = (pts[:, 0] >= x0) & (pts[:, 0] < x0 + w) & (pts[:, 1] >= z0) & (pts[:, 1] < z0 + d)
            if on.sum() < 2:
                continue
            a, b = np.median(low[on]) if (low[on] > 0).mean() > 0.5 else 0.0, np.quantile(high[on], 0.75)
            c, r = pts[on].mean(0), np.ptp(pts[on], axis=0) / 2 + 0.9
            if a <= 0 and abs(c[0]) - r[0] < gate:  # piers stay beside the passage
                far = abs(c[0]) + r[0]
                c[0], r[0] = np.sign(c[0]) * (far + gate) / 2, (far - gate) / 2
            out.append(block([c[0], (a + b) / 2, c[1]], [r[0], (b - a) / 2, r[1]]))
    return out


def plane(pts, scale, seed, kind='soft'):
    return noise(kind, np.stack([pts[:, 0], pts[:, 0] * 0, pts[:, 1]], 1), scale, seed)


def wall(name, seed, half_x, half_z, tall):
    def top(p):
        edge = 1 - np.maximum(np.abs(p[:, 0] / half_x) ** 3, np.abs(p[:, 1] / half_z) ** 2.5) + 0.22 * plane(p, 9, seed)
        spires = np.clip(0.5 + 0.34 * plane(p, 13, seed + 1) + 0.16 * plane(p, 5, seed + 2, 'facet') * 2, 0, 1)
        h = tall * (0.34 + 0.66 * spires ** 1.3) * step(-0.05, 0.55, edge) ** 0.8
        h = h + 0.035 * tall * plane(p, 1.7, seed + 3, 'cell') + 3.5 * (plane(p, 2.2, seed + 6) > 1.3)
        h = np.where(edge < -0.02, 0, h)
        return h

    ground = lambda p: np.zeros(len(p))
    parts, pts, high, low = field(seed, half_x, half_z, 2.05, top, ground, True, (4.5, 13))
    k = tall / max(p.v[:, 1].max() for p in parts)
    grow = lambda ps: [Part(p.material, p.v * [1, k, 1], p.t, p.n, p.uv, col=p.col) for p in ps]
    middle, *_ = field(seed, half_x, half_z, 2.05, top, ground, False, None)
    far, *_ = field(seed, half_x, half_z, 4.6, top, ground, False, None)
    export(name, [shade(grow(x), 9) for x in (parts, middle, far)], {'basalt': baked('basalt')}, boxes(pts, high * k, low * k, 9, 9, half_x, half_z))


def pillar_arch():
    """Two piers and a hanging bridge of columns. Clear space: 100 m wide, 90 m tall, along Z."""
    hx, hz = 84, 19

    def under(p):
        x = np.abs(p[:, 0])
        hang = 95 + 13 * np.sqrt(np.clip(1 - (x / 56) ** 2, 0, 1)) - 9 * step(0.3, 1.6, plane(p, 11, 5)) + 2.2 * plane(p, 1.7, 8, 'cell') + 0.10 * p[:, 1] ** 2 / 10
        hang = np.maximum(hang, 91.5)
        return np.where(x < 53.2, hang, 0)

    def top(p):
        x = np.abs(p[:, 0])
        width = hz * (0.78 + 0.22 * step(30, 66, x)) * (1 + 0.10 * plane(p, 12, 3))
        edge = 1 - np.maximum(np.abs(p[:, 1]) / width, np.maximum(x - 66, 0) / (hx - 66 + 2 * plane(p, 8, 9)))
        h = 117 + 8 * plane(p, 17, 2) + 5 * plane(p, 6, 4) + 4 * plane(p, 1.7, 3, 'cell') + 7 * np.exp(-((p[:, 0] - 38) / 16) ** 2)
        h = np.minimum(h * mix(1, 0.62, step(62, 86, x + 5 * plane(p, 7, 6))), 130)
        h = h - (1 - step(0.0, 0.32, edge)) * np.where(x < 53.2, 7, 44)
        return np.where(edge < 0, 0, h)

    parts, pts, high, low = field(21, hx, hz, 2.35, top, under, True, (6, 17))
    middle, *_ = field(21, hx, hz, 2.35, top, under, False, None)
    far, *_ = field(21, hx, hz, 5.4, top, under, False, None)
    k = 130 / max(p.v[:, 1].max() for p in parts)
    grow = lambda ps: [Part(p.material, p.v * [1, max(k, 1), 1], p.t, p.n, p.uv, col=p.col) for p in ps]
    export('pillar_arch', [shade(grow(x), 14) for x in (parts, middle, far)], {'basalt': baked('basalt')}, boxes(pts, high * max(k, 1), low * max(k, 1), 12, 13, hx, hz, 50.2))


JOBS = {'pillars_1': lambda: wall('pillars_1', 3, 18, 13, 35), 'pillars_2': lambda: wall('pillars_2', 7, 20, 14, 60), 'pillars_3': lambda: wall('pillars_3', 11, 22, 15, 85), 'pillar_arch': pillar_arch}
clear()
for job in wanted(JOBS):
    JOBS[job]()
