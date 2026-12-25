/**
 * Miss Hush must not beat the fighters everyone gets. At every bot level: seeded 4-player matches with one of
 * each fighter, all four bots at that level, and every fighter in every spawn slot equally often. Her share of
 * the decided matches must stay at or below the best of the other three.
 */
import { describe, expect, it } from "vitest";
import { BotController } from "../../src/bots/bot";
import type { FighterId } from "../../src/characters";
import { createMatch, step } from "../../src/simulation";
import type { BotDifficulty, Inputs } from "../../src/types";

declare const console: { log(...args: unknown[]): void };

const MATCHES = 400;
const MAX_MS = 240_000;
/** Does not overlap the seeds of the other sims. */
const SEED_BASE = 20_000;
const FIGHTERS: FighterId[] = ["skunk", "elephant", "monkey", "turtle"];

describe("Miss Hush against the three other fighters", () => {
  for (const level of ["easy", "medium", "hard"] satisfies BotDifficulty[]) {
    it(`${level} bots: she wins no more often than the best of them`, () => {
      const wins: Record<FighterId, number> = { skunk: 0, elephant: 0, monkey: 0, turtle: 0 };
      let sprays = 0;
      let hits = 0;
      for (let k = 1; k <= MATCHES; k++) {
        const seed = SEED_BASE + k;
        const seats = FIGHTERS.map((_, i) => FIGHTERS[(i + k) % 4]!);
        if (k % 8 >= 4) seats.reverse(); // her neighbors change sides too
        let s = createMatch(seed, seats.map((character, i) => ({ id: `p${i}`, nickname: `Bot ${i}`, character, isBot: true })));
        const bots = seats.map((_, i) => new BotController(`p${i}`, level, seed * 1013 + i * 17 + 1));
        for (let seq = 1; !s.result && s.timeMs < MAX_MS; seq++) {
          const inputs: Inputs = {};
          for (const b of bots) inputs[b.playerId] = b.input(s, seq);
          const { state, events } = step(s, inputs);
          s = state;
          for (const e of events) {
            if (e.type !== "sprayImpact") continue;
            sprays++;
            hits += e.hitIds.length;
          }
        }
        const winner = s.result?.winnerId;
        if (winner) wins[seats[Number(winner.slice(1))]!]++;
      }
      const decided = FIGHTERS.reduce((n, f) => n + wins[f], 0);
      const share = (f: FighterId) => wins[f] / decided;
      console.log(
        `${level}: ${FIGHTERS.map((f) => `${f} ${(share(f) * 100).toFixed(1)}%`).join(", ")}; draws ${MATCHES - decided}; ` +
          `${(sprays / MATCHES).toFixed(1)} sprays per match, ${((hits / sprays) * 100).toFixed(0)} rivals hit per 100`,
      );
      expect(hits).toBeGreaterThan(0); // the skill was really in play
      expect(share("skunk")).toBeLessThanOrEqual(Math.max(share("elephant"), share("monkey"), share("turtle")));
    });
  }
});
