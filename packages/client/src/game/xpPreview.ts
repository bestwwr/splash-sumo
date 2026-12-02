/**
 * Results-screen XP helpers shared by Quick Play and online play: a tiny cache of the last fetched
 * Progress/Daily (the bars' starting point and the first-win flag) and the preview breakdown.
 */
import { computeMatchXp, type BotDifficulty, type CharacterId, type MatchResult, type XpMode } from "@splash-sumo/shared";
import { statLines } from "@splash-sumo/shared";
import { fetchDaily, fetchProgress, type Daily, type Progress } from "../account/progress";
import type { Account } from "../account/session";
import type { XpPanelInput } from "../ui/xpPanel";

let lastProgress: Progress | null = null;
let lastDaily: Daily | null = null;

/** No Supabase configured: show nothing XP-related. */
export function xpEnabled(account?: Account): account is Account {
  return !!account && account.state().status !== "off";
}

export function cachedProgress(): Progress | null {
  return lastProgress;
}

export function setCachedProgress(p: Progress | null): void {
  lastProgress = p;
}

/** Fire-and-forget refresh at match start so results have a `before` and the first-win flag. */
export function primeXpCache(account?: Account): void {
  if (!xpEnabled(account)) return;
  void fetchProgress(account).then((p) => {
    if (p) lastProgress = p;
  });
  void fetchDaily(account).then((d) => {
    if (d) lastDaily = d;
  });
}

export function beforeOf(p: Progress | null, fighter: CharacterId): XpPanelInput["before"] {
  return p ? { playerXp: p.totalXp, fighterXp: p.fighters[fighter]?.totalXp ?? 0 } : null;
}

export interface PreviewArgs {
  mode: XpMode;
  difficulty: BotDifficulty;
  humans: number;
  localId: string;
  fighter: CharacterId;
  result: MatchResult;
}

/** The local player's expected XP, or null when they have no placement. */
export function previewXp(a: PreviewArgs, before: Progress | null): XpPanelInput | null {
  const line = statLines(a.result).find((l) => l.playerId === a.localId);
  if (!line) return null;
  const breakdown = computeMatchXp({
    mode: a.mode,
    difficulty: a.difficulty,
    humans: a.humans,
    place: line.place,
    draw: line.draw,
    shovesDealt: line.shovesDealt,
    connectedAtEnd: true,
    firstWinAvailable: lastDaily?.firstWinAvailable ?? false,
  });
  return { state: "preview", breakdown, goalXp: 0, goalsCompleted: [], before: beforeOf(before, a.fighter), fighter: a.fighter };
}
