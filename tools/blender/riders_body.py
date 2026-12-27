"""The rider: every garment, strap and plate, modelled around the human base."""
import math

import bmesh
import numpy as np
from mathutils import Vector

from riders_shape import *  # noqa: F403


def shell(base, name, kind, keep, lift, levels=1, smooth=2, group="helper-tights"):
    """Garment cut from the body surface. lift: metres or f(positions) -> metres."""
    obj = base.mesh(name, group, keep)
    obj["kind"] = kind
    if smooth:
        relax(obj, smooth, keep_border=False)
    if levels:
        subdivide(obj, levels)
    co = points(obj)
    amount = lift(co) if callable(lift) else np.full(len(co), lift)
    set_points(obj, co + normals(obj) * amount[:, None])
    return obj


class Rider:
    def __init__(self, base):
        self.base = base
        self.parts = []
        self.chains = {}
        j = base.joints
        self.at = lambda name, side=None: j[f"joint-{side}-{name}" if side else f"joint-{name}"]
        self.body = base.mesh("collider", "helper-tights")
        self.skull = base.mesh("skull", "body", lambda v: v[:, 2] > 1.5)
        relax(self.skull, 4)

    def add(self, obj, bones=None):
        """bones: name, {name: weight}, or "body" for smooth weights from the human base. None keeps what the part has."""
        if bones == "body":
            weigh(obj, body_weights(self.base, points(obj)))
        elif bones is not None:
            weigh(obj, {bones: 1.0} if isinstance(bones, str) else bones)
        self.parts.append(obj)
        return obj

    def build(self):
        self.trousers()
        self.jacket()
        self.vest()
        for side in "lr":
            self.boot(side)
            self.glove(side)
        self.head()
        self.cowl()
        self.scarf()
        self.belt()
        self.tails()
        self.back_plates()
        self.shoulders()
        self.tidy()
        return self.parts

    def palm(self, side):
        """Unit normal of the palm, pointing out of the hand."""
        hand = self.at("hand", side)
        along = unit(self.at("finger-3-1", side) - hand)
        across = unit(self.at("finger-5-1", side) - self.at("finger-2-1", side))
        return unit(np.cross(across, along)) * (1 if side == "l" else -1)

    # Small fittings ----------------------------------------------------------

    def strap(self, name, target, centre, axis, start, width, bones, thick=0.004, lift=0.003, kind="strap", count=64, buckle=None, soft=4, arc=None, reach=0.14):
        """Band around a limb or the torso. buckle: angle in degrees where its buckle sits."""
        path, away = ring_on(target, np.asarray(centre, dtype=float), axis, start, count, lift=lift + thick / 2, arc=arc, reach=reach)
        path = soften(path, soft, closed=arc is None)
        self.add(sweep(name, path, round_rect(thick, width, thick * 0.4, 1)[::-1], kind, ups=[axis] * count, closed=arc is None), bones)
        if buckle is not None:
            i = int(round(buckle / 360 * count)) % count
            self.buckle(f"{name}_buckle", path[i] + away[i] * (thick / 2 + 0.002), away[i], unit(path[(i + 1) % count] - path[i - 1]), width, bones)

    def buckle(self, name, at, out, along, width, bones):
        out, along = unit(out), unit(along)
        up = np.cross(out, along)
        w, h = width * 0.52, width * 0.66
        loop = [at + along * x + up * y for x, y in ((-w, -h), (0, -h), (w, -h), (w, 0), (w, h), (0, h), (-w, h), (-w, 0))]
        self.add(sweep(name, spline(loop, 24, closed=True), round_rect(width * 0.15, width * 0.12, width * 0.04, 1), "bronze", ups=[out] * 24, closed=True), bones)
        self.add(sweep(f"{name}_pin", [at - along * w * 0.9 + out * 0.001, at + out * width * 0.09, at + along * w + out * width * 0.07], circle(width * 0.05, 6), "bronze", up=out), bones)
        for k in (1.9, 2.9):
            self.add(lathe(f"{name}_stud_{k}", [(0.0, width * 0.07), (width * 0.05, width * 0.055), (width * 0.085, 0.0)], 8, "bronze", aim(at + along * w * k * 0.9, out, along)), bones)

    # Cloth -----------------------------------------------------------------

    def trousers(self):
        obj = shell(self.base, "trousers", "twill", lambda v: (v[:, 2] < 1.08) & (v[:, 2] > 0.28) & (np.abs(v[:, 0]) < 0.36),
                    lambda c: 0.009 + 0.014 * smoothstep(0.34, 0.45, c[:, 2]) * smoothstep(0.95, 0.75, c[:, 2]), smooth=4)
        z = points(obj)[:, 2]
        drape(obj, [self.body], np.maximum(smoothstep(0.98, 1.03, z), smoothstep(0.38, 0.34, z)), frames=34, shrink=-0.13, bending=0.22, tension=16)
        relax(obj, 1, 0.4)
        self.trouser = self.add(obj)
        self.guard_tree = tree(obj)
        self.leg_tree = tree(obj)
        for side in "lr":
            hip, knee = self.at("upper-leg", side), self.at("knee", side)
            s = np.sign(hip[0])
            self.add(overlay(obj, f"knee_patch_{side}", "leather", 0.0045, 0.0035, lambda c, s=s: c[0] * s > 0 and c[1] > -0.02,
                             [((0, 0, 0.68), (0, 0, 1)), ((0, 0, 0.42), (0, 0, -1)), ((0, 0.018, 0), (0, -1, 0))], smooth=4))
            for k, t in enumerate((0.40, 0.55)):
                self.strap(f"thigh_strap_{side}_{k}", self.leg_tree, hip + (knee - hip) * t, knee - hip + np.array([0, 0.03 * (-1) ** k, 0]), (s, 0.2, 0), 0.026, f"thigh_{side}", buckle=25, lift=0.004, soft=8)

    def tidy(self):
        """Last step for the bending layers: remove what other layers hide, then round the knees and elbows."""
        drop(self.trouser, lambda c: c[2] < 0.385 or (0.44 < c[2] < 0.66 and c[1] > 0.032) or (c[2] > 1.03))
        near = {s: (self.at("elbow", s), unit(self.at("hand", s) - self.at("elbow", s)), unit(self.at("elbow", s) - self.at("shoulder", s))) for s in "lr"}

        def covered(c):
            if abs(c[0]) < 0.150 and c[2] < 1.42:
                return True
            elbow, fore, upper = near["l" if c[0] < 0 else "r"]
            d = c - elbow
            return abs(c[0]) > 0.3 and -0.040 < d @ upper and d @ fore < 0.060 and d[1] + 0.3 * d[2] < -0.006

        drop(self.coat, covered)
        for part in self.parts:
            if part.name in ("trousers", "jacket") or part.name.startswith(("knee_patch", "elbow_patch")):
                for side in "lr":
                    round_joint(part, f"thigh_{side}", f"calf_{side}", f"knee_{side}")
                    round_joint(part, f"upperarm_{side}", f"lowerarm_{side}", f"elbow_{side}")

    def jacket(self):
        across = lambda c: smoothstep(0.19, 0.29, np.abs(c[:, 0]))  # noqa: E731
        obj = shell(self.base, "jacket", "wool", lambda v: (v[:, 2] > 0.96) & (v[:, 2] < 1.58) | (np.abs(v[:, 0]) > 0.3) & (v[:, 2] > 0.9),
                    lambda c: 0.009 + 0.013 * across(c) * smoothstep(0.52, 0.42, np.abs(c[:, 0])), smooth=3)
        co = points(obj)
        fixed = np.maximum(1 - across(co), smoothstep(0.475, 0.50, np.abs(co[:, 0])))
        drape(obj, [self.body], fixed, frames=34, shrink=-0.13, bending=0.22, tension=16)
        relax(obj, 1, 0.4)
        self.coat = self.add(obj)
        self.sleeve_tree = tree(obj)
        for side in "lr":
            shoulder, elbow, hand = (self.at(n, side) for n in ("shoulder", "elbow", "hand"))
            axis = hand - elbow
            self.add(overlay(obj, f"elbow_patch_{side}", "leather", 0.0045, 0.0035,
                             lambda c, e=elbow: np.linalg.norm(c - e) < 0.16 and c[0] * e[0] > 0,
                             [(elbow + axis * 0.32, axis), (elbow - (elbow - shoulder) * 0.24, shoulder - elbow), (elbow + np.array([0, 0.012, 0]), (0, 1, 0.3))], smooth=4))
            self.strap(f"arm_strap_{side}", self.sleeve_tree, shoulder + (elbow - shoulder) * 0.72, elbow - shoulder, (0, 1, 0), 0.024, f"upperarm_{side}", buckle=300, lift=0.004, soft=8)
            for k in range(3):
                tilt = np.array([0, 0.045 * (-1) ** k, 0.02 * (-1) ** k])
                self.strap(f"wrap_{side}_{k}", self.sleeve_tree, elbow + axis * (0.35 + 0.055 * k), axis + tilt, (0, 1, 0), 0.026, f"lowerarm_{side}", thick=0.003, kind="wrap", count=36, soft=3, lift=0.001 + 0.001 * (k % 2))

    def vest(self):
        obj = shell(self.base, "vest", "leather", lambda v: (v[:, 2] > 0.88) & (v[:, 2] < 1.50) & (np.abs(v[:, 0]) < 0.23), 0.021, smooth=6)
        relax(obj, 10, keep_border=False)
        for at, normal in (((0, 0, 0.955), (0, 0.15, -1)), ((0, 0, 1.47), (0, 0, 1)), ((0.176, 0, 1.3), (1, 0, 0.12)), ((-0.176, 0, 1.3), (-1, 0, 0.12))):
            cut(obj, at, normal)
        store_edge(obj)
        obj["sheet"] = 0.006
        self.armour = self.add(obj)
        self.torso_tree = tree(obj)
        self.hip_tree = tree(obj, self.trouser)
        core = np.array([0, 0.0, 0])
        for k, (angle, z0, z1) in enumerate(((0, 1.00, 1.46), (52, 1.00, 1.34), (-52, 1.00, 1.34), (128, 1.00, 1.36), (-128, 1.00, 1.36))):
            path = []
            for z in np.linspace(z0, z1, 24):
                a = math.radians(90 + angle * (0.75 + 0.25 * math.cos((z - 1.05) * 9)))
                d = np.array([math.cos(a), math.sin(a), 0])
                hit = self.torso_tree.ray_cast(Vector(core + d * 0.5 + np.array([0, 0, z])), Vector(-d), 0.5)[0]
                if hit is not None:
                    path.append(np.array(hit) + d * 0.001)
            self.add(sweep(f"vest_seam_{k}", soften(path, 3, closed=False), circle(0.0032, 6), "strap", up=(0, 0.3, 1)), "body")
        for k, z in enumerate((1.06, 1.125, 1.19, 1.255)):
            hit = np.array(self.torso_tree.ray_cast(Vector((0, 0.5, z)), Vector((0, -1, 0)), 0.5)[0])
            bone = "spine_01" if z < 1.1 else "spine_02" if z < 1.2 else "spine_03"
            for sign in (-1, 1):
                self.add(sweep(f"clasp_{k}_{sign}", [hit + np.array([0.002 * sign, 0.006, 0]), hit + np.array([0.022 * sign, 0.007, 0]), hit + np.array([0.040 * sign, 0.002, 0])],
                               round_rect(0.016, 0.005, 0.002, 1), "bronze", up=(0, 1, 0), scale=lambda t: (1 - 0.35 * t, 1)), bone)
        for name, tilt, start, turn in (("baldric_r", (0.68, 0.10, 0.62), 210, 38), ("baldric_l", (-0.68, 0.10, 0.62), 210, 322)):
            self.strap(name, self.torso_tree, (0, 0.005, 1.235), tilt, (0, 1, 0), 0.036, "body", thick=0.005, lift=0.004, count=96, soft=10, buckle=turn, reach=0.4)

    # Leather ---------------------------------------------------------------

    def boot(self, side):
        sign = -1 if side == "l" else 1
        ankle, ball, knee = self.at("ankle", side), self.at("foot-1", side), self.at("knee", side)
        toe = self.at("toe-2-4", side)
        obj = shell(self.base, f"boot_{side}", "leather", lambda v: (v[:, 2] < 0.46) & (v[:, 0] * sign > 0),
                    lambda c: 0.015 + 0.010 * smoothstep(0.20, 0.40, c[:, 2]) + 0.008 * smoothstep(0.13, 0.05, c[:, 2]) + 0.006 * smoothstep(0.10, 0.17, c[:, 1]) * smoothstep(0.12, 0.06, c[:, 2]), smooth=5)
        co = points(obj)
        slump = smoothstep(0.075, 0.11, co[:, 2]) * smoothstep(0.24, 0.15, co[:, 2])
        out = normals(obj)
        co += out * (slump * (0.0045 * np.sin(co[:, 2] * 260 + 2.4 * np.sin(np.arctan2(co[:, 1] - ankle[1], co[:, 0] - ankle[0]) + sign)) + 0.004 * wrinkle(co, 16, sign)))[:, None]
        co[:, 2] = np.where(co[:, 2] < 0.024, 0.024 + (co[:, 2] - 0.024) * 0.12, co[:, 2]) + 0.020
        set_points(obj, co)
        cut(obj, (0, 0, 0.425), (0, 0.18, 1))
        weigh(obj, body_weights(self.base, points(obj), allow=(f"calf_{side}", f"foot_{side}", f"ball_{side}")))
        store_edge(obj)
        obj["sheet"] = 0.006
        self.add(obj)
        shape = tree(obj)
        calf, foot = f"calf_{side}", f"foot_{side}"

        # Heavy sole with a heel, a waist and a rolled welt.
        middle = np.array([(ankle[0] + ball[0]) / 2, 0.075, 0.046])
        ring, _ = ring_on(shape, middle, (0, 0, 1), (0, 1, 0), 72)
        ring = soften(ring, 2)
        out = np.array([unit([p[0] - middle[0], (p[1] - middle[1]) * 0.35, 0]) for p in ring])
        arch = smoothstep(-0.005, 0.015, ring[:, 1]) * smoothstep(0.095, 0.055, ring[:, 1])
        verts, faces = [], []
        for lift, high, bottom in ((-0.004, 0.048, 0), (0.006, 0.046, 0), (0.0075, 0.041, 0), (0.0065, 0.036, 0), (0.0045, 0.034, 0), (0.0060, 0.031, 0), (0.0065, 0.006, 1), (0.003, 0.0, 1)):
            for p, o, a in zip(ring, out, arch):
                verts.append([*(p + o * lift)[:2], high + bottom * a * 0.017])
        n = len(ring)
        for r in range(7):
            faces += [[r * n + k, r * n + (k + 1) % n, (r + 1) * n + (k + 1) % n, (r + 1) * n + k] for k in range(n)]
        low = 7 * n
        faces += [[low + k, low + (k + 1) % n, low + (n - k - 2) % n, low + (n - k - 1) % n] for k in range(n // 2 - 1)]
        sole = make(f"sole_{side}", verts, faces, "grip")
        face_out(sole, lambda p: p - middle)
        sharp(sole)
        front = smoothstep(ball[1] - 0.025, ball[1] + 0.025, points(sole)[:, 1])
        self.add(sole, {foot: 1 - front, f"ball_{side}": front})

        self.add(overlay(obj, f"toecap_{side}", "steel", 0.001, 0.003, planes=[((0, toe[1] - 0.048, 0.05), (0, -1, 0.25)), ((0, 0, 0.049), (0, 0, -1))]))
        self.add(overlay(obj, f"heelcap_{side}", "leather", 0.001, 0.0035, planes=[((0, ankle[1] - 0.028, 0.06), (0, 1, 0.5)), ((0, 0, 0.049), (0, 0, -1)), ((0, 0, 0.135), (0, 0, 1))]))
        self.strap(f"instep_{side}", shape, ankle + np.array([0, 0.045, 0.012]), (0, 0.62, -0.55), (sign, 0, 0), 0.026, foot, thick=0.005, buckle=20, soft=3, count=48)
        self.strap(f"anklet_{side}", shape, ankle + np.array([0, -0.004, 0.065]), (0, 0.12, 1), (sign, 0, 0), 0.026, {calf: 0.7, foot: 0.3}, thick=0.005, buckle=340, soft=3, count=48)
        top = ankle + (knee - ankle) * 0.70
        self.strap(f"boot_cuff_{side}", shape, top + np.array([0, 0, 0.012]), (0, 0.16, 1), (sign, 0, 0), 0.058, calf, thick=0.010, lift=0.003, kind="leather", soft=4, count=48)
        self.strap(f"boot_band_{side}", shape, top + np.array([0, 0, -0.030]), (0, 0.16, 1), (sign, 0, 0), 0.020, calf, thick=0.005, lift=0.007, buckle=15, soft=4, count=48)

        shin = knee - ankle
        greave = limb_plate(f"greave_{side}", shape, ankle, knee, (0.10 * sign, 1, 0), 22, 19, (0.20, 0.80), lambda t: 50 + 16 * math.sin(t * 2.6),
                            lambda t, s: 0.008 + 0.011 * max(0, 1 - abs(s) * 1.7) + 0.006 * smoothstep(0.86, 1, t) - 0.004 * smoothstep(0.75, 1, abs(s)), "engraved", 0.004)
        greave["bevel"] = 0.0014
        self.add(greave, calf)
        guard_tree = self.guard_tree
        guard = limb_plate(f"kneeguard_{side}", guard_tree, knee - shin * 0.17, knee + shin * 0.18, (0.05 * sign, 1, 0), 18, 17, (0.0, 1.0),
                           lambda t: 60 - 60 * abs(t - 0.55) ** 1.5, lambda t, s: 0.018 + 0.014 * max(0, 1 - abs(t - 0.5) * 2.2) * max(0, 1 - abs(s) * 1.1) + 0.006 * max(0, 1 - abs(s) * 3), "engraved", 0.004)
        guard["bevel"] = 0.0014
        self.add(guard, f"knee_{side}")
        for k, z in enumerate((-0.055, 0.060)):
            self.strap(f"knee_strap_{side}_{k}", guard_tree, knee + np.array([0, 0, z]), shin, (0, -1, 0), 0.018, {f"knee_{side}": 0.5, f"thigh_{side}" if z > 0 else calf: 0.5}, arc=(-125, 125), count=30, lift=0.003, soft=4)

    def glove(self, side):
        hand, elbow = self.at("hand", side), self.at("elbow", side)
        axis = unit(hand - elbow)
        obj = shell(self.base, f"glove_{side}", "leather", lambda v: ((v - hand) @ axis > -0.09) & (np.abs(v[:, 0]) > 0.4) & (np.sign(v[:, 0]) == np.sign(hand[0])),
                    lambda c: 0.0030 + 0.005 * smoothstep(0.0, -0.05, (c - hand) @ axis), smooth=1, group="body")
        cut(obj, hand - axis * 0.062, -axis)
        store_edge(obj)
        obj["sheet"] = 0.003
        self.add(obj)
        back = -self.palm(side)
        skin = tree(obj, self.coat)
        self.strap(f"wrist_{side}", skin, hand - axis * 0.012, axis, back, 0.020, f"hand_{side}", buckle=40, soft=4, count=40, lift=0.002)
        self.strap(f"gauntlet_{side}", skin, hand - axis * 0.058, axis, back, 0.022, f"lowerarm_{side}", thick=0.006, kind="leather", soft=4, count=40, lift=0.003)
        plate = limb_plate(f"vambrace_{side}", skin, elbow, hand, back, 22, 19, (0.34, 0.80), lambda t: 82 - 14 * t, lambda t, s: 0.006 + 0.008 * max(0, 1 - abs(s) * 2.2) + 0.007 * smoothstep(0.88, 1, t) + 0.004 * smoothstep(0.12, 0, t),
                           "engraved", 0.004)
        plate["bevel"] = 0.0014
        self.add(plate, f"lowerarm_{side}")
        for k, t in enumerate((0.42, 0.66)):
            self.strap(f"vambrace_strap_{side}_{k}", skin, elbow + (hand - elbow) * t, axis, -back, 0.016, f"lowerarm_{side}", arc=(-105, 105), count=26, lift=0.003, buckle=None)
        knuckle = self.at("finger-3-1", side)
        guard = limb_plate(f"handguard_{side}", tree(obj), hand, knuckle, back, 12, 13, (0.22, 0.98), lambda t: 44 + 16 * t, lambda t, s: 0.004 + 0.003 * math.exp(-(s * 4) ** 2), "bronze", 0.0025, smooth=4)
        self.add(guard, f"hand_{side}")
        for n, finger in ((2, "index"), (3, "middle"), (4, "ring"), (5, "pinky")):
            for joint, (t0, t1) in ((1, (0.12, 0.86)), (2, (0.12, 0.84))):
                a, b = self.at(f"finger-{n}-{joint}", side), self.at(f"finger-{n}-{joint + 1}", side)
                self.add(limb_plate(f"{finger}_{joint}_{side}", tree(obj), a, b, back, 6, 7, (t0, t1), lambda t: 58, lambda t, s: 0.0025 + 0.0015 * math.exp(-(s * 3) ** 2), "steel", 0.0015, smooth=1), f"{finger}_0{joint}_{side}")

    # Head ------------------------------------------------------------------

    def head(self):
        obj = shell(self.base, "balaclava", "linen", lambda v: (v[:, 2] > 1.50) & (np.abs(v[:, 0]) < 0.15), 0.004, levels=0, smooth=3, group="body")
        self.add(obj)
        face = tree(obj)
        low, high = np.array([0, 0.060, 1.560]), np.array([0, 0.060, 1.760])

        def muzzle(t, s):
            return 0.007 + 0.016 * math.exp(-(s * 3.2) ** 2) * smoothstep(1.0, 0.45, t) + 0.004 * math.exp(-(s * 9) ** 2)

        self.add(limb_plate("mask", face, low, high, (0, 1, 0), 22, 29, (0.06, 0.515), lambda t: 58 + 22 * t, muzzle, "engraved", 0.004, smooth=12), "head")
        self.add(limb_plate("brow", face, low, high, (0, 1, 0), 12, 29, (0.80, 1.06), lambda t: 74 - 22 * t, lambda t, s: 0.008 + 0.006 * math.exp(-(s * 4) ** 2), "leather", 0.004, smooth=10), "head")
        for k in range(-3, 4):
            if k == 0:
                continue
            x = 0.0085 * k
            hits = [face.ray_cast(Vector((x, 0.4, z)), Vector((0, -1, 0)), 0.4)[0] for z in np.linspace(1.592, 1.628, 6)]
            line = np.array([[x, max(h.y for h in hits if h) + 0.018 - 0.010 * abs(k) / 3, z] for z in np.linspace(1.592, 1.628, 6)])
            self.add(sweep(f"slat_{k}", line, round_rect(0.0032, 0.010, 0.001, 1), "steel", up=(0, 1, 0)), "head")
        for sign in (-1, 1):
            eye = self.at("eye", "l" if sign < 0 else "r")
            d = unit([0.30 * sign, 1, -0.04])
            m = aim(eye + np.array([0.003 * sign, 0.004, 0.0]), d)
            self.add(lathe(f"gasket_{sign}", [(0.030, -0.006), (0.039, -0.002), (0.040, 0.006), (0.034, 0.013)], 30, "leather", m), "head")
            self.add(lathe(f"goggle_{sign}", [(0.034, 0.008), (0.0365, 0.010), (0.0375, 0.018), (0.0355, 0.0215), (0.0365, 0.025), (0.0345, 0.0295), (0.030, 0.0305), (0.0275, 0.027), (0.027, 0.020)], 32, "bronze", m), "head")
            self.add(lathe(f"lens_{sign}", [(0.0, 0.0275), (0.012, 0.0268), (0.021, 0.0245), (0.0275, 0.021)], 28, "lens", m), "head")
            for k in range(6):
                a = math.radians(60 * k + 30)
                p = m @ Vector((0.0365 * math.cos(a), 0.0365 * math.sin(a), 0.0165))
                self.add(lathe(f"goggle_screw_{sign}_{k}", [(0.0, 0.0030), (0.0022, 0.0026), (0.0032, 0.0)], 8, "steel", aim(p, m.to_3x3() @ Vector((math.cos(a), math.sin(a), 0)), d)), "head")
            can = aim(np.array([0.047 * sign, 0.128, 1.592]), [0.62 * sign, 0.80, -0.30])
            self.add(lathe(f"filter_{sign}", [(0.016, -0.018), (0.019, -0.008), (0.024, -0.005), (0.0245, 0.004), (0.022, 0.006), (0.022, 0.010), (0.0245, 0.012), (0.0245, 0.021), (0.0215, 0.024)], 26, "bronze", can), "head")
            self.add(lathe(f"filter_grill_{sign}", [(0.0, 0.0225), (0.005, 0.0225), (0.006, 0.019), (0.009, 0.019), (0.010, 0.0225), (0.013, 0.0225), (0.014, 0.019), (0.017, 0.019), (0.018, 0.0225), (0.0215, 0.0225)], 24, "steel", can), "head")
        middle = (self.at("eye", "l") + self.at("eye", "r")) / 2
        self.add(sweep("bridge", spline([middle + np.array([x, 0.031 - 90 * x * x * 0.1, 0.004]) for x in (-0.014, 0, 0.014)], 7), round_rect(0.013, 0.007, 0.002, 1), "bronze", up=(0, 1, 0)), "head")
        self.strap("goggle_strap", face, middle * np.array([1, 0.4, 1]), (0, 0.10, 1), (0, -1, 0), 0.030, "head", arc=(-135, 135), count=48, lift=0.003)
        self.strap("mask_strap", face, np.array([0, 0.045, 1.612]), (0, -0.30, 1), (0, -1, 0), 0.018, "head", arc=(-128, 128), count=48, lift=0.003)

    def cowl(self):
        """Hood, cowl and shoulder mantle as one draped cloth. Rows run from the crown to the hem, columns around the head."""
        rows, cols = 78, 128
        head = np.array([0, 0.045, 1.70])
        #  height, half width, front depth, back depth, opening half angle (degrees)
        profile = np.array([
            [1.880, 0.004, 0.006, 0.010, 0],
            [1.875, 0.030, 0.052, 0.062, 0],
            [1.858, 0.064, 0.108, 0.116, 0],
            [1.832, 0.090, 0.156, 0.156, 5],
            [1.795, 0.109, 0.174, 0.176, 30],
            [1.748, 0.121, 0.176, 0.184, 43],
            [1.692, 0.124, 0.167, 0.180, 48],
            [1.638, 0.119, 0.152, 0.166, 48],
            [1.590, 0.113, 0.136, 0.138, 41],
            [1.552, 0.112, 0.118, 0.124, 20],
            [1.530, 0.124, 0.116, 0.126, 0],
            [1.510, 0.152, 0.126, 0.138, 0],
            [1.486, 0.198, 0.146, 0.160, 0],
            [1.448, 0.246, 0.166, 0.184, 0],
            [1.392, 0.282, 0.180, 0.204, 0],
            [1.335, 0.306, 0.190, 0.220, 0],
        ])
        even = np.array([1, 1, 1, 1, 0.001])
        table = spline(profile * even, rows) / even

        def at(i, j):
            z, wide, front, back, opening = table[i]
            opening = max(opening, 0)
            s = j / cols
            a = math.radians(opening) + s * (2 * math.pi - 2 * math.radians(opening))
            depth = front if math.cos(a) > 0 else back
            hem = smoothstep(1.48, 1.36, z)
            drop = -0.10 * hem * (max(0, -math.cos(a)) ** 2 + 0.35 * max(0, math.cos(a)) ** 6)
            fold = 1 + 0.060 * hem * math.sin(a * 11 + 0.6) + 0.02 * hem * math.sin(a * 19)
            crest = 0.012 * math.exp(-(math.sin(a) * 4) ** 2) * smoothstep(1.86, 1.80, z) * smoothstep(1.60, 1.70, z)
            return (wide * math.sin(a) * fold, head[1] - 0.02 + (depth * fold + crest) * math.cos(a), z + drop)

        obj = grid("cowl", rows, cols, at, "wool", closed=True, uv=lambda i, j: (j / cols * 1.5, i / rows * 0.85), period=1.5)
        gap = [i for i in range(rows) if table[i][4] > 0.6]
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.faces.ensure_lookup_table()
        bmesh.ops.delete(bm, geom=[bm.faces[i * cols + cols - 1] for i in range(gap[0], gap[-1])], context="FACES_ONLY")
        bm.to_mesh(obj.data)
        bm.free()
        face_out(obj, lambda p: p - head)
        co = points(obj)
        rim = np.array([[1.0 if (j < 3 or j > cols - 4) and i in gap else 0.0 for j in range(cols)] for i in range(rows)]).ravel()
        top = smoothstep(1.66, 1.82, co[:, 2]) * 0.75
        drape(obj, [self.armour, self.coat, self.skull], np.clip(np.maximum(rim, top), 0, 1), frames=40, bending=2.2, tension=26, shrink=-0.03, gap=0.008, mass=0.3)
        relax(obj, 2, 0.5)
        relax(obj, 30, 0.5, mask=smoothstep(1.80, 1.86, points(obj)[:, 2]))
        co = points(obj)
        w = body_weights(self.base, co, spread=14)
        up = smoothstep(1.50, 1.62, table[:, 0].repeat(cols))
        w = {b: v * (1 - up) for b, v in w.items() if b != "head"}
        w["head"] = up
        weigh(obj, w)
        store_edge(obj)
        self.mantle = self.add(obj)
        self.mantle_tree = tree(obj, keep=lambda c: c.z < 1.60)
        self.shoulder_tree = tree(obj, keep=lambda c: c.z < 1.485)
        self.add(hem(obj, "mantle_hem", [(rows - 1) * cols + j for j in range(cols)], 0.0042, "leather", closed=True))
        rail = [co[i * cols] for i in gap[::-1]] + [co[i * cols + cols - 1] for i in gap]
        self.add(sweep("hood_rim", soften(spline(rail, 70), 3, closed=False), circle(0.0055, 8), "leather", up=(0, 1, 0)), {"head": 1.0})
        spine = soften(np.array([co[i * cols + cols // 2] for i in range(6, rows) if table[i][0] > 1.60]), 4, closed=False)
        self.add(sweep("hood_seam", spline(spine, 40), round_rect(0.016, 0.004, 0.0015, 1), "strap", ups=[unit(p - head) for p in spline(spine, 40)]), "head")

    def ribbon(self, name, start, length, width, joints, sway):
        """Loose scarf end on its own bones, modelled trailing backwards."""
        rows, cols = joints * 7 + 1, 8
        start = np.asarray(start, dtype=float)

        def at(i, j):
            t, s = i / (rows - 1), -1 + 2 * j / (cols - 1)
            p = start + np.array([sway * t, -0.035 * smoothstep(0, 0.1, t) - 0.72 * length * t, 0.03 * smoothstep(0, 0.12, t) - 0.66 * length * t])
            p[2] += 0.020 * math.sin(t * 9) * t + 0.010 * math.sin(s * 4 + t * 5)
            w = width * (0.45 + 0.55 * smoothstep(0, 0.35, t))
            return p + np.array([s * w * 0.5, 0, 0.010 * math.sin(s * 5 + t * 7 + sway * 30)])

        obj = grid(name, rows, cols, at, "sash", uv=lambda i, j: (j / (cols - 1) * width, i / (rows - 1) * length))
        face_out(obj, lambda p: np.array([0, -1.0, 1.0]))
        self.chain(obj, name, rows, cols, joints, [at(int((rows - 1) * k / joints), cols // 2) for k in range(joints + 1)], "spine_03")

    def chain(self, obj, name, rows, cols, joints, middle, parent):
        self.chains[name] = (parent, np.array(middle))
        t = np.arange(rows).repeat(cols) / (rows - 1) * joints
        w = {parent: smoothstep(0.40, 0.0, t)}
        for k in range(joints):
            own = np.clip(1.5 - t, 0, 1) if k == 0 else np.clip(t - (joints - 1.5), 0, 1) if k == joints - 1 else np.clip(1 - np.abs(t - (k + 0.5)), 0, 1)
            w[f"{name}_{k + 1}"] = own * smoothstep(0, 0.40, t)
        weigh(obj, w)
        store_edge(obj)
        self.add(obj)
        round_trip = [i * cols for i in range(rows)] + [(rows - 1) * cols + j for j in range(1, cols - 1)] + [i * cols + cols - 1 for i in range(rows - 1, -1, -1)]
        self.add(hem(obj, f"{name}_hem", round_trip, 0.0026 if parent == "spine_03" else 0.0040, "leather" if parent == "pelvis" else "sash"))

    def scarf(self):
        """Three loops of cloth around the neck, with two ends in the wind and a brooch."""
        for k, (z, lift, thick, tilt) in enumerate(((1.530, 0.013, 0.030, 0.16), (1.556, 0.015, 0.027, 0.02), (1.507, 0.012, 0.026, 0.30))):
            path, away = ring_on(self.mantle_tree, np.array([0, 0.022, z]), (0, tilt, 1), (0, 1, 0), 72, reach=0.3)
            path = soften(path, 8)
            for q, a in enumerate(np.linspace(0, 2 * math.pi, 72, endpoint=False)):
                path[q] += away[q] * (lift + 0.007 * math.sin(a * 3 + k * 2) + 0.004 * math.sin(a * 5 + k)) + np.array([0, 0, 0.006 * math.sin(a * 4 + k)])
            out = [unit([p[0], p[1] - 0.022, 0.25]) for p in path]
            section = [(math.cos(b) * thick * (1 + 0.22 * math.cos(3 * b + k)), math.sin(b) * thick * 0.62 * (1 + 0.18 * math.sin(5 * b))) for b in np.linspace(0, 2 * math.pi, 18, endpoint=False)]
            obj = sweep(f"scarf_loop_{k}", path, section, "sash", ups=out, closed=True)
            obj.data.shade_smooth()
            co = points(obj)
            set_points(obj, co + normals(obj) * (0.008 * wrinkle(co, 20, k * 3, (1, 1, 2.2)))[:, None])
            weigh(obj, body_weights(self.base, points(obj), spread=16, allow=("spine_03", "neck_01", "clavicle_l", "clavicle_r")))
            self.add(obj)
        self.ribbon("scarf_a", (-0.095, -0.120, 1.515), 0.80, 0.105, 5, -0.30)
        self.ribbon("scarf_b", (-0.050, -0.135, 1.500), 0.52, 0.090, 4, -0.10)
        gem = aim((0.0, 0.178, 1.462), (0, 1, 0.45))
        self.add(lathe("brooch", [(0.0, -0.004), (0.030, -0.004), (0.033, 0.0), (0.031, 0.005), (0.024, 0.0065), (0.021, 0.004), (0.017, 0.004)], 28, "bronze", gem, wave=lambda a, k: 1 + 0.05 * math.cos(a * 7)), "spine_03")
        self.add(lathe("brooch_gem", [(0.0, 0.0125), (0.008, 0.011), (0.015, 0.0065), (0.0175, 0.002)], 18, "glow", gem), "spine_03")

    # Belt, coat tails and armour --------------------------------------------

    def belt(self):
        hips = {"pelvis": 0.75, "spine_01": 0.25}
        centre = np.array([0, 0.01, 1.035])
        self.strap("sash", self.hip_tree, centre + np.array([0, 0, -0.030]), (0.05, 0.02, 1), (0, 1, 0), 0.085, hips, thick=0.012, lift=0.003, kind="sash", count=96, soft=5, reach=0.4)
        self.strap("sash_fold", self.hip_tree, centre + np.array([0, 0, -0.012]), (-0.09, 0.02, 1), (0, 1, 0), 0.030, hips, thick=0.012, lift=0.011, kind="sash", count=96, soft=5, reach=0.4)
        self.strap("belt", self.hip_tree, centre + np.array([0, 0, 0.022]), (0, 0.02, 1), (0, 1, 0), 0.050, hips, thick=0.006, lift=0.013, count=96, soft=6, buckle=0, reach=0.4)
        self.strap("belt_low", self.hip_tree, centre + np.array([0, 0, -0.050]), (0.20, 0.03, 1), (0, 1, 0), 0.028, "pelvis", thick=0.005, lift=0.019, count=96, soft=6, buckle=335, reach=0.4)
        belted = tree(*[p for p in self.parts if p.name.startswith(("belt", "sash", "vest", "trousers"))])
        for name, angle, size, z in (("pouch_a", 236, (0.090, 0.045, 0.085), 0.985), ("pouch_b", 200, (0.062, 0.036, 0.070), 0.985), ("pouch_c", 318, (0.075, 0.040, 0.095), 0.975)):
            a = math.radians(angle)
            d = np.array([math.cos(a), math.sin(a), 0])
            hit = belted.ray_cast(Vector(d * 0.6 + np.array([0, 0, z])), Vector(-d), 0.6)[0]
            m = aim(np.array(hit) + d * size[1] * 0.42, d)
            for lid, (sx, sy, sz, cy, cz) in enumerate(((1, 1, 1, 0, 0), (1.08, 0.46, 1.14, 0.32, 0.03))):
                box = [(x * size[0] * sx / 2, y * size[2] * sy / 2 + cy * size[2], q * size[1] * sz / 2 + cz * size[1]) for x in (-1, 1) for y in (-1, 1) for q in (-1, 1)]
                part = make(f"{name}_{lid}", box, [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]], "leather")
                bm = bmesh.new()
                bm.from_mesh(part.data)
                bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
                bm.to_mesh(part.data)
                bm.free()
                bevel(part, size[1] * 0.26, 4)
                part.data.transform(m)
                self.add(part, {"pelvis": 1.0})
            front = np.array(m @ Vector((0, 0, size[1] * 0.62)))
            self.buckle(f"{name}_clasp", front, d, (0, 0, 1), 0.020, "pelvis")
        for k in range(3):
            a = math.radians(28 + 13 * k)
            d = np.array([math.cos(a), math.sin(a), 0])
            hit = np.array(belted.ray_cast(Vector(d * 0.6 + np.array([0, 0, 1.0])), Vector(-d), 0.6)[0]) + d * 0.020
            m = aim(hit + np.array([0, 0, -0.030]), (0, 0, 1), d)
            self.add(lathe(f"vial_{k}", [(0.010, -0.030), (0.0115, -0.026), (0.0115, 0.026), (0.010, 0.030)], 16, "glow", m), "pelvis")
            for h in (-0.034, 0.030):
                self.add(lathe(f"vial_cap_{k}_{h}", [(0.0, h - 0.005), (0.013, h - 0.005), (0.0145, h - 0.002), (0.0145, h + 0.007), (0.012, h + 0.010), (0.0, h + 0.010)], 16, "bronze", m), "pelvis")
        for side, s in (("l", -1), ("r", 1)):
            for k, (angle, long) in enumerate(((58, 0.92), (84, 1.0), (110, 0.9))):
                a = math.radians(90 - s * angle)
                plate = limb_plate(f"tasset_{side}_{k}", belted, (0, 0.01, 1.010), (0, 0.01, 0.830), (math.cos(a), math.sin(a), 0), 16, 11, (0.0, long), lambda t: 15.5 - 5.0 * t ** 3,
                                   lambda t, q, k=k: 0.012 + 0.005 * (k % 2) + 0.030 * t - 0.004 * q * q, "leather", 0.006, reach=0.4)
                t = (1.010 - points(plate)[:, 2]) / 0.18
                self.add(plate, {"pelvis": 1 - 0.7 * smoothstep(0, 0.7, t), f"thigh_{side}": 0.7 * smoothstep(0, 0.7, t)})
        self.belted = belted

    def tails(self):
        """Four coat panels behind the belt, modelled swept back, each on its own bone chain."""
        waist, _ = ring_on(tree(self.armour, self.trouser), np.array([0, 0.01, 1.0]), (0, 0, 1), (0, -1, 0), 361, lift=0.006, arc=(-180, 180))
        waist = soften(waist, 8, closed=False)
        for name, a0, a1, length, back, flare in (("tail_r", 1, 50, 0.80, 0.66, 0.09), ("tail_l", -1, -50, 0.80, 0.66, -0.09), ("side_r", 42, 92, 0.56, 0.50, 0.14), ("side_l", -42, -92, 0.56, 0.50, -0.14)):
            rows, cols = 40, 24
            inner = name.startswith("side")

            def at(i, j, a0=a0, a1=a1, length=length, back=back, flare=flare, inner=inner):
                t, s = i / (rows - 1), j / (cols - 1)
                p = waist[int(round(a0 + (a1 - a0) * s)) + 180].copy()
                out = unit([p[0], p[1] - 0.01, 0])
                sag = t * length
                p += np.array([flare * t * (0.3 + s), 0, 0]) + out * (0.03 * math.sin(min(t * 4, 1.57)) + (-0.004 if inner else 0.012))
                p += np.array([0, -math.sin(back) * sag * (0.35 + 0.65 * t), -math.cos(back) * sag])
                pleat = math.sin(s * 14 + a0) * 0.5 + 0.35 * math.sin(s * 23 + 1.7 + t * 1.5) + 0.3 * math.sin(s * 6 + t * 2)
                p += out * pleat * (0.004 + 0.026 * t ** 0.8)
                p[2] -= 0.06 * t * (1 - s if not inner else s) + 0.012 * math.sin(s * 14 + 1) * t
                return p

            obj = grid(name, rows, cols, at, "wool", uv=lambda i, j, length=length: (j / (cols - 1) * 0.3, i / (rows - 1) * length))
            face_out(obj, lambda p: np.array([p[0] * 0.5, p[1] - 0.05, 0.1]))
            co = points(obj)
            set_points(obj, co + normals(obj) * (0.007 * wrinkle(co, 11, a0, (1, 1, 0.35)))[:, None])
            joints = 4 if name.startswith("tail") else 3
            self.chain(obj, name, rows, cols, joints, [at(int((rows - 1) * k / joints), cols // 2) for k in range(joints + 1)], "pelvis")

    def back_plates(self):
        """Overlapping lames down the spine, the part of the rider the player sees most."""
        a, b = np.array([0, 0.0, 1.075]), np.array([0, -0.005, 1.345])
        for k in range(4):
            t0 = k / 6
            z = 1.075 + 0.27 * (t0 + 0.1)
            plate = limb_plate(f"lame_{k}", self.torso_tree, a, b, (0, -1, 0), 9, 17, (t0 - 0.03, t0 + 0.20), lambda t, k=k: 19 + 3.4 * k + 3 * math.sin(t * math.pi),
                               lambda t, s, k=k: 0.010 + 0.007 * (1 - t) + 0.009 * math.exp(-(s * 6) ** 2) - 0.003 * s * s, "engraved" if k % 2 else "bronze", 0.004, reach=0.4)
            self.add(plate, {"spine_01": smoothstep(1.16, 1.08, z), "spine_02": smoothstep(1.08, 1.16, z) * smoothstep(1.30, 1.20, z), "spine_03": smoothstep(1.20, 1.30, z)})

    def shoulders(self):
        """Engraved pauldron of four lames on the left shoulder, over the mantle."""
        shoulder, elbow = self.at("shoulder", "l"), self.at("elbow", "l")
        axis = unit(elbow - shoulder)
        a = shoulder - axis * 0.075 + np.array([0, -0.004, -0.004])
        b = a + axis * 0.26
        for k in range(4):
            t0 = 0.10 + 0.17 * k
            plate = limb_plate(f"pauldron_{k}", self.shoulder_tree, a, b, (-0.40, 0.0, 1.0), 12, 23, (t0, t0 + (0.30 if k == 0 else 0.25)),
                               lambda t, k=k: (76 - 7 * k) * (0.62 + 0.38 * math.sin(math.pi * (0.12 + 0.76 * t)) ** 0.5),
                               lambda t, q, k=k: 0.007 + 0.004 * (4 - k) + 0.006 * smoothstep(0.6, 1.0, t) + 0.006 * math.exp(-(q * 6) ** 2), "engraved", 0.0045, smooth=24, reach=0.2)
            self.add(plate, {"clavicle_l": 0.55 * (1 - k / 3), "upperarm_l": 0.45 + 0.55 * k / 3})
