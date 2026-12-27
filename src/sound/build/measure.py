"""Measures renders of bench.mjs or recordings of the game.

    python -I src/sound/build/measure.py <name.wav> [more.wav ...]

Loudness after ITU-R BS.1770 (LUFS), true peak at four times the rate, share of samples in the bend of the last stage,
clicks (jumps that the surrounding sound does not explain), octave bands, and how far each event rises above its surroundings.
Needs numpy, scipy and soundfile.
"""
import json, sys
from pathlib import Path
import numpy as np
import soundfile as sf
from scipy.signal import lfilter, resample_poly, butter, sosfilt

BANDS = [(20, 60), (60, 120), (120, 250), (250, 500), (500, 1000), (1000, 2000), (2000, 4000), (4000, 8000), (8000, 16000)]


def weigh(x):
    """K weighting for 48 kHz."""
    a = lfilter([1.53512485958697, -2.69169618940638, 1.19839281085285], [1, -1.69065929318241, 0.73248077421585], x, axis=0)
    return lfilter([1, -2, 1], [1, -1.99004745483398, 0.99007225036621], a, axis=0)


def blocks(x, rate, size, hop):
    p = (weigh(x) ** 2).sum(axis=1)
    c = np.concatenate([[0], np.cumsum(p)])
    n, h = int(size * rate), int(hop * rate)
    at = np.arange(0, max(1, len(p) - n + 1), h)
    return -0.691 + 10 * np.log10((c[at + n] - c[at]) / n + 1e-12) if len(p) >= n else np.array([-120.0])


def integrated(x, rate):
    b = blocks(x, rate, 0.4, 0.1)
    b = b[b > -70]
    if not len(b):
        return -120.0
    mean = lambda v: 10 * np.log10(np.mean(10 ** (v / 10)))
    return float(mean(b[b > mean(b) - 10]))


def clicks(x, rate):
    """Times where a single jump stands far above the roughness around it."""
    d = np.abs(np.diff(x, n=2, axis=0)).max(axis=1)
    n = 480
    around = np.sqrt(np.convolve(d ** 2, np.ones(n) / n, 'same')) + 2e-4
    hit = np.nonzero((d > around * 14) & (d > 0.02))[0]
    out = []
    for i in hit:
        if not out or i - out[-1] > rate * 0.05:
            out.append(i)
    return [round(i / rate, 3) for i in out]


def bands(x, rate):
    m = x.mean(axis=1)
    n = 8192
    if len(m) < n:
        m = np.pad(m, (0, n - len(m)))
    w = np.hanning(n)
    s = np.mean([np.abs(np.fft.rfft(m[i:i + n] * w)) ** 2 for i in range(0, len(m) - n + 1, n // 2)], axis=0) / (n * (w ** 2).sum())
    f = np.fft.rfftfreq(n, 1 / rate)
    return [round(float(10 * np.log10(2 * s[(f >= a) & (f < b)].sum() + 1e-14)), 1) for a, b in BANDS]


def lattice(x, rate):
    """Level in decibels of each band, every 50 ms."""
    n, hop = 4800, 2400
    m, w = x.mean(axis=1), np.hanning(4800)
    s = np.abs(np.fft.rfft(np.stack([m[i:i + n] * w for i in range(0, len(m) - n, hop)]), axis=1)) ** 2
    f = np.fft.rfftfreq(n, 1 / rate)
    return np.stack([10 * np.log10(s[:, (f >= a) & (f < b)].sum(axis=1) + 1e-6) for a, b in BANDS], axis=1)


def main():
    for name in sys.argv[1:]:
        x, rate = sf.read(name, always_2d=True)
        side = Path(name).with_suffix('.json')
        info = json.loads(side.read_text()) if side.exists() else {'notes': [], 'events': []}
        peak = max(np.abs(resample_poly(x[i:i + rate * 10], 4, 1, axis=0)).max() for i in range(0, len(x), rate * 10))
        mom, short = blocks(x, rate, 0.4, 0.1), blocks(x, rate, 3, 0.5)
        live = short[short > -60]
        print(f'== {name}: {len(x) / rate:.0f} s, {integrated(x, rate):.1f} LUFS, short-term {np.percentile(live, 10):.1f}..{np.percentile(live, 95):.1f}, momentary max {mom.max():.1f}, '
              f'true peak {20 * np.log10(peak + 1e-9):.2f} dBTP, over 0.7: {(np.abs(x) > 0.7).mean() * 100:.3f} %, DC {np.abs(x.mean(axis=0)).max():.5f}, broken {int((~np.isfinite(x)).sum())}')
        c = clicks(x, rate)
        print('   clicks', len(c), c[:12])
        print('   bands ', ' '.join(f'{a}:' for a, _ in BANDS))
        marks = [(0, 'title')] + [(t, m) for t, m in info['notes']] + [(len(x) / rate, 'end')]
        for (a, m), (b, _) in zip(marks, marks[1:]):
            if b - a > 1:
                part = x[int(a * rate):int(b * rate)]
                print(f'   {m:10s} {a:6.1f}..{b:6.1f} {integrated(part, rate):6.1f} LUFS', bands(part, rate))
        rise, net = {}, lattice(x, rate)
        for t, kind, detail in info['events']:
            i = int(t * 10)
            if 6 < i < len(mom) - 6:
                k = int(t * 20)
                clear = (net[k:k + 9].max(axis=0) - np.percentile(net[max(0, k - 24):k - 2], 80, axis=0))
                rise.setdefault(kind + (f':{detail}' if isinstance(detail, (str, bool)) and detail != '' else ''), []).append((mom[i:i + 4].max() - np.median(mom[max(0, i - 14):i - 4]), clear.max(), BANDS[int(clear.argmax())][0]))
        print('   events: rise in loudness / in their clearest band')
        print('   ' + '\n   '.join(f'{k:18s} x{len(v):<3d} {np.mean([a for a, _, _ in v]):+5.1f} dB / {np.mean([b for _, b, _ in v]):+5.1f} dB (least {min(b for _, b, _ in v):+.1f}) near {int(np.median([c for _, _, c in v]))} Hz' for k, v in sorted(rise.items())))


if __name__ == '__main__':
    main()
