/** The player's account state. Starts silently in the background and never blocks or throws into the game. */
import { loginProvider, type Provider, type SupabasePort } from "./port";

export interface AccountState {
  status: "off" | "connecting" | "offline" | "ready";
  userId: string | null;
  kind: "guest" | Provider | null;
}
export interface Account {
  start(): void;
  state(): AccountState;
  onChange(cb: (s: AccountState) => void): () => void;
  accessToken(): Promise<string | null>;
  port(): SupabasePort | null;
  restartAsGuest(): Promise<void>;
}

/** Longest accessToken() will make a caller wait (room joins must not stall). */
export const ACCESS_TOKEN_TIMEOUT_MS = 1500;

type KindSource = { isAnonymous: boolean; provider: string; providers?: string[] };

/** Never "guest" for a non-anonymous user (Profile would show the guest UI to a signed-in player). */
function kindOf(s: KindSource): AccountState["kind"] {
  const p = loginProvider(s);
  if (p === "anonymous") return "guest";
  return p === "other" ? null : p;
}

export function createAccount(loadPort: () => Promise<SupabasePort> | null): Account {
  let st: AccountState = { status: "off", userId: null, kind: null };
  let port: SupabasePort | null = null;
  let started = false;
  let ready: Promise<boolean> = Promise.resolve(false);
  const listeners = new Set<(s: AccountState) => void>();

  function set(next: AccountState) {
    st = next;
    for (const cb of [...listeners]) {
      try {
        cb(st);
      } catch {
        /* a bad listener must not break the account */
      }
    }
  }
  const readyState = (s: KindSource & { userId: string }): AccountState => ({
    status: "ready",
    userId: s.userId,
    kind: kindOf(s),
  });

  async function run(p: Promise<SupabasePort>): Promise<boolean> {
    try {
      port = await p;
      const s = (await port.getSession()) ?? (await port.signInAnonymously());
      set(readyState(s));
      return true;
    } catch {
      set({ status: "offline", userId: null, kind: null });
      return false;
    }
  }

  function withTimeout<T>(p: Promise<T>, fallback: T): Promise<T> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(fallback), ACCESS_TOKEN_TIMEOUT_MS);
      p.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        () => {
          clearTimeout(timer);
          resolve(fallback);
        },
      );
    });
  }

  return {
    start() {
      if (started) return;
      started = true;
      let loading: Promise<SupabasePort> | null = null;
      try {
        loading = loadPort();
      } catch {
        loading = null;
      }
      if (!loading) return; // status stays "off"
      set({ status: "connecting", userId: null, kind: null });
      ready = run(loading);
    },
    state: () => st,
    onChange(cb) {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
    accessToken() {
      if (st.status === "off" || st.status === "offline") return Promise.resolve(null);
      return withTimeout(
        ready.then(async (ok) => (ok && port ? ((await port.getSession())?.accessToken ?? null) : null)),
        null,
      );
    },
    port: () => (st.status === "ready" ? port : null),
    async restartAsGuest() {
      if (!port) return;
      try {
        try {
          await port.signOut();
        } catch {
          /* already signed out / offline: carry on */
        }
        const s = await port.signInAnonymously();
        ready = Promise.resolve(true);
        set(readyState(s));
      } catch {
        set({ status: "offline", userId: null, kind: null });
      }
    },
  };
}
