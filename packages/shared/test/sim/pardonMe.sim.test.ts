/**
 * Miss Hush must not beat the fighters everyone gets. At every bot level, with four bots, her share of the decided
 * matches must stay at or below the best of the other three. The same for very good players: pardonMeStrong.sim.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { BotDifficulty } from "../../src/types";
import { playFourFighters } from "./fourFighters";

declare const console: { log(...args: unknown[]): void };

const MATCHES = 400;
/** Does not overlap the seeds of the other sims. */
const SEED_BASE = 20_000;

describe("Miss Hush against the three other fighters", () => {
  for (const level of ["easy", "medium", "hard"] satisfies BotDifficulty[]) {
    it(`${level} bots: she wins no more often than the best of them`, () => {
      const { share, hits, text } = playFourFighters(level, MATCHES, SEED_BASE);
      console.log(`${level}: ${text}`);
      expect(hits).toBeGreaterThan(0); // the skill was really in play
      expect(share("skunk")).toBeLessThanOrEqual(Math.max(share("elephant"), share("monkey"), share("turtle")));
    });
  }
});
