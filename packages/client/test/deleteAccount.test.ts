// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { Account } from "../src/account/session";
import { deleteAccount } from "../src/account/deleteAccount";
import { logOutAndReset } from "../src/account/deviceReset";
import type { Profile } from "../src/meta/profile";

function memStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}
const OLD = JSON.stringify({ version: 1, nickname: "Ben", equippedFighter: "turtle", difficulty: "hard", arena: "volcano", owned: ["fighter.elephant", "fighter.monkey", "fighter.turtle"], equippedSkins: {} });

type FakeAccount = Account & { accessToken: ReturnType<typeof vi.fn>; restartAsGuest: ReturnType<typeof vi.fn> };
/** `kind` is the state before restartAsGuest; a successful restart flips it to a new guest. */
function account(token: string | null = "tok", kind: "google" | "guest" = "google"): FakeAccount {
  let st = { status: "ready", userId: "u1", kind };
  return {
    accessToken: vi.fn(async () => token),
    state: () => st,
    restartAsGuest: vi.fn(async () => void (st = { status: "ready", userId: "g2", kind: "guest" })),
  } as unknown as FakeAccount;
}
const res = (status: number) => ({ ok: status >= 200 && status < 300, status }) as Response;

describe("deleteAccount", () => {
  it("POSTs with the bearer token, then clears the merge, resets the profile and restarts as guest", async () => {
    const storage = memStorage({ "splashsumo.profile.v1": OLD, "splashsumo.pendingMerge": "{}" });
    const acc = account();
    const fetchFn = vi.fn(async () => res(200));
    const applied: Profile[] = [];
    const ok = await deleteAccount(acc, storage, { fetch: fetchFn as never, serverHttp: "https://api.example", setProfile: (p) => applied.push(p) });
    expect(ok).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.example/account/delete");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(storage.map.has("splashsumo.pendingMerge")).toBe(false);
    expect(JSON.parse(storage.map.get("splashsumo.profile.v1")!).nickname).not.toBe("Ben");
    expect(applied).toHaveLength(1);
    expect(applied[0]!.equippedFighter).toBe("elephant");
    expect(acc.restartAsGuest).toHaveBeenCalledTimes(1);
  });

  it("returns false and changes nothing on a non-200, a network error or no token", async () => {
    for (const fetchFn of [vi.fn(async () => res(401)), vi.fn(async () => res(503)), vi.fn(async () => { throw new Error("net"); })]) {
      const storage = memStorage({ "splashsumo.profile.v1": OLD });
      const acc = account();
      const ok = await deleteAccount(acc, storage, { fetch: fetchFn as never, serverHttp: "https://api.example", setProfile: vi.fn() });
      expect(ok).toBe(false);
      expect(storage.map.get("splashsumo.profile.v1")).toBe(OLD);
      expect(acc.restartAsGuest).not.toHaveBeenCalled();
    }
    const fetchFn = vi.fn();
    expect(await deleteAccount(account(null), memStorage(), { fetch: fetchFn as never, serverHttp: "x", setProfile: vi.fn() })).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe("deleteAccount with an Apple refresh token", () => {
  it("sends it as appleRefreshToken in a JSON body", async () => {
    const fetchFn = vi.fn(async () => res(200));
    await deleteAccount(account(), memStorage(), { fetch: fetchFn as never, serverHttp: "https://api.example", setProfile: vi.fn() }, "apple-rt");
    const init = (fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(init.body as string)).toEqual({ appleRefreshToken: "apple-rt" });
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });
});

describe("logOutAndReset", () => {
  it("clears the pending merge, starts a new guest, then replaces the device profile with a fresh default", async () => {
    const storage = memStorage({ "splashsumo.profile.v1": OLD, "splashsumo.pendingMerge": "{}" });
    const acc = account();
    const order: string[] = [];
    acc.restartAsGuest.mockImplementation(async () => void order.push("restart"));
    const real = acc.state;
    (acc as { state: unknown }).state = () => (order.includes("restart") ? { status: "ready", userId: "g2", kind: "guest" } : real());
    await logOutAndReset(acc, storage, () => order.push("setProfile"));
    expect(order).toEqual(["restart", "setProfile"]);
    expect(storage.map.has("splashsumo.pendingMerge")).toBe(false);
    const saved = JSON.parse(storage.map.get("splashsumo.profile.v1")!);
    expect(saved.nickname).not.toBe("Ben");
    expect(saved.equippedFighter).toBe("elephant");
  });

  it("if the restart fails (still signed in), the profile is left alone so no blank default can be pushed", async () => {
    for (const failure of ["throws", "stays signed in"]) {
      const storage = memStorage({ "splashsumo.profile.v1": OLD });
      const acc = account();
      if (failure === "throws") acc.restartAsGuest.mockRejectedValue(new Error("net"));
      else acc.restartAsGuest.mockImplementation(async () => {});
      const setProfile = vi.fn();
      await expect(logOutAndReset(acc, storage, setProfile)).rejects.toThrow();
      expect(setProfile).not.toHaveBeenCalled();
      expect(storage.map.get("splashsumo.profile.v1")).toBe(OLD);
    }
  });

  it("old session gone but the new guest couldn't start (offline): the profile is still reset", async () => {
    const storage = memStorage({ "splashsumo.profile.v1": OLD, "splashsumo.guestMatches": "5" });
    const acc = account();
    let st: unknown = acc.state();
    (acc as { state: unknown }).state = () => st;
    acc.restartAsGuest.mockImplementation(async () => void (st = { status: "offline", userId: null, kind: null }));
    const setProfile = vi.fn();
    await logOutAndReset(acc, storage, setProfile);
    expect(setProfile).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.map.get("splashsumo.profile.v1")!).nickname).not.toBe("Ben");
    expect(storage.map.has("splashsumo.guestMatches")).toBe(false);
  });

  it("still resets the in-memory profile when device storage is unavailable", async () => {
    const acc = account();
    const setProfile = vi.fn();
    await logOutAndReset(acc, null, setProfile);
    expect(acc.restartAsGuest).toHaveBeenCalledTimes(1);
    expect(setProfile).toHaveBeenCalledTimes(1);
  });
});
