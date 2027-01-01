/**
 * The payload map: the floor, and the line that the tub follows.
 * Made with + − × ÷ and square roots only, so every device gets exactly the same map.
 */
import { TileState, type Tile } from "../types";
import { PAYLOAD } from "./config";

/**
 * The floor, one mark per tile, start on the left and finish on the right.
 *   #  the path: never breaks
 *   o  beside the path: can crack and sink
 */
const FLOOR = [
  "      o o",
  "   o o o o o               o             o",
  "  o o # # # o o         o o o # # # # # o o o",
  " o o # # # # o o o     o o # # # # # # # # o o o",
  "o o # # # # # # o     o # # # # # # # # # # # o o o",
  " o o # # # # # # #     # # # # # # # # # # # # # o o",
  "  o o # # # # # # # # # # # # # # # # # # # # # # o o",
  "   o o # # # # # # # # # # # # #     # # # # # # # o o",
  "    o o o # # # # # # # # # # # o     o # # # # # # o o",
  "       o o o # # # # # # # # o o     o o o # # # # o o",
  "          o o o # # # # # o o o         o o # # # o o",
  "             o             o               o o o o o",
  "                                              o o",
];
/** The mark in FLOOR under the tub's starting place: tile (0, 0), at x = 0 and z = 0. */
const START = { row: 6, column: 12 };

/** Path tiles have ring 0, tiles beside the path have ring 1. */
export function isPath(t: Tile): boolean {
  return t.ring === 0;
}

export function createPayloadTiles(): Tile[] {
  const tiles: Tile[] = [];
  FLOOR.forEach((marks, row) => {
    const r = row - START.row;
    for (let column = 0; column < marks.length; column++) {
      if (marks[column] === " ") continue;
      const q = (column - START.column - r) / 2; // two marks per tile, and each row sits half a tile further
      tiles.push({ q, r, ring: marks[column] === "#" ? 0 : 1, state: TileState.SOLID, changedAtMs: 0, warnAtMs: -1 });
    }
  });
  return tiles;
}

/** Close to one full sine wave for `t` from 0 to 1 (Math.sin differs a little between processors). */
function wave(t: number): number {
  const u = t < 0.5 ? 2 * t : 2 * t - 1;
  const hump = u * (1 - u);
  const height = (16 * hump) / (5 - 4 * hump);
  return t < 0.5 ? height : -height;
}

/** Points on the line, each with its distance from the start (`s`). */
const LINE = createLine(200);

function createLine(pieces: number): { x: number; z: number; s: number }[] {
  const line = [{ x: 0, z: 0, s: 0 }];
  for (let i = 1; i <= pieces; i++) {
    const last = line[i - 1]!;
    const x = (PAYLOAD.FINISH_X * i) / pieces;
    const z = PAYLOAD.PATH_BEND * wave(i / pieces);
    const dx = x - last.x;
    const dz = z - last.z;
    line.push({ x, z, s: last.s + Math.sqrt(dx * dx + dz * dz) });
  }
  return line;
}

export interface PathPoint {
  x: number;
  z: number;
  /** Which way the path leads from here (length 1). */
  dirX: number;
  dirZ: number;
}

/** The place `s` meters along the path. Before the start and behind the finish, the line goes straight on. */
export function pathPoint(s: number): PathPoint {
  // Find the piece that holds `s`.
  let low = 0;
  let high = LINE.length - 2;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (LINE[middle]!.s <= s) low = middle;
    else high = middle - 1;
  }
  const a = LINE[low]!;
  const b = LINE[low + 1]!;
  const dirX = (b.x - a.x) / (b.s - a.s);
  const dirZ = (b.z - a.z) / (b.s - a.s);
  return { x: a.x + dirX * (s - a.s), z: a.z + dirZ * (s - a.s), dirX, dirZ };
}

/** How far along the path a place is. The path never turns back, so the way to the right is all it takes. */
export function metersAlong({ x }: { x: number }): number {
  const pieces = LINE.length - 1;
  const piece = Math.max(0, Math.min(pieces - 1, Math.floor((x * pieces) / PAYLOAD.FINISH_X)));
  const a = LINE[piece]!;
  const b = LINE[piece + 1]!;
  return a.s + ((x - a.x) * (b.s - a.s)) / (b.x - a.x);
}

/** Three places side by side across the path: the middle first. Fighters there look ahead, or back to the start. */
export function rowAcross(s: number, look: "ahead" | "back"): { x: number; z: number; facing: number }[] {
  const { x, z, dirX, dirZ } = pathPoint(s);
  const facing = look === "ahead" ? Math.atan2(dirX, dirZ) : Math.atan2(-dirX, -dirZ);
  return [0, PAYLOAD.SIDE_STEP, -PAYLOAD.SIDE_STEP].map((side) => ({ x: x - dirZ * side, z: z + dirX * side, facing }));
}
