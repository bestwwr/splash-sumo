/**
 * The ladder of bot levels in the payload mode (PAYLOAD.BOT_STEPS), with a bot in the seat of the player: an easy
 * one for somebody new, a medium one for somebody who knows the game. No bot plays like a person, so only this is
 * checked: a new player wins most of their first matches, and no step stays easy for ever.
 */
import { describe, expect, it } from "vitest";
import { createPayloadBots, PAYLOAD, PayloadBot, pickPayloadTeams, winnerOf, type Team } from "../../src/payload";
import type { BotDifficulty } from "../../src/types";
import { playBots } from "../payload/helpers";

declare const console: { log(...args: unknown[]): void };

const MATCHES = 60;
/** Does not overlap the seeds of the other sims. */
const SEED_BASE = 40_000;
const { BOT_STEPS, FIRST_STEP } = PAYLOAD;

/** How many of these matches the player's team wins. A draw is half a win. */
function winsOf(player: BotDifficulty, step: number): number {
  let wins = 0;
  for (let k = 1; k <= MATCHES; k++) {
    const seed = SEED_BASE + k;
    const setups = pickPayloadTeams(seed, { id: "you", nickname: "Player", character: PAYLOAD.FIGHTERS[seed % 3]! });
    const bots = [new PayloadBot("you", player, seed * 1013 + 1), ...createPayloadBots(seed, setups, step)];
    const winner = winnerOf(playBots(seed, setups, (seed % 2) as Team, bots));
    wins += winner === 0 ? 1 : winner === "draw" ? 0.5 : 0;
  }
  return wins;
}

describe("payload mode: the ladder of bot levels", () => {
  it.each(["easy", "medium"] as const)("%s bot in the seat of the player", (player) => {
    const wins = BOT_STEPS.map((_, step) => winsOf(player, step));
    console.log(
      [
        `| Teammates | Rivals | Wins of ${MATCHES} (${player} bot as the player) |`,
        "|---|---|---|",
        ...BOT_STEPS.map(({ mates, rivals }, step) => `| ${mates.join(", ")} | ${rivals.join(", ")} | ${wins[step]} |`),
      ].join("\n"),
    );
    expect(wins[FIRST_STEP]).toBeGreaterThan((MATCHES * 2) / 3);
    expect(wins.at(-1)).toBeLessThan(MATCHES / 3);
  });
});
