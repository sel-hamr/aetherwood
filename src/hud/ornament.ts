import type { AbilityKind, Outfit } from '../shared/types';

/** Every ornament is built from one stroke: a blade, thick in the middle and drawn out to a point, like the barb of a feather. */
export function blade(x0: number, y0: number, x1: number, y1: number, bend: number, width: number): string {
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1;
  const nx = -dy / l, ny = dx / l, cx = x0 + dx * 0.42, cy = y0 + dy * 0.42;
  const p = (n: number) => n.toFixed(1);
  return `M${p(x0)} ${p(y0)}Q${p(cx + nx * (bend + width))} ${p(cy + ny * (bend + width))} ${p(x1)} ${p(y1)}`
    + `Q${p(cx + nx * (bend - width))} ${p(cy + ny * (bend - width))} ${p(x0)} ${p(y0)}Z`;
}

/** A spread wing that grows from (x, y). side 1 opens to the right, -1 to the left. */
export function wing(x: number, y: number, side: 1 | -1, span: number, feathers: number): string {
  let d = '';
  for (let i = 0; i < feathers; i++) {
    const t = i / (feathers - 1), rootX = x + side * span * 0.34 * t, rootY = y - span * 0.13 * Math.sin(t * 2.4);
    const angle = (0.95 - 1.12 * t) * 1.1, length = span * (0.2 + 0.5 * t ** 0.8);
    d += blade(rootX, rootY, rootX + side * Math.cos(angle) * length, rootY + Math.sin(angle) * length, side * -length * 0.13, length * 0.045);
  }
  return d;
}

/** Broken ring of slim shards, after the stones that circle the summit. */
export function shardRing(radius: number, count: number, length: number, width: number): string {
  let d = '';
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2, long = i % 3 === 0 ? 1 : 0.45;
    const inner = radius - length * long * 0.35, outer = radius + length * long * 0.65;
    d += blade(Math.cos(a) * inner, Math.sin(a) * inner, Math.cos(a) * outer, Math.sin(a) * outer, 0, width);
  }
  return d;
}

/** A five-pointed star with hollow sides, cut like the shards. */
export const STAR = (() => {
  const at = (i: number, r: number) => { const a = (i / 5) * Math.PI - Math.PI / 2; return `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`; };
  let d = `M${at(0, 11.5)}`;
  for (let i = 0; i < 10; i += 2) d += `Q${at(i + 0.62, 5.6)} ${at(i + 1, 4.6)}Q${at(i + 1.38, 5.6)} ${at(i + 2, 11.5)}`;
  return `${d}Z`;
})();

/** Divider: a feather laid on its side, whose shaft runs on as a line. */
export const QUILL = (() => {
  let d = blade(4, 24, 616, 24, 0, 1.5);
  for (let i = 0; i < 22; i++) {
    const t = i / 21, x = 16 + 150 * t, length = 40 * Math.sin(Math.PI * (0.2 + 0.74 * t)) ** 0.9, a = 0.3 + 0.2 * t;
    for (const side of [-1, 1]) d += blade(x, 24, x - Math.cos(a) * length, 24 + side * Math.sin(a) * length, side * length * 0.1, 1.5);
  }
  return `<path d="${d}"/>`;
})();

const mix = (a: string, b: string, t: number): string => {
  const at = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `rgb(${[0, 1, 2].map((i) => Math.round(at(a, i) * (1 - t) + at(b, i) * t)).join(' ')})`;
};

/** Rider token: a feather in the four colours of the outfit. */
export function feather(o: Outfit): string {
  const barbs = 20, tones = ['', '', ''], thick = 1.7;
  for (let i = 0; i < barbs; i++) {
    const t = i / (barbs - 1), y = 95 - 83 * t, reach = 21 * Math.sin(Math.PI * (0.17 + 0.71 * t)) ** 0.75;
    for (const side of [-1, 1]) {
      // A few barbs hang loose, as on a feather that has seen some weather.
      const loose = (i * 7 + (side > 0 ? 3 : 0)) % 11 === 0 ? 0.2 : 0, a = 0.72 + 0.42 * t - loose, band = i % 6 > 3 ? 2 : (i + (side > 0 ? 1 : 0)) % 2;
      tones[band] += blade(20, y, 20 + side * Math.cos(a) * reach, y - Math.sin(a) * reach * 1.15, side * -reach * 0.13, thick);
    }
  }
  const bone = '#f4ecd8', fills = [mix(o.cloth, bone, 0.46), mix(o.cloth, bone, 0.32), mix(o.metal, bone, 0.2)];
  const vane = `<path d="M20 4C27 12 35 26 35 48C35 70 30 86 20 97C10 86 5 70 5 48C5 26 13 12 20 4Z" fill="${mix(o.cloth, bone, 0.14)}" fill-opacity=".8"/>`;
  return vane + tones.map((d, i) => `<path d="${d}" fill="${fills[i]}"/>`).join('')
    + `<path d="M20 20C27 29 28 38 26 45C25 50 23 53 20 57C17 53 15 50 14 45C12 38 13 29 20 20Z" fill="${mix(o.cloth, '#0c1512', 0.55)}" fill-opacity=".92"/>`
    + `<path d="M20 28C24 35 25 41 20 50C15 41 16 35 20 28Z" fill="${o.glow}"/>`
    + `<path d="${blade(20, 126, 20, 7, 0, 1.3)}" fill="${mix(o.metal, bone, 0.55)}"/>`
    + `<path d="M16.8 93Q20 96 23.2 93L22.4 108Q20 110 17.6 108Z" fill="${mix(o.leather, bone, 0.16)}"/>`
    + `<path d="M16.7 96Q20 99 23.3 96M17.1 101Q20 104 22.9 101M17.4 105.5Q20 108.5 22.6 105.5" fill="none" stroke="${mix(o.metal, bone, 0.3)}" stroke-width=".9"/>`;
}

/** A hooded rider seen from the front, upright in a long coat on arched wings. */
export const RIDER = `<path d="M32 0C34.6 1.4 36 4 35.7 6.8C37.8 7.6 39 9 39.4 11.5L41.6 20.5L39.6 21L37 14.5L36.6 20L38.4 31H33L32 24L31 31H25.6L27.4 20L27 14.5L24.4 21L22.4 20.5L24.6 11.5C25 9 26.2 7.6 28.3 6.8C28 4 29.4 1.4 32 0Z"/>`
  + `<path d="${blade(33, 33, 64, 38, -7, 2.7)}${blade(31, 33, 0, 38, 7, 2.7)}${blade(35, 36, 54, 40, -3, 1.6)}${blade(29, 36, 10, 40, 3, 1.6)}"/>`;

/** A bolt: a jagged stroke through the points, thick at the start and drawn out to a point. */
function bolt(points: readonly [number, number][], width: number): string {
  const there: string[] = [], back: string[] = [], n = points.length - 1;
  points.forEach(([x, y], i) => {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(n, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, w = (width * (1 - i / n) * (i ? 1 : 0.35)) / l;
    const nx = -(b[1] - a[1]) * w, ny = (b[0] - a[0]) * w;
    there.push(`${(x + nx).toFixed(1)} ${(y + ny).toFixed(1)}`); back.unshift(`${(x - nx).toFixed(1)} ${(y - ny).toFixed(1)}`);
  });
  return `M${there.join('L')}L${back.join('L')}Z`;
}

/** The four great abilities, each as one path. */
export const ABILITY_ICON: Record<AbilityKind, string> = {
  // A swept wing at full speed with sparks torn off behind it.
  surge: blade(-3, -15, 20, 0, -4, 4.6) + blade(-3, 15, 20, 0, 4, 4.6) + blade(-9, 0, 17, 0, 0, 3.2)
    + bolt([[-4, -7], [-10, -9], [-11, -5.5], [-20, -8]], 2.6) + bolt([[-9, 1], [-14, -1.5], [-15, 2], [-21, 0.5]], 2.6) + bolt([[-4, 8], [-10, 6.5], [-11, 10], [-19, 8.5]], 2.6),
  // A forked bolt from the sky and the ground it breaks.
  thunder: 'M8 -21Q-1 -11 -8 -1.5L-0.8 -2.8Q-4 7 -3.5 16.5Q2 4 10.5 -7.6L3 -6.4Q5 -14 8 -21Z' + bolt([[6, -2], [11, 0], [10, 4], [16, 7]], 2.2) + bolt([[-6, -4], [-11, -2.5], [-10.5, 1.5], [-16, 4]], 2.2)
    + blade(-3, 17, -18, 12, 2, 1.6) + blade(3, 17, 18, 12, -2, 1.6) + blade(-2, 18, -11, 20, 0, 1.3) + blade(2, 18, 11, 20, 0, 1.3),
  // A wheel of sparks thrown off along its turn, open in the middle.
  gate: Array.from({ length: 16 }, (_, i) => {
    const a = (i / 16) * Math.PI * 2, far = i % 2 ? 15.5 : 20, turn = a + (i % 2 ? 0.75 : 0.95);
    return blade(Math.cos(a) * 11, Math.sin(a) * 11, Math.cos(turn) * far, Math.sin(turn) * far, -2.6, i % 2 ? 1.9 : 2.5);
  }).join(''),
  // A flower of ice with six barbed arms.
  frost: Array.from({ length: 6 }, (_, i) => {
    const a = (i / 6) * Math.PI * 2 - Math.PI / 2, on = (r: number, side: number, out: number) => { const c = Math.cos(a), s = Math.sin(a); return [c * r - s * side + c * out, s * r + c * side + s * out] as const; };
    let d = blade(0, 0, ...on(20, 0, 0), 0, 2.6);
    for (const [r, long] of [[7, 5.4], [12.5, 4.2]]) for (const side of [-1, 1]) d += blade(...on(r, 0, 0), ...on(r, side * long, long * 0.75), 0, 1.9);
    return d;
  }).join(''),
};

/** Ice that has grown around a dial of radius 50: crystals of uneven length, each a body with a point and its lit side. */
export function rime(seed: number): string {
  let body = '', lit = '';
  for (let i = 0; i < 17; i++) {
    const noise = (k: number) => { const n = Math.sin((i + 1) * 12.99 + seed * 78.2 + k * 37.7) * 43758.5; return n - Math.floor(n); };
    const a = ((i + 0.6 * noise(0)) / 17) * Math.PI * 2, tip = 47 + 19 * noise(1) ** 1.6, wide = 4 + 3.4 * noise(2), lean = 0.22 * (noise(3) - 0.5), s = Math.sin(a + lean), c = Math.cos(a + lean);
    const x = Math.sin(a) * 30, y = -Math.cos(a) * 30, long = tip - 30;
    const at = (out: number, up: number) => `${(x + c * out + s * up).toFixed(1)} ${(y + s * out - c * up).toFixed(1)}`;
    body += `M${at(-wide * 0.8, 0)}L${at(-wide, long * 0.66)}L${at(-wide * 0.2, long)}L${at(wide, long * 0.52)}L${at(wide * 0.8, 0)}Z`;
    lit += `M${at(-wide * 0.8, 0)}L${at(-wide, long * 0.66)}L${at(-wide * 0.2, long)}L${at(-wide * 0.1, long * 0.5)}L${at(0, 0)}Z`;
  }
  return `<path d="${body}"/><path class="lit" d="${lit}"/>`;
}

export const POWER_ICON = {
  gust: `<path d="${blade(-15, 5, 15, -7, -7, 2.2)}${blade(-12, 11, 13, 2, -5, 2)}${blade(-8, -2, 12, -14, -5, 1.8)}"/>`,
  ward: `<path d="M0 -15C6 -11 11 -10 14 -10C14 2 10 11 0 16C-10 11 -14 2 -14 -10C-11 -10 -6 -11 0 -15ZM0 -10C-4 -8 -7 -7 -10 -6.5C-9 2 -6 8 0 11.5C6 8 9 2 10 -6.5C7 -7 4 -8 0 -10Z" fill-rule="evenodd"/><path d="${blade(0, 8, 0, -7, 0, 2)}"/>`,
  flare: `<path d="${shardRing(8, 9, 14, 1.9)}"/><circle r="3.2"/>`,
};
