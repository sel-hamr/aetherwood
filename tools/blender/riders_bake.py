"""Surface shaders per material kind and the bake into one texture set per model.

Texture set: base (tintable areas are neutral, 0.5 linear means "exactly the tint"), normal (OpenGL), orm (occlusion, roughness, metal)
and mask (red cloth, green leather, blue metal; the part common to all three is glow).
"""

import bpy
import numpy as np

from riders_base import SOURCE
from riders_shape import box_uv, points

SCANS = SOURCE / "polyhaven"


class Shader:
    """Small helper around one material's node tree."""

    def __init__(self, name):
        self.material = bpy.data.materials.new(name)
        self.material.use_nodes = True
        self.tree = self.material.node_tree
        self.tree.nodes.clear()

    def node(self, kind, inputs=None, **settings):
        n = self.tree.nodes.new("ShaderNode" + kind)
        for key, value in settings.items():
            setattr(n, key, value)
        for key, value in (inputs or {}).items():
            if isinstance(value, bpy.types.NodeSocket):
                self.tree.links.new(value, n.inputs[key])
            else:
                n.inputs[key].default_value = value
        return n

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        n = self.node("Math", operation=op, use_clamp=clamp)
        for i, v in enumerate((a, b, c)):
            if isinstance(v, bpy.types.NodeSocket):
                self.tree.links.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = v
        return n.outputs[0]

    def ramp(self, value, low, high, a=0.0, b=1.0):
        return self.node("MapRange", {"Value": value, "From Min": low, "From Max": high, "To Min": a, "To Max": b}, interpolation_type="SMOOTHSTEP").outputs[0]

    def mix(self, t, a, b):
        n = self.node("Mix", data_type="RGBA")
        for i, v in ((0, t), (6, a), (7, b)):
            if isinstance(v, bpy.types.NodeSocket):
                self.tree.links.new(v, n.inputs[i])
            else:
                n.inputs[i].default_value = v if i == 0 else (*v, 1) if len(v) == 3 else v
        return n.outputs[2]

    def times(self, colour, factor):
        return self.node("Mix", {0: 1.0, 6: colour, 7: self.grey(factor)}, data_type="RGBA", blend_type="MULTIPLY").outputs[2]

    def number(self, t, a, b):
        return self.math("ADD", self.math("MULTIPLY", self.math("SUBTRACT", 1.0, t), a), self.math("MULTIPLY", t, b))

    def grey(self, value):
        return self.node("CombineColor", {0: value, 1: value, 2: value}).outputs[0]

    def attribute(self, name):
        return self.node("Attribute", attribute_name=name).outputs["Fac"]

    def uv(self, scale, spin=0.0):
        coords = self.node("UVMap", uv_map="metric").outputs[0]
        return self.node("Mapping", {"Vector": coords, "Scale": (scale, scale, scale), "Rotation": (0, 0, spin)}).outputs[0]

    def noise(self, scale, detail=4.0, rough=0.55, stretch=(1, 1, 1), warp=0.0):
        where = self.node("Mapping", {"Vector": self.node("TexCoord").outputs["Object"], "Scale": stretch}).outputs[0]
        return self.node("TexNoise", {"Vector": where, "Scale": scale, "Detail": detail, "Roughness": rough, "Distortion": warp}).outputs[0]

    def scan(self, name, size, spin=0.0):
        """Colour (linear), roughness and normal strength source of a photo scan, tiled every size metres."""
        where = self.uv(1 / size, spin)
        out = {}
        for key, space in (("diff", "sRGB"), ("rough", "Non-Color"), ("nor", "Non-Color")):
            image = bpy.data.images.load(str(SCANS / name / f"{key}.jpg"), check_existing=True)
            image.colorspace_settings.name = space
            out[key] = self.node("TexImage", {"Vector": where}, image=image, interpolation="Cubic").outputs[0]
        out["mean"] = mean_level(name)
        return out

    def detail(self, scan, contrast=1.0):
        """Scan brightness around 0.5, whatever its own colour."""
        value = self.node("RGBToBW", {0: scan["diff"]}).outputs[0]
        return self.math("ADD", 0.5, self.math("MULTIPLY", self.math("SUBTRACT", self.math("DIVIDE", value, scan["mean"]), 1.0), 0.5 * contrast), clamp=True)


LEVELS = {}


def mean_level(name):
    if name not in LEVELS:
        image = bpy.data.images.load(str(SCANS / name / "diff.jpg"), check_existing=True)
        px = np.empty(len(image.pixels), dtype=np.float32)
        image.pixels.foreach_get(px)
        rgb = px.reshape(-1, 4)[::37, :3]
        linear = np.where(rgb < 0.04045, rgb / 12.92, ((rgb + 0.055) / 1.055) ** 2.4)
        LEVELS[name] = float((linear @ np.array([0.2126, 0.7152, 0.0722])).mean())
    return LEVELS[name]


def surface(kind, normal_strength=1.0):
    """Material for one kind. Its sockets for each bake pass are kept on the returned Shader."""
    s = Shader(kind)
    ao = s.node("AmbientOcclusion", {"Distance": 0.12}, samples=16).outputs["AO"]
    wide = s.node("AmbientOcclusion", {"Distance": 0.35}, samples=16).outputs["AO"]
    edge = s.attribute("edge")
    bevel = s.node("Bevel", {"Radius": 0.0016}, samples=6).outputs[0]
    true = s.node("NewGeometry").outputs["Normal"]
    turn = s.node("VectorMath", {0: bevel, 1: true}, operation="DOT_PRODUCT").outputs["Value"]
    corner = s.ramp(turn, 0.995, 0.93)
    grime = s.noise(14, 6, 0.65)
    blotch = s.noise(5, 4, 0.6)
    along = s.node("SeparateXYZ", {0: s.uv(1.0)}).outputs
    run = s.math("ADD", along[0], along[1])

    def line(centre, half):
        """1 inside a band at this distance from the open border."""
        away = s.math("ABSOLUTE", s.math("SUBTRACT", edge, centre))
        return s.ramp(away, half, half * 0.6)

    def dashes(pitch, fill=0.62):
        return s.ramp(s.math("ABSOLUTE", s.math("SUBTRACT", s.math("FRACT", s.math("DIVIDE", run, pitch)), 0.5)), fill * 0.5, fill * 0.5 - 0.08)

    tint = {"cloth": (1, 0, 0), "leather": (0, 1, 0), "metal": (0, 0, 1), "none": (0, 0, 0), "glow": (1, 1, 1)}
    normal, bump, metal, mask = bevel, None, 0.0, tint["none"]

    if kind in ("wool", "linen", "twill", "sash", "wrap"):
        scan = s.scan({"wool": "caban", "linen": "rough_linen", "twill": "poly_wool_herringbone", "sash": "rough_linen", "wrap": "rough_linen"}[kind], {"wool": 0.30, "linen": 0.20, "twill": 0.24, "sash": 0.24, "wrap": 0.18}[kind])
        level = s.math("MULTIPLY", s.detail(scan, 1.1), s.ramp(blotch, 0.3, 0.7, 0.82, 1.14))
        folds = s.noise(9, 3, 0.5, (1, 1, 0.45), 0.6)
        fine = s.noise(38, 4, 0.6, (1, 1, 0.6), 0.4)
        bump = s.math("ADD", s.math("MULTIPLY", folds, 0.010), s.math("MULTIPLY", fine, 0.0016))
        rough = s.math("ADD", 0.80, s.math("MULTIPLY", s.math("SUBTRACT", grime, 0.5), 0.12))
        normal = s.node("NormalMap", {"Strength": 0.9, "Color": scan["nor"]}, uv_map="metric").outputs[0]
        base, mask = s.grey(level), {"wool": tint["cloth"], "linen": (0.12, 0, 0), "twill": (0.25, 0.45, 0), "sash": (0.55, 0, 0.25), "wrap": (0.08, 0, 0)}[kind]
        if kind == "linen":
            base = s.mix(1.0, base, s.mix(0.93, s.grey(level), (0.012, 0.012, 0.014)))
        if kind == "wrap":
            base = s.times(s.mix(blotch, (0.36, 0.31, 0.24), (0.24, 0.20, 0.15)), s.math("MULTIPLY", level, 2.0))
        if kind == "twill":
            base = s.mix(0.25, base, (0.05, 0.05, 0.055))
        if kind == "wool":
            hem = s.ramp(edge, 0.0135, 0.0120)
            piping = line(0.0165, 0.0032)
            braid = s.math("MULTIPLY", line(0.030, 0.0055), s.number(dashes(0.011, 0.75), 0.35, 1.0))
            thread = s.math("MAXIMUM", piping, braid)
            bump = s.math("ADD", bump, s.math("ADD", s.math("MULTIPLY", hem, 0.0016), s.math("MULTIPLY", thread, 0.0012)))
            weave = s.math("ADD", 0.42, s.math("MULTIPLY", s.math("SINE", s.math("MULTIPLY", run, 2400)), 0.10))
            base = s.mix(hem, base, s.grey(s.math("MULTIPLY", level, 0.75)))
            base = s.mix(thread, base, s.grey(weave))
            mask = s.mix(thread, s.mix(hem, mask, tint["leather"]), tint["metal"])
            rough = s.number(thread, rough, 0.62)
            metal = s.math("MULTIPLY", thread, 0.35)
        base = s.times(base, s.ramp(ao, 0.25, 0.95, 0.66, 1.04))
    elif kind in ("leather", "strap", "grip"):
        scan = s.scan("brown_leather" if kind != "grip" else "leather_white", 0.34 if kind == "leather" else 0.16)
        level = s.math("MULTIPLY", s.detail(scan, 0.65), s.ramp(blotch, 0.3, 0.7, 0.88, 1.10))
        creases = s.noise(22, 5, 0.6, (1, 1, 1.6), 1.2)
        ridges = s.math("ABSOLUTE", s.math("SUBTRACT", creases, 0.5))
        bump = s.math("ADD", s.math("MULTIPLY", s.ramp(ridges, 0.0, 0.05), 0.0005), s.math("MULTIPLY", s.noise(7, 3), 0.005))
        seam = line(0.0075, 0.0022)
        stitch = s.math("MULTIPLY", seam, dashes(0.0052))
        groove = line(0.0125, 0.0012)
        lip = s.ramp(edge, 0.0042, 0.0022)
        if kind == "grip":
            cross = s.math("MULTIPLY", s.math("SINE", s.math("MULTIPLY", along[0], 520)), s.math("SINE", s.math("MULTIPLY", along[1], 520)))
            bump = s.math("ADD", bump, s.math("MULTIPLY", s.ramp(cross, 0.0, 0.5), 0.0022))
        bump = s.math("ADD", bump, s.math("SUBTRACT", s.math("MULTIPLY", stitch, 0.0013), s.math("MULTIPLY", s.math("ADD", seam, groove), 0.0009)))
        rub = s.math("MULTIPLY", s.math("MAXIMUM", corner, lip), s.ramp(grime, 0.35, 0.6))
        level = s.math("MULTIPLY", level, s.ramp(ridges, 0.0, 0.03, 0.88, 1.0))
        base = s.mix(rub, s.grey(level), s.grey(0.72))
        base = s.mix(stitch, base, (0.42, 0.34, 0.22))
        mask = s.mix(stitch, tint["leather"] if kind != "grip" else (0, 0.25, 0), tint["none"])
        if kind == "grip":
            base = s.mix(0.9, base, (0.030, 0.028, 0.027))
        base = s.mix(s.math("MULTIPLY", s.ramp(ao, 0.8, 0.15), 0.55), base, (0.09, 0.075, 0.065))
        rough = s.math("ADD", 0.50, s.math("MULTIPLY", s.math("SUBTRACT", grime, 0.5), 0.45))
        rough = s.number(rub, rough, 0.40)
        normal = s.node("NormalMap", {"Strength": 0.8, "Color": scan["nor"]}, uv_map="metric").outputs[0]
    elif kind in ("bronze", "engraved", "steel", "copper"):
        scratch = s.noise(60, 8, 0.75, (1, 6, 1), 0.3)
        dents = s.noise(18, 3, 0.5)
        brushed = s.noise(260, 3, 0.6, (1, 0.08, 1))
        bump = s.math("ADD", s.math("MULTIPLY", dents, 0.0016), s.math("ADD", s.math("MULTIPLY", brushed, 0.00010), s.math("MULTIPLY", scratch, 0.00022)))
        shine = s.math("MULTIPLY", corner, s.ramp(grime, 0.30, 0.58))
        dirt = s.math("MULTIPLY", s.ramp(ao, 0.92, 0.35), s.ramp(grime, 0.28, 0.62))
        groove = 0.0
        if kind in ("bronze", "engraved"):
            groove = s.math("MAXIMUM", line(0.0085, 0.0011), line(0.0120, 0.0007))
        if kind == "engraved":
            swirl = s.math("FRACT", s.math("MULTIPLY", s.noise(15, 0.0, 0.5, (1, 1, 1), 1.1), 5.0))
            pattern = s.math("MULTIPLY", s.ramp(s.math("ABSOLUTE", s.math("SUBTRACT", swirl, 0.5)), 0.085, 0.045), s.ramp(edge, 0.014, 0.018))
            pattern = s.math("MULTIPLY", pattern, s.ramp(s.noise(6, 1), 0.46, 0.54))
            groove = s.math("MAXIMUM", groove, pattern)
        level = s.math("ADD", 0.46, s.math("MULTIPLY", s.math("SUBTRACT", blotch, 0.5), 0.30))
        if kind == "steel":
            base = s.mix(shine, s.mix(blotch, (0.13, 0.135, 0.145), (0.25, 0.25, 0.255)), (0.56, 0.56, 0.57))
        elif kind == "copper":
            base, mask = s.mix(shine, s.mix(blotch, (0.42, 0.19, 0.11), (0.30, 0.16, 0.11)), (0.85, 0.50, 0.36)), tint["none"]
        else:
            base, mask = s.mix(shine, s.grey(level), s.grey(0.88)), tint["metal"]
            mask = s.mix(s.math("MULTIPLY", dirt, 0.8), mask, tint["none"])
        soil = s.math("MAXIMUM", dirt, s.math("MULTIPLY", groove, 0.85)) if groove != 0.0 else dirt
        base = s.mix(s.math("MULTIPLY", soil, 0.85), base, s.mix(s.ramp(s.noise(11, 4), 0.42, 0.60), (0.035, 0.028, 0.022), (0.075, 0.125, 0.100)))
        metal = s.math("SUBTRACT", 1.0, s.math("MULTIPLY", soil, 0.75))
        rough = s.math("ADD", s.math("ADD", 0.27, s.math("MULTIPLY", grime, 0.24)), s.math("ADD", s.math("MULTIPLY", soil, 0.35), s.math("MULTIPLY", shine, -0.10)))
        if groove != 0.0:
            bump = s.math("SUBTRACT", bump, s.math("MULTIPLY", groove, 0.0009))
    elif kind == "enamel":
        rib = s.attribute("rib")
        shaft = s.ramp(rib, 0.0065, 0.0035)
        slant = s.math("ADD", s.math("MULTIPLY", rib, 1.1), s.math("MULTIPLY", along[1], -1.0))
        barbs = s.math("SINE", s.math("MULTIPLY", slant, 1150))
        split = s.ramp(s.math("ABSOLUTE", s.math("SUBTRACT", s.math("FRACT", s.math("DIVIDE", slant, 0.047)), 0.5)), 0.475, 0.497)
        rim = s.ramp(edge, 0.0060, 0.0045)
        chips = s.math("MULTIPLY", s.math("MAXIMUM", s.math("MAXIMUM", corner, s.ramp(edge, 0.013, 0.003)), 0.15), s.ramp(s.noise(48, 7, 0.75), 0.52, 0.57))
        bare = s.math("MAXIMUM", s.math("MAXIMUM", rim, shaft), chips)
        level = s.math("MULTIPLY", s.math("ADD", 0.50, s.math("MULTIPLY", barbs, 0.07)), s.ramp(blotch, 0.3, 0.7, 0.75, 1.2))
        base = s.mix(bare, s.grey(level), s.grey(s.math("ADD", 0.36, s.math("MULTIPLY", grime, 0.25))))
        base = s.mix(s.math("MULTIPLY", s.math("SUBTRACT", 1.0, bare), split), base, (0.02, 0.02, 0.02))
        base = s.mix(s.math("MULTIPLY", s.ramp(ao, 0.9, 0.3), 0.7), base, (0.03, 0.03, 0.028))
        mask = s.mix(bare, tint["cloth"], tint["metal"])
        metal = s.number(bare, 0.45, 1.0)
        rough = s.math("ADD", s.number(bare, 0.34, 0.36), s.math("MULTIPLY", s.math("SUBTRACT", grime, 0.5), 0.30))
        bump = s.math("ADD", s.math("MULTIPLY", barbs, 0.00016), s.math("ADD", s.math("MULTIPLY", bare, 0.0008), s.math("MULTIPLY", s.noise(12, 3), 0.003)))
        bump = s.math("SUBTRACT", bump, s.math("MULTIPLY", split, 0.0012))
    elif kind == "wood":
        scan = s.scan("wood_table_worn", 0.55, 1.5708)
        level = s.math("MULTIPLY", s.detail(scan, 1.3), s.ramp(blotch, 0.3, 0.7, 0.75, 1.2))
        rub = s.math("MULTIPLY", s.math("MAXIMUM", corner, s.ramp(edge, 0.007, 0.002)), s.ramp(grime, 0.35, 0.6))
        base = s.times(s.mix(rub, (0.135, 0.085, 0.052), (0.30, 0.21, 0.135)), s.math("MULTIPLY", level, 2.0))
        base = s.mix(s.ramp(ao, 0.9, 0.3), base, (0.03, 0.022, 0.016))
        rough = s.math("ADD", 0.52, s.math("MULTIPLY", s.math("SUBTRACT", grime, 0.5), 0.35))
        bump = s.math("ADD", s.math("MULTIPLY", level, 0.0008), s.math("MULTIPLY", s.noise(9, 3), 0.004))
        normal = s.node("NormalMap", {"Strength": 0.9, "Color": scan["nor"]}, uv_map="metric").outputs[0]
    elif kind == "glow":
        streak = s.noise(26, 5, 0.6, (1, 1, 1), 1.0)
        base, mask = s.grey(0.6), s.grey(s.ramp(streak, 0.28, 0.62, 0.45, 1.0))
        rough = 0.25
    elif kind == "lens":
        base, mask, rough = (0.012, 0.014, 0.018), (0.34, 0.34, 0.34), 0.06
    else:
        raise ValueError(kind)

    if bump is not None:
        normal = s.node("Bump", {"Strength": normal_strength, "Distance": 1.0, "Height": bump, "Normal": normal}).outputs[0]
    # Covered areas keep some light: limbs move and uncover them.
    occlusion = s.number(s.math("MULTIPLY", ao, s.ramp(wide, 0.0, 0.7, 0.55, 1.0)), 0.25, 1.0)

    def colour(v):
        return v if isinstance(v, bpy.types.NodeSocket) else (*v, 1)

    s.passes = {"base": colour(base), "mask": colour(mask), "orm": s.node("CombineColor", {0: occlusion, 1: rough, 2: metal}).outputs[0]}
    s.emit = s.node("Emission")
    s.lit = s.node("BsdfDiffuse", {"Normal": normal})
    s.out = s.node("OutputMaterial")
    s.target = s.node("TexImage")
    s.tree.nodes.active = s.target
    return s


def lay_out(parts, margin):
    """One shared texture layout, evenly dense. Sheets and mirrored copies get their second side later."""
    for obj in parts:
        layers = obj.data.uv_layers
        if "metric" not in layers and "atlas" not in layers:
            box_uv(obj)
            obj["project"] = 1
        if "metric" not in layers:
            scale_metric(obj)
        if "atlas" not in layers:
            layers.active = layers["metric"]
            layers.new(name="atlas")
        layers.active = layers["atlas"]
        layers["atlas"].active_render = True
    bpy.ops.object.select_all(action="DESELECT")
    for obj in parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, rotate_method="CARDINAL", scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def scale_metric(obj):
    """Metric coordinates from the unwrapped human base: same islands, scaled to metres."""
    mesh = obj.data
    source = mesh.uv_layers["atlas"]
    count = len(mesh.loops)
    uv = np.empty(count * 2, dtype=np.float32)
    source.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    co = points(obj)
    loops = np.empty(count, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loops)
    ratio = []
    for poly in list(mesh.polygons)[::5]:
        a, b = poly.loop_indices[0], poly.loop_indices[1]
        flat = np.linalg.norm(uv[a] - uv[b])
        if flat > 1e-6:
            ratio.append(np.linalg.norm(co[loops[a]] - co[loops[b]]) / flat)
    layer = mesh.uv_layers.new(name="metric")
    layer.data.foreach_set("uv", (uv * float(np.median(ratio))).astype(np.float32).ravel())


def bake(obj, shaders, name, sizes, folder):
    """Bake every pass of the joined object. sizes: {pass: pixels}."""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "CUDA"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "CUDA"
    scene.cycles.device = "GPU"
    scene.render.bake.use_clear = True
    scene.render.bake.margin = 12
    scene.render.bake.margin_type = "EXTEND"
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for key, size in sizes.items():
        image = bpy.data.images.new(f"{name}_{key}", size, size, float_buffer=False)
        image.colorspace_settings.name = "sRGB" if key == "base" else "Non-Color"
        for s in shaders:
            s.target.image = image
            links = s.tree.links
            if key == "normal":
                links.new(s.lit.outputs[0], s.out.inputs[0])
                continue
            value = s.passes[key]
            if isinstance(value, bpy.types.NodeSocket):
                links.new(value, s.emit.inputs[0])
            else:
                for link in list(s.emit.inputs[0].links):
                    links.remove(link)
                s.emit.inputs[0].default_value = value
            links.new(s.emit.outputs[0], s.out.inputs[0])
        scene.cycles.samples = {"normal": 12, "orm": 12, "base": 6, "mask": 3}[key]
        if key == "normal":
            bpy.ops.object.bake(type="NORMAL", normal_space="TANGENT")
        else:
            bpy.ops.object.bake(type="EMIT")
        image.filepath_raw = str(folder / f"{name}_{key}.png")
        image.file_format = "PNG"
        image.save()
        print("baked", name, key, size, flush=True)


# First outfit of the game, linear: cloth, leather, metal, glow. The game tints every rider in its own shader.
SHOWN = ((0.055, 0.105, 0.080), (0.100, 0.062, 0.042), (0.32, 0.22, 0.085), (1.0, 0.45, 0.06))


def final_material(name, folder):
    """The baked set tinted with the first outfit, for the .blend file and previews."""
    s = Shader(name)
    where = s.node("UVMap", uv_map="atlas").outputs[0]
    image = {}
    for key in ("base", "normal", "orm", "mask"):
        picture = bpy.data.images.load(str(folder / f"{name}_{key}.png"), check_existing=True)
        picture.colorspace_settings.name = "sRGB" if key == "base" else "Non-Color"
        image[key] = s.node("TexImage", {"Vector": where}, image=picture).outputs[0]
    orm = s.node("SeparateColor", {0: image["orm"]}).outputs
    mask = s.node("SeparateColor", {0: image["mask"]}).outputs
    glow = s.math("MINIMUM", mask[0], s.math("MINIMUM", mask[1], mask[2]))
    base = image["base"]
    for channel, tint in zip(mask, SHOWN):
        tinted = s.node("Mix", {0: 1.0, 6: base, 7: (*(2 * c for c in tint), 1)}, data_type="RGBA", blend_type="MULTIPLY").outputs[2]
        base = s.mix(s.math("SUBTRACT", channel, glow), base, tinted)
    shader = s.node("BsdfPrincipled", {"Base Color": base, "Emission Color": (*SHOWN[3], 1), "Emission Strength": s.math("MULTIPLY", glow, 4.0), "Roughness": orm[1], "Metallic": orm[2],
                                       "Normal": s.node("NormalMap", {"Color": image["normal"]}, uv_map="atlas").outputs[0]})
    s.node("OutputMaterial", {0: shader.outputs[0]})
    return s.material
