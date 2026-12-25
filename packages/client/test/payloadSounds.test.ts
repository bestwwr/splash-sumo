import { describe, expect, it, vi } from "vitest";
import { EliminationCause, TileState } from "@splash-sumo/shared";
import {
  createPayloadMatch,
  PAYLOAD,
  pathPoint,
  pickPayloadTeams,
  type PayloadEvent,
  type PayloadMatch,
  type PayloadRound,
  type RoundResult,
  type Team,
} from "@splash-sumo/shared/src/payload";
import type { Cue, PlayOptions, Sound } from "../src/audio/sound";
import { TIER } from "../src/audio/voices";
import { YOU } from "../src/payload/solo";
import { createSounds } from "../src/payload/sounds";

const [US, THEM] = [0, 1] as const;
const COUNTDOWN = ["tick", "tick", "tick", "go", "music"];

const stopped = (team: Team, meters: number): RoundResult => ({ team, home: false, meters, seconds: 60 });
const splash: PayloadEvent = { type: "eliminated", playerId: "bot1", cause: EliminationCause.SHOVE, byId: YOU };

/** A match without rules: a test says how it looks in the next picture, and gets back what one hears then. */
function newMatch() {
  const heard: string[] = [];
  const hear = (what: string) => () => void heard.push(what);
  const play = vi.fn((cue: Cue, _?: PlayOptions) => {
    heard.push(cue);
    return hear(`stop ${cue}`);
  });
  const playSounds = createSounds({ play, startMusic: hear("music"), stopMusic: hear("music off"), playWin: hear("win") } as Partial<Sound> as Sound);
  let match = createPayloadMatch(1, pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "monkey" }), US);

  function next(change: Partial<PayloadMatch> = {}, events: PayloadEvent[] = [], count: number | "GO!" | null = null): string[] {
    match = { ...match, ...change };
    playSounds(match, events.length > 0 ? [{ events, match }] : [], count);
    return heard.splice(0);
  }
  return {
    next,
    /** The options of the last sound. */
    how: () => play.mock.lastCall![1],
    change: (round: Partial<PayloadRound>) => next({ round: { ...match.round, ...round } }),
    countDown: (change: Partial<PayloadMatch> = {}) =>
      ([3, 3, 2, 1, "GO!", "GO!", null] as const).flatMap((count) => next({ phase: "round", ...change }, [], count)),
    round: () => match.round,
  };
}

describe("the sounds of the payload mode", () => {
  it("count down before each round, and there is music from GO! until it ends", () => {
    const { next, countDown } = newMatch();
    expect(countDown()).toEqual(COUNTDOWN);
    expect(next({ phase: "break" })).toEqual(["music off"]);
    expect(next()).toEqual([]);
    expect(countDown()).toEqual(COUNTDOWN);
    expect(next({ phase: "over" })).toEqual(["music off"]);
  });

  it("are those of today's game, up to the last moment of a round, and then it is quiet", () => {
    const { next, countDown } = newMatch();
    for (const _ of ["first", "second"]) {
      countDown();
      expect(next({}, [splash])).toEqual(["lava"]);
      expect(next({ phase: "break" }, [splash])).toEqual(["lava", "music off"]);
      expect(next({}, [splash])).toEqual([]);
    }
  });

  it("warn of tiles that are about to sink, with one sound for several of them", () => {
    const { change, countDown, round } = newMatch();
    const crackAt = (timeMs: number, tile: number) => {
      const tiles = round().tiles.map((t, i) => (i === tile ? { ...t, state: TileState.WARNING, changedAtMs: timeMs } : t));
      return change({ timeMs, tiles });
    };
    countDown();
    expect(crackAt(5000, 0)).toEqual(["crack"]);
    expect(crackAt(5100, 1)).toEqual([]);
    expect(crackAt(6000, 2)).toEqual(["crack"]);
  });

  it("are loud near the player, and near the tub for whoever is out", () => {
    const { next, how, change, countDown, round } = newMatch();
    const slamAt = ({ x, z }: { x: number; z: number }) => {
      expect(next({}, [{ type: "slamImpact", playerId: "bot1", x, z, hitIds: [] }])).toEqual(["slam"]);
      return how();
    };
    const [near, far] = [{ tier: TIER.NEARBY, db: 0 }, { tier: TIER.DISTANT, db: -8 }];
    const me = round().players.find((p) => p.id === YOU)!;
    const tubAt = 15;
    countDown();
    change({ tubAt });
    expect(slamAt(me)).toEqual(near);
    expect(slamAt(pathPoint(tubAt))).toEqual(far);
    change({ players: round().players.map((p) => (p.id === YOU ? { ...p, alive: false } : p)) });
    expect(slamAt(me)).toEqual(far);
    expect(slamAt(pathPoint(tubAt))).toEqual(near);
  });

  it("ring a bell once when extra time begins, in either round", () => {
    const { next, how, countDown } = newMatch();
    for (const _ of ["first", "second"]) {
      countDown({ pusherAtMs: -1 });
      expect(next({ pusherAtMs: PAYLOAD.ROUND_MS - 1 })).toEqual([]);
      expect(next({ pusherAtMs: PAYLOAD.ROUND_MS })).toEqual(["suddenDeath"]);
      expect(how()).toEqual({ tier: TIER.WARNING, duck: true });
      expect(next({ pusherAtMs: PAYLOAD.ROUND_MS + 500 })).toEqual([]);
      expect(next({ phase: "break" })).toEqual(["music off"]);
    }
  });

  it("do not ring it when the tub gets home in that very moment", () => {
    const { next, countDown } = newMatch();
    countDown();
    expect(next({ phase: "break", pusherAtMs: PAYLOAD.ROUND_MS })).toEqual(["music off"]);
  });

  it.each([
    ["the player's team wins", stopped(THEM, 11.9), "win"],
    ["the rivals win", stopped(THEM, 12.1), "lose"],
    ["nobody wins", stopped(THEM, 12), "button"], // the soft click of a button, a bit louder than usual
  ])("say once, as soon as it is clear, that %s", (_, second, outcome) => {
    const { next, how, countDown } = newMatch();
    const first = stopped(US, 12);
    for (const _ of ["first match", "rematch"]) {
      countDown({ results: [] });
      expect(next({ phase: "break", results: [first] })).toEqual(["music off"]);
      countDown();
      expect(next({ phase: "ride", results: [first, second] })).toEqual(["music off", outcome]);
      expect(next({ phase: "over" })).toEqual([]);
      if (outcome === "button") expect(how()).toEqual({ db: 4 });
    }
  });
});
