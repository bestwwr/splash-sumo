/**
 * What one hears in a match: today's sounds, and the bell of its sudden death for the extra time. The music stops with
 * each round, so that one hears how it ends, and comes back with the next GO! Nothing here is needed to play.
 */
import { createMatch, Phase, type MatchState } from "@splash-sumo/shared";
import { pathPoint, winnerOf, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { createMatchCues, type MatchCues } from "../audio/matchCues";
import type { Sound } from "../audio/sound";
import { TIER } from "../audio/voices";
import { isExtraTime } from "./signs";
import { YOU, type Moment } from "./solo";

/** Once per picture: the match as it is now, what has happened since the last picture, and the number before a round. */
export type PlaySounds = (match: PayloadMatch, moments: Moment[], count: number | "GO!" | null) => void;

export function createSounds(sound: Sound): PlaySounds {
  /** Today's sounds expect one of today's matches. */
  const today = createMatch(0, []);
  /** They play one match and are silent after it, so each round gets new ones. */
  let cues!: MatchCues;
  let phase: PayloadMatch["phase"] | undefined;
  let counted: number | "GO!" | null = null;
  let isExtra = false;
  let isWon = false;

  return (match, moments, count) => {
    if (match.phase === "round" && phase !== "round") cues = createMatchCues(sound, YOU);
    phase = match.phase;

    if (count !== counted) cues.countdown(count);
    counted = count;
    for (const moment of moments) cues.events(moment.events.filter((e) => e.type !== "returned"), asToday(moment.match));
    cues.frame(asToday(match));

    const wasExtra = isExtra;
    isExtra = phase === "round" && isExtraTime(match);
    if (isExtra && !wasExtra) sound.play("suddenDeath", { tier: TIER.WARNING, duck: true });

    const wasWon = isWon;
    const winner = winnerOf(match);
    isWon = winner !== null;
    if (!isWon || wasWon) return;
    if (winner === 0) sound.playWin();
    else if (winner === 1) sound.play("lose");
    else sound.play("button", { db: 4 });
  };

  function asToday({ phase, round }: PayloadMatch): MatchState {
    // Whoever is out hears what the camera shows: the tub, and not the middle of today's map.
    const { x, z } = pathPoint(round.tubAt);
    const players = round.players.map((p) => (p.id === YOU && !p.alive ? { ...p, alive: true, x, z } : p));
    return { ...today, phase: phase === "round" ? Phase.PLAYING : Phase.RESULTS, timeMs: round.timeMs, players, tiles: round.tiles };
  }
}
