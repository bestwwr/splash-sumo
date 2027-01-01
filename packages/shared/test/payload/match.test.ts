import { describe, expect, it } from "vitest";
import { CONFIG } from "../../src/config";
import {
  createPayloadMatch,
  createPayloadRound,
  isPath,
  PAYLOAD,
  rowAcross,
  startSecondRound,
  stepPayloadMatch,
  timeLeft,
  winnerOf,
  type PayloadEvent,
  type PayloadMatch,
  type PayloadPlayer,
  type PayloadRound,
  type RoundResult,
  type Team,
} from "../../src/payload";
import { SkillPhase, type Inputs } from "../../src/types";
import { around, matchAt, randomThumbs, TEAMS } from "./helpers";

const SECOND = CONFIG.TICK_HZ;
/** Who is at the tub, and what is special about them. */
type AtTub = Partial<Record<string, Partial<PayloadPlayer>>>;

/** The same in the second round. The other team has got this far, or it was home after this time. */
function chaseAt(first: { meters: number } | { seconds: number }, ...now: Parameters<typeof matchAt>): PayloadMatch {
  const result: RoundResult = { team: 1, home: "seconds" in first, meters: 20, seconds: 60, ...first };
  return { ...matchAt(...now), results: [result] };
}

/** Play until the round is over. Whoever is not at the tub in a tick stands far away: a pusher at the start, a defender behind the finish. */
function playRound(match: PayloadMatch, atTub: (seconds: number) => AtTub): PayloadMatch {
  const rows = [rowAcross(PAYLOAD.PUSHERS_START, "ahead"), rowAcross(PAYLOAD.DEFENDERS_RETURN, "back")];
  const away = TEAMS.map(({ team }) => rows[team]!.shift()!);
  while (match.phase === "round") {
    const there = atTub((match.round.tick + 1) / SECOND);
    const players = match.round.players.map((p, i) => {
      const place = p.id in there ? around(match.round.tubAt, i * 60, 1.7) : { x: away[i]!.x, z: away[i]!.z };
      return { ...p, vx: 0, vz: 0, ...place, ...there[p.id] };
    });
    match = stepPayloadMatch({ ...match, round: { ...match.round, players } }, {}).state;
  }
  return match;
}
const nobody = (): AtTub => ({});
const oneStays = (): AtTub => ({ you: {} });
const allStay = (): AtTub => ({ you: {}, bot2: {}, bot4: {} });

/** What happens in the seconds after this. */
function playOn(match: PayloadMatch, seconds: number, inputs: Inputs = {}): { matches: PayloadMatch[]; events: PayloadEvent[] } {
  const matches = [match];
  const events: PayloadEvent[] = [];
  for (let tick = 1; tick <= seconds * SECOND; tick++) {
    const next = stepPayloadMatch(matches.at(-1)!, inputs);
    matches.push(next.state);
    events.push(...next.events);
  }
  return { matches, events };
}

describe("two rounds", () => {
  it.each([0, 1] as const)("team %i begins with the tub, and then they swap sides", (pushing) => {
    const start = createPayloadMatch(5, TEAMS, pushing);
    expect(start).toMatchObject({ phase: "round", results: [], round: createPayloadRound(5, TEAMS, pushing) });
    const thumbs = randomThumbs(5);
    let match = start;
    while (match.phase === "round") match = stepPayloadMatch(match, thumbs(match.round.tick, match.round)).state;
    expect(match).toMatchObject({ phase: "break", results: [{ team: pushing }] });
    expect(winnerOf(match)).toBeNull();

    // Whatever happened in the first round: everyone is at a start line again, and the floor is whole.
    const second = startSecondRound(match);
    const other = pushing === 0 ? 1 : 0;
    expect(second).toEqual({ ...start, round: createPayloadRound(5, TEAMS, other), results: match.results });
    expect(winnerOf(second)).toBeNull();
  });

  it("the second round only starts after the first one", () => {
    for (const phase of ["round", "ride", "over"] as const) {
      const match = { ...matchAt(10, 8), phase };
      expect(startSecondRound(match)).toBe(match);
    }
  });
});

describe("the end of a round", () => {
  it.each<[string, [number, number][], number]>([
    ["no pusher was there", [], 60],
    ["the last pusher left just before the time was up", [[50, 59.97]], 60],
    ["a pusher comes when the time is already up", [[60.01, 65]], 60],
    ["a pusher is there when the time is up, and leaves", [[50, 60]], 61],
    ["a pusher stays 3 s longer", [[50, 63]], 64],
    ["a pusher leaves, but is back within a second", [[50, 61], [61.9, 63]], 64],
    ["a pusher leaves, and is back too late", [[50, 61], [62.1, 65]], 62],
    ["a pusher stays", [[50, 99]], 70],
    ["a pusher leaves just before the extra time is up", [[50, 69.5]], 70],
  ])("%s %j: it ends after %d s", (_, visits, seconds) => {
    const isThere = (now: number) => visits.some(([from, to]) => now >= from && now <= to);
    const end = playRound(matchAt(55, 8), (now) => (isThere(now) ? { you: {} } : {}));
    expect(end.round.timeMs).toBe(seconds * 1000);
    expect(end).toMatchObject({ phase: "break", results: [{ team: 0, home: false, seconds }] });
  });

  it.each<[string, AtTub, number]>([
    ["a pusher and more defenders", { you: {}, bot1: {}, bot3: {} }, 70],
    ["only defenders", { bot1: {}, bot3: {} }, 60],
    ["a pusher who has been back for less than a second", { you: { protectedUntilMs: 99_000 } }, 60],
    ["a pusher who falls", { you: { fallingMs: 0 } }, 60],
  ])("with %s at the tub, it ends after %d s", (_, there, seconds) => {
    expect(playRound(matchAt(55, 8), () => there).round.timeMs).toBe(seconds * 1000);
  });

  it.each([30, 65])("the tub is home: it ends at once, also in the extra time (%d s)", (seconds) => {
    const end = playRound(matchAt(seconds - 0.5, 19.8), oneStays);
    expect(end).toMatchObject({ phase: "break", round: { tubAt: 20 }, results: [{ team: 0, home: true, meters: 20 }] });
    expect(end.round.timeMs).toBeLessThan(seconds * 1000);
  });

  it("the result is cut to one decimal: what is not quite there does not count", () => {
    for (const [tubAt, meters] of [[8, 8], [8.09, 8], [8.1, 8.1], [19.99, 19.9]] as const) {
      expect(playRound(matchAt(59, tubAt), nobody).results).toEqual([{ team: 0, home: false, meters, seconds: 60 }]);
    }
  });
});

describe("the second round, when the first tub did not get home", () => {
  it.each([0, 7.5, 12.3, 19.8])("ends as soon as the tub is past the mark of %d m", (mark) => {
    const end = playRound(chaseAt({ meters: mark }, 30, mark), oneStays);
    expect(end.phase).toBe("ride");
    expect(end.results[1]).toMatchObject({ team: 0, home: false });
    expect(end.results[1]!.meters).toBeCloseTo(mark + 0.1, 9);
    // Not a tick too late: one tick before, the tub was not past it.
    expect(end.round.tubAt - mark).toBeGreaterThan(0.1 - 1e-9);
    expect(end.round.tubAt - mark).toBeLessThan(0.1 + 1 / SECOND);
    expect(winnerOf(end)).toBe(0);
  });

  it("a mark of 19.9 m can only be passed by getting home", () => {
    const end = playRound(chaseAt({ meters: 19.9 }, 30, 19.9), oneStays);
    expect(end).toMatchObject({ phase: "over", round: { tubAt: 20 }, results: [{}, { home: true }] });
    expect(winnerOf(end)).toBe(0);
  });

  it.each([
    [12.2, 1],
    [12.29, 1],
    [12.3, "draw"],
    [12.39, "draw"],
  ])("a mark of 12.3 m, and the time is up with the tub at %d m: %s", (tubAt, winner) => {
    const end = playRound(chaseAt({ meters: 12.3 }, 59, tubAt), nobody);
    expect(end).toMatchObject({ phase: "over", round: { timeMs: 60_000 } });
    expect(winnerOf(end)).toBe(winner);
  });

  it("nobody moved the tub: a draw", () => {
    expect(winnerOf(playRound(chaseAt({ meters: 0 }, 59, 0), nobody))).toBe("draw");
  });

  it("has extra time too", () => {
    const there: AtTub = { you: {}, bot1: {} };
    const end = playRound(chaseAt({ meters: 12.3 }, 59, 12.3), (now) => (now <= 65 ? there : {}));
    expect(end).toMatchObject({ phase: "over", round: { timeMs: 66_000 } });
    expect(winnerOf(end)).toBe("draw");
  });
});

describe("the second round, when the first tub got home after 50.0 s", () => {
  it.each([
    [1499, 49.9, 0],
    [1500, 50, "draw"],
    [1502, 50, "draw"],
    [1503, 50.1, 1],
  ])("this one is home in tick %i, after %d s: %s", (tick, seconds, winner) => {
    const start = chaseAt({ seconds: 50 }, (tick - 1) / SECOND, 19.99);
    const end = playRound({ ...start, round: { ...start.round, tubSpeed: 0.6 } }, oneStays);
    expect(end).toMatchObject({ phase: "over", round: { tick, tubAt: 20 }, results: [{}, { team: 0, home: true, seconds }] });
    expect(winnerOf(end)).toBe(winner);
  });

  it("ends when it is too late for a draw", () => {
    const end = playRound(chaseAt({ seconds: 50 }, 45, 8), allStay);
    expect(end).toMatchObject({ phase: "over", round: { tick: 1503 }, results: [{}, { home: false }] });
    expect(winnerOf(end)).toBe(1);
  });

  it("no distance beats a tub that got home, however late", () => {
    const end = playRound(chaseAt({ seconds: 69.9 }, 59, 19.99), nobody);
    expect(end).toMatchObject({ phase: "over", round: { timeMs: 60_000 }, results: [{}, { meters: 19.9 }] });
    expect(winnerOf(end)).toBe(1);
  });

  it("in the extra time, the time to beat counts as well", () => {
    expect(playRound(chaseAt({ seconds: 64 }, 59, 8), oneStays).round.tick).toBe(1923); // 64.1 s
  });
});

describe("how much time is left", () => {
  it.each<[string, PayloadMatch, number]>([
    ["in the first round, until 60 s", matchAt(20, 5), 40_000],
    ["in the extra time, less than nothing", matchAt(63, 5), -3000],
    ["in the second round, until 60 s when the first tub did not get home", chaseAt({ meters: 12.3 }, 20, 5), 40_000],
    ["in the second round, or else until the time to beat", chaseAt({ seconds: 45.5 }, 20, 5), 25_500],
    ["in the second round, never more than 60 s", chaseAt({ seconds: 66 }, 20, 5), 40_000],
  ])("%s", (_, match, ms) => {
    expect(timeLeft(match)).toBe(ms);
  });
});

describe("after the end", () => {
  /** You and a rival are about to collide, another one is about to slam next to you, one fighter falls, and one is out. */
  const busy: Record<string, Partial<PayloadPlayer>> = {
    you: { ...around(7, 0, 0), vx: 5 },
    bot1: { ...around(8, 0, 0), vx: -5 },
    bot3: { ...around(7, 90, 1.5), character: "elephant", skillPhase: SkillPhase.WINDUP, skillPhaseMs: 100 },
    bot2: { x: 9, z: 12, fallingMs: 100 },
    bot4: { alive: false, eliminatedAtMs: 57_040 },
  };
  const everything = Object.fromEntries(TEAMS.map(({ id }) => [id, { seq: 0, dirX: 1, dirZ: 0.3, skill: true }]));
  const lastTick = 60 - 1 / SECOND;

  it("(while the round is on, a lot would happen)", () => {
    const { events } = playOn(matchAt(50, 12, busy), 5);
    expect(new Set(events.map((e) => e.type))).toEqual(new Set(["hit", "slamImpact", "eliminated", "returned"]));
    expect(events).toContainEqual(expect.objectContaining({ type: "slamImpact", hitIds: ["you"] }));
  });

  it.each([
    ["break", matchAt(lastTick, 12, busy)],
    ["over", chaseAt({ meters: 15 }, lastTick, 12, busy)],
    ["ride", chaseAt({ meters: 11.9 }, lastTick, 12, busy)],
  ])("(%s) the clock and the result stand, and nobody can do anything any more", (phase, last) => {
    const end = stepPayloadMatch(last, {}).state;
    expect(end.phase).toBe(phase);
    const { matches, events } = playOn(end, 5, everything);
    for (const m of matches) {
      expect(m.results).toBe(end.results);
      expect(m.round).toMatchObject({ tick: 1800, timeMs: 60_000, tiles: end.round.tiles });
      if (phase !== "ride") expect(m.round).toMatchObject({ tubAt: 12, tubSpeed: 0 });
    }
    // The slam still comes down, but it hits nobody. Whoever was falling is out, and nobody comes back.
    expect(events.map((e) => e.type)).toEqual(["slamImpact", "eliminated"]);
    expect(events[0]).toMatchObject({ playerId: "bot3", hitIds: [] });
    const { players } = matches.at(-1)!.round;
    expect(players.map((p) => p.alive)).toEqual([true, true, false, true, false, true]);
    for (const p of players) if (p.alive) expect(Math.hypot(p.vx, p.vz)).toBeLessThan(0.01);
  });

  it.each([0, 7.5, 12.3, 16.8, 18, 19.7])("the winning tub rides home in 3 s or less, but not slower than 1 m/s (mark: %d m)", (mark) => {
    const end = playRound(chaseAt({ meters: mark }, 30, mark), oneStays);
    const { matches } = playOn(end, 4);
    const ticks = matches.findIndex((m) => m.phase === "over");
    expect(matches.slice(0, ticks).every((m) => m.phase === "ride" && m.round.tubAt < 20)).toBe(true);
    expect(matches.slice(ticks).every((m) => m.phase === "over" && m.round.tubAt === 20)).toBe(true);
    const left = 20 - end.round.tubAt;
    expect(ticks / SECOND).toBeCloseTo(Math.min(3, left), 1);
    expect(winnerOf(matches.at(-1)!)).toBe(0);
    expect(matches.at(-1)!.round.tubSpeed).toBe(0);
  });

  it("whoever is in the way of the winning tub slides aside at 1 m/s or less, and never off the path", () => {
    for (const mark of [0, 7.5, 12.3]) {
      for (const aside of [-1, -0.3, 0, 0.3, 1]) {
        const { round, ...end } = playRound(chaseAt({ meters: mark }, 30, mark), oneStays);
        // Four stand in its way, and two behind it. Only the path is left.
        const spots = [1.4, 3.1, 4.8, 6.5].map((ahead) => around(mark + ahead, 90, aside)).concat(around(-3, 90, -1), around(-3, 90, 1));
        const players = round.players.map((p, i) => ({ ...p, vx: 0, vz: 0, ...spots[i]! }));
        const { matches, events } = playOn({ ...end, round: { ...round, players, tiles: round.tiles.filter(isPath) } }, 4);
        expect(events).toEqual([]); // nobody falls
        for (let tick = 1; tick < matches.length; tick++) {
          const [before, after] = [matches[tick - 1]!.round.players, matches[tick]!.round.players];
          for (const [i, p] of after.entries()) expect(Math.hypot(p.x - before[i]!.x, p.z - before[i]!.z)).toBeLessThan(1 / SECOND + 1e-9);
        }
        expect(matches.at(-1)!.phase).toBe("over");
      }
    }
  });
});

describe("whole matches", () => {
  /** A match with wandering thumbs. Returns the last state of both rounds, and the end. */
  function play(seed: number): { ends: PayloadRound[]; match: PayloadMatch } {
    const thumbs = randomThumbs(seed);
    const ends: PayloadRound[] = [];
    let match = createPayloadMatch(seed, TEAMS, (seed % 2) as Team);
    for (let tick = 1; match.phase !== "over"; tick++) {
      if (match.phase === "break") match = startSecondRound(match);
      const before = tick % 50 === 0 ? JSON.stringify(match) : null;
      const next = stepPayloadMatch(match, thumbs(tick, match.round)).state;
      if (before) expect(JSON.stringify(match)).toBe(before); // the state it was given stays as it was
      if (next.results.length > match.results.length) ends.push(next.round);
      match = next;
    }
    return { ends, match };
  }

  it("end in time, with the right winner", () => {
    /** One number for a result: home beats every distance, and then the time decides. */
    const value = ({ tubAt, timeMs }: PayloadRound): number => (tubAt === 20 ? 10_000 - Math.floor(timeMs / 100) : Math.floor(tubAt * 10));
    const winners = new Set<string>();
    // Eight matches, and more if it takes them to see both teams win.
    for (let seed = 1; seed <= 8 || winners.size < 2; seed++) {
      const { ends, match } = play(seed);
      const [first, second] = ends as [PayloadRound, PayloadRound];
      expect(match.results.map((r) => r.team)).toEqual([seed % 2, 1 - (seed % 2)]);
      expect(Math.max(first.timeMs, second.timeMs)).toBeLessThanOrEqual(70_000);
      const lead = value(second) - value(first);
      expect(winnerOf(match)).toBe(lead > 0 ? second.pushing : lead < 0 ? first.pushing : "draw");
      // Without a win, the second team has had all the time it was allowed to have.
      if (lead <= 0) expect(second.timeMs).toBeGreaterThanOrEqual(first.tubAt === 20 ? Math.min(first.timeMs, 60_000) : 60_000);
      winners.add(lead > 0 ? "second" : "first");
    }
  }, 30_000);

  it("play out the same for the same seed", () => {
    expect(play(3)).toEqual(play(3));
  });
});
