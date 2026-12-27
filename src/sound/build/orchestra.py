"""Builds public/sound/orchestra.pack and orchestra.json from the VSCO 2 CE recordings (CC0).

    python -I src/sound/build/orchestra.py <folder with the wav files> <output folder>

Needs numpy and soundfile. File names keep their path in the library, with '/' and ' ' replaced by '_'.
Each note is trimmed to its onset, tuned by measurement, levelled per instrument and packed as Ogg Vorbis.
Sustained notes get a seamless loop, so a sample of a few seconds can hold for any length.
"""
import io, json, re, sys
from pathlib import Path
import numpy as np
import soundfile as sf

RATE = 44100
NAMES = {n: i for i, n in enumerate(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])}

# name: (file pattern, seconds kept, loop start or None, channels, loudness target in dBFS, octave shift of the names)
PITCHED = {
    'violins': (r'Violin_Section_susVib_.*_(\w#?\d)_v2', 4.1, 1.1, 2, -21, 1),
    'violas': (r'Viola_Section_susvib_.*_(\w#?\d)_v2', 4.1, 1.1, 2, -21, 1),
    'cellos': (r'Cello_Section_susvib_.*_(\w#?\d)_v3', 4.1, 1.1, 2, -21, 1),
    'basses': (r'Contrabass_SusVib_.*_(\w#?\d)_v3', 4.6, 1.2, 1, -21, 1),
    'tremolo': (r'Violin_Section_Trem_.*_(\w#?\d)_v1', 4.4, 1.0, 2, -23, 1),
    'horns': (r'F_Horn_sus_.*_(\w#?\d)_v', 4.2, 1.2, 1, -20, 1),
    'trombones': (r'Tenor_Trombone_sus_.*_(\w#?\d)_v2', 3.6, 1.0, 1, -20, 1),
    'flute': (r'Flute_susvib_.*_(\w#?\d)_v1_1', 4.6, 1.4, 1, -21, 1),
    'oboe': (r'Oboe_Vib_.*_(\w#?\d)_v1', 3.8, 1.2, 1, -22, 1),
    'clarinet': (r'Clarinet_susLong_.*_(\w#?\d)_v2', 4.2, 1.2, 1, -21, 1),
    'violins_short': (r'Violin_Section_Spic_.*_(\w#?\d)_v2', 0.9, None, 2, -18, 1),
    'violas_short': (r'Viola_Section_spic_.*_(\w#?\d)_v2', 0.9, None, 2, -18, 1),
    'cellos_short': (r'Cello_Section_spic_.*_(\w#?\d)_v2', 1.0, None, 2, -18, 1),
    'basses_short': (r'Contrabass_Spic_.*_(\w#?\d)_v', 1.0, None, 1, -18, 1),
    'harp': (r'Strings_Harp_KSHarp_(\w#?\d)', 3.4, None, 1, -20, 0),
    'glock': (r'Percussion_Glock_glock_medium_(\w#?\d)', 2.6, None, 1, -21, 1),
}
DRUMS = {
    'timpani': (r'Timpani_Timpani(\d)_Hit_v4_rr(\d)', 2.6, -16),
    'timpani_soft': (r'Timpani_Timpani(\d)_Hit_v3_rr1', 2.4, -20),
    'timpani_roll': (r'Rolls_Timpani([24])_Roll_v3', 4.0, -19),
    'bass_drum': (r'bdrum_(ff|f)_1', 3.0, -15),
    'bass_drum_soft': (r'bdrum_(mp)_1', 2.6, -20),
    'tenor': (r'tenor_lower_tenor_(ff_1|ff_2|f_1)', 1.6, -17),
    'tenor_soft': (r'tenor_lower_tenor_(mf_1|mf_3|pp_1)', 1.2, -21),
    'mallet_drum': (r'EthnicLargeMallet_hit_(ff_1|ff_2|f_1)', 1.6, -16),
    'cymbal_swell': (r'softmall_(roll2)_cresc', 5.0, -20),
    'cymbal': (r'susp_hit_softmall_(ff)\.', 5.0, -20),
    'cymbal_soft': (r'susp_hit_softmall_(mp)\.', 4.5, -24),
    'triangle': (r'triangle1_hit_(mp)\.', 3.0, -26),
}

# Fundamentals of the five drums, read from their spectra. The strongest partial is a fifth higher.
TIMPANI = {'1': 41.5, '2': 46.8, '3': 49.5, '4': 52.45, '5': 54.6}


def load(path: Path, channels: int) -> np.ndarray:
    x, rate = sf.read(path, dtype='float64', always_2d=True)
    x = x - x.mean(axis=0)
    if channels == 1:
        x = x.mean(axis=1, keepdims=True)
    elif x.shape[1] == 1:
        x = np.repeat(x, 2, axis=1)
    if rate != RATE:
        t = np.arange(int(len(x) * RATE / rate)) * rate / RATE
        x = np.stack([np.interp(t, np.arange(len(x)), c) for c in x.T], axis=1)
    level = np.abs(x).max(axis=1)
    start = max(0, int(np.argmax(level > level.max() * 0.035)) - int(0.004 * RATE))
    return x[start:]


def pitch(x: np.ndarray, near: float) -> tuple[float, float]:
    """Measured MIDI pitch close to the named one, by autocorrelation with a refined peak."""
    m = x.mean(axis=1)
    part = m[int(0.25 * RATE):int(0.25 * RATE) + 32768]
    if len(part) < 4096:
        part = m[int(0.03 * RATE):int(0.03 * RATE) + 16384]
    part = part * np.hanning(len(part))
    n = 1 << int(np.ceil(np.log2(len(part) * 2)))
    r = np.fft.irfft(np.abs(np.fft.rfft(part, n)) ** 2)[:len(part)]
    r = r / (r[0] + 1e-12)
    lag = RATE / (440 * 2 ** ((near - 69) / 12))
    low, high = int(lag * 0.955), int(np.ceil(lag * 1.047)) + 1
    k = low + int(np.argmax(r[low:high + 1]))
    a, b, c = r[k - 1], r[k], r[k + 1]
    exact = k + 0.5 * (a - c) / (a - 2 * b + c + 1e-12)
    return 69 + 12 * np.log2(RATE / exact / 440), float(b)


def looped(x: np.ndarray, start: float, total: float) -> tuple[np.ndarray, float, float]:
    """Blends the material before the loop start into the loop end, so the jump back cannot be heard."""
    end = min(len(x), int(total * RATE))
    fade = int(0.45 * RATE)
    s = int(start * RATE)
    m = x.mean(axis=1)
    # The loop end is moved to where the wave best matches the start, which avoids a dip in the blend.
    window = m[s - fade:s]
    best, at = -2.0, end
    for e in range(end - int(0.05 * RATE), end - int(0.6 * RATE), -7):
        w = m[e - fade:e]
        score = float(np.dot(w, window) / (np.linalg.norm(w) * np.linalg.norm(window) + 1e-12))
        if score > best:
            best, at = score, e
    y = x[:at].copy()
    t = np.linspace(0, 1, fade)[:, None]
    power = max(0.0, best)
    out, into = np.cos(t * np.pi / 2), np.sin(t * np.pi / 2)
    norm = np.sqrt(out ** 2 + into ** 2 + 2 * power * out * into)
    y[at - fade:at] = (y[at - fade:at] * out + x[s - fade:s] * into) / norm
    # A short tail after the loop end keeps the interpolator away from the edge of the file.
    y = np.concatenate([y, y[s:s + 2048]])
    return y, s / RATE, at / RATE


def main() -> None:
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    files = sorted(source.glob('*.wav'))
    index: dict[str, list[dict]] = {}
    blob = bytearray()

    def add(name: str, note: dict, x: np.ndarray) -> None:
        peak = np.abs(x).max()
        if peak > 0.97:
            x = x * 0.97 / peak
            note['gain'] = round(float(peak / 0.97), 3)
        out = io.BytesIO()
        with sf.SoundFile(out, 'w', RATE, x.shape[1], format='OGG', subtype='VORBIS', compression_level=0.55) as f:
            for i in range(0, len(x), 8192):
                f.write(x[i:i + 8192])
        note['at'], note['size'] = len(blob), len(out.getvalue())
        blob.extend(out.getvalue())
        index.setdefault(name, []).append(note)

    for name, (pattern, seconds, loop, channels, level, octave) in PITCHED.items():
        for path in files:
            m = re.search(pattern, path.name)
            if not m:
                continue
            named = NAMES[m[1][:-1]] + (int(m[1][-1]) + 1 + octave) * 12
            x = load(path, channels)
            midi, sure = pitch(x, named)
            if sure < 0.4:
                midi = float(named)
            print(f'{name:14s} {m[1]:4s} named {named} measured {midi:7.2f} sure {sure:.2f} length {len(x) / RATE:.1f}')
            note: dict = {'pitch': round(float(midi), 3)}
            if loop is not None and len(x) > (loop + 1.6) * RATE:
                x, note['loop'], note['end'] = looped(x, loop, seconds)
                body = x[int(loop * RATE):]
            else:
                x = x[:int(seconds * RATE)]
                fade = min(len(x), int(0.25 * RATE))
                x[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 2
                body = x[:int(0.35 * RATE)]
            x = x * 10 ** (level / 20) / np.sqrt((body ** 2).mean())
            add(name, note, x)

    for name, (pattern, seconds, level) in DRUMS.items():
        for path in files:
            m = re.search(pattern, path.name)
            if not m:
                continue
            x = load(path, 2)[:int(seconds * RATE)]
            fade = min(len(x), int(0.6 * RATE))
            x[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 2
            loud = np.sqrt((x[:int(0.5 * RATE)] ** 2).mean()) if 'swell' not in name and 'roll' not in name else np.sqrt((x ** 2).mean())
            note = {'pitch': 0.0}
            if name.startswith('timpani'):
                note['pitch'] = TIMPANI[m[1]]
            print(f'{name:14s} {m[1]:6s} pitch {note["pitch"]} length {len(x) / RATE:.1f}')
            add(name, note, x * 10 ** (level / 20) / loud)

    target.mkdir(parents=True, exist_ok=True)
    (target / 'orchestra.pack').write_bytes(blob)
    (target / 'orchestra.json').write_text(json.dumps(index, separators=(',', ':')))
    print(sum(len(v) for v in index.values()), 'notes', round(len(blob) / 1e6, 2), 'MB')


main()
