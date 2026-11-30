import { describe, expect, it } from "vitest";
import { statLines } from "../src/matchStats";
import { EliminationCause, type MatchResult } from "../src/types";

describe("statLines", () => {
  const result: MatchResult = {
    draw: false,
    winnerId: "a",
    durationMs: 61000,
    placements: [
      { playerId: "a", place: 1, cause: EliminationCause.NONE, byId: null },
      { playerId: "b", place: 2, cause: EliminationCause.SHOVE, byId: "a" },
      { playerId: "c", place: 3, cause: EliminationCause.SHOVE, byId: "a" },
      { playerId: "d", place: 4, cause: EliminationCause.ERUPTION, byId: null },
    ],
  };

  it("produces one line per placement with causes and shove counts", () => {
    const lines = statLines(result);
    expect(lines).toEqual([
      { playerId: "a", place: 1, players: 4, draw: false, cause: "survived", shovesDealt: 2, durationMs: 61000 },
      { playerId: "b", place: 2, players: 4, draw: false, cause: "shove", shovesDealt: 0, durationMs: 61000 },
      { playerId: "c", place: 3, players: 4, draw: false, cause: "shove", shovesDealt: 0, durationMs: 61000 },
      { playerId: "d", place: 4, players: 4, draw: false, cause: "eruption", shovesDealt: 0, durationMs: 61000 },
    ]);
  });

  it("rounds the duration to whole ms (ticks are 1000/30 ms; the database column is an integer)", () => {
    const lines = statLines({ ...result, durationMs: 18133.333333333336 });
    expect(lines.every((l) => l.durationMs === 18133)).toBe(true);
  });

  it("maps floor and lava rock, and copies draw", () => {
    const lines = statLines({
      draw: true,
      winnerId: null,
      durationMs: 5,
      placements: [
        { playerId: "x", place: 1, cause: EliminationCause.FLOOR, byId: null },
        { playerId: "y", place: 1, cause: EliminationCause.LAVA_ROCK, byId: "x" },
      ],
    });
    expect(lines.map((l) => [l.cause, l.draw, l.shovesDealt])).toEqual([
      ["floor", true, 0],
      ["lava_rock", true, 0],
    ]);
  });
});
