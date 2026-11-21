/** The only file that touches @supabase/supabase-js, and only through a dynamic import (lazy chunk). */
import type { Provider, SessionInfo, SupabasePort } from "./port";

interface Cfg {
  url: string;
  anonKey: string;
}
interface SbUser {
  id: string;
  is_anonymous?: boolean;
  app_metadata?: { provider?: string };
}
interface SbSession {
  user: SbUser;
  access_token: string;
  refresh_token: string;
}

function toInfo(s: SbSession): SessionInfo {
  const isAnonymous = s.user.is_anonymous === true;
  const p = s.user.app_metadata?.provider;
  return {
    userId: s.user.id,
    isAnonymous,
    provider: isAnonymous ? "anonymous" : p === "google" || p === "apple" ? p : "other",
    accessToken: s.access_token,
    refreshToken: s.refresh_token,
  };
}

export async function createSupabasePort(cfg: Cfg): Promise<SupabasePort> {
  const { createClient } = await import("@supabase/supabase-js");
  const client = createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, storageKey: "splashsumo.auth", detectSessionInUrl: true, flowType: "pkce" },
  });

  return {
    async getSession() {
      try {
        const { data, error } = await client.auth.getSession();
        if (error || !data.session) return null;
        return toInfo(data.session);
      } catch {
        return null; // expired / deleted account: the caller starts a fresh guest
      }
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
      try {
        const res = await fetch(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
          method: "POST",
          headers: { apikey: cfg.anonKey, "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
        if (!res.ok) return null;
        const body = (await res.json()) as { access_token?: unknown };
        return typeof body.access_token === "string" ? body.access_token : null;
      } catch {
        return null;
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
