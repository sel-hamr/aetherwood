# SKYRIFT: design and contract

Sky race in the browser. 1 to 12 hooded pilots stand on winged gliders and race a 9.6 km loop through a shattered, painterly
world. The player must say "wow" in the first ten seconds and want another race after the first one.
References are in `docs/ref/*.png`. **Look at them before you start, and compare your screenshots with them as you go.**
They set mood, lighting and quality. Make original designs: no "33", no logos, no copied characters or names from films or games.

## Art direction
- Overcast silver-grey sky torn open in places; huge dark slabs and thousands of rocks hang in the air. Low warm sun
  (`ctx.shared.uSunDir`) against cool teal shadows. Thick layered mist in valleys. Desaturated greens and ochres, with strong local
  accents: crimson foliage, oxidised bronze, gold light, cyan aurora. Filmic contrast; highlights never clip to flat white.
- Realistic PBR materials and correct scale. Nothing may look like a primitive, a toy or low poly.
- Biomes in race order (names, extents in `data/track.json`, `ctx.track.biomes`):
  1. **Drowned Terraces**: start line. Ruined stone terraces and broken rotunda over a misty meadow. Gold grass.
  2. **Umbrella Forest**: dense round-canopy trees, giant twisted fluted bronze amphorae with verdigris, teal kelp plants. Fly low between them.
  3. **Basalt Cathedral**: walls and arches of hexagonal basalt columns, wet black stone, red petals, drifting street lanterns.
  4. **Wreck Coast**: skim the sea, wooden shipwreck on black rock, rain, serpent crossing the track.
  5. **Spiral Horn**: 380 m twisted horn-shaped spire, climb around it.
  6. **Lumen Tree**: colossal bare tree in cyan-white aurora cloud, falls of pale sand. The route passes through its branches.
  7. **Gilded Monolith**: monolith split by veins of gold light, carved sleeping face in an arch at its base, debris in radial rings. Big dive back to start.

## Technical ground rules
- Three.js r187, WebGL2, TypeScript strict, Vite. Metres, Y up. Glider forward is -Z. Blender is Z up: three (x,y,z) = Blender (x,-z,y); glTF export does it.
- The contract is `src/core/*`. Only the lead edits `src/core`, `src/main.ts`, `data/track.json`, `index.html`, `package.json`, configs.
  Need a change there? Use contact_supervisor. Everything else has one owner (below); do not edit another owner's files.
- Stubs exist for every module, so the game always runs. `npm run check` must stay clean in your files.
- Target PC: GTX 1660 Ti 6 GB, Ryzen 5800X, 16 GB RAM. **1080p, quality high, 8 racers: 60 fps or better.**
  Whole-frame budget: 400 draw calls, 3.5 M triangles including shadows, 1.5 GB GPU textures. Total `public/assets` below 300 MB.
  No allocation in per-frame code. Instancing and LOD everywhere. Compile shaders up front, so nothing hitches mid-race.
- Quality levels: low, medium, high, ultra. Realtime 8K is not possible on this GPU; 8K is the photo-mode still.
- Models: GLB with meshopt, textures KTX2 or WebP (max 2k; hero assets may use 4k on ultra). `@gltf-transform/cli` is installed.
- Free sources: Poly Haven API (`https://api.polyhaven.com/assets?type=textures`, `/files/<id>`; CC0) and ambientCG (CC0). Use Node fetch
  or `curl --ssl-no-revoke`, always with a User-Agent. Keep originals in `assets_src/`. Record every external asset in `docs/CREDITS.md`
  (append a line: name, URL, licence). CC0 only. Human base meshes (CC0): `assets_src/human/`.
- Headless Blender: `"/c/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/<x>.py`. Keep scripts re-runnable.
  RAM is shared by six agents: one headless Blender at a time each, close it when done, no Cycles GPU bakes above 2k.
- See your work: `PORT=<yours> npx vite` in the background, then `node tools/shot.mjs --port <yours> --query "auto=1&racers=8" --out shots/<you>/x.png`.
  Read its header for options. It runs on the real GPU, one at a time behind a lock, and prints errors, fps, draw calls. `window.__sky` has
  `freeCam([x,y,z],[tx,ty,tz])`, `trackCam(s,back,up)`, `frozen`, `ctx`, `game`, `world`, `render`. Then read the PNG and judge it critically.
  Never kill processes you did not start (no `taskkill /IM node.exe`). Stop your own server at the end.
- Do not commit to git; the lead does.

## Ownership
| Owner | Files | Port |
|---|---|---|
| hero | `src/entities/**`, `tools/blender/hero*`, `public/assets/rider/**`, live Blender | 5181 |
| props | `tools/blender/props*`, `public/assets/world/**` | 5182 |
| terrain | `src/world/**`, `tools/blender/terrain*`, `tools/world*`, `public/assets/terrain/**`, `public/assets/layout*` | 5183 |
| render | `src/render/**`, `public/assets/fx/**` | 5184 |
| game | `src/game/**`, `tests/**`, `docs/GAMEPLAY.md` | 5185 |
| ui | `src/ui/**`, `src/audio/**`, `public/assets/ui/**`, `public/assets/audio/**` | 5186 |

## World model contract (props produces, terrain and game consume)
`public/assets/world/<name>.glb`: origin at ground contact (floating things: centre), nodes `<name>_LOD0`, `_LOD1`, `_LOD2` (LOD2 below 3% of LOD0
for large counts). Each LOD is one mesh with at most 2 primitives (opaque; alpha-tested foliage). Share texture sets between models.
Foliage: vertex colour R = wind weight, G = random phase, B = baked AO.
`public/assets/world/manifest.json`: `{ "<name>": { "size":[x,y,z], "lods":[tris,tris,tris], "colliders":[...] } }`, colliders in model space, three axes:
`{type:"sphere",c,r}`, `{type:"capsule",a,b,r}`, `{type:"box",c,half,quat}`.
Until a model exists, consumers use a placeholder of the nominal size and must pick up the real file without a code change.

| name | nominal size (m) | note |
|---|---|---|
| rock_a..rock_e | 10 | cliffs, boulders, floating rocks |
| debris_a..debris_c | 2 | hundreds to thousands instanced, LOD0 below 300 tris |
| slab_a..slab_c | 220 wide | giant dark sky slabs |
| island_a, island_b | 60 wide, 90 tall | mushroom-shaped floating or stalked rock islands |
| basalt_a..basalt_c | 40, 60, 90 tall | hexagonal column clusters |
| basalt_arch | 150 wide, opening at least 100 wide x 90 tall | the route passes under |
| amphora_a, amphora_b | 38 long | twisted fluted bronze, one lying, one standing |
| lantern_a, lantern_b | 2.5 | ornate street lantern head and baluster lamp |
| shipwreck | 45 long | broken masts, torn teal sail |
| horn_tower | 380 tall | spiral |
| lumen_tree | 360 tall, 420 canopy | bare branches; clear 110 m wide passage at 210..320 m height through the middle, along model Z |
| monolith | 260 tall | gold emissive crack veins (emissive map), sleeping face in arch |
| rotunda | 45 wide, 60 tall | broken two-storey colonnade |
| ruin_wall, ruin_column, terrace | 14, 12, 40 | stone ruin kit |
| tree_a..tree_c | 16 | round umbrella canopy: real leaf cards on real branches |
| tree_red | 12 | crimson variant |
| spire_tree | 22 | cypress-like, narrow |
| kelp | 9 | teal translucent |
| bush, grass_clump, grass_gold, flower_red | 2, 0.9, 1.0, 0.5 | few tris, thousands instanced |
| gate | inner radius 24 | race gate: art-nouveau bronze ring in floating pieces, emissive inlay in its own material named `glow` |
| pickup | 3 | floating faceted relic, material `glow` |
| serpent | 160 long, straight along Z, head at -Z | at least 200 rings, iridescent hide, pink mane; bent at runtime |
