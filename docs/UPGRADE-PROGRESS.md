# Upgrade round: finished on 27 December 2026, waiting for the client's play test

All six owners have reported. Snapshots: `refs/backup/pre-upgrade` (before) and `refs/backup/in-progress` (now). Nothing is committed on the branch.
Type check clean, 62 of 62 tests pass, production build works.

## Speed, 1080p high, 8 riders, full resolution, GTX 1660 Ti
Before: 74 fps, worst frame 93 ms, load 14 s. After, with the machine quiet (27 December, 13:36): day 71 and 68, dusk 71 and 71, worst frames 28 to 68 ms.
Later runs (14:07 to 14:36) shared the machine with tests of another project and are not reliable. Storm had 70 fps in the owners' runs.
Load: 17 s on a first visit, 12 s on a repeat visit. Ultra runs at 37 fps on this card and is meant for faster ones.

## Known and open
- Repeat the final matrix (kinds, skies, qualities) on a quiet machine: storm, 12 riders and low quality above all.
- Chrome's page crashed twice during render's tests, cause unknown. The page has since dropped from 2.4 to 1.4 GB. Not seen again.
- Forest at high: up to 3.8 M triangles and 480 draw calls against 3.5 M and 450.
- Decoded pictures are closed after upload (`warm.ts`), so a lost WebGL context needs a reload.
- Faint: stone knocks, wing-tip vapour, dust and spray in low flight. Ember Summit in a storm is very dark.
- One gamepad press on "Next" was ignored once, not reproduced. No real gamepad, no browser except Chrome, no weaker card was tested.
- For the client to judge: flight feel, sound, stop on big stones, difficulty of the last tour events.
