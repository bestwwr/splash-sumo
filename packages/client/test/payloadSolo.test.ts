import { describe, expect, it, vi } from "vitest";
import { CONFIG } from "@splash-sumo/shared";
import * as rules from "@splash-sumo/shared/src/payload";
import { createSoloMatches, PAUSE_MS, YOU, type Me, type Moment, type SoloMatches } from "../src/payload/solo";

// Only to see which bots a match gets.
vi.mock("@splash-sumo/shared/src/payload", async (original) => {
  const real = await original<typeof rules>();
  return { ...real, createPayloadBots: vi.fn(real.createPayloadBots) };
});

const PLAYER = { nickname: "Player", character: "monkey" } as const;
const NOTHING = { dirX: 0, dirZ: 0, skill: false };
const FRAME_MS = 1000 / 60;
const COUNTDOWN = CONFIG.SOLO_COUNTDOWN_MS;

function newMatches(player: () => Me = () => PLAYER): SoloMatches {
  let seed = 7;
  return createSoloMatches(player, () => seed++);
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

  it("starts the second round by itself, after a pause, in every match", () => {
    const matches = newMatches();
    const phase = () => matches.frame().phase;
    for (const first of [0, 1]) {
      const { seed, round } = matches.frame();
      expect(round.pushing).toBe(first); // the player's team in the first match, and then they take turns
      let pause = 0;
      playUntil(matches, () => pause > 0 && phase() === "round", () => (pause += phase() === "break" ? FRAME_MS : 0));
      expect(pause).toBeGreaterThan(PAUSE_MS - 2 * FRAME_MS);
      expect(matches.countdown()).toBe(3);
      expect(matches.frame()).toMatchObject({ seed, round: { pushing: 1 - first } });
      playUntil(matches, () => phase() === "over");
      matches.rematch();
    }
  }, 30_000);

  it("waits after the match until the player wants another one, maybe with another fighter, against other bots", () => {
    let player: Me = PLAYER;
    const matches = newMatches(() => player);
    const first = matches.frame();
    playUntil(matches, () => rules.winnerOf(matches.frame()) !== null, () => {
      if (matches.frame().round.timeMs < 1000) matches.rematch(); // too early
    });
    playUntil(matches, () => matches.frame().phase === "over");
    expect(matches.frame().seed).toBe(first.seed);
    for (let ms = 0; ms < 2 * PAUSE_MS; ms += FRAME_MS) matches.advance(FRAME_MS, NOTHING);
    const end = matches.frame();
    expect(end.phase).toBe("over");
    expect(matches.countdown()).toBe(null);

    player = { ...PLAYER, character: "turtle" };
    matches.rematch();
    const next = matches.frame();
    expect(next).toMatchObject({ phase: "round", results: [], round: { pushing: 1, timeMs: 0, tubAt: 0 } });
    expect(next.setups[0]).toMatchObject({ id: YOU, character: "turtle" });
    expect(next.seed).not.toBe(first.seed);
    expect(matches.countdown()).toBe(3);
    const [, , step] = vi.mocked(rules.createPayloadBots).mock.lastCall!;
    expect(step).toBe(rules.nextStep(rules.PAYLOAD.FIRST_STEP, rules.winnerOf(end)!));
    expect(step).not.toBe(rules.PAYLOAD.FIRST_STEP);
  }, 30_000);

  it("does not make the player wait until the tub of the winners has ridden home", () => {
    const matches = newMatches();
    const phase = () => matches.frame().phase;
    playUntil(matches, () => phase() === "ride", () => {
      if (phase() === "over") matches.rematch();
    });
    matches.rematch();
    expect(phase()).toBe("round");
    expect(matches.countdown()).toBe(3);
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

  it("knows what each fighter did best in this match", () => {
    const matches = newMatches();
    const over = () => matches.frame().phase === "over";
    for (let i = 0; i < 2; i++) {
      expect([...matches.highlights().values()]).toEqual(Array(6).fill("Never fell once"));
      const splashes: Record<string, number> = {};
      playUntil(matches, over, (moments) => {
        for (const e of moments.flatMap(({ events }) => events)) {
          if (e.type === "eliminated" && e.byId) splashes[e.byId] = (splashes[e.byId] ?? 0) + 1;
        }
      });
      const lines = [...matches.highlights()];
      expect(lines.map(([id]) => id)).toEqual(matches.frame().setups.map(({ id }) => id));
      const shown = lines.filter(([, line]) => line.startsWith("Splashed"));
      expect(shown.length).toBeGreaterThan(0);
      for (const [id, line] of shown) expect(line).toBe(`Splashed ${splashes[id]} ${splashes[id] === 1 ? "rival" : "rivals"}`);
      expect(lines.some(([, line]) => line.startsWith("Pushed"))).toBe(true);
      expect(lines.some(([, line]) => line.startsWith("Stopped"))).toBe(true);
      matches.rematch();
    }
  }, 30_000);

  it("knows the player", () => {
    const [me] = newMatches().frame().setups;
    expect(me).toMatchObject({ id: YOU, team: 0, ...PLAYER });
  });
});
