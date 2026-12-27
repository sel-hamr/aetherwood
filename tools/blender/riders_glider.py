"""The glider: a clockwork bird of bronze, enamel feathers and three aether engines. The deck pads match riders_anim.PADS."""
import math

import numpy as np
from mathutils import Matrix, Vector

from riders_anim import DECK, PADS
from riders_shape import *  # noqa: F403

AXIS_Z = -0.055
OUTLETS = [(0.0, -0.80, AXIS_Z), (-0.76, -0.40, -0.005), (0.76, -0.40, -0.005)]
SPAR = [(0.10, 0.17, 0.02), (0.28, 0.25, 0.058), (0.50, 0.27, 0.072), (0.80, 0.23, 0.10), (1.12, 0.14, 0.145), (1.45, -0.06, 0.12), (1.72, -0.34, -0.02), (1.88, -0.66, -0.21)]


class Glider:
    def __init__(self):
        self.parts = []
        self.spar = spline(SPAR, 200)

    def on_spar(self, t):
        x = np.clip(t, 0, 1) * 199
        i = min(int(x), 198)
        return self.spar[i] + (self.spar[i + 1] - self.spar[i]) * (x - i)

    def add(self, obj, mirror=False, bones=None):
        """Weights come from the distance along the wing, unless bones(positions) names them. mirror adds the left copy later."""
        co = points(obj)
        if bones:
            weigh(obj, bones(co))
        elif mirror:
            a, b = smoothstep(0.62, 0.95, co[:, 0]), smoothstep(1.15, 1.45, co[:, 0])
            weigh(obj, {"root": 1 - a, "wing_r_1": a * (1 - b), "wing_r_2": a * b})
        else:
            weigh(obj, {"root": 1.0})
        if mirror:
            obj["mirror"] = 1
        self.parts.append(obj)
        return obj

    def build(self):
        self.engine()
        self.deck()
        self.wing()
        self.side_engine()
        self.prow()
        self.fins()
        self.plumbing()
        return self.parts

    def bones(self):
        out = []
        for side, s in (("l", -1), ("r", 1)):
            out += [(f"wing_{side}_1", "root", (0.66 * s, 0.05, 0.09), (1.22 * s, 0.0, 0.14), (0, 0, 1)),
                    (f"wing_{side}_2", f"wing_{side}_1", (1.22 * s, 0.0, 0.14), (1.80 * s, -0.45, -0.1), (0, 0, 1)),
                    (f"flap_{side}", "root", (0.42 * s, -0.27, 0.075), (0.42 * s, -0.55, 0.06), (0, 0, 1)),
                    (f"fin_{side}", "root", (0.10 * s, -0.42, 0.03), (0.24 * s, -0.66, 0.24), (1, 0, 0))]
        out.append(("fan", "root", (0, 0.52, AXIS_Z), (0, 0.66, AXIS_Z), (0, 0, 1)))
        return out

    # Main engine -----------------------------------------------------------

    def engine(self):
        along = Matrix.Translation((0, 0, AXIS_Z)) @ Matrix.Rotation(math.radians(90), 4, "X")  # local +Z becomes -Y (backwards)
        turned = [(0.150, -0.62), (0.168, -0.635), (0.180, -0.62), (0.183, -0.585), (0.176, -0.55), (0.160, -0.535), (0.157, -0.50), (0.166, -0.49), (0.168, -0.44),
                  (0.158, -0.43), (0.156, -0.30), (0.164, -0.29), (0.164, -0.262), (0.150, -0.25)]
        self.add(lathe("cowling", turned, 48, "bronze", along))
        self.add(lathe("intake", [(0.150, -0.62), (0.140, -0.60), (0.135, -0.50), (0.134, -0.36)], 48, "steel", along))
        self.add(lathe("core", [(0.112, -0.26), (0.118, -0.24), (0.118, 0.14), (0.112, 0.16)], 40, "glow", along))
        for k in range(9):
            h = -0.235 + k * 0.046
            self.add(lathe(f"rib_{k}", [(0.118, h - 0.011), (0.146, h - 0.012), (0.153, h - 0.006), (0.153, h + 0.006), (0.146, h + 0.012), (0.118, h + 0.011)], 44, "steel", along))
        for k in range(6):
            a = math.radians(30 + 60 * k)
            path = [(0.158 * math.cos(a), 0.255 - 0.43 * t, AXIS_Z + 0.158 * math.sin(a)) for t in np.linspace(0, 1, 6)]
            self.add(sweep(f"rail_{k}", path, round_rect(0.030, 0.016, 0.004), "bronze", up=(math.cos(a), 0, math.sin(a))))
        self.add(lathe("collar", [(0.110, 0.155), (0.158, 0.15), (0.172, 0.165), (0.174, 0.20), (0.166, 0.215), (0.160, 0.25), (0.170, 0.262), (0.170, 0.285), (0.158, 0.30), (0.146, 0.36),
                                  (0.142, 0.42)], 48, "bronze", along))
        self.add(lathe("throat", [(0.142, 0.42), (0.134, 0.425), (0.120, 0.40), (0.105, 0.36), (0.098, 0.31)], 40, "steel", along))
        self.add(lathe("burner", [(0.0, 0.345), (0.030, 0.342), (0.060, 0.33), (0.098, 0.31)], 32, "glow", along))
        self.add(lathe("cone", [(0.0, 0.50), (0.012, 0.485), (0.030, 0.42), (0.040, 0.36), (0.040, 0.34)], 24, "steel", along))
        for k in range(12):
            a0, half = 2 * math.pi * k / 12, math.radians(16.5)

            def at(i, j, a0=a0, half=half):
                t, s = i / 9, -1 + 2 * j / 6
                h = 0.335 + 0.27 * t
                r = 0.153 - 0.030 * t - 0.018 * t * t + (0.004 if k % 2 else 0)
                a = a0 + half * s * (1 - 0.45 * t ** 3)
                return np.array([r * math.cos(a), -h - (0.02 * (1 - s * s) * smoothstep(0.7, 1, t)), AXIS_Z + r * math.sin(a)])

            petal = grid(f"petal_{k}", 10, 7, at, "bronze" if k % 2 else "steel", uv=lambda i, j: (j * 0.012, i * 0.03))
            face_out(petal, lambda p: np.array([p[0], 0, p[2] - AXIS_Z]))
            store_edge(petal)
            petal["sheet"] = 0.005
            self.add(petal)
        hub = [(0.0, -0.70), (0.012, -0.692), (0.030, -0.655), (0.040, -0.61), (0.042, -0.54)]
        spin = lambda co: {"fan": np.ones(len(co))}  # noqa: E731
        self.add(lathe("spinner", hub, 24, "bronze", along), bones=spin)
        for k in range(9):
            a0 = 2 * math.pi * k / 9

            def blade(i, j, a0=a0):
                r = 0.036 + 0.094 * i / 6
                twist = 0.9 - 0.5 * i / 6
                c = (j / 4 - 0.5) * (0.045 + 0.02 * i / 6)
                a = a0 + c * math.cos(twist) / r * 0.9
                return np.array([r * math.cos(a), 0.575 + c * math.sin(twist), AXIS_Z + r * math.sin(a)])

            vane = grid(f"vane_{k}", 7, 5, blade, "steel", uv=lambda i, j: (j * 0.012, i * 0.016))
            store_edge(vane)
            vane["sheet"] = 0.003
            self.add(vane, bones=spin)

    def prow(self):
        path = spline([(0, 0.40, 0.095), (0, 0.62, 0.135), (0, 0.80, 0.115), (0, 0.98, 0.03), (0, 1.12, -0.09)], 26)
        section = [(0.0, 0.034), (0.020, 0.024), (0.034, 0.0), (0.026, -0.020), (0.0, -0.030), (-0.026, -0.020), (-0.034, 0.0), (-0.020, 0.024)]
        beak = sweep("prow", path, section, "bronze", up=(0, 0, 1), scale=lambda t: (1.5 * (1 - t) ** 0.8 + 0.10, 1.25 * (1 - t) ** 0.6 + 0.12))
        sharp(beak, 30)
        self.add(beak)
        for sign in (-1, 1):
            horn = spline([(0.13 * sign, 0.50, AXIS_Z + 0.10), (0.17 * sign, 0.66, 0.075), (0.15 * sign, 0.82, 0.055), (0.085 * sign, 0.95, -0.005)], 16)
            self.add(sweep(f"cheek_{sign}", horn, round_rect(0.040, 0.016, 0.006), "steel", up=(0.5 * sign, 0, 1), scale=lambda t: (1 - 0.75 * t, 1 - 0.3 * t)))
        self.add(lathe("lamp", [(0.0, 0.030), (0.016, 0.026), (0.026, 0.014), (0.028, 0.0), (0.028, -0.02)], 20, "glow", aim((0, 0.80, 0.075), (0, 1, -0.25))))
        self.add(lathe("lamp_ring", [(0.028, -0.03), (0.040, -0.03), (0.043, -0.01), (0.040, 0.006), (0.030, 0.008), (0.028, 0.0)], 24, "bronze", aim((0, 0.80, 0.075), (0, 1, -0.25))))

    # Deck ------------------------------------------------------------------

    def deck(self):
        for side in "lr":
            x, y, yaw = PADS[side]
            s = np.sign(x)

            def top(u, v, y=y, s=s):
                """Deck surface: u from the engine outwards, v from front to back."""
                front = 0.30 + 0.05 * math.sin(u * math.pi) - 0.05 * u + (0.02 if y > 0 else 0)
                back = -0.30 - 0.04 * math.sin(u * math.pi) + 0.05 * u - (0.03 if y < 0 else 0)
                return np.array([s * (0.12 + 0.60 * u), front + (back - front) * v, DECK - 0.006 - 0.028 * smoothstep(0.25, 0, u) - 0.02 * smoothstep(0.80, 1.0, v)])

            planks = 7
            for k in range(planks):
                u0, u1 = (k + 0.035) / planks, (k + 0.965) / planks
                board = grid(f"plank_{side}_{k}", 14, 5, lambda i, j, u0=u0, u1=u1: top(u0 + (u1 - u0) * j / 4, 0.03 + 0.94 * i / 13), "wood", uv=lambda i, j, k=k: (j * 0.0205 + k * 0.31, i * 0.046 + k * 0.17))
                face_out(board, lambda p: np.array([0, 0, 1.0]))
                store_edge(board)
                board["sheet"], board["bevel"] = 0.016, 0.0028
                self.add(board)
                for v in (0.075, 0.50, 0.925):
                    for q in (0.25, 0.75):
                        self.add(lathe(f"nail_{side}_{k}_{v}_{q}", [(0.0, 0.0028), (0.0035, 0.0022), (0.0052, 0.0)], 8, "bronze", aim(top(u0 + (u1 - u0) * q, v), (0, 0, 1), (0, 1, 0))))
            for v in (0.10, 0.36, 0.64, 0.90):
                beam = [top(u, v) + np.array([0, 0, -0.026]) for u in np.linspace(0.0, 1.0, 8)]
                self.add(sweep(f"beam_{side}_{v}", beam, round_rect(0.034, 0.020, 0.004, 1), "steel"))
            loop = [top(u, 0.0) for u in np.linspace(0.02, 0.98, 12)] + [top(1.0, v) for v in np.linspace(0.02, 0.98, 12)] + [top(u, 1.0) for u in np.linspace(0.98, 0.02, 12)] + [top(0.0, v) for v in np.linspace(0.98, 0.02, 12)]
            self.add(sweep(f"deck_rim_{side}", [p + np.array([0, 0, -0.006]) for p in loop], round_rect(0.016, 0.034, 0.005, 2), "bronze", closed=True))
            for k, (u, v) in enumerate([(u, 0.0) for u in np.linspace(0.08, 0.92, 7)] + [(u, 1.0) for u in np.linspace(0.08, 0.92, 7)] + [(1.0, v) for v in np.linspace(0.12, 0.88, 6)]):
                self.add(lathe(f"deck_rivet_{side}_{k}", [(0.0, 0.0045), (0.0035, 0.0038), (0.0055, 0.0)], 8, "steel", aim(top(u, v) + np.array([0, 0, 0.011]), (0, 0, 1), (0, 1, 0))))
            frame = Matrix.Translation((x, y, DECK)) @ Matrix.Rotation(math.radians(yaw - (8 if side == "l" else -8)), 4, "Z")
            outline = [np.array([(0.060 + 0.018 * math.sin(max(0, a * 1.0))) * math.cos(a), 0.165 * math.sin(a), 0]) for a in np.linspace(0, 2 * math.pi, 40, endpoint=False)]
            verts = [Vector(p * k + np.array([0, 0, z])) for k, z in ((1.10, -0.008), (1.10, -0.002), (1.05, 0.0), (0.0, 0.0)) for p in outline]
            n = len(outline)
            faces = [[r * n + k, r * n + (k + 1) % n, (r + 1) * n + (k + 1) % n, (r + 1) * n + k] for r in range(3) for k in range(n)]
            pad = make(f"pad_{side}", verts, faces, "grip", uv=[(v.x, v.y) for v in verts])
            face_out(pad, lambda p: np.array([0, 0, 1.0]))
            sharp(pad)
            pad.data.transform(frame)
            self.add(pad)
            rim = [frame @ Vector(p * 1.12) for p in outline]
            self.add(sweep(f"pad_rim_{side}", rim, round_rect(0.012, 0.014, 0.004, 1), "bronze", closed=True))
            arch = [frame @ Vector((0.083 * math.cos(a), 0.058, 0.005 + 0.112 * math.sin(a) ** 0.85)) for a in np.linspace(0, math.pi, 17)]
            centre = frame @ Vector((0, 0.058, 0.02))
            self.add(sweep(f"binding_{side}", arch, round_rect(0.042, 0.006, 0.002, 1), "strap", ups=[np.array(p - centre) for p in arch]))
            for sign in (-1, 1):
                foot = frame @ Vector((0.085 * sign, 0.058, 0.0))
                self.add(lathe(f"binding_bolt_{side}_{sign}", [(0.0, 0.022), (0.010, 0.021), (0.014, 0.016), (0.017, 0.008), (0.024, 0.006), (0.026, 0.0)], 16, "bronze", aim(foot, (0, 0, 1), (0, 1, 0))))
            heel = [frame @ Vector((0.068 * math.cos(a), -0.105 - 0.062 * math.sin(a), 0.022)) for a in np.linspace(-0.25, math.pi + 0.25, 15)]
            self.add(sweep(f"heel_{side}", heel, round_rect(0.008, 0.046, 0.003, 1), "bronze"))

    # Wings -----------------------------------------------------------------

    def feather(self, name, root, tip, up, width, kind, curve=0.05, rows=12, cols=7, bones=None, thickness=0.005, blunt=0.0):
        root, tip = np.asarray(root, dtype=float), np.asarray(tip, dtype=float)
        length = np.linalg.norm(tip - root)
        d = unit(tip - root)
        side = unit(np.cross(d, up))
        lift = np.cross(side, d)

        def at(i, j):
            t, s = i / (rows - 1), -1 + 2 * j / (cols - 1)
            w = width * (0.55 + 0.45 * smoothstep(0, 0.25, t)) * (1 - blunt * t if blunt else 1) * math.sqrt(max(0.0, 1 - max(0, (t - 0.42) / 0.582) ** 1.7))
            lean = 0.18 * width * smoothstep(0.4, 1, t) * 2
            return root + d * length * t + side * (s * w + lean) + lift * (curve * math.sin(t * 2.2) - 0.10 * width * s * s - 0.05 * t * t * length - (0.12 * width * s))

        obj = grid(name, rows, cols, at, kind, uv=lambda i, j: (width * 2 * j / (cols - 1), length * i / (rows - 1)))
        face_out(obj, lambda p: lift)
        store_edge(obj)
        store(obj, "rib", np.tile(np.abs(np.linspace(-1, 1, cols)) * width, rows))
        obj["sheet"] = thickness
        self.add(obj, mirror=True, bones=bones)

    def wing(self):
        path = self.spar[4:]
        nose = [(0.0, 0.030), (0.020, 0.026), (0.040, 0.012), (0.050, -0.006), (0.040, -0.022), (0.015, -0.030), (-0.018, -0.026), (-0.030, 0.0), (-0.022, 0.022)]
        self.add(sweep("spar", path[::4], [(-x * 0.72, y * 0.72) for x, y in nose], "steel", up=(0, 0, 1), scale=lambda t: 1.05 - 0.72 * t), mirror=True)
        cuts = np.linspace(0.05, 0.99, 11)
        for k in range(10):
            a, b = int(cuts[k] * 199), int(cuts[k + 1] * 199) - 4
            steps = np.linspace(a, b, 7).astype(int)
            size = 1.12 - 0.68 * (cuts[k] + 0.03)
            armour = sweep(f"edge_{k}", self.spar[steps], [(-x, y) for x, y in nose], "bronze", up=(0, 0, 1), scale=lambda t, size=size: size * (1.10 - 0.16 * t))
            bevel(armour, 0.0025, 2, 40)
            sharp(armour)
            self.add(armour, mirror=True)
            if k < 9:
                q = self.on_spar(cuts[k + 1] - 0.010)
                dq = unit(self.on_spar(cuts[k + 1] + 0.01) - q)
                self.add(sweep(f"seam_{k}", [q - dq * 0.012, q + dq * 0.016], [(-x * 0.90, y * 0.90) for x, y in nose], "glow", scale=lambda t, size=size: size * 0.98), mirror=True)
            middle = self.spar[(a + b) // 2]
            for sign in (-1, 1):
                p = middle + np.array([0.022 * sign, 0.004, 0.026 * size + 0.002])
                self.add(lathe(f"rivet_{k}_{sign}", [(0.0, 0.006), (0.004, 0.0052), (0.0065, 0.0025), (0.007, -0.002)], 10, "steel", aim(p, (0, 0.1, 1), (0, 1, 0))), mirror=True)
        up = np.array([0, 0, 1.0])
        for k in range(12):
            u = k / 11
            t = 0.40 + 0.585 * u
            p = self.on_spar(t) + np.array([0, -0.012, -0.012 + 0.0015 * k])
            back = unit(np.array([0.10 + 1.05 * u ** 1.6, -1.0 + 0.25 * u ** 2, -0.06 - 0.30 * u ** 2]))
            length = 0.50 + 0.16 * math.sin(u * 2.6) - 0.12 * u ** 3
            self.feather(f"primary_{k}", p, p + back * length, up + np.array([-0.25 * u, 0, 0]), 0.072 - 0.018 * u, "enamel", curve=0.030)
        for k in range(13):
            u = k / 12
            t = 0.36 + 0.60 * u
            p = self.on_spar(t) + np.array([0, -0.008, 0.013 - 0.004 * u])
            back = unit(np.array([0.06 + 0.95 * u ** 1.6, -1.0 + 0.2 * u ** 2, -0.04 - 0.25 * u ** 2]))
            self.feather(f"covert_{k}", p, p + back * (0.225 - 0.07 * u), up + np.array([-0.2 * u, 0, 0]), 0.056 - 0.014 * u, "bronze" if k % 3 else "steel", curve=0.018, rows=9, cols=5, thickness=0.004)
        flap = lambda co: {"flap_r": smoothstep(-0.24, -0.30, co[:, 1]), "root": 1 - smoothstep(-0.24, -0.30, co[:, 1])}  # noqa: E731
        for k in range(5):
            p = np.array([0.23 + 0.098 * k, -0.24, 0.080 + 0.003 * k])
            self.feather(f"flap_{k}", p, p + np.array([0.02 + 0.03 * k / 4, -0.36 + 0.02 * abs(k - 2), -0.03]), up, 0.066, "enamel" if k % 2 == 0 else "bronze", curve=0.02, bones=flap, blunt=0.1)
        for k, t in enumerate((0.42, 0.60, 0.78)):
            a = self.on_spar(t) + np.array([0, -0.02, -0.024])
            b = a + np.array([0.02 + 0.10 * k, -0.40 + 0.06 * k, -0.02 - 0.05 * k])
            self.add(sweep(f"rib_wing_{k}", spline([a, (a + b) / 2 + np.array([0, 0, 0.012]), b], 9), round_rect(0.012, 0.018, 0.004, 1), "steel", scale=lambda q: 1 - 0.6 * q), mirror=True)

    # Outer engines, fins, pipes ----------------------------------------------

    def side_engine(self):
        x, y, z = OUTLETS[2]
        along = Matrix.Translation((x, 0.10, z)) @ Matrix.Rotation(math.radians(90), 4, "X")
        self.add(lathe("pod_shell", [(0.0, -0.215), (0.018, -0.21), (0.040, -0.18), (0.057, -0.13), (0.066, -0.07), (0.068, -0.02), (0.072, -0.014), (0.072, 0.010), (0.066, 0.016)], 30, "bronze", along), mirror=True)
        self.add(lathe("pod_core", [(0.050, 0.010), (0.052, 0.02), (0.052, 0.21), (0.050, 0.22)], 26, "glow", along), mirror=True)
        for k in range(6):
            h = 0.034 + k * 0.032
            self.add(lathe(f"pod_rib_{k}", [(0.052, h - 0.007), (0.067, h - 0.007), (0.070, h), (0.067, h + 0.007), (0.052, h + 0.007)], 28, "steel", along), mirror=True)
        self.add(lathe("pod_nozzle", [(0.050, 0.212), (0.072, 0.212), (0.075, 0.222), (0.075, 0.245), (0.068, 0.256), (0.064, 0.33), (0.054, 0.43), (0.049, 0.432), (0.052, 0.36), (0.046, 0.30)], 30, "bronze", along), mirror=True)
        self.add(lathe("pod_burner", [(0.0, 0.322), (0.020, 0.318), (0.047, 0.30)], 24, "glow", along), mirror=True)
        for dy in (0.12, -0.12):
            self.add(sweep(f"pylon_{dy}", spline([(x, dy, z + 0.055), (x - 0.01, dy + 0.02, z + 0.085), (x - 0.02, dy + 0.05, 0.10)], 6), round_rect(0.022, 0.055, 0.006), "steel", up=(0, 1, 0)), mirror=True)

    def fins(self):
        move = lambda co: {"fin_r": np.ones(len(co))}  # noqa: E731
        for k in range(3):
            root = np.array([0.095 + 0.012 * k, -0.30 - 0.055 * k, 0.035 + 0.010 * k])
            tip = root + np.array([0.15 + 0.055 * k, -0.33 - 0.02 * k, 0.255 - 0.10 * k])
            self.feather(f"fin_{k}", root, tip, np.array([-0.85, 0, 0.5]), 0.046 - 0.004 * k, "enamel" if k != 1 else "bronze", curve=0.03, bones=move)

    def plumbing(self):
        for k, lift in enumerate((0.0, 0.026)):
            path = spline([(0.13, -0.02 - 0.05 * k, AXIS_Z + 0.03), (0.24, -0.04 - 0.05 * k, 0.01 - lift), (0.45, -0.07 - 0.04 * k, 0.035 - lift), (0.62, -0.05 - 0.03 * k, 0.03 - lift), (0.72, 0.02 - 0.05 * k, 0.03)], 30)
            self.add(sweep(f"pipe_{k}", path, circle(0.011, 10), "copper"), mirror=True)
            for q in (6, 15, 23):
                d = unit(path[q + 1] - path[q - 1])
                self.add(lathe(f"clamp_{k}_{q}", [(0.011, -0.009), (0.016, -0.009), (0.0175, -0.005), (0.0175, 0.005), (0.016, 0.009), (0.011, 0.009)], 14, "bronze", aim(path[q], d)), mirror=True)
        for k in range(3):
            y = 0.17 - 0.135 * k
            self.add(sweep(f"cell_{k}", spline([(0.155, y, 0.062), (0.155, y - 0.085, 0.062)], 5), circle(0.017, 14), "glow", cap=True), mirror=True)
            for dy in (0.004, -0.043, -0.089):
                self.add(lathe(f"cell_cap_{k}_{dy}", [(0.0, 0.007), (0.020, 0.007), (0.023, 0.004), (0.023, -0.004), (0.020, -0.007), (0.0, -0.007)], 16, "bronze", aim((0.155, y + dy, 0.062), (0, 1, 0))), mirror=True)
        saddle = grid("saddle", 14, 9, lambda i, j: np.array([0.150 * math.sin(math.radians(-68 + 17 * j)), 0.30 - 0.60 * i / 13, AXIS_Z + 0.168 * math.cos(math.radians(-68 + 17 * j)) + 0.008]), "steel",
                      uv=lambda i, j: (j * 0.045, i * 0.046))
        face_out(saddle, lambda p: np.array([0, 0, 1.0]))
        store_edge(saddle)
        co = points(saddle)
        keep = np.abs(np.arange(14) - 6.5)
        co[:, 0] *= np.repeat(np.where(keep < 5, 0.55, 1.0), 9)
        co[:, 2] = np.maximum(co[:, 2], AXIS_Z + np.sqrt(np.maximum(0.168 ** 2 - co[:, 0] ** 2, 0)))
        set_points(saddle, co)
        saddle["sheet"] = 0.006
        self.add(saddle)
