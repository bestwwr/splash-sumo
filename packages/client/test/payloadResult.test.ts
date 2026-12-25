// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPayloadMatch, pickPayloadTeams, type PayloadMatch, type RoundResult } from "@splash-sumo/shared/src/payload";
import { createResult } from "../src/payload/result";

const TEAMS = pickPayloadTeams(1, { id: "you", nickname: "Player", character: "monkey" });
const RIVALS_HOME: RoundResult = { team: 1, home: true, meters: 20, seconds: 47 };
const WE_CAME_FAR: RoundResult = { team: 0, home: false, meters: 9, seconds: 47.1 };

function matchWith(...results: RoundResult[]): PayloadMatch {
  return { ...createPayloadMatch(1, TEAMS, results.at(-1)!.team), phase: "over", results };
}

describe("the card after a payload match", () => {
  const onRematch = vi.fn();
  let show: ReturnType<typeof createResult>;
  let card: HTMLElement;

  beforeEach(() => {
    onRematch.mockClear();
    document.body.replaceChildren();
    show = createResult(document.body, onRematch);
    card = document.querySelector<HTMLElement>(".pl-result")!;
  });

  /** What it says about both teams, from top to bottom. */
  const rows = () =>
    [...card.querySelectorAll<HTMLElement>(".pl-team")].map((row) => {
      const [name, reached] = row.querySelectorAll("b");
      return [name!.textContent, reached!.textContent, row.querySelector<HTMLElement>(".pl-course")!.style.getPropertyValue("--at")];
    });

  it("is closed until it is time for it", () => {
    expect(card.hidden).toBe(true);
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), false);
    expect(card.hidden).toBe(true);
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    expect(card.hidden).toBe(false);
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), false);
    expect(card.hidden).toBe(true);
  });

  it("has the player's team on top, no matter who pushed first", () => {
    const both = [["Your team", "9.0 m", "0.450"], ["Rivals", "Home in 47.0 s", "1.000"]];
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    expect(rows()).toEqual(both);
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), false);
    show(matchWith(WE_CAME_FAR, RIVALS_HOME), true);
    expect(rows()).toEqual(both);
  });

  it("has a button for the rematch, ready for the keyboard as well", () => {
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    const button = card.querySelector("button")!;
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe("Rematch");
    expect(onRematch).not.toHaveBeenCalled();
    button.click();
    expect(onRematch).toHaveBeenCalledOnce();
  });

  it("does not take the focus again in every frame", () => {
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    card.querySelector("button")!.blur();
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    expect(document.activeElement).toBe(document.body);
  });
});
