// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { computeMatchXp, type XpBreakdown } from "@splash-sumo/shared";
import { renderXpPanel, type XpPanelInput } from "../src/ui/xpPanel";
import { createHud } from "../src/ui/hud";

const bd = (o: Partial<Parameters<typeof computeMatchXp>[0]> = {}): XpBreakdown =>
  computeMatchXp({ mode: "solo", difficulty: "medium", humans: 1, place: 1, draw: false, shovesDealt: 2, connectedAtEnd: true, firstWinAvailable: false, ...o });

const input = (o: Partial<XpPanelInput> = {}): XpPanelInput => ({
  state: "preview",
  breakdown: bd(),
  goalXp: 0,
  goalsCompleted: [],
  before: { playerXp: 0, fighterXp: 0 },
  fighter: "elephant",
  draw: false,
  mode: "solo",
  difficulty: "medium",
  ...o,
});

function render(i: XpPanelInput) {
  const el = document.createElement("div");
  renderXpPanel(el, i);
  return el;
}

describe("renderXpPanel", () => {
  it("player bar is uncapped past level 30 (hero still caps)", () => {
    const t = render(input({ before: { playerXp: 30_000, fighterXp: 1_000_000 } })).textContent!;
    const m = t.match(/Player · Lv (\d+)/);
    expect(Number(m![1])).toBeGreaterThan(30);
    expect(t).not.toContain("Player · Lv 30 · Max");
    expect(t).toContain("Lv 30 · Max");
  });

  it("bar label and readout are separate elements so they cannot run together", () => {
    const el = render(input({ before: { playerXp: 0, fighterXp: 25 }, fighter: "turtle" }));
    const head = el.querySelectorAll(".xp-bar-head")[1]!;
    const kids = Array.from(head.children);
    expect(kids.length).toBe(2);
    expect(kids[0]!.classList.contains("xp-label")).toBe(true);
    expect(kids[1]!.classList.contains("xp-readout")).toBe(true);
    expect(kids[0]!.textContent).toMatch(/Lv 1$/);
    expect(kids[1]!.textContent).toBe("95 / 100");
    expect(head.childNodes.length).toBe(2);
  });

  it("renders the breakdown lines and the headline total", () => {
    const t = render(input()).textContent!;
    expect(t).toContain("Played +20");
    expect(t).toContain("1st place +30");
    expect(t).toContain("Shoves ×2 +20");
    expect(t).toContain("Medium bots ×1");
    expect(t).toContain("+70");
    expect(t).not.toContain("First win of the day");
  });

  it("labels a draw as Draw, not a place", () => {
    const t = render(input({ draw: true, breakdown: bd({ draw: true }) })).textContent!;
    expect(t).toContain("Draw +15");
    expect(t).not.toContain("2nd place");
  });

  it("uses mode/difficulty for the multiplier label", () => {
    expect(render(input({ difficulty: "hard", breakdown: bd({ difficulty: "hard" }) })).textContent).toContain("Hard bots ×1.25");
    expect(render(input({ difficulty: "easy", breakdown: bd({ difficulty: "easy" }) })).textContent).toContain("Easy bots ×0.5");
  });

  it("shows leftover goal XP as a Daily goals line", () => {
    expect(render(input({ goalXp: 40 })).textContent).toContain("Daily goals +40");
  });

  it("shows the first-win line only when doubled, and Online for the 1.5x multiplier", () => {
    expect(render(input({ breakdown: bd({ firstWinAvailable: true }) })).textContent).toContain("First win of the day ×2");
    const online = render(input({ breakdown: bd({ mode: "online", humans: 2 }), mode: "online" })).textContent!;
    expect(online).toContain("Online ×1.5");
  });

  it("adds goal lines and includes goal XP in the headline", () => {
    const el = render(input({ goalXp: 40, goalsCompleted: [{ slot: 0, templateId: "win_1", fighter: null, xp: 40 }] }));
    expect(el.textContent).toContain("Daily goal: Win 1 match +40");
    expect(el.querySelector(".xp-total")!.textContent).toBe("+110");
  });

  it("labels fighter goals with the fighter name", () => {
    const el = render(input({ goalXp: 70, goalsCompleted: [{ slot: 0, templateId: "with_win_1", fighter: "elephant", xp: 70 }] }));
    expect(el.textContent).toContain("Daily goal: Win 1 match with Magma Tank +70");
  });

  it("shows Level up when the match crosses a level", () => {
    const el = render(input({ before: { playerXp: 60, fighterXp: 0 } }));
    expect(el.textContent).toContain("Level up! Lv 2");
    expect(el.textContent).toContain("Magma Tank · Lv 1");
    expect(el.textContent).toContain("Player");
  });

  it("no level up and a progress readout otherwise", () => {
    const el = render(input({ before: { playerXp: 0, fighterXp: 0 } }));
    expect(el.textContent).not.toContain("Level up!");
    expect(el.textContent).toContain("70 / 100");
  });

  it("shows a capped fighter as Max with a full bar", () => {
    const el = render(input({ before: { playerXp: 0, fighterXp: 99999 } }));
    expect(el.textContent).toContain("Magma Tank · Lv 30 · Max");
    expect(el.querySelectorAll<HTMLElement>(".xp-fill")[1]!.style.width).toBe("100%");
  });

  it("hides the bars but keeps the breakdown when before is null", () => {
    const el = render(input({ before: null }));
    expect(el.querySelector(".xp-bar")).toBeNull();
    expect(el.textContent).toContain("Played +20");
  });

  it("status line per state", () => {
    expect(render(input({ state: "saving" })).textContent).toContain("saving…");
    expect(render(input({ state: "saved" })).textContent).toContain("✓ saved");
    expect(render(input({ state: "offline" })).textContent).toContain("Your XP will be saved when you're back online.");
    expect(render(input({ state: "preview" })).querySelector(".xp-status")!.textContent).toBe("");
  });
});

describe("hud xp", () => {
  const players = [{ id: "a", nickname: "Ann", slot: 0 }] as never;
  const result = { winnerId: "a", draw: false, durationMs: 1000, placements: [{ playerId: "a", place: 1, cause: 0 }] } as never;
  it("showResults renders the panel and updateXp re-renders it", () => {
    const root = document.createElement("div");
    const hud = createHud(root);
    hud.showResults(result, players, "a", [], "sub", input());
    expect(root.querySelector(".xp-card")).not.toBeNull();
    hud.updateXp(input({ state: "offline" }));
    expect(root.querySelector(".xp-card")!.textContent).toContain("back online");
  });
  it("no xp, no panel", () => {
    const root = document.createElement("div");
    const hud = createHud(root);
    hud.showResults(result, players, "a", [], "sub");
    expect(root.querySelector(".xp-card")).toBeNull();
    hud.updateXp(input()); // no-op without a panel
    expect(root.querySelector(".xp-card")).toBeNull();
  });
});
