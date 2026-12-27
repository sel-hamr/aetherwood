import { Color, Vector3 } from 'three';
import type { Course } from '../shared/course';
import type { SkyKind } from '../shared/types';

/** Everything that changes from region to region. Colours are sRGB hex, scaled by the number that follows. */
interface Look {
  sun: [string, number];
  /** Open sky overhead and at the horizon, seen through the tears in the cloud. */
  zenith: [string, number]; horizon: [string, number];
  /** Cloud base, and cloud top lit by the sky. */
  shade: [string, number]; crest: [string, number];
  /** Light bounced by the ground, for the lower half of the environment map. */
  bounce: [string, number];
  /** Haze away from the sun and towards it. */
  haze: [string, number]; glare: [string, number];
  /** Low mist per metre, its scale height and base height, and wide haze per metre. */
  mist: number; mistHeight: number; mistBase: number; far: number;
  /** Drifting banks in the volumetric pass, and the strength of the light shafts. */
  banks: number; shafts: number;
  /** How far the cloud layer dims the sun on the ground between the gaps. */
  dapple: number;
  aurora: number;
  exposure: number; contrast: number; saturation: number; bloom: number;
  /** Multipliers for dark and bright tones. */
  low: [string, number]; high: [string, number];
  /** Strength of the light from the sky and the land around. */
  fill: number;
  rain: number; petals: number; embers: number; motes: number; leaves: number;
  /** Rain on every surface, stars in the tears, and torn low cloud racing below the rest; all 0 to 1. */
  wet: number; stars: number; scud: number;
}

const DAY: Look[] = [
  { // Whispering Forest
    sun: ['#ffd9a8', 10.5], zenith: ['#7fa3b8', 0.85], horizon: ['#dfe2d8', 0.86], shade: ['#5d6a74', 0.3], crest: ['#d9e2e6', 0.66],
    bounce: ['#6f6a44', 0.26], haze: ['#9fb0b6', 0.62], glare: ['#ffe2b4', 1.0],
    mist: 0.0015, mistHeight: 24, mistBase: 14, far: 0.00013, banks: 0.75, shafts: 1.3, dapple: 0.6, aurora: 0,
    exposure: 1.62, contrast: 1.16, saturation: 1.06, bloom: 0.045, low: ['#e6f1f4', 1], high: ['#fff6e4', 1],
    fill: 1.05, rain: 0, petals: 0.12, embers: 0, motes: 1, leaves: 1, wet: 0, stars: 0, scud: 0,
  },
  { // Pillar Coast
    sun: ['#ffc794', 9.6], zenith: ['#9fa0ac', 0.72], horizon: ['#ecd6c6', 0.88], shade: ['#565059', 0.3], crest: ['#dbc7c0', 0.62],
    bounce: ['#4d4b46', 0.26], haze: ['#a39a9c', 0.56], glare: ['#ffd9b6', 1.0],
    mist: 0.0024, mistHeight: 28, mistBase: 6, far: 0.00015, banks: 1, shafts: 1.5, dapple: 0.62, aurora: 0,
    exposure: 1.66, contrast: 1.16, saturation: 0.98, bloom: 0.048, low: ['#e2eff6', 1], high: ['#fff0e2', 1],
    fill: 1.5, rain: 0.12, petals: 1, embers: 0, motes: 0, leaves: 0.2, wet: 0.12, stars: 0, scud: 0,
  },
  { // Drowned Shore
    sun: ['#ffcfae', 6.6], zenith: ['#8d98a2', 0.62], horizon: ['#d6cdca', 0.78], shade: ['#474b55', 0.3], crest: ['#bdb9bb', 0.5],
    bounce: ['#3d4a4c', 0.28], haze: ['#8f999f', 0.54], glare: ['#f5d8c6', 0.86],
    mist: 0.0032, mistHeight: 20, mistBase: 0, far: 0.00022, banks: 1.1, shafts: 1.1, dapple: 0.5, aurora: 0,
    exposure: 1.6, contrast: 1.18, saturation: 0.9, bloom: 0.05, low: ['#dbeef6', 1], high: ['#fdefe8', 1],
    fill: 1.25, rain: 1, petals: 0.2, embers: 0, motes: 0, leaves: 0, wet: 0.4, stars: 0, scud: 0.2,
  },
  { // The Pale Tree
    sun: ['#ffd9a4', 7.4], zenith: ['#6f9dae', 0.42], horizon: ['#aabfc0', 0.46], shade: ['#3d5060', 0.28], crest: ['#9ab2bc', 0.4],
    bounce: ['#40484a', 0.28], haze: ['#73929b', 0.36], glare: ['#ffdcac', 0.7],
    mist: 0.0013, mistHeight: 50, mistBase: 90, far: 0.00015, banks: 1, shafts: 1.5, dapple: 0.55, aurora: 1,
    exposure: 1.55, contrast: 1.18, saturation: 1.1, bloom: 0.07, low: ['#dcf2f6', 1], high: ['#fdf8ee', 1],
    fill: 1.2, rain: 0, petals: 0, embers: 0, motes: 0.7, leaves: 0, wet: 0, stars: 0, scud: 0,
  },
  { // Ember Summit
    sun: ['#ffb766', 9], zenith: ['#4a89ad', 0.9], horizon: ['#dcc096', 0.84], shade: ['#343842', 0.34], crest: ['#b39f8a', 0.6],
    bounce: ['#4a3a24', 0.28], haze: ['#626e79', 0.36], glare: ['#ffc67e', 1.05],
    mist: 0.0013, mistHeight: 60, mistBase: 80, far: 0.00013, banks: 0.9, shafts: 1.5, dapple: 0.7, aurora: 0,
    exposure: 1.68, contrast: 1.17, saturation: 1.08, bloom: 0.07, low: ['#e2ecf7', 1], high: ['#fff0d6', 1],
    fill: 1.35, rain: 0, petals: 0, embers: 1, motes: 0, leaves: 0, wet: 0, stars: 0, scud: 0,
  },
];

/** What changes when the sun goes down: fire at the horizon, blue in every shadow. */
const DUSK: Partial<Look>[] = [
  { sun: ['#ffb070', 9.5], zenith: ['#3f5f98', 0.46], horizon: ['#ffbf8c', 0.7], shade: ['#3a4260', 0.3], crest: ['#b98c92', 0.36], haze: ['#6a7496', 0.4], glare: ['#ffb074', 1.0], bounce: ['#484a58', 0.26], stars: 0.75 },
  { sun: ['#ffa078', 9], zenith: ['#50508a', 0.44], horizon: ['#ffb096', 0.68], shade: ['#40384e', 0.3], crest: ['#c08490', 0.4], haze: ['#776c8c', 0.38], glare: ['#ffa07c', 1.0], bounce: ['#44405a', 0.28], stars: 0.6 },
  { sun: ['#ffb48a', 7.8], zenith: ['#3c5680', 0.42], horizon: ['#f4bca4', 0.62], shade: ['#343e54', 0.28], crest: ['#a08a9a', 0.34], haze: ['#5f7290', 0.36], glare: ['#ffb690', 0.86], bounce: ['#2e4256', 0.28], rain: 0.3, wet: 0.35, stars: 0.4 },
  { sun: ['#ffbc84', 6.6], zenith: ['#1c4464', 0.32], horizon: ['#7a9ab0', 0.36], shade: ['#22384e', 0.24], crest: ['#5a7e96', 0.28], haze: ['#44687e', 0.28], glare: ['#ffb888', 0.62], bounce: ['#2a3c4a', 0.26], stars: 1 },
  { sun: ['#ffb060', 9], zenith: ['#2a5690', 0.5], horizon: ['#ffba78', 0.66], shade: ['#2a3040', 0.28], crest: ['#a27c66', 0.38], haze: ['#566482', 0.3], glare: ['#ffb46c', 1.1], bounce: ['#3a3440', 0.26], stars: 0.9 },
];
const DUSK_ALL = (l: Look): Partial<Look> => ({ exposure: l.exposure * 1.2, contrast: l.contrast * 0.96, bloom: l.bloom * 1.4, saturation: l.saturation * 0.98, mist: l.mist * 1.15, banks: l.banks * 1.1, dapple: l.dapple * 0.5, fill: l.fill * 1.7, low: ['#d3e2ff', 1], high: ['#fff2e2', 1] });

/** Storm: the sun is a pale memory, everything is wet, and the light moves. */
const STORM: Partial<Look>[] = [
  { sun: ['#dfe6dc', 3.6], zenith: ['#64757a', 0.5], horizon: ['#b8c2b4', 0.62], shade: ['#3a4547', 0.3], crest: ['#93a19e', 0.42], haze: ['#80908e', 0.46], glare: ['#c9d2c4', 0.6], leaves: 1.6, petals: 0.3 },
  { sun: ['#eadedc', 3.4], zenith: ['#625f6c', 0.48], horizon: ['#bdaeb2', 0.6], shade: ['#38353f', 0.3], crest: ['#968a90', 0.42], haze: ['#827a84', 0.44], glare: ['#cfbebe', 0.6], petals: 1.2 },
  { sun: ['#d0dee8', 3.0], zenith: ['#4c5c6a', 0.44], horizon: ['#9dabb2', 0.56], shade: ['#2a333d', 0.3], crest: ['#7a8892', 0.38], haze: ['#687884', 0.41], glare: ['#afbec6', 0.54] },
  { sun: ['#d4e4e2', 3.4], zenith: ['#355460', 0.36], horizon: ['#7a989e', 0.42], shade: ['#223640', 0.28], crest: ['#64838c', 0.32], haze: ['#567078', 0.33], glare: ['#9cb8b8', 0.46] },
  { sun: ['#ecd0ac', 3.8], zenith: ['#3a4856', 0.4], horizon: ['#b8966c', 0.54], shade: ['#26272e', 0.28], crest: ['#8a7a6e', 0.36], haze: ['#5e6068', 0.33], glare: ['#c49e70', 0.56], embers: 0.8 },
];
const STORM_ALL = (l: Look): Partial<Look> => ({
  exposure: l.exposure * 1.3, contrast: l.contrast * 0.98, saturation: l.saturation * 0.9, mist: l.mist * 1.5, far: l.far * 1.8, banks: l.banks * 1.35, shafts: l.shafts * 0.6, dapple: 0.3, fill: l.fill * 1.75,
  rain: 1, wet: 1, scud: 1, motes: 0, low: ['#dcecf4', 1], high: ['#f4f8fa', 1],
});

export const SKIES: readonly SkyKind[] = ['day', 'dusk', 'storm'];
const LOOKS: Look[][] = [DAY, DAY.map((l, r) => ({ ...l, ...DUSK_ALL(l), ...DUSK[r] })), DAY.map((l, r) => ({ ...l, ...STORM_ALL(l), ...STORM[r] }))];

const KEYS = Object.keys(DAY[0]) as (keyof Look)[];
const OFFSETS = {} as Record<keyof Look, number>;
let size = 0;
for (const key of KEYS) { OFFSETS[key] = size; size += Array.isArray(DAY[0][key]) ? 3 : 1; }

const flatten = (look: Look): Float32Array => {
  const out = new Float32Array(size), colour = new Color();
  for (const key of KEYS) {
    const v = look[key];
    if (typeof v === 'number') out[OFFSETS[key]] = v;
    else colour.set(v[0]).multiplyScalar(v[1]).toArray(out, OFFSETS[key]);
  }
  return out;
};

type Tone = { [K in keyof Look]: Look[K] extends number ? never : K }[keyof Look];
type Level = Exclude<keyof Look, Tone>;

/** Blends the looks by distance from the camera to each stretch of the route, and by sky, so it is smooth everywhere. */
export class Mood {
  /** Share of each region, and of each sky in the order of SKIES. */
  readonly weights = new Float32Array(DAY.length);
  readonly skies = new Float32Array(SKIES.length);
  private readonly table = LOOKS.map((looks) => looks.map(flatten));
  private readonly now = new Float32Array(size);
  private readonly dots: Vector3[][];

  constructor(course: Course) {
    this.skies[0] = 1;
    this.dots = course.regions.map(() => []);
    const step = course.length / course.dots.length;
    for (let i = 0; i < course.dots.length; i += 5) this.dots[course.regions.indexOf(course.regionAt(i * step))].push(course.dots[i]);
  }

  /** Moves towards a sky by a share of the whole way; 1 is at once. */
  turn(sky: SkyKind, share: number): void {
    const goal = SKIES.indexOf(sky);
    let total = 0;
    for (let s = 0; s < this.skies.length; s++) {
      const to = s === goal ? 1 : 0, gap = to - this.skies[s];
      this.skies[s] += Math.abs(gap) <= share ? gap : Math.sign(gap) * share;
      total += this.skies[s];
    }
    for (let s = 0; s < this.skies.length; s++) this.skies[s] /= total;
  }

  at(p: Vector3): void {
    let total = 0;
    for (let r = 0; r < this.dots.length; r++) {
      let near = Infinity;
      for (const d of this.dots[r]) near = Math.min(near, d.distanceToSquared(p));
      total += this.weights[r] = (Math.sqrt(near) + 70) ** -3.5;
    }
    for (let r = 0; r < this.weights.length; r++) this.weights[r] /= total;
    this.blend();
  }

  only(region: number): void { this.weights.fill(0); this.weights[region] = 1; this.blend(); }

  level(key: Level): number { return this.now[OFFSETS[key]]; }
  tone(key: Tone, out: { fromArray(a: ArrayLike<number>, offset: number): unknown }): void { out.fromArray(this.now, OFFSETS[key]); }
  put(key: Tone, out: Float32Array, at: number): void { const o = OFFSETS[key]; out[at] = this.now[o]; out[at + 1] = this.now[o + 1]; out[at + 2] = this.now[o + 2]; }

  private blend(): void {
    this.now.fill(0);
    for (let s = 0; s < this.skies.length; s++) for (let r = 0; r < this.weights.length; r++) {
      const w = this.skies[s] * this.weights[r], t = this.table[s][r];
      if (w > 0) for (let i = 0; i < size; i++) this.now[i] += t[i] * w;
    }
  }
}
