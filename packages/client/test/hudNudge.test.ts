// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { EliminationCause, type MatchResult, type Player } from "@splash-sumo/shared";
import { createHud } from "../src/ui/hud";

const players = [{ id: "a", nickname: "Ann", slot: 0 }] as unknown as Player[];
const result = { winnerId: "a", draw: false, durationMs: 1000, placements: [{ playerId: "a", place: 1, cause: EliminationCause.NONE }] } as unknown as MatchResult;

function make() {
  const root = document.createElement("div");
  const hud = createHud(root);
  return { root, hud };
}

describe("results nudge slot", () => {
  it("does nothing while the results screen is hidden", () => {
    const t = make();
    t.hud.showNudge("Log in", vi.fn());
    expect(t.root.querySelector(".nudge")).toBeNull();
  });

  it("shows the text; the Log in button opens Profile and removes it; the X just dismisses", () => {
    const t = make();
    t.hud.showResults(result, players, "a", [], "sub");
    const open = vi.fn();
    t.hud.showNudge("Log in to keep your progress on other devices.", open);
    expect(t.root.querySelector(".nudge")!.textContent).toContain("Log in to keep your progress on other devices.");
    t.root.querySelector<HTMLButtonElement>(".nudge-open")!.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(t.root.querySelector(".nudge")).toBeNull();

    t.hud.showNudge("again", open);
    t.root.querySelector<HTMLButtonElement>(".nudge-x")!.click();
    expect(open).toHaveBeenCalledTimes(1);
    expect(t.root.querySelector(".nudge")).toBeNull();
  });

  it("is removed when results are hidden", () => {
    const t = make();
    t.hud.showResults(result, players, "a", [], "sub");
    t.hud.showNudge("x", vi.fn());
    t.hud.hideResults();
    expect(t.root.querySelector(".results")!.classList.contains("has-nudge")).toBe(false);
  });
});
