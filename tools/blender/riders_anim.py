"""Skeleton and clips. A clip is a list of timed poses written as numbers; every part of the body follows them with its own delay, so motion
runs from the hips to the fingertips. Feet are solved onto fixed pads of the glider in every frame."""
import math

import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector

from riders_base import rest_frame

FPS = 30
DECK = 0.115
#        x      y     yaw out in degrees
PADS = {"l": (-0.43, 0.13, 27), "r": (0.44, -0.10, -36)}
FINGERS = ("thumb", "index", "middle", "ring", "pinky")


def build_skeleton(base, chains, extra):
    """chains: {name: joint positions}, parented to the pelvis unless given in extra; extra: [(name, parent, head, tail, side)]."""
    data = bpy.data.armatures.new("rider_skeleton")
    rig = bpy.data.objects.new("rider_skeleton", data)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode="EDIT")

    def add(name, parent, head, tail, side):
        bone = data.edit_bones.new(name)
        bone.head, bone.tail = Vector(head), Vector(tail)
        m = rest_frame(head, tail, side)
        bone.align_roll(m.col[2].to_3d())
        if parent:
            bone.parent = data.edit_bones[parent]

    add("root", None, (0, 0, 0), (0, 0.2, 0), (0, 0, 1))
    done = {"Root"}
    todo = [b for b in base.rig if b != "Root"]
    while todo:
        name = todo.pop(0)
        parent = base.rig[name]["parent"]
        if parent not in done:
            todo.append(name)
            continue
        side = (0, 1, 0) if not name.startswith(("foot", "ball")) else (0, 0, 1)
        add(name, "root" if parent == "Root" else parent, base.end(name, "head"), base.end(name, "tail"), side)
        done.add(name)
    for side in "lr":
        add(f"knee_{side}", f"thigh_{side}", base.end(f"calf_{side}", "head"), base.end(f"calf_{side}", "tail"), (0, 1, 0))
        add(f"elbow_{side}", f"upperarm_{side}", base.end(f"lowerarm_{side}", "head"), base.end(f"lowerarm_{side}", "tail"), (0, 1, 0))
    for name, (parent, joints) in chains.items():
        for k in range(len(joints) - 1):
            add(f"{name}_{k + 1}", parent if k == 0 else f"{name}_{k}", joints[k], joints[k + 1], (0, 1, 0.2))
    for name, parent, head, tail, side in extra:
        add(name, parent, head, tail, side)
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def turn(yaw=0, pitch=0, roll=0):
    """Degrees. yaw left +, pitch up +, roll to the right +, about Z, X, Y in rider axes."""
    return (Euler((0, 0, math.radians(yaw))).to_matrix() @ Euler((math.radians(pitch), 0, 0)).to_matrix() @ Euler((0, math.radians(roll), 0)).to_matrix())


def bend(d0, h0, d1, h1):
    """Rotation that carries direction d0 with hinge h0 onto d1 with hinge h1."""
    def frame(d, h):
        d = Vector(d).normalized()
        h = Vector(h)
        h = (h - d * h.dot(d)).normalized()
        return Matrix((d, h, d.cross(h))).transposed()
    return frame(d1, h1) @ frame(d0, h0).transposed()


class Poser:
    """Turns pose numbers into world matrices for every bone."""

    def __init__(self, rig):
        self.rig = rig
        self.rest = {b.name: b.matrix_local.copy() for b in rig.data.bones}
        self.head = {b.name: b.head_local.copy() for b in rig.data.bones}
        self.tail = {b.name: b.tail_local.copy() for b in rig.data.bones}
        self.parent = {b.name: b.parent.name if b.parent else None for b in rig.data.bones}
        self.order = [b.name for b in rig.data.bones]

    def solve(self, p):
        rot, pos = {}, {}

        def place(name, r):
            """r: world rotation relative to rest."""
            parent = self.parent[name]
            rot[name] = r
            pos[name] = pos[parent] + rot[parent] @ (self.head[name] - self.head[parent])

        rot["root"], pos["root"] = Matrix.Identity(3), Vector((0, 0, 0))
        pelvis = turn(*p["pelvis_turn"])
        rot["pelvis"], pos["pelvis"] = pelvis, Vector(p["pelvis"])
        chest = pelvis @ turn(*p["spine_turn"])
        q0, q1 = pelvis.to_quaternion(), chest.to_quaternion()
        for k, name in enumerate(("spine_01", "spine_02", "spine_03")):
            place(name, q0.slerp(q1, (k + 1) / 3).to_matrix())
        look = turn(*p["look"]).to_quaternion()
        place("neck_01", q1.slerp(look, 0.45).to_matrix())
        place("head", look.to_matrix())
        for side, sign in (("l", 1), ("r", -1)):
            shrug = p["shrug_" + side]
            place("clavicle_" + side, chest @ turn(sign * shrug[1], 0, sign * shrug[0]))
            upper, fore, wrist, curl = p["arm_" + side]
            flip = Vector((-sign, 1, 1))
            u = (chest @ (Vector(upper).normalized() * flip)).normalized()
            f = (chest @ (Vector(fore).normalized() * flip)).normalized()
            a, b = f"upperarm_{side}", f"lowerarm_{side}"
            u0 = (self.tail[a] - self.head[a]).normalized()
            f0 = (self.head["hand_" + side] - self.head[b]).normalized()
            hinge = u.cross(f)
            place(a, bend(u0, u0.cross(f0), u, hinge))
            place(b, bend(f0, u0.cross(f0), f, hinge))
            place("elbow_" + side, rot[a].to_quaternion().slerp(rot[b].to_quaternion(), 0.5).to_matrix())
            hand = "hand_" + side
            across = (self.head["pinky_01_" + side] - self.head["index_01_" + side]).normalized()
            along = (self.head["middle_01_" + side] - self.head[hand]).normalized()
            palm = across.cross(along) * sign
            palm = palm.normalized()
            twist = Quaternion(along, math.radians(sign * wrist[2])).to_matrix()
            flex = Quaternion(across, math.radians(sign * wrist[0])).to_matrix()
            swing = Quaternion(palm, math.radians(sign * wrist[1])).to_matrix()
            local = twist @ flex @ swing
            place(hand, rot[b] @ local)
            for n, finger in enumerate(FINGERS):
                amount = curl[n] if isinstance(curl, (list, tuple)) else curl
                r = rot[hand]
                for joint in range(1, 4):
                    bone = f"{finger}_0{joint}_{side}"
                    d = (self.tail[bone] - self.head[bone]).normalized()
                    axis = d.cross(palm)
                    if finger == "thumb":
                        axis = (axis + along * 0.5 * sign).normalized()
                    step = amount * (0.75 if joint == 1 else 1.1 if joint == 2 else 0.7)
                    r = r @ Quaternion(axis.normalized(), math.radians(step)).to_matrix()
                    place(bone, r)
        for side, sign in (("l", 1), ("r", -1)):
            x, y, yaw = PADS[side]
            foot, ball = "foot_" + side, "ball_" + side
            r = turn(yaw - sign * 8)
            sole = Vector((self.head[foot].x, self.head[foot].y + 0.06, 0))
            ankle = Vector((x, y, DECK)) + r @ (self.head[foot] - sole)
            thigh, calf = "thigh_" + side, "calf_" + side
            hip = pos["pelvis"] + pelvis @ (self.head[thigh] - self.head["pelvis"])
            knee, shin = self.knee(hip, ankle, side, turn(yaw * p["knee_out"]) @ Vector((0, 1, 0.12)))
            d0 = (self.head[calf] - self.head[thigh]).normalized()
            s0 = (self.head[foot] - self.head[calf]).normalized()
            h0 = Vector((1, 0, 0))
            hinge = shin.cross(knee)
            rot[thigh], pos[thigh] = bend(d0, h0, knee, hinge), hip
            place(calf, bend(s0, h0, shin, hinge))
            place("knee_" + side, rot[thigh].to_quaternion().slerp(rot[calf].to_quaternion(), 0.5).to_matrix())
            rot[foot], pos[foot] = r, ankle
            place(ball, r)
        for name in self.order:
            if name not in rot:
                place(name, rot[self.parent[name]] @ p.get("extra", {}).get(name, Matrix.Identity(3)))
        return rot, pos

    def knee(self, hip, ankle, side, pole):
        a = (self.head["calf_" + side] - self.head["thigh_" + side]).length
        b = (self.head["foot_" + side] - self.head["calf_" + side]).length
        line = ankle - hip
        d = line.length
        if d > (a + b) * 0.998:
            raise ValueError(f"leg {side} cannot reach its pad: {d:.3f} of {a + b:.3f}")
        c = (a * a + d * d - b * b) / (2 * a * d)
        n = line.normalized()
        out = (pole - n * pole.dot(n)).normalized()
        knee = hip + n * a * c + out * a * math.sqrt(max(0, 1 - c * c))
        return (knee - hip).normalized(), (ankle - knee).normalized()

    def write(self, p, frame):
        rot, pos = self.solve(p)
        for name in self.order:
            bone = self.rig.pose.bones[name]
            world = (rot[name] @ self.rest[name].to_3x3()).to_4x4()
            world.translation = pos[name]
            parent = self.parent[name]
            if parent:
                pw = (rot[parent] @ self.rest[parent].to_3x3()).to_4x4()
                pw.translation = pos[parent]
                local = (self.rest[parent].inverted() @ self.rest[name]).inverted() @ (pw.inverted() @ world)
            else:
                local = self.rest[name].inverted() @ world
            q = local.to_quaternion()
            last = self.last.get(name)
            if last and last.dot(q) < 0:
                q.negate()
            self.last[name] = q
            bone.rotation_mode = "QUATERNION"
            bone.rotation_quaternion = q
            bone.keyframe_insert("rotation_quaternion", frame=frame)
            if name == "pelvis":
                bone.location = local.translation
                bone.keyframe_insert("location", frame=frame)
        return rot, pos


def flat(p):
    """Pose numbers as one row per channel."""
    out = {}
    for key in ("pelvis", "pelvis_turn", "spine_turn", "look", "shrug_l", "shrug_r"):
        out[key] = list(p[key])
    out["knee_out"] = [p["knee_out"]]
    for side in "lr":
        for name, values in zip(("upper", "fore", "wrist", "curl"), p["arm_" + side]):
            out[f"{name}_{side}"] = list(Vector(values).normalized()) if name in ("upper", "fore") else list(values)
    return out


# Seconds each part trails the hips. The eyes go first.
TRAIL = {"look": -0.035, "spine_turn": 0.03, "shrug": 0.045, "upper": 0.05, "fore": 0.085, "wrist": 0.12, "curl": 0.11}


def curve(times, values, t):
    """Smooth curve through the keys that rests at every turning point and never swings past a key."""
    i = int(np.clip(np.searchsorted(times, t, side="right") - 1, 0, len(times) - 2))
    slope = [(values[k + 1] - values[k]) / (times[k + 1] - times[k]) for k in range(len(times) - 1)]

    def tangent(k):
        if k <= 0 or k >= len(times) - 1 or slope[k - 1] * slope[k] <= 0:
            return 0.0
        a, b = times[k] - times[k - 1], times[k + 1] - times[k]
        return 3 * (a + b) / ((2 * b + a) / slope[k - 1] + (b + 2 * a) / slope[k])

    h = times[i + 1] - times[i]
    u = min(1.0, max(0.0, (t - times[i]) / h))
    u2, u3 = u * u, u * u * u
    return ((2 * u3 - 3 * u2 + 1) * values[i] + (u3 - 2 * u2 + u) * h * tangent(i) + (3 * u2 - 2 * u3) * values[i + 1] + (u3 - u2) * h * tangent(i + 1))


def pose(base=None, **changes):
    out = dict(base or RIDE)
    out.update(changes)
    return out


def nudge(base, **changes):
    """The base pose with numbers added to it."""
    out = dict(base)
    for key, delta in changes.items():
        if key.startswith("arm"):
            out[key] = tuple(tuple(a + b for a, b in zip(v, d)) for v, d in zip(base[key], list(delta) + [(0,) * 3, (0,) * 5][len(delta) - 2:]))
        else:
            out[key] = tuple(a + b for a, b in zip(base[key], delta))
    return out


# arm: upper arm direction, forearm direction, wrist (flex, side, twist), finger curl; x points away from the body.
OPEN, SOFT, LOOSE, FIST = (2, 2, 4, 6, 8), (14, 18, 24, 30, 34), (18, 24, 30, 36, 42), (50, 74, 78, 80, 82)
RIDE = dict(
    pelvis=(0.0, -0.075, 0.80), pelvis_turn=(-9, -20, 0), spine_turn=(5, -14, 0), look=(0, 3, 0), knee_out=1.0,
    shrug_l=(6, 6), shrug_r=(4, -2),
    arm_l=((0.86, 0.30, -0.52), (0.72, 0.62, -0.30), (-8, 0, 0), (12, 14, 20, 26, 32)),
    arm_r=((0.90, -0.22, -0.48), (0.80, 0.42, -0.42), (-6, 0, 0), SOFT),
)
STAND = pose(pelvis=(0.0, -0.045, 0.855), pelvis_turn=(-8, -9, 0), spine_turn=(5, -5, 0), look=(0, 1, 0), shrug_l=(0, 2), shrug_r=(0, 0),
             arm_l=((0.60, 0.06, -0.80), (0.46, 0.40, -0.79), (-4, 0, 0), LOOSE), arm_r=((0.60, -0.10, -0.80), (0.46, 0.32, -0.82), (-4, 0, 0), LOOSE))
LEAN_LEFT = pose(pelvis=(-0.115, -0.05, 0.755), pelvis_turn=(2, -18, -15), spine_turn=(10, -10, -13), look=(14, 2, -12),
                 arm_l=((0.80, 0.18, -0.68), (0.62, 0.50, -0.72), (-14, 0, 0), (6, 8, 12, 18, 24)), arm_r=((0.93, -0.18, 0.16), (0.90, 0.22, 0.26), (-10, 0, 0), (12, 14, 20, 26, 30)))
LEAN_RIGHT = pose(pelvis=(0.115, -0.075, 0.755), pelvis_turn=(-20, -18, 15), spine_turn=(-8, -10, 13), look=(-14, 2, 12),
                  arm_l=((0.93, 0.05, 0.18), (0.90, 0.36, 0.24), (-10, 0, 0), (12, 14, 20, 26, 30)), arm_r=((0.78, 0.02, -0.72), (0.62, 0.42, -0.74), (-14, 0, 0), (6, 8, 12, 18, 24)))
CROUCH = pose(pelvis=(0.0, -0.165, 0.655), pelvis_turn=(-12, -30, 0), spine_turn=(7, -20, 0), look=(0, 8, 0), shrug_l=(8, 8), shrug_r=(10, -8),
              arm_l=((0.84, 0.28, -0.46), (0.22, 0.92, 0.30), (-8, 0, 0), (36, 48, 54, 58, 60)), arm_r=((0.72, -0.56, -0.42), (0.46, 0.10, -0.88), (4, 0, 0), (36, 48, 54, 58, 60)))
BOOST = pose(pelvis=(0.0, -0.13, 0.645), pelvis_turn=(-12, -36, 0), spine_turn=(8, -24, 0), look=(0, 4, 0), shrug_l=(10, 10), shrug_r=(8, -8),
             arm_l=((0.84, 0.30, -0.46), (0.12, 0.92, 0.36), (-6, 0, 0), (45, 62, 66, 68, 70)), arm_r=((0.62, -0.30, -0.72), (0.42, -0.22, -0.88), (8, 0, 0), (45, 60, 64, 66, 68)))
BRAKE = pose(pelvis=(0.0, -0.20, 0.735), pelvis_turn=(-12, 6, 0), spine_turn=(6, -2, 0), look=(0, -4, 0),
             arm_l=((0.88, 0.34, 0.10), (0.68, 0.66, 0.32), (-38, 0, 0), OPEN), arm_r=((0.92, 0.16, 0.08), (0.74, 0.58, 0.34), (-38, 0, 0), OPEN))
DAZED = pose(pelvis=(-0.06, -0.16, 0.725), pelvis_turn=(3, -10, -8), spine_turn=(10, -2, -10), look=(14, -20, -16),
             arm_l=((0.84, 0.16, -0.30), (0.62, 0.56, -0.10), (26, 0, 0), LOOSE), arm_r=((0.92, 0.20, 0.06), (0.74, 0.62, 0.10), (26, 0, 0), LOOSE))


def mirrored(p):
    """Same attitude to the other side. The stance stays, because the feet do."""
    def twist(v, rest):
        return (2 * rest[0] - v[0], v[1], -v[2])
    return pose(p, pelvis=(-p["pelvis"][0], *p["pelvis"][1:]), pelvis_turn=twist(p["pelvis_turn"], RIDE["pelvis_turn"]), spine_turn=twist(p["spine_turn"], RIDE["spine_turn"]),
                look=(-p["look"][0], p["look"][1], -p["look"][2]), shrug_l=p["shrug_r"], shrug_r=p["shrug_l"], arm_l=p["arm_r"], arm_r=p["arm_l"])


FALL_LEFT = pose(pelvis=(-0.185, -0.12, 0.66), pelvis_turn=(8, -20, -24), spine_turn=(12, -14, -26), look=(22, -16, -22), shrug_r=(20, 0),
                 arm_l=((0.88, 0.10, -0.46), (0.80, 0.30, -0.52), (-20, 0, 0), OPEN), arm_r=((0.72, 0.10, 0.68), (0.62, 0.30, 0.72), (-16, 0, 0), OPEN))
FLAIL_LEFT = pose(FALL_LEFT, pelvis=(-0.15, -0.17, 0.70), spine_turn=(4, 6, -20), look=(10, -8, -14),
                  arm_l=((0.90, -0.34, 0.26), (0.84, -0.30, 0.44), (-20, 0, 0), OPEN), arm_r=((0.76, 0.62, 0.20), (0.50, 0.80, 0.34), (-16, 0, 0), OPEN))
CATCH = pose(pelvis=(-0.03, -0.17, 0.585), pelvis_turn=(-6, -38, -3), spine_turn=(8, -27, -4), look=(4, 0, 0), shrug_l=(-4, 10), shrug_r=(14, -6),
             arm_l=((0.74, 0.42, -0.60), (0.36, 0.30, -0.88), (-34, 0, 0), OPEN), arm_r=((0.90, -0.42, 0.24), (0.84, -0.26, 0.40), (-10, 0, 0), SOFT))
TUCK = pose(pelvis=(0.0, -0.07, 0.605), pelvis_turn=(-14, -39, 0), spine_turn=(10, -26, 0), look=(0, 8, 0),
            arm_l=((0.76, 0.52, -0.30), (-0.22, 0.78, 0.60), (0, 0, 0), (40, 55, 60, 62, 64)), arm_r=((0.76, 0.46, -0.36), (-0.22, 0.72, 0.68), (0, 0, 0), (40, 55, 60, 62, 64)))
SPREAD = pose(pelvis=(0.0, -0.09, 0.745), pelvis_turn=(-9, -20, 0), spine_turn=(5, -8, 0),
              arm_l=((0.93, 0.08, 0.16), (0.90, 0.32, 0.20), (-16, 0, 0), OPEN), arm_r=((0.95, -0.14, 0.14), (0.90, 0.22, 0.20), (-16, 0, 0), OPEN))
SLUMP = pose(pelvis=(0.015, -0.13, 0.775), pelvis_turn=(-9, -14, 2), spine_turn=(5, -26, 2), look=(-3, -30, 3), shrug_l=(-9, 10), shrug_r=(-9, -10),
             arm_l=((0.58, 0.30, -0.76), (0.42, 0.62, -0.66), (12, 0, 0), LOOSE), arm_r=((0.60, 0.22, -0.78), (0.46, 0.50, -0.73), (12, 0, 0), LOOSE))
PUMP = pose(pelvis=(0.0, -0.02, 0.865), pelvis_turn=(-8, -4, 0), spine_turn=(4, 6, 0), look=(6, 12, 0), shrug_l=(6, 0), shrug_r=(24, 0),
            arm_l=((0.82, -0.10, -0.52), (0.42, 0.66, -0.34), (-6, 0, 0), FIST), arm_r=((0.42, 0.16, 0.88), (0.12, 0.10, 0.98), (0, 0, 0), FIST))
PUMP_LOW = pose(PUMP, pelvis=(0.0, -0.07, 0.785), pelvis_turn=(-15, -12, 0), spine_turn=(3, -4, 3), look=(-4, 8, 0), shrug_r=(8, 0),
                arm_l=((0.86, -0.14, -0.44), (0.50, 0.60, -0.30), (-6, 0, 0), FIST), arm_r=((0.74, 0.24, 0.10), (0.20, 0.42, 0.88), (0, 0, 0), FIST))
CHEER = pose(pelvis=(0.0, -0.03, 0.862), pelvis_turn=(-8, -2, 0), spine_turn=(5, 10, 0), look=(0, 20, 0), shrug_l=(22, 0), shrug_r=(22, 0),
             arm_l=((0.66, 0.12, 0.74), (0.42, 0.10, 0.90), (-8, 0, 0), FIST), arm_r=((0.66, 0.08, 0.76), (0.40, 0.06, 0.92), (-8, 0, 0), FIST))
CHEER_LOW = pose(CHEER, pelvis=(0.0, -0.06, 0.80), pelvis_turn=(-8, -10, 0), spine_turn=(5, 0, 0), look=(0, 10, 0),
                 arm_l=((0.88, 0.16, 0.34), (0.42, 0.36, 0.84), (-8, 0, 0), FIST), arm_r=((0.88, 0.12, 0.36), (0.40, 0.32, 0.86), (-8, 0, 0), FIST))
HEART = pose(STAND, pelvis=(0.0, -0.05, 0.85), spine_turn=(5, -4, 0), arm_l=((0.62, -0.10, -0.78), (0.50, 0.30, -0.80), (-10, 0, 0), SOFT),
             arm_r=((0.52, 0.52, -0.66), (-0.62, 0.72, 0.32), (0, 0, 0), (10, 10, 12, 14, 16)))
WIDE = pose(STAND, pelvis=(0.0, -0.03, 0.86), pelvis_turn=(-8, -2, 0), spine_turn=(5, 8, 0), look=(0, 14, 0),
            arm_l=((0.95, 0.10, 0.10), (0.92, 0.22, 0.30), (-20, 0, 60), OPEN), arm_r=((0.95, 0.06, 0.10), (0.92, 0.20, 0.30), (-20, 0, 60), OPEN))


def lurch(pelvis, hips, spine, head, left, right):
    """A blow to the body, played on top of any other pose: thrown, whipped back a little past the middle, settled."""
    def at(k, h):
        return nudge(RIDE, pelvis=[v * k for v in pelvis], pelvis_turn=[v * k for v in hips], spine_turn=[v * k for v in spine], look=[v * h for v in head],
                     arm_l=[[v * k for v in row] for row in left], arm_r=[[v * k for v in row] for row in right])
    return [(0, RIDE), (0.15, at(1.0, -0.4)), (0.31, at(0.55, 1.0)), (0.54, at(-0.28, -0.30)), (0.78, at(0.08, 0.1)), (1.05, RIDE)]


def swing_in(lean, k):
    """The first beat of a turn, played on top of the lean: hips drop and slide in before the glider follows."""
    part = {key: [(a - b) * k for a, b in zip(lean[key], RIDE[key])] for key in ("pelvis", "pelvis_turn", "spine_turn", "look")}
    dip = nudge(RIDE, **{**part, "pelvis": [part["pelvis"][0], -0.01, -0.045 * abs(k) * 2]})
    back = nudge(RIDE, **{key: [-0.25 * v for v in value] for key, value in part.items()})
    return [(0, RIDE), (0.17, dip), (0.42, back), (0.75, RIDE)]


#   name: (seconds, loops, [(second, pose)], (height, sway, breath in degrees, arm float))
CLIPS = {
    "idle_breathe": (6.0, True, [(0, STAND), (3.1, nudge(STAND, pelvis=(0.012, 0.004, -0.010), look=(4, -1, 0)))], (0.004, 0.006, 2.0, 0.018)),
    "idle_shift": (7.6, True, [
        (0, STAND),
        (1.0, nudge(STAND, pelvis=(-0.085, 0, -0.012), pelvis_turn=(3, 0, 5), spine_turn=(2, 0, -8), look=(5, 0, -3))),
        (2.7, nudge(STAND, pelvis=(-0.080, 0, -0.010), pelvis_turn=(3, -1, 5), spine_turn=(3, 4, -8), look=(8, 3, -3), shrug_l=(12, -6), shrug_r=(12, 6))),
        (3.4, nudge(STAND, pelvis=(-0.075, 0, -0.020), pelvis_turn=(2, 0, 4), spine_turn=(2, -5, -6), look=(2, -6, -2), shrug_l=(-6, 6), shrug_r=(-6, -6))),
        (4.6, nudge(STAND, pelvis=(0.085, 0, -0.014), pelvis_turn=(-4, 0, -5), spine_turn=(-3, 0, 8), look=(-6, 0, 3))),
        (6.4, nudge(STAND, pelvis=(0.075, 0.004, -0.010), pelvis_turn=(-4, 0, -4), spine_turn=(-2, 1, 7), look=(-10, 2, 2)))], (0.003, 0.004, 1.6, 0.014)),
    "idle_look": (8.0, True, [
        (0, STAND),
        (0.8, nudge(STAND, pelvis=(0.02, 0, -0.006), spine_turn=(-12, 0, 0), look=(-52, 0, 4))),
        (2.6, nudge(STAND, pelvis=(0.025, 0, -0.008), spine_turn=(-13, 1, 0), look=(-58, 3, 4))),
        (3.5, nudge(STAND, spine_turn=(0, -4, 0), look=(0, -14, 0))),
        (4.3, nudge(STAND, pelvis=(-0.05, 0, -0.02), spine_turn=(13, -9, -6), look=(50, -28, -8), arm_l=((0.34, 0.05, 0.20), (0.40, 0.0, 0.34)))),
        (6.0, nudge(STAND, pelvis=(-0.055, 0, -0.022), spine_turn=(14, -10, -6), look=(56, -30, -8), arm_l=((0.36, 0.0, 0.20), (0.44, -0.05, 0.36)))),
        (7.0, nudge(STAND, spine_turn=(1, 2, 0), look=(-3, 7, 0)))], (0.003, 0.005, 1.6, 0.012)),
    "idle_ready": (6.8, True, [
        (0, STAND),
        (0.9, nudge(STAND, pelvis=(0, -0.015, -0.055), pelvis_turn=(0, -6, 0), spine_turn=(0, -5, 0), look=(0, 3, 0), arm_l=((0, 0.30, 0.12), (0, 0.45, 0.60), (0, 0, 0), (30, 46, 46, 42, 38)), arm_r=((0, 0.32, 0.12), (0, 0.50, 0.62), (0, 0, 0), (30, 46, 46, 42, 38)))),
        (1.7, nudge(STAND, pelvis=(0, -0.010, -0.035), pelvis_turn=(0, -4, 0), spine_turn=(3, -3, 0), look=(4, -8, 0), arm_l=((0, 0.30, 0.10), (0, 0.45, 0.55), (-24, 0, 0), (-14, -20, -24, -28, -32)), arm_r=((0, 0.32, 0.12), (0, 0.50, 0.60), (-24, 0, 0), (-14, -20, -24, -28, -32)))),
        (2.4, nudge(STAND, pelvis=(0, -0.018, -0.065), pelvis_turn=(0, -7, 0), spine_turn=(-3, -6, 0), look=(-3, 4, 0), arm_l=((0, 0.28, 0.10), (0, 0.45, 0.55), (0, 0, 0), (32, 50, 48, 44, 40)), arm_r=((0, 0.30, 0.12), (0, 0.48, 0.60), (0, 0, 0), (32, 50, 48, 44, 40)))),
        (3.6, nudge(STAND, pelvis=(0, 0.005, 0.004), spine_turn=(0, 7, 0), look=(0, 6, 0), shrug_l=(6, -6), shrug_r=(6, 6), arm_l=((0.24, -0.16, 0.10), (0.28, -0.25, 0.10)), arm_r=((0.24, -0.14, 0.10), (0.28, -0.20, 0.10)))),
        (5.0, nudge(STAND, pelvis=(0.03, 0, -0.012), pelvis_turn=(-2, 0, -2), spine_turn=(0, -1, 3), look=(-6, 1, 0)))], (0.003, 0.004, 1.5, 0.012)),
    "rev": (1.4, True, [(0, CROUCH), (0.7, nudge(CROUCH, pelvis=(0.008, -0.012, -0.018), spine_turn=(0, -2, 1), look=(0, 2, 0)))], (0.003, 0.003, 0.8, 0.010)),
    "launch": (1.35, False, [
        (0, CROUCH),
        (0.10, nudge(CROUCH, pelvis=(0, 0.03, -0.045), pelvis_turn=(0, -5, 0), spine_turn=(0, -5, 0), look=(0, 5, 0))),
        (0.34, pose(pelvis=(0.0, -0.215, 0.70), pelvis_turn=(-12, 2, 0), spine_turn=(6, 4, 0), look=(0, -9, 0), shrug_l=(14, 10), shrug_r=(14, -10),
                    arm_l=((0.80, 0.56, 0.10), (0.44, 0.88, 0.16), (18, 0, 0), OPEN), arm_r=((0.86, 0.46, 0.12), (0.52, 0.82, 0.22), (18, 0, 0), OPEN))),
        (0.68, pose(BOOST, pelvis=(0.0, -0.09, 0.67), pelvis_turn=(-12, -34, 0), spine_turn=(6, -18, 0))),
        (1.02, nudge(RIDE, pelvis=(0, 0.01, 0.012), pelvis_turn=(0, 5, 0), spine_turn=(0, 5, 0), arm_l=((0.05, -0.05, 0.22), (0.05, -0.05, 0.22)), arm_r=((0.05, 0.05, 0.22), (0.05, 0.05, 0.22)))),
        (1.35, RIDE)], None),
    "ride": (4.6, True, [(0, RIDE), (2.4, nudge(RIDE, pelvis=(0.014, 0.004, -0.014), pelvis_turn=(1, -1, 1), spine_turn=(-2, 1, -2), look=(-2, 1, 0)))], (0.009, 0.010, 1.6, 0.035)),
    "ride_check": (6.0, True, [
        (0, RIDE),
        (1.1, nudge(RIDE, pelvis=(0.045, 0, -0.030), pelvis_turn=(-3, -2, 3), spine_turn=(-8, -2, 5), look=(-34, -10, 6), arm_r=((0.02, 0.12, 0.10), (0.05, 0.10, 0.18), (-10, 0, 0), (-10, -12, -16, -20, -22)))),
        (2.3, nudge(RIDE, pelvis=(0.040, 0, -0.026), pelvis_turn=(-3, -2, 3), spine_turn=(-9, -1, 5), look=(-36, -8, 6), arm_r=((0.02, 0.16, 0.10), (0.02, 0.16, 0.16), (6, 0, 0), (30, 44, 44, 40, 38)))),
        (3.3, nudge(RIDE, pelvis=(-0.025, 0, 0.006), spine_turn=(3, 5, -3), look=(3, 3, 0), shrug_l=(8, -4), shrug_r=(8, 4))),
        (4.5, nudge(RIDE, pelvis=(-0.030, 0, -0.016), pelvis_turn=(2, 0, -2), spine_turn=(2, -1, -3), look=(5, 0, 0)))], (0.007, 0.006, 1.4, 0.03)),
    "lean_left": (3.0, True, [(0, LEAN_LEFT)], (0.010, 0.006, 1.4, 0.03)),
    "lean_right": (3.0, True, [(0, LEAN_RIGHT)], (0.010, 0.006, 1.4, 0.03)),
    "turn_in_left": (0.75, False, swing_in(LEAN_LEFT, 0.42), None),
    "turn_in_right": (0.75, False, swing_in(LEAN_RIGHT, 0.42), None),
    "turn_out_left": (0.75, False, swing_in(LEAN_LEFT, -0.32), None),
    "turn_out_right": (0.75, False, swing_in(LEAN_RIGHT, -0.32), None),
    "climb": (3.0, True, [(0, pose(pelvis=(0.0, -0.03, 0.72), pelvis_turn=(-10, -34, 0), spine_turn=(5, -16, 0), look=(0, 20, 0),
                                   arm_l=((0.72, 0.52, -0.44), (0.42, 0.86, -0.10), (-14, 0, 0), (18, 20, 24, 30, 34)), arm_r=((0.88, -0.38, -0.44), (0.80, 0.18, -0.52), (-8, 0, 0), SOFT)))], (0.010, 0.006, 1.5, 0.03)),
    "dive": (3.0, True, [(0, pose(pelvis=(0.0, -0.15, 0.73), pelvis_turn=(-8, -26, 0), spine_turn=(4, -26, 0), look=(0, -10, 0),
                                  arm_l=((0.80, -0.40, -0.40), (0.76, -0.16, -0.62), (4, 0, 0), (12, 12, 14, 18, 22)), arm_r=((0.80, -0.46, -0.36), (0.76, -0.22, -0.60), (4, 0, 0), (12, 12, 14, 18, 22))))], (0.007, 0.004, 1.0, 0.03)),
    "boost_in": (0.62, False, [
        (0, RIDE),
        (0.13, pose(pelvis=(0.0, -0.125, 0.71), pelvis_turn=(-10, -12, 0), spine_turn=(5, 0, 0), look=(0, 0, 0),
                    arm_l=((0.90, 0.30, -0.20), (0.66, 0.70, 0.0), (-10, 0, 0), SOFT), arm_r=((0.92, 0.08, -0.22), (0.74, 0.56, -0.06), (-10, 0, 0), SOFT))),
        (0.34, nudge(BOOST, pelvis=(0, 0.045, -0.020), pelvis_turn=(0, -5, 0), spine_turn=(0, -7, 0), look=(0, 4, 0), arm_r=((0.10, -0.12, 0.0), (0.10, -0.14, 0.04)))),
        (0.62, BOOST)], None),
    "boost": (2.0, True, [(0, BOOST), (1.0, nudge(BOOST, pelvis=(0.006, 0.008, -0.010), spine_turn=(1, -1, 1)))], (0.005, 0.004, 0.9, 0.014)),
    "boost_out": (0.80, False, [
        (0, BOOST),
        (0.24, pose(pelvis=(0.0, -0.135, 0.745), pelvis_turn=(-10, -15, 0), spine_turn=(5, -2, 0), look=(0, -3, 0),
                    arm_l=((0.88, 0.38, -0.12), (0.70, 0.68, 0.06), (-14, 0, 0), OPEN), arm_r=((0.93, 0.12, -0.14), (0.80, 0.50, 0.0), (-14, 0, 0), OPEN))),
        (0.50, nudge(RIDE, pelvis=(0, 0.012, 0.010), spine_turn=(0, -4, 0), look=(0, 2, 0))),
        (0.80, RIDE)], None),
    "brake_in": (0.55, False, [
        (0, RIDE),
        (0.10, nudge(RIDE, pelvis=(0, 0.045, -0.035), pelvis_turn=(0, -6, 0), spine_turn=(0, -10, 0), look=(0, 5, 0))),
        (0.30, nudge(BRAKE, pelvis=(0, -0.025, -0.040), pelvis_turn=(0, 5, 0), spine_turn=(0, 7, 0), look=(0, -5, 0), arm_l=((0, 0.05, 0.22), (0, 0, 0.22)), arm_r=((0, 0.05, 0.22), (0, 0, 0.22)))),
        (0.55, BRAKE)], None),
    "brake": (2.0, True, [(0, BRAKE), (1.0, nudge(BRAKE, pelvis=(0.008, -0.006, -0.012), spine_turn=(1, 2, -1)))], (0.005, 0.006, 1.8, 0.03)),
    # The barrel roll clips follow Racer.spin from 0 to 1.
    "roll_right": (1.0, False, [
        (0, RIDE),
        (0.14, pose(LEAN_LEFT, pelvis=(-0.075, -0.09, 0.72), pelvis_turn=(0, -26, -10), spine_turn=(14, -14, -12), look=(-12, 4, 4))),
        (0.36, nudge(TUCK, pelvis=(0.030, 0, 0.040), pelvis_turn=(-6, 0, 9), spine_turn=(-16, 0, 10), look=(-16, 0, 10))),
        (0.66, nudge(TUCK, pelvis=(0.030, 0, 0.015), pelvis_turn=(-4, 0, 6), spine_turn=(-10, 0, 6), look=(-10, 0, 6))),
        (1.0, nudge(SPREAD, pelvis=(0.02, 0, -0.03), spine_turn=(-4, 0, 3)))], None),
    "roll_left": (1.0, False, [
        (0, RIDE),
        (0.14, pose(LEAN_RIGHT, pelvis=(0.075, -0.09, 0.72), pelvis_turn=(-18, -26, 10), spine_turn=(-12, -14, 12), look=(12, 4, -4))),
        (0.36, nudge(TUCK, pelvis=(-0.030, 0, 0.040), pelvis_turn=(8, 0, -9), spine_turn=(16, 0, -10), look=(16, 0, -10))),
        (0.66, nudge(TUCK, pelvis=(-0.030, 0, 0.015), pelvis_turn=(5, 0, -6), spine_turn=(10, 0, -6), look=(10, 0, -6))),
        (1.0, nudge(SPREAD, pelvis=(-0.02, 0, -0.03), spine_turn=(6, 0, -3)))], None),
    "roll_out": (0.75, False, [
        (0, nudge(SPREAD, pelvis=(0, 0, -0.03))),
        (0.20, nudge(SPREAD, pelvis=(0, -0.015, -0.075), pelvis_turn=(0, -7, 0), spine_turn=(0, -8, 0), look=(0, 5, 0), arm_l=((0, 0, -0.30), (0, 0, -0.30)), arm_r=((0, 0, -0.30), (0, 0, -0.30)))),
        (0.46, nudge(RIDE, pelvis=(0, 0.005, 0.012), spine_turn=(0, 4, 0), arm_l=((0, 0, 0.12), (0, 0, 0.12)), arm_r=((0, 0, 0.12), (0, 0, 0.12)))),
        (0.75, RIDE)], None),
    # Powers move the upper body only; the legs keep riding.
    "cast_gust": (0.95, False, [
        (0, RIDE),
        (0.12, pose(spine_turn=(9, -26, 0), look=(0, 0, 0), shrug_l=(10, 14), shrug_r=(10, -14),
                    arm_l=((0.72, 0.34, -0.60), (-0.22, 0.90, 0.34), (30, 0, 0), SOFT), arm_r=((0.72, 0.26, -0.64), (-0.22, 0.90, 0.36), (30, 0, 0), SOFT))),
        (0.24, pose(spine_turn=(9, 8, 0), look=(0, 5, 0), shrug_l=(14, -8), shrug_r=(14, 8),
                    arm_l=((0.90, 0.36, 0.22), (0.86, 0.44, 0.24), (-62, 0, 0), OPEN), arm_r=((0.90, 0.34, 0.22), (0.86, 0.44, 0.24), (-62, 0, 0), OPEN))),
        (0.48, pose(spine_turn=(9, 4, 0), look=(0, 5, 0), shrug_l=(10, -5), shrug_r=(10, 5),
                    arm_l=((0.95, 0.10, 0.14), (0.93, 0.22, 0.16), (-50, 0, 0), OPEN), arm_r=((0.95, 0.08, 0.14), (0.93, 0.22, 0.16), (-50, 0, 0), OPEN))),
        (0.95, RIDE)], None),
    "cast_ward": (1.0, False, [
        (0, RIDE),
        (0.13, pose(spine_turn=(9, -20, 0), look=(0, -6, 0), shrug_l=(12, 12), shrug_r=(12, -12),
                    arm_l=((0.58, 0.72, -0.28), (-0.34, 0.80, 0.52), (0, 0, 0), FIST), arm_r=((0.62, 0.64, -0.46), (-0.34, 0.90, 0.34), (0, 0, 0), FIST))),
        (0.29, pose(spine_turn=(9, 4, 0), look=(0, 8, 0), shrug_l=(16, 0), shrug_r=(16, 0),
                    arm_l=((0.92, 0.26, 0.10), (0.26, 0.34, 0.90), (-14, 0, 0), OPEN), arm_r=((0.92, 0.22, 0.10), (0.26, 0.32, 0.90), (-14, 0, 0), OPEN))),
        (0.60, pose(spine_turn=(9, 1, 0), look=(0, 6, 0), shrug_l=(12, 0), shrug_r=(12, 0),
                    arm_l=((0.95, 0.20, 0.0), (0.40, 0.36, 0.84), (-14, 0, 0), SOFT), arm_r=((0.95, 0.16, 0.0), (0.40, 0.34, 0.84), (-14, 0, 0), SOFT))),
        (1.0, RIDE)], None),
    "cast_flare": (0.95, False, [
        (0, RIDE),
        (0.13, pose(spine_turn=(-26, -4, 5), look=(4, 4, 0), shrug_l=(6, 14), shrug_r=(18, 14),
                    arm_l=((0.66, 0.72, -0.10), (0.36, 0.92, 0.08), (-8, 0, 0), OPEN), arm_r=((0.86, -0.42, 0.34), (0.34, -0.36, 0.88), (-30, 0, 0), (30, 40, 44, 46, 48)))),
        (0.26, pose(spine_turn=(30, -22, -4), look=(-3, 4, 0), shrug_l=(6, -6), shrug_r=(14, -16),
                    arm_l=((0.90, -0.26, -0.36), (0.80, 0.10, -0.60), (-8, 0, 0), SOFT), arm_r=((0.62, 0.72, 0.36), (0.24, 0.94, 0.26), (10, 0, 0), OPEN))),
        (0.42, pose(spine_turn=(34, -27, -5), look=(-3, 3, 0), shrug_l=(6, -6), shrug_r=(4, -18),
                    arm_l=((0.90, -0.34, -0.30), (0.82, -0.04, -0.56), (-8, 0, 0), SOFT), arm_r=((0.60, 0.72, -0.34), (0.10, 0.92, -0.36), (24, 0, 0), SOFT))),
        (0.95, RIDE)], None),
    "lurch_front": (1.05, False, lurch((0, 0.055, -0.045), (0, -9, 0), (0, -20, 0), (0, 16, 0), ((0, -0.45, 0.35), (0, -0.55, 0.40)), ((0, -0.40, 0.35), (0, -0.55, 0.45))), None),
    "lurch_back": (1.05, False, lurch((0, -0.075, -0.030), (0, 14, 0), (0, 17, 0), (0, -16, 0), ((0, 0.40, 0.45), (0, 0.30, 0.45)), ((0, 0.55, 0.45), (0, 0.40, 0.50))), None),
    "lurch_left": (1.05, False, lurch((-0.080, 0, -0.035), (3, 0, -9), (4, 0, -17), (4, 0, 14), ((0, 0, -0.10), (0, 0, -0.10)), ((0.05, 0, 0.75), (0.05, 0, 0.75))), None),
    "lurch_right": (1.05, False, lurch((0.080, 0, -0.035), (-3, 0, 9), (-4, 0, 17), (-4, 0, -14), ((0.05, 0, 0.75), (0.05, 0, 0.75)), ((0, 0, -0.10), (0, 0, -0.10))), None),
    "stumble_left": (0.92, False, [(0, RIDE), (0.24, FALL_LEFT), (0.48, FLAIL_LEFT), (0.70, nudge(FALL_LEFT, pelvis=(0.04, 0, 0.02), spine_turn=(-4, 4, 8))), (0.92, DAZED)], None),
    "stumble_right": (0.92, False, [(0, RIDE), (0.24, mirrored(FALL_LEFT)), (0.48, mirrored(FLAIL_LEFT)), (0.70, nudge(mirrored(FALL_LEFT), pelvis=(-0.04, 0, 0.02), spine_turn=(4, 4, -8))), (0.92, DAZED)], None),
    "stunned": (2.2, True, [
        (0, DAZED),
        (0.62, nudge(DAZED, pelvis=(0.075, -0.015, -0.015), pelvis_turn=(-8, 4, 8), spine_turn=(-8, 6, 9), look=(-10, 4, 14), arm_l=((0, 0, 0.35), (0, 0, 0.40)), arm_r=((0, 0, -0.25), (0, 0, -0.30)))),
        (1.15, nudge(DAZED, pelvis=(0.135, 0.01, -0.030), pelvis_turn=(-20, -6, 16), spine_turn=(-18, -8, 20), look=(-26, -5, 30), arm_l=((0.05, 0, 0.50), (0.05, 0, 0.45)), arm_r=((0, 0, -0.45), (0, 0, -0.40)))),
        (1.70, nudge(DAZED, pelvis=(0.060, -0.02, -0.010), pelvis_turn=(-8, 6, 6), spine_turn=(-6, 8, 6), look=(-8, 6, 10), arm_l=((0, 0.1, 0.20), (0, 0, 0.25)), arm_r=((0, 0.1, -0.10), (0, 0, -0.10))))], (0.004, 0.0, 1.6, 0.03)),
    "catch": (1.1, False, [
        (0, DAZED), (0.26, CATCH), (0.44, nudge(CATCH, pelvis=(0.005, 0.01, -0.012), spine_turn=(0, -3, 0), look=(-2, 5, 0))),
        (0.78, nudge(RIDE, pelvis=(0.01, -0.01, 0.015), pelvis_turn=(0, 5, 0), spine_turn=(0, 7, 0), look=(4, -4, 5), arm_l=((0, 0, 0.30), (0, 0, 0.30)), arm_r=((0, 0, 0.25), (0, 0, 0.25)))),
        (1.1, RIDE)], None),
    "victory_pump": (2.6, True, [(0, PUMP_LOW), (0.26, nudge(PUMP, spine_turn=(4, 3, 0))), (0.62, PUMP), (0.95, PUMP_LOW), (1.22, PUMP), (2.1, nudge(PUMP, pelvis=(0.02, 0, -0.010), look=(12, 3, 0)))], (0.004, 0.004, 1.0, 0.02)),
    "victory_cheer": (3.0, True, [(0, CHEER_LOW), (0.32, CHEER), (0.75, nudge(CHEER, spine_turn=(8, 0, -5), look=(12, 0, 0))), (1.15, CHEER_LOW), (1.45, CHEER), (2.4, nudge(CHEER, spine_turn=(-10, 1, 5), look=(-14, 2, 0)))], (0.004, 0.005, 1.0, 0.02)),
    "victory_bow": (6.0, True, [
        (0, WIDE), (1.0, HEART), (1.7, nudge(HEART, pelvis=(0, -0.06, -0.075), pelvis_turn=(0, -20, 0), spine_turn=(0, -24, 0), look=(0, -34, 0))),
        (2.6, nudge(HEART, pelvis=(0, -0.055, -0.070), pelvis_turn=(0, -19, 0), spine_turn=(0, -23, 0), look=(0, -32, 0))),
        (3.6, nudge(WIDE, spine_turn=(6, 0, -3), look=(18, 0, 0))), (4.9, nudge(WIDE, spine_turn=(-8, 0, 3), look=(-20, 1, 0)))], (0.004, 0.004, 1.4, 0.015)),
    "defeat": (7.0, True, [
        (0, SLUMP), (1.6, nudge(SLUMP, pelvis=(0, -0.006, -0.016), spine_turn=(0, -4, 0), look=(0, -5, 0))), (2.3, nudge(SLUMP, look=(-16, -2, 0))), (2.9, nudge(SLUMP, look=(17, -2, 0))), (3.5, nudge(SLUMP, look=(-9, -1, 0))),
        (4.7, nudge(SLUMP, pelvis=(0, 0.01, 0.022), spine_turn=(0, 11, 0), look=(0, 24, 0), shrug_l=(10, -4), shrug_r=(10, 4))),
        (5.7, nudge(SLUMP, spine_turn=(0, 1, 0), look=(4, 6, 0), shrug_l=(-2, 0), shrug_r=(-2, 0)))], (0.004, 0.004, 1.8, 0.012)),
}


def at_time(name, t):
    """Pose numbers t seconds into a clip."""
    seconds, loops, keys, lively = CLIPS[name]
    times, rows = [k[0] for k in keys], [flat(k[1]) for k in keys]
    if loops:
        n = len(keys)
        times = [times[k % n] + seconds * (k // n) for k in range(-2, n + 3)]
        rows = [rows[k % n] for k in range(-2, n + 3)]
    out = {}
    for channel, first in rows[0].items():
        delay = next((v for k, v in TRAIL.items() if channel.startswith(k)), 0.0)
        # A clip that plays once still ends on its last pose.
        when = t - delay * (1.0 if loops else 1 - (t / seconds) ** 3)
        out[channel] = [curve(times, [r[channel][k] for r in rows], when if loops else max(0.0, when)) for k in range(len(first))]
    up, sway, breath, arms = lively or (0, 0, 0, 0)
    w = 2 * math.pi * t / seconds
    beat = max(1, round(seconds / 3))  # one breath takes about three seconds

    def wave(k, phase):
        return math.sin(w * k * beat + phase)

    def add(channel, *deltas):
        out[channel] = [v + d for v, d in zip(out[channel], deltas)]

    add("pelvis", sway * wave(1, 0.4), sway * 0.5 * wave(2, 1.1), up * (0.7 * wave(2, 0) + 0.3 * wave(3, 1.9)))
    add("spine_turn", breath * 0.6 * wave(1, 2.0), breath * (0.8 * wave(1, 0.7) + 0.3 * wave(3, 0.2)), breath * 0.6 * wave(1, 1.2))
    add("look", breath * 0.8 * wave(1, 3.0), breath * 0.5 * wave(2, 2.2), breath * 0.4 * wave(1, 0.5))
    for side, phase in (("l", 0.0), ("r", 2.1)):
        add("shrug_" + side, breath * 1.6 * wave(1, 0.4), 0)
        add("upper_" + side, *(arms * wave(k, phase + q) for k, q in zip((1, 2, 2), (0, 1, 2))))
        add("fore_" + side, *(arms * 1.3 * wave(k, phase + q - 0.6) for k, q in zip((1, 2, 2), (0, 1, 2))))
        add("wrist_" + side, arms * 120 * wave(2, phase - 1.2), 0, 0)
        add("curl_" + side, *(arms * 70 * wave(1 + n % 2, phase + n * 0.7) for n in range(5)))
    p = {key: out[key] for key in ("pelvis", "pelvis_turn", "spine_turn", "look", "shrug_l", "shrug_r")}
    p["knee_out"] = out["knee_out"][0]
    for side in "lr":
        p["arm_" + side] = tuple(out[f"{name}_{side}"] for name in ("upper", "fore", "wrist", "curl"))
    return p


def clash(pos, rot, tail, head):
    """Deepest overlap in metres of elbows, wrists and fingertips with trunk, thighs, head and deck, and where."""
    def near(p, a, b):
        d = b - a
        return (p - a - d * min(1.0, max(0.0, (p - a).dot(d) / d.length_squared))).length

    worst = (0.0, "")
    trunk = (pos["pelvis"], pos["neck_01"])
    crown = pos["head"] + rot["head"] @ Vector((0, 0.0, 0.10))
    for side in "lr":
        tip = pos["middle_03_" + side] + rot["middle_03_" + side] @ (tail["middle_03_" + side] - head["middle_03_" + side])
        for part, p, own in (("elbow", pos["lowerarm_" + side], 0.05), ("wrist", pos["hand_" + side], 0.04), ("finger", tip, 0.015)):
            for what, depth in (("trunk", 0.155 + own - near(p, *trunk)), ("head", 0.135 + own - (p - crown).length), ("deck", DECK + own - p.z if abs(p.x) < 0.75 and abs(p.y) < 0.3 else -1),
                                *((f"thigh_{s}", 0.085 + own - near(p, pos["thigh_" + s], pos["calf_" + s])) for s in "lr")):
                if depth > worst[0] and not (part == "elbow" and what == "trunk"):
                    worst = (depth, f"{part}_{side} in {what}")
    return worst


def build_clips(rig):
    """One action per clip, each on its own muted track for the exporter. Returns the largest foot drift in metres."""
    poser = Poser(rig)
    rig.animation_data_create()
    drift, homes = 0.0, {}
    calm, _ = poser.solve(RIDE)
    for name, (seconds, loops, _, _) in CLIPS.items():
        action = bpy.data.actions.new(name)
        rig.animation_data.action = action
        poser.last = {}
        frames, deepest, widest = round(seconds * FPS), (0.0, "", 0), (0.0, "", 0)
        for f in range(0, frames + 1, 2 if loops else 1):
            rot, pos = poser.write(at_time(name, 0.0 if loops and f == frames else f / FPS), f)
            for bone in ("upperarm_l", "upperarm_r", "lowerarm_l", "lowerarm_r", "hand_l", "hand_r"):
                parent = poser.parent[bone]
                here = (rot[parent].transposed() @ rot[bone]).to_quaternion()
                there = (calm[parent].transposed() @ calm[bone]).to_quaternion()
                widest = max(widest, (math.degrees(2 * math.acos(min(1.0, abs(here.dot(there))))), bone, f))
            deepest = max(deepest, (*clash(pos, rot, poser.tail, poser.head), f))
            for side in "lr":
                here = pos["foot_" + side]
                home = homes.setdefault(side, here.copy())
                drift = max(drift, (here - home).length)
        if widest[0] > 115:
            print(f"wide {name}: {widest[1]} {widest[0]:.0f} degrees from the riding pose at {widest[2] / FPS:.2f} s; blends may flip", flush=True)
        if deepest[0] > 0.015:
            print(f"clash {name}: {deepest[1]} by {deepest[0] * 1000:.0f} mm at {deepest[2] / FPS:.2f} s", flush=True)
        action.use_fake_user = True
        track = rig.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, action)
        track.mute = True
    rig.animation_data.action = None
    for bone in rig.pose.bones:
        bone.rotation_quaternion, bone.location = (1, 0, 0, 0), (0, 0, 0)
    return drift


def export(models, path):
    """Raw GLB for riders_pack.mjs: geometry, skeleton and clips. Pictures are added there."""
    for obj in models:
        obj.data.materials.clear()
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_yup=True, export_apply=False, export_materials="NONE", export_tangents=False,
                              export_animation_mode="NLA_TRACKS", export_force_sampling=True, export_frame_step=1, export_optimize_animation_size=True, export_def_bones=False,
                              export_skins=True, export_all_influences=False, export_attributes=False, export_vertex_color="NONE")
