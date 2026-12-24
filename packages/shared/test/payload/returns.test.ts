import { describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config";
import { hexKey, worldToHex } from "../../src/hex";
import {
  createPayloadRound,
  isPath,
  pathPoint,
  stepPayloadRound,
  type PayloadPlayer,
  type PayloadRound,
} from "../../src/payload";
import { isDashing } from "../../src/physics";
import { createMatch, isSupported, step } from "../../src/simulation";
import { SkillPhase, type PlayerInput } from "../../src/types";
import { randomThumbs, TEAMS } from "./helpers";

const SECOND = CONFIG.TICK_HZ;
const LAVA = { x: 9, z: 12 };

/** A round at this tick, with some fighters changed. Everybody else stands at their start line. */
function roundAt(tick: number, changes: Record<string, Partial<PayloadPlayer>>, more: Partial<PayloadRound> = {}): PayloadRound {
  const round = { ...createPayloadRound(1, TEAMS, 0), tick, timeMs: Math.round((tick * 1000) / SECOND), ...more };
  for (const p of round.players) Object.assign(p, changes[p.id]);
  return round;
}

/** Out, and back in the next tick. */
const nearlyBack = (tick: number): Partial<PayloadPlayer> => ({ ...LAVA, alive: false, eliminatedAtMs: Math.round(((tick + 1) * 1000) / SECOND) - 3000 });

const thumb = (input: Partial<PlayerInput>): PlayerInput => ({ seq: 0, dirX: 0, dirZ: 0, skill: false, ...input });
const find = (round: PayloadRound, id: string): PayloadPlayer => round.players.find((p) => p.id === id)!;

/** How far along the path, and how far to its side? */
function onPath(p: { x: number; z: number }, s: number): { ahead: number; aside: number } {
  const line = pathPoint(s);
  const [dx, dz] = [p.x - line.x, p.z - line.z];
  return { ahead: +(dx * line.dirX + dz * line.dirZ).toFixed(6) + 0, aside: +(dz * line.dirX - dx * line.dirZ).toFixed(6) + 0 };
}

describe("a fall", () => {
  // Every tick of a second, because a tick is 33⅓ ms and sums of thirds are easy to get wrong.
  const STARTS = Array.from({ length: SECOND }, (_, i) => i);

  it("takes as long as in today's game, and the fighter is back 3 s later", () => {
    for (const start of STARTS) {
      const log: string[] = [];
      let today = { ...createMatch(1, TEAMS), tick: start, timeMs: (start * 1000) / SECOND };
      Object.assign(today.players[0]!, { x: 50 });
      let round = roundAt(start, { you: LAVA });
      for (let tick = 1; tick <= 5 * SECOND; tick++) {
        const next = stepPayloadRound(round, {});
        const old = tick <= 20 ? step(today, {}) : null;
        if (old) expect(next.events).toEqual(old.events);
        for (const e of next.events) log.push(`${e.type} ${tick}`);
        round = next.state;
        if (old) today = old.state;
      }
      expect(log).toEqual(["fall 1", "eliminated 17", "returned 107"]);
    }
  });

  it.each([[2.4, "bot1"], [2.6, null]])("belongs to the fighter who shoved %d s before, as in today's game (%s)", (seconds, byId) => {
    const lastHit = { lastHitById: "bot1", lastHitAtMs: 117 * (1000 / SECOND) - seconds * 1000, lastHitCause: 1 };
    let today = { ...createMatch(1, TEAMS), tick: 100, timeMs: (100 * 1000) / SECOND };
    Object.assign(today.players[0]!, { x: 50, ...lastHit });
    let round = roundAt(100, { you: { ...LAVA, ...lastHit } });
    for (let tick = 101; tick <= 117; tick++) {
      const [next, old] = [stepPayloadRound(round, {}), step(today, {})];
      expect(next.events).toEqual(old.events);
      if (tick === 117) expect(next.events).toEqual([expect.objectContaining({ type: "eliminated", playerId: "you", byId })]);
      [round, today] = [next.state, old.state];
    }
  });

  it("while out, a fighter does nothing and nothing happens to them", () => {
    // Out in the middle of the path, right between two rivals who charge through them and slam.
    const spot = pathPoint(8);
    let round = roundAt(0, {
      you: { x: spot.x, z: spot.z, alive: false, eliminatedAtMs: 0, skillCooldownMs: 2000 },
      bot1: { x: spot.x - 1, z: spot.z },
      bot3: { x: spot.x + 1, z: spot.z },
    });
    const before = { ...find(round, "you") };
    for (let tick = 1; tick < 3 * SECOND; tick++) {
      const push = Math.floor(tick / 10) % 2 ? 1 : -1;
      const skill = tick % 20 < 10;
      const next = stepPayloadRound(round, { you: thumb({ dirX: 1, skill }), bot1: thumb({ dirX: push, skill }), bot3: thumb({ dirX: -push, skill }) });
      for (const e of next.events) expect(JSON.stringify(e)).not.toContain("you");
      round = next.state;
      expect(find(round, "you")).toEqual(before);
    }
  });
});

describe("coming back", () => {
  it("pushers come back 6 m behind the tub or at their start line, defenders 3 m behind the finish", () => {
    const all = Object.fromEntries(TEAMS.map((s) => [s.id, nearlyBack(0)]));
    for (const pushing of [0, 1] as const) {
      for (let tubAt = 0; tubAt <= 20; tubAt += 0.1) {
        const { state, events } = stepPayloadRound(roundAt(0, all, { tubAt, pushing }), {});
        expect(events.map((e) => e.type)).toEqual(Array(6).fill("returned"));
        const path = new Set(state.tiles.filter(isPath).map((t) => hexKey(t.q, t.r)));
        for (const team of [0, 1]) {
          // Three who come back together stand side by side.
          const row = state.players.filter((p) => p.team === team).map((p) => onPath(p, team === pushing ? Math.max(-3, tubAt - 6) : 23));
          expect(row.sort((a, b) => a.aside - b.aside)).toEqual([-1.05, 0, 1.05].map((aside) => ({ ahead: 0, aside })));
        }
        for (const p of state.players) {
          const s = p.team === pushing ? Math.max(-3, tubAt - 6) : 23;
          const { dirX, dirZ } = pathPoint(s);
          expect((Math.sin(p.facing) * dirX + Math.cos(p.facing) * dirZ) * (p.team === pushing ? 1 : -1)).toBeCloseTo(1, 6);
          const h = worldToHex(p.x, p.z);
          expect(path.has(hexKey(h.q, h.r))).toBe(true);
        }
      }
    }
  });

  it.each([
    ["nobody near: in the middle", {}, 0],
    ["a rival more than 3 m away: in the middle", { bot1: 3.1 }, 0],
    ["a rival less than 3 m away: on the other side", { bot1: 2.9 }, -1.05],
    ["a rival in the middle", { bot1: 0.1 }, -1.05],
    ["a rival in the middle, on the other side", { bot1: -0.1 }, 1.05],
    ["rivals in the middle and on one side", { bot1: 0, bot3: 1.05 }, -1.05],
    ["rivals everywhere: where there is most room", { bot1: 0, bot3: 1.05, bot5: -1.3 }, -1.05],
    ["a teammate in the middle", { bot2: 0 }, 1.05],
    ["no free place: better on top of a teammate than of a rival", { bot1: 0, bot3: 1.05, bot2: -1.05 }, -1.05],
  ])("%s", (_, others, aside) => {
    const line = pathPoint(2);
    const round = roundAt(0, { you: nearlyBack(0) }, { tubAt: 8 });
    for (const p of round.players.slice(1)) {
      const side = (others as Record<string, number>)[p.id];
      Object.assign(p, side === undefined ? { alive: false, eliminatedAtMs: 0 } : { x: line.x - line.dirZ * side, z: line.z + line.dirX * side });
    }
    const you = find(stepPayloadRound(round, {}).state, "you");
    expect(onPath(you, 2)).toEqual({ ahead: 0, aside });
  });

  it("starts fresh, but a skill keeps the rest of its cooldown", () => {
    const dirty = { vx: 3, vz: -2, fallingMs: 533, skillCooldownMs: 1234 };
    const you = find(stepPayloadRound(roundAt(0, { you: { ...nearlyBack(0), ...dirty } }), {}).state, "you");
    expect(you).toMatchObject({ alive: true, vx: 0, vz: 0, fallingMs: -1, skillCooldownMs: 1234, protectedUntilMs: 1033 });
  });
});

describe("the first second after coming back", () => {
  /** Plays on from the tick in which you come back, and tries something out in every tick. */
  function firstTicks(works: (round: PayloadRound) => boolean): number {
    let round = stepPayloadRound(roundAt(100, { you: nearlyBack(100) }, { tubAt: 14 }), {}).state;
    const results: boolean[] = [];
    for (let tick = 1; tick <= 2 * SECOND; tick++) {
      results.push(works({ ...round, players: round.players.map((p) => ({ ...p })) }));
      round = stepPayloadRound(round, {}).state;
    }
    const first = results.indexOf(true);
    expect(results).toEqual(results.map((_, i) => i >= first)); // from then on it always works
    return first + 1;
  }
  /** A rival right next to you, at full speed. */
  const charge = (round: PayloadRound, more: Partial<PayloadPlayer> = {}): PayloadRound => {
    const you = find(round, "you");
    Object.assign(find(round, "bot1"), { x: you.x + 0.95, z: you.z, vx: -5, ...more });
    return round;
  };

  it("nobody can shove you", () => {
    expect(firstTicks((round) => stepPayloadRound(charge(round), { bot1: thumb({ dirX: -1 }) }).events.some((e) => e.type === "hit"))).toBe(SECOND);
  });

  it("you cannot shove", () => {
    const ram = (round: PayloadRound) => stepPayloadRound(charge(round, { vx: 0 }), { you: thumb({ dirX: 1 }) }).events;
    expect(firstTicks((round) => {
      find(round, "you").vx = 5;
      return ram(round).some((e) => e.type === "hit");
    })).toBe(SECOND);
  });

  it("no slam hits you", () => {
    expect(firstTicks((round) => {
      const slam = charge(round, { vx: 0, character: "elephant", skillPhase: SkillPhase.WINDUP, skillPhaseMs: 1 });
      const impact = stepPayloadRound(slam, {}).events.find((e) => e.type === "slamImpact")!;
      return impact.hitIds.includes("you");
    })).toBe(SECOND);
  });

  it("you cannot use your skill", () => {
    expect(firstTicks((round) => stepPayloadRound(round, { you: thumb({ skill: true }) }).events.some((e) => e.type === "skillUsed"))).toBe(SECOND);
  });

  it("a button held down does not go off when the second is over: let go and press again", () => {
    let round = stepPayloadRound(roundAt(0, { you: nearlyBack(0) }), {}).state;
    const used: number[] = [];
    for (let tick = 1; tick <= 3 * SECOND; tick++) {
      const next = stepPayloadRound(round, { you: thumb({ skill: tick !== 2 * SECOND }) });
      if (next.events.some((e) => e.type === "skillUsed")) used.push(tick);
      round = next.state;
    }
    expect(used).toEqual([2 * SECOND + 1]);
  });

  it("you can walk, and rivals only bump softly", () => {
    let round = charge(stepPayloadRound(roundAt(0, { you: nearlyBack(0) }, { tubAt: 14 }), {}).state, { vx: 0 });
    const start = { ...find(round, "you") };
    for (let tick = 1; tick <= 10; tick++) round = stepPayloadRound(round, { you: thumb({ dirX: 1 }) }).state;
    const [you, rival] = [find(round, "you"), find(round, "bot1")];
    expect(you.x).toBeGreaterThan(start.x + 0.3);
    expect(Math.hypot(rival.x - you.x, rival.z - you.z)).toBeCloseTo(2 * CONFIG.PLAYER_RADIUS, 6);
    for (const p of [you, rival]) expect(p).toMatchObject({ hitStunMs: 0, lastHitById: null });
  });
});

describe("a long, wild round", () => {
  it.each(Array.from({ length: 20 }, (_, i) => i + 1))("everybody who falls comes back on safe floor (seed %i)", (seed) => {
    const thumbs = randomThumbs(seed);
    let round = createPayloadRound(seed, TEAMS, (seed % 2) as 0 | 1);
    const since = new Map<string, { type: string; tick: number }>();
    let returns = 0;
    for (let tick = 1; tick <= 90 * SECOND; tick++) {
      const { state, events } = stepPayloadRound({ ...round, tubAt: Math.min(20, tick * 0.01) }, thumbs(tick));
      round = state;
      const floor = new Map(state.tiles.map((t) => [hexKey(t.q, t.r), t]));

      for (const e of events) {
        if (e.type !== "fall" && e.type !== "eliminated" && e.type !== "returned") continue;
        const last = since.get(e.playerId);
        if (e.type === "fall") expect(last?.type ?? "returned").toBe("returned");
        if (e.type === "eliminated") expect(last).toEqual({ type: "fall", tick: tick - 16 });
        if (e.type === "returned") {
          expect(last).toEqual({ type: "eliminated", tick: tick - 3 * SECOND });
          const p = find(state, e.playerId);
          expect(p).toMatchObject({ alive: true, fallingMs: -1, hitStunMs: 0, skillPhase: SkillPhase.NONE });
          const h = worldToHex(p.x, p.z);
          expect(isPath(floor.get(hexKey(h.q, h.r))!)).toBe(true);
          returns++;
        }
        since.set(e.playerId, { type: e.type, tick });
      }
      for (const p of state.players) {
        if (p.alive && p.fallingMs < 0 && !isDashing(p)) expect(isSupported(floor, p.x, p.z)).toBe(true);
      }
    }
    expect(returns).toBeGreaterThan(10);
  });
});
