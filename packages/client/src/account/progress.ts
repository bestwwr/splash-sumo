import type { CharacterId, FighterId, GoalTemplate, XpBreakdown } from "@splash-sumo/shared";
import { localDate } from "../meta/localDate";
import type { Account } from "./session";

export interface CompletedGoal {
  slot: number;
  templateId: string;
  fighter: CharacterId | null;
  xp: number;
}

export interface MatchXpResult {
  breakdown: XpBreakdown;
  goalXp: number;
  goalsCompleted: CompletedGoal[];
}

/** `xp` is null when an old match key is replayed and no XP was stored for it. */
export interface SoloRecordResult {
  recorded: boolean;
  xp: MatchXpResult | null;
}

export interface Progress {
  totalXp: number;
  fighters: Partial<Record<FighterId, { totalXp: number; matches: number }>>;
}

export interface DailyGoal {
  slot: number;
  templateId: string;
  kind: GoalTemplate["kind"];
  fighter: CharacterId | null;
  target: number;
  progress: number;
  completedAt: string | null;
  xp: number;
}

export interface Daily {
  date: string;
  firstWinAvailable: boolean;
  goals: DailyGoal[];
}

function readyPort(account: Account) {
  return account.state().status === "ready" ? account.port() : null;
}

export async function fetchProgress(account: Account): Promise<Progress | null> {
  const port = readyPort(account);
  if (!port) return null;
  try {
    const [rows, fighterRows] = await Promise.all([
      port.select<{ total_xp: number }>("player_progress", "*"),
      port.select<{ fighter: CharacterId; total_xp: number; matches: number }>("fighter_progress", "*"),
    ]);
    const fighters: Progress["fighters"] = {};
    for (const r of fighterRows) fighters[r.fighter] = { totalXp: r.total_xp, matches: r.matches };
    return { totalXp: rows[0]?.total_xp ?? 0, fighters };
  } catch {
    return null;
  }
}

export async function fetchDaily(account: Account): Promise<Daily | null> {
  const port = readyPort(account);
  if (!port) return null;
  try {
    return (await port.rpc<Daily>("get_daily", { p_local_date: localDate() })) ?? null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
export function onProgressChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
export function notifyProgressChanged(): void {
  for (const cb of [...listeners]) cb();
}
