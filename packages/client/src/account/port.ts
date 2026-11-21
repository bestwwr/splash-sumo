/** Interfaces only: the rest of the client never imports the Supabase SDK. */
export type Provider = "google" | "apple";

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
