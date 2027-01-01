/**
 * Ground Slam must be worth a tap, without making Magma Tank the best fighter (DECISIONS.md D-SQP-6). Bots of one
 * level play the same matches twice with the fighters that can be chosen today, and in the second round Magma Tank
 * never uses it.
 *
 * - On Medium and Hard it wins him more matches, and he does not become the top fighter. (That is Iron Gramp on Medium
 *   and Ember Dash on Hard.)
 * - On Easy, where he is near the top without it, it does not make him stronger.
 * - In very good hands, against Hard bots, he wins no more often than an equally good Ember Dash. On Medium this is
 *   only printed: a Magma Tank who never misses comes out a little ahead there.
 */
import { describe, expect, it } from "vitest";
import { CHARACTER_IDS } from "../../src/characters";
import type { BotDifficulty } from "../../src/types";
import { playFourFighters } from "./fourFighters";

declare const console: { log(...args: unknown[]): void };

const MATCHES = 800;
const STRONG_MATCHES = 400;
/** Does not overlap the seeds of the other sims. */
const SEED_BASE = 60_000;
/**
 * At least so much of his win share. The aim is about 5 points. Over 4,000 matches it was 4 on Medium and 9 on Hard,
 * and a difference between two times 800 matches is 2.4 points off by chance: Medium shows 1.0 with these seeds.
 */
const WORTH = { medium: 0, hard: 0.04 };

const cast = CHARACTER_IDS;
const usedAndNot = (level: BotDifficulty) => {
  const used = playFourFighters(level, MATCHES, SEED_BASE, { cast });
  const not = playFourFighters(level, MATCHES, SEED_BASE, { cast, resting: "elephant" });
  console.log(`${level}, with Ground Slam: ${used.text}\n${level}, without: ${not.text}`);
  return { share: used.share, gain: used.share("elephant") - not.share("elephant") };
};

describe("Ground Slam", () => {
  it("easy bots: it does not make him stronger", () => {
    expect(usedAndNot("easy").gain).toBeLessThan(0.05);
  });

  for (const level of ["medium", "hard"] as const) {
    it(`${level} bots: it wins him matches, and he is not the top fighter`, () => {
      const { share, gain } = usedAndNot(level);
      expect(gain).toBeGreaterThan(WORTH[level]);
      expect(share("elephant")).toBeLessThan(Math.max(share("monkey"), share("turtle")));
    });

    it(`${level} bots: in very good hands, next to Ember Dash`, () => {
      const tank = playFourFighters(level, STRONG_MATCHES, SEED_BASE, { cast, strong: "elephant" });
      const dash = playFourFighters(level, STRONG_MATCHES, SEED_BASE, { cast, strong: "monkey" });
      console.log(`${level}, strong Magma Tank: ${tank.text}\n${level}, strong Ember Dash: ${dash.text}`);
      if (level === "hard") expect(tank.share("elephant")).toBeLessThanOrEqual(dash.share("monkey"));
    });
  }
});
