// Flies the whole route and checks the collision world: npx tsx tools/world-clearance.ts
import { existsSync, readFileSync } from 'node:fs';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { Vector3 } from 'three';
import { Course } from '../src/shared/course';
import { Catalog } from '../src/world/catalog';
import { createLayout } from '../src/world/layout';
import { LandMap } from '../src/world/map';
import { serpentLinks } from '../src/world/serpent';
import { WorldSolids } from '../src/world/solids';

const index = existsSync('public/models/index.json') ? JSON.parse(readFileSync('public/models/index.json', 'utf8')) : {};
const course = new Course(), catalog = new Catalog(index);
const map = await LandMap.load(async (n) => { const b = readFileSync(`public/world/${n}`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
const t0 = performance.now(), layout = createLayout(course, map, catalog), t1 = performance.now(), solids = new WorldSolids(map, layout.placements, catalog);
console.log(`layout ${(t1 - t0).toFixed(0)} ms, ${layout.placements.length} objects, ${solids.count} solids in ${(performance.now() - t1).toFixed(0)} ms, ${layout.falls.length} sand falls`);
const tally = new Map<string, number>(); for (const p of layout.placements) tally.set(p.model, (tally.get(p.model) ?? 0) + 1);
console.log([...tally].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', '));

let failed = 0;
const complain = (s: string) => { failed++; if (failed < 40) console.log('FAIL', s); };
const moments = [0, 7, 31, 64, 120, 311], tightest = course.regions.map(() => ({ distance: Infinity, owner: '', at: 0 })), lowest = course.regions.map(() => Infinity);
let hazards = '';
for (let along = 0; along < course.length; along += 2) {
  const f = course.frame(along), r = course.regions.indexOf(course.regionAt(along)), p = f.position;
  lowest[r] = Math.min(lowest[r], p.y - solids.ground(p.x, p.z));
  for (const t of moments) {
    solids.clock = t; const n = solids.nearest(p.x, p.y, p.z, 90);
    if (n.distance < tightest[r].distance) tightest[r] = { distance: n.distance, owner: n.owner, at: along };
    if (n.distance < course.clearance) { if (n.owner === 'pale_tree' || n.owner === 'pillar_arch') { if (!hazards.includes(`${n.owner}@${Math.round(along / 60)}`)) hazards += ` ${n.owner}@${Math.round(along / 60)}:${n.distance.toFixed(0)}m`; } else complain(`${n.owner} ${n.distance.toFixed(1)} m from the route at ${along}`); }
  }
}
course.regions.forEach((r, i) => console.log(`${r.name.padEnd(18)} nearest ${tightest[i].distance.toFixed(1)} m (${tightest[i].owner} at ${tightest[i].at}), ground ${lowest[i].toFixed(1)} m below`));
if (hazards) console.log('deliberate hazards inside the clearance:', hazards);
// Rings: a rider-sized ball anywhere in the opening must be free, 60 m before to 60 m after.
const contact = { point: new Vector3(), normal: new Vector3(), depth: 0 }, p = new Vector3(), centre = new Vector3();
for (const ring of course.rings) for (let d = -60; d <= 60; d += 6) for (let a = 0; a < 12; a++) for (const share of [0, 0.5, 1]) {
  const s = share * (ring.radius - 2); p.copy(ring.position).addScaledVector(ring.forward, d).addScaledVector(ring.right, Math.cos(a * 0.5236) * s).addScaledVector(ring.up, Math.sin(a * 0.5236) * s);
  if (Math.abs(d) > 30 && share === 1) continue; // the route bends away here
  if (solids.touch(p, 1.4, contact) && p.y > 1.4) complain(`ring ${ring.index} blocked ${d} m along, share ${share}`);
}
// The serpent keeps its distance all the way round its loop.
const links = new Float32Array(4 * 40); let near = Infinity;
for (let t = 0; t < 400; t += 0.7) { serpentLinks(layout.serpent, t, 150, links); for (let i = 0; i < 40; i++) { centre.set(links[i * 4], links[i * 4 + 1], links[i * 4 + 2]); near = Math.min(near, course.dots.reduce((m, q) => Math.min(m, q.distanceTo(centre)), Infinity) - links[i * 4 + 3]); } }
console.log(`serpent never closer than ${near.toFixed(1)} m`); if (near < course.clearance) complain('serpent too close');
// touch and cast must agree: walk to where cast stops, a small ball there must touch.
let casts = 0, misses = 0; const from = new Vector3(), dir = new Vector3();
for (let i = 0; i < 20000; i++) {
  const f = course.frame((i * 137.31) % course.length); from.copy(f.position); dir.set(Math.sin(i * 1.7), Math.sin(i * 0.9) * 0.6, Math.cos(i * 1.7)).normalize();
  const d = solids.cast(from, dir, 400); if (d >= 400) continue; casts++;
  if (!solids.touch(p.copy(from).addScaledVector(dir, d), 0.6, contact)) misses++;
}
console.log(`cast and touch disagree on ${misses} of ${casts} hits`); if (misses > casts * 0.002) complain('cast and touch disagree');
const timed = (name: string, n: number, run: (i: number) => void) => { for (let i = 0; i < 20000; i++) run(i); const a = performance.now(); for (let i = 0; i < n; i++) run(i); console.log(`${name} ${(((performance.now() - a) / n) * 1000).toFixed(2)} us`); };
timed('touch', 300000, (i) => { const d = course.dots[i % course.dots.length]; p.set(d.x + (i % 90) - 45, d.y, d.z + (i % 70) - 35); solids.touch(p, 1.5, contact); });
timed('cast 200 m', 100000, (i) => { const d = course.dots[i % course.dots.length]; dir.set(Math.sin(i), -0.1, Math.cos(i)).normalize(); solids.cast(d, dir, 200); });
// Garbage: nothing from touch and ground. cast may box its return value (12 to 16 bytes), nothing more.
setFlagsFromString('--expose_gc'); const collect = runInNewContext('gc') as () => void;
const litter = (name: string, limit: number, run: (i: number) => void) => {
  let bytes = 0; for (let round = 0; round < 4; round++) { collect(); const a = process.memoryUsage().heapUsed; for (let i = 0; i < 300000; i++) run(i); bytes = (process.memoryUsage().heapUsed - a) / 300000; }
  console.log(`${name} leaves ${bytes.toFixed(2)} bytes per call`); if (bytes > limit) complain(`${name} allocates`);
};
litter('touch', 0.5, (i) => { solids.touch(course.dots[i % course.dots.length], 30, contact); });
litter('ground', 0.5, (i) => { const d = course.dots[i % course.dots.length]; solids.ground(d.x, d.z); });
litter('cast', 16, (i) => { solids.cast(course.dots[i % course.dots.length], dir, 200); });
console.log(failed ? `${failed} FAILURES` : 'ALL CLEAR'); process.exitCode = failed ? 1 : 0;
