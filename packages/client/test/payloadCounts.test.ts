import { describe, expect, it, vi } from "vitest";
import { createPayloadMatch, pickPayloadTeams, type PayloadEvent, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { createGameAnalytics } from "../src/analytics/analytics";
import type { SafeProps } from "../src/analytics/events";
import { createCounts } from "../src/payload/counts";
import { YOU } from "../src/payload/solo";

/** The counts of one visit, with everything that leaves the page. */
function setup() {
  const sent: Array<[string, SafeProps]> = [];
  const saved = new Map<string, string>();
  const analytics = createGameAnalytics({
    storage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => void saved.set(k, v), removeItem: (k) => void saved.delete(k) },
    transport: { add: (event, _, props) => void sent.push([event, props]), flush: vi.fn() },
    appEnv: "staging",
    deviceType: "touch",
    now: () => 1_000_000,
    uuid: () => "id",
  });
  return { sent, counts: createCounts(analytics) };
}

const newMatch = (seed: number) => createPayloadMatch(seed, pickPayloadTeams(seed, { id: YOU, nickname: "Ann", character: "monkey" }), 0);
/** The player's team pushed first, for 60 seconds. */
function ended(match: PayloadMatch, mine: number, theirs: number): PayloadMatch {
  return { ...match, phase: "over", results: [{ team: 0, home: false, meters: mine, seconds: 60 }, { team: 1, home: false, meters: theirs, seconds: 41.3 }] };
}
const skill = (playerId: string) => ({ type: "skillUsed", playerId }) as PayloadEvent;

describe("the play counts of Big Splash", () => {
  it("sends the events of a normal match under its own mode, and no nickname", () => {
    const { sent, counts } = setup();
    const match = newMatch(1);
    counts.start(match);
    counts.frame(match, 20, [{ match, events: [skill(YOU), skill("somebody else")] }]);
    counts.frame(match, 20, [{ match, events: [skill(YOU)] }]);
    counts.frame(ended(match, 9, 12), 20, []);

    const always = { session_id: "id", app_env: "staging", $process_person_profile: false, $geoip_disable: true, $ip: "0.0.0.0" };
    const facts = { mode: "big_splash", character: "monkey", humans_count: 1, bots_count: 5, match_number: 1 };
    expect(sent).toEqual([
      ["session_start", { device_type: "touch", ...always }],
      ["match_start", { ...facts, is_rematch: false, via_invite: false, ...always }],
      ["match_end", {
        ...facts, placement: 2, draw: false, duration_ms: 101_300, winner_is_bot: true,
        fps_avg: 50, fps_p10: 50, skills_used: 2, rocks_thrown: 0, rocks_hit: 0, ...always,
      }],
    ]);
  });

  it.each([
    ["a win", 12, 9, { placement: 1, draw: false, winner_is_bot: false }],
    ["a draw", 9, 9, { placement: 1, draw: true, winner_is_bot: false }],
    ["a loss", 9, 12, { placement: 2, draw: false, winner_is_bot: true }],
  ])("tells %s", (_, mine, theirs, props) => {
    const { sent, counts } = setup();
    counts.start(newMatch(1));
    counts.frame(ended(newMatch(1), mine, theirs), 20, []);
    expect(sent.at(-1)).toEqual(["match_end", expect.objectContaining(props)]);
  });

  it("counts a match once, and starts again from zero with the next one", () => {
    const { sent, counts } = setup();
    counts.start(newMatch(1));
    counts.frame(newMatch(1), 20, [{ match: newMatch(1), events: [skill(YOU)] }]);
    for (let i = 0; i < 3; i++) counts.frame(ended(newMatch(1), 9, 12), 20, []);
    counts.rematchClicked();
    counts.start(newMatch(2));
    counts.frame(ended(newMatch(2), 9, 12), 10, []);
    expect(sent.map(([event]) => event)).toEqual(["session_start", "match_start", "match_end", "rematch_clicked", "match_start", "match_end"]);
    expect(sent[3]![1]).toMatchObject({ mode: "big_splash" });
    expect(sent[4]![1]).toMatchObject({ match_number: 2, is_rematch: true });
    expect(sent[5]![1]).toMatchObject({ skills_used: 0, fps_avg: 100 });
  });
});
