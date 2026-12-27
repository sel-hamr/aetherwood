import { Frustum, Matrix4, Mesh, Vector3 } from 'three';
import type { Game, Quality, World } from '../shared/types';
import { Catalog, isTree } from './catalog';
import { Climate } from './climate';
import { Flocks } from './flocks';
import { createLandUniforms, extend, loadPaint } from './ground';
import { createLayout } from './layout';
import { Leaves } from './leaves';
import { Library } from './library';
import { LandMap } from './map';
import { Meadow } from './meadow';
import { createSand } from './sand';
import { Scatter } from './scatter';
import { Sea } from './sea';
import { Serpent, SERPENT_GLSL } from './serpent';
import { WorldSolids } from './solids';
import { Terrain } from './terrain';

export async function createWorld(game: Game): Promise<World> {
  const paint = loadPaint(), [index, map] = await Promise.all([
    fetch('/models/index.json').then((r) => (r.ok && r.headers.get('content-type')?.includes('json') ? r.json() : {})),
    LandMap.load(async (name) => {
      const data = await (await fetch(`/world/${name}`)).arrayBuffer();
      if (!data.byteLength) throw new Error(`/world/${name} arrived empty; a download manager may have taken it`);
      return data;
    }),
  ]);
  const catalog = new Catalog(index), library = new Library(catalog);
  for (const name of [...Catalog.placed(index), 'serpent']) void library.levels(name).catch(() => {}); // on their way while the land is laid out; who needs one reports its error
  const layout = createLayout(game.course, map, catalog), solids = new WorldSolids(map, layout.placements, catalog);
  const climate = new Climate(game), land = createLandUniforms(map, await paint, { trees: layout.placements.filter((p) => isTree(p.model)), trails: layout.trails, lamps: layout.lamps }, { uTime: game.uniforms.time, uWind: game.uniforms.wind, uMood: climate.mood, uBlown: climate.blown });
  const terrain = new Terrain(map, land), sea = new Sea(land), serpent = new Serpent(layout.serpent, land, sea.splash), flocks = new Flocks(game.course, map, land), leaves = new Leaves(land);
  const [scatter, body, meadow] = await Promise.all([Scatter.build(layout.placements, library, catalog, land, game.renderer), library.levels('serpent'), Meadow.build(library, map, land)]);
  serpent.wear(body[1].map(({ geometry, material }) => {
    extend(material, 'world-serpent', { ...land, uSpine: { value: serpent.spine } }, (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SERPENT_GLSL}`)
        .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvec3 bent = position; spine(bent, objectNormal);')
        .replace('#include <begin_vertex>', 'vec3 transformed = bent; vAlong = position.z;').replace('#include <common>', '#include <common>\nvarying float vAlong;');
      // light runs down the body in slow waves, faint by day
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAlong;').replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float wave = 0.5 + 0.5 * sin(vAlong * 0.16 - uTime * 2.3); wave *= wave * wave; totalEmissiveRadiance += diffuseColor.rgb * vec3(1.5, 0.75, 1.35) * wave * (0.35 + 3.2 * uMood.w * uMood.w);`);
    });
    return new Mesh(geometry, material);
  }));
  solids.chain = serpent.chain;
  game.scene.add(terrain.mesh, sea.mesh, scatter.root, serpent.root, meadow.root, flocks.mesh, leaves.mesh, createSand(layout.falls, land));

  const frustum = new Frustum(), view = new Matrix4(), eye = new Vector3();
  let cold = 20; // frames; the widest shadow map is not drawn in every one
  const setQuality = (q: Quality) => { terrain.setReach({ low: 110, medium: 150, high: 190, ultra: 300 }[q]); meadow.setQuality(q); scatter.setQuality(q); leaves.setQuality(q); };
  setQuality(game.quality);
  return {
    solids, setQuality,
    update(g) {
      g.camera.updateMatrixWorld(); g.camera.getWorldPosition(eye); land.uEye.value.copy(eye);
      frustum.setFromProjectionMatrix(view.multiplyMatrices(g.camera.projectionMatrix, g.camera.matrixWorldInverse));
      solids.clock = g.clock; climate.update(g);
      terrain.update(eye, frustum); if (g === game) scatter.update(eye, frustum); else scatter.look(eye, frustum); meadow.update(eye, frustum); sea.update(eye); serpent.update(g.clock); flocks.update(eye, g.clock, g.dt);
      if (g !== game) return; // a look from another place: the race sees nothing of it once it is updated again
      if (cold > 0) { cold--; scatter.warm(); meadow.warm(); } else scatter.warming = false;
    },
  };
}
