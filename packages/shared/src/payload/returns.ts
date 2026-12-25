/**
 * Falling and coming back. Whoever loses the floor falls, stays out for 3 seconds, and comes back on a tile
 * that never breaks, away from rivals.
 */
import { CONFIG } from "../config";
import { hexKey } from "../hex";
import { isDashing } from "../physics";
import { isSupported } from "../simulation";
import { EliminationCause, type SimEvent } from "../types";
import { PAYLOAD } from "./config";
import { rowAcross } from "./map";
import type { PayloadRound } from "./round";
import type { PayloadPlayer } from "./teams";

/** Today's events, and one more. */
export type PayloadEvent = SimEvent | { type: "returned"; playerId: string };

/** Everyone who falls, goes out or comes back in this tick. */
export function updateFalls(round: PayloadRound): PayloadEvent[] {
  const events: PayloadEvent[] = [];
  const floor = new Map(round.tiles.map((t) => [hexKey(t.q, t.r), t]));
  for (const p of round.players) {
    if (!p.alive) {
      if (round.timeMs < p.eliminatedAtMs + PAYLOAD.OUT_MS) continue;
      comeBack(round, p);
      events.push({ type: "returned", playerId: p.id });
    } else if (p.fallingMs >= 0) {
      p.fallingMs += CONFIG.TICK_MS;
      if (p.fallingMs >= CONFIG.FALL_ELIMINATE_MS) events.push(goOut(p, round.timeMs));
    } else if (!isDashing(p) && !isSupported(floor, p.x, p.z)) {
      p.fallingMs = 0;
      events.push({ type: "fall", playerId: p.id });
    }
  }
  return events;
}

/** As in today's game, a fall soon after a shove belongs to the fighter who shoved. */
function goOut(p: PayloadPlayer, nowMs: number): PayloadEvent {
  const shoved = p.lastHitById !== null && nowMs - p.lastHitAtMs <= CONFIG.SHOVE_CREDIT_MS;
  p.alive = false;
  p.eliminatedAtMs = nowMs;
  p.eliminatedCause = shoved ? EliminationCause.SHOVE : EliminationCause.FLOOR;
  p.eliminatedById = shoved ? p.lastHitById : null;
  return { type: "eliminated", playerId: p.id, cause: p.eliminatedCause, byId: p.eliminatedById };
}

/** Where this player would come back right now. */
export function returnPlace(round: PayloadRound, { team }: PayloadPlayer): { x: number; z: number; facing: number } {
  const places =
    team === round.pushing
      ? rowAcross(Math.max(PAYLOAD.PUSHERS_START, round.tubAt - PAYLOAD.PUSHERS_RETURN), "ahead")
      : rowAcross(PAYLOAD.DEFENDERS_RETURN, "back");
  // The place with the most room. A teammate on the spot matters less than a rival.
  const others = round.players.filter((o) => o.alive && o.fallingMs < 0);
  const room = (place: { x: number; z: number }): number =>
    Math.min(PAYLOAD.RETURN_ROOM, ...others.map((o) => Math.hypot(o.x - place.x, o.z - place.z) + (o.team === team ? 1 : 0)));
  return places.sort((a, b) => room(b) - room(a))[0]!;
}

function comeBack(round: PayloadRound, p: PayloadPlayer): void {
  Object.assign(p, returnPlace(round, p));
  p.vx = 0;
  p.vz = 0;
  p.alive = true;
  p.fallingMs = -1;
  p.protectedUntilMs = round.timeMs + PAYLOAD.PROTECTED_MS;
}
