import { describe, expect, it, vi } from "vitest";
import { clientKey, overLimit } from "../src/requestLimits";
import type { Env } from "../src/worker";

const request = (ip?: string) => new Request("http://x/rooms", { headers: ip ? { "CF-Connecting-IP": ip } : {} });
const limiter = (success: boolean) => ({ limit: vi.fn(async (_o: { key: string }) => ({ success })) });
const envWith = (over: Partial<Env>) => over as Env;

describe("request limits", () => {
  it("keys IPv4 by address and IPv6 by its /64", () => {
    expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
    expect(clientKey("2001:0DB8:0:12:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:0:12");
    expect(clientKey("2001:db8:0:12::1")).toBe("2001:db8:0:12");
    expect(clientKey("2001:db8::1")).toBe("2001:db8:0:0");
    expect(clientKey("2001:db8::12:1:2:3:4")).toBe("2001:db8:0:12");
    expect(clientKey("::1")).toBe("0:0:0:0");
  });

  it("answers 429 with Retry-After when over the limit; counts each kind of request separately", async () => {
    const [writes, rooms] = [limiter(false), limiter(true)];
    const env = envWith({ LIMIT_WRITES: writes, LIMIT_ROOMS: rooms });
    const res = await overLimit(request("203.0.113.7"), env, "create");
    expect(res!.status).toBe(429);
    expect(res!.headers.get("Retry-After")).toBe("60");
    expect(await res!.json()).toEqual({ error: "TOO_MANY_REQUESTS" });
    expect(await overLimit(request("203.0.113.7"), env, "look")).toBeNull();
    expect(await overLimit(request("203.0.113.7"), env, "ws")).toBeNull();
    expect(writes.limit.mock.calls).toEqual([[{ key: "create:203.0.113.7" }]]);
    expect(rooms.limit.mock.calls).toEqual([[{ key: "look:203.0.113.7" }], [{ key: "ws:203.0.113.7" }]]);
  });

  it("lets requests pass without a binding, without an address, or when the counter fails", async () => {
    expect(await overLimit(request("203.0.113.7"), envWith({}), "create")).toBeNull();
    expect(await overLimit(request(), envWith({ LIMIT_WRITES: limiter(false) }), "create")).toBeNull();
    const broken = { limit: async () => Promise.reject(new Error("down")) };
    expect(await overLimit(request("203.0.113.7"), envWith({ LIMIT_WRITES: broken }), "account")).toBeNull();
  });
});
