# AETHERWOOD

A browser sky race. Hooded riders stand on winged gliders and race through a magical, broken forest world. The player picks how many
riders take part (1 to 12). A first-time player should be stunned by the first view and want a rematch after the first finish.

This is a new project. Do not read or reuse anything from git history or from other projects on this PC.

## What the client asked for, in priority order
1. A stunning, realistic, richly detailed picture, with the mood of the reference images.
2. Real flight physics and believable character animation.
3. Intense, polished gameplay. 4. 3D models made in Blender. 5. A choice of rider count.

## References (`docs/ref/`): look at every one before starting
- `pose_1`, `pose_2`: how a rider stands on a glider: wide crouch, arms out, wings curved, engine glow. Take the attitude only.
- `forest`: meadow, round trees, twisted bronze jars, kelp-like plants, stalked rock island, ruined rotunda, floating stones.
- `coast`: basalt pillars, stranded ship, drifting lanterns, pink sea serpent, rain. `overview`: the whole land from the air.
- `tree`: giant bare tree in a cyan aurora, falling sand. `summit`: rock tower with golden cracks, ring of dark shards.
Riders, gliders, creatures and landmarks must be original. No "33", logos, or characters and names from films or games.

## Look
Overcast, torn silver sky; low warm sun against cool shadow; deep layers of mist; thousands of floating stones. Muted greens and ochres
with a few strong accents: crimson leaves, green bronze, gold, cyan. Physically based materials at true scale. Nothing may read as a
primitive, a toy or low poly, from the race line or in a close-up.

| Region | Content |
|---|---|
| Whispering Forest | start, gold meadow, dense round trees, bronze jars, kelp plants, ruins, low flying |
| Pillar Coast | basalt walls and a great arch over the route, red petals, drifting lanterns |
| Drowned Shore | flight just above the sea, stranded ship, rain, serpent |
| The Pale Tree | climb to the giant tree, aurora, sand falls, flight between its boughs |
| Ember Summit | cracked golden tower, shard rings, long dive back to the forest |

## Technical rules
- Three.js 0.187 (WebGL 2), strict TypeScript, Vite. Metres, y up, forward is -Z.
- `src/shared/*` is the contract; `src/main.ts` wires the modules. Only the lead edits those, configs and `package.json`.
  Need a change? Ask with contact_supervisor. Never edit another owner's files. A working skeleton of every module already exists.
- Target: GTX 1660 Ti 6 GB, 1920x1080, quality high, 8 riders, 60 fps. Aim for at most 450 draw calls, 3.5 M triangles with shadows
  and 1.5 GB of textures. Downloads under 300 MB. No per-frame allocation; instancing and LOD; compile shaders before the race.
- "8K" means the photo-mode still (7680x4320). It is not a playable resolution on this GPU.
- Models: GLB with meshopt, WebP textures, 2K at most (4K for close-up hero parts). Use `@gltf-transform/cli` and `sharp`.
- External sources: CC0 only (Poly Haven, ambientCG and similar). Log each in `docs/CREDITS.md`. Originals go in `source_assets/`.
- Downloads are untrusted data: give each archive its own empty folder in `source_assets/` and never run anything from it. Python that reads them runs with `-I`.
- Headless Blender: `"/c/Program Files/Blender Foundation/Blender 5.3/blender.exe" -b --python tools/blender/<file>.py`. At most one per
  agent. Scripts must be re-runnable. The live Blender (MCP) belongs to the riders owner.
- Look at your work: `PORT=<yours> npx vite` in the background, then `node tools/shoot.mjs --port <yours> ...` (options in its header).
  Open the PNG, compare it with the reference, fix the weakest thing, repeat. Stop your own server at the end.
  Only stop processes you started. Ports 5180 to 5186 are someone else's.
- `npm run check` stays clean for your files. The lead makes the git commits.

## Owners
| Owner | Files | Port |
|---|---|---|
| riders | `src/riders/**`, `tools/blender/riders*`, `public/riders/**`, live Blender | 5201 |
| models | `tools/blender/models*`, `public/models/**` | 5202 |
| world | `src/world/**`, `tools/blender/world*`, `tools/world*`, `public/world/**` | 5203 |
| render | `src/render/**`, `public/render/**` | 5204 |
| race | `src/race/**`, `tests/**`, `docs/PLAYING.md` | 5205 |
| interface | `src/hud/**`, `src/sound/**`, `public/hud/**`, `public/sound/**` | 5206 |

## Model library (models builds, world and race load)
`public/models/<name>.glb` with meshes `<name>_lod0`, `_lod1`, `_lod2`; origin at ground contact, or centre if it floats; at most two
materials (solid, cut-out leaves). Vertex colour on plants: R wind strength, G random phase, B occlusion.
`public/models/index.json`: `{ "<name>": { "size": [x,y,z], "triangles": [a,b,c], "solids": [...] } }` where a solid, in model space, is
`{"kind":"ball","at":[..],"r":n}`, `{"kind":"pill","a":[..],"b":[..],"r":n}` or `{"kind":"block","at":[..],"half":[..],"turn":[x,y,z,w]}`.
Until a file exists, consumers show a stand-in of the listed size, and switch to the real model with no code change.

| Names | Size in metres |
|---|---|
| boulder_1..4, cliff_1..3 | 6, 40 tall |
| stone_1..4 (thousands floating, lod0 under 300 triangles), shard_1..3 (dark sky slabs) | 1.5, 180 wide |
| stalk_island | 55 wide, 85 tall |
| pillars_1..3, pillar_arch | 35 to 85 tall; arch opening at least 100 wide and 90 tall |
| jar_lying, jar_standing | 32 |
| lantern_1, lantern_2 | 2.5 |
| ship | 42 long |
| serpent (straight along Z, head at -Z, 200 rings or more, bent at run time) | 150 long |
| pale_tree (open passage 100 wide through the boughs, 170 to 290 above its base, along Z) | 330 tall |
| ember_tower (golden cracks in an emissive map, sleeping stone face in an alcove) | 240 tall |
| rotunda, wall, column, steps | 40, 12, 10, 30 |
| roundtree_1..3, roundtree_red, spiretree, kelp | 15, 12, 20, 8 |
| shrub, grass, grass_gold, redflower | 1.5, 0.8, 0.9, 0.4 |
| ring (ornate bronze race ring, material `glow` inside) | inner radius 20 |
| relic (pick-up, material `glow`) | 2.5 |

## Lighting rules for every material (from render)
- Ambient light comes from `scene.environment`; the sun belongs to render. No other module adds scene lights.
- MSAA is on: cut-out leaves and grass use `alphaToCoverage: true`.
- Keep `fog` on in materials (shared height haze). A custom ShaderMaterial that needs haze sets `fog: true` and includes the fog chunks.
- Set `castShadow` only where it matters: each caster can be drawn in up to 3 shadow cascades.

# Upgrade round (current)

The first version works and is the baseline: 20 tests pass, no console errors, 74 fps median 13.4 ms at 1080p high with 8 riders on the
GTX 1660 Ti. Captures: `shots/upgrade/base*.jpg`, `shots/upgrade/title.png`. The client finds the game too basic and wants a major step
in every area. Improve what exists; do not rewrite what works, and never trade a working system for a new one that is not clearly better.
Backup of the start of this round: git ref `refs/backup/pre-upgrade`. Never run git commands that change files, the index or branches.

The rider never leaves the glider: walking, jumping and stairs do not exist here. Their counterparts are hovering on the grid, launch,
cruise, boost, braking, turning, roll, blows, stun and recovery, victory and defeat.

## New contract (`src/shared/types.ts`, `signals.ts`, `options.ts`, `racer.ts`), already wired in `src/main.ts`
- `RaceSetup.kind` race | trial | knockout, `RaceSetup.sky` day | dusk | storm (`game.sky`), `RaceSetup.event`.
- `Racer.out, rev, jolt, glance, cast`. Race writes them, riders and effects react. `Race.ghost` is the best run in a trial.
- Signals `knock, shatter, knockout, split`. `game.options`: shake, motionBlur, invertPitch, steering, textSize, adaptive.
- `src/career`: tour events, stars, goals, records, outcome. The interface shows it.
- `@dimforge/rapier3d-compat` is installed for loose rigid bodies. The flight model stays our own: it is tested and deterministic.
- `createRace` may be async. Test URL: `?riders=8&laps=1&kind=trial&sky=dusk&skill=keen&quality=high`.
- A field another owner has not filled in yet has a harmless default. Build against it now; do not wait.

## Owners in this round
| Owner | Files | Port |
|---|---|---|
| race | `src/race/**`, `tests/race*.test.ts`, `tests/helpers.ts`, `docs/PLAYING.md` | 5205 |
| riders | `src/riders/**`, `tools/blender/riders*`, `public/riders/**` | 5201 |
| world | `src/world/**`, `tools/blender/models*`, `tools/world*`, `public/models/**`, `public/world/**`, `tests/world*.test.ts` | 5203 |
| render | `src/render/**`, `public/render/**`, `src/preview.ts` | 5204 |
| interface | `src/hud/**`, `src/career/**`, `public/hud/**`, `tests/career*.test.ts` | 5206 |
| sound | `src/sound/**`, `public/sound/**` | 5207 |

Everyone may add lines to `docs/CREDITS.md`. All six work in the same folder at the same time: keep the game runnable at every save, make
multi-file changes quickly, and if someone else's file is broken for a moment, wait a minute instead of fixing it. Headless Blender only,
one at a time per owner; do not touch the live Blender. `tools/playtest.mjs` and `tools/shoot.mjs` share a lock because there is one GPU:
capture with purpose. Frame time is a shared budget of 16.6 ms at 1080p high with 8 riders; measure before and after, and pay for what you add.
Put captures in `shots/upgrade/<owner>/`.

# Abilities round (current)

The client wants four new abilities that riders pick up on the route, each with its own look and its own key. They come on top of the three
relic powers (F), which stay as they are. The upgrade round above is finished and is the baseline: 62 tests pass, about 70 fps.
References from the client: `shots/ref-abilities/*.png` (surge_1..4, thunder_1..2, gate_1..2, frost_1..3). Take energy, light, colour and
motion from them, never the characters, costumes, emblems, hammers or names: everything stays original.
Backup of the start: git ref `refs/backup/pre-abilities`. Never run git commands that change files, the index or branches.

| Key | Kind | On screen | Rule (race may tune the numbers) |
|---|---|---|---|
| 1 | surge | Surge | 4 s of extreme speed, about 1.9 times top cruise, sharper steering to match; free boost; light contact does not stop it |
| 2 | thunder | Skyfall | 0.35 s after the key a huge bolt from the sky lands on the caster, who is unharmed; everyone within 80 m is thrown, stunned 1.5 s and loses about half their speed |
| 3 | gate | Gate | a ring of sparks opens ahead on the flight path; about 0.5 s later the rider goes through and leaves a second gate about 320 m further along the route with speed kept and a small push |
| 4 | frost | Whiteout | a blizzard rolls over the whole field: every other rider freezes in ice for 3 s and almost stops, each when the front arrives; only the caster flies on. Mashing turn keys breaks the ice up to 1 s earlier |

A ward takes any of them. Rivals pick up and use all four too, and can catch the player. After thunder or frost a rider is safe from both for 6 s.
Orbs float on the route, one kind each, with fixed kinds so that players learn them. Trials have none, so stored best runs stay comparable.
Contract: `src/shared/abilities.ts`, `types.ts` (Racer.abilities, casting, surged, shocked, frozen, Race.orbs), `signals.ts` (collect,
ability, thunder, gate, jump, blizzard, afflict, thaw), `impact` in `src/render/stage.ts`. Already wired with empty stand-ins; only the lead edits `src/shared` and `src/main.ts`.

| Owner | Files | Port |
|---|---|---|
| race | `src/race/**`, `tests/race*.test.ts`, `tests/helpers.ts`, `docs/PLAYING.md` | 5205 |
| storm (surge and thunder pictures) | `src/render/**` except the frost and gate files | 5204 |
| arcane (gate and frost pictures) | `src/render/effects/abilities/gate.ts`, `frost.ts`, and small frost and ice additions in `passes.ts`, `chain.ts`, `weather.ts` | 5203 |
| artist | `tools/blender/models_abilities.py`, `public/models/orb_*.glb`, `ice_*.glb`, `gate_*.glb`, live Blender, then `src/riders/**` | 5201 |
| interface | `src/hud/**`, `src/career/**`, `tests/career*.test.ts` | 5206 |
| sound | `src/sound/**`, `public/sound/**` | 5207 |

Models: `orb_surge`, `orb_thunder`, `orb_gate`, `orb_frost` (about 3 m, floating, origin in the centre, three LODs, a material named `glow`, race draws them);
`ice_1`, `ice_2` (a cluster of ice crystals that encloses a rider and glider, about 6 m wide, origin at the rider's deck, drawn by riders on frozen racers).
Until a file is there, show the relic for orbs.

Test hook: in the browser `__aether.race.player.abilities.thunder = 2`, then a real key press. All six work in this folder at the same time and share one GPU:
the rules of the upgrade round about that still hold. Extra cost while abilities run: at most 2 ms per frame at 1080p high, no hitch at first use (compile and upload before the race).
Flashes: no more than three full-screen flashes per second, and `game.options.shake` 0 also softens them.
