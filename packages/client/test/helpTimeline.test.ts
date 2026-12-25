import { describe, expect, it } from "vitest";
import { createHelpTimeline, type HelpInput, type HelpStep } from "../src/game/helpTimeline";

const DT = 10;

/** Runs the clock in 10 ms steps and notes every change of line as [ms, line]. */
function run(over: (t: number) => Partial<HelpInput> = () => ({}), does: Partial<Record<number, HelpStep>> = {}, untilMs = 40_000) {
  const h = createHelpTimeline();
  const log: Array<[number, HelpStep | null]> = [];
  let shown: HelpStep | null = null;
  for (let t = 0; t < untilMs; t += DT) {
    const d = does[t];
    if (d) h.done(d);
    const s = h.step({ dtMs: t === 0 ? 0 : DT, blocked: false, skillReady: true, rivalNear: false, fits: () => true, ...over(t) });
    if (s !== shown) log.push([t, (shown = s)]);
  }
  return log;
}

describe("first-match help timeline", () => {
  it("a player who does nothing sees move, skill, goal, each for its full time with a short pause between", () => {
    expect(run()).toEqual([
      [0, "move"], [5000, null], [5250, "skill"], [9250, null], [9500, "goal"], [12_500, null],
    ]);
  });

  it("each line goes at once when it is done, and the next one follows", () => {
    expect(run(undefined, { 1200: "move", 3000: "skill", 4000: "goal" })).toEqual([
      [0, "move"], [1200, null], [1450, "skill"], [3000, null], [3250, "goal"], [4000, null],
    ]);
  });

  it("things done early are never explained afterwards", () => {
    expect(run(undefined, { 0: "move", 100: "goal", 200: "skill" })).toEqual([[0, "skill"], [200, null]]);
    expect(run(undefined, { 500: "skill", 1000: "move" })).toEqual([[0, "move"], [1000, null], [1250, "goal"], [4250, null]]);
  });

  it("while the skill is not ready the goal comes first, and the skill line waits for its moment", () => {
    expect(run((t) => ({ skillReady: t >= 11_000 }))).toEqual([
      [0, "move"], [5000, null], [5250, "goal"], [8250, null], [11_000, "skill"], [15_000, null],
    ]);
  });

  it("an unused skill gets one last short line after 15 s, only with a rival close by", () => {
    const rest = (over: (t: number) => Partial<HelpInput>) => run(over).filter(([t]) => t > 12_500);
    expect(rest((t) => ({ rivalNear: t >= 17_000 }))).toEqual([[17_000, "skill"], [19_000, null]]);
    expect(rest(() => ({ rivalNear: true }))).toEqual([[15_000, "skill"], [17_000, null]]);
    expect(rest(() => ({}))).toEqual([]);
  });

  it("no last line once the skill has been used", () => {
    expect(run(() => ({ rivalNear: true }), { 14_000: "skill" }).filter(([t]) => t > 12_500)).toEqual([]);
  });

  it("everything ends by 25 s, without a last flash", () => {
    expect(run((t) => ({ rivalNear: t >= 24_000 })).at(-1)).toEqual([25_000, null]);
    expect(run((t) => ({ rivalNear: t >= 24_500 })).at(-1)).toEqual([12_500, null]);
  });

  it("a banner hides the line at once; afterwards it gets the time it had left", () => {
    expect(run((t) => ({ blocked: t >= 1000 && t < 3000 })).slice(0, 4)).toEqual([[0, "move"], [1000, null], [3240, "move"], [7240, null]]);
  });

  it("a line with almost no time left does not come back for a flash", () => {
    expect(run((t) => ({ blocked: t >= 4500 && t < 5000 })).slice(0, 3)).toEqual([[0, "move"], [4500, null], [5240, "skill"]]);
  });

  it("something done behind a banner is not shown again", () => {
    expect(run((t) => ({ blocked: t >= 1000 && t < 3000 }), { 2000: "move" })[2]).toEqual([3240, "skill"]);
  });

  it("no clear place: the line waits and loses no time", () => {
    expect(run((t) => ({ fits: () => t >= 2000 })).slice(0, 2)).toEqual([[2000, "move"], [7000, null]]);
  });

  it("turning the phone keeps the line's clock; without a place it hides", () => {
    expect(run((t) => ({ moved: t === 2000 }))[1]).toEqual([5000, null]);
    const log = run((t) => ({ moved: t === 2000 || t === 3000, fits: () => t < 2000 || t >= 3000 }));
    expect(log.slice(0, 4)).toEqual([[0, "move"], [2000, null], [3000, "move"], [6000, null]]);
  });
});
