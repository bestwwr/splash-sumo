// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CharacterId } from "@splash-sumo/shared";
import type { GameScene } from "../src/render/scene";
import { createHomeScreen } from "../src/ui/screens/home";
import { loadProfile } from "../src/meta/profile";

const setPose = vi.fn<(pose: string, t: number, turns: unknown[]) => void>();
vi.mock("../src/render/fighters", () => ({ buildFighter: () => ({ root: { rotation: { y: 0 } }, setPose: (...a: Parameters<typeof setPose>) => setPose(...a) }) }));

describe("selection move on Home", () => {
  let home: ReturnType<typeof createHomeScreen>;
  let equipped: CharacterId;
  let t = 0;
  /** Runs Home for a while and says whether the fighter was still in a move at the end. */
  const moving = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) home.tick((t += 1 / 60));
    return setPose.mock.lastCall![2].length > 0;
  };
  beforeEach(() => {
    document.body.innerHTML = "";
    equipped = "monkey";
    const profile = loadProfile(null, () => "Rando42");
    const nothing = () => {};
    home = createHomeScreen(document.body, {
      gs: { setShowcase: nothing } as unknown as GameScene,
      getProfile: () => ({ ...profile, equippedFighter: equipped }),
      setProfile: nothing, onQuickPlay: nothing, onInventory: nothing, onFriends: nothing, onDailyGoals: nothing, onProfile: nothing,
      accountBadge: () => "",
    });
  });

  it("stays in Idle unless asked", () => {
    home.show();
    expect(moving(0.3)).toBe(false);
  });

  it("plays once, and not again on the next visit", () => {
    home.show(true);
    expect(moving(0.3)).toBe(true);
    home.setProgress(null, null); // a profile or level refresh neither ends nor repeats it
    expect(moving(0.3)).toBe(true);
    expect(moving(1)).toBe(false);
    home.hide();
    home.show();
    expect(moving(0.3)).toBe(false);
  });

  it.each(["pointerdown", "keydown"])("%s on the turntable takes over at once", (type) => {
    home.show(true);
    moving(0.2);
    document.querySelector(".turntable")!.dispatchEvent(new Event(type, { bubbles: true }));
    expect(moving(0.05)).toBe(false);
  });

  it("leaving Home, or a different fighter arriving, ends it", () => {
    home.show(true);
    moving(0.2);
    home.hide();
    home.show();
    expect(moving(0.05)).toBe(false);
    home.hide();
    home.show(true);
    moving(0.2);
    equipped = "turtle";
    home.setProgress(null, null);
    expect(moving(0.05)).toBe(false);
  });
});
