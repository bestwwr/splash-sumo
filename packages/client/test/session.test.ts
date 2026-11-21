import { afterEach, describe, expect, it, vi } from "vitest";
import { accountConfig } from "../src/account/env";
import type { SessionInfo, SupabasePort } from "../src/account/port";
import { createAccount } from "../src/account/session";

const guest: SessionInfo = { userId: "g1", isAnonymous: true, provider: "anonymous", accessToken: "gtok", refreshToken: "gref" };
const google: SessionInfo = { userId: "u1", isAnonymous: false, provider: "google", accessToken: "utok", refreshToken: "uref" };

function fakePort(over: Partial<SupabasePort> = {}): SupabasePort {
  return {
    getSession: async () => null,
    signInAnonymously: async () => guest,
    linkIdentity: async () => {},
    signInWithOAuth: async () => {},
    signOut: async () => {},
    guestAccessToken: async () => null,
    rpc: async () => undefined as never,
    select: async () => [],
    upsertProfile: async () => {},
    ...over,
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("account session", () => {
  afterEach(() => vi.useRealTimers());

  it("no env -> off, no port", async () => {
    const a = createAccount(() => null);
    a.start();
    expect(a.state()).toEqual({ status: "off", userId: null, kind: null });
    expect(a.port()).toBeNull();
    expect(await a.accessToken()).toBeNull();
  });

  it("no session -> anonymous sign-in -> ready guest", async () => {
    const a = createAccount(async () => fakePort());
    const seen: string[] = [];
    a.onChange((s) => seen.push(s.status));
    a.start();
    expect(a.state().status).toBe("connecting");
    await flush();
    expect(a.state()).toEqual({ status: "ready", userId: "g1", kind: "guest" });
    expect(seen).toEqual(["connecting", "ready"]);
    expect(a.port()).not.toBeNull();
  });

  it("existing Google session is kept", async () => {
    const signIn = vi.fn(async () => guest);
    const a = createAccount(async () => fakePort({ getSession: async () => google, signInAnonymously: signIn }));
    a.start();
    await flush();
    expect(a.state()).toEqual({ status: "ready", userId: "u1", kind: "google" });
    expect(signIn).not.toHaveBeenCalled();
    expect(await a.accessToken()).toBe("utok");
  });

  it("deleted account (refresh failed -> null) silently becomes a new guest", async () => {
    const a = createAccount(async () => fakePort({ getSession: async () => null }));
    a.start();
    await flush();
    expect(a.state()).toMatchObject({ status: "ready", kind: "guest" });
  });

  it("port failures -> offline, never throws; start is idempotent", async () => {
    const load = vi.fn(async () => fakePort({ signInAnonymously: async () => { throw new Error("down"); } }));
    const a = createAccount(load);
    a.start();
    a.start();
    await flush();
    expect(a.state().status).toBe("offline");
    expect(load).toHaveBeenCalledTimes(1);
    expect(await a.accessToken()).toBeNull();
    const b = createAccount(() => Promise.reject(new Error("chunk failed")));
    b.start();
    await flush();
    expect(b.state().status).toBe("offline");
  });

  it("a port that never resolves: start() returns at once, accessToken() gives null within 1500 ms", async () => {
    vi.useFakeTimers();
    const a = createAccount(async () => fakePort({ getSession: () => new Promise(() => {}) }));
    a.start();
    expect(a.state().status).toBe("connecting");
    let token: string | null | undefined;
    void a.accessToken().then((t) => (token = t));
    await vi.advanceTimersByTimeAsync(1499);
    expect(token).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2);
    expect(token).toBeNull();
  });

  it("accessToken waits for a slow-but-fast-enough sign-in", async () => {
    vi.useFakeTimers();
    const a = createAccount(async () =>
      fakePort({ signInAnonymously: () => new Promise((r) => setTimeout(() => r(guest), 300)), getSession: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(guest) }),
    );
    a.start();
    const p = a.accessToken();
    await vi.advanceTimersByTimeAsync(400);
    expect(await p).toBe("gtok");
  });

  it("restartAsGuest signs out then in as a fresh guest; failure -> offline", async () => {
    const calls: string[] = [];
    const a = createAccount(async () =>
      fakePort({
        getSession: async () => google,
        signOut: async () => void calls.push("out"),
        signInAnonymously: async () => (calls.push("in"), guest),
      }),
    );
    a.start();
    await flush();
    await a.restartAsGuest();
    expect(calls).toEqual(["out", "in"]);
    expect(a.state()).toEqual({ status: "ready", userId: "g1", kind: "guest" });

    const b = createAccount(async () =>
      fakePort({ getSession: async () => google, signOut: async () => { throw new Error("x"); }, signInAnonymously: async () => { throw new Error("y"); } }),
    );
    b.start();
    await flush();
    await b.restartAsGuest();
    expect(b.state().status).toBe("offline");
  });

  it("onChange unsubscribes", async () => {
    const a = createAccount(async () => fakePort());
    const cb = vi.fn();
    a.onChange(cb)();
    a.start();
    await flush();
    expect(cb).not.toHaveBeenCalled();
  });
});

describe("accountConfig", () => {
  it("null unless url and key are set", () => {
    expect(accountConfig({})).toBeNull();
    expect(accountConfig({ VITE_SUPABASE_URL: "https://x.supabase.co" })).toBeNull();
    expect(accountConfig({ VITE_SUPABASE_URL: "https://x.supabase.co/", VITE_SUPABASE_ANON_KEY: "k", VITE_APPLE_LOGIN: "true" })).toEqual({
      url: "https://x.supabase.co",
      anonKey: "k",
      appleLogin: true,
    });
  });
});
