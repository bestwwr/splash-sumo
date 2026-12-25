import { afterEach, describe, expect, it, vi } from "vitest";
import { SOUND_KEY } from "../src/audio/settings";
import { createSound } from "../src/audio/sound";
import { createClips, RATE, SOUNDS } from "../src/payload/clips";

const at = (seconds: number) => Math.round(seconds * RATE);

/** How loud a sound is between two moments (dB). */
function loudness(sound: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = at(from); i < at(to); i++) sum += sound[i]! ** 2;
  return 10 * Math.log10(sum / (at(to) - at(from)));
}

/** The loudest 50 ms, as today's sounds are measured (tools/audio/build.mjs). */
function loudest(sound: Float32Array): number {
  let most = -Infinity;
  for (let from = 0; at(from + 0.05) <= sound.length; from += 0.001) most = Math.max(most, loudness(sound, from, from + 0.05));
  return most;
}

/** Leaves out most of what is below this pitch (Hz). */
function without(sound: Float32Array, below: number): Float32Array {
  const keep = Math.exp((-2 * Math.PI * below) / RATE);
  let left = sound;
  for (const _ of ["once", "twice"]) {
    let [last, out] = [0, 0];
    left = left.map((v) => {
      out = keep * (out + v - last);
      last = v;
      return out;
    });
  }
  return left;
}

/** How strong a pitch (Hz) is between two moments. */
function strength(sound: Float32Array, pitch: number, from: number, to: number): number {
  let [x, y] = [0, 0];
  for (let i = at(from); i < at(to); i++) {
    const turn = (2 * Math.PI * pitch * i) / RATE;
    x += sound[i]! * Math.cos(turn);
    y += sound[i]! * Math.sin(turn);
  }
  return Math.hypot(x, y) / (at(to) - at(from));
}

describe("the payload mode's own sounds", () => {
  afterEach(() => void vi.unstubAllGlobals());

  // In today's game, a shove has -14 dB, and the throw of a stone -25 dB.
  it.each([
    ["tubStarts", -22],
    ["tubStops", -22],
    ["splash", -15],
    ["plug", -15],
  ] as const)("are as loud as they should be: %s", (name, db) => {
    const sound = SOUNDS[name]();
    expect(loudest(sound)).toBeGreaterThan(db - 1);
    expect(loudest(sound)).toBeLessThan(db + 1);
    expect(sound.reduce((most, v) => Math.max(most, Math.abs(v)), 0)).toBeLessThan(0.84); // -1.5 dB
    // The small speaker of a phone plays most of it, although it has no bass.
    expect(loudest(without(sound, 300))).toBeGreaterThan(db - 7);
    // They come out of silence and go back to it, so nothing clicks.
    expect(sound[0]).toBe(0);
    expect(loudness(sound, sound.length / RATE - 0.005, sound.length / RATE)).toBeLessThan(-60);
  });

  it("go up when the tub starts, and down when it stops", () => {
    const isHigher = (sound: Float32Array, from: number, to: number) => strength(sound, 880, from, to) > 2 * strength(sound, 659.26, from, to);
    const isLower = (sound: Float32Array, from: number, to: number) => strength(sound, 659.26, from, to) > 2 * strength(sound, 880, from, to);
    const [starts, stops] = [SOUNDS.tubStarts(), SOUNDS.tubStops()];
    expect([isLower(starts, 0, 0.08), isHigher(starts, 0.15, 0.3)]).toEqual([true, true]);
    expect([isHigher(stops, 0, 0.08), isLower(stops, 0.15, 0.3)]).toEqual([true, true]);
  });

  it("let one hear the water shoot up and fall back, and a duck that squeaks twice", () => {
    const splash = SOUNDS.splash();
    const moments = [0, 0.2, 0.95, 1.15, 1.25].map((from) => loudness(splash, from, from + 0.05));
    const [gulp, up, between, falls, back] = moments as [number, number, number, number, number];
    expect(gulp).toBeGreaterThan(-35);
    expect(up).toBeGreaterThan(gulp + 6);
    expect(between).toBeLessThan(up - 10);
    expect(falls).toBeGreaterThan(between + 6);
    expect(back).toBeGreaterThan(falls);
    expect(back).toBeLessThan(up - 3);
    // In the middle of each squeak there is one pitch, with its overtones. Water has all of them.
    for (const [from, pitch] of [[1.48, 1350], [1.64, 1650]] as const) {
      const water = Math.max(strength(splash, pitch * 1.75, from, from + 0.04), strength(splash, pitch * 2.25, from, from + 0.04));
      expect(strength(splash, pitch * 2, from, from + 0.04)).toBeGreaterThan(2 * water);
    }
    // Drops go on for a while.
    expect(loudness(splash, 1.9, 2)).toBeGreaterThan(-45);
  });

  it("let one hear the knock of the plug, and then a puff", () => {
    const bright = without(SOUNDS.plug(), 2000);
    expect(loudness(bright, 0, 0.01)).toBeGreaterThan(loudness(bright, 0.02, 0.03) + 8);
    expect(loudness(bright, 0.18, 0.23)).toBeGreaterThan(loudness(bright, 0.1, 0.15) + 6);
  });

  it("are the same each time", () => {
    for (const make of Object.values(SOUNDS)) {
      const [once, again] = [make(), make()];
      expect(once.every((v, i) => v === again[i])).toBe(true);
    }
  });

  it("are ready to play when the mode opens", () => {
    class FakeBuffer {
      channels = new Map<number, Float32Array>();
      constructor(readonly options: AudioBufferOptions) {}
      copyToChannel(sound: Float32Array, channel: number) {
        this.channels.set(channel, sound);
      }
    }
    vi.stubGlobal("AudioBuffer", FakeBuffer);
    const clips = createClips() as unknown as Record<string, FakeBuffer>;
    expect(Object.keys(clips)).toEqual(["tubStarts", "tubStops", "splash", "plug"]);
    expect(clips.plug!.options).toEqual({ length: 0.75 * RATE, sampleRate: 44_100 });
    for (const [name, { options, channels }] of Object.entries(clips)) {
      expect([...channels.keys()]).toEqual([0]);
      expect(channels.get(0)).toHaveLength(options.length);
      expect(loudest(channels.get(0)!)).toBe(loudest(SOUNDS[name as keyof typeof SOUNDS]()));
    }
  });

  it("are played by the game like its other sounds, from the beginning to the end", async () => {
    const param = { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} };
    const node = { connect() {}, gain: param, threshold: param, knee: param, ratio: param, attack: param, release: param };
    const started: { buffer: unknown; from: number; seconds: number }[] = [];
    const context = {
      state: "running",
      currentTime: 0,
      createGain: () => node,
      createDynamicsCompressor: () => node,
      createBufferSource: () => ({
        buffer: null,
        connect() {},
        start(_when: number, from: number, seconds: number) {
          started.push({ buffer: this.buffer, from, seconds });
        },
      }),
      resume: async () => {},
    };
    const today = { name: "today's sounds" };
    const sound = createSound({
      storage: { getItem: (key) => (key === SOUND_KEY ? JSON.stringify({ on: true, music: false, effects: true }) : null), setItem() {} },
      createContext: () => context as unknown as AudioContext,
      fetchFile: async () => new ArrayBuffer(0),
      decode: async () => today as unknown as AudioBuffer,
      hidden: () => false,
    });
    sound.gameReady();
    sound.unlock();
    await vi.waitFor(() => {
      sound.play("hit");
      expect(started).toEqual([{ buffer: today, from: 1.17, seconds: 0.16 }]);
    });
    const own = { duration: 0.5 } as AudioBuffer;
    sound.play(own);
    expect(started.at(-1)).toEqual({ buffer: own, from: 0, seconds: 0.5 });
  });
});
