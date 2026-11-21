/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "self" = same origin as the page; a URL = that server; unset = <page host>:8787. */
  readonly VITE_SERVER_URL?: string;
  /** "staging" shows a TEST badge on every screen. */
  readonly VITE_APP_ENV?: string;
  /** Supabase project URL and public anon key; both unset = accounts off. */
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** "true" shows Sign in with Apple. */
  readonly VITE_APPLE_LOGIN?: string;
}
