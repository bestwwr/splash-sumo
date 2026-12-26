/** The set-up before each round: the defenders start 30 seconds earlier, while the pushers wait behind a gate. */
import { describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config";
import {
  countAtTub,
  createPayloadMatch,
  createPayloadRound,
  isSetup,
  PAYLOAD,
  pathPoint,
  PayloadBot,
  rowAcross,
  stepPayloadMatch,
  stepPayloadRound,
  type PayloadEvent,
  type PayloadPlayer,
  type PayloadRound,
  type Team,
} from "../../src/payload";
import { TileState, type Inputs } from "../../src/types";
import { openRound, randomThumbs, TEAMS } from "./helpers";

const SECOND = CONFIG.TICK_HZ;
const SETUP = 30;
const GATE = pathPoint(-2.6);

/** How far somebody is from the gate, on their own side of it. */
function toGate(round: PayloadRound, p: PayloadPlayer): number {
  const past = (p.x - GATE.x) * GATE.dirX + (p.z - GATE.z) * GATE.dirZ;
  return p.team === round.pushing ? -past : past;
}

/** The start of a round, but the defenders stand here, in meters along the path. */
function startAt(defenders: number, pushing: Team = 0): PayloadRound {
  const round = createPayloadRound(1, TEAMS, pushing);
  const row = rowAcross(defenders, "back");
  for (const p of round.players) if (p.team !== pushing) Object.assign(p, row.shift());
  return round;
}

function play(start: PayloadRound, seconds: number, inputs: (round: PayloadRound, tick: number) => Inputs = () => ({})) {
  const rounds = [start];
  const events: PayloadEvent[] = [];
  for (let tick = 1; tick <= seconds * SECOND; tick++) {
    const last = rounds.at(-1)!;
    const next = stepPayloadRound(last, inputs(last, tick));
    rounds.push(next.state);
    events.push(...next.events);
  }
  return { rounds, events, end: rounds.at(-1)! };
}

/** Everyone runs straight at the gate, and uses their skill whenever they can. */
const rush = (round: PayloadRound, tick: number): Inputs => {
  const run = (p: PayloadPlayer) => (p.team === round.pushing ? 1 : -1);
  return Object.fromEntries(
    round.players.map((p) => [p.id, { seq: 0, dirX: GATE.dirX * run(p), dirZ: GATE.dirZ * run(p), skill: tick % 10 === 0 }]),
  );
};

describe("the set-up", () => {
  it("takes 30 s, and after that the round starts as if there was none", () => {
    for (const pushing of [0, 1] as const) {
      const { rounds, end } = play(createPayloadRound(5, TEAMS, pushing), SETUP);
      expect(rounds.map(isSetup)).toEqual([...Array(SETUP * SECOND).fill(true), false]);
      expect(end).toEqual(openRound(5, TEAMS, pushing));
    }
  });

  it("the defenders start right at the tub, and the pushers are not there yet", () => {
    for (const pushing of [0, 1] as const) {
      expect(countAtTub(createPayloadRound(1, TEAMS, pushing))).toEqual({ pushers: 0, defenders: 3 });
    }
  });

  it.each(PAYLOAD.FIGHTERS)("nobody gets past the gate, from either side and with any skill (%s)", (character) => {
    for (const pushing of [0, 1] as const) {
      const start = startAt(-1.7, pushing);
      for (const p of start.players) p.character = character;
      const { rounds } = play(start, SETUP - 0.1, rush);
      const closest = start.players.map((_, i) => Math.min(...rounds.map((r) => toGate(r, r.players[i]!))));
      // They touch it, and it holds.
      for (const meters of closest) expect(meters).toBeCloseTo(CONFIG.PLAYER_RADIUS, 9);
    }
  });

  it("whoever runs into the gate at a slant stops there, and does not slide off the floor, but one can walk along it", () => {
    /** The player runs so far to the side for each meter towards the gate. Where they are along it after each tick, and how fast at the end. */
    const runAside = (aside: number) => {
      const you = { seq: 0, dirX: GATE.dirX - GATE.dirZ * aside, dirZ: GATE.dirZ + GATE.dirX * aside, skill: false };
      const { rounds, end } = play(startAt(PAYLOAD.DEFENDERS_RETURN), 1, () => ({ you }));
      const { vx, vz } = end.players[0]!;
      expect(toGate(end, end.players[0]!)).toBeCloseTo(CONFIG.PLAYER_RADIUS, 9);
      return { places: rounds.map(({ players: [p] }) => (p!.z - GATE.z) * GATE.dirX - (p!.x - GATE.x) * GATE.dirZ), speed: Math.hypot(vx, vz) };
    };
    for (const aside of [-0.9, 0, 0.9]) {
      const { places, speed } = runAside(aside);
      expect(places.at(-1)).toBeCloseTo(places[SECOND / 2]!, 9);
      expect(speed).toBeCloseTo(0, 9);
    }
    for (const aside of [-2, 2]) {
      const { places } = runAside(aside);
      expect((places.at(-1)! - places[SECOND / 2]!) * Math.sign(aside)).toBeGreaterThan(0.5);
    }
  });

  it("the pushers go right through where the gate was when the time is over", () => {
    const { rounds, end } = play(startAt(PAYLOAD.DEFENDERS_RETURN), SETUP + 3, rush);
    const last = rounds[SETUP * SECOND - 1]!;
    expect(last).toMatchObject({ tubAt: 0, tubSpeed: 0 });
    for (const [i, p] of end.players.entries()) if (p.team === 0) expect(toGate(end, p)).toBeLessThan(toGate(last, last.players[i]!) - 0.9);
    // Now they are at the tub, and it rolls.
    expect(end.tubAt).toBeGreaterThan(1);
  });

  it("nobody can hit a rival, but everyone can try their skill", () => {
    const { rounds, events, end } = play(startAt(-1.7), SETUP - 0.1, rush);
    expect(new Set(events.map((e) => e.type))).toEqual(new Set(["skillUsed", "slamImpact"]));
    for (const e of events) if (e.type === "slamImpact") expect(e.hitIds).toEqual([]);
    for (const { id } of TEAMS) expect(events.filter((e) => e.type === "skillUsed" && e.playerId === id).length).toBeGreaterThan(2);
    for (const round of rounds) for (const p of round.players) expect(p).toMatchObject({ hitStunMs: 0, lastHitById: null });
    // As soon as the gate is gone, they fight.
    const next = play(end, 1.1, rush);
    expect(next.events.filter((e) => e.type === "hit").length).toBeGreaterThan(0);
  });

  it("the floor stays whole until the round has started, and the tub stays where it is", () => {
    const thumbs = randomThumbs(6);
    const { rounds } = play(createPayloadRound(6, TEAMS, 0), SETUP + 3.9, (round, tick) => thumbs(tick, round));
    expect(rounds.every((r) => r.tiles.every((t) => t.state === TileState.SOLID))).toBe(true);
    for (const r of rounds) if (isSetup(r)) expect(r).toMatchObject({ tubAt: 0, tubSpeed: 0 });
  });

  it("whoever falls comes back on their side of the gate 3 s later", () => {
    const start = createPayloadRound(1, TEAMS, 0);
    Object.assign(start.players[0]!, { x: -12 });
    Object.assign(start.players[1]!, { x: 9, z: 12 });
    const { events, end } = play(start, 4);
    expect(events.map((e) => e.type)).toEqual(["fall", "fall", "eliminated", "eliminated", "returned", "returned"]);
    const [pusher, defender] = end.players as [PayloadPlayer, PayloadPlayer];
    expect(pusher).toMatchObject(pathPlace(-4));
    expect(defender).toMatchObject(pathPlace(PAYLOAD.DEFENDERS_RETURN));
  });
});

const pathPlace = (s: number): { x: number; z: number } => ({ x: pathPoint(s).x, z: pathPoint(s).z });

describe("bots in the set-up", () => {
  it.each(["easy", "medium", "hard"] as const)("stay near their start place, take a few steps now and then, and save their skill (%s)", (level) => {
    for (const pushing of [0, 1] as const) {
      let match = createPayloadMatch(1, TEAMS, pushing);
      const start = match.round.players;
      const walked = start.map(() => 0);
      let [moving, ticks] = [0, 0];
      const bots = TEAMS.map(({ id }, i) => new PayloadBot(id, level, i + 1));
      while (isSetup(match.round)) {
        const before = match;
        const inputs = Object.fromEntries(bots.map((bot) => [bot.playerId, bot.input(before, 1)]));
        expect(Object.values(inputs).filter((input) => input.skill)).toEqual([]);
        match = stepPayloadMatch(before, inputs).state;
        for (const [i, p] of match.round.players.entries()) {
          const step = Math.hypot(p.x - before.round.players[i]!.x, p.z - before.round.players[i]!.z);
          walked[i]! += step;
          ticks++;
          if (step > 0.003) moving++;
          expect(Math.hypot(p.x - start[i]!.x, p.z - start[i]!.z)).toBeLessThan(1.1);
        }
      }
      for (const meters of walked) expect(meters).toBeGreaterThan(1.5);
      expect(moving / ticks).toBeLessThan(0.4);
    }
  });
});
