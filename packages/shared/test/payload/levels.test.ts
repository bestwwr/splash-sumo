import { describe, expect, it } from "vitest";
import { createPayloadBots, nextStep, PAYLOAD, pickPayloadTeams, winnerOf } from "../../src/payload";
import type { BotDifficulty } from "../../src/types";
import { playBots, TEAMS } from "./helpers";

const { BOT_STEPS, FIRST_STEP } = PAYLOAD;
const LAST_STEP = BOT_STEPS.length - 1;
const STRENGTH: Record<BotDifficulty, number> = { easy: 0, medium: 1, hard: 2 };
const strengths = (levels: readonly BotDifficulty[]): number[] => levels.map((level) => STRENGTH[level]);

describe("the ladder", () => {
  it("a new player gets two medium teammates, against one medium and two easy rivals", () => {
    expect(BOT_STEPS[FIRST_STEP]).toEqual({ mates: ["medium", "medium"], rivals: ["medium", "easy", "easy"] });
  });

  it("every step is harder, but only one bot changes, and only by one level", () => {
    for (const [i, step] of BOT_STEPS.slice(1).entries()) {
      const easier = BOT_STEPS[i]!;
      const mates = strengths(step.mates).map((n, seat) => n - strengths(easier.mates)[seat]!);
      const rivals = strengths(step.rivals).map((n, seat) => n - strengths(easier.rivals)[seat]!);
      const changes = [...mates, ...rivals].filter((n) => n !== 0);
      expect(changes).toEqual([mates.some((n) => n !== 0) ? -1 : 1]);
    }
  });

  it("goes one step up after a win, one down after a defeat, and stays after a draw", () => {
    expect([nextStep(FIRST_STEP, 0), nextStep(FIRST_STEP, 1), nextStep(FIRST_STEP, "draw")]).toEqual([FIRST_STEP + 1, FIRST_STEP - 1, FIRST_STEP]);
    expect(nextStep(LAST_STEP, 0)).toBe(LAST_STEP);
    expect(nextStep(0, 1)).toBe(0);
  });
});

describe("the bots of a match", () => {
  it("every teammate and every rival gets a level of this step, and the player plays alone", () => {
    for (const [i, step] of BOT_STEPS.entries()) {
      const bots = createPayloadBots(7, TEAMS, i).map((bot) => [bot.playerId, bot.difficulty]);
      const [a, b, c] = step.rivals;
      expect(bots).toEqual([["bot1", a], ["bot2", step.mates[0]], ["bot3", b], ["bot4", step.mates[1]], ["bot5", c]]);
    }
  });

  it("they play a whole match next to a player who does nothing, and the same one again for the same seed", () => {
    const setups = pickPayloadTeams(4, { id: "you", nickname: "Player", character: "turtle" });
    const play = (seed: number) => playBots(4, setups, 1, createPayloadBots(seed, setups, FIRST_STEP));
    const end = play(4);
    expect(winnerOf(end)).not.toBeNull();
    expect(play(4)).toEqual(end);
    expect(play(5)).not.toEqual(end);
  }, 30_000);
});
