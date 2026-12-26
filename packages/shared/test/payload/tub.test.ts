import { describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config";
import { hexKey, worldToHex } from "../../src/hex";
import {
  countAtTub,
  createPayloadRound,
  fightersAtTub,
  isPath,
  makesADifference,
  PAYLOAD,
  pathPoint,
  stepPayloadRound,
  updateTub,
  type PayloadPlayer,
  type PayloadRound,
  type Team,
} from "../../src/payload";
import { isDashing } from "../../src/physics";
import { SkillPhase, type PlayerInput } from "../../src/types";
import { around, randomThumbs, TEAMS } from "./helpers";

const SECOND = CONFIG.TICK_HZ;
const IDLE: PlayerInput = { seq: 0, dirX: 0, dirZ: 0, skill: false };
/** Half the tub (1 m) and half a fighter (0.45 m): nobody stands closer to the middle of the tub. */
const RIM = 1.45;
/** Right next to it. */
const CLOSE = RIM + 0.15;

/** You, bot2 and bot4 push, bot1, bot3 and bot5 defend. Whoever is not in `changes` stands at their start line. */
function roundAt(tubAt: number, changes: Record<string, Partial<PayloadPlayer>>, more: Partial<PayloadRound> = {}): PayloadRound {
  const round = { ...createPayloadRound(1, TEAMS, 0), tubAt, ...more };
  for (const p of round.players) Object.assign(p, changes[p.id]);
  return round;
}

/** So many of each side walk along with the tub for this many ticks. The others wait at their start line. */
function gather(start: PayloadRound, pushers: number, defenders: number, ticks: number): PayloadRound[] {
  const side = (pushing: boolean) => start.players.filter((p) => (p.team === start.pushing) === pushing).map((p) => p.id);
  const there = [...side(true).slice(0, pushers), ...side(false).slice(0, defenders)];
  const rounds: PayloadRound[] = [];
  let round = start;
  for (let tick = 1; tick <= ticks; tick++) {
    const players = round.players.map((p) => (there.includes(p.id) ? { ...p, ...around(round.tubAt, there.indexOf(p.id) * 60, CLOSE) } : p));
    round = stepPayloadRound({ ...round, players }, {}).state;
    rounds.push(round);
  }
  return rounds;
}

const you = (round: PayloadRound): PayloadPlayer => round.players[0]!;
const fromTub = (round: PayloadRound, p: { x: number; z: number }): number => {
  const tub = pathPoint(round.tubAt);
  return Math.hypot(p.x - tub.x, p.z - tub.z);
};

describe("who is at the tub", () => {
  it("is everyone close to it who can push or stop it now", () => {
    const tub = pathPoint(9);
    const round = roundAt(9, {
      you: { ...tub },
      bot1: { x: tub.x, z: tub.z + PAYLOAD.TUB_REACH - 0.01 },
      bot2: { x: tub.x, z: tub.z + PAYLOAD.TUB_REACH + 0.01 },
      bot3: { ...tub, fallingMs: 0 },
      bot4: { ...tub, alive: false },
      bot5: { ...tub, protectedUntilMs: 1 },
    });
    expect(fightersAtTub(round).map((p) => p.id)).toEqual(["you", "bot1"]);
    expect(countAtTub(round)).toEqual({ pushers: 1, defenders: 1 });
  });
});

describe("how fast the tub rolls", () => {
  it.each([
    // one pusher more
    [1, 0, 0.6],
    [2, 1, 0.6],
    [3, 2, 0.6],
    // two more
    [2, 0, 0.8],
    [3, 1, 0.8],
    // three more
    [3, 0, 1],
    // the same number: it stops
    [1, 1, 0],
    [2, 2, 0],
    [3, 3, 0],
    // more defenders: it stops, and never rolls back
    [1, 2, 0],
    [1, 3, 0],
    [2, 3, 0],
    // only defenders, or nobody: it stays where it is
    [0, 1, 0],
    [0, 2, 0],
    [0, 3, 0],
    [0, 0, 0],
  ])("%i pushers and %i defenders at it: %d m/s", (pushers, defenders, speed) => {
    for (const pushing of [0, 1] as const) {
      for (const tubSpeed of [0, 1]) {
        const rounds = gather({ ...createPayloadRound(1, TEAMS, pushing), tubAt: 9, tubSpeed }, pushers, defenders, 2 * SECOND);
        expect(countAtTub(rounds.at(-1)!)).toEqual({ pushers, defenders });
        // After one second it has reached its speed, and it keeps it.
        const second = rounds.slice(SECOND);
        expect(second.map((r) => r.tubSpeed)).toEqual(second.map(() => speed));
        expect(second.at(-1)!.tubAt - rounds[SECOND - 1]!.tubAt).toBeCloseTo(speed, 9);
        const places = [9, ...rounds.map((r) => r.tubAt)];
        expect(places).toEqual([...places].sort((a, b) => a - b));
      }
    }
  });

  it.each([
    [1, 0.6],
    [2, 0.8],
    [3, 1],
  ])("reacts at once, but starts and stops softly over about 0.3 s (%i pushers)", (pushers, speed) => {
    for (const [from, to, there] of [[0, speed, pushers], [speed, 0, 0]] as const) {
      const start = { ...createPayloadRound(1, TEAMS, 0), tubAt: 9, tubSpeed: from };
      const speeds = [from, ...gather(start, there, 0, SECOND).map((r) => r.tubSpeed)];
      const changes = speeds.slice(1).map((v, i) => Math.abs(v - speeds[i]!));
      expect(changes[0]).toBeCloseTo(2.5 / SECOND, 9);
      expect(Math.max(...changes)).toBeCloseTo(2.5 / SECOND, 9);
      const seconds = speeds.indexOf(to) / SECOND;
      expect(seconds).toBeGreaterThan(0.2);
      expect(seconds).toBeLessThanOrEqual(0.4);
    }
  });

  it("stops at the finish, 20 m along the path", () => {
    const places = gather({ ...createPayloadRound(1, TEAMS, 0), tubAt: 19.5 }, 3, 0, SECOND).map((r) => r.tubAt);
    expect(places.at(-1)).toBe(20);
    expect(Math.max(...places)).toBe(20);
  });
});

describe("who is at the tub", () => {
  it("whoever has the middle of their body within 2.4 m of its middle: the line counts too", () => {
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      expect(countAtTub(roundAt(0, { you: { x: 2.4 * x, z: 2.4 * z } }))).toEqual({ pushers: 1, defenders: 0 });
      expect(countAtTub(roundAt(0, { you: { x: 2.401 * x, z: 2.401 * z } }))).toEqual({ pushers: 0, defenders: 0 });
    }
  });

  it.each<[string, Partial<PayloadPlayer>, number]>([
    ["in the shell: counts", { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 500 }, 1],
    ["in the middle of a dash: counts", { character: "monkey", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 100 }, 1],
    ["just shoved: counts", { hitStunMs: 100, vx: 5 }, 1],
    ["back for a second: counts", { protectedUntilMs: 5000 }, 1],
    ["back for less than a second: does not count", { protectedUntilMs: 5001 }, 0],
    ["falling: does not count", { fallingMs: 0 }, 0],
    ["out: does not count", { alive: false }, 0],
  ])("a fighter who is %s", (_, state, counts) => {
    const now = { timeMs: 5000 };
    expect(countAtTub(roundAt(9, { you: { ...around(9, 0, 1.5), ...state } }, now))).toEqual({ pushers: counts, defenders: 0 });
    expect(countAtTub(roundAt(9, { bot1: { ...around(9, 0, 1.5), ...state } }, now))).toEqual({ pushers: 0, defenders: counts });
  });

  it("a fighter who loses the floor stops counting in the same tick", () => {
    const round = roundAt(9, { you: around(9, 0, CLOSE), bot1: around(9, 180, CLOSE) });
    const tile = worldToHex(round.players[1]!.x, round.players[1]!.z);
    const sunk = { ...round, tiles: round.tiles.filter((t) => t.q !== tile.q || t.r !== tile.r) };
    expect(stepPayloadRound(round, {}).state.tubSpeed).toBe(0);
    expect(stepPayloadRound(sunk, {}).state.tubSpeed).toBeGreaterThan(0);
  });
});

describe("one more fighter at the tub", () => {
  /** How many pushers and defenders are there without them. */
  it.each<["pusher" | "defender", string, boolean, [number, number][]]>([
    ["pusher", "changes its speed, except when there are more defenders", true, [[0, 0], [1, 0], [2, 0], [1, 1], [2, 1], [2, 2]]],
    ["pusher", "changes nothing when there are more defenders", false, [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]],
    ["defender", "changes its speed when there are more pushers", true, [[1, 0], [2, 0], [3, 0], [2, 1], [3, 1], [3, 2]]],
    ["defender", "changes nothing when it stands still already", false, [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]]],
  ])("a %s %s", (side, _, changes, others) => {
    const pushing = side === "pusher" ? 0 : 1;
    for (const [pushers, defenders] of others) {
      const round = { ...createPayloadRound(1, TEAMS, pushing), tubAt: 9 };
      const more = round.players.slice(1);
      const there = [
        ...more.filter((p) => p.team === pushing).slice(0, pushers),
        ...more.filter((p) => p.team !== pushing).slice(0, defenders),
      ];
      there.forEach((p, i) => Object.assign(p, around(9, i * 60, CLOSE)));
      expect(countAtTub(round)).toEqual({ pushers, defenders });
      // It does not matter whether they are there already.
      expect(makesADifference(round, you(round)), `${pushers} pushers, ${defenders} defenders`).toBe(changes);
      Object.assign(you(round), around(9, 330, CLOSE));
      expect(makesADifference(round, you(round)), `${pushers} pushers, ${defenders} defenders`).toBe(changes);
    }
  });
});

describe("the body of the tub", () => {
  /** Only a defender is at the tub, so it stands still. The first round is the start. */
  function play(start: Partial<PayloadPlayer>, ticks: number, input?: (p: PayloadPlayer, tick: number) => Partial<PlayerInput>): PayloadRound[] {
    const rounds = [roundAt(9, { bot1: start })];
    for (let tick = 1; tick <= ticks; tick++) {
      const last = rounds.at(-1)!;
      rounds.push(stepPayloadRound(last, { bot1: { ...IDLE, ...input?.(last.players[1]!, tick) } }).state);
    }
    for (const r of rounds) {
      expect(r).toMatchObject({ tubAt: 9, tubSpeed: 0 });
      expect(r.players[1]).toMatchObject({ alive: true, fallingMs: -1, hitStunMs: 0, lastHitById: null });
    }
    return rounds;
  }
  const distances = (rounds: PayloadRound[]): number[] => rounds.map((r) => fromTub(r, r.players[1]!));
  const toTub = (p: { x: number; z: number }) => ({ dirX: pathPoint(9).x - p.x, dirZ: pathPoint(9).z - p.z });
  const SIDES = Array.from({ length: 24 }, (_, i) => i * 15);

  it("nobody can walk or be thrown into it, from any side", () => {
    for (const degrees of SIDES) {
      const place = around(9, degrees, CLOSE);
      const { dirX, dirZ } = toTub(place);
      for (const speed of [0, 8]) {
        const rounds = play({ ...place, vx: dirX * speed, vz: dirZ * speed }, SECOND, toTub);
        expect(Math.min(...distances(rounds))).toBeGreaterThan(RIM - 1e-9);
        // They end up leaning against it, and stand still.
        expect(distances(rounds).at(-1)).toBeCloseTo(RIM, 6);
        const { vx, vz } = rounds.at(-1)!.players[1]!;
        expect(Math.hypot(vx, vz)).toBeLessThan(1e-6);
      }
    }
  });

  it("a dash goes across it", () => {
    for (const degrees of SIDES) {
      const rounds = play({ ...around(9, degrees, 1.5), character: "monkey" }, 8, (p, tick) => ({ ...toTub(p), skill: tick === 1 }));
      const landed = rounds.at(-1)!.players[1]!;
      const other = around(9, degrees + 180, 2);
      expect(isDashing(landed)).toBe(false);
      expect(Math.hypot(landed.x - other.x, landed.z - other.z)).toBeLessThan(1e-6);
    }
  });

  it("whoever is inside slides out at 1 m/s, or walks out faster", () => {
    for (const degrees of SIDES) {
      for (const inside of [0, 0.4, 0.8]) {
        const place = around(9, degrees, inside);
        const slide = distances(play(place, 2 * SECOND));
        slide.forEach((d, tick) => expect(d).toBeCloseTo(Math.min(RIM, inside + tick / SECOND), 9));
        const away = around(0, degrees, 1);
        const walk = distances(play({ ...place, character: "elephant" }, 10, () => ({ dirX: away.x, dirZ: away.z })));
        expect(walk[10]! - inside).toBeGreaterThan(0.6);
      }
    }
  });

  it.each<[string, Partial<PayloadPlayer>]>([
    ["somebody who stands there", {}],
    ["a shell", { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 9000 }],
    ["somebody who has just come back", { protectedUntilMs: 9000 }],
  ])("when it rolls into %s, they slide aside at 1 m/s or less, and that is all", (_, state) => {
    for (const degrees of [-80, -50, -20, -5, 5, 20, 50, 80]) {
      const start = roundAt(9, { you: { ...around(9, degrees, RIM), ...state }, bot2: around(9, 155, CLOSE), bot4: around(9, 205, CLOSE) }, { tubSpeed: 1 });
      let round = start;
      for (let tick = 1; tick <= 3 * SECOND; tick++) {
        const next = stepPayloadRound(round, {});
        const [before, after] = [you(round), you(next.state)];
        expect(next.events).toEqual([]);
        expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeLessThan(1 / SECOND + 1e-9);
        expect(fromTub(next.state, after)).toBeGreaterThan(RIM - 1e-9);
        // No stun, no throw, and no shove to blame a fall on.
        expect(after).toMatchObject({ vx: 0, vz: 0, hitStunMs: 0, lastHitById: null });
        round = next.state;
      }
      expect(fromTub(start, you(round))).toBeGreaterThan(RIM + 0.01);
    }
  });

  it("shoves and skills never move it", () => {
    let round = roundAt(9, { bot1: around(9, 0, CLOSE), bot3: around(9, 120, CLOSE), bot5: around(9, 240, CLOSE) });
    const used: string[] = [];
    for (let tick = 1; tick <= 2 * SECOND; tick++) {
      // All three run into it, and then use their skill.
      const inputs = Object.fromEntries(round.players.map((p) => [p.id, { ...IDLE, ...(p.team === 1 && toTub(p)), skill: tick === 20 }]));
      const next = stepPayloadRound(round, inputs);
      for (const e of next.events) if (e.type === "skillUsed" && e.playerId !== "you") used.push(e.skill);
      round = next.state;
      expect(round).toMatchObject({ tubAt: 9, tubSpeed: 0 });
    }
    expect(used).toEqual(expect.arrayContaining(["slam", "dash", "shell"]));
  });

  it("never pushes anyone into lava: from its middle to its rim, there is only floor that never breaks", () => {
    const round = createPayloadRound(1, TEAMS, 0);
    const path = new Set(round.tiles.filter(isPath).map((t) => hexKey(t.q, t.r)));
    for (let tubAt = 0; tubAt <= 20; tubAt += 0.05) {
      for (let degrees = 0; degrees < 60; degrees += 5) {
        for (const inside of [0, 0.5, RIM - 0.01]) {
          const before = round.players.map((p, i) => ({ ...p, ...around(tubAt, degrees + i * 60, inside) }));
          const players = before.map((p) => ({ ...p }));
          updateTub({ ...round, tubAt, players }, before);
          for (const p of players) {
            const h = worldToHex(p.x, p.z);
            if (!path.has(hexKey(h.q, h.r))) expect.fail(`off the path, with the tub at ${tubAt} m: ${p.x}, ${p.z}`);
          }
        }
      }
    }
  });
});

describe("a long, wild fight around the tub", () => {
  it.each(Array.from({ length: 20 }, (_, i) => i + 1))("the tub keeps its rules (seed %i)", (seed) => {
    const thumbs = randomThumbs(seed);
    let round = createPayloadRound(seed, TEAMS, (seed % 2) as Team);
    for (let tick = 1; tick <= 60 * SECOND; tick++) {
      const { state } = stepPayloadRound(round, thumbs(tick, round));
      expect(state.tubAt - round.tubAt).toBeCloseTo(state.tubAt < 20 ? state.tubSpeed / SECOND : 20 - round.tubAt, 9);
      expect(state.tubSpeed).toBeGreaterThanOrEqual(0);
      expect(state.tubSpeed).toBeLessThanOrEqual(1);
      state.players.forEach((p, i) => {
        if (!p.alive || p.fallingMs >= 0 || isDashing(p)) return;
        expect(fromTub(state, p)).toBeGreaterThan(Math.min(RIM, fromTub(state, round.players[i]!) + 1 / SECOND) - 1e-9);
      });
      round = state;
    }
    expect(round.tubAt).toBeGreaterThan(3);
  });
});
