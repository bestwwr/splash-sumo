/**
 * What one hears in a match: today's sounds, the bell of its sudden death for the extra time, and the tub. The music
 * stops with each round, so that one hears how it ends, and comes back with the next GO! Nothing here is needed to play.
 */
import { createMatch, Phase, type MatchState } from "@splash-sumo/shared";
import { isSetup, pathPoint, winnerOf, type PayloadMatch, type PayloadRound } from "@splash-sumo/shared/src/payload";
import { createMatchCues, type MatchCues } from "../audio/matchCues";
import type { Sound } from "../audio/sound";
import { TIER } from "../audio/voices";
import type { Clips } from "./clips";
import { countdownOf, isExtraTime } from "./signs";
import { YOU, type Moment } from "./solo";

/** One hears that the tub starts or stops when it has done so for a moment, and not more often than this (ms). */
const TUB_STAYS = 200;
const TUB_GAP = 2000;
/** Before a round. `told` is what one has heard last. */
const TUB_STANDS = { rolls: false, since: 0, told: false, toldAt: -Infinity };

/** Once per picture: the match as it is now, and what has happened since the last picture. */
export type PlaySounds = (match: PayloadMatch, moments: Moment[]) => void;

export function createSounds(sound: Sound, clips: Clips): PlaySounds {
  /** Today's sounds expect one of today's matches. */
  const today = createMatch(0, []);
  /** They play one match and are silent after it, so each round gets new ones. */
  let cues!: MatchCues;
  let tub = TUB_STANDS;
  let phase: PayloadMatch["phase"] | undefined;
  let counted: number | "GO!" | null = null;
  let isExtra = false;
  let isWon = false;

  return (match, moments) => {
    if (match.phase === "round" && phase !== "round") {
      cues = createMatchCues(sound, YOU);
      tub = TUB_STANDS;
    }
    phase = match.phase;

    const count = countdownOf(match);
    if (count !== counted) cues.countdown(count);
    counted = count;
    for (const moment of moments) cues.events(moment.events.filter((e) => e.type !== "returned"), asToday(moment.match));
    cues.frame(asToday(match));
    if (phase === "round") hearTub(match.round);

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

  /** In a crowd, the tub starts and stops all the time. What one hears is never late: it is how the tub is now. */
  function hearTub({ tubSpeed, timeMs }: PayloadRound) {
    const rolls = tubSpeed > 0;
    if (rolls !== tub.rolls) tub = { ...tub, rolls, since: timeMs };
    if (rolls === tub.told || timeMs < Math.max(tub.since + TUB_STAYS, tub.toldAt + TUB_GAP)) return;
    tub = { ...tub, told: rolls, toldAt: timeMs };
    sound.play(rolls ? clips.tubStarts : clips.tubStops, { tier: TIER.NEARBY });
  }

  function asToday({ phase, round }: PayloadMatch): MatchState {
    // Whoever is out hears what the camera shows: the tub, and not the middle of today's map.
    const { x, z } = pathPoint(round.tubAt);
    const players = round.players.map((p) => (p.id === YOU && !p.alive ? { ...p, alive: true, x, z } : p));
    const now = phase !== "round" ? Phase.RESULTS : isSetup(round) ? Phase.COUNTDOWN : Phase.PLAYING;
    return { ...today, phase: now, timeMs: round.timeMs, players, tiles: round.tiles };
  }
}
