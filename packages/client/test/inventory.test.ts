// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadProfile, type Profile } from "../src/meta/profile";
import { createInventoryScreen } from "../src/ui/screens/inventory";
import { fakePreview } from "./fakePreview";

function open() {
  document.body.innerHTML = "";
  let profile: Profile = { ...loadProfile(null, () => "Rando42"), equippedFighter: "elephant" };
  const preview = fakePreview();
  const setProfile = vi.fn((p: Profile) => void (profile = p));
  const onBack = vi.fn<(missedMove: boolean) => void>();
  const inv = createInventoryScreen(document.body, { getProfile: () => profile, setProfile, onBack, preview });
  inv.show();
  const click = (s: string) => document.querySelector<HTMLButtonElement>(s)!.click();
  /** The preview reports that the last fighter shown reached its main pose. */
  const seeMainPose = () => preview.show.mock.lastCall![2]!();
  const back = () => {
    click(".inv-back");
    return onBack.mock.lastCall![0];
  };
  return { inv, preview, seeMainPose, back, click, tap: (id: string) => click(`.inv-cell[data-id="fighter.${id}"]`), equipped: () => profile.equippedFighter };
}
const title = () => document.querySelector(".inv-title")!.textContent;
const selected = () => document.querySelector<HTMLElement>(".inv-cell.selected")!.dataset.id;

describe("inventory fighter preview", () => {
  let s: ReturnType<typeof open>;
  beforeEach(() => {
    s = open();
  });

  it("opens on the equipped fighter in Idle, over the portrait", () => {
    expect(s.preview.show.mock.calls).toEqual([["elephant", false]]);
    expect(s.preview.canvas.parentElement!.querySelector("img.inv-big")).not.toBeNull();
  });

  it("plays the move when a different fighter is tapped, without equipping it", () => {
    s.tap("monkey");
    expect(s.preview.show).toHaveBeenLastCalledWith("monkey", true, expect.any(Function));
    expect(selected()).toBe("fighter.monkey");
    expect(title()).toContain("Ember Dash");
    expect(s.equipped()).toBe("elephant");
  });

  it("rapid taps end on the last fighter, and Equip saves it at once without restarting the move", () => {
    s.tap("monkey");
    s.tap("elephant");
    s.tap("turtle");
    s.click(".inv-equip");
    expect(s.equipped()).toBe("turtle");
    expect(s.preview.show.mock.calls.slice(1).map((c) => c.slice(0, 2))).toEqual([["monkey", true], ["elephant", true], ["turtle", true]]);
    expect(s.preview.stop).toHaveBeenCalledTimes(1); // only the tab reset on open
    expect(document.querySelector(".inv-panel")!.contains(s.preview.canvas)).toBe(true);
  });

  it("tapping the current card again only ends the move", () => {
    s.tap("monkey");
    s.preview.show.mockClear();
    s.preview.stop.mockClear();
    s.tap("monkey");
    expect(s.preview.stop).toHaveBeenCalledTimes(1);
    expect(s.preview.show).not.toHaveBeenCalled();
    expect(selected()).toBe("fighter.monkey");
  });

  it("a level update redraws the panel but not the move", () => {
    s.tap("monkey");
    s.preview.show.mockClear();
    s.preview.stop.mockClear();
    s.inv.setProgress({ totalXp: 0, fighters: {} });
    expect(s.preview.show).not.toHaveBeenCalled();
    expect(s.preview.stop).not.toHaveBeenCalled();
    expect(document.querySelector(".inv-panel")!.contains(s.preview.canvas)).toBe(true);
  });

  it("the Skins tab ends the move; leaving hides the fighter and stops drawing", () => {
    s.tap("monkey");
    s.preview.stop.mockClear();
    s.click('[data-tab="skins"]');
    expect(s.preview.stop).toHaveBeenCalledTimes(1);
    s.inv.tick(1);
    s.inv.hide();
    s.inv.tick(2);
    expect(s.preview.hide).toHaveBeenCalledTimes(1);
    expect(s.preview.tick.mock.calls).toEqual([[1]]);
  });
});

describe("going back Home", () => {
  let s: ReturnType<typeof open>;
  beforeEach(() => {
    s = open();
  });

  it("asks for the move when a new fighter was equipped before its main pose", () => {
    s.tap("monkey");
    s.click(".inv-equip");
    expect(s.back()).toBe(true);
  });

  it("does not repeat a move the player has seen", () => {
    s.tap("monkey");
    s.click(".inv-equip");
    s.seeMainPose();
    expect(s.back()).toBe(false);
  });

  it("does not play it for browsing, or for equipping the same fighter again", () => {
    s.tap("monkey");
    expect(s.back()).toBe(false);
    s.click(".inv-equip");
    s.tap("elephant");
    s.click(".inv-equip");
    expect(s.back()).toBe(false);
  });

  it("respects a move the player ended by tapping the card again", () => {
    s.tap("monkey");
    s.click(".inv-equip");
    s.tap("monkey");
    expect(s.back()).toBe(false);
  });

  it("asks for the equipped fighter's move when another card cut it off, and forgets the last visit", () => {
    s.tap("monkey");
    s.click(".inv-equip");
    s.tap("turtle");
    s.seeMainPose();
    expect(s.back()).toBe(true);
    s.inv.hide();
    s.inv.show();
    expect(s.back()).toBe(false);
  });
});
