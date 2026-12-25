import { describe, expect, it, vi } from "vitest";
import { CONFIG } from "@splash-sumo/shared";
import * as rules from "@splash-sumo/shared/src/payload";
import { createSoloMatches, PAUSE_MS, YOU, type Moment, type SoloMatches } from "../src/payload/solo";

// Only to see which bots a match gets.
vi.mock("@splash-sumo/shared/src/payload", async (original) => {
  const real = await original<typeof rules>();
  return { ...real, createPayloadBots: vi.fn(real.createPayloadBots) };
});

const PLAYER = { nickname: "Player", character: "monkey" } as const;
const NOTHING = { dirX: 0, dirZ: 0, skill: false };
const FRAME_MS = 1000 / 60;
const COUNTDOWN = CONFIG.SOLO_COUNTDOWN_MS;

function newMatches(): SoloMatches {
  let seed = 7;
  return createSoloMatches(PLAYER, () => seed++);
}

/** Frame by frame, until `isDone`. */
function playUntil(matches: SoloMatches, isDone: () => boolean, onFrame: (moments: Moment[]) => void = () => {}): void {
  while (!isDone()) onFrame(matches.advance(FRAME_MS, NOTHING));
}

describe("payload matches against bots", () => {
  it("counts down before the round, and everyone waits", () => {
    const matches = newMatches();
    const start = matches.frame();
    const counts = [];
    for (let ms = 0; ms < COUNTDOWN; ms += 500) {
      counts.push(matches.countdown());
      expect(matches.frame()).toEqual(start);
      matches.advance(500, { ...NOTHING, dirX: 1 });
    }
    expect(counts).toEqual([3, 3, 2, 2, 1, 1]);
    expect(matches.countdown()).toBe("GO!");
    matches.advance(CONFIG.GO_DISPLAY_MS, NOTHING);
    expect(matches.countdown()).toBe(null);
    expect(matches.frame()).not.toEqual(start);
  });

  it("plays equally fast at every frame rate, and does not catch up after a long frame", () => {
    const secondsAfter = (frameMs: number) => {
      const matches = newMatches();
      matches.advance(COUNTDOWN, NOTHING);
      const from = matches.frame().round.timeMs;
      for (let ms = 0; ms < 2000; ms += frameMs) matches.advance(frameMs, NOTHING);
      return (matches.frame().round.timeMs - from) / 1000;
    };
    for (const fps of [30, 60, 144]) expect(secondsAfter(1000 / fps)).toBeCloseTo(2, 1);
    expect(secondsAfter(1000)).toBeLessThan(0.3);
  });

  it("goes from round to round and from match to match by itself, after a pause", () => {
    const matches = newMatches();
    const rounds = [matches.frame()];
    const pauses: number[] = [];
    let pause = 0;
    playUntil(matches, () => rounds.length === 3, () => {
      const match = matches.frame();
      if (match.phase !== "round") pause += FRAME_MS;
      else if (pause > 0) {
        pauses.push(pause);
        pause = 0;
        rounds.push(match);
        expect(matches.countdown()).toBe(3);
      }
    });
    for (const ms of pauses) expect(ms).toBeGreaterThan(PAUSE_MS - FRAME_MS);
    // The player's team begins, and then the sides swap. In the next match the rivals begin.
    expect(rounds.map((m) => m.round.pushing)).toEqual([0, 1, 1]);
    expect(rounds[1]!.seed).toBe(rounds[0]!.seed);
    expect(rounds[2]!.seed).not.toBe(rounds[0]!.seed);
    const [first, next] = vi.mocked(rules.createPayloadBots).mock.calls.slice(-2).map(([, , step]) => step);
    expect(first).toBe(rules.PAYLOAD.FIRST_STEP);
    expect(next).not.toBe(first);
  }, 30_000);

  it("puts whoever comes back at the new place at once", () => {
    const matches = newMatches();
    let returns = 0;
    playUntil(matches, () => returns === 3, (moments) => {
      for (const { events, match } of moments) {
        for (const e of events) {
          if (e.type !== "returned") continue;
          returns++;
          const at = (m: rules.PayloadMatch) => m.round.players.find((p) => p.id === e.playerId)!;
          expect(at(matches.frame()).x).toBe(at(match).x);
          expect(at(matches.frame()).z).toBe(at(match).z);
        }
      }
    });
  }, 30_000);

  it("knows the player", () => {
    const [me] = newMatches().frame().setups;
    expect(me).toMatchObject({ id: YOU, team: 0, ...PLAYER });
  });
});
