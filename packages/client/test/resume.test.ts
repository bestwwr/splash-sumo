// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { SessionInfo, SupabasePort } from "../src/account/port";
import type { Account, AccountState } from "../src/account/session";
import { resumeWhenSettled, runResumeSequence, type ResumeSequenceDeps } from "../src/account/resume";

const NOW = 1_800_000_000_000;
const API = "https://api.example";
const MERGE = "splashsumo.pendingMerge";
const DELETE = "splashsumo.pendingDelete";
const PROFILE = "splashsumo.profile.v1";
const OLD_PROFILE = JSON.stringify({ version: 1, nickname: "Ben", equippedFighter: "turtle", difficulty: "hard", arena: "volcano", owned: ["fighter.elephant", "fighter.monkey", "fighter.turtle"], equippedSkins: {} });

const apple: SessionInfo = {
  userId: "u1", isAnonymous: false, provider: "apple", providers: ["apple"], accessToken: "utok", refreshToken: "uref", providerRefreshToken: "apple-rt",
};
const guest: SessionInfo = { userId: "g2", isAnonymous: true, provider: "anonymous", accessToken: "g2tok", refreshToken: "g2ref" };

function memStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

/** A fake account backed by a fake port; restartAsGuest swaps in a fresh guest like the real one. */
function world(opts: { status?: AccountState["status"]; session?: SessionInfo } = {}) {
  let session = opts.session ?? apple;
  let st: AccountState =
    opts.status && opts.status !== "ready"
      ? { status: opts.status, userId: null, kind: null }
      : { status: "ready", userId: session.userId, kind: session.isAnonymous ? "guest" : "apple" };
  const listeners = new Set<(s: AccountState) => void>();
  const port: SupabasePort = {
    getSession: vi.fn(async () => session),
    signInAnonymously: vi.fn(async () => guest),
    linkIdentity: vi.fn(async () => {}),
    signInWithOAuth: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    guestAccessToken: vi.fn(async () => ({ accessToken: "gtok-fresh", refreshToken: "gref-rotated" })),
    rpc: async () => undefined as never,
    select: async () => [],
    upsertProfile: async () => {},
  };
  const account: Account = {
    start() {},
    state: () => st,
    onChange: (cb) => (listeners.add(cb), () => void listeners.delete(cb)),
    accessToken: async () => (st.status === "ready" ? session.accessToken : null),
    port: () => (st.status === "ready" ? port : null),
    restartAsGuest: vi.fn(async () => {
      session = guest;
      st = { status: "ready", userId: guest.userId, kind: "guest" };
    }),
  };
  const setState = (s: AccountState) => {
    st = s;
    listeners.forEach((l) => l(s));
  };
  return { account, port, setState };
}

function deps(account: Account, url: string, storage: ReturnType<typeof memStorage> | null, fetchImpl?: (u: string, init: RequestInit) => Promise<Response>) {
  const replaced: string[] = [];
  const fetchFn = vi.fn(fetchImpl ?? (async () => new Response("{}", { status: 200 })));
  const d = {
    account,
    storage,
    url: new URL(url),
    replaceUrl: (u: string) => void replaced.push(u),
    fetch: fetchFn as unknown as typeof fetch,
    serverHttp: API,
    now: () => NOW,
    setProfile: vi.fn(),
    onMerged: vi.fn(),
    onOutcome: vi.fn(),
  } satisfies ResumeSequenceDeps;
  return { d, replaced, fetchFn };
}
const urlsCalled = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => c[0] as string);

describe("runResumeSequence (boot after a provider return)", () => {
  it("(a) Apple delete return: resumeLogin has nothing to do, the account is deleted, the URL is cleaned", async () => {
    const { account } = world();
    const storage = memStorage({ [DELETE]: JSON.stringify({ userId: "u1", at: NOW - 60_000 }), [PROFILE]: OLD_PROFILE });
    const { d, replaced, fetchFn } = deps(account, "https://x.test/game/?profile=1&delete=1&code=x&state=s", storage);
    expect(await runResumeSequence(d)).toBe("deleted");
    expect(urlsCalled(fetchFn)).toEqual([`${API}/account/delete`]);
    const init = fetchFn.mock.calls[0]![1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ appleRefreshToken: "apple-rt" });
    expect(account.restartAsGuest).toHaveBeenCalledTimes(1);
    expect(storage.map.has(DELETE)).toBe(false);
    expect(JSON.parse(storage.map.get(PROFILE)!).nickname).not.toBe("Ben");
    expect(replaced.at(-1)).toBe("/game/?profile=1");
    expect(replaced.some((u) => u.includes("code="))).toBe(false);
    expect(d.onOutcome).toHaveBeenCalledWith("deleted");
    expect(d.onMerged).not.toHaveBeenCalled();
  });

  it("(b) delete return with an error: Deletion cancelled, nothing deleted", async () => {
    const { account } = world();
    const storage = memStorage({ [DELETE]: JSON.stringify({ userId: "u1", at: NOW - 60_000 }), [PROFILE]: OLD_PROFILE });
    const { d, replaced, fetchFn } = deps(account, "https://x.test/game/?profile=1&delete=1#error=access_denied&error_description=x", storage);
    expect(await runResumeSequence(d)).toBe("deleteCancelled");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(account.restartAsGuest).not.toHaveBeenCalled();
    expect(storage.map.get(PROFILE)).toBe(OLD_PROFILE);
    expect(storage.map.has(DELETE)).toBe(false);
    expect(replaced.at(-1)).toBe("/game/?profile=1");
    expect(d.onOutcome).toHaveBeenCalledWith("deleteCancelled");
  });

  it("(b') a replayed delete URL without a confirmed pendingDelete deletes nothing", async () => {
    const { account } = world();
    const { d, fetchFn } = deps(account, "https://x.test/game/?profile=1&delete=1&code=x", memStorage());
    expect(await runResumeSequence(d)).toBe("none");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("(c) merge return: the guest is merged, then the sync refresh callback runs", async () => {
    const google: SessionInfo = { userId: "u1", isAnonymous: false, provider: "google", accessToken: "utok", refreshToken: "uref" };
    const { account, port } = world({ session: google });
    const storage = memStorage({ [MERGE]: JSON.stringify({ guestId: "g1", refreshToken: "gref-saved", provider: "google", at: NOW - 60_000 }) });
    const order: string[] = [];
    const { d, replaced, fetchFn } = deps(account, "https://x.test/game/?profile=1&code=x", storage, async () => {
      order.push("merge");
      return new Response(JSON.stringify({ result: "merged" }), { status: 200 });
    });
    d.onMerged.mockImplementation(() => void order.push("refresh"));
    d.onOutcome.mockImplementation(() => void order.push("outcome"));
    expect(await runResumeSequence(d)).toBe("merged");
    expect(port.guestAccessToken).toHaveBeenCalledWith("gref-saved");
    expect(urlsCalled(fetchFn)).toEqual([`${API}/account/merge`]);
    expect(order).toEqual(["merge", "refresh", "outcome"]);
    expect(d.onMerged).toHaveBeenCalledWith({ guestId: "g1", targetId: "u1" });
    expect(storage.map.has(MERGE)).toBe(false);
    expect(replaced).toEqual(["/game/?profile=1"]);
  });

  it("(d) offline account: only cleans up (URL and pendingDelete), nothing called", async () => {
    const { account, port } = world({ status: "offline" });
    const storage = memStorage({ [DELETE]: JSON.stringify({ userId: "u1", at: NOW - 60_000 }), [MERGE]: JSON.stringify({ guestId: "g1", refreshToken: "r", provider: "google", at: NOW }) });
    const { d, replaced, fetchFn } = deps(account, "https://x.test/game/?profile=1&delete=1&code=x", storage);
    expect(await runResumeSequence(d)).toBe("none");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(port.getSession).not.toHaveBeenCalled();
    expect(storage.map.has(DELETE)).toBe(false);
    expect(storage.map.has(MERGE)).toBe(true); // kept for a later boot
    expect(replaced.at(-1)).toBe("/game/?profile=1");
    expect(d.onOutcome).not.toHaveBeenCalled();
  });

  it("(d') no storage: cleanup only, even when ready", async () => {
    const { account } = world();
    const { d, replaced, fetchFn } = deps(account, "https://x.test/?code=x", null);
    expect(await runResumeSequence(d)).toBe("none");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(replaced).toEqual(["/"]);
  });
});

describe("resumeWhenSettled", () => {
  it("waits out 'connecting', then runs exactly once", async () => {
    const w = world({ status: "connecting" });
    const { d, fetchFn } = deps(w.account, "https://x.test/?profile=1&code=x", memStorage());
    resumeWhenSettled(d);
    await Promise.resolve();
    expect(d.onOutcome).not.toHaveBeenCalled();
    w.setState({ status: "ready", userId: "u1", kind: "apple" });
    w.setState({ status: "ready", userId: "u1", kind: "apple" });
    await vi.waitFor(() => expect(d.onOutcome).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(d.onOutcome).toHaveBeenCalledTimes(1);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
