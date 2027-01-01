import { describe, expect, it, vi } from "vitest";
import { CONFIG, Phase, SkillPhase, TileState, createMatch, hexToWorld, type MatchResult, type PlayerSetup, type SimEvent } from "@splash-sumo/shared";
import { createMatchCues, offerPuff } from "../src/audio/matchCues";
import type { Cue, PlayOptions, Sound } from "../src/audio/sound";
import { TIER } from "../src/audio/voices";

const setups: PlayerSetup[] = [
  { id: "me", nickname: "Me", character: "elephant", isBot: false },
  { id: "r1", nickname: "R1", character: "elephant", isBot: true },
  { id: "r2", nickname: "R2", character: "monkey", isBot: true },
];

function rig(localId = "me") {
  const log: string[] = [];
  const opts: Array<PlayOptions | undefined> = [];
  const sound = {
    play: vi.fn((c: Cue, o?: PlayOptions) => {
      log.push(c);
      opts.push(o);
      return () => log.push(`stop ${c}`);
    }),
    startMusic: vi.fn(() => log.push("music")),
    stopMusic: vi.fn(() => log.push("music off")),
    playWin: vi.fn(() => log.push("win")),
    stopAll: vi.fn(() => log.push("cut")),
  };
  const state = createMatch(1, setups);
  state.phase = Phase.PLAYING;
  state.timeMs = 1000;
  const [me, r1, r2] = state.players as [(typeof state.players)[0], (typeof state.players)[0], (typeof state.players)[0]];
  Object.assign(me, { x: 0, z: 0 });
  Object.assign(r1, { x: 1, z: 0 });
  Object.assign(r2, { x: -5, z: 0 });
  const cues = createMatchCues(sound as unknown as Sound, localId);
  const ev = (...e: SimEvent[]) => cues.events(e, state);
  const take = () => log.splice(0);
  return { cues, state, me, r1, r2, ev, take, opts, sound };
}
const result = (o: Partial<MatchResult>) =>
  ({ winnerId: "r1", draw: false, durationMs: 1, placements: [{ playerId: "r1", place: 1 }, { playerId: "me", place: 2 }], ...o }) as MatchResult;

describe("match cues", () => {
  it("counts down, then GO! brings in the music once", () => {
    const r = rig();
    for (const n of [3, 2, 1, "GO!", null] as const) r.cues.countdown(n);
    r.cues.frame(r.state);
    expect(r.take()).toEqual(["tick", "tick", "tick", "go", "music"]);
  });

  it("rejoining a running match brings the music back without a countdown", () => {
    const r = rig();
    r.cues.frame(r.state);
    r.cues.frame(r.state);
    expect(r.take()).toEqual(["music"]);
  });

  it("one hit sound per pair per 100 ms, louder for a harder shove", () => {
    const r = rig();
    const hit = (strength: number): SimEvent => ({ type: "hit", attackerId: "me", victimId: "r1", strength });
    r.ev(hit(1), hit(1), { type: "hit", attackerId: "r1", victimId: "me", strength: 1 });
    expect(r.take()).toEqual(["hit"]);
    r.state.timeMs += 120;
    r.ev(hit(8));
    expect(r.opts[1]!.db!).toBeGreaterThan(r.opts[0]!.db!);
    expect(r.opts[1]!.tier).toBe(TIER.MINE);
  });

  it("bouncing off Shell replaces the bonk", () => {
    const r = rig();
    Object.assign(r.r1, { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 900 });
    r.ev({ type: "skillUsed", playerId: "r1", skill: "shell" }, { type: "hit", attackerId: "me", victimId: "r1", strength: 4 });
    expect(r.take()).toEqual(["shell", "shellBounce"]);
  });

  it("distant rivals are quieter and less important", () => {
    const r = rig();
    r.ev({ type: "fall", playerId: "r2" }, { type: "fall", playerId: "r1" }, { type: "fall", playerId: "me" });
    expect(r.opts.map((o) => o!.tier)).toEqual([TIER.DISTANT, TIER.NEARBY, TIER.MINE]);
    expect(r.opts[0]!.db).toBe(-8);
  });

  it("a Slam winds up, then lands with one sound however many it hits", () => {
    const r = rig();
    r.r1.skillPhase = SkillPhase.WINDUP;
    r.ev({ type: "skillUsed", playerId: "r1", skill: "slam" });
    r.cues.frame(r.state);
    expect(r.opts[0]).toMatchObject({ tier: TIER.WARNING, duck: true });
    r.ev({ type: "slamImpact", playerId: "r1", x: 1, z: 0, hitIds: ["me", "r2"] });
    expect(r.take()).toEqual(["slamWindup", "music", "stop slamWindup", "slam"]);
  });

  it("Pardon Me makes one puff on its release, whoever it hits, and none without the fighter on trial", () => {
    const r = rig();
    const spray = (playerId: string, x: number, hitIds: string[]): SimEvent => ({ type: "sprayImpact", playerId, x, z: 0, facing: 0, hitIds });
    r.ev({ type: "skillUsed", playerId: "me", skill: "spray" }, spray("me", 0, []));
    expect(r.take()).toEqual([]);
    offerPuff("puff" as never);
    r.ev({ type: "skillUsed", playerId: "me", skill: "spray" });
    expect(r.take()).toEqual([]);
    r.ev(spray("me", 0, []), spray("r1", 1, ["me", "r2"]), spray("r2", -5, []));
    expect(r.take()).toEqual(["puff", "puff", "puff"]);
    expect(r.opts.map((o) => o?.tier)).toEqual([TIER.MINE, TIER.NEARBY, TIER.DISTANT]);
  });

  it("a cancelled Slam stops its wind-up, but one that has not shown up yet keeps going", () => {
    const r = rig();
    r.ev({ type: "skillUsed", playerId: "r1", skill: "slam" });
    r.cues.frame(r.state);
    expect(r.take()).toEqual(["slamWindup", "music"]);
    r.r1.skillPhase = SkillPhase.WINDUP;
    r.cues.frame(r.state);
    expect(r.take()).toEqual([]);
    r.r1.fallingMs = 10;
    r.cues.frame(r.state);
    expect(r.take()).toEqual(["stop slamWindup"]);
  });

  it("an eruption rumbles for its whole warning and one blast cuts it, whatever the number of bombs", () => {
    const r = rig();
    const targets = [{ x: 0, z: 0 }, { x: 1, z: 1 }];
    r.ev({ type: "eruptionIncoming", targets, impactAtMs: r.state.timeMs + CONFIG.ERUPTION_TELEGRAPH_MS });
    expect(r.opts[0]).toMatchObject({ tier: TIER.WARNING, duck: true, from: 0 });
    r.ev({ type: "eruptionImpact", targets, hitIds: ["me", "r1"] });
    expect(r.take()).toEqual(["rumble", "stop rumble", "bombs"]);
  });

  it("joining an eruption late starts the rumble part-way, still ending on the impact", () => {
    const r = rig();
    r.ev({ type: "eruptionIncoming", targets: [], impactAtMs: r.state.timeMs + 500 });
    expect(r.opts[0]!.from).toBeCloseTo(1);
  });

  it("cracking tiles: one sound for a ripple, but always for the tile under you", () => {
    const r = rig();
    const at = (i: number) => hexToWorld(r.state.tiles[i]!);
    const crack = (i: number) => Object.assign(r.state.tiles[i]!, { state: TileState.WARNING, changedAtMs: r.state.timeMs });
    r.cues.frame(r.state);
    r.take();
    const n = r.state.tiles.length;
    [1, 2, 3].forEach((k) => crack(n - k));
    r.cues.frame(r.state);
    r.cues.frame(r.state);
    expect(r.take()).toEqual(["crack"]);
    r.state.timeMs += 50;
    crack(n - 5); // same ripple, too soon
    r.cues.frame(r.state);
    expect(r.take()).toEqual([]);
    Object.assign(r.me, at(10));
    crack(10);
    r.cues.frame(r.state);
    expect(r.take()).toEqual(["crack"]);
    expect(r.opts.at(-1)).toMatchObject({ tier: TIER.WARNING, duck: true });
  });

  it("warnings missed in the background stay silent", () => {
    const r = rig();
    r.cues.frame(r.state);
    r.take();
    r.state.timeMs += 3000;
    Object.assign(r.state.tiles[0]!, { state: TileState.WARNING, changedAtMs: r.state.timeMs - 900 });
    r.cues.frame(r.state);
    expect(r.take()).toEqual([]);
  });

  it("only your own throw is heard; a rock that hits nobody lands softer", () => {
    const r = rig();
    const thrown = (fromId: string): SimEvent => ({ type: "lavaRockThrown", fromId, targetX: 0, targetZ: 0, landAtMs: 0 });
    r.ev(thrown("r1"), thrown("me"));
    expect(r.take()).toEqual(["throw"]);
    r.ev({ type: "rockImpact", fromId: "me", x: 0, z: 0, hitIds: ["r1"] }, { type: "rockImpact", fromId: "me", x: 0, z: 0, hitIds: [] });
    expect(r.opts[2]!.db!).toBeLessThan(r.opts[1]!.db!);
  });

  it("the match end stops combat sounds and music; the standings bring exactly one outcome", () => {
    const r = rig();
    r.ev({ type: "eruptionIncoming", targets: [], impactAtMs: 2500 }, { type: "matchEnd", result: result({}) }, { type: "fall", playerId: "me" });
    expect(r.take()).toEqual(["rumble", "stop rumble", "music off"]);
    r.cues.results(result({}));
    r.cues.results(result({}));
    expect(r.take()).toEqual(["lose"]);
    r.cues.stop();
    expect(r.take()).toEqual(["cut"]);
  });

  it("win, draw and spectator each get their own ending, and a draw never sounds like a win", () => {
    const outcome = (o: Partial<MatchResult>, id = "me") => {
      const r = rig(id);
      r.cues.results(result(o));
      return r.take().at(-1);
    };
    expect(outcome({ winnerId: "me", placements: [{ playerId: "me", place: 1 }] as never })).toBe("win");
    expect(outcome({ winnerId: "me", draw: true, placements: [{ playerId: "me", place: 1 }] as never })).toBe("button");
    expect(outcome({}, "ghost")).toBe("button");
  });
});
