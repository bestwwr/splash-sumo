// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Phase, type ServerMsg, type StartMsg } from "@splash-sumo/shared";
import type { Progress } from "../src/account/progress";
import type { Account } from "../src/account/session";
import type { RoomHandlers } from "../src/net/roomClient";
import type { XpPanelInput } from "../src/ui/xpPanel";
import { fakePreview } from "./fakePreview";

const progress = vi.hoisted(() => ({ queue: [] as Array<Progress | null>, calls: 0 }));
vi.mock("../src/account/progress", () => ({
  fetchProgress: vi.fn(async () => {
    progress.calls++;
    return progress.queue.length > 1 ? progress.queue.shift()! : (progress.queue[0] ?? null);
  }),
  fetchDaily: vi.fn(async () => null),
}));
vi.mock("../src/game/xpPreview", async (orig) => {
  const real = await orig<typeof import("../src/game/xpPreview")>();
  const preview: XpPanelInput = {
    state: "preview",
    breakdown: { base: 50, multiplier: 1, shoveXp: 0, firstWinDoubled: false, total: 50 } as never,
    goalXp: 0, goalsCompleted: [], before: null, fighter: "monkey", draw: false, mode: "online", difficulty: "easy",
  };
  return { ...real, previewXp: () => preview };
});

const { createOnlineFlow } = await import("../src/game/onlinePlay");
const { loadProfile } = await import("../src/meta/profile");

const START = { t: "start", seed: 1, setups: [], countdownMs: 3000 } as unknown as StartMsg;
const LOBBY: ServerMsg = {
  t: "lobby", phase: Phase.LOBBY, hostId: "me", difficulty: "easy",
  members: [{ id: "me", nickname: "Ann", character: "monkey", connected: true }],
};
const prog = (total: number): Progress => ({ totalXp: total, fighters: { monkey: { totalXp: total, matches: 1 } } });

function setup() {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  document.body.appendChild(root);
  const handlers: RoomHandlers[] = [];
  const views: Array<{ xp(): XpPanelInput | undefined; onResult(r: unknown): void; afterResults(): void }> = [];
  const hud = { updateXp: vi.fn() };
  const account = {
    state: () => ({ status: "ready", userId: "u1", kind: "guest" }),
    port: () => null,
  } as unknown as Account;
  const flow = createOnlineFlow({
    root, gs: {} as never, controls: {} as never, hud: hud as never, preview: fakePreview(),
    getProfile: () => loadProfile(null, () => "Rando"), setProfile: () => {}, setIdle: () => {}, onHome: () => {},
    accessToken: async () => "tok",
    account,
    api: {
      connectRoom: (_c: string, _j: unknown, h: RoomHandlers) => (handlers.push(h), { send: () => {}, close: () => {} }),
      checkRoom: async () => "ok" as never,
      createRoom: async () => "ABCD",
      runMatchView: ((_g: unknown, _c: unknown, _h: unknown, _s: unknown, o: never) => (views.push(o), { stop: () => {} })) as never,
      makeSource: () => ({ resetInput: () => {}, onSnap: () => {} }) as never,
    },
  });
  return { flow, handlers, views, hud };
}

async function playMatch(t: ReturnType<typeof setup>, tokenSent: boolean) {
  t.flow.joinCode("ABCD");
  await vi.advanceTimersByTimeAsync(0);
  const h = t.handlers[0]!;
  h.onJoinSent?.(tokenSent);
  h.onState("open");
  h.onMsg({ t: "welcome", you: "me", code: "ABCD" });
  h.onMsg(LOBBY);
  h.onMsg(START);
  await vi.advanceTimersByTimeAsync(0); // primeXpCache
  const v = t.views[0]!;
  v.onResult({});
  v.afterResults();
  return v;
}

describe("online results XP card", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    progress.queue = [];
    progress.calls = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("is not shown when the join carried no access token (the server records nothing)", async () => {
    progress.queue = [prog(100)];
    const t = setup();
    const v = await playMatch(t, false);
    expect(v.xp()).toBeUndefined();
    const before = progress.calls;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(progress.calls).toBe(before);
    expect(t.hud.updateXp).not.toHaveBeenCalled();
  });

  it("refetches once more (~5 s) when the first look still shows no change", async () => {
    progress.queue = [prog(100), prog(100), prog(150)]; // prime, 2 s look (unchanged), 5 s look
    const t = setup();
    const v = await playMatch(t, true);
    expect(v.xp()?.state).toBe("preview");
    await vi.advanceTimersByTimeAsync(2000);
    expect(v.xp()?.state).toBe("saving");
    await vi.advanceTimersByTimeAsync(3000);
    expect(v.xp()?.state).toBe("saved");
    expect(t.hud.updateXp).toHaveBeenLastCalledWith(expect.objectContaining({ state: "saved" }));
    const calls = progress.calls;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(progress.calls).toBe(calls); // no further looks
  });
});
