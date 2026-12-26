// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Phase, type ClientMsg, type ServerMsg, type StartMsg } from "@splash-sumo/shared";
import { fakePreview } from "./fakePreview";
import { createOnlineFlow } from "../src/game/onlinePlay";
import { loadProfile } from "../src/meta/profile";
import { NO_ANALYTICS, type GameAnalytics } from "../src/analytics/analytics";
import { TooManyRequestsError, type RoomHandlers } from "../src/net/roomClient";

const START = { t: "start", seed: 1, setups: [], countdownMs: 3000 } as unknown as StartMsg;
const lobbyMsg = (phase: Phase): ServerMsg => ({
  t: "lobby",
  phase,
  hostId: "me",
  difficulty: "easy",
  members: [{ id: "me", nickname: "Ann", character: "monkey", connected: true }],
});

function setup(over: { check?: string; analytics?: GameAnalytics } = {}) {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  document.body.appendChild(root);
  let profile = loadProfile(null, () => "Rando");
  const sent: ClientMsg[] = [];
  const conns: Array<{ handlers: RoomHandlers; close: ReturnType<typeof vi.fn>; code: string }> = [];
  const sources: Array<{ resetInput: ReturnType<typeof vi.fn>; onSnap: ReturnType<typeof vi.fn>; send: (m: ClientMsg) => void }> = [];
  const views: Array<{ stop: ReturnType<typeof vi.fn>; actions: Array<{ id: string; onClick(): void }> }> = [];
  const onHome = vi.fn();
  let resolveCreate: (c: string) => void = () => {};
  const api = {
    connectRoom: vi.fn((code: string, _j: unknown, handlers: RoomHandlers) => {
      const close = vi.fn();
      conns.push({ handlers, close, code });
      return { send: (m: ClientMsg) => void sent.push(m), close };
    }),
    createRoom: vi.fn(() => new Promise<string>((r) => (resolveCreate = r))),
    checkRoom: vi.fn(async () => (over.check ?? "ok") as never),
    runMatchView: vi.fn((_g: unknown, _c: unknown, _h: unknown, _s: unknown, o: { actions: Array<{ id: string; onClick(): void }> }) => {
      const v = { stop: vi.fn(), actions: o.actions };
      views.push(v);
      return v;
    }),
    makeSource: vi.fn((_s: StartMsg, _id: string, send: (m: ClientMsg) => void) => {
      const src = { resetInput: vi.fn(), onSnap: vi.fn(), send };
      sources.push(src);
      return src as never;
    }),
  };
  const flow = createOnlineFlow({
    root,
    gs: {} as never,
    controls: {} as never,
    hud: {} as never,
    preview: fakePreview(),
    getProfile: () => profile,
    setProfile: (p) => (profile = p),
    setIdle: vi.fn(),
    onHome,
    analytics: over.analytics,
    api: api as never,
  });
  const el = (s: string) => root.querySelector<HTMLElement>(s)!;
  const hidden = (s: string) => el(s).classList.contains("hidden");
  const typeJoin = (c: string) => {
    const i = el(".friends-code") as HTMLInputElement;
    i.value = c;
    i.dispatchEvent(new Event("input", { bubbles: true }));
    el(".friends-join").click();
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { root, flow, api, conns, sources, views, sent, onHome, el, hidden, typeJoin, tick, resolveCreate: (c: string) => resolveCreate(c) };
}

async function toLobby(t: ReturnType<typeof setup>) {
  t.flow.openFriends();
  t.typeJoin("ABCD");
  await t.tick();
  const h = t.conns[0]!.handlers;
  h.onMsg({ t: "welcome", you: "me", code: "ABCD" });
  h.onMsg(lobbyMsg(Phase.LOBBY));
  return h;
}

describe("online flow", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("lobby -> start -> results -> lobby -> second start uses exactly one new source", async () => {
    const t = setup();
    const h = await toLobby(t);
    expect(t.hidden(".lobby-screen")).toBe(false);
    h.onMsg(START);
    expect(t.sources.length).toBe(1);
    expect(t.hidden(".lobby-screen")).toBe(true);
    t.views[0]!.actions.find((a) => a.id === "again")!.onClick();
    expect(t.sent).toContainEqual({ t: "again" });
    h.onMsg(lobbyMsg(Phase.LOBBY));
    expect(t.views[0]!.stop).toHaveBeenCalledTimes(1);
    expect(t.hidden(".lobby-screen")).toBe(false);
    h.onMsg(START);
    expect(t.sources.length).toBe(2);
    expect(t.views.length).toBe(2);
    // old source is no longer fed
    h.onMsg({ t: "snap" } as never);
    expect(t.sources[0]!.onSnap).not.toHaveBeenCalled();
    expect(t.sources[1]!.onSnap).toHaveBeenCalledTimes(1);
  });

  it.each(["connected again", "lost", "Leave"])("Reconnecting stays on the screen until: %s", async (end) => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      const t = setup();
      t.flow.openFriends();
      t.typeJoin("ABCD");
      await vi.advanceTimersByTimeAsync(0);
      const h = t.conns[0]!.handlers;
      h.onMsg({ t: "welcome", you: "me", code: "ABCD" });
      h.onMsg(lobbyMsg(Phase.LOBBY));
      const texts = () => [...t.root.querySelectorAll(".toast")].map((e) => e.textContent);
      h.onState("reconnecting");
      h.onState("reconnecting");
      vi.advanceTimersByTime(10_000);
      expect(texts()).toEqual(["Reconnecting…"]);
      if (end === "Leave") t.el(".lobby-leave").click();
      else h.onState(end === "lost" ? "lost" : "open");
      expect(texts()).toEqual(end === "lost" ? ["Connection lost"] : []);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejoin start mid-match rebuilds the source; reconnect calls resetInput", async () => {
    const t = setup();
    const h = await toLobby(t);
    h.onMsg(START);
    h.onState("reconnecting");
    h.onState("open");
    expect(t.sources[0]!.resetInput).toHaveBeenCalledTimes(1);
    h.onMsg(START);
    expect(t.views[0]!.stop).toHaveBeenCalledTimes(1);
    expect(t.sources.length).toBe(2);
  });

  it("leave from results sends leave once, stops the view once, goes home", async () => {
    const t = setup();
    const h = await toLobby(t);
    h.onMsg(START);
    t.views[0]!.actions.find((a) => a.id === "leave")!.onClick();
    expect(t.sent.filter((m) => m.t === "leave").length).toBe(1);
    expect(t.views[0]!.stop).toHaveBeenCalledTimes(1);
    expect(t.conns[0]!.close).toHaveBeenCalled();
    expect(t.onHome).toHaveBeenCalledTimes(1);
  });

  it("terminal error mid-match tears down and goes home", async () => {
    const t = setup();
    const h = await toLobby(t);
    h.onMsg(START);
    h.onMsg({ t: "error", code: "KICKED" });
    expect(t.views[0]!.stop).toHaveBeenCalled();
    expect(t.onHome).toHaveBeenCalledTimes(1);
    expect(t.conns[0]!.close).toHaveBeenCalled();
  });

  it("IN_PROGRESS check still connects; server IN_PROGRESS error says that a match is running", async () => {
    const t = setup({ check: "IN_PROGRESS" });
    t.flow.openFriends();
    t.typeJoin("ABCD");
    await t.tick();
    expect(t.conns.length).toBe(1);
    t.conns[0]!.handlers.onMsg({ t: "error", code: "IN_PROGRESS" });
    expect(t.el(".friends-msg").textContent).toContain("A match is running in this room");
    expect(t.hidden(".friends-screen")).toBe(false);
  });

  it.each([
    ["FULL", "This room is full: 4 players"],
    ["IN_PROGRESS", "A match is running in this room"],
    ["NOT_FOUND", "No open room has this code"],
  ] as const)("a link into a room that says %s: a text of its own, and the code is filled in to try again", async (code, text) => {
    const early = setup({ check: code });
    early.flow.joinCode("ABCD");
    await early.tick();
    const late = setup(); // the look-up said ok, the room said no a moment later
    late.flow.joinCode("ABCD");
    await late.tick();
    late.conns[0]!.handlers.onMsg({ t: "error", code });
    for (const t of code === "IN_PROGRESS" ? [late] : [early, late]) {
      expect(t.el(".friends-msg").textContent).toContain(text);
      expect((t.el(".friends-code") as HTMLInputElement).value).toBe("ABCD");
      expect((t.el(".friends-join") as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it("a room that closes while its player is away says so, and leaves no code to try", async () => {
    const t = setup();
    const h = await toLobby(t);
    h.onMsg({ t: "error", code: "NOT_FOUND" });
    expect(t.el(".friends-msg").textContent).toContain("Your room is closed now");
    expect((t.el(".friends-code") as HTMLInputElement).value).toBe("");
  });

  it("over the request limit: create and join say to wait and stay usable", async () => {
    const t = setup({ check: "TOO_MANY" });
    t.api.createRoom.mockRejectedValueOnce(new TooManyRequestsError());
    t.flow.openFriends();
    t.el(".friends-create").click();
    await t.tick();
    expect(t.root.textContent).toContain("wait a minute");
    t.flow.openFriends();
    expect(t.root.textContent).not.toContain("wait a minute");
    t.typeJoin("ABCD");
    await t.tick();
    expect(t.root.textContent).toContain("wait a minute");
    expect(t.api.connectRoom).not.toHaveBeenCalled();
  });

  it("Back during an in-flight create does not connect or show lobby", async () => {
    const t = setup();
    t.flow.openFriends();
    t.el(".friends-create").click();
    t.el(".friends-back").click();
    t.resolveCreate("WXYZ");
    await t.tick();
    expect(t.conns.length).toBe(0);
    expect(t.hidden(".lobby-screen")).toBe(true);
    expect(t.onHome).toHaveBeenCalledTimes(1);
  });

  it("Back during an in-flight join does not connect", async () => {
    const t = setup();
    t.flow.openFriends();
    t.typeJoin("ABCD");
    t.el(".friends-back").click();
    await t.tick();
    expect(t.conns.length).toBe(0);
  });

  it("I2: a lobby with phase RESULTS and no match view shows the lobby with a finishing note, then goes normal", async () => {
    const t = setup();
    t.flow.openFriends();
    t.typeJoin("ABCD");
    await t.tick();
    const h = t.conns[0]!.handlers;
    h.onMsg({ t: "welcome", you: "me", code: "ABCD" });
    h.onMsg(lobbyMsg(Phase.RESULTS));
    expect(t.hidden(".lobby-screen")).toBe(false);
    expect(t.hidden(".friends-screen")).toBe(true);
    expect(t.el(".lobby-note").textContent).toBe("Match finishing…");
    expect(t.hidden(".lobby-host")).toBe(true);
    expect(t.sources.length).toBe(0);
    h.onMsg(lobbyMsg(Phase.LOBBY));
    expect(t.hidden(".lobby-screen")).toBe(false);
    expect(t.el(".lobby-note").textContent).toBe("");
    expect(t.hidden(".lobby-host")).toBe(false);
  });

  it("I2: a RESULTS lobby while a match view runs does not disturb it", async () => {
    const t = setup();
    const h = await toLobby(t);
    h.onMsg(START);
    h.onMsg(lobbyMsg(Phase.RESULTS));
    expect(t.views[0]!.stop).not.toHaveBeenCalled();
    expect(t.hidden(".lobby-screen")).toBe(true);
  });
});

describe("the way back into a room", () => {
  beforeEach(() => sessionStorage.clear());
  /** The page is loaded again: a new flow, the same browser tab. */
  const reloaded = async (over: Parameters<typeof setup>[0] = {}) => {
    const h = await toLobby(setup());
    h.onMsg(START);
    return setup(over);
  };

  it("nothing is offered before the player was in a room, and nobody is pulled in by themselves", async () => {
    const t = setup();
    expect(t.flow.canGoBack()).toBe(false);
    t.flow.openFriends();
    t.typeJoin("ABCD");
    await t.tick();
    expect(t.flow.canGoBack()).toBe(false); // the server has not let them in yet
    const again = await reloaded();
    await again.flow.checkWayBack();
    expect(again.flow.canGoBack()).toBe(true);
    expect(again.api.connectRoom).not.toHaveBeenCalled();
  });

  it("one tap leads back into the running match or the room, and is not counted as a new join", async () => {
    const analytics = { ...NO_ANALYTICS, roomJoined: vi.fn(), joinFailed: vi.fn() };
    const t = await reloaded({ analytics });
    t.flow.goBack();
    expect(t.el(".friends-msg").textContent).toBe("Going back to your room…");
    expect(t.conns[0]!.code).toBe("ABCD");
    expect(t.api.checkRoom).not.toHaveBeenCalled(); // a full room still lets its own players in
    const h = t.conns[0]!.handlers;
    h.onMsg({ t: "welcome", you: "me", code: "ABCD" });
    h.onMsg(START);
    expect([t.views.length, t.hidden(".friends-screen")]).toEqual([1, true]);
    h.onMsg(lobbyMsg(Phase.LOBBY));
    expect(t.hidden(".lobby-screen")).toBe(false);
    expect(analytics.roomJoined).not.toHaveBeenCalled();
    expect(t.flow.canGoBack()).toBe(true);
  });

  it.each([
    ["NOT_FOUND", "Your room is closed now", false],
    ["FULL", "Your room is full right now", true],
    ["IN_PROGRESS", "A match is running in your room. Try again when it ends", true],
  ] as const)("no way back (%s): says why, on Home", async (code, text, stillOffered) => {
    const t = await reloaded();
    t.flow.goBack();
    t.conns[0]!.handlers.onMsg({ t: "error", code });
    expect(t.onHome).toHaveBeenCalledTimes(1);
    expect(t.hidden(".friends-screen")).toBe(true);
    expect(t.el(".toast").textContent).toBe(text);
    expect(t.flow.canGoBack()).toBe(stillOffered);
  });

  it("goes away after Leave, when removed, when playing in another tab, and when the room is closed", async () => {
    const t = setup();
    await toLobby(t);
    t.el(".lobby-leave").click();
    expect(t.flow.canGoBack()).toBe(false);
    for (const code of ["KICKED", "REPLACED", "NOT_FOUND"] as const) {
      const h = await toLobby(setup());
      expect(t.flow.canGoBack()).toBe(true);
      h.onMsg({ t: "error", code });
      expect(t.flow.canGoBack()).toBe(false);
    }
    const closed = await reloaded({ check: "NOT_FOUND" });
    await closed.flow.checkWayBack();
    expect(closed.flow.canGoBack()).toBe(false);
  });

  it("stays when the server can't be asked, or the connection was lost", async () => {
    const t = await reloaded({ check: "DOWN" });
    await t.flow.checkWayBack();
    expect(t.flow.canGoBack()).toBe(true);
    t.flow.goBack();
    t.conns[0]!.handlers.onState("lost");
    expect(t.onHome).toHaveBeenCalledTimes(1);
    expect(t.flow.canGoBack()).toBe(true);
  });

  it("Back stops going back; typing the code of our own full room asks the server", async () => {
    const t = await reloaded({ check: "FULL" });
    t.flow.goBack();
    t.el(".friends-back").click();
    expect([t.onHome.mock.calls.length, t.conns[0]!.close.mock.calls.length, t.flow.canGoBack()]).toEqual([1, 1, true]);
    t.flow.openFriends();
    t.typeJoin("ABCD");
    await t.tick();
    expect(t.conns.length).toBe(2);
    t.conns[1]!.handlers.onMsg({ t: "error", code: "FULL" });
    expect(t.el(".friends-msg").textContent).toContain("This room is full");
  });
});

describe("online analytics", () => {
  const MATCH = {
    t: "start", seed: 7, countdownMs: 3000,
    setups: [
      { id: "me", nickname: "Ann", character: "turtle", isBot: false },
      { id: "p2", nickname: "Bob", character: "monkey", isBot: false },
      { id: "bot1", nickname: "Zed", character: "monkey", isBot: true },
    ],
  } as unknown as StartMsg;
  const RESULT = { winnerId: "bot1" } as never;
  const PERF = {} as never;
  const spies = () => ({
    ...NO_ANALYTICS, roomCreated: vi.fn(), roomJoined: vi.fn(), joinFailed: vi.fn(), rematchClicked: vi.fn(), matchStart: vi.fn(), matchEnd: vi.fn(),
  });

  it("follows an invite: joined once (also after a reconnect), played, ended, rematch", async () => {
    const analytics = spies();
    const t = setup({ analytics });
    t.flow.joinCode("ABCD");
    await t.tick();
    const h = t.conns[0]!.handlers;
    h.onMsg({ t: "welcome", you: "me", code: "ABCD" });
    h.onMsg({ t: "welcome", you: "me", code: "ABCD" });
    expect(analytics.roomJoined.mock.calls).toEqual([["link"]]);
    h.onMsg(lobbyMsg(Phase.LOBBY));
    h.onMsg(MATCH);
    const info = analytics.matchStart.mock.calls[0]![0];
    expect(info).toMatchObject({ mode: "online", seed: 7, character: "turtle", difficulty: "easy", humans: 2, bots: 1, viaInvite: true });
    const opts = t.api.runMatchView.mock.calls[0]![4] as unknown as { onResult(r: never, p: never): void };
    opts.onResult(RESULT, PERF);
    expect(analytics.matchEnd).toHaveBeenCalledWith(info, "me", RESULT, true, PERF);
    t.views[0]!.actions.find((a) => a.id === "again")!.onClick();
    expect(analytics.rematchClicked).toHaveBeenCalledWith("online");
    h.onMsg({ ...MATCH, seed: 8 });
    expect(analytics.matchStart.mock.calls[1]![0].series).toBe(info.series);
  });

  it("tells typed codes and own rooms apart from invites", async () => {
    const analytics = spies();
    const t = setup({ analytics });
    const h = await toLobby(t);
    expect(analytics.roomJoined).toHaveBeenLastCalledWith("code");
    h.onMsg(MATCH);
    expect(analytics.matchStart.mock.calls[0]![0].viaInvite).toBe(false);

    const own = spies();
    const t2 = setup({ analytics: own });
    t2.flow.openFriends();
    t2.el(".friends-create").click();
    t2.resolveCreate("WXYZ");
    await t2.tick();
    t2.conns[0]!.handlers.onMsg({ t: "welcome", you: "me", code: "WXYZ" });
    expect(own.roomCreated).toHaveBeenCalledTimes(1);
    expect(own.roomJoined.mock.calls).toEqual([["create"]]);
  });

  it("records why an invite failed", async () => {
    const analytics = spies();
    const t = setup({ analytics, check: "NOT_FOUND" });
    t.flow.joinCode("ABCD");
    await t.tick();
    expect(analytics.joinFailed.mock.calls).toEqual([["link", "not_found"]]);

    const late = spies();
    const t2 = setup({ analytics: late });
    t2.flow.joinCode("ABCD");
    await t2.tick();
    t2.conns[0]!.handlers.onMsg({ t: "error", code: "FULL" });
    expect(late.joinFailed.mock.calls).toEqual([["link", "full"]]);

    const busy = spies();
    const t3 = setup({ analytics: busy, check: "TOO_MANY" });
    t3.flow.joinCode("ABCD");
    await t3.tick();
    expect(busy.joinFailed.mock.calls).toEqual([["link", "too_many"]]);
  });
});
