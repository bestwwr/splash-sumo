import { describe, expect, it, vi } from "vitest";
import { handleDelete, handleMerge, type AccountDeps } from "../src/account";
import type { VerifiedUser } from "../src/auth/jwt";

const users: Record<string, VerifiedUser> = {
  target: { userId: "u-target", isAnonymous: false, provider: "google" },
  guest: { userId: "u-guest", isAnonymous: true, provider: "anonymous" },
  guest2: { userId: "u-target", isAnonymous: true, provider: "anonymous" },
  real2: { userId: "u-other", isAnonymous: false, provider: "apple" },
  guest3: { userId: "u-guest3", isAnonymous: true, provider: "anonymous" },
};

function setup(over: Partial<AccountDeps> = {}) {
  const calls: string[] = [];
  const rpc = vi.fn(async (fn: string) => {
    calls.push(`rpc:${fn}`);
    return "merged";
  });
  const deleteUser = vi.fn(async (id: string) => {
    calls.push(`delete:${id}`);
  });
  const deps: AccountDeps = {
    verify: async (t) => users[t] ?? null,
    admin: { rpc, deleteUser } as unknown as AccountDeps["admin"],
    ...over,
  };
  return { deps, rpc, deleteUser, calls };
}

function req(path: string, token: string | null, body: unknown, headerName = "Authorization") {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token !== null) headers[headerName] = `Bearer ${token}`;
  return new Request(`https://w.example${path}`, {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("handleMerge", () => {
  it("merges then deletes the guest, in that order", async () => {
    const { deps, rpc, calls } = setup();
    const res = await handleMerge(req("/account/merge", "target", { guestAccessToken: "guest" }), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: "merged" });
    expect(rpc).toHaveBeenCalledWith("merge_guest_into", { p_guest: "u-guest", p_target: "u-target" });
    expect(calls).toEqual(["rpc:merge_guest_into", "delete:u-guest"]);
  });

  it("accepts a lowercase bearer prefix and returns 'already'", async () => {
    const { deps } = setup({ admin: { rpc: async () => "already", deleteUser: async () => {} } as unknown as AccountDeps["admin"] });
    const r = new Request("https://w.example/account/merge", {
      method: "POST",
      headers: { authorization: "bearer target" },
      body: JSON.stringify({ guestAccessToken: "guest" }),
    });
    const res = await handleMerge(r, deps);
    expect(await res.json()).toEqual({ result: "already" });
  });

  it("401 on a missing or invalid target token, or invalid guest token", async () => {
    const { deps, rpc } = setup();
    expect((await handleMerge(req("/account/merge", null, { guestAccessToken: "guest" }), deps)).status).toBe(401);
    expect((await handleMerge(req("/account/merge", "bogus", { guestAccessToken: "guest" }), deps)).status).toBe(401);
    expect((await handleMerge(req("/account/merge", "target", { guestAccessToken: "bogus" }), deps)).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("400 NOT_A_GUEST when the guest token is not anonymous", async () => {
    const { deps, rpc } = setup();
    const res = await handleMerge(req("/account/merge", "target", { guestAccessToken: "real2" }), deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "NOT_A_GUEST" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("400 TARGET_IS_GUEST when the target token is itself an anonymous guest", async () => {
    const { deps, rpc, deleteUser } = setup();
    const res = await handleMerge(req("/account/merge", "guest3", { guestAccessToken: "guest" }), deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "TARGET_IS_GUEST" });
    expect(rpc).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("400 SAME_USER when both tokens are the same user", async () => {
    const { deps, rpc } = setup();
    const res = await handleMerge(req("/account/merge", "target", { guestAccessToken: "guest2" }), deps);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "SAME_USER" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("400 BAD_REQUEST on malformed body or missing guest token", async () => {
    const { deps } = setup();
    expect((await handleMerge(req("/account/merge", "target", "{nope"), deps)).status).toBe(400);
    expect((await handleMerge(req("/account/merge", "target", {}), deps)).status).toBe(400);
    expect((await handleMerge(req("/account/merge", "target", { guestAccessToken: 5 }), deps)).status).toBe(400);
  });

  it("413 on an oversized body", async () => {
    const { deps } = setup();
    const res = await handleMerge(req("/account/merge", "target", { guestAccessToken: "x".repeat(20_000) }), deps);
    expect(res.status).toBe(413);
  });

  it("502 and no deleteUser when the rpc fails", async () => {
    const { deps, deleteUser } = setup({
      admin: { rpc: async () => { throw new Error("boom"); }, deleteUser: vi.fn() } as unknown as AccountDeps["admin"],
    });
    const res = await handleMerge(req("/account/merge", "target", { guestAccessToken: "guest" }), deps);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "MERGE_FAILED" });
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("still 200 when deleteUser fails after a successful merge", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deps } = setup({
      admin: { rpc: async () => "merged", deleteUser: async () => { throw new Error("nope"); } } as unknown as AccountDeps["admin"],
    });
    const res = await handleMerge(req("/account/merge", "target", { guestAccessToken: "guest" }), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ result: "merged" });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("handleDelete", () => {
  it("deletes the user (logged-in or guest)", async () => {
    const { deps, deleteUser } = setup();
    for (const [tok, id] of [["target", "u-target"], ["guest", "u-guest"]] as const) {
      const res = await handleDelete(req("/account/delete", tok, {}), deps);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(deleteUser).toHaveBeenLastCalledWith(id);
    }
  });

  it("401 without a valid token; no body needed", async () => {
    const { deps, deleteUser } = setup();
    expect((await handleDelete(req("/account/delete", null, {}), deps)).status).toBe(401);
    expect((await handleDelete(req("/account/delete", "bogus", {}), deps)).status).toBe(401);
    expect(deleteUser).not.toHaveBeenCalled();
    const empty = new Request("https://w.example/account/delete", { method: "POST", headers: { Authorization: "Bearer target" } });
    expect((await handleDelete(empty, deps)).status).toBe(200);
  });

  it("deletes first, then passes appleRefreshToken to revokeApple via waitUntil", async () => {
    const calls: string[] = [];
    const revokeApple = vi.fn(async () => void calls.push("revoke"));
    const waited: Promise<unknown>[] = [];
    const { deps } = setup({ revokeApple, waitUntil: (p) => void waited.push(p) });
    deps.admin = { rpc: vi.fn(), deleteUser: async () => void calls.push("delete") } as unknown as AccountDeps["admin"];
    expect((await handleDelete(req("/account/delete", "target", { appleRefreshToken: "rt" }), deps)).status).toBe(200);
    expect(revokeApple).toHaveBeenCalledWith("rt");
    expect(waited).toHaveLength(1);
    await Promise.all(waited);
    expect(calls).toEqual(["delete", "revoke"]);
  });

  it("responds and deletes even when Apple hangs forever", async () => {
    const revokeApple = vi.fn(() => new Promise<void>(() => {}));
    const { deps, deleteUser } = setup({ revokeApple, waitUntil: () => {} });
    const res = await Promise.race([
      handleDelete(req("/account/delete", "target", { appleRefreshToken: "rt" }), deps),
      new Promise<null>((r) => setTimeout(() => r(null), 500)),
    ]);
    expect(res?.status).toBe(200);
    expect(deleteUser).toHaveBeenCalled();
    expect(revokeApple).toHaveBeenCalledWith("rt");
  });

  it("does not revoke when the delete failed", async () => {
    const revokeApple = vi.fn(async () => {});
    const { deps } = setup({ revokeApple, admin: { rpc: vi.fn(), deleteUser: async () => { throw new Error("x"); } } as unknown as AccountDeps["admin"] });
    expect((await handleDelete(req("/account/delete", "target", { appleRefreshToken: "rt" }), deps)).status).toBe(502);
    expect(revokeApple).not.toHaveBeenCalled();
  });

  it("a failing revokeApple does not block deletion", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const waited: Promise<unknown>[] = [];
    const { deps, deleteUser } = setup({ revokeApple: async () => { throw new Error("x"); }, waitUntil: (p) => void waited.push(p) });
    const res = await handleDelete(req("/account/delete", "target", { appleRefreshToken: "rt" }), deps);
    await Promise.all(waited);
    expect(res.status).toBe(200);
    expect(deleteUser).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("502 when deleteUser fails; 400 on malformed body", async () => {
    const { deps } = setup({ admin: { rpc: vi.fn(), deleteUser: async () => { throw new Error("x"); } } as unknown as AccountDeps["admin"] });
    expect((await handleDelete(req("/account/delete", "target", {}), deps)).status).toBe(502);
    const ok = setup().deps;
    expect((await handleDelete(req("/account/delete", "target", "{bad"), ok)).status).toBe(400);
  });
});
