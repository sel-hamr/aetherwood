"""Builds public/sound/effects.pack and abilities.pack, each with its .json, from the CC0 recordings that fetch.mjs downloads.

    python -I src/sound/build/effects.py source_assets/sound public/sound [effects | abilities]

Needs numpy, scipy and soundfile. Every piece is cut by hand from a longer recording (spoken slates are left out), cleaned with a high-pass
where the microphone rumbles, levelled by its loudness, and packed as Ogg Vorbis. Beds loop without a seam and are always stereo:
mono recordings get a second, shifted copy on the other side. The choir and the hum of the tree are computed here.
The great abilities are composed from many small pieces of electric arcs, thunder and breaking ice.
"""
import io, json, sys
from pathlib import Path
import numpy as np
import soundfile as sf
from scipy.signal import butter, lfilter, resample_poly, sosfiltfilt

RATE = 48000
rng = np.random.default_rng(7)

# name: list of (recording, first second, length, high-pass, low-pass, gain in dB); several entries are layers of one bed. Then loudness.
BEDS = {
    'birds': ([('AMBBird*Cardinal', 60, 26, 1700, 0, 0), ('AMBBird*Birds_Singing', 128, 26, 1700, 0, 0), ('BIRDSong*House_Finch', 41, 26, 2200, 0, -34)], -27),
    'insects': ([('AMBInsc*Crickets', 12, 22, 2300, 0, 0)], -29),
    'leaves': ([('VEGEMisc*Bush', 8.6, 12, 700, 0, 0)], -26),
    'surf': ([('WATRSurf_Close_up', 5.2, 33.5, 60, 0, 0)], -25),
    'sea': ([('R25-03', 15.2, 27, 60, 0, 0)], -25),
    'rain': ([('RAIN*Raining', 6, 20, 250, 0, 0)], -26),
    'timber': ([('R28-03', 16, 26, 110, 0, 0)], -26),
    'lava': ([('GEOLava_Volcano', 1, 23, 30, 0, 0)], -25),
    'embers': ([('FIREBurn*Campfire', 3.5, 22, 1100, 0, 0)], -28),
    'storm': ([('R22-11', 11, 34, 70, 0, 0)], -25),
    'whistle': ([('R22-12', 0.6, 14, 180, 0, 0)], -26),
    'sand': ([('Ocean_Drum_OceanDrum_Sus_2', 1.2, 11, 1600, 0, 0)], -27),
    'roar': ([('FIREBrst_Flame', 41, 20, 45, 0, 0)], -23),
    'flutter': ([('BIRDMisc*Goose', 0.55, 3.0, 130, 0, 0)], -24),
}
# name: takes (recording, first second, length), high-pass, loudness of the loudest tenth of a second, fade out in seconds.
SHOTS = {
    'wren': ([('Carolina_Wren', t, 0.72) for t in (0.9, 1.84, 4.62, 5.42, 6.32)], 1900, -20, 0.15),
    'gull': ([('Seagulls', 1.85, 1.0), ('Seagulls', 6.4, 0.9), ('Seagulls', 9.7, 1.3), ('Seagulls', 12.2, 1.2)], 700, -20, 0.3),
    'thunder': ([('Thunderclap_strong_distant', 0.0, 9.6), ('Thunderclap_strong_but_dull', 0.04, 10.0)], 25, -12, 3.0),
    'thunder_far': ([('THUN_Rolling', 0.6, 8.5), ('THUN_Thunder_long', 0.3, 9.0), ('THUN_Rolling', 9.5, 9.0)], 25, -16, 4.5),
    'stone': ([('Heavy_stone', 0.16, 1.7), ('Heavy_stone', 2.6, 1.4), ('Heavy_stone', 4.5, 1.7), ('Heavy_stone', 6.62, 1.2)], 35, -12, 0.4),
    'grit': ([('Falling_rock', 0.6, 1.0), ('Falling_rock', 2.0, 1.7), ('Falling_rock', 5.85, 1.2)], 180, -18, 0.4),
    'glass': ([('Small_glass', 1.44, 1.6), ('Small_glass', 3.58, 1.9), ('Small_glass', 9.84, 1.6), ('Small_glass', 11.44, 1.7), ('Small_glass', 13.6, 2.0)], 150, -14, 0.4),
    'wood': ([('Board_Drop_01', 0, 0.62), ('Board_Drop_02', 0, 0.75), ('Board_Drop_03', 0, 0.7), ('Board_Drop_04', 0, 0.6)], 60, -13, 0.12),
    'thump': ([('R28-55', 0.44, 0.7), ('R28-55', 2.63, 0.65), ('R28-55', 3.35, 0.8), ('R28-55', 9.14, 0.7), ('R28-55', 12.02, 0.7)], 35, -13, 0.2),
    'splinter': ([('R27-16', 0.38, 0.8), ('R27-16', 8.2, 0.75), ('R27-16', 14.45, 0.5), ('R27-16', 48.2, 1.3)], 90, -14, 0.2),
    'body': ([('R28-56', 6.36, 0.55), ('R28-56', 7.62, 0.5), ('R28-56', 8.7, 0.5), ('R28-56', 10.55, 0.5), ('R28-56', 12.1, 0.55)], 45, -14, 0.15),
    'cloth': ([('CLOTHImpt', t, 0.5) for t in (2.0, 3.78, 5.28, 6.86, 8.4)], 160, -17, 0.15),
    'flap': ([('BIRDMisc*Goose', 3.8, 0.6), ('BIRDMisc*Goose', 4.55, 0.45), ('BIRDMisc*Goose', 5.02, 0.7)], 130, -16, 0.2),
    'creak': ([('R29-31', 3.45, 0.95), ('R29-31', 5.4, 0.95), ('R29-31', 7.22, 1.1), ('R29-31', 8.52, 0.65), ('R29-31', 11.1, 0.9), ('R04-51', 3.78, 1.5), ('WOODFric', 0, 0.85)], 110, -18, 0.25),
    'swish': ([('SWSH', t - 0.45, 1.15) for t in (11.2, 12.25, 13.3, 16.25, 17.4)] + [('SWSH', 20.4, 1.7)], 120, -17, 0.45),
    'ignite': ([('FIREBrst', 0.35, 2.0), ('FIREBrst', 6.3, 2.3), ('FIREBrst', 17.4, 2.0)], 40, -14, 1.0),
    'flare': ([('FIREWhsh', 0.2, 1.0)], 40, -13, 0.3),
    'gong': ([('gong_f', 0, 5.0)], 30, -15, 2.5),
    'scrape': ([('gong_scrape', 0, 3.0)], 60, -18, 0.8),
    'anvil': ([('Anvil_Hit2', 0, 1.0), ('Anvil_Hit3', 0, 1.0)], 150, -17, 0.4),
    'brass': ([('BrakeDrum1_Susp', 0, 2.0)], 90, -16, 0.8),
    'chimes_down': ([('windchimes_desc', 0, 3.2)], 800, -22, 1.0),
    'chimes_up': ([('windchimes_asc', 0, 2.6)], 800, -22, 0.8),
    'growl': ([('bassdrum_rub12', 0, 3.4)], 30, -15, 0.8),
}
# The same for the great abilities.
ABILITY_BEDS = {
    'turbine': ([('R02-42', 20.9, 4.6, 90, 0, 0)], -24),
    'buzz': ([('ELECSprk_Loud', 1.8, 9, 80, 0, 0), ('Tesla_Coil_Sparking', 36.0, 9, 900, 0, -8)], -23),
    'sparks': ([('Sparkler', 0.05, 6.5, 1100, 0, 0), ('Dentist', 15.6, 6.5, 1800, 0, -7), ('Firecracker', 24.6, 6.5, 2400, 0, -6)], -25),
    'gale': ([('Blizzard_wind_cold', 14, 24, 70, 0, 0), ('Heavy_Blowing', 27.5, 24, 500, 0, -5)], -24),
    'howl': ([('Cold_Arctic', 15.5, 22, 260, 0, 0), ('Heavy_Blowing', 62, 22, 700, 0, -8)], -25),
    'quake': ([('R09-52', 4, 14, 26, 170, 0)], -25),
}
ABILITY_SHOTS = {
    'zap': ([('Arcs_Sparks', 9.85, 0.75), ('Arcs_Sparks', 11.05, 0.7), ('Arcs_Sparks', 31.65, 0.8), ('hissing', 0.15, 1.2), ('hissing', 2.86, 1.4)], 300, -16, 0.3),
    'discharge': ([('ELECZap', 0.03, 3.4), ('ELECZap', 6.99, 3.2)], 60, -13, 1.6),
    'ice': ([('Crackle_Creak', 0.05, 0.42), ('Crackle_Creak', 0.54, 0.3), ('Crackle_Creak', 1.62, 0.32), ('Crackle_Creak', 4.18, 0.62), ('Crackle_Creak', 5.62, 0.3), ('Crackle_Creak', 6.3, 0.4)], 220, -17, 0.12),
    'ice_groan': ([('Crackle_Creak', 3.08, 0.95), ('ice_crash', 1.44, 0.8)], 60, -16, 0.4),
}
# Struck and bowed tones: (recording, first second, length, octaves between the strongest partial and the note one hears).
TONES = {'bell': [('chimes_D3', 0, 5.0, 2), ('chimes_D4', 0, 4.5, 1)], 'glassy': [('Vibes_bowed_E3', 0, 4.0, 0), ('Vibes_bowed_D4', 0, 4.0, 0), ('Vibes_bowed_A4', 0, 4.0, 0)]}


def smooth(x, low, high):
    if low:
        x = sosfiltfilt(butter(2, low, 'high', fs=RATE, output='sos'), x, axis=0)
    if high:
        x = sosfiltfilt(butter(2, high, 'low', fs=RATE, output='sos'), x, axis=0)
    return x


def loudness(x):
    """Loudest tenth of a second, and mean, after K weighting, in LUFS."""
    y = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0)
    p = (lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], y, axis=0) ** 2).sum(axis=1)
    if x.shape[1] == 1:
        p = p * 2  # A centred mono sound comes from both speakers.
    n = min(len(p), RATE // 10)
    c = np.cumsum(np.concatenate([[0], p]))
    return -0.691 + 10 * np.log10((c[n:] - c[:-n]).max() / n + 1e-12), -0.691 + 10 * np.log10(p.mean() + 1e-12)


def abilities(load, add):
    """Sounds of the four great abilities. Everything is stereo and made of many small pieces, so that it is wide and never the same twice."""
    dice = np.random.default_rng(33)

    def piece(part, start, seconds, low=0, high=0, rate=1.0, fall=0.0):
        x = smooth(load(part)[int(start * RATE):int((start + seconds * rate) * RATE)].mean(axis=1, keepdims=True), low, high)[:, 0]
        x = np.interp(np.arange(0, len(x) - 1, rate), np.arange(len(x)), x)
        n = min(len(x) // 3, 400)
        x[:48] *= np.linspace(0, 1, 48)
        x[-n:] *= np.linspace(1, 0, n)
        return x / (np.abs(x).max() + 1e-9) * np.exp(-np.arange(len(x)) * fall / RATE)

    def put(out, x, at, gain, side, ring=False):
        """side 0 left, 1 right. The far ear hears it a little later."""
        for c, (g, late) in enumerate([(np.cos(side * np.pi / 2), max(0, side - 0.5)), (np.sin(side * np.pi / 2), max(0, 0.5 - side))]):
            i = int((at + late * 0.0012) * RATE)
            if ring:
                np.add.at(out[:, c], (i + np.arange(len(x))) % len(out), x * g * gain)
            else:
                n = min(len(x), len(out) - i)
                out[i:i + n, c] += x[:n] * g * gain

    def stroke(seconds, tint):
        """One dry crack of torn air: noise that starts at once and falls fast."""
        n = int(seconds * RATE)
        x = smooth(dice.normal(0, 1, (n + 400, 1)), tint, min(20000, tint * 9))[200:200 + n, 0] * np.exp(-np.arange(n) / (seconds * RATE / 6))
        return x / np.abs(x).max()

    def done(name, x, level, fade=0.0, note=None, quality=0.6):
        if fade:
            n = int(fade * RATE)
            x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n))[:, None] ** 2
        add(name, x * 10 ** ((level - loudness(x)[1 if note else 0]) / 20), note or {}, quality)

    tesla = [(t, 0.2 + 0.25 * dice.random()) for t in (0.3, 1.1, 18.2, 19.0, 19.7, 28.0, 36.2, 37.1, 38.4, 39.2, 47.5)]
    zaps = [(1.0, 0.5), (3.0, 0.4), (5.5, 0.5), (9.95, 0.5), (11.1, 0.4), (32.0, 0.3), (34.4, 0.4), (45.0, 0.5), (50.5, 0.4), (55.0, 0.4)]

    # Surge: arcs that jump all round the rider, dense but never even, above a thin steady sizzle. A ring of time without a seam.
    seconds = 9
    arcs = np.zeros((seconds * RATE, 2))
    for i in range(150):
        t, long = tesla[dice.integers(len(tesla))]
        put(arcs, piece('Tesla_Coil_Sparking', t, long, 500, 0, dice.uniform(0.75, 1.5)), dice.uniform(0, seconds), dice.uniform(0.1, 0.55) ** 1.5, dice.random(), True)
    for i in range(60):
        t, long = zaps[dice.integers(len(zaps))]
        put(arcs, piece('Arcs_Sparks', t, long, 350, 0, dice.uniform(0.7, 1.3)), dice.uniform(0, seconds), dice.uniform(0.15, 0.5), dice.random(), True)
    for i in range(700):
        put(arcs, stroke(dice.uniform(0.002, 0.012), dice.uniform(1500, 5000)), dice.uniform(0, seconds), dice.uniform(0.05, 0.6) ** 2, dice.random(), True)
    done('arcs', np.concatenate([arcs, arcs[:4096]]), -24, note={'loop': 0, 'end': seconds})

    # Skyfall. The charge is a discharge that runs backwards into the moment of the bolt.
    n = int(0.37 * RATE)
    charge, t = np.zeros((n, 2)), np.arange(n) / n
    for side, start in ((0.25, 0.03), (0.75, 7.0)):
        put(charge, piece('ELECZap', start, 0.37, 200)[::-1] * t[:n - 1][:len(piece('ELECZap', start, 0.37, 200))] ** 2.4, 0, 1, side)
    for i in range(90):
        at = 1 - dice.random() ** 1.9
        put(charge, stroke(0.006, 1800 + 4200 * at), at * 0.36, 0.1 + 0.5 * at, dice.random())
    charge[-96:] *= np.linspace(1, 0, 96)[:, None]
    done('charge', charge, -15)
    # The bolt: thirty strokes within a tenth of a second, the blast on both sides, and the first roll of real thunder.
    for blast, other, seed in (((3.06, 9.725), 0.07, 0), ((24.735, 3.06), 0.0, 1)):
        bolt = np.zeros((int(3.2 * RATE), 2))
        # The channel overhead goes first and is dry; its branches follow, thinner and further out.
        for i in range(5):
            put(bolt, stroke(0.05, (900, 2600, 500, 1500, 3800)[i]), (0, 0.004, 0.011, 0.03, 0.052)[i], 2.6 - i * 0.2, (0.5, 0.3, 0.7, 0.15, 0.85)[i])
        for i in range(40):
            at = dice.random() ** 1.5 * 0.16
            put(bolt, stroke(dice.uniform(0.008, 0.045), dice.uniform(700, 4200)), at, 2.2 * (1 - at * 4) * dice.uniform(0.5, 1), dice.random())
        for i in range(34):
            at = dice.random() ** 1.3
            put(bolt, stroke(dice.uniform(0.01, 0.05), dice.uniform(500, 2400)), 0.17 + at * 0.9, 0.9 * (1 - at) * dice.random(), dice.random())
        # Then the blow in the chest, which falls away.
        for side, start in zip((0.15, 0.85), blast):
            put(bolt, piece('R30-06', start, 3.0, 45, 0, 0.9, 1.7), 0.045, 1.0, side)
        clap = load('Thunder_Crash' if seed == 0 else 'Booming_Thunder_Roll')[int(other * RATE):int((other + 3.1) * RATE)]
        clap = smooth(clap / np.abs(clap).max(), 30, 0) * np.exp(-np.arange(len(clap)) * 0.7 / RATE)[:, None]
        bolt[2400:2400 + len(clap)] += clap[:len(bolt) - 2400] * 1.2
        put(bolt, piece('ELECZap', 0.03 if seed == 0 else 7.0, 2.6, 400, 0, 1.0, 2.2), 0.06, 0.45, 0.5)
        done('bolt', np.tanh(bolt * 0.4) / 0.4, -9, 1.6)
    # What the land sends back: long, soft, wide.
    for part, start, seconds in (('Thunder_Crash', 2.6, 11.0), ('Booming_Thunder_Roll', 2.55, 12.0)):
        x = smooth(load(part)[int(start * RATE):int((start + seconds) * RATE)], 28, 1700)
        x[:int(0.25 * RATE)] *= np.linspace(0, 1, int(0.25 * RATE))[:, None]
        done('roll', x, -15, 5.0)

    # Gate. Air is sucked in: swishes that run backwards and rise. Then the inside of the passage: a tube whose length changes.
    n = int(0.55 * RATE)
    inhale, t = np.zeros((n, 2)), np.arange(n) / n
    for start, side, rate in ((11.0, 0.2, 1.1), (13.1, 0.8, 0.95), (20.3, 0.5, 1.4)):
        x = piece('SWSH', start, 0.55, 250, 0, rate)[::-1]
        put(inhale, x * t[:len(x)] ** 1.6, 0, 0.8, side)
    for c in range(2):
        inhale[:, c] += smooth(dice.normal(0, 1, (n, 1)), 500, 6000)[:, 0] * 0.25 * t ** 3
    inhale[-120:] *= np.linspace(1, 0, 120)[:, None]
    done('inhale', inhale, -15)
    n = int(1.5 * RATE)
    tube, t = np.zeros((n, 2)), np.arange(n) / RATE
    for c in range(2):
        x = smooth(dice.normal(0, 1, (n, 1)), 90, 5000)[:, 0] * np.exp(-t * 4.2) * np.minimum(1, t / 0.006)
        late = (0.0035 + 0.0075 * np.minimum(1, t / 0.7) ** 0.7) * RATE * (1.04 if c else 1)
        y = np.zeros(n)
        for i in range(n):
            k = i - late[i]
            j = int(np.floor(k))
            y[i] = x[i] + (0.86 * (y[j] + (y[j + 1] - y[j]) * (k - j)) if j >= 0 else 0)
        tube[:, c] = y
    done('tube', tube, -16, 0.6)

    # Whiteout. Sleet: thousands of grains that tick on wood, cloth and ice.
    seconds = 7
    sleet = np.zeros((seconds * RATE, 2))
    for i in range(6500):
        hz, m = dice.uniform(2500, 9500), int(dice.uniform(0.001, 0.005) * RATE)
        k = np.arange(m)
        x = (np.sin(2 * np.pi * hz * k / RATE) * 0.5 + dice.normal(0, 0.5, m)) * np.exp(-k * 6 / m)
        put(sleet, x, dice.uniform(0, seconds), dice.random() ** 3, dice.random(), True)
    done('sleet', np.concatenate([smooth(sleet, 1500, 0), smooth(sleet, 1500, 0)[:4096]]), -27, note={'loop': 0, 'end': seconds})
    # Ice shoots up round the rider: single cracks that come faster, brighter and closer together, until it closes with a blow.
    cracks = [(0.07, 0.12), (0.14, 0.1), (0.3, 0.1), (0.58, 0.12), (1.68, 0.12), (4.2, 0.1), (4.4, 0.12), (4.55, 0.1), (5.7, 0.1), (6.32, 0.1)]
    for close in (0.62, 0.7):
        freeze = np.zeros((int(1.5 * RATE), 2))
        for i in range(120):
            at = dice.random() ** 0.6
            a, b = cracks[dice.integers(len(cracks))]
            put(freeze, piece('Crackle_Creak', a, b, 400, 0, 0.7 + at * 0.8 + dice.random() * 0.4), at * close, (0.2 + 0.75 * at) * dice.uniform(0.4, 1), 0.5 + (dice.random() - 0.5) * (1 - at * 0.75))
        for at in (0.0, 0.33, 0.55):
            put(freeze, piece('ICEBrk', 0.045, 0.3, 500, 0, 1.3, 6), at * close, 0.7, dice.random())
        put(freeze, piece('large_piece', 0.392, 0.8, 90, 0, 0.8, 7), close, 0.9, 0.35)
        put(freeze, piece('ice_crash', 0.045, 0.8, 90, 0, 0.72, 7), close + 0.004, 0.9, 0.65)
        put(freeze, piece('ICEBrk', 1.42, 0.5, 700), close, 0.7, 0.5)
        done('freeze', freeze, -13, 0.6)
    # It bursts: the blow first, slabs on both sides, then splinters that fly outwards and ring.
    for first, rate in ((0.045, 1.0), (0.52, 0.9), (0.392, 1.1)):
        burst = np.zeros((int(2.0 * RATE), 2))
        put(burst, piece('large_piece' if first == 0.392 else 'ice_crash', first, 1.2, 60, 0, rate, 4.5), 0, 1.0, 0.4)
        put(burst, piece('large_piece', 0.6, 1.1, 150, 0, rate * 0.9, 3.5), 0.05, 0.5, 0.75)
        for at, a in ((0, 0.045), (0.004, 1.42), (0.09, 1.42), (0.19, 0.045), (0.34, 1.42), (0.55, 0.045), (0.8, 1.42)):
            put(burst, piece('ICEBrk', a, 0.5, 600, 0, dice.uniform(0.8, 1.4)), at, 1.1 - at * 1.1, dice.random())
        for i in range(90):
            at = dice.random() ** 1.6
            hz, m = dice.uniform(2800, 8500), int(dice.uniform(0.04, 0.22) * RATE)
            put(burst, np.sin(2 * np.pi * hz * np.arange(m) / RATE) * np.exp(-np.arange(m) * 7 / m), 0.03 + at * 1.2, 0.34 * (1 - at * 0.8) * dice.random() ** 1.5, 0.5 + (dice.random() - 0.5) * (0.4 + at * 0.6))
        done('ice_burst', burst, -12, 0.7)


def main():
    source, target, only = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3:]
    files = sorted(source.glob('*/*.*'))
    cache = {}

    def load(part):
        if part not in cache:
            head, _, tail = part.partition('*')
            found = [f for f in files if head in f.name and tail in f.name]
            if not found:
                raise SystemExit(f'no recording matches {part}')
            x, rate = sf.read(found[0], dtype='float64', always_2d=True)
            cache[part] = resample_poly(x, RATE, rate, axis=0) if rate != RATE else x
        return cache[part]

    def cut(part, start, seconds):
        x = load(part)
        return x[int(start * RATE):int((start + seconds) * RATE)].copy()

    index, blob = {}, bytearray()

    def add(name, x, note, quality):
        peak = np.abs(x).max()
        if peak > 0.95:
            x = x * 0.95 / peak
            note['gain'] = round(float(peak / 0.95), 3)
        out = io.BytesIO()
        with sf.SoundFile(out, 'w', RATE, x.shape[1], format='OGG', subtype='VORBIS', compression_level=quality) as f:
            for i in range(0, len(x), 8192):
                f.write(x[i:i + 8192])
        note['at'], note['size'] = len(blob), len(out.getvalue())
        blob.extend(out.getvalue())
        index.setdefault(name, []).append(note)

    def loop(x, fade):
        """Fades the material after the end into the start. The last samples repeat the start, so the interpolator never leaves the loop."""
        n = int(fade * RATE)
        t = np.linspace(0, np.pi / 2, n)[:, None]
        y = x[:-n].copy()
        y[:n] = y[:n] * np.sin(t) + x[-n:] * np.cos(t)
        return np.concatenate([y, y[:4096]]), len(y) / RATE

    def write(name):
        (target / f'{name}.pack').write_bytes(blob)
        (target / f'{name}.json').write_text(json.dumps(index, separators=(',', ':')))
        print(name, sum(len(v) for v in index.values()), 'pieces', round(len(blob) / 1e6, 2), 'MB')
        blob.clear()
        index.clear()

    if 'effects' not in only:
        basics(cut, loop, add, ABILITY_BEDS, ABILITY_SHOTS)
        abilities(load, add)
        write('abilities')
    if 'abilities' not in only:
        basics(cut, loop, add, BEDS, SHOTS)
        voices(load, cut, loop, add)
        write('effects')


def basics(cut, loop, add, beds, shots):
    """Beds and shots of the tables above."""
    for name, (layers, level) in beds.items():
        total = None
        for part, start, seconds, low, high, gain in layers:
            x = smooth(cut(part, start, seconds), low, high) * 10 ** (gain / 20)
            if x.shape[1] == 1:
                x = np.concatenate([x, np.roll(x, int(len(x) * 0.43), axis=0)], axis=1)
                seam = int(len(x) * 0.43)  # The shifted copy has its own seam: hide it with a short dip.
                n = int(0.25 * RATE)
                dip = 1 - np.hanning(2 * n)
                x[seam - n:seam + n, 1] *= dip
            total = x if total is None else total[:len(x)] + x[:len(total)]
        y, end = loop(total, min(2.0, len(total) / RATE * 0.2))
        add(name, y * 10 ** ((level - loudness(y)[1]) / 20), {'loop': 0, 'end': end}, 0.62)

    for name, (takes, low, level, fade) in shots.items():
        for part, start, seconds in takes:
            x = smooth(cut(part, start, seconds).mean(axis=1, keepdims=True), low, 0)
            n = min(len(x), int(fade * RATE))
            x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n))[:, None] ** 2
            x[:96] *= np.linspace(0, 1, 96)[:, None]
            add(name, x * 10 ** ((level - loudness(x)[0]) / 20), {}, 0.55)


def voices(load, cut, loop, add):
    """Struck tones, the choir and the hum of the tree."""
    for name, takes in TONES.items():
        for part, start, seconds, octaves in takes:
            x = smooth(cut(part, start, seconds).mean(axis=1, keepdims=True), 60, 0)
            n = int(1.5 * RATE)
            x[-n:] *= np.cos(np.linspace(0, np.pi / 2, n))[:, None] ** 2
            x[:96] *= np.linspace(0, 1, 96)[:, None]
            s = np.abs(np.fft.rfft(x[int(0.4 * RATE):int(0.4 * RATE) + 131072 // 2, 0] * np.hanning(65536), 1 << 18))
            f = np.fft.rfftfreq(1 << 18, 1 / RATE)
            top = f[np.argmax(s * (f > 70))]
            midi = 69 + 12 * np.log2(top / 440) - 12 * octaves
            print(name, part, f'strongest partial {top:.1f} Hz, note {midi:.2f}')
            add(name, x * 10 ** ((-17 - loudness(x)[0]) / 20), {'pitch': round(float(midi), 2)}, 0.55)

    # The choir: twelve singers a note, each with an own vibrato, drift and voice, sung through the resonances of an open "ah" that leans to "oh".
    seconds, fade = 6.0, 1.5
    n = int((seconds + fade) * RATE)
    t = np.arange(n) / RATE
    for midi in range(43, 85, 4):
        both = np.zeros((n, 2))
        low = midi < 60
        shape = [(560, 90, 1.0), (920, 110, 0.55), (2450, 170, 0.22), (2900, 200, 0.16), (3700, 260, 0.05)] if low else [(700, 110, 1.0), (1120, 130, 0.5), (2750, 190, 0.18), (3300, 230, 0.10), (4100, 300, 0.04)]
        for singer in range(12):
            size = 1 + rng.normal(0, 0.035)
            rate, depth = rng.uniform(4.6, 6.2), rng.uniform(0.10, 0.24)
            drift = np.interp(t, np.linspace(0, t[-1], 9), rng.normal(0, 0.07, 9))
            f0 = 440 * 2 ** ((midi - 69 + rng.normal(0, 0.06) + drift + depth * np.sin(2 * np.pi * rate * t + rng.uniform(0, 6.28))) / 12)
            phase = 2 * np.pi * np.cumsum(f0) / RATE + rng.uniform(0, 6.28)
            swell = 1 + 0.12 * np.interp(t, np.linspace(0, t[-1], 14), rng.normal(0, 1, 14))
            voice = np.zeros(n)
            for h in range(1, 200):
                hz = f0 * h
                if hz[0] > 7500:
                    break
                a = sum(g / (1 + ((hz - c * size) / (w * 1.4)) ** 2) for c, w, g in shape) + 0.012
                voice += a * h ** -0.55 * np.sin(phase * h + rng.uniform(0, 6.28))
            breath = smooth(rng.normal(0, 1, (n, 1)), 1800, 6500)[:, 0] * np.sqrt((voice ** 2).mean()) * 0.035
            pan = rng.uniform(0.12, 0.88)
            both += np.outer((voice * swell + breath), [np.cos(pan * np.pi / 2), np.sin(pan * np.pi / 2)])
        y, end = loop(both, fade)
        add('choir', y * 10 ** ((-21 - loudness(y)[1]) / 20), {'pitch': midi, 'loop': 0, 'end': end}, 0.5)

    # The hum of the Pale Tree: bowed bars and rubbed glass on E and B, spread over the picture, breathing slowly.
    seconds = 24
    total = np.zeros((seconds * RATE, 2))
    for part, own, wanted, gain, side in [('Vibes_bowed_E3', 64, 40, 1.0, 0.45), ('Vibes_bowed_E3', 64, 47, 0.7, 0.7), ('Vibes_bowed_E3', 64, 52, 0.5, 0.3), ('glass2', 77.87, 76, 0.35, 0.8), ('glass4', 86.06, 83, 0.3, 0.2)]:
        x = smooth(load(part)[int(0.9 * RATE):int(3.6 * RATE)].mean(axis=1, keepdims=True), 35, 0)
        step = 2 ** ((wanted - own) / 12)
        x = np.interp(np.arange(0, len(x) - 1, step), np.arange(len(x)), x[:, 0])
        x /= np.sqrt((x ** 2).mean())
        grain = np.hanning(len(x))
        hop = len(x) // 3
        for start in range(-len(x), seconds * RATE, hop):  # overlapping bows on a ring of time: no seam at all
            at = (start + np.arange(len(x)) + int(rng.uniform(-0.1, 0.1) * hop)) % (seconds * RATE)
            both = np.outer(x * grain * gain * rng.uniform(0.5, 1), [np.cos(side * np.pi / 2), np.sin(side * np.pi / 2)])
            np.add.at(total, at, both)
    total = np.concatenate([total, total[:4096]])
    add('hum', total * 10 ** ((-25 - loudness(total)[1]) / 20), {'loop': 0, 'end': seconds}, 0.5)


main()
