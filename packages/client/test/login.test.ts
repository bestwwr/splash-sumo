// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "@splash-sumo/shared";
import type { SessionInfo, SupabasePort } from "../src/account/port";
import type { Account, AccountState } from "../src/account/session";
import { clearPendingMerge, logOut, resumeLogin, startLogin, stripAuthParams } from "../src/account/login";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 5, 15, 12).getTime();
const PENDING = "splashsumo.pendingMerge";
const AGE = "splashsumo.ageGate";
const MERGE_URL = "https://api.example/account/merge";

const guest: SessionInfo = { userId: "g1", isAnonymous: true, provider: "anonymous", accessToken: "gtok", refreshToken: "gref" };
const linkedGuest: SessionInfo = { ...guest, isAnonymous: false, provider: "google" };
const target: SessionInfo = { userId: "u1", isAnonymous: false, provider: "google", accessToken: "utok", refreshToken: "uref" };

function memStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}
const passed = () => memStorage({ [AGE]: '{"s":"passed"}' });
const pendingJson = (over: object = {}) =>
  JSON.stringify({ guestId: "g1", refreshToken: "gref-saved", provider: "google", at: NOW - 60_000, ...over });

function fakePort(over: Partial<SupabasePort> = {}): SupabasePort {
  return {
    getSession: async () => guest,
    signInAnonymously: async () => guest,
    linkIdentity: vi.fn(async () => {}),
    signInWithOAuth: vi.fn(async () => {}),
    signOut: async () => {},
    guestAccessToken: vi.fn(async () => ({ accessToken: "gtok-fresh", refreshToken: "gref-rotated" })),
    rpc: async () => undefined as never,
    select: async () => [],
    upsertProfile: async () => {},
    ...over,
  };
}

function fakeAccount(port: SupabasePort, session: SessionInfo | null): Account {
  const st: AccountState = session
    ? { status: "ready", userId: session.userId, kind: session.isAnonymous ? "guest" : "google" }
    : { status: "connecting", userId: null, kind: null };
  return {
    start() {},
    state: () => st,
    onChange: () => () => {},
    accessToken: async () => session?.accessToken ?? null,
    port: () => (st.status === "ready" ? port : null),
    restartAsGuest: async () => {},
  };
}

/** Account whose current session is `session`, backed by a port that reports the same session. */
function setup(session: SessionInfo | null, over: Partial<SupabasePort> = {}) {
  const port = fakePort({ getSession: async () => session, ...over });
  return { port, account: fakeAccount(port, session) };
}

function jsonResponse(status: number, body: object): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function deps(url: string, fetchImpl: typeof fetch = vi.fn(async () => jsonResponse(200, { result: "merged" }))) {
  const replaceUrl = vi.fn((_u: string) => {});
  const sleep = vi.fn(async (_ms: number) => {});
  return { mergeUrl: MERGE_URL, fetch: fetchImpl, nowMs: NOW, url: new URL(url), replaceUrl, sleep };
}

afterEach(() => vi.useRealTimers());

describe("startLogin", () => {
  it("without a passed age gate throws AGE_GATE and saves nothing", async () => {
    for (const age of [undefined, JSON.stringify({ s: "blocked", until: NOW + DAY })]) {
      const s = memStorage(age ? { [AGE]: age } : {});
      const { port, account } = setup(guest);
      await expect(startLogin(account, "google", s, NOW)).rejects.toThrow("AGE_GATE");
      expect(s.map.has(PENDING)).toBe(false);
      expect(port.linkIdentity).not.toHaveBeenCalled();
    }
  });

  it("account not ready -> NOT_READY", async () => {
    const { account } = setup(null);
    await expect(startLogin(account, "google", passed(), NOW)).rejects.toThrow("NOT_READY");
  });

  it("guest: saves pendingMerge before linking, then links with the profile redirect", async () => {
    const s = passed();
    let savedAtLink: string | undefined;
    const { port, account } = setup(guest, {
      linkIdentity: vi.fn(async () => {
        savedAtLink = s.map.get(PENDING);
      }),
    });
    await startLogin(account, "apple", s, NOW);
    expect(JSON.parse(savedAtLink!)).toEqual({ guestId: "g1", refreshToken: "gref", provider: "apple", at: NOW });
    expect(port.linkIdentity).toHaveBeenCalledWith("apple", `${location.origin}${location.pathname}?profile=1`);
  });

  it("already signed in: links a second provider without saving pendingMerge", async () => {
    const s = passed();
    const { port, account } = setup(target);
    await startLogin(account, "apple", s, NOW);
    expect(s.map.has(PENDING)).toBe(false);
    expect(port.linkIdentity).toHaveBeenCalledOnce();
  });

  it("already signed in: clears a leftover pendingMerge", async () => {
    const s = passed();
    s.map.set(PENDING, pendingJson({ targetId: "u1" }));
    const { account } = setup(target);
    await startLogin(account, "apple", s, NOW);
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("linkIdentity failing clears pendingMerge and rethrows", async () => {
    const s = passed();
    const { account } = setup(guest, {
      linkIdentity: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    await expect(startLogin(account, "google", s, NOW)).rejects.toThrow("boom");
    expect(s.map.has(PENDING)).toBe(false);
  });
});

describe("stripAuthParams", () => {
  it("removes auth params from query and hash; keeps path, profile and room", () => {
    const u = new URL("https://x.test/play/?profile=1&room=ABCD&code=c1&state=s#error=e&error_code=x&error_description=d");
    expect(stripAuthParams(u)).toBe("/play/?profile=1&room=ABCD");
    expect(stripAuthParams(new URL("https://x.test/?code=c1#keep=1"))).toBe("/#keep=1");
    expect(stripAuthParams(new URL("https://x.test/a?room=AB"))).toBe("/a?room=AB");
  });
});

describe("resumeLogin", () => {
  it("no pending and no auth params -> none, URL untouched", async () => {
    const { account } = setup(guest);
    const d = deps("https://x.test/?room=AB");
    expect(await resumeLogin(account, memStorage(), d)).toBe("none");
    expect(d.replaceUrl).not.toHaveBeenCalled();
  });

  it("identity_already_exists: re-saves the CURRENT guest refresh token, then signs in to the existing account", async () => {
    const s = memStorage({ [PENDING]: pendingJson({ refreshToken: "stale", at: NOW - DAY }) });
    let savedAtSignIn: string | undefined;
    const { port, account } = setup(guest, {
      signInWithOAuth: vi.fn(async () => {
        savedAtSignIn = s.map.get(PENDING);
      }),
    });
    const d = deps(
      "https://x.test/play?profile=1&room=AB#error=server_error&error_code=identity_already_exists&error_description=Identity+is+already+linked",
    );
    expect(await resumeLogin(account, s, d)).toBe("none");
    expect(d.replaceUrl).toHaveBeenCalledWith("/play?profile=1&room=AB");
    expect(port.signInWithOAuth).toHaveBeenCalledWith("google", "https://x.test/play?profile=1");
    expect(JSON.parse(savedAtSignIn!)).toEqual({ guestId: "g1", refreshToken: "gref", provider: "google", at: NOW });
    expect(port.guestAccessToken).not.toHaveBeenCalled();
  });

  it("identity_already_exists in the query (PKCE) works too", async () => {
    const s = memStorage({ [PENDING]: pendingJson({ provider: "apple" }) });
    const { port, account } = setup(guest);
    const d = deps("https://x.test/?profile=1&error=server_error&error_code=identity_already_exists");
    expect(await resumeLogin(account, s, d)).toBe("none");
    expect(port.signInWithOAuth).toHaveBeenCalledWith("apple", "https://x.test/?profile=1");
    expect(d.replaceUrl).toHaveBeenCalledWith("/?profile=1");
  });

  it("identity_already_exists without a pending guest -> failed, no account switch", async () => {
    const { port, account } = setup(target);
    const d = deps("https://x.test/?profile=1#error=server_error&error_code=identity_already_exists");
    expect(await resumeLogin(account, memStorage(), d)).toBe("failed");
    expect(port.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("cancelled at the provider (access_denied) -> pending cleared, cancelled", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { port, account } = setup(guest);
    const d = deps("https://x.test/?profile=1&error=access_denied&error_description=User+cancelled");
    expect(await resumeLogin(account, s, d)).toBe("cancelled");
    expect(s.map.has(PENDING)).toBe(false);
    expect(d.replaceUrl).toHaveBeenCalledWith("/?profile=1");
    expect(port.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("same guest, now linked -> pending cleared, linked", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { port, account } = setup(linkedGuest);
    const d = deps("https://x.test/?profile=1&code=abc");
    expect(await resumeLogin(account, s, d)).toBe("linked");
    expect(s.map.has(PENDING)).toBe(false);
    expect(d.replaceUrl).toHaveBeenCalledWith("/?profile=1");
    expect(port.guestAccessToken).not.toHaveBeenCalled();
  });

  it("same guest, still anonymous, came back without finishing -> pending cleared, none", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const f = vi.fn();
    const { account } = setup(guest);
    expect(await resumeLogin(account, s, deps("https://x.test/", f))).toBe("none");
    expect(s.map.has(PENDING)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("same guest, still anonymous, but with a returned code (exchange failed) -> pending cleared, failed", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { account } = setup(guest);
    expect(await resumeLogin(account, s, deps("https://x.test/?profile=1&code=abc"))).toBe("failed");
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("identity_already_exists but signInWithOAuth fails -> failed", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { account } = setup(guest, {
      signInWithOAuth: vi.fn(async () => {
        throw new Error("offline");
      }),
    });
    const d = deps("https://x.test/#error=server_error&error_code=identity_already_exists");
    expect(await resumeLogin(account, s, d)).toBe("failed");
  });

  it("different user: merges the guest with the saved refresh token -> merged", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const f = vi.fn(async () => jsonResponse(200, { result: "merged" }));
    const { port, account } = setup(target);
    const onMerged = vi.fn();
    const d = { ...deps("https://x.test/?profile=1&code=abc", f as unknown as typeof fetch), onMerged };
    expect(await resumeLogin(account, s, d)).toBe("merged");
    expect(onMerged).toHaveBeenCalledWith("g1", "u1"); // guest -> target, so queued guest results can follow
    expect(port.guestAccessToken).toHaveBeenCalledWith("gref-saved");
    expect(f).toHaveBeenCalledOnce();
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(MERGE_URL);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer utok");
    expect(JSON.parse(init.body as string)).toEqual({ guestAccessToken: "gtok-fresh" });
    expect(s.map.has(PENDING)).toBe(false);
    expect(d.replaceUrl).toHaveBeenCalledWith("/?profile=1");
  });

  it("already merged ('already') and SAME_USER both count as merged", async () => {
    const responses = [() => jsonResponse(200, { result: "already" }), () => jsonResponse(400, { error: "SAME_USER" })];
    for (const r of responses) {
      const s = memStorage({ [PENDING]: pendingJson() });
      const { account } = setup(target);
      expect(await resumeLogin(account, s, deps("https://x.test/", vi.fn(async () => r()) as unknown as typeof fetch))).toBe("merged");
      expect(s.map.has(PENDING)).toBe(false);
    }
  });

  it("guest session gone (refresh -> null) -> pending cleared, failed, no merge call", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const f = vi.fn();
    const { account } = setup(target, { guestAccessToken: vi.fn(async () => null) });
    expect(await resumeLogin(account, s, deps("https://x.test/", f))).toBe("failed");
    expect(s.map.has(PENDING)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("guest refresh fails transiently 3 times -> retried right away (500 ms, 1500 ms), pending kept with transientAt, failed", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const f = vi.fn();
    const refresh = vi.fn(async (_rt: string) => {
      throw new TypeError("Failed to fetch");
    });
    const { account } = setup(target, { guestAccessToken: refresh });
    const d = deps("https://x.test/", f);
    expect(await resumeLogin(account, s, d)).toBe("failed");
    expect(refresh.mock.calls.map((c) => c[0])).toEqual(["gref-saved", "gref-saved", "gref-saved"]);
    expect(d.sleep.mock.calls.map((c) => c[0])).toEqual([...CONFIG.GUEST_REFRESH_RETRY_DELAYS_MS]);
    expect(JSON.parse(s.map.get(PENDING)!)).toEqual(JSON.parse(pendingJson({ targetId: "u1", transientAt: NOW }))); // token unchanged
    expect(f).not.toHaveBeenCalled();
  });

  it("guest refresh fails transiently, then succeeds on the immediate retry -> merged", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    let n = 0;
    const refresh = vi.fn(async (_rt: string) => {
      if (++n === 1) throw new TypeError("Failed to fetch");
      return { accessToken: "gtok-fresh", refreshToken: "gref-rotated" };
    });
    const { account } = setup(target, { guestAccessToken: refresh });
    const f = vi.fn(async () => jsonResponse(200, { result: "merged" }));
    expect(await resumeLogin(account, s, deps("https://x.test/", f as unknown as typeof fetch))).toBe("merged");
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("a later 'guest gone' (null) after a recorded transient failure keeps pending until it expires", async () => {
    const s = memStorage({ [PENDING]: pendingJson({ targetId: "u1", transientAt: NOW - DAY }) });
    const f = vi.fn();
    const { account } = setup(target, { guestAccessToken: vi.fn(async () => null) });
    expect(await resumeLogin(account, s, deps("https://x.test/", f))).toBe("failed");
    expect(JSON.parse(s.map.get(PENDING)!)).toEqual(JSON.parse(pendingJson({ targetId: "u1", transientAt: NOW - DAY })));
    expect(f).not.toHaveBeenCalled();
    // ...and once it is older than PENDING_MERGE_MAX_DAYS it is dropped as usual.
    const old = memStorage({ [PENDING]: pendingJson({ at: NOW - CONFIG.PENDING_MERGE_MAX_DAYS * DAY - 1, transientAt: NOW - DAY }) });
    expect(await resumeLogin(account, old, deps("https://x.test/", f))).toBe("none");
    expect(old.map.has(PENDING)).toBe(false);
  });

  it("a successful refresh drops transientAt (the token chain is back in step)", async () => {
    const s = memStorage({ [PENDING]: pendingJson({ targetId: "u1", transientAt: NOW - DAY }) });
    const down = vi.fn(async () => jsonResponse(503, {}));
    expect(await resumeLogin(setup(target).account, s, deps("https://x.test/", down as unknown as typeof fetch))).toBe("failed");
    expect(JSON.parse(s.map.get(PENDING)!)).toEqual(JSON.parse(pendingJson({ refreshToken: "gref-rotated", targetId: "u1" })));
  });

  it("the rotated guest refresh token is saved BEFORE the merge POST (guestId, provider, at unchanged; target bound)", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    let savedAtPost: string | undefined;
    const f = vi.fn(async () => {
      savedAtPost = s.map.get(PENDING);
      return jsonResponse(200, { result: "merged" });
    });
    const { account } = setup(target);
    expect(await resumeLogin(account, s, deps("https://x.test/", f as unknown as typeof fetch))).toBe("merged");
    expect(JSON.parse(savedAtPost!)).toEqual(JSON.parse(pendingJson({ refreshToken: "gref-rotated", targetId: "u1" })));
  });

  it("merge POST fails on the network -> the next boot retries with the NEW refresh token", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    let n = 0;
    const refresh = vi.fn(async (_rt: string) => ({ accessToken: `ga${++n}`, refreshToken: `gr${n}` }));
    const down = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const first = setup(target, { guestAccessToken: refresh });
    expect(await resumeLogin(first.account, s, deps("https://x.test/?code=abc", down as unknown as typeof fetch))).toBe("failed");

    const up = vi.fn(async () => jsonResponse(200, { result: "merged" }));
    const second = setup(target, { guestAccessToken: refresh });
    expect(await resumeLogin(second.account, s, deps("https://x.test/", up as unknown as typeof fetch))).toBe("merged");
    expect(refresh.mock.calls.map((c) => c[0])).toEqual(["gref-saved", "gr1"]);
    const [, init] = up.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ guestAccessToken: "ga2" });
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("server 5xx or network error -> pending kept for the next boot, failed", async () => {
    const fails = [async () => jsonResponse(503, { error: "UNAVAILABLE" }), async () => jsonResponse(502, {}), async () => {
      throw new TypeError("Failed to fetch");
    }];
    for (const impl of fails) {
      const s = memStorage({ [PENDING]: pendingJson() });
      const { account } = setup(target);
      expect(await resumeLogin(account, s, deps("https://x.test/", vi.fn(impl) as unknown as typeof fetch))).toBe("failed");
      expect(JSON.parse(s.map.get(PENDING)!)).toEqual(JSON.parse(pendingJson({ refreshToken: "gref-rotated", targetId: "u1" })));
    }
  });

  it("a hanging merge call times out -> failed, pending kept", async () => {
    vi.useFakeTimers();
    const s = memStorage({ [PENDING]: pendingJson() });
    const hang = vi.fn(
      (_u: string, init: RequestInit) =>
        new Promise<Response>((_r, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    const { account } = setup(target);
    const p = resumeLogin(account, s, deps("https://x.test/", hang as unknown as typeof fetch));
    await vi.advanceTimersByTimeAsync(CONFIG.NET_HTTP_TIMEOUT_MS);
    expect(await p).toBe("failed");
    expect(JSON.parse(s.map.get(PENDING)!)).toEqual(JSON.parse(pendingJson({ refreshToken: "gref-rotated", targetId: "u1" })));
  });

  it("NOT_A_GUEST (permanent) -> pending cleared, mergeRejected (not retried)", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { account } = setup(target);
    const f = vi.fn(async () => jsonResponse(400, { error: "NOT_A_GUEST" }));
    expect(await resumeLogin(account, s, deps("https://x.test/", f as unknown as typeof fetch))).toBe("mergeRejected");
    expect(s.map.has(PENDING)).toBe(false);
  });

  it(`pending older than ${CONFIG.PENDING_MERGE_MAX_DAYS} days -> cleared, none, nothing called`, async () => {
    const s = memStorage({ [PENDING]: pendingJson({ at: NOW - CONFIG.PENDING_MERGE_MAX_DAYS * DAY - 1 }) });
    const f = vi.fn();
    const { port, account } = setup(target);
    expect(await resumeLogin(account, s, deps("https://x.test/", f))).toBe("none");
    expect(s.map.has(PENDING)).toBe(false);
    expect(port.guestAccessToken).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });

  it("garbage pending -> cleared, none", async () => {
    const s = memStorage({ [PENDING]: '{"guestId":5}' });
    const { account } = setup(target);
    expect(await resumeLogin(account, s, deps("https://x.test/", vi.fn()))).toBe("none");
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("account not ready -> none, URL still stripped", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { account } = setup(null);
    const d = deps("https://x.test/?code=abc");
    expect(await resumeLogin(account, s, d)).toBe("none");
    expect(d.replaceUrl).toHaveBeenCalledWith("/");
    expect(s.map.get(PENDING)).toBe(pendingJson());
  });
});

describe("pendingMerge never lands in the wrong account", () => {
  const down = () => vi.fn(async () => jsonResponse(503, {})) as unknown as typeof fetch;
  const ok = () => vi.fn(async () => jsonResponse(200, { result: "merged" }));

  it("the first merge attempt binds pending to its target account", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { account } = setup(target);
    expect(await resumeLogin(account, s, deps("https://x.test/", down()))).toBe("failed");
    expect(JSON.parse(s.map.get(PENDING)!)).toMatchObject({ guestId: "g1", targetId: "u1", refreshToken: "gref-rotated" });
  });

  it("(a) failed merge into U, U logs out (another guest B) -> no merge into B, pending cleared", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    expect(await resumeLogin(setup(target).account, s, deps("https://x.test/", down()))).toBe("failed");
    const guestB: SessionInfo = { ...guest, userId: "gB", accessToken: "btok" };
    const f = ok();
    const b = setup(guestB);
    expect(await resumeLogin(b.account, s, deps("https://x.test/", f as unknown as typeof fetch))).toBe("none");
    expect(f).not.toHaveBeenCalled();
    expect(b.port.guestAccessToken).not.toHaveBeenCalled();
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("a different anonymous guest never becomes a merge target, even unbound", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const f = ok();
    const b = setup({ ...guest, userId: "gB" });
    expect(await resumeLogin(b.account, s, deps("https://x.test/", f as unknown as typeof fetch))).toBe("none");
    expect(f).not.toHaveBeenCalled();
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("(b) failed merge into U, then someone else signs in as W -> no merge into W, pending cleared", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    expect(await resumeLogin(setup(target).account, s, deps("https://x.test/", down()))).toBe("failed");
    const w: SessionInfo = { ...target, userId: "w1", accessToken: "wtok" };
    const f = ok();
    const other = setup(w);
    expect(await resumeLogin(other.account, s, deps("https://x.test/?profile=1&code=abc", f as unknown as typeof fetch))).toBe("none");
    expect(f).not.toHaveBeenCalled();
    expect(other.port.guestAccessToken).not.toHaveBeenCalled();
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("a retry into the bound target still merges", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    expect(await resumeLogin(setup(target).account, s, deps("https://x.test/", down()))).toBe("failed");
    const f = ok();
    expect(await resumeLogin(setup(target).account, s, deps("https://x.test/", f as unknown as typeof fetch))).toBe("merged");
    expect(f).toHaveBeenCalledOnce();
  });

  it("(c) identity_already_exists while signed in with a stale pending -> failed, no account switch", async () => {
    const s = memStorage({ [PENDING]: pendingJson({ targetId: "u1" }) });
    const { port, account } = setup(target);
    const d = deps("https://x.test/?profile=1#error=server_error&error_code=identity_already_exists");
    expect(await resumeLogin(account, s, d)).toBe("failed");
    expect(port.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("identity_already_exists with pending for a guest that is no longer active -> failed, no switch", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const { port, account } = setup({ ...guest, userId: "gB" });
    const d = deps("https://x.test/?profile=1#error=server_error&error_code=identity_already_exists");
    expect(await resumeLogin(account, s, d)).toBe("failed");
    expect(port.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("TARGET_IS_GUEST from the server -> pending cleared, mergeRejected (not retried)", async () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    const f = vi.fn(async () => jsonResponse(400, { error: "TARGET_IS_GUEST" }));
    expect(await resumeLogin(setup(target).account, s, deps("https://x.test/", f as unknown as typeof fetch))).toBe("mergeRejected");
    expect(s.map.has(PENDING)).toBe(false);
  });

  it("logOut clears pendingMerge, then restarts as a guest", async () => {
    const s = memStorage({ [PENDING]: pendingJson({ targetId: "u1" }) });
    const { account } = setup(target);
    let pendingAtRestart: boolean | undefined;
    account.restartAsGuest = vi.fn(async () => {
      pendingAtRestart = s.map.has(PENDING);
    });
    await logOut(account, s);
    expect(account.restartAsGuest).toHaveBeenCalledOnce();
    expect(pendingAtRestart).toBe(false);
  });

  it("clearPendingMerge removes it and tolerates broken storage", () => {
    const s = memStorage({ [PENDING]: pendingJson() });
    clearPendingMerge(s);
    expect(s.map.has(PENDING)).toBe(false);
    expect(() =>
      clearPendingMerge({
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {
          throw new Error("denied");
        },
      }),
    ).not.toThrow();
  });
});
