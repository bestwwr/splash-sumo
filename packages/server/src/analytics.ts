/**
 * One anonymous event per finished online match (SPEC §3.6), so matches are counted even when a player's browser
 * blocks analytics or closes early. It carries no player, account or room identifier: `online_match_end` is a
 * cross-check on the clients' own `match_end`, never a source for player counts.
 */
import type { MatchSummary } from "./room";

export interface AnalyticsEnv {
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
  APP_ENV?: string;
}

const DEFAULT_HOST = "https://eu.i.posthog.com";
const TIMEOUT_MS = 5000;

/** Never throws; at most two tries. No-op without a key or an environment label. */
export async function reportOnlineMatch(env: AnalyticsEnv, m: MatchSummary, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!env.POSTHOG_KEY || (env.APP_ENV !== "prod" && env.APP_ENV !== "staging")) return;
  const host = env.POSTHOG_HOST?.replace(/\/+$/, "") || DEFAULT_HOST;
  const event = {
    event: "online_match_end",
    distinct_id: "game-server",
    uuid: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    properties: {
      app_env: env.APP_ENV,
      humans_count: m.humans,
      humans_connected: m.humansConnected,
      bot_difficulty: m.difficulty,
      duration_ms: m.durationMs,
      draw: m.draw,
      winner_is_bot: m.winnerIsBot,
      $process_person_profile: false,
      $geoip_disable: true,
      $ip: "0.0.0.0",
    },
  };
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetchImpl(`${host}/batch/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: env.POSTHOG_KEY, batch: [event] }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status < 500) return;
    } catch {
      /* unreachable or too slow: one more try, then let it go */
    }
  }
}
