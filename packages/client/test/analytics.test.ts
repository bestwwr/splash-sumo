// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EliminationCause, type MatchResult } from "@splash-sumo/shared";
import { ANALYTICS_ID_KEY, REMATCH_WINDOW_MS, SESSION_IDLE_MS, createGameAnalytics, type MatchInfo, type MatchPerf } from "../src/analytics/analytics";
import { startAnalytics } from "../src/analytics/browser";
import { analyticsConfig, trackingRefused } from "../src/analytics/config";
import { safeProps, type SafeProps } from "../src/analytics/events";
import { fpsStats } from "../src/analytics/fps";
import { createTransport } from "../src/analytics/transport";

const PERF: MatchPerf = { fpsAvg: 60, fpsP10: 48, skillsUsed: 3, rocksThrown: 2, rocksHit: 1 };
const RESULT: MatchResult = {
  draw: false,
  winnerId: "bot1",
  durationMs: 61_234.5,
  placements: [
    { playerId: "bot1", place: 1, cause: EliminationCause.NONE, byId: null },
    { playerId: "you", place: 2, cause: EliminationCause.SHOVE, byId: "bot1" },
  ],
};
const solo = (seed: number): MatchInfo => ({
  mode: "solo", seed, series: "solo", character: "monkey", difficulty: "easy", humans: 1, bots: 3, viaInvite: false,
});

function memory(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

function setup(storage: ReturnType<typeof memory> | null = memory()) {
  const sent: Array<{ event: string; id: string; props: SafeProps }> = [];
  let now = 1_000_000;
  let n = 0;
  const make = () =>
    createGameAnalytics({
      storage,
      transport: { add: (event, id, props) => void sent.push({ event, id, props }), flush: vi.fn() },
      appEnv: "staging",
      deviceType: "touch",
      now: () => now,
      uuid: () => `id-${++n}`,
    });
  return {
    a: make(), reload: make, sent, storage,
    wait: (ms: number) => (now += ms),
    names: () => sent.map((e) => e.event),
    of: (event: string) => sent.filter((e) => e.event === event),
  };
}

describe("analytics config", () => {
  const key = "phc_test";
  it("is on only for prod and staging builds with a key", () => {
    expect(analyticsConfig({ VITE_APP_ENV: "prod" })).toBeNull();
    expect(analyticsConfig({ VITE_APP_ENV: "prod", VITE_POSTHOG_KEY: " " })).toBeNull();
    expect(analyticsConfig({ VITE_POSTHOG_KEY: key })).toBeNull();
    expect(analyticsConfig({ VITE_APP_ENV: "pr", VITE_POSTHOG_KEY: key })).toBeNull();
    expect(analyticsConfig({ VITE_APP_ENV: "prod", VITE_POSTHOG_KEY: key })).toEqual({ key, host: "https://eu.i.posthog.com", appEnv: "prod" });
    expect(analyticsConfig({ VITE_APP_ENV: "staging", VITE_POSTHOG_KEY: key, VITE_POSTHOG_HOST: "https://us.i.posthog.com/" })).toEqual({
      key, host: "https://us.i.posthog.com", appEnv: "staging",
    });
  });
  it("respects Global Privacy Control and Do Not Track", () => {
    expect(trackingRefused({ globalPrivacyControl: true })).toBe(true);
    expect(trackingRefused({ doNotTrack: "1" })).toBe(true);
    expect(trackingRefused({ doNotTrack: null })).toBe(false);
  });
});

describe("what is sent", () => {
  it("drops everything not on the allow-list, and free text in allowed properties", () => {
    const extra = { via: "link", nickname: "Ann", room_code: "ABCD", email: "a@b.c" } as never;
    expect(safeProps("room_joined", extra)).toEqual({ via: "link" });
    expect(safeProps("room_joined", { via: "https://x.y/?room=ABCD" } as never)).toEqual({});
  });

  it("sends exactly these properties for a match, with no person profile, location or IP", () => {
    const t = setup();
    t.a.matchStart(solo(1));
    t.a.matchEnd(solo(1), "you", RESULT, true, PERF);
    const common = {
      session_id: "id-2", app_env: "staging", $process_person_profile: false, $geoip_disable: true, $ip: "0.0.0.0",
    };
    const match = { mode: "solo", character: "monkey", bot_difficulty: "easy", humans_count: 1, bots_count: 3, match_number: 1 };
    expect(t.sent).toEqual([
      { event: "session_start", id: "id-1", props: { device_type: "touch", ...common } },
      { event: "match_start", id: "id-1", props: { ...match, is_rematch: false, via_invite: false, ...common } },
      {
        event: "match_end", id: "id-1",
        props: {
          ...match, placement: 2, draw: false, eliminated_by: "shove", duration_ms: 61235, winner_is_bot: true,
          fps_avg: 60, fps_p10: 48, skills_used: 3, rocks_thrown: 2, rocks_hit: 1, ...common,
        },
      },
    ]);
  });
});

describe("player ID", () => {
  it("is its own random ID, kept between visits, and never the room rejoin token", () => {
    const t = setup(memory({ "splashsumo.playerToken": "secret", "splashsumo.anonId": "secret" }));
    t.a.opened(false);
    t.reload().roomCreated();
    expect(t.sent.map((e) => e.id)).toEqual(["id-1", "id-1"]);
    expect(JSON.stringify(t.sent)).not.toContain("secret");
  });
  it("changes after log out or delete account", () => {
    const t = setup();
    t.a.opened(false);
    t.a.reset();
    t.a.opened(false);
    expect(new Set(t.sent.map((e) => e.id)).size).toBe(2);
    expect(t.names()).toEqual(["session_start", "session_start"]);
  });
  it("sends nothing when the ID can't be saved", () => {
    const blocked = { ...memory(), setItem: () => { throw new Error("quota"); } };
    const t = setup(blocked);
    expect(() => t.a.matchStart(solo(1))).not.toThrow();
    expect(t.sent).toEqual([]);
    const none = setup(null);
    none.a.matchStart(solo(1));
    expect(none.sent).toEqual([]);
  });
});

describe("sessions", () => {
  it("continues over a reload and restarts after 30 idle minutes, with match numbers starting over", () => {
    const t = setup();
    t.a.matchStart(solo(1));
    t.wait(SESSION_IDLE_MS - 1);
    t.reload().matchStart(solo(2));
    t.wait(SESSION_IDLE_MS);
    t.a.matchStart(solo(3));
    expect(t.names()).toEqual(["session_start", "match_start", "match_start", "session_start", "match_start"]);
    expect(t.of("match_start").map((e) => e.props.match_number)).toEqual([1, 2, 1]);
    const ids = t.of("match_start").map((e) => e.props.session_id);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
  });
  it("recovers from a damaged saved session", () => {
    const t = setup(memory({ "splashsumo.analyticsSession": "{oops" }));
    t.a.opened(true);
    expect(t.names()).toEqual(["session_start", "invite_opened"]);
  });
});

describe("rematches", () => {
  const rematches = (t: ReturnType<typeof setup>) => t.of("match_start").map((e) => e.props.is_rematch);

  it("counts the next match only after a finished one, within five minutes", () => {
    const t = setup();
    t.a.matchStart(solo(1)); // left before the end
    t.a.matchStart(solo(2));
    t.a.matchEnd(solo(2), "you", RESULT, true, PERF);
    t.wait(REMATCH_WINDOW_MS);
    t.a.matchStart(solo(3));
    t.a.matchEnd(solo(3), "you", RESULT, true, PERF);
    t.wait(REMATCH_WINDOW_MS + 1);
    t.a.matchStart(solo(4));
    expect(rematches(t)).toEqual([false, false, true, false]);
  });
  it("does not take a normal match after Big Splash for a rematch", () => {
    const t = setup();
    const splash = (seed: number): MatchInfo => ({ ...solo(seed), mode: "big_splash", series: "big_splash", difficulty: null, bots: 5 });
    for (const seed of [1, 2]) {
      t.a.matchStart(splash(seed));
      t.a.teamMatchEnd(splash(seed), { outcome: "won", durationMs: 120_000 }, PERF);
    }
    t.a.matchStart(solo(3));
    expect(rematches(t)).toEqual([false, true, false]);
  });
  it("needs the same series: another room, or solo after online, is not a rematch", () => {
    const t = setup();
    const online = (seed: number, series: string): MatchInfo => ({ ...solo(seed), mode: "online", series });
    t.a.matchStart(online(1, "room-1"));
    t.a.matchEnd(online(1, "room-1"), "you", RESULT, true, PERF);
    t.a.matchStart(online(2, "room-1"));
    t.a.matchEnd(online(2, "room-1"), "you", RESULT, true, PERF);
    t.a.matchStart(online(3, "room-2"));
    t.a.matchEnd(online(3, "room-2"), "you", RESULT, true, PERF);
    t.a.matchStart(solo(4));
    expect(rematches(t)).toEqual([false, true, false, false]);
  });
  it("counts a match once when the player reconnects into it or its results, even after a reload", () => {
    const t = setup();
    t.a.matchStart(solo(1));
    t.reload().matchStart(solo(1));
    t.a.matchEnd(solo(1), "you", RESULT, true, PERF);
    t.reload().matchStart(solo(1));
    t.reload().matchEnd(solo(1), "you", RESULT, true, PERF);
    expect(t.names()).toEqual(["session_start", "match_start", "match_end"]);
  });
});

describe("transport", () => {
  const CFG = { key: "phc_test", host: "https://eu.example", appEnv: "prod" as const };
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function sender(answer: () => Promise<Response>) {
    let online = true;
    let n = 0;
    const fetch = vi.fn((_url: string, _init: RequestInit) => answer());
    const t = createTransport(CFG, { fetch: fetch as never, now: () => Date.now(), uuid: () => `u${++n}`, online: () => online });
    const bodies = () => fetch.mock.calls.map((c) => JSON.parse(String(c[1].body)) as { api_key: string; batch: Array<{ uuid: string }> });
    return { t, fetch, bodies, setOnline: (v: boolean) => (online = v) };
  }
  const ok = async () => new Response("{}", { status: 200 });

  it("groups events, without cookies or a referrer", async () => {
    const s = sender(ok);
    s.t.add("a", "p", { x: 1 });
    s.t.add("b", "p", {});
    expect(s.fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = s.fetch.mock.calls[0]!;
    expect(url).toBe("https://eu.example/batch/");
    expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", keepalive: true });
    expect(s.bodies()[0]).toMatchObject({ api_key: "phc_test", batch: [{ event: "a", distinct_id: "p", properties: { x: 1 } }, { event: "b" }] });
  });

  it("retries with the same uuid after a failure", async () => {
    let calls = 0;
    const s = sender(async () => (++calls === 1 ? new Response("", { status: 503 }) : ok()));
    s.t.add("a", "p", {});
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.bodies().map((b) => b.batch.map((e) => e.uuid))).toEqual([["u1"], ["u1"]]);
  });

  it("stops asking after five failures (ad blocker) and never throws", async () => {
    const s = sender(async () => { throw new TypeError("blocked"); });
    for (let i = 0; i < 40; i++) {
      s.t.add("a", "p", {});
      await vi.advanceTimersByTimeAsync(60_000);
    }
    expect(s.fetch).toHaveBeenCalledTimes(5);
  });

  it("does not repeat a request the server calls invalid", async () => {
    const s = sender(async () => new Response("", { status: 400 }));
    s.t.add("a", "p", {});
    await vi.advanceTimersByTimeAsync(300_000);
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });

  it("waits while offline, then sends on flush", async () => {
    const s = sender(ok);
    s.setOnline(false);
    s.t.add("a", "p", {});
    await vi.advanceTimersByTimeAsync(600_000);
    expect(s.fetch).not.toHaveBeenCalled();
    s.setOnline(true);
    s.t.flush();
    expect(s.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("startAnalytics", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });
  const CFG = { key: "phc_test", host: "https://eu.example", appEnv: "prod" as const };

  it("without a key: no ID is made and nothing is requested", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const a = startAnalytics(null);
    a.opened(true);
    a.flush();
    expect(localStorage.getItem(ANALYTICS_ID_KEY)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
  it("with a key: sends when the page is hidden", () => {
    const f = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", f);
    startAnalytics(CFG).opened(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("stays silent when the browser asks not to be tracked", () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    vi.stubGlobal("navigator", { globalPrivacyControl: true, onLine: true });
    startAnalytics(CFG).opened(true);
    window.dispatchEvent(new Event("pagehide"));
    expect(f).not.toHaveBeenCalled();
  });
});

describe("fpsStats", () => {
  it("gives the average and the slowest tenth", () => {
    expect(fpsStats([])).toEqual({ fpsAvg: 0, fpsP10: 0 });
    expect(fpsStats([...Array(8).fill(10), 50, 50])).toEqual({ fpsAvg: 56, fpsP10: 20 });
  });
});
