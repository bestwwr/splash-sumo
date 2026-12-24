import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_VISIT, SOUND_KEY, loadSettings, toggleMain } from "../src/audio/settings";
import { MAX_VOICES, TIER, makeRoom, type Voice } from "../src/audio/voices";
import { CUES, MUSIC_LOOP } from "../src/audio/cues.gen";
import { BLOCKED_AFTER_MS, createSound } from "../src/audio/sound";

function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
const saved = (s: object) => memory({ [SOUND_KEY]: JSON.stringify(s) });
const ALL_ON = { on: true, music: true, effects: true };
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** Just enough Web Audio to see what would be heard. */
function rig(storage: ReturnType<typeof memory> | null = memory(), o: { blocked?: boolean } = {}) {
  const env = { blocked: !!o.blocked, hidden: false };
  const fetched: string[] = [];
  const sources: FakeSource[] = [];
  class Param {
    value = 1;
    setValueAtTime = vi.fn((v: number) => void (this.value = v));
    linearRampToValueAtTime = vi.fn();
    cancelScheduledValues = vi.fn();
  }
  class FakeSource {
    buffer: { name: string } | null = null;
    loop = false;
    loopStart = 0;
    loopEnd = 0;
    onended: (() => void) | null = null;
    stopped = false;
    at = 0;
    connect() {}
    start(_when: number, at: number) {
      this.at = at;
      sources.push(this);
    }
    stop() {
      this.stopped = true;
    }
  }
  const ctx = {
    state: "suspended",
    currentTime: 0,
    destination: {},
    onstatechange: null as (() => void) | null,
    createGain: () => ({ gain: new Param(), connect() {} }),
    createDynamicsCompressor: () => ({ threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param(), connect() {} }),
    createBufferSource: () => new FakeSource(),
    async resume() {
      if (env.blocked) return;
      ctx.state = "running";
      ctx.onstatechange?.();
    },
    async suspend() {
      ctx.state = "suspended";
      ctx.onstatechange?.();
    },
  };
  const createContext = vi.fn(() => ctx as unknown as AudioContext);
  const sound = createSound({
    storage,
    createContext,
    fetchFile: async (url) => {
      fetched.push(/effects|music|win/.exec(url.split("/").pop()!)![0]);
      return url as unknown as ArrayBuffer;
    },
    decode: async (d) => ({ name: /effects|music|win/.exec(String(d).split("/").pop()!)![0] }) as unknown as AudioBuffer,
    hidden: () => env.hidden,
  });
  const heard = () => sources.filter((s) => !s.stopped).map((s) => s.buffer!.name);
  return { sound, env, fetched, sources, heard, ctx, createContext };
}

describe("sound settings", () => {
  it("starts off on the first visit, with music and effects ready behind the switch", () => {
    expect(loadSettings(memory())).toEqual({ on: false, music: true, effects: true });
    expect(loadSettings(null)).toEqual(FIRST_VISIT);
    expect(loadSettings(memory({ [SOUND_KEY]: "{broken" }))).toEqual(FIRST_VISIT);
  });
  it("turning sound on with both channels off brings back effects only", () => {
    expect(toggleMain({ on: true, music: false, effects: false })).toEqual({ on: true, music: false, effects: true });
    expect(toggleMain({ on: false, music: true, effects: false })).toEqual({ on: true, music: true, effects: false });
  });
});

describe("voice limit", () => {
  const v = (tier: Voice["tier"], gain = 1) => ({ tier, gain });
  it("a warning takes the place of the least important, quietest sound; nothing is queued", () => {
    const far = v(TIER.DISTANT, 0.4);
    const full = [v(TIER.MINE), v(TIER.DISTANT, 0.8), far, v(TIER.WARNING)];
    expect(full).toHaveLength(MAX_VOICES);
    expect(makeRoom(full, v(TIER.WARNING))).toBe(far);
    expect(makeRoom(full, v(TIER.DISTANT, 0.3))).toBe(false);
    expect(makeRoom(full.slice(1), v(TIER.DISTANT))).toBeNull();
  });
});

describe("audio files", () => {
  it("cues do not overlap", () => {
    const spans = Object.values(CUES);
    for (let i = 1; i < spans.length; i++) expect(spans[i]![0]).toBeGreaterThan(spans[i - 1]![0] + spans[i - 1]![1]);
  });
});

describe("sound engine", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("first visit: silent, nothing downloaded, and Tap to play does not turn sound on", async () => {
    const r = rig();
    r.sound.gameReady();
    r.sound.unlock();
    r.sound.startMusic();
    r.sound.play("hit");
    await flush();
    expect(r.sound.status()).toBe("off");
    expect(r.fetched).toEqual([]);
    expect(r.createContext).not.toHaveBeenCalled();
  });

  it("downloads nothing before the game is ready, then effects before music", async () => {
    const r = rig(saved(ALL_ON));
    r.sound.unlock();
    await flush();
    expect(r.fetched).toEqual([]);
    r.sound.gameReady();
    await flush();
    expect(r.fetched[0]).toBe("effects");
    expect(r.fetched).toHaveLength(3);
  });

  it("downloads only what is switched on", async () => {
    const r = rig(saved({ on: true, music: false, effects: true }));
    r.sound.gameReady();
    await flush();
    expect(r.fetched).toEqual(["effects"]);
  });

  it("turning sound on mid-match loads it and joins the music; muting silences everything and is remembered", async () => {
    const store = memory();
    const r = rig(store);
    r.sound.gameReady();
    r.sound.startMusic();
    r.sound.tapSpeaker();
    await flush();
    expect(r.sound.status()).toBe("on");
    expect(r.heard()).toEqual(["music"]);
    expect(r.sources[0]).toMatchObject({ loop: true, loopStart: MUSIC_LOOP.start, loopEnd: MUSIC_LOOP.end });
    r.sound.play("rumble");
    expect(r.heard()).toEqual(["music", "effects"]);
    r.sound.tapSpeaker();
    expect(r.heard()).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(r.ctx.state).toBe("suspended");
    expect(loadSettings(store).on).toBe(false);
    // Reopened: still silent.
    const again = rig(store);
    again.sound.gameReady();
    again.sound.unlock();
    await flush();
    expect(again.sound.status()).toBe("off");
    expect(again.fetched).toEqual([]);
  });

  it("remembers music off, and never plays it", async () => {
    const store = saved(ALL_ON);
    rig(store).sound.setChannel("music", false);
    const r = rig(store);
    r.sound.gameReady();
    r.sound.unlock();
    r.sound.startMusic();
    await flush();
    expect(r.sound.settings()).toEqual({ on: true, music: false, effects: true });
    expect(r.heard()).toEqual([]);
    r.sound.playWin(); // effects only: the short GO! chime instead of the jingle
    expect(r.heard()).toEqual(["effects"]);
    expect(r.sources[0]!.at).toBe(CUES.go[0]);
  });

  it("blocked by the browser: says so, keeps the player's choice, and works on the next speaker tap", async () => {
    const store = saved(ALL_ON);
    const r = rig(store, { blocked: true });
    r.sound.gameReady();
    r.sound.unlock();
    await flush();
    expect(r.sound.status()).toBe("on");
    await vi.advanceTimersByTimeAsync(BLOCKED_AFTER_MS);
    expect(r.sound.status()).toBe("blocked");
    r.sound.play("hit");
    expect(r.heard()).toEqual([]);
    expect(loadSettings(store).on).toBe(true);
    r.env.blocked = false;
    r.sound.tapSpeaker();
    await flush();
    expect(r.sound.status()).toBe("on");
    expect(loadSettings(store).on).toBe(true);
    expect(r.heard()).toEqual([]); // the missed hit is not replayed
  });

  it("goes quiet in the background and comes back by itself, without old effects", async () => {
    const r = rig(saved(ALL_ON));
    r.sound.gameReady();
    r.sound.unlock();
    r.sound.startMusic();
    await flush();
    r.sound.play("rumble");
    r.env.hidden = true;
    r.sound.visibilityChanged();
    await flush();
    expect(r.ctx.state).toBe("suspended");
    expect(r.heard()).toEqual(["music"]);
    r.env.hidden = false;
    r.sound.visibilityChanged();
    await flush();
    expect(r.ctx.state).toBe("running");
    expect(r.heard()).toEqual(["music"]);
  });

  it("muted while in the background or not: coming back never unmutes", async () => {
    const r = rig(saved(ALL_ON));
    r.sound.gameReady();
    r.sound.unlock();
    await flush();
    r.sound.tapSpeaker();
    await vi.advanceTimersByTimeAsync(200);
    r.env.hidden = true;
    r.sound.visibilityChanged();
    r.env.hidden = false;
    r.sound.visibilityChanged();
    await flush();
    expect(r.ctx.state).toBe("suspended");
  });

  it("never sounds more than four effects at once, and a replay cuts them all", async () => {
    const r = rig(saved(ALL_ON));
    r.sound.gameReady();
    r.sound.unlock();
    await flush();
    r.sound.startMusic();
    for (let i = 0; i < 7; i++) r.sound.play("hit", { tier: TIER.NEARBY });
    r.sound.play("rumble", { tier: TIER.WARNING });
    expect(r.heard().filter((n) => n === "effects")).toHaveLength(MAX_VOICES);
    expect(r.sources.at(-1)!.at).toBe(CUES.rumble[0]);
    r.sound.stopAll();
    expect(r.heard()).toEqual([]);
  });

  it("a download that fails stays silent and is tried again for the next match", async () => {
    let ok = false;
    const sound = createSound({
      storage: saved(ALL_ON),
      createContext: () => {
        throw new Error("no audio here");
      },
      fetchFile: vi.fn(async () => {
        if (!ok) throw new Error("offline");
        return new ArrayBuffer(1);
      }),
      decode: async () => ({}) as AudioBuffer,
      hidden: () => false,
    });
    sound.gameReady();
    expect(() => sound.unlock()).not.toThrow();
    await flush();
    ok = true;
    expect(() => sound.startMusic()).not.toThrow();
    await flush();
    expect(() => sound.play("hit")).not.toThrow();
  });
});
