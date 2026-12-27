import type { Voice } from './orchestra';

/**
 * Original music for Aetherwood. One theme (a climb of a fourth and a third, then a step back) runs through five regions,
 * each with its own key, mode and colour. Notes are scale degrees: 0 is the tonic, 7 the octave above, -3 the fourth below.
 */
export type Note = [step: number, length: number, degree: number];
export interface Section {
  name: string;
  /** MIDI note of degree 0 in the melody register. */
  tonic: number;
  scale: number[];
  /** Root degree of each bar. A chord marked with 0.5 gets a raised third, for the pull of a dominant. */
  chords: number[];
  melody: Note[][];
  lead: Voice;
  /** Joins the lead when the race is tense, and takes the melody over on later laps. */
  second: Voice;
  /** The other half of the tune, with its own chords. Laps start with one or the other. */
  reply: { chords: number[]; melody: Note[][]; lead: Voice; second: Voice; apart: number };
  /** Octaves the second voice sits away from the lead. */
  apart: number;
  /** How present each family is, 0..1. */
  strings: number; drums: number; brass: number; sparkle: number; pad: number;
}

const DORIAN = [0, 2, 3, 5, 7, 9, 10], MINOR = [0, 2, 3, 5, 7, 8, 10], LYDIAN = [0, 2, 4, 6, 7, 9, 11], MAJOR = [0, 2, 4, 5, 7, 9, 11];

const THEME: Note[][] = [
  [[0, 6, -3], [6, 6, 0], [12, 4, 2]], [[0, 10, 3], [10, 3, 2], [13, 3, 1]], [[0, 6, 0], [6, 6, 2], [12, 4, 4]], [[0, 6, 3], [6, 6, 1], [12, 4, -1]],
  [[0, 6, 4], [6, 6, 6], [12, 4, 4]], [[0, 12, 5], [12, 2, 4], [14, 2, 5]], [[0, 6, 6], [6, 6, 4], [12, 4, 1]], [[0, 14, 0]],
];

export const SECTIONS: Record<string, Section> = {
  'Whispering Forest': {
    name: 'Whispering Forest', tonic: 74, scale: DORIAN, chords: [0, 3, 0, 6, 2, 3, 4, 0], melody: THEME,
    lead: 'flute', second: 'violins', apart: 0, strings: 0.8, drums: 0.6, brass: 0.35, sparkle: 0.7, pad: 0.7,
    reply: {
      chords: [2, 6, 3, 0, 2, 6, 4, 4], lead: 'oboe', second: 'clarinet', apart: -1,
      melody: [
        [[0, 6, 4], [6, 6, 2], [12, 4, 4]], [[0, 10, 6], [10, 3, 4], [13, 3, 3]], [[0, 6, 5], [6, 6, 7], [12, 4, 5]], [[0, 12, 4], [12, 4, 2]],
        [[0, 6, 2], [6, 6, 4], [12, 4, 6]], [[0, 6, 8], [6, 6, 6], [12, 4, 3]], [[0, 8, 4], [8, 8, 6]], [[0, 14, 8]],
      ],
    },
  },
  'Pillar Coast': {
    name: 'Pillar Coast', tonic: 67, scale: MINOR, chords: [0, 0, 5, 6, 0, 4, 5, 6],
    melody: [
      [[0, 6, -3], [6, 10, 0]], [[0, 6, 2], [6, 6, 1], [12, 4, -1]], [[0, 6, 2], [6, 6, 0], [12, 4, 2]], [[0, 12, 3], [12, 4, 1]],
      [[0, 6, 4], [6, 6, 2], [12, 4, 0]], [[0, 6, 1], [6, 6, -1], [12, 4, -3]], [[0, 6, 0], [6, 6, 2], [12, 4, 5]], [[0, 6, 4], [6, 6, 3], [12, 4, 1]],
    ],
    lead: 'horns', second: 'trombones', apart: -1, strings: 0.95, drums: 1, brass: 0.75, sparkle: 0.1, pad: 0.45,
    reply: {
      chords: [5, 6, 0, 0, 3, 6, 0, 4.5], lead: 'violins', second: 'horns', apart: -1,
      melody: [
        [[0, 6, 2], [6, 4, 0], [10, 6, 2]], [[0, 6, 3], [6, 6, 1], [12, 4, 3]], [[0, 10, 4], [10, 6, 2]], [[0, 6, 0], [6, 6, 2], [12, 4, 4]],
        [[0, 6, 5], [6, 6, 3], [12, 4, 5]], [[0, 6, 6], [6, 6, 3], [12, 4, 1]], [[0, 12, 2], [12, 4, 0]], [[0, 8, 1], [8, 8, -0.5]],
      ],
    },
  },
  'Drowned Shore': {
    name: 'Drowned Shore', tonic: 70, scale: LYDIAN, chords: [0, 1, 0, 1, 5, 1, 2, 1],
    melody: [
      [[0, 12, 4], [12, 4, 2]], [[0, 15, 3]], [[0, 6, 4], [6, 6, 7], [12, 4, 6]], [[0, 12, 5], [12, 4, 3]],
      [[0, 6, 7], [6, 6, 9], [12, 4, 7]], [[0, 10, 8], [10, 6, 5]], [[0, 8, 6], [8, 8, 4]], [[0, 8, 3], [8, 7, 1]],
    ],
    lead: 'violins', second: 'horns', apart: -1, strings: 0.6, drums: 0.45, brass: 0.4, sparkle: 0.8, pad: 1,
    reply: {
      chords: [5, 1, 0, 4, 5, 1, 2, 0], lead: 'flute', second: 'violins', apart: 0,
      melody: [
        [[0, 12, 5], [12, 4, 7]], [[0, 10, 3], [10, 6, 5]], [[0, 12, 4], [12, 4, 2]], [[0, 15, 6]],
        [[0, 6, 7], [6, 6, 5], [12, 4, 9]], [[0, 12, 8], [12, 4, 5]], [[0, 8, 6], [8, 8, 4]], [[0, 14, 2]],
      ],
    },
  },
  'The Pale Tree': {
    name: 'The Pale Tree', tonic: 64, scale: MINOR, chords: [0, 5, 2, 6, 0, 5, 3, 4],
    melody: [
      [[0, 8, 4], [8, 8, 7]], [[0, 12, 7], [12, 4, 8]], [[0, 8, 9], [8, 8, 8]], [[0, 8, 6], [8, 8, 8]],
      [[0, 6, 7], [6, 6, 9], [12, 4, 11]], [[0, 12, 12], [12, 4, 11]], [[0, 8, 10], [8, 8, 7]], [[0, 8, 8], [8, 7, 6]],
    ],
    lead: 'oboe', second: 'flute', apart: 1, strings: 0.5, drums: 0.5, brass: 0.3, sparkle: 1, pad: 1,
    reply: {
      chords: [5, 2, 6, 3, 5, 2, 6, 0], lead: 'choir', second: 'flute', apart: 1,
      melody: [
        [[0, 8, 9], [8, 8, 7]], [[0, 12, 6], [12, 4, 9]], [[0, 8, 8], [8, 8, 10]], [[0, 14, 7]],
        [[0, 6, 5], [6, 6, 7], [12, 4, 9]], [[0, 12, 11], [12, 4, 9]], [[0, 8, 10], [8, 8, 8]], [[0, 14, 7]],
      ],
    },
  },
  'Ember Summit': {
    name: 'Ember Summit', tonic: 60, scale: MINOR, chords: [0, 5, 3, 4.5, 0, 2, 5, 4.5],
    melody: [
      [[0, 6, -3], [6, 6, 0], [12, 4, 2]], [[0, 10, 2], [10, 3, 1], [13, 3, 0]], [[0, 6, 0], [6, 6, 3], [12, 4, 5]], [[0, 10, 4], [10, 6, 1]],
      [[0, 6, 4], [6, 6, 7], [12, 4, 9]], [[0, 6, 9], [6, 6, 8], [12, 4, 6]], [[0, 6, 7], [6, 6, 5], [12, 4, 7]], [[0, 8, 8], [8, 7, 6.5]],
    ],
    lead: 'horns', second: 'violins', apart: 1, strings: 1, drums: 1, brass: 1, sparkle: 0.2, pad: 0.6,
    reply: {
      chords: [3, 0, 5, 4.5, 3, 0, 5, 4.5], lead: 'violins', second: 'choir', apart: 0,
      melody: [
        [[0, 6, 5], [6, 6, 7], [12, 4, 5]], [[0, 10, 4], [10, 6, 2]], [[0, 6, 7], [6, 6, 5], [12, 4, 2]], [[0, 8, 4], [8, 8, 6.5]],
        [[0, 6, 7], [6, 6, 10], [12, 4, 7]], [[0, 10, 9], [10, 6, 7]], [[0, 6, 9], [6, 6, 7], [12, 4, 5]], [[0, 12, 8], [12, 4, 6.5]],
      ],
    },
  },
  title: {
    name: 'title', tonic: 74, scale: DORIAN, chords: [0, 3, 0, 6, 2, 3, 4, 0], melody: THEME,
    lead: 'flute', second: 'clarinet', apart: -1, strings: 0, drums: 0.12, brass: 0.2, sparkle: 1, pad: 1,
    reply: {
      chords: [2, 6, 3, 0, 2, 6, 4, 4], lead: 'oboe', second: 'clarinet', apart: -1,
      melody: [
        [[0, 12, 4], [12, 4, 2]], [[0, 14, 3]], [[0, 10, 5], [10, 6, 7]], [[0, 14, 4]],
        [[0, 12, 6], [12, 4, 4]], [[0, 10, 3], [10, 6, 1]], [[0, 8, 4], [8, 8, 1]], [[0, 14, -1]],
      ],
    },
  },
  home: {
    name: 'home', tonic: 62, scale: MAJOR, chords: [0, 3, 0, 4, 5, 3, 4, 0],
    melody: [
      [[0, 6, -3], [6, 6, 0], [12, 4, 2]], [[0, 10, 3], [10, 3, 2], [13, 3, 1]], [[0, 6, 2], [6, 6, 4], [12, 4, 7]], [[0, 10, 6], [10, 6, 4]],
      [[0, 6, 5], [6, 6, 7], [12, 4, 5]], [[0, 12, 5], [12, 4, 3]], [[0, 6, 4], [6, 6, 3], [12, 4, 1]], [[0, 14, 0]],
    ],
    lead: 'horns', second: 'violins', apart: 1, strings: 0.45, drums: 0.4, brass: 0.7, sparkle: 0.9, pad: 1,
    reply: {
      chords: [5, 3, 0, 4, 5, 3, 1, 4], lead: 'oboe', second: 'horns', apart: 0,
      melody: [
        [[0, 12, 5], [12, 4, 7]], [[0, 10, 7], [10, 6, 5]], [[0, 12, 4], [12, 4, 2]], [[0, 14, 1]],
        [[0, 6, 2], [6, 6, 5], [12, 4, 7]], [[0, 14, 7]], [[0, 6, 3], [6, 6, 5], [12, 4, 3]], [[0, 12, 4], [12, 4, 6]],
      ],
    },
  },
  /** After a race that others won: the same climb, but it sinks back. */
  defeat: {
    name: 'defeat', tonic: 62, scale: DORIAN, chords: [0, 6, 2, 3, 0, 6, 4, 0],
    melody: [
      [[0, 12, 4], [12, 4, 2]], [[0, 14, 1]], [[0, 10, 2], [10, 6, 4]], [[0, 14, 3]],
      [[0, 12, 4], [12, 4, 6]], [[0, 10, 3], [10, 6, 1]], [[0, 8, -1], [8, 8, 1]], [[0, 14, 0]],
    ],
    lead: 'clarinet', second: 'oboe', apart: 1, strings: 0.2, drums: 0.05, brass: 0.1, sparkle: 0.7, pad: 1,
    reply: {
      chords: [2, 6, 3, 0, 2, 6, 4, 4], lead: 'cellos', second: 'flute', apart: 1,
      melody: [
        [[0, 12, 4], [12, 4, 2]], [[0, 14, 3]], [[0, 10, 5], [10, 6, 3]], [[0, 14, 2]],
        [[0, 12, 2], [12, 4, 4]], [[0, 10, 3], [10, 6, 1]], [[0, 8, 1], [8, 8, -1]], [[0, 14, 1]],
      ],
    },
  },
};

/** MIDI note of a scale degree. A half added to a degree raises it by a semitone. */
export function noteOf(s: Pick<Section, 'tonic' | 'scale'>, degree: number): number {
  const d = Math.floor(degree), octave = Math.floor(d / 7);
  return s.tonic + octave * 12 + s.scale[d - octave * 7] + (degree - d ? 1 : 0);
}
/** Third, fifth and so on above the root of a bar: 0 root, 1 third, 2 fifth, 3 octave, 4 tenth. */
export function chordNote(s: Pick<Section, 'tonic' | 'scale'>, chord: number, tone: number): number {
  const root = Math.floor(chord), inner = tone % 3, degree = root + inner * 2 + Math.floor(tone / 3) * 7;
  return noteOf(s, degree + (chord !== root && inner === 1 ? 0.5 : 0));
}
