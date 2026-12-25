// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHomeScreen } from "../src/ui/screens/home";
import { loadProfile, type Profile } from "../src/meta/profile";

vi.mock("../src/render/fighters", () => ({ buildFighter: () => ({ root: { rotation: { y: 0 } }, setPose() {} }) }));

describe("player and fighter on Home", () => {
  let home: ReturnType<typeof createHomeScreen>;
  let profile: Profile;
  let badge: string;
  const onProfile = vi.fn();
  const q = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
  const hidden = (s: string) => q(s).classList.contains("hidden");

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
    badge = "Guest";
    profile = { ...loadProfile(null, () => "Rando42"), nickname: "Hello World", equippedFighter: "monkey" };
    home = createHomeScreen(document.body, {
      gs: { setShowcase() {} } as never,
      getProfile: () => profile,
      setProfile: (p) => void (profile = p),
      onQuickPlay() {}, onInventory() {}, onFriends() {}, onDailyGoals() {}, onProfile,
      accountBadge: () => badge,
    });
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now - 1000); // Home swallows clicks for 350 ms after it appears
    home.show();
    vi.restoreAllMocks();
  });

  it("shows the player in the profile bar and the fighter under the model, each with its own level", () => {
    home.setProgress({ totalXp: 450, fighters: { monkey: { totalXp: 0, matches: 1 } } }, null);
    expect(q(".pb-nick").textContent).toBe("Hello World");
    expect(q(".pb-lv").textContent).toBe("Lv 4");
    expect(q(".hf-name").textContent).toBe("Ember Dash");
    expect(q(".hf-lv").textContent).toBe("Lv 1");
    expect(q(".home-fighter").textContent).not.toMatch(/Hello World|·|Drag to rotate/);
    expect(q(".profile-btn").getAttribute("aria-label")).toBe("Open your profile, Hello World, Lv 4, Guest");
    expect(q(".turntable").getAttribute("aria-label")).toBe("Rotate fighter");
  });

  it("without progress or an account no empty badge is left", () => {
    badge = "";
    home.setProgress(null, null);
    expect([hidden(".pb-lv"), hidden(".hf-lv"), hidden(".pb-badge")]).toEqual([true, true, true]);
    expect(q(".profile-btn").getAttribute("aria-label")).toBe("Open your profile, Hello World");
  });

  it("the pencil edits the nickname and does not open the profile", () => {
    const pencil = q<HTMLButtonElement>(".nick-edit");
    const input = q<HTMLInputElement>(".nick-input");
    expect(pencil.getAttribute("aria-label")).toBe("Edit nickname");
    pencil.click();
    expect([hidden(".nick-input"), hidden(".pb-nick"), hidden(".nick-edit")]).toEqual([false, true, true]);
    expect(input.value).toBe("Hello World");
    input.value = "Ben";
    input.dispatchEvent(new Event("blur"));
    expect(profile.nickname).toBe("Ben");
    expect(q(".pb-nick").textContent).toBe("Ben");
    expect([hidden(".nick-input"), hidden(".pb-nick"), hidden(".nick-edit")]).toEqual([true, false, false]);
    expect(onProfile).not.toHaveBeenCalled();
    q(".profile-btn").click();
    expect(onProfile).toHaveBeenCalledTimes(1);
  });
});

describe("the way back into a room on Home", () => {
  it("shows one button on top while the room is there, and only a tap takes it", async () => {
    document.body.innerHTML = "";
    let offered = true;
    const go = vi.fn();
    const check = vi.fn(async () => {});
    const noop = () => {};
    const home = createHomeScreen(document.body, {
      gs: { setShowcase() {} } as never,
      getProfile: () => loadProfile(null, () => "Rando42"),
      setProfile: noop, onQuickPlay: noop, onInventory: noop, onFriends: noop, onDailyGoals: noop, onProfile: noop,
      accountBadge: () => "",
      wayBack: { offered: () => offered, check, go },
    });
    const now = performance.now();
    vi.spyOn(performance, "now").mockReturnValue(now - 1000);
    home.show();
    vi.restoreAllMocks();
    const button = document.querySelector<HTMLButtonElement>(".home-menu button")!;
    expect([button.textContent, button.classList.contains("hidden")]).toEqual(["Back to your room", false]);
    expect(go).not.toHaveBeenCalled();
    button.click();
    expect(go).toHaveBeenCalledTimes(1);

    check.mockImplementationOnce(async () => void (offered = false)); // the server says the room is closed
    home.show();
    await Promise.resolve();
    await Promise.resolve();
    expect(button.classList.contains("hidden")).toBe(true);
  });
});
