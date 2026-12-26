/**
 * The bots of the payload mode, one rule at a time. How fair whole matches with them are is checked in test/sim.
 *
 * Bots decide with sin and cos, and those round differently on other chips. So there is room in every limit here.
 */
import { describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config";
import { hexKey, hexToWorld, worldToHex } from "../../src/hex";
import {
  isPath,
  metersAlong,
  pathPoint,
  PAYLOAD,
  PayloadBot,
  stepPayloadMatch,
  winnerOf,
  type PayloadMatch,
  type PayloadPlayer,
  type RoundResult,
} from "../../src/payload";
import { SkillPhase, TileState, type BotDifficulty, type PlayerInput, type Tile } from "../../src/types";
import { around, matchAt, playBots, TEAMS } from "./helpers";

const SECOND = CONFIG.TICK_HZ;
const LEVELS = ["easy", "medium", "hard"] as const;
const { FIGHTERS } = PAYLOAD;
/** Meters from the middle of the tub: right next to it, and just not at it any more. */
const CLOSE = PAYLOAD.TUB_RADIUS + CONFIG.PLAYER_RADIUS + 0.15;
const OUTSIDE = PAYLOAD.TUB_REACH + 0.1;

interface Place {
  x: number;
  z: number;
}
type Fighter = Place & Partial<PayloadPlayer>;

/** You, bot2 and bot4 push, and the tub is here. Only these fighters are there: the others are out for good. */
function scene(there: Record<string, Fighter>, tubAt = 9, seconds = 20): PayloadMatch {
  const out: Partial<PayloadPlayer> = { alive: false, eliminatedAtMs: 1e9 };
  return matchAt(seconds, tubAt, Object.fromEntries(TEAMS.map(({ id }) => [id, there[id] ?? out])));
}

/** The same, but some of the floor is gone for good. */
function without(match: PayloadMatch, isGone: (tile: Tile) => boolean): PayloadMatch {
  const tiles = match.round.tiles.map((t) => (isGone(t) ? { ...t, state: TileState.GONE, changedAtMs: 1e9 } : t));
  return { ...match, round: { ...match.round, tiles } };
}
const onlyPath = (match: PayloadMatch): PayloadMatch => without(match, (t) => !isPath(t));

/** The same, but the floor around this place goes down in a moment. */
function sinking(match: PayloadMatch, place: Place): PayloadMatch {
  const changedAtMs = match.round.timeMs - CONFIG.WARNING_MS + 100;
  const tiles = match.round.tiles.map((t) => (meters(hexToWorld(t), place) < 0.9 ? { ...t, state: TileState.WARNING, changedAtMs } : t));
  return { ...match, round: { ...match.round, tiles } };
}

/** What a bot does while everything stands still, also the bot. Only the clock goes on. */
function watch(match: PayloadMatch, id: string, level: BotDifficulty, seconds: number): PlayerInput[] {
  const bot = new PayloadBot(id, level, 1);
  return Array.from({ length: seconds * SECOND }, (_, tick) => {
    const timeMs = match.round.timeMs + Math.round((tick * 1000) / SECOND);
    return bot.input({ ...match, round: { ...match.round, timeMs } }, tick);
  });
}

/** One bot plays until this is done, and the others do nothing. `hold` keeps somebody at a place, wherever the tub is. */
function play(
  match: PayloadMatch,
  id: string,
  level: BotDifficulty,
  seconds: number,
  isDone: (match: PayloadMatch) => boolean = () => false,
  hold: (tubAt: number) => Record<string, Place> = () => ({}),
): PayloadMatch[] {
  const bot = new PayloadBot(id, level, 1);
  const matches: PayloadMatch[] = [];
  for (let tick = 1; tick <= seconds * SECOND && match.phase === "round" && !isDone(match); tick++) {
    const held = hold(match.round.tubAt);
    const players = match.round.players.map((p) => (held[p.id] ? { ...p, ...held[p.id], vx: 0, vz: 0 } : p));
    const now = { ...match, round: { ...match.round, players } };
    match = stepPayloadMatch(now, { [id]: bot.input(now, tick) }).state;
    matches.push(match);
  }
  return matches;
}

const fighter = ({ round }: PayloadMatch, id: string): PayloadPlayer => round.players.find((p) => p.id === id)!;
const meters = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.z - b.z);
const fromTub = (match: PayloadMatch, id: string): number => meters(fighter(match, id), pathPoint(match.round.tubAt));
const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

/** How much of its thumb points from one place to the other: 1 is straight there at full speed, -1 is the opposite. */
function toward(inputs: PlayerInput[], from: Place, to: Place): number {
  return mean(inputs.map((i) => (i.dirX * (to.x - from.x) + i.dirZ * (to.z - from.z)) / meters(from, to)));
}

describe("its way", () => {
  it.each(LEVELS)("alone, it pushes the tub home on nothing but the path (%s)", (level) => {
    const matches = play(onlyPath(scene({ bot2: pathPoint(PAYLOAD.PUSHERS_START) }, 0, 0)), "bot2", level, 60);
    expect(matches.at(-1)!.results).toMatchObject([{ home: true }]);
  });

  it.each(LEVELS)("it comes back along the path, and never waits where it came back (%s)", (level) => {
    for (const tubAt of [0, 4, 8, 12, 16, 19]) {
      const ways = { bot1: PAYLOAD.DEFENDERS_RETURN, bot2: Math.max(PAYLOAD.PUSHERS_START, tubAt - PAYLOAD.PUSHERS_RETURN) };
      for (const [id, from] of Object.entries(ways)) {
        // A rival is at the tub, so there is a reason to go.
        const rival = id === "bot1" ? "bot2" : "bot1";
        const start = onlyPath(scene({ [id]: pathPoint(from), [rival]: around(tubAt, 90, CLOSE) }, tubAt));
        const way = play(start, id, level, 10, (m) => fromTub(m, id) <= PAYLOAD.TUB_REACH);
        expect(way.length / SECOND, `the way to the tub at ${tubAt} m, for ${id}`).toBeLessThan(1.5 + Math.abs(from - tubAt) / 3.2);
        expect(way.filter((m) => meters(fighter(m, id), pathPoint(from)) < 1.5).length / SECOND).toBeLessThan(2);
        expect(way.some((m) => fighter(m, id).fallingMs >= 0)).toBe(false);
      }
    }
  });
});

describe("who it plays against", () => {
  const me = around(9, 180, CLOSE);
  /** Just outside of the ring, so they do not count at the tub. Next to a hole, so a rival is worth a shove. */
  const next = around(9, 90, OUTSIDE);
  const alone = (level: BotDifficulty) => watch(onlyPath(scene({ bot2: me })), "bot2", level, 3);

  it.each<[string, string, Partial<PayloadPlayer>]>([
    ["a teammate", "bot4", {}],
    ["a rival who has just come back", "bot1", { protectedUntilMs: 60_000 }],
    ["a rival who falls", "bot1", { fallingMs: 100 }],
    ["a rival who is out", "bot1", { alive: false, eliminatedAtMs: 1e9 }],
    ["a turtle in its shell", "bot1", { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 60_000 }],
  ])("not %s: it plays as if nobody was there", (_, id, more) => {
    for (const level of LEVELS) {
      expect(watch(onlyPath(scene({ bot2: me, [id]: { ...next, ...more } })), "bot2", level, 3)).toEqual(alone(level));
    }
  });

  it("(any other rival there makes it play differently)", () => {
    for (const level of LEVELS) {
      expect(watch(onlyPath(scene({ bot2: me, bot1: next })), "bot2", level, 3)).not.toEqual(alone(level));
    }
  });

  it.each(["easy", "medium"] as const)("not a rival who is neither at the tub nor next to a hole (%s)", (level) => {
    const there = { bot2: around(15, 180, 2) };
    const rival = { bot1: pathPoint(10) };
    expect(watch(scene({ ...there, ...rival }, 15), "bot2", level, 3)).toEqual(watch(scene(there, 15), "bot2", level, 3));
  });

  it("it shoves them away from the tub and toward the nearest hole, half and half", () => {
    const tub = pathPoint(9);
    const ways = [0, 45, 90, 135, 180, 225, 270, 315].flatMap((degrees) => {
      return [45, -45].map((side) => {
        // One hole, to the left or to the right behind the rival. The bot is on the other side.
        const rival = around(9, degrees, CLOSE + 0.1);
        const there = scene({ bot1: rival, bot2: around(9, degrees - side, CLOSE) });
        const fromHole = (t: Tile) => meters(hexToWorld(t), around(9, degrees + side, 2.6));
        const tile = there.round.tiles.reduce((a, b) => (fromHole(b) < fromHole(a) ? b : a));
        const hole = hexToWorld(tile);
        const [out, far] = [meters(tub, rival), meters(rival, hole)];
        const to = {
          x: rival.x + (rival.x - tub.x) / out + (hole.x - rival.x) / far,
          z: rival.z + (rival.z - tub.z) / out + (hole.z - rival.z) / far,
        };
        return toward(watch(without(there, (t) => t === tile), "bot2", "hard", 3).slice(SECOND), rival, to);
      });
    });
    expect(mean(ways)).toBeGreaterThan(0.78);
  });

  it("one that makes no difference at the tub goes for a rival there, and one that does stays", () => {
    const [here, rival] = [around(9, 20, CLOSE), around(9, 20, CLOSE + 0.7)];
    const goes = (more: Record<string, Fighter>): number =>
      toward(watch(scene({ bot2: here, bot1: rival, ...more }), "bot2", "hard", 4).slice(SECOND), here, rival);
    // One against one: the tub stands still, with it or without it.
    expect(goes({})).toBeGreaterThan(0.6);
    // Two against one: it only rolls because both are there.
    expect(goes({ bot4: around(9, 260, CLOSE) })).toBeLessThan(0.3);
  });

  it.each([
    ["easy", 7],
    ["medium", 4],
    ["hard", 3.5],
  ] as const)("no rival can just stand at the tub: %s bots shove them away within %d s on average", (level, limit) => {
    const seconds: number[] = [];
    for (const [id, rival, start] of [["bot2", "bot1", 180], ["bot1", "bot2", 0]] as const) {
      for (const character of FIGHTERS) {
        for (const degrees of [45, 135, 225, 315]) {
          const there = { [id]: { ...around(9, start, 3), character }, [rival]: around(9, degrees, CLOSE) };
          seconds.push(play(scene(there), id, level, 20, (m) => fromTub(m, rival) > PAYLOAD.TUB_REACH).length / SECOND);
        }
      }
    }
    expect(mean(seconds)).toBeLessThan(limit);
  });
});

describe("its place at the tub", () => {
  /** On average over a few seconds: the angle between a teammate of the bot and the bot, seen from the tub. */
  function angleTo(isBot: boolean, degrees: number, level: BotDifficulty): number {
    const mate = (tubAt: number) => ({ you: around(tubAt, degrees, CLOSE) });
    const start = scene({ you: { ...mate(9).you, isBot }, bot2: around(9, 180, 3) });
    const late = play(start, "bot2", level, 5, () => false, mate).slice(3 * SECOND);
    return mean(
      late.map((match) => {
        const tub = pathPoint(match.round.tubAt);
        const [a, b] = [fighter(match, "you"), fighter(match, "bot2")];
        const cos = ((a.x - tub.x) * (b.x - tub.x) + (a.z - tub.z) * (b.z - tub.z)) / meters(a, tub) / meters(b, tub);
        return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      }),
    );
  }

  it.each(LEVELS)("it leaves the player room and takes the other side, but it does not do that for a bot (%s)", (level) => {
    const directions = [0, 60, 120, 180, 240, 300];
    const [player, bot] = [false, true].map((isBot) => mean(directions.map((degrees) => angleTo(isBot, degrees, level))));
    expect(player).toBeGreaterThan(115);
    expect(bot).toBeLessThan(player! - 15);
  });

  /**
   * How much its thumb points to the tub when it is at the edge of the ring. Two rivals are there, so one more
   * pusher makes no difference.
   */
  function goesIn(level: BotDifficulty, seconds: number, first?: Partial<RoundResult>): number {
    const there = { bot1: around(5, 200, CLOSE), bot3: around(5, 340, CLOSE), bot5: around(5, 0, CLOSE + 0.6) };
    const results = first ? [{ team: 1 as const, home: false, meters: 10, seconds: 60, ...first }] : [];
    const thumbs = watch({ ...scene(there, 5, seconds), results }, "bot5", level, 4).slice(SECOND);
    return toward(thumbs, there.bot5, pathPoint(5));
  }

  it.each(LEVELS)("in the last 10 seconds and the extra time, it goes in there, needed or not (%s)", (level) => {
    const usual = goesIn(level, 20);
    expect(goesIn(level, 45)).toBe(usual);
    for (const seconds of [50, 61]) expect(goesIn(level, seconds)).toBeGreaterThan(usual + 0.1);
  });

  it.each(LEVELS)("the same in the second round, before the time to beat is over (%s)", (level) => {
    const usual = goesIn(level, 20);
    expect(goesIn(level, 15, { home: true, seconds: 30 })).toBe(usual);
    expect(goesIn(level, 20, { home: true, seconds: 30 })).toBeGreaterThan(usual + 0.1);
    // The first tub did not get home: there is time until the end.
    expect(goesIn(level, 20, { meters: 12 })).toBe(usual);
  });
});

describe("its skill", () => {
  /** At a tub that has come 9 m: the bot, and a rival who runs toward it. */
  const AT_TUB = {
    elephant: [around(9, 180, CLOSE), around(9, 120, CLOSE + 0.1)],
    monkey: [around(9, 130, CLOSE), around(9, 90, CLOSE + 0.5)],
    turtle: [around(9, 180, CLOSE), around(9, 145, CLOSE + 0.1)],
  } as const;
  /** The same at the side of the path, with holes next to it, and the tub is far away. */
  const AT_HOLE = {
    elephant: [around(9, 90, 1), around(9, 90, 2.2)],
    monkey: [around(9, 90, 0.6), around(9, 90, 2.2)],
    turtle: [around(9, 90, 2.2), around(9, 90, 1.1)],
  } as const;
  function pair(character: (typeof FIGHTERS)[number], [here, there]: readonly [Place, Place]): { bot2: Fighter; bot1: Fighter } {
    const far = meters(here, there);
    const run = { vx: ((here.x - there.x) / far) * 4, vz: ((here.z - there.z) / far) * 4 };
    return { bot2: { ...here, character }, bot1: { ...there, ...run } };
  }

  /** How many times it presses the button in 10 seconds. It decides 10 times in a second. */
  const presses = (match: PayloadMatch, level: BotDifficulty): number => watch(match, "bot2", level, 10).filter((i) => i.skill).length;

  /** It presses as often as its level does when it sees a chance: 8%, 50% or 100% of the time. */
  function expectChance(match: PayloadMatch, level: BotDifficulty): void {
    const [min, max] = { easy: [1, 20], medium: [25, 75], hard: [85, 100] }[level] as [number, number];
    expect(presses(match, level)).toBeGreaterThanOrEqual(min);
    expect(presses(match, level)).toBeLessThanOrEqual(max);
  }

  describe.each(FIGHTERS)("%s", (character) => {
    const { bot1, bot2 } = pair(character, AT_TUB[character]);
    const hole = pair(character, AT_HOLE[character]);

    it.each(LEVELS)("is for rivals at the tub, or next to a hole (%s)", (level) => {
      expectChance(scene({ bot1, bot2 }), level);
      expectChance(onlyPath(scene(hole, 15)), level);
      expect(presses(scene(hole, 15), level)).toBe(0); // no hole there, and no tub
    });

    it.each<[string, Record<string, Fighter>]>([
      ["a teammate", { bot2, bot4: bot1 }],
      ["a rival who has just come back", { bot2, bot1: { ...bot1, protectedUntilMs: 60_000 } }],
      ["a rival who falls", { bot2, bot1: { ...bot1, fallingMs: 100 } }],
      ["anyone while it is protected itself", { bot2: { ...bot2, protectedUntilMs: 60_000 }, bot1 }],
      ["anyone while it is not ready", { bot2: { ...bot2, skillCooldownMs: 5000 }, bot1 }],
      ["anyone while it falls", { bot2: { ...bot2, fallingMs: 100 }, bot1 }],
    ])("is not for %s", (_, there) => {
      for (const level of LEVELS) expect(presses(scene(there), level)).toBe(0);
    });
  });

  it("only a hard elephant sees that a rival will be gone in time", () => {
    const { bot1, bot2 } = pair("elephant", AT_TUB.elephant);
    const match = scene({ bot2, bot1: { ...bot1, vx: -bot1.vx!, vz: -bot1.vz! } });
    expectChance(match, "easy");
    expectChance(match, "medium");
    expect(presses(match, "hard")).toBe(0);
  });

  it("only a hard monkey does not dash a rival toward the tub", () => {
    const match = scene({ bot2: { ...around(9, 90, CLOSE + 1.2), character: "monkey" }, bot1: around(9, 90, CLOSE + 0.1) });
    expectChance(match, "easy");
    expectChance(match, "medium");
    expect(presses(match, "hard")).toBe(0);
  });

  it.each(["elephant", "turtle"] as const)("only a hard %s does not use it on floor that goes down", (character) => {
    const { bot1, bot2 } = pair(character, AT_TUB[character]);
    const match = sinking(scene({ bot1, bot2 }), bot2);
    expectChance(match, "easy");
    expectChance(match, "medium");
    expect(presses(match, "hard")).toBe(0);
  });

  it("a monkey does not dash over a gap to a rival, but an easy one does not see that", () => {
    const match = onlyPath(scene({ bot2: { ...pathPoint(7.5), character: "monkey" }, bot1: pathPoint(9.4) }, 4));
    const gap = (at: number) => without(match, (t) => Math.abs(metersAlong(hexToWorld(t)) - at) < 0.9);
    for (const level of LEVELS) expectChance(gap(10.3), level); // behind the rival
    expectChance(gap(8.5), "easy");
    expect([presses(gap(8.5), "medium"), presses(gap(8.5), "hard")]).toEqual([0, 0]);
  });

  it("a monkey dashes to solid floor when the tile under it goes down, but an easy one does not see that", () => {
    const here = around(3, 90, 2);
    const match = sinking(scene({ bot2: { ...here, character: "monkey" } }), here);
    const keyAt = ({ x, z }: Place): string => hexKey(worldToHex(x, z).q, worldToHex(x, z).r);
    const tiles = new Map(match.round.tiles.map((t) => [hexKey(t.q, t.r), t]));

    expect(presses(match, "easy")).toBe(0);
    for (const level of ["medium", "hard"] as const) {
      expectChance(match, level);
      for (const { skill, dirX, dirZ } of watch(match, "bot2", level, 10)) {
        const landing = { x: here.x + dirX * CONFIG.DASH_DISTANCE, z: here.z + dirZ * CONFIG.DASH_DISTANCE };
        if (skill) expect(tiles.get(keyAt(landing))).toMatchObject({ state: TileState.SOLID });
      }
    }
  });

  it("a turtle hides from whoever runs into it, a slam and a dash", () => {
    const { bot1, bot2 } = pair("turtle", AT_TUB.turtle);
    const slam: Partial<PayloadPlayer> = { character: "elephant", skillPhase: SkillPhase.WINDUP, skillPhaseMs: 200, vx: 0, vz: 0 };
    const dash: Partial<PayloadPlayer> = {
      ...{ character: "monkey", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 150 },
      ...{ dashDirX: bot1.vx! / 4, dashDirZ: bot1.vz! / 4 },
    };
    for (const threat of [{}, slam, dash]) {
      for (const level of LEVELS) expectChance(scene({ bot2, bot1: { ...bot1, ...threat } }), level);
    }
    // From a rival who just stands there, only an easy one hides.
    const still = scene({ bot2, bot1: { ...bot1, vx: 0, vz: 0 } });
    expectChance(still, "easy");
    expect([presses(still, "medium"), presses(still, "hard")]).toEqual([0, 0]);
  });
});

describe("like a player", () => {
  const there = { bot2: around(3, 180, 3) };

  it.each(LEVELS)("it needs its reaction time at the start, after a fall and in the second round (%s)", (level) => {
    const bot = new PayloadBot("bot2", level, 1);
    /** How long it stands still from this moment on. */
    function expectReaction(match: PayloadMatch): void {
      let ms = -1;
      for (let tick = 0, isStill = true; isStill && tick < 3 * SECOND; tick++) {
        ms = Math.round((tick * 1000) / SECOND);
        const { dirX, dirZ } = bot.input({ ...match, round: { ...match.round, timeMs: match.round.timeMs + ms } }, tick);
        isStill = dirX === 0 && dirZ === 0;
      }
      expect(ms).toBeGreaterThanOrEqual(CONFIG.BOT_REACTION_MS[level]);
      expect(ms).toBeLessThan(CONFIG.BOT_REACTION_MS[level] + 3 * CONFIG.BOT_THINK_MS);
    }
    const start = scene(there, 3, 0);
    expectReaction(start);
    bot.input(scene({}, 3, 10), 0); // it is out
    expectReaction(scene(there, 3, 20));
    // Nobody has to ask it for anything in the break.
    expectReaction({ ...start, results: [{ team: 1, home: false, meters: 5, seconds: 60 }] });
  });

  it("it does nothing in the break, after the match and while it is out", () => {
    const bot = new PayloadBot("bot2", "hard", 1);
    for (let seq = 1; seq <= SECOND; seq++) {
      const now = [scene({}), ...(["break", "ride", "over"] as const).map((phase) => ({ ...scene(there), phase }))];
      for (const match of now) expect(bot.input(match, seq)).toEqual({ seq, dirX: 0, dirZ: 0, skill: false });
    }
  });

  it("it only looks at the match, and never changes it", () => {
    const match = scene({ bot2: { ...around(9, 180, CLOSE), character: "monkey" }, bot1: around(9, 90, CLOSE + 0.5), you: around(9, 0, CLOSE) });
    const before = JSON.stringify(match);
    for (const level of LEVELS) watch(match, "bot2", level, 3);
    expect(JSON.stringify(match)).toBe(before);
  });
});

describe("whole matches", () => {
  it.each([1, 2])("bots of every level play both rounds, and again in the same way (seed %i)", (seed) => {
    const create = () => TEAMS.map(({ id }, i) => new PayloadBot(id, LEVELS[(i + seed) % 3]!, seed * 100 + i));
    const mistakes = new Set<string>();
    let pressed: string[] = [];
    let [standing, waiting] = [0, 0];
    const end = playBots(seed, TEAMS, 0, create(), ({ round }, inputs) => {
      for (const [id, input] of Object.entries(inputs)) {
        // Not at all, as far as it goes, or only so far when it is easy. In the set-up, they go slowly.
        const thumb = Math.hypot(input!.dirX, input!.dirZ);
        if (![0, PAYLOAD.BOT.STROLL_SPEED, CONFIG.BOT_WEIGHTS.easy.speed, 1].some((far) => Math.abs(thumb - far) < 1e-9)) mistakes.add(`${id} moves its thumb ${thumb}`);
      }
      const now = Object.keys(inputs).filter((id) => inputs[id]!.skill);
      if (now.some((id) => pressed.includes(id))) mistakes.add("holds the button");
      pressed = now;

      for (const p of round.players.filter((p) => p.alive)) {
        const { PUSHERS_START, PUSHERS_RETURN, DEFENDERS_RETURN } = PAYLOAD;
        const rivalsReturn = p.team === round.pushing ? DEFENDERS_RETURN : Math.max(PUSHERS_START, round.tubAt - PUSHERS_RETURN);
        standing++;
        if (meters(p, pathPoint(rivalsReturn)) < 2) waiting++;
      }
    });
    expect([...mistakes]).toEqual([]);
    expect(winnerOf(end)).not.toBeNull();
    // It passes by the place where its rivals come back, but it does not wait there.
    expect(waiting / standing).toBeLessThan(0.04);
    expect(playBots(seed, TEAMS, 0, create())).toEqual(end);
  }, 30_000);
});
