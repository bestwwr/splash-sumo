import { afterEach, describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config";
import { hexKey, worldToHex } from "../../src/hex";
import {
  createPayloadRound,
  isPath,
  PAYLOAD,
  pathPoint,
  stepPayloadRound,
  type PayloadEvent,
  type PayloadRound,
  type PayloadSetup,
  type Team,
} from "../../src/payload";
import { createMatch, step } from "../../src/simulation";
import type { Inputs } from "../../src/types";
import { openRound, randomThumbs, TEAMS } from "./helpers";

describe("the start of a round", () => {
  it.each([0, 1] as const)("team %i pushes: it starts 4 m behind the tub, the other team right in front of it", (pushing) => {
    const round = createPayloadRound(1, TEAMS, pushing);
    expect(round).toMatchObject({ pushing, tubAt: 0, tubSpeed: 0, tick: -900, timeMs: -30_000 });
    for (const team of [0, 1] as const) {
      const line = pathPoint(team === pushing ? -4 : 1.8);
      const toTub = team === pushing ? 1 : -1;
      const row = round.players.filter((p) => p.team === team);
      const places = row.map((p) => ({
        ahead: (p.x - line.x) * line.dirX + (p.z - line.z) * line.dirZ,
        aside: (p.z - line.z) * line.dirX - (p.x - line.x) * line.dirZ,
        // 1 = looks straight at the other team
        look: toTub * (Math.sin(p.facing) * line.dirX + Math.cos(p.facing) * line.dirZ),
      }));
      expect(places.map((p) => Object.values(p).map((v) => +v.toFixed(6) + 0))).toEqual([[0, 0, 1], [0, 1.5, 1], [0, -1.5, 1]]);
    }
  });

  it("everybody stands on a tile that never breaks, and nobody touches", () => {
    const { players, tiles } = createPayloadRound(1, TEAMS, 0);
    const path = new Set(tiles.filter(isPath).map((t) => hexKey(t.q, t.r)));
    players.forEach((p, i) => {
      const h = worldToHex(p.x, p.z);
      expect(path.has(hexKey(h.q, h.r))).toBe(true);
      for (const o of players.slice(i + 1)) expect(Math.hypot(o.x - p.x, o.z - p.z)).toBeGreaterThan(2 * CONFIG.PLAYER_RADIUS);
    });
  });

  it("keeps everyone's name, fighter and team", () => {
    const { players } = createPayloadRound(1, TEAMS, 1);
    expect(players.map(({ id, nickname, character, isBot, team }) => ({ id, nickname, character, isBot, team }))).toEqual(TEAMS);
  });
});

describe("a round", () => {
  const duel = (team: Team, a: PayloadSetup["character"], b: PayloadSetup["character"]): PayloadSetup[] => [
    { id: "a", nickname: "a", character: a, isBot: false, team: 0 },
    { id: "b", nickname: "b", character: b, isBot: false, team },
  ];
  type Spot = { x: number; z: number };
  /** Both charge at each other, step back and charge again, and use their skill now and then. */
  const fight = (tick: number, players: Spot[]): Inputs => {
    const [a, b] = [players[0]!, players[1]!];
    const charge = tick % 40 < 20;
    const walk = (from: Spot, to: Spot) => ({ seq: 0, dirX: to.x - from.x, dirZ: to.z - from.z });
    return {
      a: { ...walk(a, charge ? b : { x: -1, z: 0 }), skill: tick % 47 === 5 },
      b: { ...walk(b, charge ? a : { x: 1, z: 0 }), skill: tick % 31 === 9 },
    };
  };
  /** They fight in today's arena, which is always whole, and far away from the tub. */
  const tiles = createMatch(1, duel(1, "elephant", "elephant")).tiles;
  const tubAt = PAYLOAD.PATH_LENGTH;
  const PAIRS = PAYLOAD.FIGHTERS.flatMap((a) => PAYLOAD.FIGHTERS.map((b) => [a, b] as const));

  const { SLAM_KNOCK_SPEED } = PAYLOAD;
  afterEach(() => void Object.assign(PAYLOAD, { SLAM_KNOCK_SPEED }));

  it.each(PAIRS)("apart from the push of Ground Slam, rivals fight exactly as in today's game (%s against %s)", (a, b) => {
    Object.assign(PAYLOAD, { SLAM_KNOCK_SPEED: CONFIG.SLAM_KNOCK_SPEED });
    const setups = duel(1, a, b);
    let today = createMatch(1, setups);
    let round: PayloadRound = { ...openRound(1, setups, 0), tubAt };
    for (const s of [today, round]) s.players.forEach((p, i) => Object.assign(p, { x: i * 2 - 1, z: 0, facing: 0 }));
    const seen = new Set<string>();
    for (let tick = 1; tick <= 9 * CONFIG.TICK_HZ; tick++) {
      const before = step({ ...today, tiles }, fight(tick, today.players));
      const now = stepPayloadRound({ ...round, tiles }, fight(tick, round.players));
      expect(now.events).toEqual(before.events);
      const same = before.state.players.map((p, i) => ({ ...p, lastHitAtMs: Math.round(p.lastHitAtMs), team: i, protectedUntilMs: -30_000 }));
      expect(now.state.players).toEqual(same);
      [today, round] = [before.state, now.state];
      for (const e of now.events) seen.add(e.type);
    }
    expect(seen).toContain("hit");
    expect(seen).toContain("skillUsed");
  });

  it.each(PAIRS)("teammates never hurt each other, whatever they do (%s with %s)", (a, b) => {
    let round: PayloadRound = { ...openRound(1, duel(0, a, b), 0), tubAt };
    let bumps = 0;
    for (let tick = 1; tick <= 40 * CONFIG.TICK_HZ; tick++) {
      const { state, events } = stepPayloadRound({ ...round, tiles }, fight(tick, round.players));
      const [p, q] = [state.players[0]!, state.players[1]!];
      const distance = Math.hypot(p.x - q.x, p.z - q.z);
      if (distance < 0.9 + 1e-9) bumps++;
      expect(distance).toBeGreaterThan(0.9 - 1e-9);
      for (const e of events) if (e.type !== "skillUsed") expect(e).toMatchObject({ type: "slamImpact", hitIds: [] });
      for (const f of state.players) expect(f).toMatchObject({ hitStunMs: 0, lastHitById: null });
      round = state;
    }
    expect(bumps).toBeGreaterThan(20);
  });

  it("has no eruption, sudden death, shrinking edge or flying rock", () => {
    const seen = new Set<PayloadEvent["type"]>();
    for (const seed of [1, 2, 3, 4]) {
      const thumbs = randomThumbs(seed);
      let round = openRound(seed, TEAMS, 0);
      for (let tick = 1; tick <= 100 * CONFIG.TICK_HZ; tick++) {
        const { state, events } = stepPayloadRound(round, thumbs(tick, round));
        for (const e of events) seen.add(e.type);
        round = state;
      }
    }
    expect([...seen].sort()).toEqual(["eliminated", "fall", "hit", "returned", "skillUsed", "slamImpact"]);
  }, 30_000);

  it("leaves the state it was given alone, and plays out the same for the same seed", () => {
    const play = (): PayloadRound => {
      const thumbs = randomThumbs(8);
      let round = createPayloadRound(8, TEAMS, 1);
      for (let tick = 1; tick <= 50 * CONFIG.TICK_HZ; tick++) {
        const before = JSON.stringify(round);
        const next = stepPayloadRound(round, thumbs(tick, round)).state;
        if (tick % 10 === 0) expect(JSON.stringify(round)).toBe(before);
        round = next;
      }
      return round;
    };
    const first = play();
    expect(play()).toEqual(first);
    expect(first).toMatchObject({ tick: 600, timeMs: 20_000 });
    expect(first.nextCrackAtMs).toBe(21_000);
  });
});
