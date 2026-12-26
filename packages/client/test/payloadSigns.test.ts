// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  createPayloadMatch,
  pathPoint,
  pickPayloadTeams,
  type PayloadMatch,
  type PayloadPlayer,
  type RoundResult,
  type Team,
} from "@splash-sumo/shared/src/payload";
import { countdownOf, createSigns } from "../src/payload/signs";
import { YOU } from "../src/payload/solo";

const TEAMS = pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "monkey" });
const [US, THEM] = [0, 1] as const;

interface Moment {
  phase: PayloadMatch["phase"];
  pushing: Team;
  tubAt: number;
  /** How many of them stand at the tub. */
  pushers: number;
  defenders: number;
  me: Partial<PayloadPlayer>;
  /** What the first team reached. */
  first: Partial<RoundResult>;
}

function matchAt(seconds: number, { phase = "round", pushing = US, tubAt = 5, pushers = 0, defenders = 0, me, first }: Partial<Moment>): PayloadMatch {
  const match = createPayloadMatch(1, TEAMS, pushing);
  const timeMs = seconds * 1000;
  const [atTub, far] = [pathPoint(tubAt), { x: -50, z: 0 }];
  const placed = { [pushing]: pushers, [1 - pushing]: defenders };
  const players = match.round.players.map((p) => ({ ...p, ...(placed[p.team]!-- > 0 ? atTub : far), ...(p.id === YOU ? me : {}) }));
  const results = first ? [{ team: (1 - pushing) as Team, home: false, meters: 12.4, seconds: 60, ...first }] : [];
  return { ...match, phase, results, pusherAtMs: pushers > 0 ? timeMs : -1, round: { ...match.round, timeMs, tubAt, players } };
}

/** What the signs say at this moment. */
function signsAt(seconds: number, moment: Partial<Moment> = {}) {
  const ui = document.createElement("div");
  createSigns(ui)(matchAt(seconds, moment));
  return read(ui);
}

function read(ui: HTMLElement) {
  const find = (what: string) => ui.querySelector<HTMLElement>(what)!;
  const text = (what: string) => (find(what).hidden ? null : find(what).textContent);
  return {
    role: `${find(".pl-signs").dataset.role} ${text(".pl-role")}`,
    time: `${text(".pl-time b")} ${text(".pl-time small")}`,
    standsOut: find(".pl-time").classList.contains("last"),
    course: find(".pl-course").style.getPropertyValue("--at"),
    /** The mark to beat: a notch at this part of the way, or a time. */
    notch: find(".pl-notch").hidden ? null : find(".pl-course").style.getPropertyValue("--mark"),
    beat: text(".pl-beat"),
    setBy: find(".pl-course").classList.contains("ours") ? "us" : "them",
    count: [...ui.querySelectorAll(".pl-slot")].map((slot) => (slot.classList.contains("on") ? "x" : ".")).join(""),
    hint: text(".pl-hint"),
  };
}

describe("the signs of the payload mode", () => {
  it("say what the player has to do, and how far the tub has come", () => {
    expect(signsAt(20, { pushing: US, tubAt: 5 })).toMatchObject({ role: "push PUSH", course: "0.250" });
    expect(signsAt(20, { pushing: THEM, tubAt: 20 })).toMatchObject({ role: "guard GUARD", course: "1.000" });
  });

  it.each([
    ["at the start of the set-up", -30, {}, "0:30 ROUND 1"],
    ["just before the round starts", -0.1, {}, "0:01 ROUND 1"],
    ["at the start", 0, {}, "1:00 ROUND 1"],
    ["after 18.6 seconds", 18.6, {}, "0:42 ROUND 1"],
    ["just before the end", 59.9, {}, "0:01 ROUND 1"],
    ["when a pusher is at the tub in that moment", 60, { pushers: 1 }, "0:10 EXTRA TIME"],
    ["in extra time", 63.2, { pushers: 1 }, "0:07 EXTRA TIME"],
    ["in the second round", 0, { first: {} }, "1:00 ROUND 2"],
    ["against a distance, in extra time", 60, { pushers: 1, first: { seconds: 63 } }, "0:10 EXTRA TIME"],
    ["against 45 seconds", 0, { first: { home: true, seconds: 45 } }, "0:45 ROUND 2"],
    ["against 45 seconds, later", 44.5, { first: { home: true, seconds: 45 } }, "0:01 ROUND 2"],
    ["against 64.2 seconds", 0, { first: { home: true, seconds: 64.2 } }, "1:00 ROUND 2"],
    ["against 64.2 seconds, in extra time", 61, { pushers: 1, first: { home: true, seconds: 64.2 } }, "0:04 EXTRA TIME"],
  ] as const)("show the time that is left %s", (_, seconds, moment, time) => {
    expect(signsAt(seconds, moment).time).toBe(time);
  });

  it("mark how far the first team came, or how fast it was, in the color of that team", () => {
    const show = (pushing: Team, first?: Partial<RoundResult>) => {
      const { notch, beat, setBy } = signsAt(5, { pushing, first });
      return first ? { notch, beat, setBy } : { notch, beat };
    };
    expect(show(US)).toEqual({ notch: null, beat: null });
    expect(show(US, { meters: 12.4 })).toEqual({ notch: "0.620", beat: null, setBy: "them" });
    expect(show(THEM, { meters: 0 })).toEqual({ notch: "0.000", beat: null, setBy: "us" });
    expect(show(US, { home: true, seconds: 45 })).toEqual({ notch: null, beat: "TO BEAT 45.0 s", setBy: "them" });
    expect(show(THEM, { home: true, seconds: 64.2 })).toEqual({ notch: null, beat: "TO BEAT 64.2 s", setBy: "us" });
  });

  it("make the last ten seconds of the round stand out", () => {
    expect([-5, 49.9, 50, 59].map((seconds) => signsAt(seconds).standsOut)).toEqual([false, false, true, true]);
  });

  it("count down in the last three seconds of the set-up, and then say GO! for a moment", () => {
    const counts = [-30, -3.1, -3, -2.1, -2, -1, -0.1, 0, 0.5, 0.6].map((seconds) => countdownOf(matchAt(seconds, {})));
    expect(counts).toEqual([null, null, 3, 3, 2, 1, 1, "GO!", "GO!", null]);
    expect(countdownOf(matchAt(0.5, { phase: "break" }))).toBe(null);
  });

  it("have an arrow for each pusher and a brake for each defender at the tub, always in the same places", () => {
    const ui = document.createElement("div");
    const show = createSigns(ui);
    const slots = [...ui.querySelectorAll(".pl-slot")];
    const [arrow, brake] = ["pl-arrow", "pl-brake"];
    expect(slots.map((slot) => slot.firstElementChild!.getAttribute("class"))).toEqual([arrow, arrow, arrow, brake, brake, brake]);
    const count = (pushers: number, defenders: number, pushing: Team) => {
      show(matchAt(20, { pushers, defenders, pushing }));
      return read(ui).count;
    };
    expect(count(0, 0, US)).toBe("......");
    expect(count(3, 1, US)).toBe("xxxx..");
    expect(count(1, 2, US)).toBe("x..xx.");
    expect(count(2, 3, THEM)).toBe("xx.xxx");
    expect([...ui.querySelectorAll(".pl-slot")]).toEqual(slots);
  });

  it("give the skill button its big number only while the player is out", () => {
    const ui = document.createElement("div");
    const show = createSigns(ui);
    const isOut = (moment: Partial<Moment>) => {
      show(matchAt(20, moment));
      return ui.classList.contains("pl-out");
    };
    const me = { alive: false, eliminatedAtMs: 19_000 };
    expect([isOut({}), isOut({ me }), isOut({ me, phase: "break" })]).toEqual([false, true, false]);
  });

  it("give their place to a headline after a round, in the color of the team that did well", () => {
    const ui = document.createElement("div");
    const show = createSigns(ui);
    const headline = ui.querySelector<HTMLElement>(".pl-headline")!;
    const look = (match: PayloadMatch) => {
      show(match);
      const isThere = ui.querySelector(".pl-signs")!.classList.contains("after");
      return isThere ? [headline.dataset.by, ...[...headline.children].map((line) => line.textContent)] : null;
    };
    const [our, their] = [{ team: US, meters: 12.4 }, { team: THEM, home: true, seconds: 45 }];
    expect(look(matchAt(60, {}))).toBe(null);
    expect(look(matchAt(60, { phase: "break", first: our }))).toEqual(["us", "You pushed it 12.4 m", "Next, you guard."]);
    expect(look(matchAt(0, { pushing: THEM, first: our }))).toBe(null);
    expect(look(matchAt(45, { phase: "break", first: their }))).toEqual(["them", "They got home in 45.0 s", "Next, you push."]);

    const over = matchAt(60, { phase: "over", first: our });
    expect(look({ ...over, results: [over.results[0]!, { ...over.results[0]!, team: THEM }] })).toEqual(["nobody", "Draw!", "Both tubs came just as far."]);
  });

  it.each([
    ["at the start", 2.9, {}, "Stand by the tub to push it", "Stand by the tub to stop it"],
    ["after three seconds", 3, {}, null, null],
    ["just before the last ten seconds", 49.9, {}, null, null],
    ["ten seconds before the end", 50, {}, "Be at the tub at 0:00 for extra time!", "Get them off the tub before 0:00!"],
    ["in extra time", 60, { pushers: 1 }, "Extra time! Stay by the tub!", "Extra time! Get them off the tub!"],
    ["when the time to beat is short, as nobody gets extra time then", 40, { first: { home: true, seconds: 45 } }, null, null],
    ["when it took the first team extra time", 55, { first: { home: true, seconds: 64.2 } }, "Be at the tub at 0:00 for extra time!", "Get them off the tub before 0:00!"],
    ["at the start of the second round", 2.9, { first: {} }, "Push past the towels to win!", "Stop the tub before the towels!"],
    ["at the start, against a time", 2.9, { first: { home: true, seconds: 45 } }, "Be faster than 45.0 seconds to win!", "Hold the tub for 45.0 seconds to win!"],
    ["after three seconds of the second round", 3, { first: {} }, null, null],
  ] as const)("help %s", (_, seconds, moment, push, guard) => {
    expect(signsAt(seconds, { ...moment, pushing: US }).hint).toBe(push);
    expect(signsAt(seconds, { ...moment, pushing: THEM }).hint).toBe(guard);
  });
});
