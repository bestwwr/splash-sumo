import { describe, expect, it, vi } from "vitest";
import type { SessionInfo, SupabasePort } from "../src/account/port";
import { fetchDaily, fetchProgress, notifyProgressChanged, onProgressChanged } from "../src/account/progress";
import { createAccount } from "../src/account/session";
import { localDate } from "../src/meta/localDate";

const guest: SessionInfo = { userId: "g1", isAnonymous: true, provider: "anonymous", accessToken: "t", refreshToken: "r" };
const flush = () => new Promise((r) => setTimeout(r, 0));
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
async function ready(port: SupabasePort) {
  const a = createAccount(async () => port);
  a.start();
  await flush();
  return a;
}

describe("localDate", () => {
  it("is the device-local YYYY-MM-DD", () => {
    expect(localDate(new Date(2026, 10, 30, 23, 30))).toBe("2026-11-30");
    expect(localDate(new Date(2026, 0, 5, 0, 1))).toBe("2026-01-05");
  });
});

describe("progress API", () => {
  it("fetchProgress maps rows", async () => {
    const select = vi.fn(async (t: string) =>
      (t === "player_progress"
        ? [{ total_xp: 120 }]
        : [{ fighter: "monkey", total_xp: 80, matches: 3 }]) as never[],
    );
    const a = await ready(fakePort({ select }));
    expect(await fetchProgress(a)).toEqual({ totalXp: 120, fighters: { monkey: { totalXp: 80, matches: 3 } } });
  });

  it("fetchProgress defaults to zero with no row", async () => {
    const a = await ready(fakePort());
    expect(await fetchProgress(a)).toEqual({ totalXp: 0, fighters: {} });
  });

  it("fetchDaily calls get_daily with today's local date", async () => {
    const daily = { date: localDate(), firstWinAvailable: true, goals: [] };
    const rpc = vi.fn(async () => daily as never);
    const a = await ready(fakePort({ rpc }));
    expect(await fetchDaily(a)).toEqual(daily);
    expect(rpc).toHaveBeenCalledWith("get_daily", { p_local_date: localDate() });
  });

  it("returns null when not ready or on error", async () => {
    const off = createAccount(() => null);
    off.start();
    expect(await fetchProgress(off)).toBeNull();
    expect(await fetchDaily(off)).toBeNull();
    const boom = async () => {
      throw new Error("x");
    };
    const a = await ready(fakePort({ rpc: boom as never, select: boom as never }));
    expect(await fetchProgress(a)).toBeNull();
    expect(await fetchDaily(a)).toBeNull();
  });

  it("emits progress changes and unsubscribes", () => {
    const cb = vi.fn();
    const off = onProgressChanged(cb);
    notifyProgressChanged();
    off();
    notifyProgressChanged();
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
