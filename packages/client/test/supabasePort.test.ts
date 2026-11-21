import { describe, expect, it } from "vitest";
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
