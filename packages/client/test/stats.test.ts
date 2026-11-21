import { describe, expect, it, vi } from "vitest";
import type { SessionInfo, SupabasePort } from "../src/account/port";
import { createAccount } from "../src/account/session";
import { fetchHistory, fetchStats, recordSolo } from "../src/account/stats";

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
const line = { playerId: "you", place: 1, players: 4, draw: false, cause: "survived" as const, shovesDealt: 2, durationMs: 45000 };
const ctx = { fighter: "monkey" as const, difficulty: "hard" as const, matchKey: "solo:1:2" };

describe("solo stats", () => {
  it("recordSolo sends the record_solo_match args", async () => {
    const rpc = vi.fn(async () => true as never);
    const a = await ready(fakePort({ rpc }));
    expect(await recordSolo(a, line, ctx)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("record_solo_match", {
      p_match_key: "solo:1:2",
      p_fighter: "monkey",
      p_difficulty: "hard",
      p_place: 1,
      p_players: 4,
      p_cause: "survived",
      p_shoves_dealt: 2,
      p_duration_ms: 45000,
      p_draw: false,
    });
  });

  it("is a no-op when not ready, and never throws", async () => {
    const rpc = vi.fn(async () => true as never);
    const off = createAccount(() => null);
    off.start();
    expect(await recordSolo(off, line, ctx)).toBe(false);
    expect(await fetchStats(off)).toBeNull();
    expect(await fetchHistory(off)).toEqual([]);
    expect(rpc).not.toHaveBeenCalled();
    const boom = async () => {
      throw new Error("x");
    };
    const a = await ready(fakePort({ rpc: boom as never, select: boom as never }));
    expect(await recordSolo(a, line, ctx)).toBe(false);
    expect(await fetchStats(a)).toBeNull();
    expect(await fetchHistory(a)).toEqual([]);
  });

  it("fetchStats returns the row; fetchHistory is newest first", async () => {
    const select = vi.fn(async (t: string) =>
      (t === "player_stats"
        ? [{ matches: 3 }]
        : [{ id: "a", played_at: "2026-01-01T00:00:00Z" }, { id: "b", played_at: "2026-02-01T00:00:00Z" }]) as never[],
    );
    const a = await ready(fakePort({ select }));
    expect(await fetchStats(a)).toMatchObject({ matches: 3 });
    expect((await fetchHistory(a)).map((r) => r.id)).toEqual(["b", "a"]);
  });
});
