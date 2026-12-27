import type { AbilityKind } from './types';

/** The four great abilities, in the order of their keys. Each has its own pick-up, its own key and its own store. */
export const ABILITIES: readonly { kind: AbilityKind; name: string; code: string; key: string; pad: string; padButton: number; colour: string; text: string }[] = [
  { kind: 'surge', name: 'Surge', code: 'Digit1', key: '1', pad: 'D-pad up', padButton: 12, colour: '#ffb21a', text: 'Run with the lightning: extreme speed for a few seconds' },
  { kind: 'thunder', name: 'Skyfall', code: 'Digit2', key: '2', pad: 'D-pad right', padButton: 15, colour: '#6fc4ff', text: 'Call a great bolt from the sky onto every rider near you' },
  { kind: 'gate', name: 'Gate', code: 'Digit3', key: '3', pad: 'D-pad down', padButton: 13, colour: '#ff8a1f', text: 'Open a ring of sparks and come out far ahead' },
  { kind: 'frost', name: 'Whiteout', code: 'Digit4', key: '4', pad: 'D-pad left', padButton: 14, colour: '#bdeeff', text: 'A blizzard freezes every rider but you' },
];
/** Most charges of one ability a rider can carry. */
export const ABILITY_STORE = 2;
export const noAbilities = (): Record<AbilityKind, number> => ({ surge: 0, thunder: 0, gate: 0, frost: 0 });
