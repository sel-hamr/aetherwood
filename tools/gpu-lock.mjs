// One capture on the GPU at a time, first come, first served.
//   import { takeGpu } from '<path>/tools/gpu-lock.mjs';  const release = await takeGpu();
// Released by release() or when the process exits. Tickets and locks of dead processes are cleared.
// The lock file is the one older scripts poll, so both kinds can run side by side.
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const SHOTS = fileURLToPath(new URL('../shots/', import.meta.url)), LOCK = `${SHOTS}.busy`, QUEUE = `${SHOTS}.queue/`;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code !== 'ESRCH'; } };

export async function takeGpu() {
  mkdirSync(QUEUE, { recursive: true });
  const ticket = `${String(Date.now()).padStart(15, '0')}-${process.pid}`;
  let mine = false;
  const release = () => { rmSync(QUEUE + ticket, { force: true }); if (mine) { mine = false; rmSync(LOCK, { force: true }); } };
  process.on('exit', release);
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(1));
  writeFileSync(QUEUE + ticket, '');
  for (;;) {
    const first = readdirSync(QUEUE).sort().find((t) => alive(Number(t.split('-')[1])) || (rmSync(QUEUE + t, { force: true }), false));
    if (first === ticket) {
      try { const f = openSync(LOCK, 'wx'); writeSync(f, String(process.pid)); closeSync(f); mine = true; rmSync(QUEUE + ticket, { force: true }); return release; }
      catch {
        try { const owner = Number(readFileSync(LOCK, 'utf8')); if (owner && !alive(owner)) rmSync(LOCK, { force: true }); } catch { /* released just now */ }
      }
    }
    await pause(first === ticket ? 60 : 250);
  }
}
