export type SolidShape =
  | { kind: 'ball'; at: number[]; r: number }
  | { kind: 'pill'; a: number[]; b: number[]; r: number }
  | { kind: 'block'; at: number[]; half: number[]; turn?: number[] };
export interface Entry { size: number[]; triangles: number[]; solids: SolidShape[]; ready: boolean }

/** Sizes from the design document, used until models/index.json lists the real model. */
const SIZES: Record<string, [number, number, number]> = {
  boulder_1: [6, 5, 6], boulder_2: [6, 4, 7], boulder_3: [7, 5, 5], boulder_4: [6, 6, 6],
  cliff_1: [34, 40, 22], cliff_2: [40, 40, 24], cliff_3: [28, 40, 22],
  stone_1: [1.5, 1.2, 1.4], stone_2: [1.5, 1.6, 1.2], stone_3: [1.6, 1, 1.3], stone_4: [1.3, 1.5, 1.5],
  shard_1: [180, 40, 90], shard_2: [180, 34, 70], shard_3: [180, 48, 100],
  stalk_island: [55, 85, 55], pillars_1: [36, 35, 26], pillars_2: [40, 60, 28], pillars_3: [44, 85, 30], pillar_arch: [170, 130, 40],
  jar_lying: [32, 15, 15], jar_standing: [15, 32, 15], lantern_1: [1.2, 2.5, 1.2], lantern_2: [1.2, 2.5, 1.2], ship: [14, 34, 42],
  serpent: [9, 9, 150], pale_tree: [300, 330, 240], ember_tower: [90, 240, 80],
  rotunda: [40, 30, 40], wall: [12, 5, 2], column: [2.4, 10, 2.4], steps: [30, 8, 14],
  roundtree_1: [12, 15, 12], roundtree_2: [13, 15, 13], roundtree_3: [11, 15, 11], roundtree_red: [11, 12, 11], spiretree: [6, 20, 6], kelp: [3.5, 8, 3.5],
  oldtree: [27, 24, 24], goldtree: [8, 19, 8], weeptree: [14, 13, 14], pine: [13, 26, 12], deadtree: [8, 15, 8], thicket: [7, 5, 7], log: [10, 3, 4], stump: [5.5, 2.8, 3.7],
  fern: [1.8, 0.6, 1.8], litter: [1.4, 0.1, 1.4], litter_red: [1.4, 0.1, 1.4], daisy: [0.5, 0.5, 0.5], pebbles: [1, 0.2, 1],
  viaduct: [85, 28, 15], watchtower: [17, 34, 15], gate: [30, 31, 13], keeper: [15, 32, 15], keeper_head: [14, 9, 16], paving: [16, 0.9, 15], terrace: [48, 15, 27],
  ribs: [11, 13, 32], flotsam: [11, 3, 9], camp: [10, 5, 11], banner: [4, 15, 1], root_arch: [71, 38, 18], root_coil: [57, 14, 24],
  shrub: [1.7, 1.5, 1.7], grass: [0.9, 0.8, 0.9], grass_gold: [0.9, 0.9, 0.9], redflower: [0.5, 0.4, 0.5],
};
const FLOATS = /^(stone|shard|lantern|serpent)/;
export const isTree = (name: string) => /^(roundtree|spiretree|oldtree|goldtree|weeptree|pine|deadtree)/.test(name);
export const isPlant = (name: string) => isTree(name) || /^(kelp|shrub|grass|redflower|thicket|log|stump|fern|litter|daisy|banner)/.test(name);

/** Rough collision for a model that does not list its own. */
function roughSolids(name: string, [x, y, z]: number[]): SolidShape[] {
  if (/^(kelp|shrub|grass|redflower|serpent|thicket|fern|litter|daisy|pebbles)/.test(name)) return [];
  if (isTree(name)) return [{ kind: 'pill', a: [0, 0, 0], b: [0, y * 0.4, 0], r: 0.5 }, { kind: 'pill', a: [0, y * 0.5, 0], b: [0, y - x * 0.4, 0], r: x * 0.4 }];
  if (/^(stone|lantern)/.test(name)) return [{ kind: 'ball', at: [0, 0, 0], r: (x + y + z) / 6 }];
  if (name === 'pale_tree') return [{ kind: 'pill', a: [0, 0, 0], b: [0, 140, 0], r: 20 }, { kind: 'pill', a: [0, 140, 0], b: [-95, 290, 0], r: 11 }, { kind: 'pill', a: [0, 140, 0], b: [95, 290, 0], r: 11 }];
  if (name === 'pillar_arch') return [{ kind: 'block', at: [-68, y / 2, 0], half: [17, y / 2, z / 2] }, { kind: 'block', at: [68, y / 2, 0], half: [17, y / 2, z / 2] }, { kind: 'block', at: [0, 112, 0], half: [52, 18, z / 2] }];
  if (name === 'stalk_island') return [{ kind: 'pill', a: [0, 0, 0], b: [0, 60, 0], r: 11 }, { kind: 'ball', at: [0, 62, 0], r: 24 }];
  if (name === 'ember_tower') return [{ kind: 'pill', a: [0, 0, 0], b: [0, 90, 0], r: 38 }, { kind: 'pill', a: [0, 90, 0], b: [0, 220, 0], r: 24 }];
  return [{ kind: 'block', at: [0, FLOATS.test(name) ? 0 : y / 2, 0], half: [x * 0.42, y * 0.46, z * 0.42] }];
}

/** Sizes and collision of every model. */
export class Catalog {
  private readonly entries = new Map<string, Entry>();
  constructor(index: Record<string, Partial<Entry>>) {
    for (const name of new Set([...Object.keys(SIZES), ...Object.keys(index)])) {
      const listed = index[name], size = listed?.size ?? SIZES[name];
      if (size) this.entries.set(name, { size, triangles: listed?.triangles ?? [0, 0, 0], solids: listed?.solids ?? roughSolids(name, size), ready: !!listed });
    }
  }
  /** Models that the land is made of; the race loads its own. */
  static placed(index: Record<string, unknown>): string[] { return Object.keys(index).filter((n) => n !== 'ring' && n !== 'relic'); }
  entry(name: string): Entry {
    const e = this.entries.get(name);
    if (!e) throw new Error(`unknown model ${name}`);
    return e;
  }
}
