# Aetherwood

A sky race in the browser. Hooded riders stand on winged gliders and race through a broken, magical forest world, with up to 12 riders,
real flight physics and four abilities that turn a race around.

![Skyfall: a bolt from the storm lands on the rider and strikes the whole field](docs/images/hero.jpg)

Built with [Three.js](https://threejs.org) and strict TypeScript. The models are made in Blender.

## Quick start

You need [Node.js](https://nodejs.org) 22.12 or newer and a browser with WebGL 2.

```bash
git clone https://github.com/sel-hamr/aetherwood.git
cd aetherwood
npm install
npm run dev
```

Open <http://localhost:5200>, then choose **Take your first flight** or **Free race**.

![Title page](docs/images/title.jpg)

## Four abilities

Orbs float on the route, always with the same ability in the same place. You can carry two charges of each kind. Rivals collect and use
them too.

| Key | Ability | What it does |
|:---:|---|---|
| **1** | Surge | Run with the lightning: about 540 km/h for four seconds |
| **2** | Skyfall | Call a giant bolt from the sky. It throws and stuns every rider within 80 m |
| **3** | Gate | Open a ring of sparks and come out about 320 m further along the route |
| **4** | Whiteout | A blizzard rolls over the field and freezes every rider but you for three seconds |

| Surge | Skyfall |
|---|---|
| ![Surge: arcs of amber lightning at 528 km/h](docs/images/surge.jpg) | ![Skyfall: the ground erupts where the bolt lands](docs/images/skyfall.jpg) |
| **Gate** | **Through the gate** |
| ![Gate: a ring of sparks opens ahead](docs/images/gate.jpg) | ![The passage through the gate](docs/images/gate-passage.jpg) |
| **Whiteout** | **A race by day** |
| ![Whiteout: snow covers the land](docs/images/whiteout.jpg) | ![A race through the Whispering Forest](docs/images/race.jpg) |

Frozen? Tap the turn keys to break the ice. A **ward** takes the blow of Skyfall and Whiteout.

## The world

One lap leads through five regions, by day, at dusk or in a storm.

| Whispering Forest | Pillar Coast |
|---|---|
| ![Whispering Forest](docs/images/region-forest.jpg) | ![Pillar Coast](docs/images/region-coast.jpg) |
| **Drowned Shore** | **The Pale Tree** |
| ![Drowned Shore with its sea serpent](docs/images/region-shore.jpg) | ![The Pale Tree](docs/images/region-tree.jpg) |

![Ember Summit](docs/images/region-ember.jpg)

## Ways to race

- **Race**: first over the line.
- **Time trial**: alone against the clock and the ghost of your best run.
- **Knockout**: the last rider drops out at intervals until one is left.
- **Tour**: events with goals and stars. Progress is stored in your browser.

There is also a photo mode that saves stills up to 7680 x 4320.

## Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Turn | A / D or left / right | Left stick |
| Climb, dive | W / S or up / down | Left stick |
| Boost | Space | A or right trigger |
| Air brake | Shift | B or left trigger |
| Barrel roll | Q / E | Bumpers |
| Abilities | 1, 2, 3, 4 | D-pad |
| Use a power | F | X |
| Look back | C | Y |
| Back to the route | R | View |
| Pause | Esc or P | Menu |

[docs/PLAYING.md](docs/PLAYING.md) has the full rules, racing tips and tuning notes.

## Performance

On a GTX 1660 Ti at 1920 x 1080, quality high, with 8 riders, the game runs at about 65 to 70 fps. A Skyfall close by lowers that for about
half a second. Choose a lower quality in the settings on slower machines. It has been tested in Chrome on Windows only, and the gamepad
only with a simulated one.

## Development

| Command | Purpose |
|---|---|
| `npm run dev` | Development server on port 5200 |
| `npm run check` | Type check |
| `npm test` | 83 tests for physics, rules, rivals, career and world; takes about five minutes |
| `npm run build` | Production build in `dist` |
| `npm run preview` | Serves the production build |

| Folder | Content |
|---|---|
| `src/race` | Flight model, rules, rivals, abilities, camera, input |
| `src/render` | Sky, light, post-processing and all effects |
| `src/world` | Terrain, plants, sea, ruins and the serpent |
| `src/riders` | Rider and glider animation |
| `src/hud`, `src/career` | Interface, tour, records |
| `src/sound` | Adaptive music and sound effects |
| `src/shared` | The contract between the modules |
| `tools` | Blender scripts, asset baking, captures and play tests |

For quick tests, open `/?riders=8&laps=1&sky=storm`. `sky` is `day`, `dusk` or `storm`; `kind` is `race`, `trial` or `knockout`.

## Credits

Textures, sound recordings and the typeface from others are CC0; [docs/CREDITS.md](docs/CREDITS.md) lists every source. Riders, gliders,
creatures and landmarks are original.
