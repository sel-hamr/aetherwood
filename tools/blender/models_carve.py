"""Carving: cracks, ledges and grain for sculpted stone, levels of detail, and the bake into one weathered texture set."""
import numpy as np

from models_lib import *  # noqa: F403


# ---------------------------------------------------------------- shapes
def polytope(rng, p, centre, radius, planes, round_=0.06):
    """Convex block cut by random planes; radius may be per axis."""
    q = p - np.asarray(centre, F)
    d = unit(rng.standard_normal((planes, 3))).astype(F)
    d = np.concatenate([d, np.eye(3, dtype=F), -np.eye(3, dtype=F)])
    reach = np.linalg.norm(d * np.asarray(radius, F), axis=1) * rng.uniform(0.72, 1.0, len(d))
    k = round_ * float(np.mean(radius))
    out = q @ d[0] - reach[0]
    for i in range(1, len(d)):
        out = smax(out, q @ d[i] - reach[i], k)
    return out


def fracture(p, size, seed, depth):
    """Chiselled facets and the open joints between them."""
    w = warp(p, size * 1.7, size * 0.16, seed)
    return depth * noise('facet', w, size, seed) - 0.55 * depth * (1 - step(0.0, 0.13, noise('edge', w, size, seed)))


def ledges(p, height, depth, seed, dip=0.12):
    """Beds of hard and soft rock: each bed stands out by its own amount."""
    y = p[:, 1] + dip * p[:, 0] + height * 0.5 * noise('soft', p, height * 5, seed)
    k = y / height
    i = np.floor(k)
    f = k - i
    r = lambda n: np.mod(np.sin(n * 12.9898 + seed * 7.3) * 43758.547, 1).astype(F)
    return depth * (mix(r(i), r(i + 1), step(0.86, 1.0, f)) - 0.5)


def grain(p, size, amount, seed):
    return amount * (0.6 * noise('fbm', p, size, seed) + 0.5 * noise('ridge', p, size * 0.6, seed + 5))


# ---------------------------------------------------------------- finish
def refine(v, t, times=1):
    o = to_object(v, t)
    m = o.modifiers.new('s', 'SUBSURF')
    m.subdivision_type = 'SIMPLE'
    m.levels = m.render_levels = times
    apply_modifiers(o)
    out = read_triangles(o)
    remove(o)
    return out


def shape(field, low, high, cell, detail, triangles, times=1):
    """Sculpt, add fine detail, then return ([mesh per level], high mesh)."""
    v, t = sculpt(field, low, high, cell)
    hv, ht = refine(v, t, times)
    hv = displace(hv, ht, detail)
    levels = [decimate(hv, ht, triangles[0])]
    for count in triangles[1:]:
        levels.append(decimate(*levels[-1], count))
    return levels, (hv, ht)


def fit(levels, high, move, size):
    for m in (*levels, high):
        m[0][:] = (m[0] + np.asarray(move, F)) * np.asarray(size, F)


# Every level of detail has its own small unwrap inside the box of its model: (u0, v0, u1, v1).
SHELVES = [(0, 0, 1, 0.76), (0, 0.76, 0.72, 1), (0.72, 0.76, 1, 1)]


def arrange(levels, box, angle=66):
    out = []
    u0, v0, w, h = box[0], box[1], box[2] - box[0], box[3] - box[1]
    for (v, t), (a, b, c, d) in zip(levels, SHELVES):
        uv = unwrap(v, t, angle, 0.005)
        x0, y0, x1, y1 = u0 + a * w + 0.003, v0 + b * h + 0.003, u0 + c * w - 0.003, v0 + d * h - 0.003
        out.append(np.stack([x0 + uv[..., 0] * (x1 - x0), y0 + uv[..., 1] * (y1 - y0)], -1))
        angle = 80
    return out


def paint(set_name, jobs, width, height, look, reach, ao_reach):
    """jobs: (levels, high, uvs) per model. Bake, run the layered material and save one texture set."""
    colour_map = np.zeros((height, width, 3), F)
    normal_map = np.zeros((height, width, 3), F)
    orm = np.zeros((height, width, 3), F)
    covered = np.zeros((height, width), bool)
    for k, (levels, hi, uvs) in enumerate(jobs):
        for level, (lo, uv) in enumerate(zip(levels, uvs)):
            far = reach * (1, 2, 4)[level]
            mask, pos, nor, tan, bit = frames(lo[0], lo[1], normals(*lo), uv, width, height)
            raw = bake(lo, uv, hi, width, height, 'NORMAL', far)
            ao = bake(lo, uv, hi, width, height, 'AO', far, samples=48, distance=ao_reach)[..., 0]
            hit = raw[..., 3] > 0.5
            n = np.where(hit[..., None], unit(raw[..., :3] * 2 - 1), nor)
            ao = np.where(hit, ao, 1)
            c, nn, o, r = look(k, pos[mask], unit(n[mask]), ao[mask])
            colour_map[mask], covered[mask] = c, True
            normal_map[mask] = to_tangent(nn, nor[mask], tan[mask], bit[mask])
            orm[mask] = np.stack([o, r, np.zeros_like(r)], 1)
    save(set_name + '_color', srgb(fill(colour_map, covered)))
    n = fill(normal_map, covered) * 2 - 1
    save(set_name + '_normal', unit(n) * 0.5 + 0.5)
    save(set_name + '_orm', fill(orm, covered))
    print('TEXTURES', set_name, flush=True)


def rock_look(base, second, moss, size, moss_amount=0.5, streaks=0.35, warm=None, seed=0):
    """Two rock scans, beds of tint, water streaks, lichen and moss on what faces the sky."""
    def look(k, p, n, ao):
        s = seed + k
        c, nn, o, r, h = base.sample(p, n)
        c2, n2, o2, r2, _ = second.sample(p, n)
        m = step(-0.25, 0.75, noise('fbm', p, size * 0.5, s) + 0.5 * (h - 0.5))[:, None]
        c, nn, r = mix(c, c2, m), unit(mix(nn, n2, m)), mix(r, r2, m[:, 0])
        beds = noise('soft', p * [0.35, 1, 0.35], size * 0.3, s + 3)
        c = c * (1 + 0.16 * beds[:, None])
        if warm is not None:
            c = mix(c, c * warm, (0.7 * step(0.1, 1.4, noise('fbm', p, size * 0.8, s + 9)))[:, None])
        run = step(0.2, 1.6, noise('fbm', p * [1, 0.12, 1], size * 0.12, s + 5)) * (1 - step(0.35, 0.8, n[:, 1]))
        c = c * (1 - streaks * run)[:, None]
        c = c * mix(0.42, 1.12, step(0.15, 1.0, ao))[:, None]
        cm, nm, _, rm, hm = moss.sample(p, n)
        up = n[:, 1] + 0.28 * noise('fbm', p, size * 0.22, s + 7) + 0.35 * (hm - 0.5)
        w = step(0.95 - moss_amount, 1.2 - moss_amount, up)[:, None]
        c, nn, r = mix(c, cm * mix(0.6, 1, ao)[:, None], w), unit(mix(nn, nm, w * 0.8)), mix(r, rm, w[:, 0])
        return c, nn, np.clip(o * ao, 0, 1), np.clip(r, 0.45, 1)
    return look


ROCK = dict(tint=(0.86, 0.88, 0.86), grey=0.68, bump=1.2)
MOSS = dict(tint=(0.62, 0.78, 0.62), grey=0.25, bump=1.2)


def finish(name, levels, uvs, set_name, solids):
    lods = [[Part(set_name, **weld(v, t, normals(v, t)[t], uv))] for (v, t), uv in zip(levels, uvs)]
    export(name, lods, {set_name: baked(set_name)}, solids)
