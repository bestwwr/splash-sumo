// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Daily, Progress } from "../src/account/progress";
import { createDailyGoalsScreen } from "../src/ui/screens/dailyGoals";
import { createHomeScreen, type HomeDeps } from "../src/ui/screens/home";
import { createInventoryScreen } from "../src/ui/screens/inventory";
import { loadProfile } from "../src/meta/profile";
import { fakePreview } from "./fakePreview";

vi.mock("../src/render/fighters", () => ({ buildFighter: () => ({ root: { rotation: { y: 0 } }, setPose() {} }) }));

const daily = (o: Partial<Daily> = {}): Daily => ({
  date: "2026-12-01",
  firstWinAvailable: true,
  goals: [
    { slot: 0, templateId: "play_3", kind: "play", fighter: null, target: 3, progress: 2, completedAt: null, xp: 40 },
    { slot: 1, templateId: "win_1", kind: "win", fighter: null, target: 1, progress: 1, completedAt: "2026-12-01T10:00:00Z", xp: 70 },
    { slot: 2, templateId: "shove_5", kind: "shove", fighter: null, target: 5, progress: 5, completedAt: "2026-12-01T11:00:00Z", xp: 70 },
  ],
  ...o,
});

describe("daily goals screen", () => {
  let root: HTMLElement;
  beforeEach(() => {
    document.body.innerHTML = "";
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  const make = (now = new Date(2026, 11, 1, 18, 48)) => {
    const onBack = vi.fn();
    return { onBack, s: createDailyGoalsScreen(root, { onBack, now: () => now }) };
  };

  it("renders three goals with labels, progress and XP", () => {
    const { s } = make();
    s.show(daily());
    const t = root.textContent!;
    expect(t).toContain("Daily goals");
    expect(t).toContain("Play 3 matches");
    expect(t).toContain("2/3");
    expect(t).toContain("+40 XP");
    expect(root.querySelectorAll(".dg-row")).toHaveLength(3);
  });

  it("marks completed goals with a check and done", () => {
    const { s } = make();
    s.show(daily());
    const rows = root.querySelectorAll(".dg-row");
    expect(rows[0]!.classList.contains("done")).toBe(false);
    expect(rows[1]!.classList.contains("done")).toBe(true);
    expect(rows[1]!.textContent).toContain("✓");
    expect(rows[1]!.textContent).toContain("+70 XP · done");
    expect(rows[0]!.textContent).not.toContain("✓");
  });

  it("shows the x2 banner only while the first win is available", () => {
    const { s } = make();
    s.show(daily());
    expect(root.querySelector(".dg-fw")!.classList.contains("hidden")).toBe(false);
    expect(root.querySelector(".dg-fw")!.textContent).toContain("Your first win today gives double XP.");
    s.show(daily({ firstWinAvailable: false }));
    expect(root.querySelector(".dg-fw")!.classList.contains("hidden")).toBe(true);
  });

  it("shows time until local midnight", () => {
    const { s } = make(new Date(2026, 11, 1, 18, 48));
    s.show(daily());
    expect(root.textContent).toContain("New goals in 5 h 12 m");
  });

  it("back button calls onBack and hide hides", () => {
    const { s, onBack } = make();
    s.show(daily());
    root.querySelector<HTMLButtonElement>(".dg-back")!.click();
    expect(onBack).toHaveBeenCalled();
    s.hide();
    expect(root.firstElementChild!.classList.contains("hidden")).toBe(true);
  });

  it("null daily shows an unavailable note and no rows", () => {
    const { s } = make();
    s.show(null);
    expect(root.querySelectorAll(".dg-row")).toHaveLength(0);
    expect(root.textContent).toContain("unavailable");
  });
});

describe("home levels", () => {
  function makeHome(equipped = "elephant") {
    document.body.innerHTML = "";
    const root = document.createElement("div");
    document.body.appendChild(root);
    const profile = { ...loadProfile(null, () => "Rando42"), nickname: "Ben", equippedFighter: equipped as never };
    const deps = {
      gs: { setShowcase() {} } as never,
      getProfile: () => profile,
      setProfile() {},
      onQuickPlay() {},
      onInventory() {},
      onFriends() {},
      onProfile() {},
      onDailyGoals: vi.fn(),
      accountBadge: () => "Guest",
    } satisfies HomeDeps;
    const home = createHomeScreen(root, deps);
    home.show();
    return { root, home, deps };
  }

  it("rotates the fighter in both directions and wraps at 360 degrees", () => {
    const { root } = makeHome();
    const slider = root.querySelector(".turntable")!;
    const press = (key: string) => slider.dispatchEvent(new KeyboardEvent("keydown", { key }));
    press("ArrowLeft");
    expect(slider.getAttribute("aria-valuenow")).toBe("345");
    press("ArrowRight");
    expect(slider.getAttribute("aria-valuenow")).toBe("0");
  });

  it("hides every level element and the goals button when progress is null", () => {
    const { root, home } = makeHome();
    home.setProgress(null, null);
    expect(root.textContent).not.toContain("Lv");
    expect(root.querySelector(".goals-btn")!.classList.contains("hidden")).toBe(true);
  });

  it("shows Lv 4 for 450 xp and the hero level in the name chip", () => {
    const { root, home } = makeHome("elephant");
    const p: Progress = { totalXp: 450, fighters: { elephant: { totalXp: 100, matches: 1 } } };
    home.setProgress(p, daily());
    expect(root.querySelector(".pb-lv")!.textContent).toBe("Lv 4");
    expect(root.querySelector(".nick-text")!.textContent).toContain("· Lv 2");
  });

  it("player level is uncapped while the hero level caps at 30", () => {
    const { root, home } = makeHome("elephant");
    home.setProgress({ totalXp: 30_000, fighters: { elephant: { totalXp: 1_000_000, matches: 1 } } }, null);
    const lv = Number(root.querySelector(".pb-lv")!.textContent!.replace("Lv ", ""));
    expect(lv).toBeGreaterThan(30);
    expect(root.querySelector(".nick-text")!.textContent).toContain("· Lv 30");
  });

  it("a ready account with no rows legitimately shows Lv 1", () => {
    const { root, home } = makeHome();
    home.setProgress({ totalXp: 0, fighters: {} }, null);
    expect(root.querySelector(".pb-lv")!.textContent).toBe("Lv 1");
    // goals unavailable until daily arrives
    expect(root.querySelector(".goals-btn")!.classList.contains("hidden")).toBe(true);
  });

  it("first-win pill only when firstWinAvailable; button opens goals", () => {
    const { root, home, deps } = makeHome();
    const p: Progress = { totalXp: 0, fighters: {} };
    home.setProgress(p, daily());
    const pill = root.querySelector(".fw-pill")!;
    expect(pill.classList.contains("hidden")).toBe(false);
    expect(root.querySelector(".goals-btn")!.textContent).toContain("Daily goals");
    expect(root.querySelector(".goals-btn")!.textContent).toContain("2/3");
    // Home swallows clicks for 350 ms after it appears (the splash's synthesized tap).
    const spy = vi.spyOn(performance, "now").mockReturnValue(performance.now() + 1000);
    root.querySelector<HTMLButtonElement>(".goals-btn")!.click();
    spy.mockRestore();
    expect(deps.onDailyGoals).toHaveBeenCalled();
    home.setProgress(p, daily({ firstWinAvailable: false }));
    expect(root.querySelector(".fw-pill")!.classList.contains("hidden")).toBe(true);
  });
});

describe("inventory levels", () => {
  function makeInv() {
    document.body.innerHTML = "";
    const root = document.createElement("div");
    document.body.appendChild(root);
    const profile = { ...loadProfile(null, () => "Rando42"), equippedFighter: "elephant" as const };
    const inv = createInventoryScreen(root, { getProfile: () => profile, setProfile() {}, onBack() {}, preview: fakePreview() });
    inv.show();
    return { root, inv };
  }

  it("null progress shows no level elements", () => {
    const { root, inv } = makeInv();
    inv.setProgress(null);
    expect(root.querySelector(".inv-lv")).toBeNull();
    expect(root.querySelector(".inv-xp")).toBeNull();
    expect(root.textContent).not.toContain("Lv");
  });

  it("card and panel show level and xp bar", () => {
    const { root, inv } = makeInv();
    inv.setProgress({ totalXp: 0, fighters: { elephant: { totalXp: 130, matches: 2 } } });
    const card = root.querySelector('.inv-cell[data-id]')!;
    expect(card.textContent).toContain("Lv 2");
    expect(card.querySelector<HTMLElement>(".inv-xp i")!.style.width).toBe("20%");
    const panel = root.querySelector(".inv-panel")!;
    expect(panel.textContent).toContain("Hero XP");
    expect(panel.textContent).toContain("30 / 150");
    expect(panel.textContent).toContain("to Lv 3");
  });

  it("at the cap shows Lv 30 · Max with a full bar and no readout", () => {
    const { root, inv } = makeInv();
    inv.setProgress({ totalXp: 0, fighters: { elephant: { totalXp: 1_000_000, matches: 99 } } });
    const card = root.querySelector('.inv-cell[data-id]')!;
    expect(card.textContent).toContain("Lv 30");
    expect(card.querySelector<HTMLElement>(".inv-xp i")!.style.width).toBe("100%");
    const panel = root.querySelector(".inv-panel")!;
    expect(panel.textContent).toContain("Lv 30 · Max");
    expect(panel.textContent).not.toContain("to Lv");
    expect(panel.textContent).not.toMatch(/\d+ \/ \d+ to/);
  });
});
