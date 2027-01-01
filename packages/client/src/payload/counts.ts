/** The anonymous play counts of this mode (docs/analytics.md): the same events as a normal solo match. */
import { winnerOf, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import type { GameAnalytics, MatchInfo } from "../analytics/analytics";
import { fpsStats } from "../analytics/fps";
import { YOU, type Moment } from "./solo";

export interface Counts {
  /** A match begins. */
  start(match: PayloadMatch): void;
  /** Every frame. The first one in which the match is won counts as its end. */
  frame(match: PayloadMatch, frameMs: number, moments: readonly Moment[]): void;
  rematchClicked(): void;
}

export function createCounts(analytics: GameAnalytics): Counts {
  /** The match that is on. Null before the first one, and once its end is counted. */
  let info: MatchInfo | null = null;
  let frameTimes: number[] = [];
  let skillsUsed = 0;

  return {
    start({ seed, setups }) {
      const { character } = setups.find(({ id }) => id === YOU)!;
      info = { mode: "big_splash", seed, series: "big_splash", character, difficulty: null, humans: 1, bots: setups.length - 1, viaInvite: false };
      frameTimes = [];
      skillsUsed = 0;
      analytics.matchStart(info);
    },
    frame(match, frameMs, moments) {
      if (!info) return;
      frameTimes.push(frameMs);
      for (const { events } of moments) for (const e of events) if (e.type === "skillUsed" && e.playerId === YOU) skillsUsed++;
      const winner = winnerOf(match);
      if (winner === null) return;
      const outcome = winner === "draw" ? "draw" : winner === 0 ? "won" : "lost"; // the player is always in team 0
      const durationMs = match.results.reduce((sum, { seconds }) => sum + seconds * 1000, 0);
      analytics.teamMatchEnd(info, { outcome, durationMs }, { ...fpsStats(frameTimes), skillsUsed, rocksThrown: 0, rocksHit: 0 });
      info = null;
    },
    rematchClicked: () => analytics.rematchClicked("big_splash"),
  };
}
