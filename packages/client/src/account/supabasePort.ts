/** The only file that touches @supabase/supabase-js, and only through a dynamic import (lazy chunk). */
import { CONFIG } from "@splash-sumo/shared";
import { loginProvider, type Provider, type SessionInfo, type SupabasePort } from "./port";

interface Cfg {
  url: string;
  anonKey: string;
}
interface SbUser {
  id: string;
  is_anonymous?: boolean;
  app_metadata?: { provider?: string; providers?: string[] };
}
interface SbSession {
  user: SbUser;
  access_token: string;
  refresh_token: string;
  provider_refresh_token?: string | null;
}

function toInfo(s: SbSession): SessionInfo {
  const isAnonymous = s.user.is_anonymous === true;
  const providers = Array.isArray(s.user.app_metadata?.providers) ? s.user.app_metadata.providers : undefined;
  return {
    userId: s.user.id,
    isAnonymous,
    provider: loginProvider({ isAnonymous, provider: s.user.app_metadata?.provider, ...(providers ? { providers } : {}) }),
    accessToken: s.access_token,
    refreshToken: s.refresh_token,
    ...(providers ? { providers } : {}),
    ...(s.provider_refresh_token ? { providerRefreshToken: s.provider_refresh_token } : {}),
  };
}

const DEFINITIVE_CODES = new Set([
  "refresh_token_not_found",
  "refresh_token_already_used",
  "user_not_found",
  "session_not_found",
  "session_expired",
]);

/**
 * True only when the server said the stored session/user is really gone (so a new guest is right).
 * Network failures, 5xx and retryable errors are NOT definitive: the stored session must be kept.
 */
export function isDefinitiveAuthFailure(e: unknown): boolean {
  const err = e as { name?: string; status?: number; code?: string } | null;
  if (!err || err.name === "AuthRetryableFetchError") return false;
  if (typeof err.code === "string" && DEFINITIVE_CODES.has(err.code)) return true;
  return err.name === "AuthApiError" && (err.status === 400 || err.status === 401 || err.status === 403);
}

type Client = import("@supabase/supabase-js").SupabaseClient;
type MakeClient = (cfg: Cfg) => Promise<Client>;

const realClient: MakeClient = async (cfg) => {
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, storageKey: "splashsumo.auth", detectSessionInUrl: true, flowType: "pkce" },
  });
};

export async function createSupabasePort(cfg: Cfg, makeClient: MakeClient = realClient): Promise<SupabasePort> {
  const client = await makeClient(cfg);

  return {
    async getSession() {
      let res;
      try {
        res = await client.auth.getSession();
      } catch (e) {
        if (isDefinitiveAuthFailure(e)) return null; // account gone: the caller starts a fresh guest
        throw e;
      }
      if (res.error) {
        if (isDefinitiveAuthFailure(res.error)) return null;
        throw res.error; // transient: Account goes offline, stored session kept
      }
      return res.data.session ? toInfo(res.data.session) : null;
    },
    async signInAnonymously() {
      const { data, error } = await client.auth.signInAnonymously();
      if (error || !data.session) throw error ?? new Error("no session");
      return toInfo(data.session);
    },
    async linkIdentity(p: Provider, redirectTo: string) {
      const { error } = await client.auth.linkIdentity({ provider: p, options: { redirectTo } });
      if (error) throw error;
    },
    async signInWithOAuth(p: Provider, redirectTo: string) {
      const { error } = await client.auth.signInWithOAuth({ provider: p, options: { redirectTo } });
      if (error) throw error;
    },
    async signOut() {
      const { error } = await client.auth.signOut();
      if (error) throw error;
    },
    async guestAccessToken(refreshToken) {
      // Direct call so the active supabase-js session is left untouched.
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), CONFIG.NET_HTTP_TIMEOUT_MS);
      try {
        const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
          method: "POST",
          headers: { apikey: cfg.anonKey, "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: refreshToken }),
          signal: ac.signal,
        });
        if (res.status === 400 || res.status === 401 || res.status === 403) return null; // guest really gone
        if (!res.ok) throw new Error(`guest refresh failed: ${res.status}`);
        const body = (await res.json()) as { access_token?: unknown; refresh_token?: unknown };
        if (typeof body.access_token !== "string" || typeof body.refresh_token !== "string") {
          throw new Error("guest refresh: bad response");
        }
        return { accessToken: body.access_token, refreshToken: body.refresh_token };
      } finally {
        clearTimeout(timer);
      }
    },
    async rpc<T>(fn: string, args: object) {
      const { data, error } = await client.rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return data as T;
    },
    async select<T>(table: string, columns: string) {
      const { data, error } = await client.from(table).select(columns);
      if (error) throw new Error(`${table}: ${error.message}`);
      return (data ?? []) as T[];
    },
    async upsertProfile(row: object) {
      const { error } = await client.from("profiles").upsert(row);
      if (error) throw new Error(`profiles: ${error.message}`);
    },
  };
}
