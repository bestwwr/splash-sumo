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
    const { sync, get } = await setup(fakePort({ upsertProfile: upsert }));
    await sync.onReady();
    expect(upsert).toHaveBeenCalledWith({
      user_id: "g1",
      nickname: "Device",
      equipped_fighter: "elephant",
      equipped_skins: {},
      difficulty: "medium",
      arena: "arena.volcano",
    });
    expect(get().nickname).toBe("Device");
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

  it("three quick pushes -> one upsert after the debounce", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    const { sync, get } = await setup(fakePort({ upsertProfile: upsert }), 1000);
    await sync.onReady();
    upsert.mockClear();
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
    await sync.onReady();
    sync.push({ ...get(), nickname: "Mine", equippedFighter: "turtle" });
    await new Promise((r) => setTimeout(r, 40));
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(get().nickname).toBe("Server");
  });

  it("failed sync is retried; a successful sync is not repeated", async () => {
    let fail = true;
    const select = vi.fn(async (t: string) => {
      if (fail) throw new Error("boom");
      return (t === "profiles" ? [serverRow] : []) as never[];
    });
    const { sync } = await setup(fakePort({ select: select as never }));
    await expect(sync.onReady()).resolves.toBeUndefined();
    expect(select).toHaveBeenCalledTimes(2);
    fail = false;
    await sync.onReady();
    expect(select).toHaveBeenCalledTimes(4);
    await sync.onReady();
    expect(select).toHaveBeenCalledTimes(4);
  });
});

function stubAccount(port: SupabasePort) {
  let st: { status: string; userId: string | null; kind: string | null } = { status: "ready", userId: "A", kind: "guest" };
  const account = {
    start() {},
    state: () => st,
    onChange: () => () => {},
    accessToken: async () => null,
    port: () => port,
    restartAsGuest: async () => {},
  } as unknown as Account;
  return { account, set: (s: Partial<typeof st>) => (st = { ...st, ...s }) };
}

function harness(port: SupabasePort, debounce = 20) {
  const acc = stubAccount(port);
  let profile: Profile = { ...loadProfile(null, () => "Dev1"), nickname: "Device" };
  const sync = createProfileSync(acc.account, { getProfile: () => profile, setProfile: (p) => (profile = p) }, debounce);
  return { ...acc, sync, get: () => profile, edit: (patch: Partial<Profile>) => { profile = { ...profile, ...patch }; sync.push(profile); } };
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rowsFor = (rows: unknown[], inv: string[] = []) => async (t: string) =>
  (t === "profiles" ? rows : inv.map((item_id) => ({ item_id }))) as never[];

describe("profile sync races", () => {
  it("userId change re-pulls", async () => {
    const select = vi.fn(rowsFor([serverRow]));
    const h = harness(fakePort({ select }));
    await h.sync.onReady();
    h.set({ userId: "B" });
    await h.sync.onReady();
    expect(select).toHaveBeenCalledTimes(4);
  });

  it("a pending push is dropped when another account becomes ready", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    const h = harness(fakePort({ select: rowsFor([serverRow]), upsertProfile: upsert }));
    await h.sync.onReady();
    h.edit({ nickname: "FromA" });
    h.set({ status: "connecting", userId: null });
    h.set({ status: "ready", userId: "B" });
    await h.sync.onReady();
    await wait(60);
    expect(upsert.mock.calls.some((c) => (c[0] as { user_id: string }).user_id === "B" && (c[0] as { nickname: string }).nickname === "FromA")).toBe(false);
    expect(h.get().nickname).toBe("Server");
  });

  it("an edit made during the pull wins and is pushed", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const select = async (t: string) => {
      await gate;
      return (t === "profiles" ? [serverRow] : []) as never[];
    };
    const h = harness(fakePort({ select: select as never, upsertProfile: upsert }));
    const p = h.sync.onReady();
    h.edit({ nickname: "Mine" });
    release();
    await p;
    await wait(60);
    expect(h.get().nickname).toBe("Mine");
    expect(h.get().equippedFighter).toBe("elephant");
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]![0]).toMatchObject({ user_id: "A", nickname: "Mine" });
  });

  it("an edit made before ready survives the first sync", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    const h = harness(fakePort({ select: rowsFor([serverRow], ["fighter.monkey"]), upsertProfile: upsert }));
    h.set({ status: "connecting", userId: null });
    h.edit({ nickname: "Early" });
    await wait(40);
    expect(upsert).not.toHaveBeenCalled();
    h.set({ status: "ready", userId: "A" });
    await h.sync.onReady();
    await wait(60);
    expect(h.get().nickname).toBe("Early");
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]![0]).toMatchObject({ user_id: "A", nickname: "Early" });
  });

  it("first upload is sanitized against the server inventory", async () => {
    const upsert = vi.fn(async (_row: object) => {});
    const h = harness(fakePort({ select: rowsFor([]), upsertProfile: upsert }));
    h.edit({ equippedSkins: { elephant: "skin.nope" } });
    await h.sync.onReady();
    expect(upsert.mock.calls[0]![0]).toMatchObject({ equipped_skins: {} });
  });

  it("ITEM_NOT_OWNED on the first upload re-pulls instead of failing forever", async () => {
    let rows: unknown[] = [];
    const upsert = vi.fn(async (_row: object) => {
      rows = [serverRow];
      throw new Error("ITEM_NOT_OWNED");
    });
    const select = vi.fn(async (t: string) => (t === "profiles" ? rows : []) as never[]);
    const h = harness(fakePort({ select, upsertProfile: upsert }));
    await h.sync.onReady();
    expect(h.get().nickname).toBe("Server");
    await h.sync.onReady();
    expect(upsert).toHaveBeenCalledTimes(1);
  });
  it("refresh re-pulls the same account (e.g. after a guest merge)", async () => {
    let rows: never[] = [];
    const select = vi.fn(async (table: string) => (table === "profiles" ? rows : []) as never[]);
    const { sync, get } = await setup(fakePort({ select }));
    await sync.onReady();
    rows = [serverRow] as never[];
    await sync.onReady(); // already synced: no-op
    expect(get().nickname).not.toBe("Server");
    await sync.refresh();
    expect(get().nickname).toBe("Server");
  });

  it("refresh during an in-flight pull pulls again once it finishes", async () => {
    let release!: () => void;
    let calls = 0;
    const select = vi.fn(async (table: string) => {
      if (table !== "profiles") return [] as never[];
      calls++;
      if (calls === 1) {
        await new Promise<void>((r) => (release = r));
        return [] as never[];
      }
      return [serverRow] as never[];
    });
    const { sync, get } = await setup(fakePort({ select }));
    const first = sync.onReady();
    await flush();
    const again = sync.refresh();
    release();
    await first;
    await again;
    await flush();
    expect(calls).toBe(2);
    expect(get().nickname).toBe("Server");
  });
});
