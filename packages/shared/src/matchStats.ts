import { EliminationCause, type MatchResult } from "./types";

export type StatCause = "survived" | "shove" | "floor" | "eruption" | "lava_rock";

export interface StatLine {
  playerId: string;
  place: number;
  players: number;
  draw: boolean;
  cause: StatCause;
  shovesDealt: number;
  durationMs: number;
}

const CAUSE_NAMES: Record<EliminationCause, StatCause> = {
  [EliminationCause.NONE]: "survived",
  [EliminationCause.SHOVE]: "shove",
  [EliminationCause.FLOOR]: "floor",
  [EliminationCause.ERUPTION]: "eruption",
  [EliminationCause.LAVA_ROCK]: "lava_rock",
};

/** One stat line per player for a finished match. */
export function statLines(result: MatchResult): StatLine[] {
  const players = result.placements.length;
  return result.placements.map((p) => ({
    playerId: p.playerId,
    place: p.place,
    players,
    draw: result.draw,
    cause: CAUSE_NAMES[p.cause],
    shovesDealt: result.placements.filter((q) => q.byId === p.playerId && q.cause === EliminationCause.SHOVE).length,
    // Sim time advances in 1000/30 ms ticks, so it's fractional; stats store whole ms (integer column).
    durationMs: Math.round(result.durationMs),
  }));
}
