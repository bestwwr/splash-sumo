import { describe, expect, it } from "vitest";
import cases from "./xpCases.json";
import {
  GOAL_TEMPLATES,
  computeMatchXp,
  countsAsOnline,
  goalLabel,
  levelFromXp,
  type XpBreakdown,
  type XpInput,
} from "../src/xp";

describe("computeMatchXp", () => {
  it.each(cases as { name: string; input: XpInput; expected: XpBreakdown }[])("$name", ({ input, expected }) => {
    expect(computeMatchXp(input)).toEqual(expected);
  });
});

describe("levelFromXp", () => {
  it("starts at level 1", () => {
    expect(levelFromXp(0)).toEqual({ level: 1, intoLevel: 0, toNext: 100, capped: false });
    expect(levelFromXp(99).level).toBe(1);
  });
  it("levels up at thresholds", () => {
    expect(levelFromXp(100)).toEqual({ level: 2, intoLevel: 0, toNext: 150, capped: false });
    expect(levelFromXp(250).level).toBe(3);
  });
  it("caps", () => {
    const l = levelFromXp(10_000_000, 30);
    expect(l.level).toBe(30);
    expect(l.capped).toBe(true);
    expect(l.intoLevel).toBe(0);
  });
});

describe("countsAsOnline", () => {
  it("needs online and 2+ humans", () => {
    expect(countsAsOnline("online", 1)).toBe(false);
    expect(countsAsOnline("online", 2)).toBe(true);
    expect(countsAsOnline("solo", 4)).toBe(false);
  });
});

describe("GOAL_TEMPLATES", () => {
  it("has unique ids and valid xp", () => {
    const ids = GOAL_TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of GOAL_TEMPLATES) expect([40, 70, 100]).toContain(t.xp);
  });
  it("labels", () => {
    const label = (id: string, name?: string) => goalLabel(GOAL_TEMPLATES.find((t) => t.id === id)!, name);
    expect(label("play_3")).toBe("Play 3 matches");
    expect(label("top2_3")).toBe("Finish top 2 in 3 matches");
    expect(label("win_1")).toBe("Win 1 match");
    expect(label("shove_5")).toBe("Shove 5 players");
    expect(label("survive_2")).toBe("Survive to the end 2 times");
    expect(label("online_2")).toBe("Play 2 online matches");
    expect(label("with_play_3", "Ember Dash")).toBe("Play 3 matches with Ember Dash");
    expect(label("with_win_1", "Ember Dash")).toBe("Win 1 match with Ember Dash");
  });
});
