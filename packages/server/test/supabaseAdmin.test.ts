import { describe, expect, it, vi } from "vitest";
import { createSupabaseAdmin } from "../src/supabaseAdmin.js";

describe("createSupabaseAdmin", () => {
  it("rpc posts to the rpc endpoint with service-key headers", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    const admin = createSupabaseAdmin({ url: "https://x.supabase.co/", serviceKey: "svc", fetch: f as unknown as typeof fetch });
    expect(await admin.rpc("merge_accounts", { a: 1 })).toEqual({ ok: 1 });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.supabase.co/rest/v1/rpc/merge_accounts");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ apikey: "svc", Authorization: "Bearer svc", "Content-Type": "application/json" });
    expect(init.body).toBe(JSON.stringify({ a: 1 }));
  });

  it("sends a new-style secret key on apikey only, never as a Bearer token", async () => {
    const f = vi.fn(async () => new Response("", { status: 200 }));
    const admin = createSupabaseAdmin({ url: "https://x.supabase.co", serviceKey: "sb_secret_abc", fetch: f as unknown as typeof fetch });
    await admin.rpc("keepalive", {});
    await admin.deleteUser("u1");
    expect(f).toHaveBeenCalledTimes(2);
    for (const [, init] of f.mock.calls as unknown as [string, RequestInit][]) {
      const headers = new Headers(init.headers);
      expect(headers.get("apikey")).toBe("sb_secret_abc");
      expect(headers.has("Authorization")).toBe(false);
    }
  });

  it("rpc throws on non-2xx", async () => {
    const f = vi.fn(async () => new Response("boom", { status: 500 }));
    const admin = createSupabaseAdmin({ url: "https://x.supabase.co", serviceKey: "svc", fetch: f as unknown as typeof fetch });
    await expect(admin.rpc("fn", {})).rejects.toThrow(/500/);
  });

  it("deleteUser sends DELETE, treats 404 as ok, throws on other errors", async () => {
    const f = vi.fn(async () => new Response("", { status: 404 }));
    const admin = createSupabaseAdmin({ url: "https://x.supabase.co", serviceKey: "svc", fetch: f as unknown as typeof fetch });
    await expect(admin.deleteUser("u1")).resolves.toBeUndefined();
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.supabase.co/auth/v1/admin/users/u1");
    expect(init.method).toBe("DELETE");
    const bad = createSupabaseAdmin({ url: "https://x.supabase.co", serviceKey: "svc", fetch: (async () => new Response("", { status: 500 })) as unknown as typeof fetch });
    await expect(bad.deleteUser("u1")).rejects.toThrow();
  });
});
