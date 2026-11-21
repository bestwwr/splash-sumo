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

function account(token: string | null = "tok") {
  return { accessToken: vi.fn(async () => token), restartAsGuest: vi.fn(async () => {}) } as unknown as Account & { accessToken: ReturnType<typeof vi.fn>; restartAsGuest: ReturnType<typeof vi.fn> };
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

describe("logOutAndReset", () => {
  it("clears the pending merge, replaces the device profile with a fresh default, then starts a new guest", async () => {
    const storage = memStorage({ "splashsumo.profile.v1": OLD, "splashsumo.pendingMerge": "{}" });
    const acc = account();
    const order: string[] = [];
    acc.restartAsGuest.mockImplementation(async () => void order.push("restart"));
    await logOutAndReset(acc, storage, () => order.push("setProfile"));
    expect(order).toEqual(["setProfile", "restart"]);
    expect(storage.map.has("splashsumo.pendingMerge")).toBe(false);
    const saved = JSON.parse(storage.map.get("splashsumo.profile.v1")!);
    expect(saved.nickname).not.toBe("Ben");
    expect(saved.equippedFighter).toBe("elephant");
  });
});
