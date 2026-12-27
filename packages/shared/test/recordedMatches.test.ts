/**
 * Recorded matches: today's game must play out exactly as saved in test/recorded.
 *
 * Every match is played again from its seed, with the same thumbs and bots. If one fails, today's game
 * plays differently. Not on purpose? Undo the change. On purpose? Save the new matches with
 *   pnpm --filter @splash-sumo/shared exec vitest run recordedMatches -u
 * and say in the pull request what plays differently.
 */
import { describe, expect, it } from "vitest";
import { BotController } from "../src/bots/bot";
import { pickBotSetup } from "../src/bots/names";
import { CONFIG } from "../src/config";
import { createRng } from "../src/rng";
import { createMatch, step } from "../src/simulation";
import type { BotDifficulty, Inputs, MatchState, Player, PlayerInput, SimEvent } from "../src/types";
import { withPortableMath } from "./portableMath";

/** What a person's thumb does each tick. Nothing means that no input arrived. */
type Thumb = (me: Player, seq: number) => PlayerInput | undefined;

/** Runs around in the middle of the arena, pushes the stick too far, lets go, holds the skill button. */
function messy(seed: number): Thumb {
  const rand = createRng(seed);
  let until = 0;
  let next: Omit<PlayerInput, "seq"> | undefined;
  return (me, seq) => {
    if (seq >= until) {
      until = seq + 6 + Math.floor(rand() * 24);
      const angle = rand() * 2 * Math.PI;
      const reach = rand() * 1.5;
      const dirX = Math.cos(angle) * reach - me.x * 0.2;
      const dirZ = Math.sin(angle) * reach - me.z * 0.2;
      const skill = rand() < 0.4;
      next = rand() < 0.1 ? undefined : { dirX, dirZ, skill };
    }
    return next && { seq, ...next };
  };
}

/** Stands on the last tiles in the middle, which stay until sudden death. */
function middle(): Thumb {
  return (me, seq) => {
    const angle = (me.slot * Math.PI) / 2;
    return { seq, dirX: Math.cos(angle) - me.x, dirZ: Math.sin(angle) - me.z, skill: false };
  };
}

const still = (): Thumb => () => undefined;

interface Recording {
  seed: number;
  /** How many of the four are people; the others are bots. */
  people: number;
  thumb?: (seed: number) => Thumb;
  bots?: BotDifficulty;
}

/**
 * Of the first twelve seeds of each kind, these together noticed the most small changes to the rules.
 * (solo-easy is another seed since the stronger Ground Slam, so that together they still show everything.)
 */
const MATCHES: Record<string, Recording> = {
  "solo-easy": { seed: 2, people: 1, bots: "easy" },
  "solo-medium": { seed: 9, people: 1, bots: "medium" },
  "solo-hard": { seed: 9, people: 1, bots: "hard" },
  "two-people": { seed: 5, people: 2, bots: "medium" },
  "four-people": { seed: 12, people: 4 },
  "only-bots": { seed: 12, people: 0, bots: "hard" },
  "nobody-moves": { seed: 12, people: 4, thumb: still },
  "sudden-death": { seed: 1, people: 4, thumb: middle },
};

const CHECK_EVERY_S = 5;
const LONGEST_S = 180;

/** Six decimals: easy to read, and far finer than anything a player could see. */
const text = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v));

const FIGHTER = [
  "alive", "x", "z", "vx", "vz", "facing", "hitStunMs", "fallingMs", "lastHitById", "lastHitAtMs", "lastHitCause",
  "skillCooldownMs", "skillPhase", "skillPhaseMs", "spiritAngle", "rockCooldownMs",
] as const;

/** The whole match at this moment: the arena, one digit per tile, and every fighter. */
function checkpoint(s: MatchState): string[] {
  return [
    `--- ${text(s.timeMs / 1000)} s, random ${s.rng}, edge ring ${s.edgeRing}, rocks ${s.rocks.length}`,
    `floor ${s.tiles.map((t) => t.state).join("")}`,
    ...s.players.map((p) => `${p.id} ${FIGHTER.map((f) => `${f} ${text(p[f])}`).join(", ")}`),
    "---",
  ];
}

/** Plays one match, set up as in the real game, and writes down what happened. */
function play({ seed, people, thumb = messy, bots = "easy" }: Recording) {
  const setups = pickBotSetup(seed, 4).map((s, i) => ({
    ...s,
    id: i < people ? `player${i + 1}` : `bot${i + 1 - people}`,
    isBot: i >= people,
  }));
  const thumbs = setups.slice(0, people).map((_, i) => thumb(seed + i));
  const brains = setups.slice(people).map((s, i) => new BotController(s.id, bots, (seed ^ (i + 1)) >>> 0));

  let state = createMatch(seed, setups);
  const events: SimEvent[] = [];
  const lines = setups.map((s) => `${s.id}: ${s.nickname}, ${s.character}`);
  for (let seq = 1; !state.result && seq <= LONGEST_S * CONFIG.TICK_HZ; seq++) {
    const inputs: Inputs = {};
    thumbs.forEach((t, i) => (inputs[setups[i]!.id] = t(state.players[i]!, seq)));
    for (const b of brains) inputs[b.playerId] = b.input(state, seq);
    const after = step(state, inputs);
    state = after.state;
    events.push(...after.events);
    for (const { type, ...about } of after.events) lines.push(`${text(state.timeMs / 1000)} ${type} ${text(about)}`);
    if (state.result || seq % (CHECK_EVERY_S * CONFIG.TICK_HZ) === 0) lines.push(...checkpoint(state));
  }
  return { events, result: state.result, text: `${lines.join("\n")}\n` };
}

describe("recorded matches", () => {
  const played = withPortableMath(() => Object.entries(MATCHES).map(([name, match]) => ({ name, ...play(match) })));

  it.each(played)("$name plays out as recorded", async ({ name, text }) => {
    await expect(text).toMatchFileSnapshot(`./recorded/${name}.txt`);
  });

  it("together they show everything that can happen in today's game", () => {
    const seen = new Set<string>();
    for (const { events, result } of played) {
      seen.add(result?.draw ? "draw" : "winner");
      for (const e of events) {
        seen.add(e.type);
        if (e.type === "skillUsed") seen.add(e.skill);
        if (e.type === "eliminated") seen.add(`out by ${e.cause}`);
      }
    }
    expect([...seen].sort()).toEqual(
      [
        "hit", "fall", "eliminated", "skillUsed", "slamImpact", "lavaRockThrown", "rockImpact", "eruptionIncoming",
        "eruptionImpact", "suddenDeath", "edgeShrink", "matchEnd", "slam", "dash", "shell", "out by 1", "out by 2",
        "out by 3", "out by 4", "winner", "draw",
      ].sort(),
    );
  });
});
