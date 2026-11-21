import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionInfo, SupabasePort } from "../src/account/port";
import { createAccount, type Account } from "../src/account/session";
import { createProfileSync } from "../src/account/sync";
import { loadProfile, type Profile } from "../src/meta/profile";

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

async function readyAccount(port: SupabasePort): Promise<Account> {
  const a = createAccount(async () => port);
  a.start();
  await flush();
  return a;
}

function setup(port: SupabasePort, debounce = 1000) {
  return readyAccount(port).then((account) => {
    let profile: Profile = { ...loadProfile(null, () => "Dev1"), nickname: "Device" };
    const setProfile = vi.fn((p: Profile) => {
      profile = p;
    });
    const sync = createProfileSync(account, { getProfile: () => profile, setProfile }, debounce);
    return { account, sync, setProfile, get: () => profile };
  });
}

const serverRow = {
  nickname: "Server",
  equipped_fighter: "monkey",
  equipped_skins: {},
  difficulty: "hard",
  arena: "arena.volcano",
};

describe("profile sync", () => {
  afterEach(() => vi.useRealTimers());

  it("no server profile -> uploads the device profile", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    const { sync, setProfile } = await setup(fakePort({ upsertProfile: upsert }));
    await sync.onReady();
    expect(upsert).toHaveBeenCalledWith({
      user_id: "g1",
      nickname: "Device",
      equipped_fighter: "elephant",
      equipped_skins: {},
      difficulty: "medium",
      arena: "arena.volcano",
    });
    expect(setProfile).not.toHaveBeenCalled();
  });

  it("server profile replaces device values and owned list", async () => {
    const select = vi.fn(async (table: string) =>
      (table === "profiles" ? [serverRow] : [{ item_id: "fighter.monkey" }, { item_id: "bogus.item" }]) as never[],
    );
    const { sync, get } = await setup(fakePort({ select }));
    await sync.onReady();
    expect(get().nickname).toBe("Server");
    expect(get().equippedFighter).toBe("monkey");
    expect(get().difficulty).toBe("hard");
    expect(get().owned).toContain("fighter.monkey");
    expect(get().owned).not.toContain("bogus.item");
  });

  it("syncs once per user id; swallows errors", async () => {
    const select = vi.fn(async () => {
      throw new Error("boom");
    });
    const { sync } = await setup(fakePort({ select: select as never }));
    await expect(sync.onReady()).resolves.toBeUndefined();
    await sync.onReady();
    expect(select).toHaveBeenCalledTimes(4); // retried after failure (2 selects each)
  });

  it("three quick pushes -> one upsert after the debounce", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    const { sync, get } = await setup(fakePort({ upsertProfile: upsert }), 1000);
    vi.useFakeTimers();
    sync.push({ ...get(), nickname: "A" });
    sync.push({ ...get(), nickname: "B" });
    sync.push({ ...get(), nickname: "C" });
    await vi.advanceTimersByTimeAsync(999);
    expect(upsert).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]![0]).toMatchObject({ user_id: "g1", nickname: "C" });
  });

  it("ITEM_NOT_OWNED -> re-pulls and re-applies the server profile", async () => {
    const upsert = vi.fn(async (_row: object) => {
      throw new Error("ITEM_NOT_OWNED");
    });
    const select = vi.fn(async (table: string) => (table === "profiles" ? [serverRow] : []) as never[]);
    const { sync, get } = await setup(fakePort({ upsertProfile: upsert, select }), 10);
    sync.push({ ...get(), nickname: "Mine", equippedFighter: "turtle" });
    await new Promise((r) => setTimeout(r, 40));
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(get().nickname).toBe("Server");
  });

  it("push is skipped when not ready", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    const account = createAccount(() => null);
    account.start();
    const sync = createProfileSync(account, { getProfile: () => loadProfile(null, () => "x"), setProfile() {} }, 5);
    sync.push(loadProfile(null, () => "x"));
    await new Promise((r) => setTimeout(r, 20));
    expect(upsert).not.toHaveBeenCalled();
  });
});
