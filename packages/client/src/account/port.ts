/** Interfaces only: the rest of the client never imports the Supabase SDK. */
export type Provider = "google" | "apple";

/**
 * The login provider of a session. `provider` (app_metadata.provider) can stay unset or "anonymous" after
 * linkIdentity on a guest, so `providers` decides too. A non-anonymous user is never "anonymous".
 */
export function loginProvider(s: { isAnonymous: boolean; provider?: string; providers?: string[] }): "anonymous" | Provider | "other" {
  if (s.isAnonymous) return "anonymous";
  const ps = s.providers ?? [];
  const named = ps.filter((p) => p !== "anonymous");
  if (ps.includes("apple") && (s.provider === "apple" || (named.length === 1 && named[0] === "apple"))) return "apple";
  if (ps.includes("google")) return "google";
  if (s.provider === "google" || s.provider === "apple") return s.provider;
  if (ps.includes("apple")) return "apple";
  return "other";
}

export interface SessionInfo {
  userId: string;
  isAnonymous: boolean;
  provider: "anonymous" | Provider | "other";
  accessToken: string;
  refreshToken: string;
  /** The provider's own refresh token; only present right after an OAuth return (Apple, used to revoke on delete). */
  providerRefreshToken?: string;
  /** Every linked login provider (app_metadata.providers); `provider` above is only the first one. */
  providers?: string[];
}

export interface SupabasePort {
  /** Restores + refreshes the stored session; null if none or the refresh failed. */
  getSession(): Promise<SessionInfo | null>;
  signInAnonymously(): Promise<SessionInfo>;
  /** Navigates away. */
  linkIdentity(p: Provider, redirectTo: string): Promise<void>;
  /** Navigates away. */
  signInWithOAuth(p: Provider, redirectTo: string): Promise<void>;
  signOut(): Promise<void>;
  /**
   * Refresh a saved guest session WITHOUT switching the active one. Returns the new access token and the
   * rotated refresh token (the old one is now used up). null only when the server definitively rejects the
   * refresh token (guest gone); throws on network errors, timeouts and 5xx.
   */
  guestAccessToken(refreshToken: string): Promise<{ accessToken: string; refreshToken: string } | null>;
  /** Rejects with an Error whose message includes the PostgREST error message. */
  rpc<T>(fn: string, args: object): Promise<T>;
  /** Own rows (RLS). */
  select<T>(table: string, columns: string): Promise<T[]>;
  upsertProfile(row: object): Promise<void>;
}
