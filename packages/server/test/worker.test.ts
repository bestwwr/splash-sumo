import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { CONFIG, PROTOCOL_VERSION, type ServerMsg } from "@splash-sumo/shared";

// `exports.default` is the Worker's default export (typed loosely by the plugin).
const worker = (exports as unknown as { default: { fetch(r: Request): Promise<Response> } }).default;
const fetchW = (path: string, init?: RequestInit) => worker.fetch(new Request(`http://example.com${path}`, init));

const LIVE_SITE = "https://bestwwr.github.io";

async function createRoom(): Promise<string> {
  const res = await fetchW("/rooms", { method: "POST" });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { code: string };
  expect(body.code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
  return body.code;
}

async function openWs(code: string, v: number) {
  const res = await fetchW(`/rooms/${code}/ws?v=${v}`, { headers: { Upgrade: "websocket", Origin: LIVE_SITE } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  ws.accept();
  const msgs: ServerMsg[] = [];
  const waiters: Array<() => void> = [];
  ws.addEventListener("message", (e: MessageEvent) => {
    msgs.push(JSON.parse(e.data as string) as ServerMsg);
    waiters.splice(0).forEach((w) => w());
  });
  const waitFor = async (pred: (m: ServerMsg) => boolean, ms = 4000): Promise<ServerMsg> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const hit = msgs.find(pred);
      if (hit) return hit;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error(`timeout; got ${msgs.map((m) => m.t).join(",")}`);
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, left);
      });
    }
  };
  return { ws, msgs, waitFor };
}

const join = { t: "join", token: "tok-1", nickname: "Host", character: "elephant" };

describe("worker", () => {
  it("GET /health", async () => {
    const res = await fetchW("/health");
    expect(await res.json()).toEqual({ ok: true });
  });

  it("creates a room and finds it; unknown room is 404", async () => {
    const code = await createRoom();
    const res = await fetchW(`/rooms/${code}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect((await fetchW("/rooms/ZZZZ")).status).toBe(404);
  });

  it("a malformed room link is 404, for lookups and connections", async () => {
    for (const path of ["/rooms/%", "/rooms/%E0%A4%A", "/rooms/%/ws"]) {
      const res = await fetchW(path);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "NOT_FOUND" });
    }
  });

  it("CORS: reflects allowed origins, handles preflight, omits others", async () => {
    const ok = await fetchW("/health", { headers: { Origin: "https://bestwwr.github.io" } });
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("https://bestwwr.github.io");
    const pre = await fetchW("/rooms", { method: "OPTIONS", headers: { Origin: LIVE_SITE } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBe(LIVE_SITE);
    // the deployed settings never allow local pages (only `pnpm dev` does)
    for (const origin of ["https://evil.example", "http://localhost:5173", "http://192.168.1.5:5173"]) {
      const bad = await fetchW("/health", { headers: { Origin: origin } });
      expect(bad.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });

  it("CORS preflight for account endpoints: headers for allowed origins only", async () => {
    const pre = await fetchW("/account/merge", { method: "OPTIONS", headers: { Origin: LIVE_SITE } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBe(LIVE_SITE);
    expect(pre.headers.get("Access-Control-Allow-Methods")).toBe("GET, POST, OPTIONS");
    expect(pre.headers.get("Access-Control-Allow-Headers")).toBe("Authorization, Content-Type");
    expect(pre.headers.get("Access-Control-Max-Age")).toBe("600");
    const bad = await fetchW("/account/merge", { method: "OPTIONS", headers: { Origin: "https://evil.example" } });
    expect(bad.status).toBe(204);
    expect(bad.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(bad.headers.get("Access-Control-Allow-Methods")).toBeNull();
  });

  it("account endpoints: 405 for non-POST, 503 ACCOUNTS_OFF without Supabase env", async () => {
    expect((await fetchW("/account/delete")).status).toBe(405);
    const res = await fetchW("/account/merge", { method: "POST", body: "{}" });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "ACCOUNTS_OFF" });
  });

  it("websocket join -> welcome then lobby", async () => {
    const code = await createRoom();
    const { ws, msgs, waitFor } = await openWs(code, PROTOCOL_VERSION);
    ws.send(JSON.stringify(join));
    await waitFor((m) => m.t === "lobby");
    expect(msgs.map((m) => m.t).slice(0, 2)).toEqual(["welcome", "lobby"]);
    ws.close();
  });

  it("a room connection from another site, or without an Origin, is refused", async () => {
    const code = await createRoom();
    for (const headers of [{ Upgrade: "websocket", Origin: "https://evil.example" }, { Upgrade: "websocket" }] as HeadersInit[]) {
      const res = await fetchW(`/rooms/${code}/ws?v=${PROTOCOL_VERSION}`, { headers });
      expect(res.status).toBe(403);
      expect(res.webSocket ?? null).toBeNull();
    }
  });

  it("wrong protocol version -> error UPDATE_REQUIRED", async () => {
    const code = await createRoom();
    const { waitFor } = await openWs(code, 999);
    expect(await waitFor((m) => m.t === "error")).toEqual({ t: "error", code: "UPDATE_REQUIRED" });
  });

  it("host start -> start then snaps", async () => {
    const code = await createRoom();
    const { ws, msgs, waitFor } = await openWs(code, PROTOCOL_VERSION);
    ws.send(JSON.stringify(join));
    await waitFor((m) => m.t === "lobby");
    ws.send(JSON.stringify({ t: "start" }));
    await waitFor((m) => m.t === "snap");
    const kinds = msgs.map((m) => m.t);
    expect(kinds.indexOf("start")).toBeGreaterThan(-1);
    expect(kinds.indexOf("start")).toBeLessThan(kinds.indexOf("snap"));
    ws.close();
  });

  it("idle lobby keeps state across messages >= 1 s apart", async () => {
    const code = await createRoom();
    const { ws, msgs, waitFor } = await openWs(code, PROTOCOL_VERSION);
    ws.send(JSON.stringify(join));
    await waitFor((m) => m.t === "lobby");
    await new Promise((r) => setTimeout(r, 1200));
    ws.send(JSON.stringify({ t: "diff", difficulty: "hard" }));
    await waitFor((m) => m.t === "lobby" && m.difficulty === "hard");
    expect(msgs.some((m) => m.t === "error")).toBe(false);
    ws.close();
  });

  it("a room sends beats to its players outside a match, and none in it", async () => {
    const { ws, msgs, waitFor } = await openWs(await createRoom(), PROTOCOL_VERSION);
    ws.send(JSON.stringify(join));
    await waitFor((m) => m.t === "beat");
    ws.send(JSON.stringify({ t: "start" }));
    await waitFor((m) => m.t === "snap");
    const beats = () => msgs.filter((m) => m.t === "beat").length;
    const before = beats();
    await new Promise((r) => setTimeout(r, CONFIG.NET_BEAT_MS * 1.5));
    expect(beats()).toBe(before);
    ws.close();
  });

  it("an empty room keeps waking up while it waits for a dropped player", async () => {
    const rooms = (env as unknown as { ROOMS: DurableObjectNamespace }).ROOMS;
    const code = await createRoom();
    const room = rooms.get(rooms.idFromName(code));
    const { ws, waitFor } = await openWs(code, PROTOCOL_VERSION);
    ws.send(JSON.stringify(join));
    await waitFor((m) => m.t === "lobby");
    expect(await runDurableObjectAlarm(room)).toBe(false); // somebody is here
    ws.close();
    await vi.waitFor(async () => expect(await runDurableObjectAlarm(room)).toBe(true));
    expect(await runDurableObjectAlarm(room)).toBe(true); // it set the next one
    expect((await fetchW(`/rooms/${code}`)).status).toBe(200);
    const back = await openWs(code, PROTOCOL_VERSION);
    back.ws.send(JSON.stringify(join));
    await back.waitFor((m) => m.t === "lobby");
    await runDurableObjectAlarm(room);
    expect(await runDurableObjectAlarm(room)).toBe(false); // the player is back: no more alarms
    back.ws.close();
  });

  it("M2: oversize message closes that conn with BAD_MESSAGE", async () => {
    const code = await createRoom();
    const { ws, waitFor } = await openWs(code, PROTOCOL_VERSION);
    ws.send(JSON.stringify(join));
    await waitFor((m) => m.t === "lobby");
    ws.send(JSON.stringify({ t: "in", pad: "x".repeat(2000) }));
    expect(await waitFor((m) => m.t === "error")).toEqual({ t: "error", code: "BAD_MESSAGE" });
  });

  it("a room keeps a bounded number of unjoined connections and its player stays connected", async () => {
    const code = await createRoom();
    const host = await openWs(code, PROTOCOL_VERSION);
    host.ws.send(JSON.stringify(join));
    await host.waitFor((m) => m.t === "lobby");
    const first = await openWs(code, PROTOCOL_VERSION);
    for (let i = 0; i < CONFIG.NET_MAX_UNJOINED_CONNS; i++) await openWs(code, PROTOCOL_VERSION);
    expect(await first.waitFor((m) => m.t === "error")).toEqual({ t: "error", code: "BAD_MESSAGE" });
    host.ws.send(JSON.stringify({ t: "diff", difficulty: "hard" }));
    await host.waitFor((m) => m.t === "lobby" && m.difficulty === "hard");
    host.ws.close();
  });

  it("room messages reach every player but not a connection that has not joined or has left", async () => {
    const code = await createRoom();
    const [host, friend, visitor] = [await openWs(code, PROTOCOL_VERSION), await openWs(code, PROTOCOL_VERSION), await openWs(code, PROTOCOL_VERSION)];
    host.ws.send(JSON.stringify(join));
    await host.waitFor((m) => m.t === "lobby");
    friend.ws.send(JSON.stringify({ ...join, token: "tok-2" }));
    await friend.waitFor((m) => m.t === "lobby" && m.members.length === 2);
    await host.waitFor((m) => m.t === "lobby" && m.members.length === 2);
    host.ws.send(JSON.stringify({ t: "start" }));
    await Promise.all([host, friend].map((c) => c.waitFor((m) => m.t === "snap")));
    friend.ws.send(JSON.stringify({ t: "leave" }));
    await host.waitFor((m) => m.t === "lobby" && m.members.some((x) => !x.connected));
    const seen = friend.msgs.length;
    await new Promise((r) => setTimeout(r, 200)); // about four more snapshots for the host
    expect(friend.msgs.length).toBe(seen);
    expect(visitor.msgs).toEqual([]);
    for (const c of [host, friend, visitor]) c.ws.close();
  });

  it("request limits: one address gets 429 after many requests, others are not affected", async () => {
    const from = (ip: string, path: string, init: RequestInit = {}) =>
      fetchW(path, { ...init, headers: { "CF-Connecting-IP": ip, Origin: "https://bestwwr.github.io" } });
    const busy = async (path: string, init: RequestInit, max: number) => {
      // twice the limit: the minute may roll over in between
      for (let i = 0; i <= max * 2; i++) {
        const res = await from("203.0.113.7", path, init);
        if (res.status === 429) return { sent: i, res };
      }
      throw new Error("never limited");
    };
    const account = await busy("/account/merge", { method: "POST" }, 60);
    expect(account.sent).toBeGreaterThanOrEqual(60);
    expect(account.res.headers.get("Access-Control-Allow-Origin")).toBe("https://bestwwr.github.io"); // the game can read it
    const look = await busy("/rooms/ZZZZ", {}, 300);
    expect(look.sent).toBeGreaterThanOrEqual(300);
    // other addresses, and other kinds of request from the same address, still work
    expect((await from("203.0.113.8", "/rooms/ZZZZ")).status).toBe(404);
    expect((await from("203.0.113.7", "/rooms", { method: "POST" })).status).toBe(200);
  }, 30_000); // several hundred requests: a slow machine needs more than the usual 5 s
});
