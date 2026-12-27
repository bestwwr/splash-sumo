import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG, EliminationCause } from "@splash-sumo/shared";
import { createPayloadMatch, pathPoint, pickPayloadTeams, type PayloadEvent, type PayloadMatch, type Team } from "@splash-sumo/shared/src/payload";
import { createHighlights, type Highlights } from "../src/payload/highlights";

/** You, bot2 and bot4 against bot1, bot3 and bot5. */
const TEAMS = pickPayloadTeams(1, { id: "you", nickname: "Player", character: "monkey" });
const SECOND = CONFIG.TICK_HZ;

describe("the good line of each fighter", () => {
  let highlights: Highlights;
  beforeEach(() => void (highlights = createHighlights(TEAMS)));

  const lines = () => Object.fromEntries(highlights.lines());

  /** For so many ticks, only these fighters are at the tub, and it moves so far in each of them. */
  function tubWith(ids: string[], ticks: number, meters = 0, { pushing = 0 as Team, phase = "round" as PayloadMatch["phase"] } = {}): void {
    const { round, ...match } = createPayloadMatch(1, TEAMS, pushing);
    const players = round.players.map((p) => (ids.includes(p.id) ? { ...p, ...pathPoint(10) } : p));
    const before = { ...match, phase, round: { ...round, tubAt: 10 } };
    const after = { ...before, round: { ...round, players, tubAt: 10 + meters } };
    for (let i = 0; i < ticks; i++) highlights.count(before, after, []);
  }

  /** Someone falls, `times` times. */
  function fall(playerId: string, byId: string | null, times = 1): void {
    const match = createPayloadMatch(1, TEAMS, 0);
    const events: PayloadEvent[] = [
      { type: "fall", playerId },
      { type: "eliminated", playerId, cause: EliminationCause.SHOVE, byId },
      { type: "returned", playerId },
    ];
    for (let i = 0; i < times; i++) highlights.count(match, match, events);
  }

  it("counts how far the tub rolls while a pusher is at it", () => {
    tubWith(["you", "bot2"], 40, 0.1);
    tubWith(["you", "bot1"], 10, 0.05); // it still slides
    tubWith([], 10, 0.05);
    expect(lines()).toMatchObject({ you: "Pushed it 4.5 m", bot2: "Pushed it 4.0 m", bot1: "Never fell once" });
  });

  it("counts for how long a defender stops it", () => {
    tubWith(["you", "bot1", "bot2", "bot3"], 7 * SECOND); // as many as the pushers
    tubWith(["you", "bot1", "bot3"], 5 * SECOND);
    tubWith(["you", "bot2", "bot1"], 5 * SECOND, 0.001); // too few
    tubWith(["bot1"], 5 * SECOND); // nobody to stop
    expect(lines()).toMatchObject({ bot1: "Stopped it for 12 s", bot3: "Stopped it for 12 s", bot5: "Never fell once" });
  });

  it("counts both rounds, but not when the tub of the winners rides home", () => {
    tubWith(["you"], 10, 0.1);
    tubWith(["you", "bot1"], 9 * SECOND, 0, { pushing: 1 });
    expect(lines()).toMatchObject({ you: "Stopped it for 9 s" });
    tubWith(["you"], 90, 0.1);
    expect(lines()).toMatchObject({ you: "Pushed it 10.0 m" });
    tubWith(["you"], 90, 0.1, { phase: "ride" });
    expect(lines()).toMatchObject({ you: "Pushed it 10.0 m" });
  });

  it("counts the rivals that someone throws into the lava, not those who fall by themselves", () => {
    fall("bot1", "you");
    fall("bot3", null);
    fall("bot5", "bot2");
    fall("bot3", "bot2");
    expect(lines()).toEqual({
      you: "Splashed 1 rival",
      bot2: "Splashed 2 rivals",
      bot4: "Never fell once",
      bot1: "Never gave up",
      bot3: "Never gave up",
      bot5: "Never gave up",
    });
  });

  it("does not take a push for a fall", () => {
    const match = createPayloadMatch(1, TEAMS, 0);
    highlights.count(match, match, [{ type: "hit", attackerId: "bot1", victimId: "you", strength: 1 }]);
    expect(lines()).toMatchObject({ you: "Never fell once", bot1: "Never fell once" });
  });

  it("does not promise more than there was", () => {
    tubWith(["you"], 99, 0.03); // 2.97 m
    tubWith(["you", "bot1"], 4 * SECOND - 1);
    expect(lines()).toMatchObject({ you: "Pushed it 2.9 m", bot1: "Stopped it for 3 s" });
    tubWith(["you", "bot1"], 1, 0.03);
    expect(lines()).toMatchObject({ you: "Pushed it 3.0 m", bot1: "Stopped it for 4 s" });
  });

  it("does not show what is too little to be proud of", () => {
    tubWith(["you"], 9, 0.1);
    tubWith(["you", "bot1"], SECOND - 1);
    expect(lines()).toMatchObject({ you: "Never fell once", bot1: "Never fell once" });
  });

  it("shows what a fighter did best, and a teammate rather something else", () => {
    tubWith(["you", "bot2"], 100, 0.11);
    fall("bot1", "you", 2);
    fall("bot1", "bot2", 2);
    fall("bot1", "bot4", 2);
    // Eleven meters are more than two rivals: that is nearly what a bot reaches in an average match.
    expect(lines()).toMatchObject({ you: "Pushed it 11.0 m", bot2: "Splashed 2 rivals", bot4: "Splashed 2 rivals" });
  });

  it("repeats a job if a fighter is far better at it", () => {
    tubWith(["you", "bot2"], 100, 0.11);
    fall("bot1", "bot2", 1);
    expect(lines()).toMatchObject({ you: "Pushed it 11.0 m", bot2: "Pushed it 11.0 m" });
  });

  it("lets both teams be good at the same", () => {
    fall("bot1", "you", 3);
    fall("you", "bot1", 3);
    tubWith(["bot1", "bot3", "you"], 28 * SECOND); // a bit less than three rivals
    expect(lines()).toMatchObject({ you: "Splashed 3 rivals", bot1: "Splashed 3 rivals", bot3: "Stopped it for 28 s" });
  });
});
