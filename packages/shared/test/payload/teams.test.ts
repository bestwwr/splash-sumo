import { describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config";
import { PAYLOAD, createPayloadRound, pickPayloadTeams, resolveContacts, stepPayloadRound, type PayloadPlayer, type Team } from "../../src/payload";
import { resolveCollision } from "../../src/physics";
import { updateSkills } from "../../src/skills";
import { SkillPhase, type SimEvent } from "../../src/types";
import { makePlayer } from "../helpers";

const TOUCH = CONFIG.PLAYER_RADIUS * 2;
const SEEDS = Array.from({ length: 60 }, (_, i) => i + 1);

function fighter(id: string, team: Team, x: number, z: number, opts: Parameters<typeof makePlayer>[3] = {}): PayloadPlayer {
  return { ...makePlayer(id, x, z, opts), team, protectedUntilMs: 0 };
}

describe("the teams", () => {
  const picks = SEEDS.flatMap((seed) =>
    PAYLOAD.FIGHTERS.map((character) => ({ character, setups: pickPayloadTeams(seed, { id: "you", nickname: "Player", character }) })),
  );

  it("the player keeps their fighter and gets two bots, against three bots", () => {
    for (const { character, setups } of picks) {
      expect(setups[0]).toEqual({ id: "you", nickname: "Player", character, isBot: false, team: 0 });
      expect(setups.slice(1).every((s) => s.isBot)).toBe(true);
      expect(setups.map((s) => s.team)).toEqual([0, 1, 0, 1, 0, 1]);
    }
  });

  it("no team has the same fighter twice, and nobody shares a name or an id", () => {
    for (const { setups } of picks) {
      for (const team of [0, 1]) {
        const fighters = setups.filter((s) => s.team === team).map((s) => s.character);
        expect([...fighters].sort()).toEqual([...PAYLOAD.FIGHTERS].sort());
      }
      expect(new Set(setups.map((s) => s.nickname)).size).toBe(6);
      expect(new Set(setups.map((s) => s.id)).size).toBe(6);
    }
  });

  it("the bots change places from match to match, and are the same for the same seed", () => {
    const you = { id: "you", nickname: "Player", character: "monkey" } as const;
    const order = (team: Team) => new Set(SEEDS.map((seed) => pickPayloadTeams(seed, you).filter((s) => s.team === team).map((s) => s.character).join()));
    expect(order(0).size).toBe(2);
    expect(order(1).size).toBe(6);
    expect(pickPayloadTeams(7, you)).toEqual(pickPayloadTeams(7, you));
  });
});

describe("when two fighters touch", () => {
  const charge = { vx: 5, vz: 0.5 };

  it.each(PAYLOAD.FIGHTERS)("rivals shove each other as in today's game (%s)", (character) => {
    const pair = () => [fighter("a", 0, 0, 0, { character, ...charge }), fighter("b", 1, 0.7, 0.2)] as const;
    const here = pair();
    const today = pair();
    const events = resolveContacts(here, 1000);
    expect(events).toEqual(resolveCollision(today[0], today[1], 1000));
    expect(events).toHaveLength(1);
    expect(here).toEqual(today);
  });

  it("teammates only make room for each other, half the way each", () => {
    const [a, b] = [fighter("a", 1, 0, 0, charge), fighter("b", 1, 0.3, 0.4)]; // 0.5 m apart, so 0.4 m too close
    expect(resolveContacts([a, b], 1000)).toEqual([]);
    expect([a.x, a.z, b.x, b.z].map((v) => +v.toFixed(9))).toEqual([-0.12, -0.16, 0.42, 0.56]);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(TOUCH, 9);
    // Everything else stays: no stun, no throw, and no shove to blame a fall on.
    expect({ ...a, x: 0, z: 0 }).toEqual(fighter("a", 1, 0, 0, charge));
    expect({ ...b, x: 0.3, z: 0.4 }).toEqual(fighter("b", 1, 0.3, 0.4));
  });

  it("a shelled fighter does not move for a teammate, unless both are shelled", () => {
    const shelled = { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 500 } as const;
    for (const order of [[0, 1], [1, 0]]) {
      const pair = [fighter("shell", 0, 0, 0, shelled), fighter("mate", 0, 0.5, 0)];
      resolveContacts(order.map((i) => pair[i]!), 0);
      expect(pair.map((p) => +p.x.toFixed(9))).toEqual([0, TOUCH]);
    }
    const both = [fighter("a", 0, 0, 0, shelled), fighter("b", 0, 0.5, 0, shelled)];
    resolveContacts(both, 0);
    expect(both.map((p) => +p.x.toFixed(9))).toEqual([-0.2, 0.7]);
  });

  it("two teammates on exactly the same spot also come apart", () => {
    const [a, b] = [fighter("a", 0, 2, 1), fighter("b", 0, 2, 1)];
    resolveContacts([a, b], 0);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(TOUCH, 9);
  });

  it.each([0, 1] as const)("nobody bumps into a fighter who falls or is out (their team: %i)", (team) => {
    for (const gone of [{ fallingMs: 0 }, { alive: false }]) {
      for (const order of [[0, 1], [1, 0]]) {
        const pair = [fighter("a", 0, 0, 0, charge), fighter("b", team, 0.5, 0, gone)];
        expect(resolveContacts(order.map((i) => pair[i]!), 0)).toEqual([]);
        expect(pair).toEqual([fighter("a", 0, 0, 0, charge), fighter("b", team, 0.5, 0, gone)]);
      }
    }
  });
});

describe("skills", () => {
  it("a slam hits rivals and leaves teammates alone", () => {
    const players = [
      fighter("tank", 0, 0, 0, { skillPhase: SkillPhase.WINDUP, skillPhaseMs: 1 }),
      fighter("mate", 0, 1, 0),
      fighter("rival", 1, -1, 0),
    ];
    const events: SimEvent[] = [];
    updateSkills({ players, timeMs: 0 }, {}, events, (a, b) => a.team !== b.team);
    expect(events).toEqual([expect.objectContaining({ type: "slamImpact", hitIds: ["rival"] })]);
    expect(players[1]).toEqual(fighter("mate", 0, 1, 0));
    expect(players[2]!.vx).toBeLessThan(-2);
  });

  it("Ground Slam pushes less here than in the normal game, over the same reach", () => {
    const players = [
      fighter("tank", 0, 0, 0, { skillPhase: SkillPhase.WINDUP, skillPhaseMs: 1 }),
      fighter("rival", 1, CONFIG.SLAM_RADIUS - 0.1, 0),
      fighter("away", 1, 0, CONFIG.SLAM_RADIUS + 0.1),
    ];
    const start = { ...createPayloadRound(1, [], 0), players };
    const { state, events } = stepPayloadRound(start, {});
    expect(events).toContainEqual(expect.objectContaining({ type: "slamImpact", hitIds: ["rival"] }));
    const normal = players.map((p) => ({ ...p }));
    updateSkills({ players: normal, timeMs: 0 }, {}, []);
    expect(state.players[1]!.vx / normal[1]!.vx).toBeCloseTo(PAYLOAD.SLAM_KNOCK_SPEED / CONFIG.SLAM_KNOCK_SPEED, 1);
    expect(PAYLOAD.SLAM_KNOCK_SPEED).toBeLessThan(CONFIG.SLAM_KNOCK_SPEED);
  });
});
