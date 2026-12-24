// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Phase, type LobbyMember } from "@splash-sumo/shared";
import { fakePreview } from "./fakePreview";
import { createLobbyScreen } from "../src/ui/screens/lobby";

const members: LobbyMember[] = [
  { id: "a", nickname: "Ann", character: "monkey", connected: true },
  { id: "b", nickname: "Bo", character: "turtle", connected: false },
];
const lobby = (hostId: string) => ({ t: "lobby" as const, phase: Phase.LOBBY, hostId, difficulty: "easy" as const, members });

function make() {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const deps = { send: vi.fn(), onLeave: vi.fn(), onPick: vi.fn(), preview: fakePreview() };
  const screen = createLobbyScreen(root, deps);
  screen.show();
  return { root, deps, screen };
}

describe("lobby screen", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("renders 4 slots: 2 members + 2 Bot; code shown", () => {
    const t = make();
    t.screen.update(lobby("a"), "a", "ABCD");
    const slots = t.root.querySelectorAll(".lobby-slot");
    expect(slots.length).toBe(4);
    expect(slots[0]!.textContent).toContain("Ann");
    expect(slots[0]!.textContent).toContain("Host");
    expect(slots[1]!.classList.contains("dim")).toBe(true);
    expect(slots[2]!.textContent).toContain("Bot");
    expect(slots[3]!.textContent).toContain("Bot");
    expect(t.root.querySelector(".lobby-code")!.textContent).toBe("ABCD");
  });

  it("host sees Start + difficulty; guest does not; Medium sends diff", () => {
    const t = make();
    t.screen.update(lobby("b"), "a", "ABCD");
    expect(t.root.querySelector(".lobby-host")!.classList.contains("hidden")).toBe(true);
    t.screen.update(lobby("a"), "a", "ABCD");
    expect(t.root.querySelector(".lobby-host")!.classList.contains("hidden")).toBe(false);
    t.root.querySelector<HTMLButtonElement>('[data-diff="medium"]')!.click();
    expect(t.deps.send).toHaveBeenCalledWith({ t: "diff", difficulty: "medium" });
    t.root.querySelector<HTMLButtonElement>(".lobby-start")!.click();
    expect(t.deps.send).toHaveBeenCalledWith({ t: "start" });
  });

  it("picker sends pick; leave calls onLeave", () => {
    const t = make();
    t.screen.update(lobby("a"), "a", "ABCD");
    t.root.querySelector<HTMLButtonElement>('[data-fighter="elephant"]')!.click();
    expect(t.deps.send).toHaveBeenCalledWith({ t: "pick", character: "elephant" });
    expect(t.deps.onPick).toHaveBeenCalledWith("elephant");
    t.root.querySelector<HTMLButtonElement>(".lobby-leave")!.click();
    expect(t.deps.onLeave).toHaveBeenCalled();
  });

  it("every button has a look of its own, not the browser's light grey under light text", () => {
    const t = make();
    for (const b of t.root.querySelectorAll(".btn")) expect(b.matches(".primary, .ghost"), b.textContent!).toBe(true);
  });
});

describe("the selection move in the lobby", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const room = (mine: LobbyMember["character"], theirs: LobbyMember["character"] = "turtle", phase = Phase.LOBBY) => ({
    ...lobby("a"),
    phase,
    members: [{ ...members[0]!, character: mine }, { ...members[1]!, character: theirs }],
  });
  function inLobby() {
    const t = make();
    t.screen.update(room("monkey"), "a", "ABCD");
    const slots = () => [...t.root.querySelectorAll<HTMLElement>(".lobby-slot")];
    return {
      ...t,
      preview: t.deps.preview,
      update: (l: ReturnType<typeof room>) => t.screen.update(l, "a", "ABCD"),
      tap: (id: string) => t.root.querySelector<HTMLButtonElement>(`[data-fighter="${id}"]`)!.click(),
      slots,
      face: (i: number) => slots()[i]!.querySelector("img")!.getAttribute("src"),
      selected: () => t.root.querySelector<HTMLElement>(".lobby-fighter.selected")!.dataset.fighter,
    };
  }

  it("sends the pick, selects it and starts the move on the player's own portrait at once", () => {
    const t = inLobby();
    const before = t.face(0);
    t.tap("elephant");
    expect(t.deps.send).toHaveBeenCalledWith({ t: "pick", character: "elephant" });
    expect(t.selected()).toBe("elephant");
    expect(t.face(0)).not.toBe(before);
    expect(t.preview.show.mock.calls).toEqual([["elephant", true]]);
    expect(t.slots()[0]!.contains(t.preview.canvas)).toBe(true);
    expect(t.slots()[1]!.contains(t.preview.canvas)).toBe(false);
  });

  it("does not start for the first room update, another player's pick or a rejoin", () => {
    const t = inLobby();
    t.update(room("monkey", "elephant"));
    t.update(room("monkey", "elephant"));
    expect(t.preview.show).not.toHaveBeenCalled();
    expect(t.root.contains(t.preview.canvas)).toBe(false);
  });

  it("keeps the move running, without a restart, through updates and a late answer", () => {
    const t = inLobby();
    t.tap("elephant");
    t.update(room("monkey", "elephant")); // someone else's change, sent before our pick arrived
    expect(t.selected()).toBe("elephant");
    vi.advanceTimersByTime(1500);
    t.update(room("elephant", "elephant"));
    vi.advanceTimersByTime(5000);
    expect(t.preview.show).toHaveBeenCalledTimes(1);
    expect(t.preview.hide).not.toHaveBeenCalled();
    expect(t.slots()[0]!.contains(t.preview.canvas)).toBe(true);
  });

  it("a newer pick replaces the move, and older answers do not bring the old one back", () => {
    const t = inLobby();
    t.tap("elephant");
    t.tap("turtle");
    t.update(room("elephant"));
    expect(t.selected()).toBe("turtle");
    t.update(room("turtle"));
    expect(t.preview.show.mock.calls).toEqual([["elephant", true], ["turtle", true]]);
    expect(t.preview.hide).not.toHaveBeenCalled();
  });

  it("tapping the chosen fighter ends the move and does not start it again", () => {
    const t = inLobby();
    t.tap("monkey");
    expect(t.preview.stop).not.toHaveBeenCalled();
    t.tap("elephant");
    t.tap("elephant");
    expect(t.preview.stop).toHaveBeenCalledTimes(1);
    expect(t.preview.show).toHaveBeenCalledTimes(1);
  });

  it("goes back to the confirmed fighter when the room does not take the pick", () => {
    const t = inLobby();
    const before = t.face(0);
    t.tap("elephant");
    t.update(room("monkey"));
    vi.advanceTimersByTime(2000);
    expect(t.selected()).toBe("monkey");
    expect(t.face(0)).toBe(before);
    expect(t.preview.hide).toHaveBeenCalledTimes(1);
    expect(t.root.contains(t.preview.canvas)).toBe(false);
  });

  it("stops when the match starts or the player leaves, and does not come back by itself", () => {
    const t = inLobby();
    t.tap("elephant");
    t.screen.tick(1);
    expect(t.preview.tick).toHaveBeenCalledTimes(1);
    t.screen.hide();
    expect(t.preview.hide).toHaveBeenCalledTimes(1);
    t.screen.tick(2);
    expect(t.preview.tick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    t.screen.show();
    t.update(room("elephant"));
    expect(t.preview.show).toHaveBeenCalledTimes(1);
  });

  it("plays nothing while the last match is still finishing: the room takes no picks then", () => {
    const t = inLobby();
    t.update(room("monkey", "turtle", Phase.RESULTS));
    t.tap("elephant");
    expect(t.selected()).toBe("monkey");
    expect(t.preview.show).not.toHaveBeenCalled();
  });
});
