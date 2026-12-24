// Written by tools/audio/build.mjs. Do not edit.
/** Where each effect sits in effects.m4a: [start, length] in seconds. */
export const CUES = {
  button: [0.08, 0.097],
  tick: [0.26, 0.12],
  go: [0.46, 0.29],
  lose: [0.83, 0.25],
  hit: [1.17, 0.16],
  slamWindup: [1.41, 0.4],
  slam: [1.89, 0.45],
  dash: [2.42, 0.25],
  shell: [2.75, 0.4],
  shellBounce: [3.23, 0.45],
  fall: [3.76, 0.188],
  lava: [4.03, 0.45],
  throw: [4.57, 0.12],
  rock: [4.78, 0.115],
  crack: [4.98, 0.18],
  rumble: [5.24, 1.5],
  bombs: [6.82, 0.6],
  suddenDeath: [7.5, 0.69],
} as const;
export const WIN_SEC = 2;
/** The loop inside music.m4a, in seconds. */
export const MUSIC_LOOP = { start: 0.1, end: 19.3 } as const;
