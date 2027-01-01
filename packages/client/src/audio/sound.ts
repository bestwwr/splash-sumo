/**
 * The game's sound: one Web Audio graph, loaded only once the game is playable and the player wants sound.
 * Everything here may fail or be blocked without the game noticing. Missed sounds are skipped, never late.
 */
import effectsUrl from "../assets/audio/effects.m4a?url";
import musicUrl from "../assets/audio/music.m4a?url";
import winUrl from "../assets/audio/win.m4a?url";
import { CUES, MUSIC_LOOP, WIN_SEC } from "./cues.gen";
import { audible, loadSettings, saveSettings, toggleMain, type SoundSettings } from "./settings";
import { makeRoom, TIER, type Tier } from "./voices";

export type Cue = keyof typeof CUES;
export type SoundStatus = "off" | "on" | "blocked";

export interface PlayOptions {
  tier?: Tier;
  /** Relative volume in dB (0 = as mixed). */
  db?: number;
  /** Start this many seconds into the clip (joining a warning late). */
  from?: number;
  /** Lower the music while this plays. */
  duck?: boolean;
}
/** Stops the sound early; safe to call at any time. */
export type Stop = () => void;

export interface Sound {
  settings(): SoundSettings;
  status(): SoundStatus;
  onChange(cb: () => void): void;
  /** The speaker button: mute, unmute, or try again when the browser blocked playback. */
  tapSpeaker(): void;
  setChannel(channel: "music" | "effects", on: boolean): void;
  /** The game is playable; audio may load from now on. */
  gameReady(): void;
  /** Call from a tap or key press: starts sound the player already chose. Never unmutes. */
  unlock(): void;
  /** Dev and test builds also take a sound that is not in the file. */
  play(cue: Cue | AudioBuffer, o?: PlayOptions): Stop;
  startMusic(): void;
  stopMusic(fadeSec: number): void;
  /** The victory flourish follows Music; without it, Effects gets the short GO! chime. */
  playWin(): void;
  /** Cut everything that is sounding (replay, leaving a match). */
  stopAll(): void;
  /** The page was hidden or came back. */
  visibilityChanged(): void;
}

export interface SoundDeps {
  storage: Pick<Storage, "getItem" | "setItem"> | null;
  createContext(): AudioContext;
  decode(data: ArrayBuffer): Promise<AudioBuffer>;
  fetchFile(url: string): Promise<ArrayBuffer>;
  hidden(): boolean;
}

/** The loop sits about 14 dB under one of your own hits. */
const MUSIC_DB = -10;
const DUCK_DB = -6;
const DUCK_BACK_SEC = 0.3;
/** How long a browser gets to start playback after a tap before we say it is blocked. */
export const BLOCKED_AFTER_MS = 500;

/** Only the payload mode and a fighter on trial bring sounds of their own, so other builds have no use for them. */
const OWN_SOUNDS = import.meta.env.DEV || import.meta.env.VITE_APP_ENV === "staging";

const amp = (db: number) => 10 ** (db / 20);
const NOOP: Stop = () => {};

interface Playing {
  tier: Tier;
  gain: number;
  stop(fadeSec?: number): void;
}
interface Graph {
  ctx: AudioContext;
  effects: GainNode;
  music: GainNode;
  duck: GainNode;
}
type FileName = "effects" | "win" | "music";
const FILES: Record<FileName, string> = { effects: effectsUrl, win: winUrl, music: musicUrl };

export function createSound(deps: SoundDeps): Sound {
  let settings = loadSettings(deps.storage);
  let graph: Graph | null = null;
  let ready = false;
  let blocked = false;
  let blockedTimer: ReturnType<typeof setTimeout> | undefined;
  const listeners: Array<() => void> = [];
  const buffers: Partial<Record<FileName, AudioBuffer>> = {};
  const loading = new Map<FileName, Promise<void>>();
  const voices = new Set<Playing>();
  let win: Playing | null = null;
  let loop: Playing | null = null;
  let musicWanted = false;
  let duckUntil = 0;

  const changed = () => listeners.forEach((cb) => cb());
  const running = () => graph?.ctx.state === "running";

  function load(name: FileName): Promise<void> {
    if (buffers[name]) return Promise.resolve();
    let p = loading.get(name);
    if (!p) {
      p = deps
        .fetchFile(FILES[name])
        .then((data) => deps.decode(data))
        .then(
          (b) => void (buffers[name] = b),
          () => {}, // offline or unsupported: stay silent, try again at the next chance
        )
        .finally(() => loading.delete(name));
      loading.set(name, p);
    }
    return p;
  }
  /** Effects first, then music; only what is switched on. */
  async function loadWanted() {
    if (!ready || !settings.on) return;
    if (settings.effects) await load("effects");
    if (!settings.on || !settings.music) return;
    await Promise.all([load("music"), load("win")]);
    syncMusic();
  }

  function build(): Graph {
    const ctx = deps.createContext();
    const gain = (to: AudioNode, v = 1) => {
      const g = ctx.createGain();
      g.gain.value = v;
      g.connect(to);
      return g;
    };
    // Catches the rare pile-up so the mix never clips.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.1;
    limiter.connect(ctx.destination);
    const music = gain(limiter);
    ctx.onstatechange = onState;
    return { ctx, effects: gain(limiter), music, duck: gain(music, amp(MUSIC_DB)) };
  }

  function onState() {
    if (running()) {
      clearTimeout(blockedTimer);
      blocked = false;
      if (!audible(settings) || deps.hidden()) void graph!.ctx.suspend().catch(() => {});
      else syncMusic();
    } else if (audible(settings) && !deps.hidden()) checkBlocked(); // e.g. interrupted by a phone call
    changed();
  }
  function checkBlocked() {
    clearTimeout(blockedTimer);
    blockedTimer = setTimeout(() => {
      blocked = audible(settings) && !deps.hidden() && !running();
      changed();
    }, BLOCKED_AFTER_MS);
  }
  function resume() {
    if (!audible(settings) || deps.hidden() || running()) return;
    try {
      graph ??= build();
      void graph.ctx.resume().catch(() => {});
    } catch {
      return; // no Web Audio here
    }
    checkBlocked();
  }

  /** Play part of a buffer through `out`. */
  function start(buffer: AudioBuffer, out: AudioNode, gain: number, at: number, len: number | null, fadeIn = 0): Playing & { ended(cb: () => void): void } {
    const { ctx } = graph!;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const g = ctx.createGain();
    g.gain.value = gain;
    if (fadeIn) {
      g.gain.setValueAtTime(0, ctx.currentTime);
      g.gain.linearRampToValueAtTime(gain, ctx.currentTime + fadeIn);
    }
    src.connect(g);
    g.connect(out);
    if (len === null) {
      src.loop = true;
      src.loopStart = MUSIC_LOOP.start;
      src.loopEnd = MUSIC_LOOP.end;
      src.start(0, at);
    } else src.start(0, at, len);
    let stopped = false;
    return {
      tier: TIER.WARNING,
      gain,
      ended: (cb) => {
        src.onended = cb;
      },
      stop(fadeSec = 0.015) {
        if (stopped) return;
        stopped = true;
        const now = ctx.currentTime;
        try {
          g.gain.cancelScheduledValues(now);
          g.gain.setValueAtTime(fadeSec ? g.gain.value : 0, now);
          if (fadeSec) g.gain.linearRampToValueAtTime(0, now + fadeSec);
          src.stop(now + fadeSec);
        } catch {
          /* already finished */
        }
      },
    };
  }

  function duckFor(sec: number) {
    const { ctx, duck } = graph!;
    const now = ctx.currentTime;
    duckUntil = Math.max(duckUntil, now + sec);
    const p = duck.gain;
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
    p.linearRampToValueAtTime(amp(MUSIC_DB + DUCK_DB), now + 0.05);
    p.setValueAtTime(amp(MUSIC_DB + DUCK_DB), Math.max(duckUntil, now + 0.05));
    p.linearRampToValueAtTime(amp(MUSIC_DB), Math.max(duckUntil, now + 0.05) + DUCK_BACK_SEC);
  }

  function syncMusic(fadeSec = 0.05) {
    const want = musicWanted && settings.on && settings.music;
    if (!want) {
      loop?.stop(fadeSec);
      loop = null;
    } else if (!loop && buffers.music && running()) loop = start(buffers.music, graph!.duck, 1, MUSIC_LOOP.start, null, 0.02);
  }
  function stopEffects(fadeSec?: number) {
    for (const v of [...voices]) v.stop(fadeSec);
    voices.clear();
  }
  function stopWin(fadeSec = 0.03) {
    win?.stop(fadeSec);
    win = null;
  }

  function apply(next: SoundSettings) {
    settings = next;
    saveSettings(deps.storage, settings);
    if (!settings.on || !settings.effects) stopEffects();
    if (!settings.on || !settings.music) stopWin();
    syncMusic();
    if (audible(settings)) {
      resume();
      void loadWanted();
    } else {
      clearTimeout(blockedTimer);
      blocked = false;
      // Let the short fades finish, then switch the audio hardware off.
      setTimeout(() => {
        if (!audible(settings) && running()) void graph!.ctx.suspend().catch(() => {});
      }, 100);
    }
    changed();
  }

  function play(cue: Cue | AudioBuffer, o: PlayOptions = {}): Stop {
    if (!settings.on || !settings.effects || !buffers.effects || !running()) return NOOP;
    const tier = o.tier ?? TIER.WARNING;
    const gain = amp(o.db ?? 0);
    const cut = makeRoom([...voices], { tier, gain });
    if (cut === false) return NOOP;
    if (cut) {
      cut.stop();
      voices.delete(cut);
    }
    const own = OWN_SOUNDS && typeof cue !== "string" ? cue : null;
    const [at, len] = own ? [0, own.duration] : CUES[cue as Cue];
    const from = Math.min(Math.max(0, o.from ?? 0), len);
    if (len - from < 0.05) return NOOP;
    const v = start(own ?? buffers.effects, graph!.effects, gain, at + from, len - from);
    v.tier = tier;
    voices.add(v);
    v.ended(() => voices.delete(v));
    if (o.duck) duckFor(len - from);
    return () => {
      v.stop(0.03);
      voices.delete(v);
    };
  }

  return {
    settings: () => settings,
    status: () => (!audible(settings) ? "off" : blocked ? "blocked" : "on"),
    onChange: (cb) => void listeners.push(cb),
    tapSpeaker() {
      if (blocked) resume();
      else apply(toggleMain(settings));
    },
    setChannel: (channel, on) => apply({ ...settings, [channel]: on }),
    gameReady() {
      ready = true;
      void loadWanted();
    },
    unlock: resume,
    play,
    startMusic() {
      musicWanted = true;
      void loadWanted(); // a file that failed to load gets another try
      syncMusic();
    },
    stopMusic(fadeSec) {
      musicWanted = false;
      syncMusic(fadeSec);
    },
    playWin() {
      if (!settings.on || !running()) return;
      stopWin();
      if (!settings.music) play("go");
      else if (buffers.win) win = start(buffers.win, graph!.music, 1, 0, WIN_SEC);
    },
    stopAll() {
      musicWanted = false;
      syncMusic();
      stopEffects();
      stopWin();
    },
    // Hidden: go silent and drop what was playing. Back: carry on with the player's settings.
    visibilityChanged() {
      if (deps.hidden()) {
        clearTimeout(blockedTimer);
        stopEffects(0);
        stopWin(0);
        if (running()) void graph!.ctx.suspend().catch(() => {});
      } else if (graph) resume();
    },
  };
}

/** The real thing, wired to this page. */
export function createPageSound(storage: SoundDeps["storage"]): Sound {
  const sound = createSound({
    storage,
    createContext: () => new AudioContext({ latencyHint: "interactive" }),
    // Decoding here needs no tap and no audio hardware.
    decode: (data) => new OfflineAudioContext(1, 1, 44100).decodeAudioData(data),
    fetchFile: async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(String(r.status));
      return r.arrayBuffer();
    },
    hidden: () => document.hidden,
  });
  document.addEventListener("visibilitychange", () => sound.visibilityChanged());
  // Browsers allow sound only from a tap or key press. The speaker button handles its own.
  const gesture = (e: Event) => {
    if (!(e.target instanceof Element && e.target.closest(".sound-btn"))) sound.unlock();
  };
  for (const type of ["pointerup", "click", "keydown"]) window.addEventListener(type, gesture, true);
  // One soft click for menu buttons. Movement, skills and the speaker stay silent here.
  document.addEventListener("click", (e) => {
    const b = e.target instanceof Element ? e.target.closest("button") : null;
    if (b && !b.disabled && !b.closest(".sound-btn, .skill-btn")) sound.play("button", { tier: TIER.DISTANT });
  });
  return sound;
}
