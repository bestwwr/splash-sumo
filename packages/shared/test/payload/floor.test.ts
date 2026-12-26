import { describe, expect, it } from "vitest";
import { warnTile } from "../../src/collapse";
import { CONFIG } from "../../src/config";
import { hexToWorld } from "../../src/hex";
import { createPayloadTiles, isPath, pathPoint, PAYLOAD, updatePayloadFloor, type PayloadFloor } from "../../src/payload";
import { SkillPhase, TileState, type Player, type Tile } from "../../src/types";
import { makePlayer } from "../helpers";

const newFloor = (seed: number): PayloadFloor => ({ rng: seed, tiles: createPayloadTiles(), nextCrackAtMs: PAYLOAD.CRACK_FIRST_MS });
const timeOf = (tick: number): number => (tick * 1000) / CONFIG.TICK_HZ;

/** Runs the floor for 70 s while the tub rolls from the start to the finish. Reports every tile that changes. */
function run(seed: number, onChange: (t: Tile, from: TileState, nowMs: number, tub: { x: number; z: number }) => void): void {
  const floor = newFloor(seed);
  const before = floor.tiles.map((t) => t.state);
  for (let tick = 1; tick <= 70 * CONFIG.TICK_HZ; tick++) {
    const tub = pathPoint((PAYLOAD.PATH_LENGTH * tick) / (70 * CONFIG.TICK_HZ));
    updatePayloadFloor(floor, tub, [], timeOf(tick));
    floor.tiles.forEach((t, i) => {
      if (t.state !== before[i]) onChange(t, before[i]!, timeOf(tick), tub);
      before[i] = t.state;
    });
  }
}

describe("cracks", () => {
  it("one tile a second from 4 s on, close to the tub, and never the path (20 seeds)", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const cracks: number[] = [];
      const cracked = new Set<Tile>();
      run(seed, (t, _from, nowMs, tub) => {
        expect(isPath(t)).toBe(false);
        if (t.state !== TileState.WARNING) return;
        const middle = hexToWorld(t);
        expect(Math.hypot(middle.x - tub.x, middle.z - tub.z)).toBeLessThan(6);
        cracks.push(nowMs);
        cracked.add(t);
      });
      expect(cracks).toEqual(Array.from({ length: 67 }, (_, i) => 4000 + i * 1000));
      expect(cracked.size).toBeGreaterThan(30); // spread over the floor, not the same few tiles
    }
  }, 30_000);

  it("warn for 1 s, sink for 0.4 s, and are whole again 8 s later", () => {
    const changes = new Map<Tile, { state: TileState; nowMs: number }>();
    let returns = 0;
    run(1, (t, from, nowMs) => {
      const last = changes.get(t);
      if (last) {
        expect(from).toBe(last.state);
        const [next, afterMs] = {
          [TileState.WARNING]: [TileState.SINKING, 1000],
          [TileState.SINKING]: [TileState.GONE, 400],
          [TileState.GONE]: [TileState.SOLID, 8000],
          [TileState.SOLID]: [TileState.WARNING, 0],
        }[from]!;
        expect(t.state).toBe(next);
        expect(nowMs - last.nowMs).toBeGreaterThanOrEqual(afterMs! - 0.001);
        if (from !== TileState.SOLID) expect(nowMs - last.nowMs).toBeLessThan(afterMs! + CONFIG.TICK_MS);
        if (from === TileState.GONE) returns++;
      }
      changes.set(t, { state: t.state, nowMs });
    });
    expect(returns).toBeGreaterThan(50);
  });

  it("are the same for the same seed, and different for another", () => {
    const list = (seed: number): string => {
      const out: string[] = [];
      run(seed, (t, _from, nowMs) => out.push(`${nowMs} ${t.q},${t.r} ${t.state}`));
      return out.join("\n");
    };
    expect(list(7)).toBe(list(7));
    expect(list(7)).not.toBe(list(8));
  });

  it("take the last whole tile near the tub, and wait for the next second when there is none", () => {
    const floor = newFloor(1);
    const fromTub = (t: Tile): number => Math.hypot(hexToWorld(t).x, hexToWorld(t).z);
    const [last, ...others] = floor.tiles.filter((t) => !isPath(t)).sort((a, b) => fromTub(a) - fromTub(b));
    for (const t of others) warnTile(t, 3500);
    updatePayloadFloor(floor, pathPoint(0), [], 4000);
    expect(last!.state).toBe(TileState.WARNING);
    updatePayloadFloor(floor, pathPoint(0), [], 5000);
    expect(floor.nextCrackAtMs).toBe(6000);
  });
});

describe("a sunk tile that wants to come back", () => {
  /** A floor with one hole that is due back, and somebody placed around it. */
  function due(place: (x: number, z: number) => Player): { hole: Tile; floor: PayloadFloor; tick: (p: Player) => void; player: Player } {
    const floor = { ...newFloor(1), nextCrackAtMs: Infinity };
    const hole = floor.tiles.find((t) => !isPath(t))!;
    hole.state = TileState.GONE;
    hole.changedAtMs = 10_000;
    const middle = hexToWorld(hole);
    const tick = (p: Player): void => updatePayloadFloor(floor, pathPoint(0), [p], 18_000);
    return { hole, floor, tick, player: place(middle.x, middle.z) };
  }

  it.each<[string, (x: number, z: number) => Player]>([
    ["is falling through the hole", (x, z) => makePlayer("p", x, z, { fallingMs: 200 })],
    ["dashes over the hole", (x, z) => makePlayer("p", x + 0.3, z, { skillPhase: SkillPhase.ACTIVE, character: "monkey" })],
    ["stands at the edge and leans over it", (x, z) => makePlayer("p", x + 1, z)],
  ])("waits while a fighter %s, and comes back after that", (_what, place) => {
    const { hole, tick, player } = due(place);
    tick(player);
    expect(hole.state).toBe(TileState.GONE);
    player.x += 5;
    tick(player);
    expect(hole).toMatchObject({ state: TileState.SOLID, changedAtMs: 18_000 });
  });

  it("does not wait for a fighter in the middle of the next tile, or for one who is out", () => {
    const next = due((x, z) => makePlayer("p", x + CONFIG.TILE_WIDTH, z));
    next.tick(next.player);
    expect(next.hole.state).toBe(TileState.SOLID);
    const out = due((x, z) => makePlayer("p", x, z, { alive: false }));
    out.tick(out.player);
    expect(out.hole.state).toBe(TileState.SOLID);
  });
});
