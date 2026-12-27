import { draw, make } from './dom';

/** What each control does. Kept in one place so the controls page and the race hints agree. */
export const CONTROLS: { does: string; keys: string[]; pad: string }[] = [
  { does: 'Turn', keys: ['A', 'D', '←', '→'], pad: 'Left stick' },
  { does: 'Climb and dive', keys: ['W', 'S', '↑', '↓'], pad: 'Left stick' },
  { does: 'Boost, while your feathers glow', keys: ['Space'], pad: 'A or right trigger' },
  { does: 'Air brake, for tight turns', keys: ['Shift'], pad: 'B or left trigger' },
  { does: 'Barrel roll left and right', keys: ['Q', 'E'], pad: 'Bumpers' },
  { does: 'Use a power', keys: ['F'], pad: 'X' },
  { does: 'Use an ability', keys: ['1', '2', '3', '4'], pad: 'D-pad' },
  { does: 'Look back', keys: ['C'], pad: 'Y' },
  { does: 'Return to the route', keys: ['R'], pad: 'View' },
  { does: 'Swap climb and dive', keys: ['I'], pad: '' },
  { does: 'Pause', keys: ['Esc', 'P'], pad: 'Menu' },
];

/** The device used last. Every label on screen names its keys or buttons. */
export const device = { pad: false };
export const cap = (keys: string, pad: string): string => (device.pad ? pad : keys);
export const caps = (...names: string[]): HTMLElement => make('span', 'caps', ...names.map(keycap));

const PAD_TURN: Record<string, number> = { 'D-pad up': 0, 'D-pad right': 90, 'D-pad down': 180, 'D-pad left': 270 };
/** A key, or for the directional pad a cross with the arm to press. */
function keycap(name: string): HTMLElement {
  const turn = PAD_TURN[name];
  if (turn === undefined) return make('kbd', '', name);
  const cross = make('kbd', 'cross', draw('-12 -12 24 24', `<path class="arms" d="M-4 -11H4V-4H11V4H4V11H-4V4H-11V-4H-4Z"/><path class="arm" transform="rotate(${turn})" d="M-4 -11H4V-4L0 0L-4 -4Z"/>`));
  cross.setAttribute('aria-label', name);
  return cross;
}

/** The line of keys at the foot of a page. */
export function legend(has: { tabs: boolean; back: boolean }): HTMLElement[] {
  const item = (text: string, ...names: string[]) => make('span', 'legend-item', caps(...names), text);
  return [
    item('Select', cap('Enter', 'A')),
    ...(has.tabs ? [item('Other tab', ...(device.pad ? ['LB', 'RB'] : ['Q', 'E']))] : []),
    ...(has.back ? [item('Back', cap('Esc', 'B'))] : []),
  ];
}
