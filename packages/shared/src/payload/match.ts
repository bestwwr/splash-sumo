/**
 * A match of the payload mode: two rounds, and the teams swap sides in between. The tub that goes further wins.
 * If both get home, the faster one wins.
 *
 *   createPayloadMatch → stepPayloadMatch … → startSecondRound → stepPayloadMatch …     (pure, like a round)
 */
import type { Inputs } from "../types";
import { PAYLOAD } from "./config";
import type { PayloadEvent } from "./returns";
import { createPayloadRound, settlePayloadRound, stepPayloadRound, type PayloadRound } from "./round";
import type { PayloadSetup, Team } from "./teams";
import { countAtTub } from "./tub";

export interface PayloadMatch {
  /**
   * - `round`: a round is on, maybe in extra time.
   * - `break`: the first round is over, and `startSecondRound` goes on.
   * - `ride`: the second team has just won by distance, and its tub rides home by itself.
   * - `over`: that was the match.
   */
  phase: "round" | "break" | "ride" | "over";
  seed: number;
  setups: PayloadSetup[];
  /** The round that is on, or the last one. */
  round: PayloadRound;
  /** The last time a pusher was at the tub in this round (ms). */
  pusherAtMs: number;
  /** One for each round that is over. The first one is the mark to beat in the second round. */
  results: RoundResult[];
}

/** What a team reached as pushers. Both numbers are cut to one decimal, and so they are compared. */
export interface RoundResult {
  team: Team;
  home: boolean;
  /** How far the tub came. 20 only if it got home. */
  meters: number;
  /** When the round ended. */
  seconds: number;
}

/** The first round. `pushing` is the team that begins with the tub. */
export function createPayloadMatch(seed: number, setups: PayloadSetup[], pushing: Team): PayloadMatch {
  return { phase: "round", seed, setups, round: createPayloadRound(seed, setups, pushing), pusherAtMs: -1, results: [] };
}

/** After the break: the teams swap sides, and everything else starts as in the first round. */
export function startSecondRound(match: PayloadMatch): PayloadMatch {
  if (match.phase !== "break") return match;
  const pushing: Team = match.round.pushing === 0 ? 1 : 0;
  return { ...createPayloadMatch(match.seed, match.setups, pushing), results: match.results };
}

/** Who has won the match: a team, or nobody in a draw. Null while that is open. */
export function winnerOf({ results: [first, second] }: PayloadMatch): Team | "draw" | null {
  if (!first || !second) return null;
  const lead = compareResults(second, first);
  return lead > 0 ? second.team : lead < 0 ? first.team : "draw";
}

/**
 * Until the time is up (ms). In the second round, that is the time to beat when the first tub got home.
 * Below 0 in extra time.
 */
export function timeLeft({ round, results: [first] }: PayloadMatch): number {
  return (first?.home ? Math.min(first.seconds * 1000, PAYLOAD.ROUND_MS) : PAYLOAD.ROUND_MS) - round.timeMs;
}

/** Play one tick. */
export function stepPayloadMatch(prev: PayloadMatch, inputs: Inputs): { state: PayloadMatch; events: PayloadEvent[] } {
  if (prev.phase !== "round") return settle(prev);
  const { state: round, events } = stepPayloadRound(prev.round, inputs);
  const pusherAtMs = countAtTub(round).pushers > 0 ? round.timeMs : prev.pusherAtMs;
  const state: PayloadMatch = { ...prev, round, pusherAtMs };

  const result = resultOf(round);
  const [first] = prev.results;
  const passed = first !== undefined && compareResults(result, first) > 0;
  const tooLate = first !== undefined && first.home && result.seconds > first.seconds;
  if (result.home || passed || tooLate || isTimeUp(state)) {
    state.results = [...prev.results, result];
    state.phase = !first ? "break" : passed && !result.home ? "ride" : "over";
  }
  return { state, events };
}

/** More than 0 when `a` is better than `b`, and 0 when they are level. */
function compareResults(a: RoundResult, b: RoundResult): number {
  if (a.home && b.home) return b.seconds - a.seconds;
  if (a.home !== b.home) return a.home ? 1 : -1;
  return a.meters - b.meters;
}

function resultOf({ pushing, tubAt, timeMs }: PayloadRound): RoundResult {
  return {
    team: pushing,
    home: tubAt >= PAYLOAD.PATH_LENGTH,
    meters: Math.floor(tubAt * 10) / 10,
    seconds: Math.floor(timeMs / 100) / 10,
  };
}

/** Is the time up, and the extra time too? It only starts with a pusher at the tub in the very last moment. */
function isTimeUp({ round: { timeMs }, pusherAtMs }: PayloadMatch): boolean {
  if (timeMs < PAYLOAD.ROUND_MS) return false;
  if (pusherAtMs < PAYLOAD.ROUND_MS) return true;
  return timeMs >= pusherAtMs + PAYLOAD.EXTRA_LEFT_MS || timeMs >= PAYLOAD.ROUND_MS + PAYLOAD.EXTRA_MS;
}

/** One tick after the end of a round. The results stay as they are, and a tub that has won rides home. */
function settle(prev: PayloadMatch): { state: PayloadMatch; events: PayloadEvent[] } {
  const { state: round, events } = settlePayloadRound(prev.round, prev.phase === "ride" ? rideSpeed(prev) : 0);
  const phase = prev.phase === "ride" && round.tubAt >= PAYLOAD.PATH_LENGTH ? "over" : prev.phase;
  return { state: { ...prev, round, phase }, events };
}

/** In about 3 seconds, but never slower than three pushers. */
function rideSpeed({ results }: PayloadMatch): number {
  const metersLeft = PAYLOAD.PATH_LENGTH - results.at(-1)!.meters;
  return Math.max(PAYLOAD.TUB_SPEEDS[3], (metersLeft * 1000) / PAYLOAD.RIDE_HOME_MS);
}
