"""Modelling helpers shared by the rider and the glider: shells, grids, lathes, sweeps, fitted plates and cloth."""
import heapq
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, dtype=float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, dtype=float)
    return v / max(np.linalg.norm(v), 1e-9)


def make(name, verts, faces, kind, uv=None, smooth=True, period=(None, None)):
    """uv: per vertex metric coordinates in metres. period: lengths after which u or v closes on itself."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(map(float, v)) for v in verts], [], [list(map(int, f)) for f in faces])
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj["kind"] = kind
    if uv is not None:
        put_uv(obj, "metric", np.asarray(uv, dtype=float))
        unroll(obj, "metric", period)
    if smooth:
        mesh.shade_smooth()
    return obj


def put_uv(obj, layer, per_vertex):
    mesh = obj.data
    loops = np.zeros(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loops)
    uv = mesh.uv_layers.get(layer) or mesh.uv_layers.new(name=layer)
    uv.data.foreach_set("uv", per_vertex[loops].astype(np.float32).ravel())


def unroll(obj, layer, period):
    """Shift corners across the closing seam, so no face spans the whole strip."""
    data = obj.data.uv_layers[layer].data
    for axis, size in enumerate(period):
        if not size:
            continue
        for poly in obj.data.polygons:
            values = [data[li].uv[axis] for li in poly.loop_indices]
            if max(values) - min(values) > size * 0.5:
                for li, value in zip(poly.loop_indices, values):
                    if value < max(values) - size * 0.5:
                        data[li].uv[axis] = value + size


def box_uv(obj, layer="metric"):
    """Metric coordinates from the dominant normal axis, for hard surfaces."""
    mesh = obj.data
    uv = mesh.uv_layers.get(layer) or mesh.uv_layers.new(name=layer)
    for poly in mesh.polygons:
        n = np.abs(poly.normal)
        a, b = ((1, 2), (0, 2), (0, 1))[int(np.argmax(n))]
        for li in poly.loop_indices:
            co = mesh.vertices[mesh.loops[li].vertex_index].co
            uv.data[li].uv = (co[a], co[b])


def points(obj):
    out = np.zeros(len(obj.data.vertices) * 3, dtype=np.float32)
    obj.data.vertices.foreach_get("co", out)
    return out.reshape(-1, 3).astype(float)


def set_points(obj, co):
    obj.data.vertices.foreach_set("co", np.asarray(co, dtype=np.float32).ravel())
    obj.data.update()


def normals(obj):
    out = np.zeros(len(obj.data.vertices) * 3, dtype=np.float32)
    obj.data.vertices.foreach_get("normal", out)
    return out.reshape(-1, 3).astype(float)


def neighbours(obj):
    out = [[] for _ in obj.data.vertices]
    for e in obj.data.edges:
        a, b = e.vertices
        out[a].append(b)
        out[b].append(a)
    return out


def relax(obj, times, strength=0.5, mask=None, keep_border=True):
    """Laplacian smoothing with numpy."""
    edges = np.zeros(len(obj.data.edges) * 2, dtype=np.int32)
    obj.data.edges.foreach_get("vertices", edges)
    edges = edges.reshape(-1, 2)
    co = points(obj)
    degree = np.bincount(edges.ravel(), minlength=len(co)).astype(float)[:, None]
    amount = np.full(len(co), strength) if mask is None else np.asarray(mask) * strength
    if keep_border:
        amount[border(obj)] = 0
    for _ in range(times):
        total = np.zeros_like(co)
        np.add.at(total, edges[:, 0], co[edges[:, 1]])
        np.add.at(total, edges[:, 1], co[edges[:, 0]])
        co += (total / np.maximum(degree, 1) - co) * amount[:, None]
    set_points(obj, co)


def border(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    ids = np.array([v.is_boundary for v in bm.verts], dtype=bool)
    bm.free()
    return ids


def store(obj, name, values):
    attribute = obj.data.attributes.get(name) or obj.data.attributes.new(name, "FLOAT", "POINT")
    attribute.data.foreach_set("value", np.asarray(values, dtype=np.float32))


def store_edge(obj, limit=0.5, only=None):
    """Distance in metres to the open border, for hems, piping and stitches in the material."""
    co, near = points(obj), neighbours(obj)
    distance = np.full(len(co), limit)
    start = border(obj)
    if only is not None:
        start &= only(co)
    heap = [(0.0, int(i)) for i in np.nonzero(start)[0]]
    for _, i in heap:
        distance[i] = 0
    while heap:
        d, i = heapq.heappop(heap)
        if d > distance[i]:
            continue
        for j in near[i]:
            step = d + float(np.linalg.norm(co[i] - co[j]))
            if step < distance[j]:
                distance[j] = step
                heapq.heappush(heap, (step, j))
    store(obj, "edge", distance)


def modify(obj, kind, **settings):
    """Add and apply one modifier."""
    m = obj.modifiers.new(kind, kind)
    for key, value in settings.items():
        setattr(m, key, value)
    apply(obj)


def apply(obj):
    bpy.context.view_layer.update()
    graph = bpy.context.evaluated_depsgraph_get()
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph)
    old = obj.data
    obj.modifiers.clear()
    obj.data = mesh
    name = old.name
    bpy.data.meshes.remove(old)
    mesh.name = name


def subdivide(obj, levels=1):
    modify(obj, "SUBSURF", levels=levels, render_levels=levels, boundary_smooth="PRESERVE_CORNERS")


def finish(obj):
    """Turn a modelled part into its final solid, after the texture layout is fixed. Custom properties steer it:
    sheet (thickness of an open sheet), bevel (width), mirror (add the left copy)."""
    out = [obj]
    if obj.get("sheet"):
        outer = len(obj.data.polygons)
        modify(obj, "SOLIDIFY", thickness=obj["sheet"], offset=-1, use_even_offset=False, use_rim=True)
        shift(obj, range(outer, outer * 2))
    if obj.get("bevel"):
        bevel(obj, obj["bevel"])
        sharp(obj)
    if obj.get("mirror"):
        other = obj.copy()
        other.data = obj.data.copy()
        bpy.context.scene.collection.objects.link(other)
        co = points(other)
        co[:, 0] *= -1
        set_points(other, co)
        other.data.flip_normals()
        for group in other.vertex_groups:
            if "_r" in group.name:
                group.name = group.name.replace("_r", "_l", 1)
        shift(other, range(len(other.data.polygons)))
        out.append(other)
    return out


def shift(obj, polygons):
    """Move faces one texture tile away: they look the same, but never disturb the bake."""
    layer = obj.data.uv_layers["atlas"].data
    for k in polygons:
        for li in obj.data.polygons[k].loop_indices:
            layer[li].uv.x += 1


def bevel(obj, width, segments=2, angle=35):
    modify(obj, "BEVEL", width=width, segments=segments, limit_method="ANGLE", angle_limit=math.radians(angle), harden_normals=False)


def sharp(obj, angle=38):
    obj.data.shade_smooth()
    obj.data.set_sharp_from_angle(angle=math.radians(angle))


def join(name, objects):
    objects = [o for o in objects if o]
    bpy.ops.object.select_all(action="DESELECT")
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = objects[0].data.name = name
    return objects[0]


def tree(*objects, keep=None):
    """Search tree of the surfaces; keep(centre) can leave faces out."""
    verts, faces = [], []
    for o in objects:
        base = len(verts)
        verts += [tuple(o.matrix_world @ v.co) for v in o.data.vertices]
        faces += [[base + i for i in p.vertices] for p in o.data.polygons if keep is None or keep(p.center)]
    return BVHTree.FromPolygons(verts, faces)


def grid(name, rows, cols, at, kind, closed=False, uv=None, period=None):
    """at(i, j) gives the position of row i, column j; closed joins the last column to the first after period metres."""
    verts = [at(i, j) for i in range(rows) for j in range(cols)]
    faces = []
    for i in range(rows - 1):
        for j in range(cols if closed else cols - 1):
            k = (j + 1) % cols
            faces.append([i * cols + j, i * cols + k, (i + 1) * cols + k, (i + 1) * cols + j])
    metric = None
    if uv is not None:
        metric = [uv(i, j) for i in range(rows) for j in range(cols)]
    return make(name, verts, faces, kind, metric, period=(period, None))


def lathe(name, profile, segments, kind, matrix=None, wave=None):
    """Revolve (radius, height) pairs around local Z. wave(angle, k) scales the radius."""
    verts, faces, uv = [], [], []
    run = 0.0
    for k, (r, h) in enumerate(profile):
        if k:
            run += math.hypot(r - profile[k - 1][0], h - profile[k - 1][1])
        for s in range(segments):
            a = 2 * math.pi * s / segments
            rr = r * (wave(a, k) if wave else 1)
            verts.append((rr * math.cos(a), rr * math.sin(a), h))
            uv.append((a * max(p[0] for p in profile), run))
    for k in range(len(profile) - 1):
        for s in range(segments):
            t = (s + 1) % segments
            faces.append([k * segments + s, k * segments + t, (k + 1) * segments + t, (k + 1) * segments + s])
    obj = make(name, verts, faces, kind, uv, period=(2 * math.pi * max(p[0] for p in profile), None))
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    sharp(obj)
    if matrix is not None:
        obj.data.transform(matrix)
    return obj


def aim(position, direction, up=(0, 0, 1)):
    """Matrix with local Z along direction."""
    z = Vector(direction).normalized()
    x = Vector(up).cross(z)
    x = x.normalized() if x.length > 1e-4 else Vector((1, 0, 0))
    m = Matrix((x, z.cross(x), z)).transposed().to_4x4()
    m.translation = Vector(position)
    return m


def spline(controls, count, closed=False):
    """Centripetal-free Catmull-Rom through control points, resampled evenly."""
    p = np.asarray(controls, dtype=float)
    n = len(p)
    dense = []
    spans = n if closed else n - 1
    for i in range(spans):
        a, b, c, d = (p[(i - 1) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]) if closed else (p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, n - 1)])
        for t in np.linspace(0, 1, 24, endpoint=False):
            dense.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    dense.append(p[0] if closed else p[-1])
    dense = np.array(dense)
    length = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(dense, axis=0), axis=1))])
    want = np.linspace(0, length[-1], count, endpoint=not closed)
    return np.stack([np.interp(want, length, dense[:, k]) for k in range(p.shape[1])], axis=1)


def sweep(name, path, section, kind, up=(0, 0, 1), closed=False, scale=None, ups=None, cap=True):
    """Run a closed 2D section (x across, y along up) down a path. scale(t) and ups per point are optional."""
    path = np.asarray(path, dtype=float)
    n, m = len(path), len(section)
    verts, uv, run = [], [], 0.0
    around = np.concatenate([[0], np.cumsum([math.dist(section[k], section[(k + 1) % m]) for k in range(m)])])
    for i in range(n):
        a = path[(i - 1) % n] if closed or i else path[0]
        b = path[(i + 1) % n] if closed or i < n - 1 else path[-1]
        tangent = unit(b - a)
        u = np.asarray(ups[i] if ups is not None else up, dtype=float)
        u = unit(u - tangent * np.dot(u, tangent))
        side = np.cross(tangent, u)
        s = scale(i / max(n - 1, 1)) if scale else 1.0
        sx, sy = s if isinstance(s, tuple) else (s, s)
        if i:
            run += np.linalg.norm(path[i] - path[i - 1])
        for k, (x, y) in enumerate(section):
            verts.append(path[i] + side * x * sx + u * y * sy)
            uv.append((run, around[k]))
    faces = []
    for i in range(n if closed else n - 1):
        j = (i + 1) % n
        for k in range(m):
            q = (k + 1) % m
            faces.append([i * m + k, i * m + q, j * m + q, j * m + k])
    if cap and not closed:
        faces += [list(range(m))[::-1], [(n - 1) * m + k for k in range(m)]]
    if closed:
        run += np.linalg.norm(path[0] - path[-1])
    obj = make(name, verts, faces, kind, uv, period=(run if closed else None, around[-1]))
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    sharp(obj)
    return obj


def round_rect(w, h, r, steps=2):
    out = []
    for cx, cy, start in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for k in range(steps + 1):
            a = math.radians(start + 90 * k / steps)
            out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out


def circle(r, steps=10):
    return [(r * math.cos(2 * math.pi * k / steps), r * math.sin(2 * math.pi * k / steps)) for k in range(steps)]


def ring_on(target, centre, axis, start, count, inside=0.0, reach=0.6, lift=0.0, arc=None):
    """Loop (or arc in degrees) of points where rays around an axis leave the target. Returns points and outward directions."""
    axis = unit(axis)
    x = unit(np.asarray(start, dtype=float) - axis * np.dot(start, axis))
    y = np.cross(axis, x)
    out, away = [], []
    low, high = arc or (0, 360)
    for k in range(count):
        a = math.radians(low + (high - low) * (k / (count - 1) if arc else k / count))
        d = x * math.cos(a) + y * math.sin(a)
        origin = np.asarray(centre, dtype=float)
        hit = target.ray_cast(Vector(origin + d * reach), Vector(-d), reach - inside)[0]
        if hit is None:
            out.append(None)
        else:
            out.append(np.array(hit) + d * lift)
        away.append(d)
    known = [i for i, p in enumerate(out) if p is not None]
    if not known:
        raise RuntimeError("ring_on found no surface")
    for i, p in enumerate(out):
        if p is None:
            j = min(known, key=lambda q: min(abs(q - i), count - abs(q - i)))
            radius = np.dot(out[j] - centre, away[j])
            out[i] = np.asarray(centre) + away[i] * radius
    return np.array(out), np.array(away)


def soften(path, times, closed=True, amount=0.5):
    p = np.array(path)
    for _ in range(times):
        if closed:
            p += (0.5 * (np.roll(p, 1, 0) + np.roll(p, -1, 0)) - p) * amount
        else:
            p[1:-1] += (0.5 * (p[:-2] + p[2:]) - p[1:-1]) * amount
    return p


def limb_plate(name, target, a, b, front, rows, cols, span, width, lift, kind, thickness=0.004, smooth=3, reach=0.13):
    """Armour plate around a limb axis a->b. span: (t0, t1) along it, width(t) half angle in degrees, lift(t, s) metres off the surface."""
    a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    axis = unit(b - a)
    x = unit(np.asarray(front, dtype=float) - axis * np.dot(front, axis))
    y = np.cross(axis, x)
    radius = np.zeros((rows, cols))
    angle = np.zeros((rows, cols))
    for i in range(rows):
        t = span[0] + (span[1] - span[0]) * i / (rows - 1)
        for j in range(cols):
            s = -1 + 2 * j / (cols - 1)
            angle[i, j] = math.radians(width(i / (rows - 1)) * s)
            d = x * math.cos(angle[i, j]) + y * math.sin(angle[i, j])
            hit = target.ray_cast(Vector(a + axis * t * np.linalg.norm(b - a) + d * reach), Vector(-d), reach)[0]
            radius[i, j] = np.nan if hit is None else np.dot(np.array(hit) - a, d)
    if np.isnan(radius).all():
        raise RuntimeError(f"{name} found no surface")
    radius = np.where(np.isnan(radius), np.nanmedian(radius), radius)
    for _ in range(smooth):
        pad = np.pad(radius, 1, mode="edge")
        radius = np.maximum(radius * 0.25 + 0.75 * (pad[2:, 1:-1] + pad[:-2, 1:-1] + pad[1:-1, 2:] + pad[1:-1, :-2]) / 4, radius - 0.002)

    def at(i, j):
        t = span[0] + (span[1] - span[0]) * i / (rows - 1)
        d = x * math.cos(angle[i, j]) + y * math.sin(angle[i, j])
        return a + axis * t * np.linalg.norm(b - a) + d * (radius[i, j] + lift(i / (rows - 1), -1 + 2 * j / (cols - 1)))

    length = np.linalg.norm(b - a) * (span[1] - span[0])
    obj = grid(name, rows, cols, at, kind, uv=lambda i, j: (angle[i, j] * 0.05, length * i / (rows - 1)))
    face_out(obj, lambda p: p - (a + axis * np.dot(p - a, axis)))
    store_edge(obj)
    obj["sheet"] = thickness
    return obj


def face_out(obj, outward):
    """Flip the sheet when most of its faces look away from outward(position)."""
    vote = sum(float(np.dot(np.array(p.normal), outward(np.array(p.center)))) > 0 for p in obj.data.polygons)
    if vote * 2 < len(obj.data.polygons):
        obj.data.flip_normals()


def cut(obj, at, normal):
    """Remove everything on the side the normal points to, with a clean straight edge."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    bmesh.ops.bisect_plane(bm, geom=geom, dist=1e-5, plane_co=Vector(at), plane_no=Vector(normal), clear_outer=True)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.shade_smooth()


def drop(obj, hidden):
    """Delete faces that another layer always covers, so bending joints cannot push them through."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if hidden(np.array(f.calc_center_median()))], context="FACES")
    bm.to_mesh(obj.data)
    bm.free()


def round_joint(obj, upper, lower, helper):
    """Give half of a bend to a helper bone that turns half as far. Keeps knees and elbows full and round."""
    count = len(obj.data.vertices)
    a, b = obj.vertex_groups.get(upper), obj.vertex_groups.get(lower)
    if not a or not b:
        return
    wa, wb = np.zeros(count), np.zeros(count)
    for v in obj.data.vertices:
        for g in v.groups:
            if g.group == a.index:
                wa[v.index] = g.weight
            elif g.group == b.index:
                wb[v.index] = g.weight
    both = np.minimum(wa, wb)
    c = obj.vertex_groups.new(name=helper)
    for i in np.nonzero(both > 0.01)[0]:
        i = int(i)
        a.add([i], float(wa[i] - both[i]), "REPLACE")
        b.add([i], float(wb[i] - both[i]), "REPLACE")
        c.add([i], float(2 * both[i]), "REPLACE")


def hem(source, name, order, radius, kind, closed=False):
    """Rolled edge along the given vertices of a cloth sheet, with the weights of the cloth."""
    co = points(source)
    path = soften(co[order], 1, closed=closed, amount=0.3)
    obj = sweep(name, path, circle(radius, 6), kind, up=(0.3, 0.2, 1), closed=closed)
    obj.data.shade_smooth()
    names = [g.name for g in source.vertex_groups]
    groups = {n: obj.vertex_groups.new(name=n) for n in names}
    for k, i in enumerate(order):
        for g in source.data.vertices[int(i)].groups:
            groups[names[g.group]].add(list(range(k * 6, k * 6 + 6)), g.weight, "REPLACE")
    return obj


def overlay(source, name, kind, lift, thickness, keep=None, planes=(), smooth=2):
    """Second layer cut from a finished garment, with its skin weights. planes: [(point, normal)] trimmed like cut()."""
    obj = source.copy()
    obj.data = source.data.copy()
    obj.name = obj.data.name = name
    bpy.context.scene.collection.objects.link(obj)
    obj["kind"] = kind
    if keep is not None:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(np.array(f.calc_center_median()))], context="FACES")
        bm.to_mesh(obj.data)
        bm.free()
    for at, normal in planes:
        cut(obj, at, normal)
    if smooth:
        relax(obj, smooth)
    set_points(obj, points(obj) + normals(obj) * (lift + thickness))
    store_edge(obj)
    obj["sheet"] = thickness
    return obj


def weigh(obj, table):
    """table: {bone: per-vertex weights}. Normalises, keeps the four largest."""
    names = list(table)
    w = np.stack([np.broadcast_to(np.asarray(table[n], dtype=float), len(obj.data.vertices)) for n in names], axis=1)
    if len(names) > 4:
        cut = np.sort(w, axis=1)[:, -4][:, None]
        w = np.where(w >= cut, w, 0)
    w /= np.maximum(w.sum(axis=1, keepdims=True), 1e-9)
    obj.vertex_groups.clear()
    for k, bone in enumerate(names):
        ids = np.nonzero(w[:, k] > 0.004)[0]
        if len(ids):
            group = obj.vertex_groups.new(name=bone)
            for i in ids:
                group.add([int(i)], float(w[i, k]), "REPLACE")


def body_weights(base, co, group="helper-tights", spread=6, allow=None):
    """Smooth weights for free points from the nearest vertices of the human base."""
    ids = np.unique(np.concatenate([np.array(f) for f in base.faces[group]]))
    kd = KDTree(len(ids))
    for k, i in enumerate(ids):
        kd.insert(base.v[i], k)
    kd.balance()
    out = np.zeros((len(co), len(base.bones)))
    for i, p in enumerate(co):
        for _, k, d in kd.find_n(p, spread):
            out[i] += base.w[ids[k]] / (d * d + 1e-5)
    if allow is not None:
        out *= np.array([1.0 if b in allow else 0.0 for b in base.bones])
    out /= np.maximum(out.sum(axis=1, keepdims=True), 1e-9)
    return {b: out[:, k] for k, b in enumerate(base.bones) if out[:, k].max() > 0.004}


def wrinkle(co, scale, seed=0.0, stretch=(1, 1, 1)):
    s = np.asarray(stretch) * scale
    return np.array([noise.fractal(Vector(p * s) + Vector((seed, seed * 1.7, -seed)), 0.9, 2.1, 3) for p in co])


def drape(obj, colliders, pins, frames=40, quality=8, mass=0.35, tension=25, bending=0.6, shrink=0.0, gap=0.004, gravity=1.0, wind=None, self_collision=False):
    """Run a cloth simulation on the live mesh and keep the last frame. pins: per-vertex 0..1."""
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 1, frames
    scene.frame_set(1)
    for c in colliders:
        if not any(m.type == "COLLISION" for m in c.modifiers):
            c.modifiers.new("hit", "COLLISION")
        c.collision.thickness_outer = gap
        c.collision.cloth_friction = 12
    group = obj.vertex_groups.new(name="_pin")
    for i, w in enumerate(pins):
        if w > 0:
            group.add([i], float(w), "REPLACE")
    m = obj.modifiers.new("cloth", "CLOTH")
    s = m.settings
    s.quality, s.mass, s.air_damping = quality, mass, 2.0
    s.tension_stiffness = s.compression_stiffness = tension
    s.shear_stiffness, s.bending_stiffness = tension * 0.4, bending
    s.shrink_min = shrink
    s.vertex_group_mass = "_pin"
    s.effector_weights.gravity = gravity
    c = m.collision_settings
    c.use_collision, c.distance_min, c.collision_quality = True, gap, 3
    c.use_self_collision, c.self_distance_min = self_collision, 0.004
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    field = None
    if wind:
        field = bpy.data.objects.new("wind", None)
        field.rotation_euler = Vector(wind[:3]).to_track_quat("Z", "Y").to_euler()
        scene.collection.objects.link(field)
        with bpy.context.temp_override(object=field, active_object=field, selected_objects=[field]):
            bpy.ops.object.forcefield_toggle()
        field.field.type, field.field.strength, field.field.noise = "WIND", wind[3], 1.5
    for f in range(1, frames + 1):
        scene.frame_set(f)
    apply(obj)
    if obj.vertex_groups.get("_pin"):
        obj.vertex_groups.remove(obj.vertex_groups["_pin"])
    if field:
        bpy.data.objects.remove(field)
    for c in colliders:
        c.modifiers.clear()
    scene.frame_set(1)
    if not np.isfinite(points(obj)).all():
        raise RuntimeError(f"cloth simulation of {obj.name} exploded")
