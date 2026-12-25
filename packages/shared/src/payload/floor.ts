/**
 * The payload floor: every second one tile near the tub cracks and sinks, and it comes back later.
 * The path never breaks.
 */
import { advanceTiles, warnTile } from "../collapse";
import { CONFIG } from "../config";
import { HEX_SIZE, hexToWorld } from "../hex";
import { nextInt, type RngState } from "../rng";
import { TileState, type Player, type Tile } from "../types";
import { PAYLOAD } from "./config";
import { isPath } from "./map";

/** The part of a payload match that the floor reads and changes. */
export interface PayloadFloor extends RngState {
  tiles: Tile[];
  nextCrackAtMs: number;
}

/** Run the floor for this tick. */
export function updatePayloadFloor(
  floor: PayloadFloor,
  tub: { x: number; z: number },
  players: readonly Player[],
  nowMs: number,
): void {
  if (nowMs >= floor.nextCrackAtMs) {
    const choices = floor.tiles.filter(
      (t) => !isPath(t) && t.state === TileState.SOLID && isWithin(PAYLOAD.CRACK_RADIUS, t, tub),
    );
    if (choices.length > 0) warnTile(choices[nextInt(floor, choices.length)]!, floor.nextCrackAtMs);
    floor.nextCrackAtMs += PAYLOAD.CRACK_INTERVAL_MS;
  }

  advanceTiles(floor.tiles, nowMs);

  for (const t of floor.tiles) {
    if (t.state !== TileState.GONE || nowMs < t.changedAtMs + PAYLOAD.TILE_RETURN_MS) continue;
    if (players.some((p) => p.alive && touches(p, t))) continue;
    t.state = TileState.SOLID;
    t.changedAtMs = nowMs;
  }
}

function isWithin(meters: number, t: Tile, point: { x: number; z: number }): boolean {
  const middle = hexToWorld(t);
  return Math.hypot(middle.x - point.x, middle.z - point.z) < meters;
}

/** Is any part of the body above the tile? Also true for a fighter who falls or dashes there. */
function touches(p: Player, t: Tile): boolean {
  return isWithin(HEX_SIZE + CONFIG.PLAYER_RADIUS, t, p);
}
