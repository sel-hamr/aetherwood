"""Download the CC0 sources of the riders: MakeHuman base from MPFB2 and Poly Haven surface scans. Run: python -I -X utf8 tools/blender/riders_fetch.py"""
import json
import pathlib
import urllib.request

SOURCE = pathlib.Path(__file__).resolve().parents[2] / "source_assets/riders"
OUT = SOURCE / "polyhaven"
MPFB = "https://raw.githubusercontent.com/makehumancommunity/mpfb2/30c159e4632ce72a6c0c6ec9650987cf432608cc/"
DATA = "src/mpfb/data/"
MACRO = DATA + "targets/macrodetails/"
HUMAN = [
    "LICENSE.ASSETS.md", DATA + "3dobjs/base.obj", DATA + "rigs/standard/rig.game_engine.json", DATA + "rigs/standard/weights.game_engine.json",
    MACRO + "caucasian-male-young.target.gz", MACRO + "caucasian-female-young.target.gz",
    MACRO + "universal-male-young-maxmuscle-averageweight.target.gz", MACRO + "universal-male-young-averagemuscle-minweight.target.gz",
    MACRO + "proportions/male-young-averagemuscle-averageweight-idealproportions.target.gz",
]
SCANS = ["caban", "poly_wool_herringbone", "brown_leather", "rough_linen", "leather_white", "wood_table_worn"]
MAPS = {"Diffuse": "diff", "nor_gl": "nor", "Rough": "rough"}


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "aetherwood"}), timeout=120).read()


(SOURCE / "mpfb").mkdir(parents=True, exist_ok=True)
for path in HUMAN:
    target = SOURCE / "mpfb" / path.rsplit("/", 1)[-1]
    if not target.exists():
        target.write_bytes(get(MPFB + path))
        print(target)

for scan in SCANS:
    folder = OUT / scan
    folder.mkdir(parents=True, exist_ok=True)
    files = json.loads(get(f"https://api.polyhaven.com/files/{scan}"))
    for key, short in MAPS.items():
        target = folder / f"{short}.jpg"
        if not target.exists():
            target.write_bytes(get(files[key]["2k"]["jpg"]["url"]))
            print(target)
