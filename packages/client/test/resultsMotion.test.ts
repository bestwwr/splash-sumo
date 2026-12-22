// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeMatchXp, type MatchResult, type Player } from "@splash-sumo/shared";
import { createHud } from "../src/ui/hud";
import type { XpPanelInput } from "../src/ui/xpPanel";

const input = (o: Partial<XpPanelInput> = {}): XpPanelInput => ({
  state: "preview",
  breakdown: computeMatchXp({ mode: "solo", difficulty: "medium", humans: 1, place: 1, draw: false, shovesDealt: 2, connectedAtEnd: true, firstWinAvailable: false }),
  goalXp: 0,
  goalsCompleted: [],
  before: { playerXp: 0, fighterXp: 0 },
  fighter: "monkey",
  draw: false,
  mode: "solo",
  difficulty: "medium",
  ...o,
});
const players = [{ id: "a", slot: 0, nickname: "Ann" }] as unknown as Player[];
const result = { winnerId: "a", draw: false, durationMs: 1000, placements: [{ playerId: "a", place: 1, cause: 0, byId: null }] } as unknown as MatchResult;

function show(xp?: XpPanelInput) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const hud = createHud(root);
  const again = vi.fn();
  hud.showResults(result, players, "a", [{ id: "again", label: "Play again", onClick: again }, { id: "home", label: "Home", onClick: vi.fn() }], "sub", xp);
  const $ = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
  return { hud, again, $, results: $(".results"), cta: $<HTMLButtonElement>(".cta"), total: () => $(".xp-total").textContent };
}

describe("results motion", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame"] }));
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("counts XP up from zero, fills the bar, then turns it into Play again", () => {
    const t = show(input());
    expect(t.total()).toBe("+0");
    expect(t.cta.classList.contains("has-bar")).toBe(true);
    vi.advanceTimersByTime(1400);
    const mid = Number(t.total());
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(70);
    vi.advanceTimersByTime(2000);
    expect(t.total()).toBe("+70");
    expect(t.results.classList.contains("done")).toBe(true);
    expect(document.activeElement).toBe(t.cta);
    t.cta.click();
    expect(t.again).toHaveBeenCalledTimes(1);
  });

  it("a tap while it plays skips to the end instead of starting a match", () => {
    const t = show(input());
    t.cta.click(); // still mashing from the match
    expect(t.results.classList.contains("done")).toBe(false);
    vi.advanceTimersByTime(600);
    t.cta.click();
    expect(t.results.classList.contains("done")).toBe(true);
    expect(t.total()).toBe("+70");
    expect(t.again).not.toHaveBeenCalled();
    t.cta.click();
    expect(t.again).toHaveBeenCalledTimes(1);
  });

  it("a key skips too, and a held key never does", () => {
    const t = show(input());
    vi.advanceTimersByTime(600);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: " ", repeat: true }));
    expect(t.results.classList.contains("done")).toBe(false);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(t.results.classList.contains("done")).toBe(true);
  });

  it("a server correction mid-count does not restart the count", () => {
    const t = show(input());
    vi.advanceTimersByTime(1500);
    const before = Number(t.total());
    t.hud.updateXp(input({ state: "saved", goalXp: 40 }));
    expect(Number(t.total())).toBeGreaterThanOrEqual(before);
    vi.advanceTimersByTime(2500);
    expect(t.total()).toBe("+110");
  });

  it("without XP the button still arrives, sooner", () => {
    const t = show();
    expect(t.cta.classList.contains("has-bar")).toBe(false);
    vi.advanceTimersByTime(900);
    expect(t.results.classList.contains("done")).toBe(true);
  });

  it("shows the end state at once when the player prefers reduced motion", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const t = show(input());
    vi.unstubAllGlobals();
    expect(t.results.classList.contains("done")).toBe(true);
    expect(t.total()).toBe("+70");
  });

  it("stops listening for keys once the results are hidden", () => {
    const t = show(input());
    t.hud.hideResults();
    const e = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
  });
});
