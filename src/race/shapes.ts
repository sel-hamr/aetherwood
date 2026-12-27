import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import type { Shapes } from './loose';

/** Pieces a lantern breaks into: so many round the middle, in so many storeys. */
const ROUND = 4, STOREYS = 2;
export const PIECES = ROUND * STOREYS;

type Source = Pick<BufferGeometry, 'attributes' | 'index'>;
const triangles = (g: Source) => (g.index ? g.index.count : g.attributes.position.count) / 3;
const corner = (g: Source, i: number) => (g.index ? g.index.getX(i) : i);
const middle = new Vector3(), v = new Vector3();

/** Which piece a triangle goes to. */
function pieceOf(g: Source, t: number, low: number, high: number): number {
  middle.set(0, 0, 0);
  for (let k = 0; k < 3; k++) middle.add(v.fromBufferAttribute(g.attributes.position as BufferAttribute, corner(g, t * 3 + k)));
  middle.multiplyScalar(1 / 3);
  const around = Math.floor(((Math.atan2(middle.z, middle.x) / (Math.PI * 2) + 1) % 1) * ROUND) % ROUND;
  return around + ROUND * Math.min(STOREYS - 1, Math.floor(((middle.y - low) / (high - low)) * STOREYS));
}

/** The convex hull and place of every piece of a lantern that is made of these meshes. */
export function lanternPieces(meshes: Source[]): Shapes['lanterns'][number] {
  const [low, high] = extent(meshes), points: number[][] = Array.from({ length: PIECES }, () => []);
  for (const g of meshes) for (let t = 0; t < triangles(g); t++) {
    const list = points[pieceOf(g, t, low, high)];
    for (let k = 0; k < 3; k++) { v.fromBufferAttribute(g.attributes.position as BufferAttribute, corner(g, t * 3 + k)); list.push(v.x, v.y, v.z); }
  }
  return points.map((p) => {
    const at = new Vector3(), n = p.length / 3;
    for (let i = 0; i < p.length; i += 3) at.add(v.set(p[i], p[i + 1], p[i + 2]));
    at.multiplyScalar(1 / Math.max(1, n));
    return { hull: Float32Array.from(p, (x, i) => x - at.getComponent(i % 3)), at };
  });
}

/** One mesh of a lantern cut into the same pieces, for drawing; null where a piece has nothing of this mesh. */
export function cutLantern(mesh: BufferGeometry, meshes: BufferGeometry[], places: Vector3[]): (BufferGeometry | null)[] {
  const [low, high] = extent(meshes), chosen: number[][] = Array.from({ length: PIECES }, () => []);
  for (let t = 0; t < triangles(mesh); t++) { const list = chosen[pieceOf(mesh, t, low, high)]; for (let k = 0; k < 3; k++) list.push(corner(mesh, t * 3 + k)); }
  return chosen.map((list, piece) => {
    if (!list.length) return null;
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(mesh.attributes)) {
      const out = new Float32Array(list.length * a.itemSize);
      list.forEach((from, i) => { for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(from, k); });
      g.setAttribute(name, new BufferAttribute(out, a.itemSize));
    }
    g.setIndex(list.map((_, i) => i));
    return g.translate(-places[piece].x, -places[piece].y, -places[piece].z);
  });
}

function extent(meshes: Source[]): [number, number] {
  let low = Infinity, high = -Infinity;
  for (const g of meshes) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { low = Math.min(low, p.getY(i)); high = Math.max(high, p.getY(i)); } }
  return [low, high];
}

/** Points for a convex hull: every place that a coarse mesh uses, once. */
export function cloud(meshes: Source[]): Float32Array {
  const seen = new Map<string, number[]>();
  for (const g of meshes) for (let i = 0; i < triangles(g) * 3; i++) { v.fromBufferAttribute(g.attributes.position as BufferAttribute, corner(g, i)); seen.set(`${v.x.toFixed(2)},${v.y.toFixed(2)},${v.z.toFixed(2)}`, [v.x, v.y, v.z]); }
  return Float32Array.from([...seen.values()].flat());
}
