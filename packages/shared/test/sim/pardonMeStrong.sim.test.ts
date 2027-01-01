/**
 * Miss Hush in very good hands: a stand-in for a player whose every spray hits and who shoves right after. Against
 * three bots she must win no more often than Ember Dash does in the same matches with an equally strong player.
 * Not on Easy: a player that strong wins about 7 in 10 matches there with either fighter.
 */
import { describe, expect, it } from "vitest";
import type { BotDifficulty } from "../../src/types";
import { playFourFighters } from "./fourFighters";

declare const console: { log(...args: unknown[]): void };

const MATCHES = 400;
/** The same matches as in pardonMe.sim.test.ts. */
const SEED_BASE = 20_000;

describe("Miss Hush and Ember Dash, each with a very good player", () => {
  for (const level of ["medium", "hard"] satisfies BotDifficulty[]) {
    it(`${level} bots: Miss Hush wins no more often`, () => {
      const hush = playFourFighters(level, MATCHES, SEED_BASE, { strong: "skunk" });
      const dash = playFourFighters(level, MATCHES, SEED_BASE, { strong: "monkey" });
      console.log(`${level}, strong Miss Hush: ${hush.text}\n${level}, strong Ember Dash: ${dash.text}`);
      expect(hush.hits).toBeGreaterThan(0); // the skill was really in play
      expect(hush.share("skunk")).toBeLessThanOrEqual(dash.share("monkey"));
    });
  }
});
