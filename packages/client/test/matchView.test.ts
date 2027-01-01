// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, Phase, createMatch, type MatchResult, type MatchState, type PlayerSetup } from "@splash-sumo/shared";
import type { MatchSource } from "../src/game/matchSource";
import type { FirstMatchHelp } from "../src/game/firstMatchHelp";

const thrown = vi.fn();
const won = vi.fn();
vi.mock("../src/render/players", () => ({
  createPlayers: () => ({ group: {}, update: vi.fn(), squash: vi.fn(), thrown, won, dispose: vi.fn() }),
}));

const { runMatchView } = await import("../src/game/matchView");

const setups: PlayerSetup[] = [
  { id: "p1", nickname: "A", character: "elephant", isBot: false },
  { id: "p2", nickname: "B", character: "monkey", isBot: false },
];
const RESULT = { winnerId: "p1", placements: [] } as unknown as MatchResult;

/** The source hands over all `events` on the first frame, or one entry per frame with `spread`. */
function harness(localId: string, state: MatchState, events: Array<{ events: unknown[]; state: MatchState }> = [], spread = false, onResult?: (r: MatchResult, perf: unknown) => void, help?: FirstMatchHelp) {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => (frames.push(cb), frames.length));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const gs = {
    scene: { add: vi.fn(), remove: vi.fn() },
    skillFx: { reset: vi.fn(), onEvent: vi.fn(), update: vi.fn() },
    arena: { surfaceHeight: () => 0, update: vi.fn() },
    fx: { bonk: vi.fn(), poof: vi.fn() },
    camera: {},
    shake: vi.fn(),
    updateLava: vi.fn(),
    render: vi.fn(),
  };
  const controls = { setEnabled: vi.fn(), read: vi.fn(() => ({ dirX: 0, dirZ: 0, skill: false })), setSkillState: vi.fn() };
  const hud = {
    setPlayers: vi.fn(), setVisible: vi.fn(), hideResults: vi.fn(), showResults: vi.fn(), countdown: vi.fn(),
    update: vi.fn(), banner: vi.fn(), setFps: vi.fn(),
  };
  const queue = [...events];
  const source: MatchSource = {
    localId,
    advance: () => queue.splice(0, spread ? 1 : queue.length) as never,
    frame: () => ({ prev: state, cur: state, alpha: 1, renderTimeMs: 0 }),
    countdown: () => null,
    dispose: vi.fn(),
  };
  const view = runMatchView(gs as never, controls as never, hud as never, source, { subtitle: () => "sub", actions: [], onResult, help });
  let t = 0;
  const frame = () => frames.shift()!((t += 16));
  return { frame, hud, controls, view, gs, source };
}

describe("matchView", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("I1: shows results from a RESULTS-phase state with a result even without a matchEnd event", () => {
    const st: MatchState = { ...createMatch(1, setups), phase: Phase.RESULTS, result: RESULT };
    const h = harness("p1", st);
    h.frame();
    h.frame();
    // Same pause as after matchEnd, so an online frame that reaches RESULTS early doesn't cut the last fall short.
    vi.advanceTimersByTime(CONFIG.RESULTS_DELAY_MS - 1);
    expect(h.hud.showResults).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(h.hud.showResults).toHaveBeenCalledTimes(1);
    h.view.stop();
  });

  it("I1: a matchEnd event plus a RESULTS state shows results exactly once", () => {
    const st: MatchState = { ...createMatch(1, setups), phase: Phase.RESULTS, result: RESULT };
    const h = harness("p1", st, [{ events: [{ type: "matchEnd", result: RESULT }], state: st }]);
    h.frame();
    h.frame();
    vi.advanceTimersByTime(2000);
    expect(h.hud.showResults).toHaveBeenCalledTimes(1);
    expect(won.mock.calls).toEqual([["p1"]]);
    h.view.stop();
  });

  it("I2: a local id missing from the match renders without throwing and without a skill button", () => {
    const st = createMatch(1, setups);
    const h = harness("ghost", st);
    expect(() => {
      h.frame();
      h.frame();
    }).not.toThrow();
    expect(h.controls.setSkillState).not.toHaveBeenCalled();
    h.view.stop();
  });

  it("draws the skills at the same moment as the fighters, between two states", () => {
    const [prev, cur] = [createMatch(1, setups), createMatch(1, setups)];
    const h = harness("p1", cur);
    h.source.frame = () => ({ prev, cur, alpha: 0.25, renderTimeMs: 40 });
    h.frame();
    const [state, renderTimeMs, , before, alpha] = h.gs.skillFx.update.mock.calls[0]!;
    expect([state, renderTimeMs, before, alpha]).toEqual([cur, 40, prev.players, 0.25]);
    expect(before).toBe(prev.players);
    h.view.stop();
  });

  describe("rivals thrown by a Ground Slam", () => {
    const slam = (hitIds: string[]) => ({ type: "slamImpact", playerId: "p2", x: 1, z: 2, hitIds });
    /** The picture is this long after the landing (ms). */
    function play(match: MatchState, event: ReturnType<typeof slam>, { sinceMs = 0, own = [] as unknown[] } = {}) {
      thrown.mockClear();
      const h = harness("p1", match, [{ events: [], state: match }, { events: [event], state: { ...match, timeMs: -sinceMs } }], true);
      h.source.ownThrow = () => (own.shift() ?? null) as never;
      h.frame();
      const early = [...thrown.mock.calls];
      h.frame();
      h.view.stop();
      return { early, later: thrown.mock.calls.slice(early.length) };
    }

    it("each rival is thrown away from the Tank, when the picture gets to the landing", () => {
      const match = createMatch(1, [...setups, { id: "p3", nickname: "C", character: "turtle", isBot: true }]);
      expect(play(match, slam(["p1", "p3"])).later).toEqual([["p1", 1, 2, 0], ["p3", 1, 2, 0]]);
      expect(play(match, slam(["p1"]), { sinceMs: -20 }).later).toEqual([["p1", 1, 2, -20]]);
      expect(play(match, slam(["p1"]), { sinceMs: 12 }).later).toEqual([["p1", 1, 2, 0]]);
    });

    it("your own fighter is thrown as soon as the push is there, and only once", () => {
      const event = slam(["p1", "p2"]);
      const r = play(createMatch(1, setups), event, { own: [event] });
      expect(r.early).toEqual([["p1", 1, 2]]);
      expect(r.later).toEqual([["p2", 1, 2, 0]]);
    });

    it("the next slam throws your own fighter again", () => {
      const r = play(createMatch(1, setups), slam(["p1"]), { own: [slam(["p1"])] });
      expect(r.early).toHaveLength(1);
      expect(r.later).toHaveLength(1);
    });
  });

  describe("camera and vibration", () => {
    const hit = (attackerId: string, victimId: string) => ({ type: "hit", attackerId, victimId, strength: 12, dirX: 1, dirZ: 0 });
    /** Plays one event list per 16 ms frame. */
    function play(...perFrame: unknown[][]) {
      const vibrate = vi.fn();
      vi.stubGlobal("navigator", { vibrate });
      const st = createMatch(1, setups);
      const h = harness("p1", st, perFrame.map((events) => ({ events, state: st })), true);
      perFrame.forEach(() => h.frame());
      h.view.stop();
      return { shake: h.gs.shake, bonk: h.gs.fx.bonk, vibrate };
    }

    it("a bump never moves the camera; the spark still shows it", () => {
      const r = play([hit("p1", "p2")], [hit("p2", "p1")]);
      expect(r.shake).not.toHaveBeenCalled();
      expect(r.bonk).toHaveBeenCalledTimes(2);
    });

    it("edge shrink, the eruption and another player's fall do not move the camera", () => {
      const r = play([{ type: "edgeShrink", ring: 5 }], [{ type: "eruptionIncoming", targets: [] }], [{ type: "eliminated", playerId: "p2" }]);
      expect(r.shake).not.toHaveBeenCalled();
    });

    it("your own fall and sudden death do", () => {
      const r = play([{ type: "eliminated", playerId: "p1" }], [{ type: "suddenDeath" }]);
      expect(r.shake.mock.calls).toEqual([["fall"], ["suddenDeath"]]);
    });

    it("a run of bumps gives one short pulse about every half second", () => {
      const r = play(...Array.from({ length: 63 }, () => [hit("p1", "p2")])); // 63 frames: 1 s
      expect(r.vibrate.mock.calls).toEqual([[25], [25]]);
    });

    it("bumps between others do not vibrate; your own fall always does", () => {
      const r = play([hit("p2", "p2")], [hit("p1", "p2")], [{ type: "eliminated", playerId: "p1" }]);
      expect(r.vibrate.mock.calls).toEqual([[25], [[60, 40, 90]]]);
    });
  });

  it("hands over the match's frame rate and the local player's skill and rock counts", () => {
    const st: MatchState = { ...createMatch(1, setups), phase: Phase.PLAYING };
    const onResult = vi.fn();
    const h = harness("p1", st, [{
      state: st,
      events: [
        { type: "skillUsed", playerId: "p1", skill: "slam" },
        { type: "skillUsed", playerId: "p2", skill: "dash" },
        { type: "lavaRockThrown", fromId: "p1", targetX: 0, targetZ: 0, landAtMs: 1 },
        { type: "rockImpact", fromId: "p1", x: 0, z: 0, hitIds: ["p2"] },
        { type: "rockImpact", fromId: "p1", x: 0, z: 0, hitIds: [] },
        { type: "matchEnd", result: RESULT },
      ],
    }], false, onResult);
    h.frame();
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledWith(RESULT, { fpsAvg: expect.any(Number), fpsP10: expect.any(Number), skillsUsed: 1, rocksThrown: 1, rocksHit: 1 });
  });

  it("keeps first-match help up to date: events, steering, time, and the end", () => {
    const st: MatchState = { ...createMatch(1, setups), phase: Phase.PLAYING };
    const run = { events: vi.fn(), frame: vi.fn(), stop: vi.fn() };
    const help = { start: vi.fn(() => run) };
    const used = [{ type: "skillUsed", playerId: "p1", skill: "slam" }];
    const h = harness("p1", st, [{ events: used, state: st }], false, undefined, help);
    expect(help.start).toHaveBeenCalledWith({ localId: "p1", camera: h.gs.camera, hud: h.hud, controls: h.controls });
    h.frame();
    h.controls.read.mockReturnValueOnce({ dirX: 0, dirZ: -0.5, skill: false });
    h.frame();
    expect(run.events.mock.calls).toEqual([[used]]);
    expect(run.frame.mock.calls.map(([f]) => [f.steering, f.countingDown])).toEqual([[false, false], [true, false]]);
    expect(run.frame.mock.calls[1]![0]).toMatchObject({ dtMs: 16, state: st });
    h.view.stop();
    expect(run.stop).toHaveBeenCalledTimes(1);
  });
});
