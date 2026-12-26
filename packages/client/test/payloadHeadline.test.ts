import { describe, expect, it } from "vitest";
import { createPayloadMatch, PAYLOAD, pickPayloadTeams, winnerOf, type PayloadMatch, type RoundResult, type Team } from "@splash-sumo/shared/src/payload";
import { headlineOf } from "../src/payload/headline";

const [US, THEM] = [0, 1] as const;
const TEAMS = pickPayloadTeams(1, { id: "you", nickname: "Player", character: "monkey" });

const home = (team: Team, seconds: number): RoundResult => ({ team, home: true, meters: PAYLOAD.PATH_LENGTH, seconds });
const stopped = (team: Team, meters: number, seconds = 60): RoundResult => ({ team, home: false, meters, seconds });

function matchWith(phase: PayloadMatch["phase"], ...results: RoundResult[]): PayloadMatch {
  return { ...createPayloadMatch(1, TEAMS, results.at(-1)?.team ?? US), phase, results };
}

describe("the headline of the payload mode", () => {
  it("is not there while a round is on", () => {
    expect(headlineOf(matchWith("round"))).toBe(null);
    expect(headlineOf(matchWith("round", home(US, 47)))).toBe(null);
  });

  it.each<[RoundResult, string, string, Team]>([
    [home(US, 47), "You got home in 47.0 s", "Next, you guard.", US],
    [home(THEM, 38.4), "They got home in 38.4 s", "Next, you push.", THEM],
    [stopped(US, 17.3), "You pushed it 17.3 m", "Next, you guard.", US],
    // Whoever has held the rivals gets the praise.
    [stopped(THEM, 9), "You stopped it at 9.0 m", "Next, you push.", US],
  ])("says after the first round what it was like for the player: %o", (first, title, text, by) => {
    expect(headlineOf(matchWith("break", first))).toEqual({ title, text, by });
  });

  it.each<[string, RoundResult, RoundResult, string, string]>([
    ["had a faster way home", home(THEM, 47), home(US, 39.9), "Your team wins!", "You got home 7.1 s faster."],
    ["were too slow", home(US, 47), home(THEM, 47.1), "Your team wins!", "You got home 0.1 s faster."],
    ["had to beat a distance", stopped(THEM, 12), stopped(US, 12.1), "Your team wins!", "You pushed past the towels."],
    ["had to beat a distance, and got home at once", stopped(US, 19.9), home(THEM, 58), "Rivals win!", "They pushed past the towels."],
    ["came less far", stopped(THEM, 12), stopped(US, 11.9), "Rivals win!", "They stopped the tub before the towels."],
    ["did not get home in time", home(US, 47), stopped(THEM, 19.9, 47.1), "Your team wins!", "You held the tub for 47.0 s."],
  ])("names the winner of a match, and why, when the second ones %s", (_, first, second, title, text) => {
    const match = matchWith("over", first, second);
    expect(headlineOf(match)).toEqual({ title, text, by: winnerOf(match) });
  });

  it("names the winner as soon as the tub has passed the mark, before it has ridden home", () => {
    const results = [stopped(US, 12), stopped(THEM, 12.1)];
    expect(headlineOf(matchWith("ride", ...results))).toEqual(headlineOf(matchWith("over", ...results)));
  });

  it("says why nobody has won", () => {
    expect(headlineOf(matchWith("over", home(US, 47), home(THEM, 47)))).toEqual({ title: "Draw!", text: "Both tubs were just as fast.", by: null });
    expect(headlineOf(matchWith("over", stopped(US, 12), stopped(THEM, 12)))).toEqual({ title: "Draw!", text: "Both tubs came just as far.", by: null });
  });
});
