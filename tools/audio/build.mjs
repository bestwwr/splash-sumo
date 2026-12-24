/**
 * Cuts, levels and encodes the game's audio from the original downloads (listed in docs/audio-sources.md).
 *   SRC=<folder with the original files> FFMPEG=<ffmpeg binary> node tools/audio/build.mjs
 * Writes packages/client/src/assets/audio/{effects,win,music}.m4a and packages/client/src/audio/cues.gen.ts.
 * The originals are not in the repo; the encoded files are, so this only runs when a sound changes.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const { SRC, FFMPEG = "ffmpeg" } = process.env;
if (!SRC) throw new Error("Set SRC to the folder with the original files");
const ROOT = resolve(import.meta.dirname, "../..");
const OUT = join(ROOT, "packages/client/src/assets/audio");
const SR = 44100;
const n = (sec) => Math.round(sec * SR);

/** Decode to mono 44.1 kHz floats, optionally through an ffmpeg filter. */
function read(file, filter) {
  const args = ["-v", "error", "-i", join(SRC, file), "-ac", "1", "-ar", String(SR)];
  if (filter) args.push("-af", filter);
  const b = execFileSync(FFMPEG, [...args, "-f", "f32le", "-"], { maxBuffer: 1 << 30 });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}

function fade(x, inSec, outSec) {
  const a = n(inSec), b = n(outSec);
  for (let i = 0; i < a; i++) x[i] *= i / a;
  for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
  return x;
}

/** Loudest 50 ms, in dB: a fair "how loud does it hit" number for clips this short. */
function loudest(x) {
  const w = Math.min(n(0.05), x.length);
  let sum = 0, best = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i] ** 2;
    if (i >= w) sum -= x[i - w] ** 2;
    best = Math.max(best, sum);
  }
  return 10 * Math.log10(best / w);
}
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** Bring to `db` (loudest 50 ms), rounding off sharp peaks above -1.5 dB instead of clipping them. */
function level(x, db) {
  const top = 10 ** (-1.5 / 20);
  let g = 10 ** ((db - loudest(x)) / 20);
  if (peak(x) * g <= top) return x.map((v) => v * g);
  let y = x;
  for (let i = 0; i < 12; i++) {
    y = x.map((v) => top * Math.tanh((v * g) / top));
    g *= Math.min(1.5, 10 ** ((db - loudest(y)) / 20));
  }
  return y;
}

/**
 * Phone speakers drop deep bass, so a low sound would vanish there. Saturating it adds overtones the speaker
 * can play (300 Hz and up); the deep part that only a big speaker plays is then turned down.
 */
function overtones(x, drive) {
  const k = drive / peak(x);
  let y = x.map((v) => Math.tanh(k * v + 0.35));
  for (const f of [180, 180]) {
    const a = Math.exp((-2 * Math.PI * f) / SR);
    let last = y[0], out = 0;
    y = y.map((v) => {
      out = a * (out + v - last);
      last = v;
      return out;
    });
  }
  return y;
}

/**
 * file, start and length in seconds, fades, and level. Levels are relative to `hit`, the reference (-14).
 */
const CUES = {
  button: { file: "click_001.ogg", len: 0.097, db: -25 },
  tick: { file: "bong_001.ogg", len: 0.12, db: -19, drive: 3 },
  go: { file: "confirmation_001.ogg", len: 0.29, db: -18 },
  lose: { file: "plup.mp3", len: 0.25, db: -19, out: 0.06 },
  hit: { file: "thwack-01.wav", at: 0.0, len: 0.16, db: -14, out: 0.05 },
  slamWindup: { file: "firestaff20.wav", len: 0.4, db: -20, reverse: true, in: 0.08, out: 0.004 },
  slam: { file: "explosionCrunch_000.ogg", len: 0.45, db: -13, out: 0.18, filter: "highpass=f=90" },
  dash: { file: "air_move.wav", at: 0.26, len: 0.25, db: -18, in: 0.02, out: 0.08, filter: "treble=g=6:f=700" },
  shell: { file: "impactMetal_004.ogg", len: 0.4, db: -17, out: 0.15, drive: 4 },
  shellBounce: { file: "impactBell_heavy_002.ogg", len: 0.45, db: -15, out: 0.2 },
  fall: { file: "drop_002.ogg", len: 0.188, db: -18 },
  lava: { file: "firestaff20.wav", len: 0.45, db: -17, out: 0.2 },
  throw: { file: "air_move.wav", at: 0.42, len: 0.12, db: -25, in: 0.01, out: 0.05, filter: "treble=g=6:f=700" },
  rock: { file: "impactGeneric_light_001.ogg", len: 0.115, db: -19, filter: "treble=g=6:f=700" },
  crack: { file: "crunch_7.ogg", at: 0.315, len: 0.18, db: -16, in: 0.004, out: 0.05 },
  rumble: { file: "rumbling17.wav", at: 5.18, len: 1.5, db: -16, in: 0.12, out: 0.02, drive: 14, swell: 0.25 },
  bombs: { file: "dynamite.wav", at: 1.62, len: 0.6, db: -12, in: 0.002, out: 0.25, drive: 3 },
  suddenDeath: { file: "impactBell_heavy_002.ogg", len: 0.69, db: -15, out: 0.25 },
};
const WIN = { file: "winfretless.ogg", len: 2, db: -17, out: 0.25 };

/** Bamboo Blitz runs at 100 beats a minute: 8 bars are exactly 19.2 s, and the bar at 24.0 s repeats at 43.2 s. */
const MUSIC = { file: "bamboo_blitz.flac", at: 24, len: 19.2, db: -14, pre: 0.1, post: 0.2 };

function cut(c) {
  const src = read(c.file, c.filter);
  const from = n(c.at ?? 0);
  let x = new Float32Array(n(c.len));
  x.set(src.subarray(from, from + x.length));
  if (c.drive) x = overtones(x, c.drive);
  if (c.reverse) x.reverse();
  if (c.swell) for (let i = 0; i < x.length; i++) x[i] *= c.swell + (1 - c.swell) * (i / x.length) ** 1.5;
  return level(fade(x, c.in ?? 0.001, c.out ?? 0.02), c.db);
}

const tmp = mkdtempSync(join(tmpdir(), "splash-audio-"));
function encode(x, name, kbps) {
  const pcm = join(tmp, `${name}.f32`);
  writeFileSync(pcm, Buffer.from(x.buffer, x.byteOffset, x.byteLength));
  const out = join(OUT, `${name}.m4a`);
  execFileSync(FFMPEG, ["-v", "error", "-y", "-f", "f32le", "-ar", String(SR), "-ac", "1", "-i", pcm,
    "-c:a", "aac_at", "-b:a", `${kbps}k`, "-map_metadata", "-1", "-fflags", "+bitexact", "-movflags", "+faststart", out]);
  return statSync(out).size;
}

// All effects share one file (one download, one decode), 80 ms of silence apart.
const GAP = 0.08;
const parts = [];
const offsets = {};
let t = GAP;
for (const [name, c] of Object.entries(CUES)) {
  const x = cut(c);
  offsets[name] = [Math.round(t * 1000) / 1000, Math.round((x.length / SR) * 1000) / 1000];
  parts.push([n(t), x]);
  console.log(name.padEnd(12), `${(x.length / SR).toFixed(3)} s`, `loudest ${loudest(x).toFixed(1)} dB`, `peak ${(20 * Math.log10(peak(x))).toFixed(1)} dB`);
  t = Math.ceil((t + x.length / SR + GAP) * 100) / 100;
}
const effects = new Float32Array(n(t));
for (const [at, x] of parts) effects.set(x, at);

// Music: blend the seam, then add a little of the loop's end in front and of its start behind, so the
// repeat stays exact wherever a browser's decoder places the first sample.
const src = read(MUSIC.file);
const [at, len, mix] = [n(MUSIC.at), n(MUSIC.len), n(0.015)];
const loop = src.slice(at, at + len);
for (let i = 0; i < mix; i++) {
  const k = i / mix;
  loop[len - mix + i] = loop[len - mix + i] * (1 - k) + src[at - mix + i] * k;
}
const rms = 10 * Math.log10(loop.reduce((s, v) => s + v * v, 0) / len);
const g = 10 ** ((-18 - rms) / 20);
const music = new Float32Array(n(MUSIC.pre) + len + n(MUSIC.post));
for (let i = 0; i < music.length; i++) music[i] = loop[(((i - n(MUSIC.pre)) % len) + len) % len] * g;

const sizes = { effects: encode(effects, "effects", 56), win: encode(cut(WIN), "win", 56), music: encode(music, "music", 64) };
rmSync(tmp, { recursive: true });
const total = Object.values(sizes).reduce((a, b) => a + b);
console.log(sizes, "total", total, "bytes; music peak", peak(music).toFixed(2));
if (total > 300_000 || sizes.effects + sizes.win > 90_000 || sizes.music > 200_000) throw new Error("Over the audio budget");

writeFileSync(join(ROOT, "packages/client/src/audio/cues.gen.ts"), `// Written by tools/audio/build.mjs. Do not edit.
/** Where each effect sits in effects.m4a: [start, length] in seconds. */
export const CUES = {
${Object.entries(offsets).map(([k, [a, b]]) => `  ${k}: [${a}, ${b}],`).join("\n")}
} as const;
export const WIN_SEC = ${WIN.len};
/** The loop inside music.m4a, in seconds. */
export const MUSIC_LOOP = { start: ${MUSIC.pre}, end: ${(MUSIC.pre + MUSIC.len).toFixed(1)} } as const;
`);
