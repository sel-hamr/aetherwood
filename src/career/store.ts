import type { Best, RaceSetup } from '../shared/types';
import { STAGES } from './events';

export type Stars = [boolean, boolean, boolean];
/** rank and riders matter in a knockout, where a good result is a long one. */
export interface Mark extends Best { rank: number; riders: number }
const LIFE = { races: 0, wins: 0, podiums: 0, seconds: 0, metres: 0, rings: 0, perfect: 0, streak: 0, climb: 0, strikes: 0, crashes: 0, calls: 0, top: 0, orbs: 0, abilities: 0, haul: 0 };
export type Life = typeof LIFE;
export interface Book { earned: Record<string, Stars>; best: Record<string, Mark>; life: Life }

/** The two calls of localStorage that are needed; tests pass a plain object. */
export type Shelf = Pick<Storage, 'getItem' | 'setItem'>;
const KEY = 'aetherwood.career';

export const bestKey = (s: Pick<RaceSetup, 'kind' | 'laps' | 'sky'>): string => `${s.kind}/${s.laps}/${s.sky}`;
const BEST_KEY = /^(race|trial|knockout)\/[1-5]\/(day|dusk|storm)$/;

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const amount = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** Reads what is usable and drops the rest, value by value: a damaged or older entry never costs the good ones. */
export function readBook(shelf: Shelf | null): Book {
  let raw: Record<string, unknown> = {};
  try { raw = record(JSON.parse(shelf?.getItem(KEY) ?? '{}')); } catch { /* Not readable: start fresh. */ }
  const book: Book = { earned: {}, best: {}, life: { ...LIFE } };
  const earned = record(raw.earned), best = record(raw.best), life = record(raw.life);
  for (const { id } of STAGES) {
    const e = earned[id];
    if (Array.isArray(e)) book.earned[id] = [e[0] === true, e[1] === true, e[2] === true];
  }
  for (const [key, value] of Object.entries(best)) {
    const m = record(value), time = amount(m.time);
    if (BEST_KEY.test(key) && time) book.best[key] = { time, lap: amount(m.lap), rank: amount(m.rank) || 1, riders: amount(m.riders) || 1 };
  }
  for (const key of Object.keys(LIFE) as (keyof Life)[]) book.life[key] = amount(life[key]);
  return book;
}

export function writeBook(shelf: Shelf | null, book: Book): void {
  try { shelf?.setItem(KEY, JSON.stringify(book)); } catch { /* Storage is full or blocked: progress lasts until the page closes. */ }
}
