/**
 * Results-screen XP helpers shared by Quick Play and online play: a tiny per-account cache of the last
 * fetched Progress/Daily (the bars' starting point and the first-win flag) and the preview breakdown.
 */
import { computeMatchXp, type BotDifficulty, type CharacterId, type MatchResult, type XpMode } from "@splash-sumo/shared";
import { statLines } from "@splash-sumo/shared";
import { fetchDaily, fetchProgress, type Daily, type Progress } from "../account/progress";
import type { Account } from "../account/session";
import type { XpPanelInput } from "../ui/xpPanel";

/** Entries belong to one account; a different userId never sees them. */
let cache: { userId: string | null; progress: Progress | null; daily: Daily | null } = { userId: null, progress: null, daily: null };

function slot(userId: string | null) {
  if (cache.userId !== userId) cache = { userId, progress: null, daily: null };
  return cache;
}

/** No Supabase configured: show nothing XP-related. */
export function xpEnabled(account?: Account): account is Account {
  return !!account && account.state().status !== "off";
}

export function cachedProgress(userId: string | null): Progress | null {
  return cache.userId === userId ? cache.progress : null;
}

export function setCachedProgress(userId: string | null, p: Progress | null): void {
  slot(userId).progress = p;
}

export function setCachedDaily(userId: string | null, d: Daily | null): void {
  slot(userId).daily = d;
}

/** Fire-and-forget refresh at match start so results have a `before` and the first-win flag. */
export function primeXpCache(account?: Account): void {
  if (!xpEnabled(account)) return;
  const uid = account.state().userId;
  // Drop answers that arrive after the account changed.
  const same = () => account.state().userId === uid;
  void fetchProgress(account).then((p) => {
    if (p && same()) slot(uid).progress = p;
  });
  void fetchDaily(account).then((d) => {
    if (d && same()) slot(uid).daily = d;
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
  userId: string | null;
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
    firstWinAvailable: (cache.userId === a.userId ? cache.daily : null)?.firstWinAvailable ?? false,
  });
  return {
    state: "preview",
    breakdown,
    goalXp: 0,
    goalsCompleted: [],
    before: beforeOf(before, a.fighter),
    fighter: a.fighter,
    draw: line.draw,
    mode: a.mode,
    difficulty: a.difficulty,
  };
}

/**
 * The online results card after the ~2 s progress refetch. `was` is the Progress before the match (may be
 * unknown), `now` the refetched one. Unchanged or failed fetch keeps the preview and says "saving…".
 */
export function settleOnlineXp(xp: XpPanelInput, was: Progress | null, now: Progress | null): XpPanelInput {
  if (!now || (was && now.totalXp === was.totalXp)) return { ...xp, state: "saving" };
  const gain = was ? now.totalXp - was.totalXp : xp.breakdown.total;
  const goalXp = Math.max(0, gain - xp.breakdown.total);
  if (was) return { ...xp, state: "saved", goalXp, before: beforeOf(was, xp.fighter) };
  // Unknown start: reconstruct it from the new totals so the bars show where the player ended up.
  const nowF = now.fighters[xp.fighter]?.totalXp ?? 0;
  const before = { playerXp: Math.max(0, now.totalXp - gain), fighterXp: Math.max(0, nowF - xp.breakdown.total) };
  return { ...xp, state: "saved", goalXp, before };
}
