/**
 * The set-up: the defenders start first. They take their places at the tub and further along the path, while the
 * pushers wait behind a gate. The clock of the round is below 0 until the gate is gone. Nobody can hit a rival
 * before that, but everyone can walk about and try their skill.
 */
import { CONFIG } from "../config";
import { PAYLOAD } from "./config";
import { pathPoint, rowAcross } from "./map";
import type { PayloadRound } from "./round";

interface Place {
  x: number;
  z: number;
}

export function isSetup({ timeMs }: { timeMs: number }): boolean {
  return timeMs < 0;
}

/** Where the three of a team start, side by side and face to face with the other team. */
export function startRow(isPushing: boolean): { x: number; z: number; facing: number }[] {
  return isPushing ? rowAcross(PAYLOAD.PUSHERS_START, "ahead") : rowAcross(PAYLOAD.DEFENDERS_START, "back");
}

/** Everyone stays on their side of the gate, also in a dash. `before` are the same fighters one tick ago. */
export function closeGate(round: PayloadRound, before: readonly Place[]): void {
  if (!isSetup(round)) return;
  const gate = pathPoint(PAYLOAD.GATE);
  round.players.forEach((p, i) => {
    // From the gate to their side of it.
    const side = p.team === round.pushing ? -1 : 1;
    const out = { x: gate.dirX * side, z: gate.dirZ * side };
    const missing = CONFIG.PLAYER_RADIUS - ((p.x - gate.x) * out.x + (p.z - gate.z) * out.z);
    if (missing <= 0) return;
    const { x, z } = before[i]!;
    const step = stopAt(out, { x: p.x - x, z: p.z - z }, missing);
    const speed = stopAt(out, { x: p.vx, z: p.vz }, Math.max(0, -(p.vx * out.x + p.vz * out.z)));
    [p.x, p.z, p.vx, p.vz] = [x + step.x, z + step.z, speed.x, speed.z];
  });
}

/**
 * What is left of a movement that goes so far into the gate. It also gets as much shorter along the gate: whoever
 * runs into it at a slant stands still, instead of sliding along it and off the floor.
 */
function stopAt(out: Place, move: Place, into: number): Place {
  const along = move.z * out.x - move.x * out.z;
  const held = Math.sign(along) * Math.min(Math.abs(along), into);
  return { x: move.x + out.x * into + out.z * held, z: move.z + out.z * into - out.x * held };
}
