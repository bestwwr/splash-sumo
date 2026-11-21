/** Supabase-backed side effects of the Worker: online match stats and the keep-alive ping. */
import type { OnlineStatRow } from "./room";
import { createSupabaseAdmin, type SupabaseAdmin } from "./supabaseAdmin";

export interface SupabaseEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_KEY?: string;
}

/** Admin client only when both Supabase vars are set. */
export function adminFromEnv(env: SupabaseEnv, fetchImpl?: typeof fetch): SupabaseAdmin | null {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return null;
  return createSupabaseAdmin({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY, fetch: fetchImpl });
}

/** Daily cron: touches the database so the free-tier project is not paused. No-op when unconfigured. */
export async function runKeepAlive(env: SupabaseEnv, fetchImpl?: typeof fetch): Promise<void> {
  await adminFromEnv(env, fetchImpl)?.rpc("keepalive", {});
}

/** Records one finished online match: up to 3 tries, 1 s apart. Never throws; logs failures without the key or any token. */
export async function recordOnlineMatch(
  admin: SupabaseAdmin,
  match: { matchKey: string; rows: OnlineStatRow[] },
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<void> {
  if (match.rows.length === 0) return;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await admin.rpc("record_online_match", { p_match_key: match.matchKey, p_rows: match.rows });
      return;
    } catch (e) {
      console.warn(`record_online_match failed (attempt ${attempt}/3):`, e instanceof Error ? e.message : "error");
      if (attempt < 3) await sleep(1000);
    }
  }
}
