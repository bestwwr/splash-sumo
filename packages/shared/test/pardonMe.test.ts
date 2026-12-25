import { describe, expect, it } from "vitest";
import { BotController } from "../src/bots/bot";
import { pickBotSetup } from "../src/bots/names";
import { predict, scoreDirection, type BotWeights } from "../src/bots/scoring";
import { CHARACTER_IDS, CHARACTERS } from "../src/characters";
import { CONFIG } from "../src/config";
import { applyMovement, resolveCollision } from "../src/physics";
import { parseClientMsg } from "../src/protocol";
import { createMatch, step } from "../src/simulation";
import { applySnap, encodeSnap } from "../src/snapshot";
import { SkillPhase, TileState, type Inputs, type MatchState, type Player, type PlayerInput, type SimEvent } from "../src/types";
import { makePlayer } from "./helpers";

const WINDUP_TICKS = Math.round(CONFIG.SPRAY_WINDUP_MS / CONFIG.TICK_MS);
const SLIP_TICKS = Math.round(CONFIG.SLIP_MS / CONFIG.TICK_MS);
const press = (dirX = 0, dirZ = 0): PlayerInput => ({ seq: 1, dirX, dirZ, skill: true });
const steer = (dirX: number, dirZ = 0): PlayerInput => ({ seq: 1, dirX, dirZ, skill: false });

/** She stands at the origin and faces +x, so her fan points at -x. */
const hush = (opts: Partial<Player> = {}) => makePlayer("h", 0, 0, { character: "skunk", facing: Math.PI / 2, ...opts });
/** A rival `dist` away, `deg` off the line straight behind her. */
const behind = (id: string, dist: number, deg = 0, opts: Partial<Player> = {}) => {
  const a = Math.PI + (deg * Math.PI) / 180;
  return makePlayer(id, Math.cos(a) * dist, Math.sin(a) * dist, opts);
};

function arena(...players: Player[]): MatchState {
  const s = createMatch(1, players.map((p) => ({ id: p.id, nickname: p.id, character: p.character, isBot: false })));
  s.players = players.map((p, slot) => ({ ...p, slot }));
  return s;
}
function run(s: MatchState, ticks: number, inputs: Inputs | ((i: number) => Inputs) = {}) {
  const events: SimEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const r = step(s, typeof inputs === "function" ? inputs(i) : inputs);
    s = r.state;
    events.push(...r.events);
  }
  return { s, events, get: (id: string) => s.players.find((p) => p.id === id)! };
}
const spray = (events: SimEvent[]) => events.find((e) => e.type === "sprayImpact");
/** Tap, then wait for the spray. */
const fire = (s: MatchState, inputs: Inputs = {}) => run(s, WINDUP_TICKS + 1, (i) => ({ ...inputs, h: i === 0 ? press() : inputs.h }));

describe("Pardon Me", () => {
  it("fires 0.40 s after the tap, once, and then recharges", () => {
    const early = run(arena(hush(), behind("r", 1.5)), WINDUP_TICKS, { h: press() });
    expect(early.events.filter((e) => e.type === "skillUsed")).toHaveLength(1);
    expect(spray(early.events)).toBeUndefined();
    expect(early.get("r").slipMs).toBe(0);

    const { events, get } = run(early.s, 1, { h: press() });
    expect(spray(events)).toMatchObject({ playerId: "h", x: 0, z: 0, facing: Math.PI / 2, hitIds: ["r"] });
    expect(get("r").slipMs).toBeGreaterThan(0);
    expect(get("h").skillPhase).toBe(SkillPhase.NONE);
    expect(get("h").skillCooldownMs).toBeCloseTo(CONFIG.SPRAY_COOLDOWN_MS - CONFIG.SPRAY_WINDUP_MS, 3);
  });

  it("reaches 1.80 m, 45 degrees to each side of straight behind her, edges included", () => {
    const hits = (dist: number, deg: number) => fire(arena(hush(), behind("r", dist, deg))).get("r").slipMs > 0;
    for (const [dist, deg] of [[1.8, 0], [1.8, 45], [1.8, -45], [0.95, 45]] as const) expect(hits(dist, deg)).toBe(true);
    for (const [dist, deg] of [[1.82, 0], [1.5, 47], [1.5, -47], [1.5, 180]] as const) expect(hits(dist, deg)).toBe(false);
  });

  it("does not push anyone and takes no credit for a fall", () => {
    const { get } = fire(arena(hush(), behind("r", 1.5)));
    expect(get("r")).toMatchObject({ x: -1.5, vx: 0, vz: 0, hitStunMs: 0, lastHitById: null });
  });

  it("she stops on the tap, stays put and cannot turn the fan", () => {
    const { events, get } = run(arena(hush({ vx: 5 }), behind("r", 1.5)), WINDUP_TICKS + 1, (i) => ({ h: i === 0 ? press(1) : steer(0, 1) }));
    expect(spray(events)).toMatchObject({ x: 0, z: 0, facing: Math.PI / 2, hitIds: ["r"] });
    expect(get("h").x).toBe(0);
  });

  it("follows the stick held at the moment of the tap, like Dash", () => {
    const { events } = run(arena(hush(), makePlayer("r", 0, -1.5)), WINDUP_TICKS + 1, { h: press(0, 1) });
    expect(spray(events)).toMatchObject({ facing: 0, hitIds: ["r"] });
  });

  it("a shove during the warning moves her and the fan, but the direction stays", () => {
    const { events, get } = run(arena(hush(), behind("r", 1.5), makePlayer("e", 0, -1.2, { vz: 4.5 })), WINDUP_TICKS + 1, { h: press() });
    const hit = spray(events);
    expect(get("h").z).toBeGreaterThan(0.4);
    expect(hit).toMatchObject({ facing: Math.PI / 2 });
    if (hit?.type === "sprayImpact") expect(hit.z).toBeGreaterThan(0.4);
  });

  it("tapping does not cancel a shove she is already carrying", () => {
    const { get } = run(arena(hush({ vx: 8 }), behind("r", 3)), 2, { h: press() });
    expect(get("h").vx).toBeGreaterThan(7);
  });

  it("is cancelled when she falls during the warning", () => {
    const s = arena(hush(), behind("r", 1.5));
    for (const t of s.tiles) if (t.q === 0 && t.r === 0) t.state = TileState.GONE;
    const { events, get } = fire(s);
    expect(spray(events)).toBeUndefined();
    expect(get("r").slipMs).toBe(0);
  });

  it("an active Shell blocks it", () => {
    const shell = { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: CONFIG.SHELL_DURATION_MS } as const;
    const { events, get } = fire(arena(hush(), behind("t", 1.5, 0, shell)));
    expect(spray(events)).toMatchObject({ hitIds: [] });
    expect(get("t").slipMs).toBe(0);
  });

  it("a second spray neither adds time nor starts it again", () => {
    const alone = fire(arena(hush(), behind("r", 1.5, 0, { slipMs: 800 })));
    expect(spray(alone.events)).toMatchObject({ hitIds: [] });
    expect(alone.get("r").slipMs).toBeCloseTo(800 - (WINDUP_TICKS + 1) * CONFIG.TICK_MS, 3);
  });
});

describe("slippery feet", () => {
  const slider = (slipMs: number, opts: Partial<Player> = {}) =>
    arena(makePlayer("r", 0, 0, { character: "monkey", slipMs, ...opts }), makePlayer("far", -4, 0));
  const slide = (slipMs: number) => run(slider(slipMs, { character: "skunk", vx: 5.5 }), 60, {}).get("r").x;

  it("last exactly SLIP_MS", () => {
    const { s, get } = run(slider(CONFIG.SLIP_MS), SLIP_TICKS - 1);
    expect(get("r").slipMs).toBeGreaterThan(0);
    expect(run(s, 1).get("r").slipMs).toBe(0);
  });

  it("double the slide after letting go of the stick", () => {
    expect(slide(0)).toBeCloseTo(0.7, 1);
    expect(slide(2000) / slide(0)).toBeCloseTo(2, 0);
  });

  it("keep top speed, steering and how fast a shove wears off", () => {
    const push = (slipMs: number) => run(slider(slipMs, { vx: 9 }), 1, { r: steer(1) }).get("r");
    expect(push(1000).vx).toBe(push(0).vx);
    const turned = run(slider(1000, { vx: 6 }), 25, { r: steer(0, 1) }).get("r");
    expect(turned.facing).toBe(0);
    expect(turned.vz).toBeGreaterThan(5);
    expect(turned.vz).toBeLessThanOrEqual(6);
  });

  it("still allow skills", () => {
    const { events } = run(slider(1000), 1, { r: press(1) });
    expect(events).toContainEqual({ type: "skillUsed", playerId: "r", skill: "dash" });
  });

  it("end on a fall", () => {
    const s = slider(1000);
    for (const t of s.tiles) if (t.q === 0 && t.r === 0) t.state = TileState.GONE;
    expect(run(s, 2).get("r").slipMs).toBe(0);
  });

  it("travel to online players, and cost nothing when nobody slips", () => {
    const s = slider(700);
    const { players } = encodeSnap(s, null, []);
    expect(players.map((p) => p.slipMs)).toEqual([700, undefined]);
    expect(players[1]).not.toHaveProperty("slipMs");
    const seen = applySnap(slider(0), encodeSnap(s, null, []));
    expect(seen.players[0]!.slipMs).toBe(700);
    expect(applySnap(seen, encodeSnap(slider(0), null, [])).players[0]!.slipMs).toBe(0);
  });
});

describe("a shove on slippery feet", () => {
  /** `a` runs into `b`, who stands still. What the shove adds to each of them, on top of the speed they share. */
  const shove = (a: Partial<Player>, b: Partial<Player> = {}) => {
    const from = makePlayer("a", 0, 0, { vx: 5, ...a });
    const to = makePlayer("b", 0.8, 0, b);
    const shared = from.vx / 2;
    const [hit] = resolveCollision(from, to, 0);
    return { onA: shared - from.vx, onB: to.vx - shared, strength: hit?.type === "hit" ? hit.strength : 0 };
  };
  const slip = { slipMs: 500 };

  it("an ordinary shove hits SLIP_KNOCK_MULT times as hard, whoever shoves", () => {
    for (const character of ["skunk", "elephant", "monkey", "turtle"] as const) {
      const normal = shove({ character });
      const slippery = shove({ character }, slip);
      expect(slippery.onB).toBeCloseTo(normal.onB * CONFIG.SLIP_KNOCK_MULT, 9);
      expect(slippery.strength).toBeCloseTo(slippery.onB, 9);
      expect(slippery.onA).toBe(normal.onA);
    }
    expect(CONFIG.SLIP_KNOCK_MULT).toBeGreaterThan(1);
  });

  it("a dash hit is as hard as on a normal rival, both ways", () => {
    const dash = { character: "monkey", vx: 14, dashDirX: 1, skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 100 } as const;
    const normal = shove(dash);
    expect(normal.onB).toBeGreaterThan(0);
    expect(shove(dash, slip)).toEqual(normal);
    expect(shove({ ...dash, ...slip })).toEqual(normal);
  });

  it("a dash hit carries a slipping rival no further than the usual skid of slippery feet adds", () => {
    /** How far `ticks` after a dash hit the rival is from where they stood. */
    const carried = (slipMs: number, ticks: number) => {
      const dasher = makePlayer("m", 0, 0, { character: "monkey", dashDirX: 1, skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 200 });
      const { events, get } = run(arena(dasher, makePlayer("r", 1, 0, { slipMs })), ticks, {});
      expect(events.filter((e) => e.type === "hit")).toHaveLength(1);
      return get("r").x - 1;
    };
    const FLIGHT = 10; // still faster than anyone can run
    expect(carried(0, FLIGHT)).toBeGreaterThan(3);
    expect(carried(CONFIG.SLIP_MS, FLIGHT)).toBeCloseTo(carried(0, FLIGHT), 9);
    const skid = carried(CONFIG.SLIP_MS, 60) - carried(0, 60);
    expect(skid).toBeGreaterThan(0);
    expect(skid).toBeLessThan(0.8);
  });

  it("the one who slips shoves no harder, but gets more back", () => {
    expect(shove(slip).onB).toBe(shove({}).onB);
    expect(shove(slip).onA).toBeCloseTo(shove({}).onA * CONFIG.SLIP_KNOCK_MULT, 9);
  });

  it("is a normal shove again once the feet hold", () => {
    expect(shove({}, { slipMs: 0 })).toEqual(shove({}));
  });

  it("leaves Ground Slam and the bounce off a Shell alone", () => {
    const slam = { character: "elephant", skillPhase: SkillPhase.WINDUP, skillPhaseMs: 1 } as const;
    const slammed = (slipMs: number) => run(arena(makePlayer("e", 0, 0, slam), makePlayer("r", 1.5, 0, { slipMs })), 1).get("r").vx;
    expect(slammed(0)).toBeGreaterThan(0);
    expect(slammed(500)).toBe(slammed(0));

    const shell = { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 1000 } as const;
    expect(shove(slip, shell).onA).toBe(shove({}, shell).onA);
  });
});

describe("bots and Pardon Me", () => {
  const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  it("Hard turns its back on a rival in front of it and hits", () => {
    for (const seed of SEEDS) {
      const bot = new BotController("h", "hard", seed);
      let s = arena(hush(), makePlayer("r", 1.3, 0));
      const events: SimEvent[] = [];
      for (let i = 1; i < 30; i++) {
        const r = step(s, { h: bot.input(s, i) });
        s = r.state;
        events.push(...r.events);
      }
      expect(spray(events)).toMatchObject({ hitIds: ["r"] });
    }
  });

  it("Easy and Medium use it only on someone behind them", () => {
    for (const level of ["easy", "medium"] as const) {
      let presses = 0;
      for (const seed of SEEDS) {
        const bot = new BotController("h", level, seed);
        for (let i = 0; i < 90; i++) {
          // The same moment again and again: nobody within reach, then someone all around.
          const crowd = i < 45 ? [makePlayer("r", 3.5, 0)] : [0, 60, 120, 180, 240, 300].map((deg) => behind(`r${deg}`, 1.3, deg));
          const s = arena(hush(), ...crowd);
          s.timeMs = i * 100;
          const { skill } = bot.input(s, i + 1);
          if (skill) presses++;
          if (i < 45) expect(skill).toBe(false);
        }
      }
      expect(presses).toBeGreaterThan(0);
    }
  });

  it("nobody wastes it on a rival who is shelled or already slipping", () => {
    const shell = { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 1e6 } as const;
    for (const rival of [shell, { slipMs: 1e6 }]) {
      const bot = new BotController("h", "hard", 1);
      for (let i = 0; i < 60; i++) {
        const s = arena(hush(), makePlayer("r", 1.3, 0, rival));
        s.timeMs = i * 100;
        expect(bot.input(s, i + 1).skill).toBe(false);
      }
    }
  });

  it("Hard often gets out in time over the side of a marked fan", () => {
    let hits = 0;
    let out = 0;
    for (const seed of SEEDS) for (const side of [1, -1]) {
      const bot = new BotController("r", "hard", seed);
      let s = arena(hush({ skillPhase: SkillPhase.WINDUP, skillPhaseMs: CONFIG.SPRAY_WINDUP_MS }), behind("r", 1.3, 30 * side));
      for (let i = 1; s.players[0]!.skillPhase === SkillPhase.WINDUP; i++) s = step(s, { r: bot.input(s, i) }).state;
      const r = s.players[1]!;
      if (r.slipMs > 0) hits++;
      else if (Math.abs(r.z) > Math.abs(r.x)) out++;
    }
    expect(hits + out).toBe(20);
    expect(out).toBeGreaterThan(5);
  });

  it("bots know how far slippery feet will carry them", () => {
    const p = makePlayer("r", 0, 0, { character: "monkey", vx: 6, slipMs: 1000 });
    const guess = predict(p, 0, 1, 0.5);
    for (let i = 0; i < 15; i++) applyMovement(p, steer(0, 1), CONFIG.TICK_MS);
    expect(guess.x).toBeCloseTo(p.x, 0.5);
    expect(guess.x).toBeGreaterThan(1.3);
  });
});

describe("bots and a slipping rival", () => {
  /** How much the bot in the middle wants to go left and right, with a rival `x` m away on each side. */
  const pull = (w: BotWeights, x: number, left = 0, right = 0) => {
    const s = arena(makePlayer("bot", 0, 0), makePlayer("left", -x, 0, { slipMs: left }), makePlayer("right", x, 0, { slipMs: right }));
    return { left: scoreDirection(s, s.players[0]!, -1, 0, w), right: scoreDirection(s, s.players[0]!, 1, 0, w) };
  };
  const NEAR_EDGE = 5.4;
  const { easy, medium, hard } = CONFIG.BOT_WEIGHTS;

  it("Medium and Hard go for the one who is slipping near the edge", () => {
    for (const w of [medium, hard]) {
      const toLeft = pull(w, NEAR_EDGE, 500, 0);
      const toRight = pull(w, NEAR_EDGE, 0, 500);
      expect(toLeft.left).toBeGreaterThan(toLeft.right);
      expect(toRight.right).toBeGreaterThan(toRight.left);
      expect(toLeft.left).toBeGreaterThan(pull(w, NEAR_EDGE).left);
    }
  });

  it("Easy does not care", () => {
    expect(pull(easy, NEAR_EDGE, 500)).toEqual(pull(easy, NEAR_EDGE));
  });

  it("nobody cares when the slipping rival is far from every edge", () => {
    for (const w of [easy, medium, hard]) expect(pull(w, 1.2, 500)).toEqual(pull(w, 1.2));
  });

  it("changes nothing while nobody slips", () => {
    const s = arena(makePlayer("bot", 0, 0), makePlayer("r", NEAR_EDGE, 0));
    const toRival = (w: BotWeights) => scoreDirection(s, s.players[0]!, 1, 0, w);
    for (const w of [medium, hard]) expect(toRival(w)).toBe(toRival({ ...w, slipPressure: 1 }));
  });
});

describe("Miss Hush is not selectable yet", () => {
  it("has 10 stat points like the others, but no picker, message or bot can choose her", () => {
    const { power, agility, endurance } = CHARACTERS.skunk.stats;
    expect([power, agility, endurance]).toEqual([3, 4, 3]);
    expect(CHARACTER_IDS).toEqual(["elephant", "monkey", "turtle"]);
    expect(parseClientMsg({ t: "pick", character: "monkey" })).not.toBeNull();
    expect(parseClientMsg({ t: "pick", character: "skunk" })).toBeNull();
    for (let seed = 0; seed < 200; seed++) {
      expect(pickBotSetup(seed, 3).map((b) => b.character)).not.toContain("skunk");
    }
  });
});
