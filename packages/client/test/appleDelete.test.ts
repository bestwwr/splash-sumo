// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { beginAppleDelete, discardAppleDeleteReturn, resumeAppleDelete } from "../src/account/appleDelete";
import type { SessionInfo } from "../src/account/port";
import type { Account } from "../src/account/session";

const NOW = 1_800_000_000_000;
const KEY = "splashsumo.pendingDelete";
function memStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}
const pending = (over: object = {}) => JSON.stringify({ userId: "u1", at: NOW - 60_000, ...over });
const session = (over: Partial<SessionInfo> = {}): SessionInfo => ({
  userId: "u1", isAnonymous: false, provider: "apple", accessToken: "tok", refreshToken: "r", providerRefreshToken: "apple-rt", ...over,
});

function setup(s: SessionInfo | null = session(), url = "https://x.test/game/?profile=1&delete=1&code=c") {
  const port = { getSession: vi.fn(async () => s), signInWithOAuth: vi.fn(async () => {}) };
  const account = {
    state: () => ({ status: "ready", userId: "u1", kind: "apple" }),
    port: () => port,
    accessToken: vi.fn(async () => "tok"),
    restartAsGuest: vi.fn(async () => {}),
  } as unknown as Account;
  const fetchFn = vi.fn(async () => ({ ok: true, status: 200 }) as Response);
  const replaced: string[] = [];
  const deps = { url: new URL(url), nowMs: NOW, replaceUrl: (u: string) => void replaced.push(u), fetch: fetchFn as never, serverHttp: "https://api.example", setProfile: vi.fn() };
  return { port, account, fetchFn, replaced, deps };
}
const sent = (f: ReturnType<typeof vi.fn>) => JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

describe("beginAppleDelete", () => {
  it("stores pendingDelete and re-signs in with Apple, returning to ?profile=1&delete=1", async () => {
    const { account, port } = setup();
    const storage = memStorage();
    await beginAppleDelete(account, storage, NOW, { origin: "https://x.test", pathname: "/game/" });
    expect(JSON.parse(storage.map.get(KEY)!)).toEqual({ userId: "u1", at: NOW });
    expect(port.signInWithOAuth).toHaveBeenCalledWith("apple", "https://x.test/game/?profile=1&delete=1");
  });

  it("accepts a Google-first user who also linked Apple", async () => {
    const { account, port } = setup(session({ provider: "google", providers: ["google", "apple"] }));
    await beginAppleDelete(account, memStorage(), NOW, { origin: "o", pathname: "/" });
    expect(port.signInWithOAuth).toHaveBeenCalled();
  });

  it("clears pendingDelete and rethrows when the redirect cannot start", async () => {
    const { account, port } = setup();
    port.signInWithOAuth.mockRejectedValue(new Error("net"));
    const storage = memStorage();
    await expect(beginAppleDelete(account, storage, NOW, { origin: "o", pathname: "/" })).rejects.toThrow();
    expect(storage.map.has(KEY)).toBe(false);
  });

  it("refuses a non-Apple session", async () => {
    const { account, port } = setup(session({ provider: "google", providers: ["google"] }));
    await expect(beginAppleDelete(account, memStorage(), NOW, { origin: "o", pathname: "/" })).rejects.toThrow();
    expect(port.signInWithOAuth).not.toHaveBeenCalled();
  });
});

describe("resumeAppleDelete", () => {
  it("deletes with the Apple refresh token when marker + fresh pending + same Apple user, then clears both", async () => {
    const t = setup();
    const storage = memStorage({ [KEY]: pending() });
    expect(await resumeAppleDelete(t.account, storage, t.deps)).toBe("deleted");
    expect(t.fetchFn).toHaveBeenCalledTimes(1);
    expect((t.fetchFn.mock.calls[0] as unknown as [string])[0]).toBe("https://api.example/account/delete");
    expect(sent(t.fetchFn)).toEqual({ appleRefreshToken: "apple-rt" });
    expect(storage.map.has(KEY)).toBe(false);
    expect(t.replaced).toEqual(["/game/?profile=1"]);
  });

  it("deletes and revokes for a Google-first user who also linked Apple", async () => {
    const t = setup(session({ provider: "google", providers: ["google", "apple"] }));
    expect(await resumeAppleDelete(t.account, memStorage({ [KEY]: pending() }), t.deps)).toBe("deleted");
    expect(sent(t.fetchFn)).toEqual({ appleRefreshToken: "apple-rt" });
  });

  it("no OAuth code in the return URL (nothing proves a fresh Apple sign-in) -> nothing deleted", async () => {
    const t = setup(session(), "https://x.test/game/?profile=1&delete=1");
    const storage = memStorage({ [KEY]: pending() });
    expect(await resumeAppleDelete(t.account, storage, t.deps)).toBe("none");
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect(storage.map.has(KEY)).toBe(false);
  });

  it("still deletes when the session has no provider refresh token (body omits it)", async () => {
    const t = setup(session({ providerRefreshToken: undefined }));
    expect(await resumeAppleDelete(t.account, memStorage({ [KEY]: pending() }), t.deps)).toBe("deleted");
    expect(sent(t.fetchFn)).toEqual({});
  });

  it("a crafted link (marker, no pendingDelete) deletes nothing", async () => {
    const t = setup();
    expect(await resumeAppleDelete(t.account, memStorage(), t.deps)).toBe("none");
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect(t.replaced).toEqual(["/game/?profile=1"]);
  });

  it("pendingDelete without the marker deletes nothing and is left alone", async () => {
    const t = setup(session(), "https://x.test/game/?profile=1");
    const storage = memStorage({ [KEY]: pending() });
    expect(await resumeAppleDelete(t.account, storage, t.deps)).toBe("none");
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect(storage.map.has(KEY)).toBe(true);
  });

  it.each([
    ["stale (> 10 min)", pending({ at: NOW - 11 * 60_000 }), session()],
    ["from the future", pending({ at: NOW + 60_000 }), session()],
    ["a different user", pending({ userId: "other" }), session()],
    ["a non-Apple session", pending(), session({ provider: "google", providers: ["google"] })],
    ["garbage", "{nope", session()],
  ])("does not delete when pendingDelete is %s, and clears it", async (_n, raw, s) => {
    const t = setup(s);
    const storage = memStorage({ [KEY]: raw });
    expect(await resumeAppleDelete(t.account, storage, t.deps)).toBe("none");
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect(storage.map.has(KEY)).toBe(false);
    expect(t.replaced).toEqual(["/game/?profile=1"]);
  });

  it("a cancelled re-auth (error param) deletes nothing and reports 'cancelled'", async () => {
    const t = setup(session(), "https://x.test/game/?profile=1&delete=1&error=access_denied");
    const storage = memStorage({ [KEY]: pending() });
    expect(await resumeAppleDelete(t.account, storage, t.deps)).toBe("cancelled");
    expect(t.fetchFn).not.toHaveBeenCalled();
    expect(storage.map.has(KEY)).toBe(false);
  });

  it("reports 'failed' when the server refuses", async () => {
    const t = setup();
    t.fetchFn.mockResolvedValue({ ok: false, status: 503 } as Response);
    expect(await resumeAppleDelete(t.account, memStorage({ [KEY]: pending() }), t.deps)).toBe("failed");
  });
});

describe("discardAppleDeleteReturn", () => {
  it("clears pendingDelete and strips the marker (used when accounts are off or the resume throws)", () => {
    const storage = memStorage({ [KEY]: pending() });
    const replaced: string[] = [];
    discardAppleDeleteReturn(storage, new URL("https://x.test/game/?profile=1&delete=1&code=c"), (u) => replaced.push(u));
    expect(storage.map.has(KEY)).toBe(false);
    expect(replaced).toEqual(["/game/?profile=1"]);
  });
  it("does nothing without the marker", () => {
    const storage = memStorage({ [KEY]: pending() });
    const replaced: string[] = [];
    discardAppleDeleteReturn(storage, new URL("https://x.test/game/?profile=1"), (u) => replaced.push(u));
    expect(storage.map.has(KEY)).toBe(true);
    expect(replaced).toEqual([]);
  });
  it("works without storage", () => {
    const replaced: string[] = [];
    discardAppleDeleteReturn(null, new URL("https://x.test/?delete=1"), (u) => replaced.push(u));
    expect(replaced).toEqual(["/"]);
  });
});
