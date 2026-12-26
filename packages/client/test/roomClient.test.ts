// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, MAX_ACCESS_TOKEN_LENGTH, Phase } from "@splash-sumo/shared";
import { TooManyRequestsError, checkRoom, connectRoom, createRoom, playerToken, serverUrl } from "../src/net/roomClient";

class FakeWS {
  static instances: FakeWS[] = [];
  static OPEN = 1;
  readyState = 0;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeWS.instances.push(this);
  }
  send(d: string) {
    this.sent.push(d);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  msg(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
}

const JOIN = { token: "tok", nickname: "Ann", character: "monkey" as const };

describe("serverUrl", () => {
  it("self on https origin", () => {
    expect(serverUrl("self", new URL("https://x.workers.dev/play"))).toEqual({ http: "https://x.workers.dev", ws: "wss://x.workers.dev" });
  });
  it("unset uses :8787 on the page host", () => {
    expect(serverUrl(undefined, new URL("http://localhost:5173/"))).toEqual({ http: "http://localhost:8787", ws: "ws://localhost:8787" });
  });
  it("explicit url", () => {
    expect(serverUrl("https://srv.example.com", new URL("http://localhost:5173/")).ws).toBe("wss://srv.example.com");
  });
});

describe("checkRoom / createRoom", () => {
  afterEach(() => vi.unstubAllGlobals());
  const fetchWith = (status: number, body: unknown) =>
    vi.stubGlobal("fetch", vi.fn(async () => ({ status, ok: status < 300, json: async () => body })));

  it("429 is reported apart from other failures", async () => {
    fetchWith(429, { error: "TOO_MANY_REQUESTS" });
    expect(await checkRoom("ABCD")).toBe("TOO_MANY");
    await expect(createRoom()).rejects.toBeInstanceOf(TooManyRequestsError);
    fetchWith(503, {});
    await expect(createRoom()).rejects.not.toBeInstanceOf(TooManyRequestsError);
  });

  it("maps 200/404/409 and network errors", async () => {
    fetchWith(200, { ok: true });
    expect(await checkRoom("ABCD")).toBe("ok");
    fetchWith(404, {});
    expect(await checkRoom("ABCD")).toBe("NOT_FOUND");
    fetchWith(409, { reason: "FULL" });
    expect(await checkRoom("ABCD")).toBe("FULL");
    fetchWith(409, { reason: "IN_PROGRESS" });
    expect(await checkRoom("ABCD")).toBe("IN_PROGRESS");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("net"); }));
    expect(await checkRoom("ABCD")).toBe("DOWN");
  });

  it("M4: a hung fetch times out after NET_HTTP_TIMEOUT_MS (checkRoom -> DOWN, createRoom rejects)", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_u: string, init: { signal: AbortSignal }) =>
            new Promise((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted")))),
        ),
      );
      const check = checkRoom("ABCD");
      const create = createRoom().catch((e: Error) => e.message);
      await vi.advanceTimersByTimeAsync(CONFIG.NET_HTTP_TIMEOUT_MS - 1);
      let settled = false;
      void check.then(() => (settled = true));
      await Promise.resolve();
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await check).toBe("DOWN");
      expect(await create).toBe("aborted");
    } finally {
      vi.useRealTimers();
    }
  });

  it("createRoom returns the code", async () => {
    fetchWith(200, { code: "WXYZ" });
    expect(await createRoom()).toBe("WXYZ");
  });
});

describe("playerToken", () => {
  it("reuses anonId and persists", () => {
    localStorage.clear();
    localStorage.setItem("splashsumo.anonId", "anon-1");
    expect(playerToken()).toBe("anon-1");
    expect(localStorage.getItem("splashsumo.playerToken")).toBe("anon-1");
  });
});

describe("connectRoom", () => {
  beforeEach(() => {
    FakeWS.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeWS);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends join on open, forwards messages", () => {
    const onMsg = vi.fn();
    const onState = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg, onState });
    const ws = FakeWS.instances[0]!;
    expect(ws.url).toContain("/rooms/ABCD/ws?v=");
    ws.open();
    expect(JSON.parse(ws.sent[0]!)).toEqual({ t: "join", localDate: expect.any(String), ...JOIN });
    ws.msg({ t: "welcome", you: "p1", code: "ABCD" });
    expect(onMsg).toHaveBeenCalledWith({ t: "welcome", you: "p1", code: "ABCD" });
    expect(onState).toHaveBeenLastCalledWith("open");
  });

  it("with an accessToken source: join carries a fresh token on each connect, omitted when null", async () => {
    const tokens = ["t1", null];
    const accessToken = vi.fn(async () => tokens.shift() ?? null);
    const onState = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState }, { accessToken });
    const a = FakeWS.instances[0]!;
    a.open();
    expect(a.sent).toEqual([]);
    expect(onState).not.toHaveBeenCalledWith("open");
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(a.sent[0]!)).toEqual({ t: "join", localDate: expect.any(String), ...JOIN, accessToken: "t1" });
    expect(onState).toHaveBeenLastCalledWith("open");
    a.drop();
    await vi.advanceTimersByTimeAsync(500);
    const b = FakeWS.instances[1]!;
    b.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(b.sent[0]!)).toEqual({ t: "join", localDate: expect.any(String), ...JOIN });
  });

  it("reports whether each join carried an access token", async () => {
    const tokens = ["t1", null];
    const onJoinSent = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState: vi.fn(), onJoinSent }, { accessToken: async () => tokens.shift() ?? null });
    FakeWS.instances[0]!.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(onJoinSent).toHaveBeenLastCalledWith(true);
    FakeWS.instances[0]!.drop();
    await vi.advanceTimersByTimeAsync(500);
    FakeWS.instances[1]!.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(onJoinSent).toHaveBeenLastCalledWith(false);
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState: vi.fn(), onJoinSent });
    FakeWS.instances[2]!.open();
    expect(onJoinSent).toHaveBeenLastCalledWith(false);
  });

  it("an access token longer than MAX_ACCESS_TOKEN_LENGTH is left out (joins unverified instead of being rejected)", async () => {
    const accessToken = vi.fn(async () => "x".repeat(MAX_ACCESS_TOKEN_LENGTH + 1));
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState: vi.fn() }, { accessToken });
    const a = FakeWS.instances[0]!;
    a.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(a.sent[0]!)).toEqual({ t: "join", localDate: expect.any(String), ...JOIN });
    const max = "y".repeat(MAX_ACCESS_TOKEN_LENGTH);
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState: vi.fn() }, { accessToken: async () => max });
    const b = FakeWS.instances[1]!;
    b.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(b.sent[0]!).accessToken).toBe(max);
  });

  it("does not send a join if the socket closed while the token was being fetched", async () => {
    let release!: (t: string) => void;
    const accessToken = () => new Promise<string>((r) => (release = r));
    const conn = connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState: vi.fn() }, { accessToken });
    const a = FakeWS.instances[0]!;
    a.open();
    conn.close();
    release("late");
    await vi.advanceTimersByTimeAsync(0);
    expect(a.sent).toEqual([]);
  });

  it("reconnects after 500 ms re-sending join with the same token", () => {
    const onState = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState });
    FakeWS.instances[0]!.open();
    FakeWS.instances[0]!.drop();
    expect(onState).toHaveBeenLastCalledWith("reconnecting");
    vi.advanceTimersByTime(499);
    expect(FakeWS.instances.length).toBe(1);
    vi.advanceTimersByTime(1);
    expect(FakeWS.instances.length).toBe(2);
    FakeWS.instances[1]!.open();
    expect(JSON.parse(FakeWS.instances[1]!.sent[0]!)).toEqual({ t: "join", localDate: expect.any(String), ...JOIN });
    expect(onState).toHaveBeenLastCalledWith("open");
  });

  const newest = () => FakeWS.instances[FakeWS.instances.length - 1]!;
  /** The line stays down for this long: every try fails. */
  const failFor = (ms: number) => {
    for (let t = 0; t < ms; t += 100) {
      vi.advanceTimersByTime(100);
      if (newest().readyState === 0) newest().drop();
    }
  };
  const look = (hidden: boolean) => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("keeps trying for 30 s to get back into a room, then gives up with 'lost'", () => {
    const onState = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState });
    newest().open();
    newest().drop();
    failFor(CONFIG.NET_REJOIN_TRY_MS - 1000);
    expect(onState).toHaveBeenLastCalledWith("reconnecting");
    failFor(5000);
    expect(onState).toHaveBeenLastCalledWith("lost");
    const n = FakeWS.instances.length;
    window.dispatchEvent(new Event("online"));
    vi.advanceTimersByTime(30000);
    expect(FakeWS.instances.length).toBe(n);
  });

  it("gives up on a room it never got into after 15 s", () => {
    const onState = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState });
    newest().drop();
    failFor(14_000);
    expect(onState).toHaveBeenLastCalledWith("reconnecting");
    failFor(5000);
    expect(onState).toHaveBeenLastCalledWith("lost");
  });

  it("does not give up while the page is in the background, and tries at once when the player is back", () => {
    const onState = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState });
    newest().open();
    look(true);
    newest().drop();
    failFor(120_000);
    expect(onState).not.toHaveBeenCalledWith("lost");
    const n = FakeWS.instances.length;
    look(false);
    expect(FakeWS.instances.length).toBe(n + 1);
    newest().open();
    expect(onState).toHaveBeenLastCalledWith("open");
    // looking away and back with a working connection opens nothing new
    look(true);
    look(false);
    vi.advanceTimersByTime(30_000);
    expect(FakeWS.instances.length).toBe(n + 1);
  });

  it("tries at once when the phone is back online, never twice at the same time", () => {
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState: vi.fn() });
    newest().open();
    newest().drop();
    failFor(8000); // the next try is up to 4 s away now
    const n = FakeWS.instances.length;
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    expect(FakeWS.instances.length).toBe(n + 1);
    newest().open();
    vi.advanceTimersByTime(30_000);
    expect(FakeWS.instances.length).toBe(n + 1);
  });

  it("a closed connection stays closed when the player comes back to the page", () => {
    const conn = connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState: vi.fn() });
    newest().open();
    newest().drop();
    conn.close();
    window.dispatchEvent(new Event("online"));
    look(false);
    vi.advanceTimersByTime(30_000);
    expect(FakeWS.instances.length).toBe(1);
  });

  it("M4: a socket that never opens is closed after NET_CONNECT_TIMEOUT_MS and goes through reconnect", () => {
    const onState = vi.fn();
    connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState });
    const ws = FakeWS.instances[0]!;
    vi.advanceTimersByTime(CONFIG.NET_CONNECT_TIMEOUT_MS - 1);
    expect(onState).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ws.readyState).toBe(3);
    expect(onState).toHaveBeenLastCalledWith("reconnecting");
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances.length).toBe(2);
    // an opened socket is not killed by the connect timer
    FakeWS.instances[1]!.open();
    vi.advanceTimersByTime(CONFIG.NET_CONNECT_TIMEOUT_MS * 2);
    expect(FakeWS.instances[1]!.readyState).toBe(1);
    expect(onState).toHaveBeenLastCalledWith("open");
  });

  const lobby = (phase: Phase) => ({ t: "lobby", phase, hostId: "p1", difficulty: "medium", members: [] });
  const joined = (phase: Phase) => {
    const onState = vi.fn();
    const c = connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState });
    newest().open();
    newest().msg({ t: "welcome", you: "p1", code: "ABCD" });
    newest().msg(lobby(phase));
    return { c, onState };
  };

  it("a line that goes silent in a match is given up after about 3 s, and the page connects again", () => {
    const { onState } = joined(Phase.PLAYING);
    for (let i = 0; i < 100; i++) {
      vi.advanceTimersByTime(50);
      newest().msg({ t: "snap" });
    }
    vi.advanceTimersByTime(CONFIG.NET_SILENT_MS - 100);
    expect(onState).toHaveBeenLastCalledWith("open");
    vi.advanceTimersByTime(700);
    expect(onState).toHaveBeenLastCalledWith("reconnecting");
    expect(FakeWS.instances[0]!.readyState).toBe(3);
    vi.advanceTimersByTime(500);
    expect(FakeWS.instances.length).toBe(2);
    FakeWS.instances[0]!.drop(); // the close event of the old line comes late
    newest().open();
    expect(onState).toHaveBeenLastCalledWith("open");
    vi.advanceTimersByTime(2000);
    expect(FakeWS.instances.length).toBe(2);
  });

  it.each([Phase.LOBBY, Phase.RESULTS])("in the room and on the results (%s) it watches only a server that sends beats", (phase) => {
    joined(phase);
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances.length).toBe(1);
    for (let i = 0; i < 20; i++) {
      newest().msg({ t: "beat" });
      vi.advanceTimersByTime(CONFIG.NET_BEAT_MS);
    }
    expect(FakeWS.instances.length).toBe(1);
    vi.advanceTimersByTime(CONFIG.NET_SILENT_MS + 1000);
    expect(FakeWS.instances.length).toBe(2);
  });

  it("the end of a match ends the watch of a server without beats", () => {
    joined(Phase.PLAYING);
    newest().msg(lobby(Phase.RESULTS));
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances.length).toBe(1);
  });

  it("a page that was hidden, asleep or busy counts again from zero", () => {
    joined(Phase.PLAYING);
    look(true);
    vi.advanceTimersByTime(20_000);
    look(false);
    vi.advanceTimersByTime(CONFIG.NET_SILENT_MS - 600);
    expect(FakeWS.instances.length).toBe(1);
    vi.setSystemTime(Date.now() + 60_000); // the timers stood still
    vi.advanceTimersByTime(CONFIG.NET_SILENT_MS - 600);
    expect(FakeWS.instances.length).toBe(1);
    vi.advanceTimersByTime(1700);
    expect(FakeWS.instances.length).toBe(2);
  });

  it("a room that was left is not watched any more", () => {
    const { c, onState } = joined(Phase.PLAYING);
    c.close();
    vi.advanceTimersByTime(60_000);
    expect(FakeWS.instances.length).toBe(1);
    expect(onState).toHaveBeenLastCalledWith("open");
  });

  it("does not reconnect after a terminal error or close()", () => {
    const onState = vi.fn();
    const c = connectRoom("ABCD", JOIN, { onMsg: vi.fn(), onState });
    FakeWS.instances[0]!.open();
    FakeWS.instances[0]!.msg({ t: "error", code: "KICKED" });
    FakeWS.instances[0]!.drop();
    vi.advanceTimersByTime(20000);
    expect(FakeWS.instances.length).toBe(1);
    expect(onState).not.toHaveBeenCalledWith("reconnecting");
    c.close();
  });
});
