// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHelpLine, type HelpSlot } from "../src/ui/helpLine";

type Box = [left: number, top: number, width: number, height: number];
const rect = ([left, top, width, height]: Box) => ({ left, top, width, height, right: left + width, bottom: top + height });

/** Where the page would put the line, and everything it has to keep clear of (400x800). */
const SLOTS: Record<HelpSlot, Box> = {
  top: [100, 90, 200, 36], left: [14, 632, 200, 36], right: [186, 632, 200, 36],
  corner: [14, 736, 200, 36], bottom: [100, 744, 200, 36],
  "corner-folded": [14, 718, 150, 54], "right-folded": [236, 614, 150, 54],
};
const ALL: HelpSlot[] = ["top", "left", "right", "corner", "corner-folded", "bottom"];
const air = () => false;

function make(others: Record<string, Box> = {}) {
  document.body.innerHTML = `<div class="hud-right"><i class="clock"></i></div><b class="portrait"></b><b class="skill-btn"></b><b class="joy-base active"></b>`;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const slot = (this as HTMLElement).dataset.slot as HelpSlot | undefined;
    return rect(slot ? SLOTS[slot] : (others[this.classList[0]!] ?? [-1, -1, 0, 0])) as DOMRect;
  });
  const line = createHelpLine(document.body);
  const el = document.querySelector<HTMLElement>(".help-line")!;
  return { line, el, slot: () => (el.classList.contains("hidden") ? null : el.dataset.slot) };
}

describe("first-match help line", () => {
  beforeEach(() => {
    vi.stubGlobal("innerWidth", 400);
    vi.stubGlobal("innerHeight", 800);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("starts hidden, shows the text in the first place given, and hides again", () => {
    const t = make();
    expect(t.slot()).toBeNull();
    expect(t.line.show("Drag on the left to move", ALL, air)).toBe(true);
    expect([t.slot(), t.el.textContent]).toEqual(["top", "Drag on the left to move"]);
    t.line.hide();
    expect(t.slot()).toBeNull();
  });

  it.each([
    ["a player's portrait", { portrait: [120, 80, 40, 40] }],
    ["the clock", { clock: [280, 100, 100, 50] }],
    ["the skill button", { "skill-btn": [290, 100, 90, 90] }],
    ["the thumb on the stick", { "joy-base": [60, 60, 120, 120] }],
  ] as Array<[string, Record<string, Box>]>)("takes the next place when the first would cover %s", (_name, others) => {
    const t = make(others);
    t.line.show("Hi", ["top", "bottom"], air);
    expect(t.slot()).toBe("bottom");
  });

  it("never covers the floor, not even with one corner", () => {
    const t = make();
    t.line.show("Hi", ALL, (x, y) => y < 700 && x > 205); // reaches into the first three places only
    expect(t.slot()).toBe("corner");
  });

  it("is never cut off at the edge of the screen", () => {
    vi.stubGlobal("innerWidth", 290);
    const t = make();
    t.line.show("Hi", ["top", "bottom", "left"], air);
    expect(t.slot()).toBe("left");
  });

  it("stays hidden when no place is clear", () => {
    const t = make();
    expect(t.line.show("Hi", ALL, () => true)).toBe(false);
    expect(t.slot()).toBeNull();
  });

  it("tells the style where the top row ends, for phones on which the clock wraps", () => {
    const t = make({ clock: [280, 66, 100, 50] });
    t.line.show("Hi", ALL, air);
    expect(t.el.style.getPropertyValue("--row-end")).toBe("116px");
  });
});
