import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG } from "@splash-sumo/shared";
import { createSupabasePort, isDefinitiveAuthFailure } from "../src/account/supabasePort";
import { createAccount } from "../src/account/session";

const cfg = { url: "https://x.supabase.co", anonKey: "k" };
const session = { access_token: "a", refresh_token: "r", user: { id: "u", is_anonymous: true } };
const portWith = (getSession: () => Promise<unknown>) =>
  createSupabasePort(cfg, async () => ({ auth: { getSession } }) as never);
const err = (name: string, status?: number, code?: string) => Object.assign(new Error(name), { name, status, code });

describe("supabasePort.getSession error mapping", () => {
  it("maps a stored session to SessionInfo", async () => {
    const p = await portWith(async () => ({ data: { session }, error: null }));
    expect(await p.getSession()).toMatchObject({ userId: "u", isAnonymous: true, provider: "anonymous", accessToken: "a" });
  });
  it("no session -> null", async () => {
    const p = await portWith(async () => ({ data: { session: null }, error: null }));
    expect(await p.getSession()).toBeNull();
  });
  it("definitive failures -> null", async () => {
    for (const e of [err("AuthApiError", 400), err("AuthApiError", 401), err("AuthApiError", 403), err("X", 0, "refresh_token_not_found"), err("X", 0, "user_not_found")]) {
      expect(await (await portWith(async () => ({ data: { session: null }, error: e }))).getSession()).toBeNull();
      expect(await (await portWith(async () => { throw e; })).getSession()).toBeNull();
    }
  });
  it("transient failures throw", async () => {
    for (const e of [err("AuthRetryableFetchError", 0), err("AuthApiError", 500), err("AuthUnknownError"), new TypeError("fetch failed")]) {
      await expect((await portWith(async () => ({ data: { session: null }, error: e }))).getSession()).rejects.toBe(e);
      await expect((await portWith(async () => { throw e; })).getSession()).rejects.toBe(e);
    }
    expect(isDefinitiveAuthFailure(null)).toBe(false);
  });
  it("a transient failure takes the Account offline without minting a guest", async () => {
    let signIns = 0;
    const real = await portWith(async () => ({ data: { session: null }, error: err("AuthRetryableFetchError", 0) }));
    const a = createAccount(async () => ({ ...real, signInAnonymously: async () => (signIns++, null as never) }));
    a.start();
    await new Promise((r) => setTimeout(r, 0));
    expect(a.state().status).toBe("offline");
    expect(signIns).toBe(0);
  });
});

describe("supabasePort.guestAccessToken", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const port = () => portWith(async () => ({ data: { session: null }, error: null }));
  const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it("success -> the new access AND rotated refresh token; token only in the body", async () => {
    const f = reply(200, { access_token: "ga2", refresh_token: "gr2" });
    vi.stubGlobal("fetch", f);
    expect(await (await port()).guestAccessToken("gr1")).toEqual({ accessToken: "ga2", refreshToken: "gr2" });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.supabase.co/auth/v1/token?grant_type=refresh_token");
    expect(JSON.parse(init.body as string)).toEqual({ refresh_token: "gr1" });
  });

  it("definitive rejection (400/401/403) -> null", async () => {
    for (const status of [400, 401, 403]) {
      vi.stubGlobal("fetch", reply(status, { error_code: "refresh_token_already_used" }));
      expect(await (await port()).guestAccessToken("gr1")).toBeNull();
    }
  });

  it("5xx, other statuses, a bad body or a network error -> throws", async () => {
    const cases = [
      reply(500, {}),
      reply(503, {}),
      reply(429, {}),
      reply(200, { access_token: "only" }),
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    ];
    for (const f of cases) {
      vi.stubGlobal("fetch", f);
      await expect((await port()).guestAccessToken("gr1")).rejects.toThrow();
    }
  });

  it("a hanging refresh times out -> throws", async () => {
    const p = await port();
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_u: string, init: RequestInit) =>
          new Promise((_r, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
      ),
    );
    const call = p.guestAccessToken("gr1");
    const check = expect(call).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(CONFIG.NET_HTTP_TIMEOUT_MS);
    await check;
  });
});

describe("supabasePort provider refresh token", () => {
  it("exposes provider_refresh_token as providerRefreshToken, and omits it when absent", async () => {
    const apple = { ...session, user: { id: "u", app_metadata: { provider: "apple" } }, provider_refresh_token: "apple-rt" };
    const p = await portWith(async () => ({ data: { session: apple }, error: null }));
    expect(await p.getSession()).toMatchObject({ provider: "apple", providerRefreshToken: "apple-rt" });
    const both = { ...session, user: { id: "u", app_metadata: { provider: "google", providers: ["google", "apple"] } } };
    const b = await portWith(async () => ({ data: { session: both }, error: null }));
    expect(await b.getSession()).toMatchObject({ provider: "google", providers: ["google", "apple"] });
    const q = await portWith(async () => ({ data: { session }, error: null }));
    expect((await q.getSession())!.providerRefreshToken).toBeUndefined();
  });
});

describe("supabasePort login provider after linkIdentity on a guest", () => {
  const user = (app_metadata: object) => ({ ...session, user: { id: "u", is_anonymous: false, app_metadata } });
  const providerOf = async (app_metadata: object) =>
    (await (await portWith(async () => ({ data: { session: user(app_metadata) }, error: null }))).getSession())!.provider;
  it("uses providers when provider is unset or still 'anonymous'", async () => {
    expect(await providerOf({ provider: "anonymous", providers: ["anonymous", "apple"] })).toBe("apple");
    expect(await providerOf({ providers: ["apple"] })).toBe("apple");
    expect(await providerOf({ provider: "anonymous", providers: ["anonymous", "google"] })).toBe("google");
    expect(await providerOf({ providers: ["google", "apple"] })).toBe("google");
    expect(await providerOf({ provider: "apple", providers: ["google", "apple"] })).toBe("apple");
    expect(await providerOf({ provider: "google" })).toBe("google");
    expect(await providerOf({ provider: "anonymous" })).toBe("other");
  });
  it("an anonymous user stays anonymous whatever providers says", async () => {
    const s = { ...session, user: { id: "u", is_anonymous: true, app_metadata: { provider: "google", providers: ["google"] } } };
    expect((await (await portWith(async () => ({ data: { session: s }, error: null }))).getSession())!.provider).toBe("anonymous");
  });
});
