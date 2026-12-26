import { describe, expect, it } from "vitest";
import { TileState } from "@splash-sumo/shared";
import { createPayloadTiles } from "@splash-sumo/shared/src/payload";
import { tileLook } from "../src/payload/floor";

const whole = createPayloadTiles()[0]!;
const STILL = { sunk: 0, split: 0, visible: true };

describe("how a payload tile looks", () => {
  it("stands still at the start of a round", () => {
    for (const time of [0, 100, 5000]) expect(tileLook(whole, time)).toEqual(STILL);
  });

  it("shows a bright split before it sinks, and nothing about it moves or blinks", () => {
    const cracking = { ...whole, state: TileState.WARNING, changedAtMs: 4000 };
    for (const time of [4000, 4001, 4500, 4999]) expect(tileLook(cracking, time)).toEqual({ ...STILL, split: 1 });
  });

  it("sinks faster and faster, falls out of sight, and comes back up quickly", () => {
    const heights = (state: TileState, times: number[]) => times.map((t) => tileLook({ ...whole, state, changedAtMs: 5000 }, 5000 + t).sunk);
    const [start, half, end] = heights(TileState.SINKING, [0, 200, 400]);
    expect(start).toBe(0);
    expect(half).toBeLessThan(end! / 2);
    const [gone, lower] = heights(TileState.GONE, [0, 300]);
    expect(gone).toBeCloseTo(end!);
    expect(lower).toBeGreaterThan(gone!);
    expect(tileLook({ ...whole, state: TileState.GONE, changedAtMs: 5000 }, 5600).visible).toBe(false);
    const [low, higher, back] = heights(TileState.SOLID, [0, 100, 250]);
    expect(low).toBeCloseTo(end!);
    expect(higher).toBeLessThan(low!);
    expect(back).toBe(0);
  });
});
