// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPayloadMatch, pickPayloadTeams, type PayloadMatch, type RoundResult } from "@splash-sumo/shared/src/payload";
import { FIGHTER_ART } from "../src/meta/catalog";
import { createResult } from "../src/payload/result";

const TEAMS = pickPayloadTeams(1, { id: "you", nickname: "Player", character: "monkey" });
const RIVALS_HOME: RoundResult = { team: 1, home: true, meters: 20, seconds: 47 };
const WE_CAME_FAR: RoundResult = { team: 0, home: false, meters: 9, seconds: 47.1 };

function matchWith(...results: RoundResult[]): PayloadMatch {
  return { ...createPayloadMatch(1, TEAMS, results.at(-1)!.team), phase: "over", results };
}

describe("the card after a payload match", () => {
  const ways = { rematch: vi.fn(), changeFighter: vi.fn(), home: vi.fn() };
  let highlights: Map<string, string>;
  let show: ReturnType<typeof createResult>;
  let card: HTMLElement;

  beforeEach(() => {
    for (const way of Object.values(ways)) way.mockClear();
    highlights = new Map(TEAMS.map(({ id }) => [id, `what ${id} did best`]));
    document.body.replaceChildren();
    show = createResult(document.body, { highlights: () => highlights, ...ways });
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

  it("says for each fighter what they did best, with the player on top", () => {
    const lines = () => [...card.querySelectorAll(".pl-team")].map((box) => [...box.querySelectorAll("li")].map((li) => li.textContent));
    const both = [
      ["YOUwhat you did best", "what bot2 did best", "what bot4 did best"],
      ["what bot1 did best", "what bot3 did best", "what bot5 did best"],
    ];
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    expect(lines()).toEqual(both);
    const faces = [...card.querySelectorAll("img")].map(({ alt, src }) => [alt, src]);
    expect(faces).toEqual(
      ["you", "bot2", "bot4", "bot1", "bot3", "bot5"].map((id) => {
        const { character } = TEAMS.find((s) => s.id === id)!;
        return [character, expect.stringContaining(FIGHTER_ART[character])];
      }),
    );

    highlights.set("you", "something else"); // in the next match
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), false);
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    expect(lines()).toEqual([["YOUsomething else", ...both[0]!.slice(1)], both[1]]);
  });

  it("has the ways to go on, and the rematch comes first, for the keyboard as well", () => {
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    const buttons = [...card.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual(["Rematch", "Change fighter", "Home"]);
    expect(document.activeElement).toBe(buttons[0]);
    [ways.rematch, ways.changeFighter, ways.home].forEach((goOn, i) => {
      expect(goOn).not.toHaveBeenCalled();
      buttons[i]!.click();
      expect(goOn).toHaveBeenCalledOnce();
    });
  });

  it("does not take the focus again in every frame", () => {
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    card.querySelector("button")!.blur();
    show(matchWith(RIVALS_HOME, WE_CAME_FAR), true);
    expect(document.activeElement).toBe(document.body);
  });
});
