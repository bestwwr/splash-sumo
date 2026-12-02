import { describe, expect, it, vi } from "vitest";
import { recordOnlineMatch, runKeepAlive } from "../src/stats";
import type { SupabaseAdmin } from "../src/supabaseAdmin";

const row = {
  user_id: "u1", fighter: "elephant" as const, place: 1, players: 4,
  cause: "survived" as const, shoves_dealt: 0, duration_ms: 1000, draw: false, humans: 1, difficulty: "medium" as const, local_date: null, connected_at_end: true,
};

describe("runKeepAlive", () => {
  it("posts the keepalive rpc when Supabase is configured", async () => {
    const f = vi.fn(async () => new Response("null", { status: 200 }));
    await runKeepAlive({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_KEY: "k" }, f as unknown as typeof fetch);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.supabase.co/rest/v1/rpc/keepalive");
    expect(init.body).toBe("{}");
  });
  it("does nothing when unset or half-set", async () => {
    const f = vi.fn();
    await runKeepAlive({}, f as unknown as typeof fetch);
    await runKeepAlive({ SUPABASE_URL: "https://x.supabase.co" }, f as unknown as typeof fetch);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("recordOnlineMatch", () => {
  it("calls record_online_match with p_match_key and p_rows", async () => {
    const rpc = vi.fn(async () => null);
    await recordOnlineMatch({ rpc } as unknown as SupabaseAdmin, { matchKey: "online:ABCD:5", rows: [row] }, async () => {});
    expect(rpc).toHaveBeenCalledWith("record_online_match", { p_match_key: "online:ABCD:5", p_rows: [row] });
  });
  it("retries up to 3 times, then gives up quietly", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const rpc = vi.fn(async () => { throw new Error("boom"); });
    const sleep = vi.fn(async () => {});
    await recordOnlineMatch({ rpc } as unknown as SupabaseAdmin, { matchKey: "k", rows: [row] }, sleep);
    expect(rpc).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1000);
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });
  it("stops retrying after a success and skips empty row sets", async () => {
    const rpc = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(null);
    await recordOnlineMatch({ rpc } as unknown as SupabaseAdmin, { matchKey: "k", rows: [row] }, async () => {});
    expect(rpc).toHaveBeenCalledTimes(2);
    const rpc2 = vi.fn();
    await recordOnlineMatch({ rpc: rpc2 } as unknown as SupabaseAdmin, { matchKey: "k", rows: [] }, async () => {});
    expect(rpc2).not.toHaveBeenCalled();
  });
});
