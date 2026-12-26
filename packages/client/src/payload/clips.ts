/**
 * The mode's own sounds. They are made here when the mode opens, so there is no file to load and nobody else has a
 * right to them. They go with today's sounds: wooden notes for the tub, water and a toy for the end.
 */
import { createRng } from "@splash-sumo/shared";

/** So many numbers make one second of sound. */
export const RATE = 44_100;
/** Two notes that are also in the music (Hz). */
const [E, A] = [659.26, 880];

/** Each sound as a list of numbers from -1 to 1. */
export const SOUNDS = {
  /** The tub starts to roll. */
  tubStarts: () => notes(E, A),
  /** It stops: the same notes down. */
  tubStops: () => notes(A, E),
  /** The drain takes the tub, the water shoots up and falls back, and the duck comes up (as in endings.ts). */
  splash() {
    const sound = silence(2.3);
    const random = createRng(5);
    const gulp = (t: number) => 190 + 1500 * t;
    tone(sound, 0, gulp, { up: 0.012, fade: 0.07, loud: 0.1 });
    tone(sound, 0, (t) => 2 * gulp(t), { up: 0.012, fade: 0.05, loud: 0.06 });
    hiss(sound, 0.07, 6300, 1100, { up: 0.13, fade: 0.22, loud: 0.75 }, random);
    bubbles(sound, 0.16, 0.9, 0.18, random);
    hiss(sound, 0.95, 5000, 800, { up: 0.34, fade: 0.18, loud: 0.55 }, random);
    bubbles(sound, 1.2, 0.95, 0.15, random);
    squeak(sound, 1.46, 0.1, 820, 1350);
    squeak(sound, 1.6, 0.17, 880, 1650);
    return sound;
  },
  /** The plug lands on the copper ring, which sounds hollow, and then the volcano makes its tiny puff. */
  plug() {
    const sound = silence(0.75);
    const random = createRng(7);
    tone(sound, 0, (t) => 150 + 90 * Math.exp(-t / 0.03), { fade: 0.09, loud: 0.21 });
    tone(sound, 0, () => 342, { fade: 0.075, loud: 0.19 });
    tone(sound, 0, () => 517, { fade: 0.05, loud: 0.14 });
    tone(sound, 0, () => 803, { fade: 0.03, loud: 0.09 });
    tone(sound, 0, () => 1240, { fade: 0.016, loud: 0.07 });
    hiss(sound, 0, 3500, 3500, { up: 0.001, fade: 0.006, loud: 0.38 }, random);
    hiss(sound, 0.16, 1800, 500, { up: 0.035, fade: 0.12, loud: 0.19 }, random);
    return sound;
  },
};

export type Clips = Record<keyof typeof SOUNDS, AudioBuffer>;

/** Makes all of them, ready to play. */
export function createClips(): Clips {
  const clips = Object.entries(SOUNDS).map(([name, make]) => {
    const sound = make();
    const clip = new AudioBuffer({ length: sound.length, sampleRate: RATE });
    clip.copyToChannel(sound, 0);
    return [name, clip];
  });
  return Object.fromEntries(clips);
}

const silence = (seconds: number) => new Float32Array(Math.round(seconds * RATE));

/** A sound gets louder for `up` seconds. After another `fade` seconds, it is a third as loud. */
interface Swell {
  up?: number;
  fade: number;
  loud: number;
}

/** Adds something to a sound from `start` on, as long as one can hear it. `at(t)` is what to add after t seconds. */
function add(sound: Float32Array, start: number, { up = 0.003, fade, loud }: Swell, at: (t: number) => number) {
  const first = Math.round(start * RATE);
  const last = Math.min(sound.length, first + Math.round((up + 7 * fade) * RATE));
  for (let i = first; i < last; i++) {
    const t = (i - first) / RATE;
    sound[i]! += loud * (t < up ? (t / up) ** 2 : Math.exp((up - t) / fade)) * at(t);
  }
}

/** One clean tone. Its pitch may change (Hz). */
function tone(sound: Float32Array, start: number, pitch: (t: number) => number, swell: Swell) {
  let turn = 0;
  add(sound, start, swell, (t) => Math.sin((turn += (2 * Math.PI * pitch(t)) / RATE)));
}

/** Two wooden bars, one after the other. The high tones in each are gone at once. */
function notes(...pitches: number[]) {
  const sound = silence(0.5);
  pitches.forEach((pitch, i) => {
    tone(sound, i * 0.085, () => pitch, { fade: 0.07, loud: 0.14 });
    tone(sound, i * 0.085, () => pitch * 3.93, { fade: 0.02, loud: 0.056 });
    tone(sound, i * 0.085, () => pitch * 9.2, { up: 0.001, fade: 0.008, loud: 0.022 });
  });
  return sound;
}

/** Water or air: noise that is bright at first and then dull. Both say up to which pitch one hears it (Hz). */
function hiss(sound: Float32Array, start: number, bright: number, dull: number, swell: Swell, random: () => number) {
  let [once, twice] = [0, 0];
  add(sound, start, swell, (t) => {
    const upTo = dull + (bright - dull) * Math.exp(-t / 0.3);
    const part = 1 - Math.exp((-2 * Math.PI * upTo) / RATE);
    once += part * (2 * random() - 1 - once);
    return (twice += part * (once - twice));
  });
}

/** Bubbles and drops. Most of them come early, and the late ones are softer. */
function bubbles(sound: Float32Array, start: number, seconds: number, loud: number, random: () => number) {
  for (let i = 0; i < 60; i++) {
    const late = random() ** 1.6;
    const radius = 0.0013 + 0.006 * random() ** 2; // (m)
    // How bubbles in water sound: small ones are higher and shorter, and each gets higher as it rises.
    const pitch = 3.2 / radius;
    const damping = 0.13 / radius + 0.0072 * radius ** -1.5;
    const swell = { fade: 1 / damping, loud: loud * (0.3 + 0.7 * random()) * (1 - 0.7 * late) };
    tone(sound, start + seconds * late, (t) => pitch * (1 + 0.12 * damping * t), swell);
  }
}

/** The duck is a toy. Its pitch goes up quickly and comes back down. */
function squeak(sound: Float32Array, start: number, seconds: number, low: number, high: number) {
  let turn = 0;
  const first = Math.round(start * RATE);
  const count = Math.round(seconds * RATE);
  for (let i = 0; i < count; i++) {
    const part = i / count;
    turn += (2 * Math.PI * (low + (high - low) * Math.sin(Math.PI * part ** 0.7))) / RATE;
    const reed = Math.sin(turn) + Math.sin(2 * turn) + 0.8 * Math.sin(3 * turn) + 0.4 * Math.sin(4 * turn) + 0.2 * Math.sin(5 * turn);
    sound[first + i]! += 0.055 * Math.min(1, (part * seconds) / 0.012, ((1 - part) * seconds) / 0.03) * reed;
  }
}
