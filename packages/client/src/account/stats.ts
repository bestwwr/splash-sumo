import type { BotDifficulty, CharacterId, StatLine } from "@splash-sumo/shared";
import { localDate } from "../meta/localDate";
import type { SoloRecordResult } from "./progress";
import type { Account } from "./session";

export interface PlayerStats {
  user_id: string;
  matches: number;
  wins: number;
  solo_matches: number;
  solo_wins: number;
  online_matches: number;
  online_wins: number;
  wins_easy: number;
  wins_medium: number;
  wins_hard: number;
  by_fighter: Partial<Record<CharacterId, { m: number; w: number }>>;
  shoves_dealt: number;
  times_shoved: number;
  best_place: number | null;
  current_streak: number;
  best_streak: number;
  updated_at: string;
}

export interface HistoryRow {
  id: string;
  user_id: string;
  played_at: string;
  mode: "solo" | "online";
  difficulty: BotDifficulty | null;
  fighter: CharacterId;
  place: number;
  players: number;
  cause: string;
  shoves_dealt: number;
  duration_ms: number;
}

function readyPort(account: Account) {
  return account.state().status === "ready" ? account.port() : null;
}

export async function recordSolo(
  account: Account,
  line: StatLine,
  ctx: { fighter: CharacterId; difficulty: BotDifficulty; matchKey: string; localDate?: string },
): Promise<SoloRecordResult | null> {
  const port = readyPort(account);
  if (!port) return null;
  try {
    const r = await port.rpc<SoloRecordResult | null>("record_solo_match", {
      p_match_key: ctx.matchKey,
      p_fighter: ctx.fighter,
      p_difficulty: ctx.difficulty,
      p_place: line.place,
      p_players: line.players,
      p_cause: line.cause,
      p_shoves_dealt: line.shovesDealt,
      p_duration_ms: line.durationMs,
      p_draw: line.draw,
      p_local_date: ctx.localDate ?? localDate(),
    });
    if (!r || typeof r.recorded !== "boolean") return null;
    return { recorded: r.recorded, xp: r.xp ?? null };
  } catch {
    return null;
  }
}

export async function fetchStats(account: Account): Promise<PlayerStats | null> {
  const port = readyPort(account);
  if (!port) return null;
  try {
    return (await port.select<PlayerStats>("player_stats", "*"))[0] ?? null;
  } catch {
    return null;
  }
}

export async function fetchHistory(account: Account): Promise<HistoryRow[]> {
  const port = readyPort(account);
  if (!port) return [];
  try {
    const rows = await port.select<HistoryRow>("match_history", "*");
    return [...rows].sort((a, b) => (a.played_at < b.played_at ? 1 : a.played_at > b.played_at ? -1 : 0));
  } catch {
    return [];
  }
}
