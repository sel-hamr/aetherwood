/** Frames of the baked maps: corner position, samples per side, metres per cell. */
export const NEAR = { x: -1948, z: -2108, size: 2048, cell: 2 };
export const FAR = { x: -8092, z: -8252, size: 1024, cell: 16 };
/** Sun direction the light bake assumes (same as game.uniforms.sunDirection). */
export const SUN = (() => { const l = Math.hypot(0.55, 0.38, 0.74); return { x: -0.55 / l, y: 0.38 / l, z: -0.74 / l }; })();

const LOWEST = -80, SPAN = 1280;
export const encodeHeight = (h: number) => Math.round(Math.min(1, Math.max(0, (h - LOWEST) / SPAN)) * 65535);
export const decodeHeights = (raw: Uint16Array) => { const out = new Float32Array(raw.length); for (let i = 0; i < raw.length; i++) out[i] = (raw[i] / 65535) * SPAN + LOWEST; return out; };

/** Terrain heights and the baked masks, usable in the browser and in node. */
export class LandMap {
  constructor(
    readonly heights: Float32Array, readonly far: Float32Array, readonly shade: Float32Array,
    readonly surface: Uint8Array, readonly region: Uint8Array,
  ) {}

  static async load(read: (name: string) => Promise<ArrayBuffer>): Promise<LandMap> {
    const [h, f, sh, su, re] = await Promise.all(['height', 'far', 'shade', 'surface', 'region'].map((n) => read(`${n}.land`)));
    return new LandMap(decodeHeights(new Uint16Array(h)), decodeHeights(new Uint16Array(f)), decodeHeights(new Uint16Array(sh)), new Uint8Array(su), new Uint8Array(re));
  }

  /** Bare terrain height; negative on the sea bed. */
  height(x: number, z: number): number {
    const u = (x - NEAR.x) / NEAR.cell, v = (z - NEAR.z) / NEAR.cell, last = NEAR.size - 1;
    if (u < 0 || v < 0 || u >= last || v >= last) return sample(this.far, FAR.size, (x - FAR.x) / FAR.cell, (z - FAR.z) / FAR.cell);
    return sample(this.heights, NEAR.size, u, v);
  }

  /** Steepness, 0 flat to 1 vertical. */
  slope(x: number, z: number, reach = 3): number {
    const a = (this.height(x + reach, z) - this.height(x - reach, z)) / (2 * reach), b = (this.height(x, z + reach) - this.height(x, z - reach)) / (2 * reach);
    return 1 - 1 / Math.sqrt(1 + a * a + b * b);
  }

  /** Baked mask 0..1: 0 coast, 1 tree, 2 summit, 3 crimson. */
  mask(x: number, z: number, channel: number): number {
    const i = Math.min(255, Math.max(0, Math.floor((x - NEAR.x) / 16))), j = Math.min(255, Math.max(0, Math.floor((z - NEAR.z) / 16)));
    return this.region[(j * 256 + i) * 4 + channel] / 255;
  }
}

function sample(data: Float32Array, size: number, u: number, v: number): number {
  const last = size - 1.001, x = u < 0 ? 0 : u > last ? last : u, y = v < 0 ? 0 : v > last ? last : v;
  const i = x | 0, j = y | 0, s = x - i, t = y - j, o = j * size + i;
  return (data[o] * (1 - s) + data[o + 1] * s) * (1 - t) + (data[o + size] * (1 - s) + data[o + size + 1] * s) * t;
}
