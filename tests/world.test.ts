import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { Catalog } from '../src/world/catalog';
import { createLayout } from '../src/world/layout';
import { LandMap } from '../src/world/map';
import { serpentLinks } from '../src/world/serpent';
import { WorldSolids } from '../src/world/solids';
import { course } from './helpers';

const read = async (path: string) => { const b = await readFile(new URL(`../public/${path}`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const index = JSON.parse(new TextDecoder().decode(await read('models/index.json'))), catalog = new Catalog(index);
const map = await LandMap.load((name) => read(`world/${name}`)), layout = createLayout(course, map, catalog), solids = new WorldSolids(map, layout.placements, catalog);
/** These two span the route on purpose. */
const SPANS = new Set(['pale_tree', 'pillar_arch']);

test('the land is the same every time', () => {
  const again = createLayout(course, map, catalog);
  assert.equal(again.placements.length, layout.placements.length);
  for (let i = 0; i < layout.placements.length; i += 997) assert.deepEqual(again.placements[i], layout.placements[i]);
});

test('every placed model is delivered, with its textures', async () => {
  for (const name of new Set(layout.placements.map((p) => p.model))) {
    assert.ok(catalog.entry(name).ready, `${name} is a stand-in`);
    const glb = Buffer.from(await read(`models/${name}.glb`)), json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString());
    for (const image of json.images ?? []) assert.ok(existsSync(new URL(`../public/models/${image.uri}`, import.meta.url)), `${name}: ${image.uri}`);
  }
});

test('nothing solid comes nearer to the route than its clearance, whatever the time', () => {
  for (const time of [0, 13, 97, 260]) {
    solids.clock = time;
    for (let along = 0; along < course.length; along += 4) {
      const p = course.frame(along).position, near = solids.nearest(p.x, p.y, p.z, 60);
      assert.ok(near.distance >= course.clearance || SPANS.has(near.owner), `${near.owner} ${near.distance.toFixed(1)} m from the route at ${along}`);
    }
  }
});

test('big ruins are solid: a ray from the route to their middle is stopped', () => {
  const from = new Vector3(), to = new Vector3(), seen = new Set<string>();
  for (const p of layout.placements) {
    if (!['keeper', 'watchtower', 'terrace', 'keeper_head'].includes(p.model)) continue;
    const size = catalog.entry(p.model).size; to.set(p.x, p.y + size[1] * 0.35 * p.scale, p.z); from.copy(course.frame(course.nearest(to)).position);
    const far = from.distanceTo(to); assert.ok(solids.cast(from, to.sub(from).normalize(), far + 1) <= far, `${p.model} lets riders through`); seen.add(p.model);
  }
  assert.equal(seen.size, 4);
});

test('the serpent leaves the sea, dives again and keeps away from the route', () => {
  const links = new Float32Array(4 * 40), at = new Vector3(); let low = Infinity, high = -Infinity, near = Infinity;
  for (let t = 0; t < 60; t += 1.5) {
    serpentLinks(layout.serpent, t, 150, links);
    for (let i = 0; i < 40; i += 3) { at.fromArray(links, i * 4); low = Math.min(low, at.y); high = Math.max(high, at.y); for (const d of course.dots) near = Math.min(near, d.distanceTo(at) - links[i * 4 + 3]); }
  }
  assert.ok(low < -8 && high > 40, `${low} to ${high}`); assert.ok(near > course.clearance, `${near} m`);
});
