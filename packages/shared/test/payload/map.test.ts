import { describe, expect, it } from "vitest";
import { HEX_DIRECTIONS, hexKey, worldToHex } from "../../src/hex";
import { createPayloadTiles, isPath, metersAlong, pathPoint, PAYLOAD, rowAcross } from "../../src/payload";
import { TileState, type Tile } from "../../src/types";

const tiles = createPayloadTiles();
const byKey = new Map(tiles.map((t) => [hexKey(t.q, t.r), t]));

function tileAt(x: number, z: number): Tile | undefined {
  const h = worldToHex(x, z);
  return byKey.get(hexKey(h.q, h.r));
}

/** Every 10 cm from the start to the finish. */
const everyTenCm = Array.from({ length: PAYLOAD.PATH_LENGTH * 10 + 1 }, (_, i) => i / 10);

/** Cut straight across the path at `s`: how many meters of path and of floor are there? */
function widthAt(s: number): { path: number; floor: number } {
  const p = pathPoint(s);
  let path = 0;
  let floor = 0;
  for (let cm = -500; cm <= 500; cm++) {
    const t = tileAt(p.x - (p.dirZ * cm) / 100, p.z + (p.dirX * cm) / 100);
    if (t) floor += 0.01;
    if (t && isPath(t)) path += 0.01;
  }
  return { path, floor };
}

/** The number of separate islands. */
function islands(all: Tile[]): number {
  const left = new Set(all.map((t) => hexKey(t.q, t.r)));
  let count = 0;
  for (const first of all) {
    if (!left.delete(hexKey(first.q, first.r))) continue;
    count++;
    const todo = [first];
    for (let t = todo.pop(); t; t = todo.pop()) {
      for (const d of HEX_DIRECTIONS) {
        const next = byKey.get(hexKey(t.q + d.q, t.r + d.r));
        if (next && left.delete(hexKey(next.q, next.r))) todo.push(next);
      }
    }
  }
  return count;
}

describe("the line that the tub follows", () => {
  it("is 20 m long, from the middle of the first tile to the middle of the last", () => {
    expect(PAYLOAD.PATH_LENGTH).toBe(20);
    expect(pathPoint(0)).toMatchObject({ x: 0, z: 0 });
    const finish = pathPoint(PAYLOAD.PATH_LENGTH);
    expect(Math.hypot(finish.x - PAYLOAD.FINISH_X, finish.z)).toBeLessThan(0.05);
    expect(tileAt(PAYLOAD.FINISH_X, 0)).toMatchObject({ q: PAYLOAD.FINISH_X / 1.2, r: 0 });
  });

  it("moves 10 cm for every 10 cm, always to the right", () => {
    for (const s of everyTenCm) {
      const a = pathPoint(s);
      const b = pathPoint(s + 0.1);
      expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeCloseTo(0.1, 3);
      expect(b.x).toBeGreaterThan(a.x);
      // The direction points to where it goes next.
      expect((b.x - a.x) * 10).toBeCloseTo(a.dirX, 1);
      expect((b.z - a.z) * 10).toBeCloseTo(a.dirZ, 1);
    }
  });

  it("bends 2 m to one side at a quarter, and 2 m to the other side at three quarters", () => {
    const sides = everyTenCm.map((s) => pathPoint(s).z);
    expect(pathPoint(5).z).toBeCloseTo(2, 2);
    expect(pathPoint(10).z).toBeCloseTo(0, 1);
    expect(pathPoint(15).z).toBeCloseTo(-2, 2);
    expect(Math.max(...sides)).toBeCloseTo(2, 2);
    expect(Math.min(...sides)).toBeCloseTo(-2, 2);
  });

  it("goes straight on before the start and behind the finish", () => {
    for (const [end, further] of [[0, -3], [PAYLOAD.PATH_LENGTH + 0.03, PAYLOAD.PATH_LENGTH + 3.03]] as const) {
      const a = pathPoint(end);
      const b = pathPoint(further);
      expect(b.x - a.x).toBeCloseTo(a.dirX * (further - end), 6);
      expect(b.z - a.z).toBeCloseTo(a.dirZ * (further - end), 6);
    }
  });
});

describe("how far along the line somebody is", () => {
  it("fits the line itself, also before the start and behind the finish", () => {
    for (const s of [-3, -0.5, ...everyTenCm, 20.5, 23]) expect(metersAlong(pathPoint(s))).toBeCloseTo(s, 6);
  });

  it("is about 1 m off at most, for three fighters side by side", () => {
    for (const s of [-3, ...everyTenCm, 23]) {
      for (const place of rowAcross(s, "ahead")) expect(Math.abs(metersAlong(place) - s)).toBeLessThan(1.1);
    }
  });
});

describe("the floor", () => {
  it("is drawn without mistakes: whole tiles, none twice, all solid at the start", () => {
    expect(byKey.size).toBe(tiles.length);
    for (const t of tiles) {
      expect(Number.isInteger(t.q)).toBe(true);
      expect(t.ring).toBe(isPath(t) ? 0 : 1);
      expect(t).toMatchObject({ state: TileState.SOLID, changedAtMs: 0, warnAtMs: -1 });
    }
  });

  it("is one piece, and so is the path", () => {
    expect(islands(tiles)).toBe(1);
    expect(islands(tiles.filter(isPath))).toBe(1);
  });

  it("has the path under the whole tub, from the start to the finish", () => {
    const TUB_RADIUS = 0.6;
    for (const s of everyTenCm) {
      const p = pathPoint(s);
      for (let i = 0; i < 36; i++) {
        const angle = (i * Math.PI) / 18;
        const t = tileAt(p.x + TUB_RADIUS * Math.cos(angle), p.z + TUB_RADIUS * Math.sin(angle));
        expect(t && isPath(t), `at ${s} m`).toBe(true);
      }
    }
  });

  it("has a path of 5.5 m on average, and never under 4.7 m", () => {
    const widths = everyTenCm.map((s) => widthAt(s).path);
    expect(widths.reduce((sum, w) => sum + w, 0) / widths.length).toBeCloseTo(5.5, 1);
    expect(Math.min(...widths)).toBeGreaterThan(4.7);
  });

  it("has room for three fighters side by side on the path, from the start line to 3 m behind the finish", () => {
    for (let cm = -300; cm <= 2300; cm++) {
      const row = rowAcross(cm / 100, "ahead");
      expect(row).toHaveLength(3);
      for (const { x, z } of row) {
        const t = tileAt(x, z);
        expect(t && isPath(t), `at ${cm} cm`).toBe(true);
      }
    }
  });

  it("is narrow at a quarter and at three quarters: only the path is left", () => {
    for (const s of [5, 15]) {
      const { path, floor } = widthAt(s);
      expect(floor).toBeCloseTo(path, 6);
      expect(floor).toBeLessThan(5.3);
    }
    for (const s of [0, 1, 2, 8, 9, 10, 11, 12, 18, 19, 20]) expect(widthAt(s).floor, `at ${s} m`).toBeGreaterThan(7);
  });

  it("looks the same after half a turn, so no end of the map is easier", () => {
    const last = PAYLOAD.FINISH_X / 1.2;
    for (const t of tiles) expect(byKey.get(hexKey(last - t.q, 0 - t.r))?.ring, `${t.q},${t.r}`).toBe(t.ring);
  });

  it("is a new floor for every match", () => {
    const [mine] = createPayloadTiles();
    mine!.state = TileState.GONE;
    expect(createPayloadTiles()[0]!.state).toBe(TileState.SOLID);
  });
});
