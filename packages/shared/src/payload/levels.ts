/**
 * How strong the bots are. A new player starts with an easy match, and after every match one single bot changes
 * its level, so it never feels like a jump.
 */
import type { BotDifficulty } from "../types";
import { PayloadBot } from "./bot";
import { PAYLOAD } from "./config";
import type { PayloadSetup, Team } from "./teams";

/** The player's team in `pickPayloadTeams`. */
const PLAYER: Team = 0;

/** The bots of a match on this step of the ladder (PAYLOAD.BOT_STEPS): the teammates of the player, and the rivals. */
export function createPayloadBots(seed: number, setups: readonly PayloadSetup[], step: number): PayloadBot[] {
  const { mates, rivals } = PAYLOAD.BOT_STEPS[step]!;
  const levels: Record<Team, BotDifficulty[]> = { 0: [...mates], 1: [...rivals] };
  return setups
    .filter((s) => s.isBot)
    .map((s, i) => new PayloadBot(s.id, levels[s.team].shift()!, (seed ^ (i + 1)) >>> 0));
}

/** The step for the next match: a win makes it harder, a defeat easier, and after a draw it stays. */
export function nextStep(step: number, winner: Team | "draw"): number {
  const change = winner === "draw" ? 0 : winner === PLAYER ? 1 : -1;
  return Math.max(0, Math.min(PAYLOAD.BOT_STEPS.length - 1, step + change));
}
