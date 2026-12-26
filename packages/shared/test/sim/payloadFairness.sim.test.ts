/**
 * The payload mode must be fair and must not get stuck. Seeded matches between two equal teams of bots, and the
 * teams take turns to begin with the tub. The aims, for medium bots:
 *
 * - The tub gets home in 30 to 50% of the first rounds. (A second round stops as soon as it is decided.)
 * - In 9 of 10 first rounds, the tub never stands still for 18 seconds.
 * - Each team, and the team that begins, wins 45 to 55% of the decided matches.
 * - A fighter is out for less than a fifth of the time.
 *
 * All of this is about the rounds themselves, without the set-up before each of them.
 *
 * Every limit below has 4 points more room. That is two standard errors with this many matches. Bots also decide
 * a little differently on another kind of processor (see D-PL-1), and that is like playing other matches.
 * Easy and hard bots are only printed, and so is how often a second round is over within 10 seconds.
 */
import { describe, expect, it } from "vitest";
import { isSetup, PAYLOAD, PayloadBot, pickPayloadTeams, winnerOf, type RoundResult, type Team } from "../../src/payload";
import type { BotDifficulty } from "../../src/types";
import { playBots } from "../payload/helpers";

declare const console: { log(...args: unknown[]): void };

const MATCHES = 600;
const PRINTED_MATCHES = 120;
/** Does not overlap the seeds of the other sims. */
const SEED_BASE = 30_000;
const STUCK_S = 18;
const ROOM = 0.04;

interface Match {
  begins: Team;
  winner: Team | "draw";
  first: RoundResult;
  second: RoundResult;
  /** The longest time that the tub stood still in the first round (seconds). */
  longestStop: number;
  /** The share of their time that the six are out. */
  out: number;
}

function playMatch(seed: number, level: BotDifficulty): Match {
  const begins: Team = seed % 2 === 0 ? 0 : 1;
  const player = { id: "you", nickname: "Player", character: PAYLOAD.FIGHTERS[seed % 3]! };
  const setups = pickPayloadTeams(seed, player).map((s) => ({ ...s, isBot: true }));
  const bots = setups.map((s, i) => new PayloadBot(s.id, level, seed * 1013 + i * 17 + 1));
  let [movedAtMs, longestStop, out, all] = [0, 0, 0, 0];
  const end = playBots(seed, setups, begins, bots, ({ round, phase, results }) => {
    if (isSetup(round)) {
      movedAtMs = 0;
      return;
    }
    all += round.players.length;
    out += round.players.filter((p) => !p.alive).length;
    if (results.length === 0 || phase === "break") {
      if (round.tubSpeed > 0) movedAtMs = round.timeMs;
      longestStop = Math.max(longestStop, (round.timeMs - movedAtMs) / 1000);
    }
  });
  const [first, second] = end.results;
  return { begins, winner: winnerOf(end)!, first: first!, second: second!, longestStop, out: out / all };
}

const share = <T>(list: readonly T[], is: (item: T) => boolean): number => list.filter(is).length / list.length;
const percent = (part: number): string => `${(part * 100).toFixed(1)}%`;

function measure(level: BotDifficulty, count: number) {
  const matches = Array.from({ length: count }, (_, k) => playMatch(SEED_BASE + k + 1, level));
  const decided = matches.filter((m) => m.winner !== "draw");
  const stops = matches.map((m) => m.longestStop).sort((a, b) => a - b);
  return {
    home: share(matches, (m) => m.first.home),
    middleStop: stops[Math.floor(count * 0.5)]!,
    longStop: stops[Math.floor(count * 0.9)]!,
    stuck: share(matches, (m) => m.longestStop >= STUCK_S),
    beginnersWin: share(decided, (m) => m.winner === m.begins),
    teamWins: share(decided, (m) => m.winner === 0),
    draws: count - decided.length,
    out: matches.reduce((sum, m) => sum + m.out, 0) / count,
    quick: share(matches, (m) => m.second.seconds < 10),
  };
}

describe("payload mode: two equal teams of bots", () => {
  const rows = [
    "| Bots | Matches | Tub home | Longest stop: usual, 9 of 10 under | 18 s or more | Team that begins wins | Team 0 wins | Draws | Out | Second round under 10 s |",
    "|---|---|---|---|---|---|---|---|---|---|",
  ];
  function print(level: BotDifficulty, count: number): ReturnType<typeof measure> {
    const m = measure(level, count);
    rows.push(
      `| ${level} | ${count} | ${percent(m.home)} | ${m.middleStop.toFixed(1)} s, ${m.longStop.toFixed(1)} s | ${percent(m.stuck)} | ` +
        `${percent(m.beginnersWin)} | ${percent(m.teamWins)} | ${m.draws} | ${percent(m.out)} | ${percent(m.quick)} |`,
    );
    console.log(rows.join("\n"));
    return m;
  }

  it("medium: the tub gets home often enough, does not get stuck, and nobody has the better side", () => {
    const m = print("medium", MATCHES);
    expect(m.home).toBeGreaterThan(0.3 - ROOM);
    expect(m.home).toBeLessThan(0.5 + ROOM);
    expect(m.stuck).toBeLessThan(0.1 + ROOM);
    for (const wins of [m.beginnersWin, m.teamWins]) {
      expect(wins).toBeGreaterThan(0.45 - ROOM);
      expect(wins).toBeLessThan(0.55 + ROOM);
    }
    expect(m.out).toBeLessThan(0.2 + ROOM);
  });

  it.each(["easy", "hard"] as const)("%s (printed, not checked)", (level) => {
    print(level, PRINTED_MATCHES);
  });
});
