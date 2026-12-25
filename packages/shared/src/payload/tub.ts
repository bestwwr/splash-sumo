/**
 * The tub. It rolls while more pushers than defenders are at it. Its body is solid but soft: nobody can walk
 * or be shoved into it, and it slides people gently out of its way.
 */
import { CONFIG } from "../config";
import { isDashing } from "../physics";
import { PAYLOAD } from "./config";
import { pathPoint } from "./map";
import type { PayloadRound } from "./round";
import { isProtected, type PayloadPlayer } from "./teams";

interface Place {
  x: number;
  z: number;
}

const SECONDS = CONFIG.TICK_MS / 1000;

const distance = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Who is at the tub now. Fighters who fall, are out or have just come back do not count. */
export function fightersAtTub(round: PayloadRound): PayloadPlayer[] {
  const tub = pathPoint(round.tubAt);
  return round.players.filter(
    (p) => p.alive && p.fallingMs < 0 && !isProtected(p, round.timeMs) && distance(p, tub) <= PAYLOAD.TUB_REACH,
  );
}

/** How many of each side are at the tub now. */
export function countAtTub(round: PayloadRound): { pushers: number; defenders: number } {
  const there = fightersAtTub(round);
  const pushers = there.filter((p) => p.team === round.pushing).length;
  return { pushers, defenders: there.length - pushers };
}

/** How fast the tub rolls (m/s) with so many of each side at it. */
export function speedWith(pushers: number, defenders: number): number {
  return PAYLOAD.TUB_SPEEDS[Math.max(0, pushers - defenders)]!;
}

/** Does the tub roll faster or slower with this fighter at it than without them? */
export function makesADifference(round: PayloadRound, fighter: PayloadPlayer): boolean {
  const { pushers, defenders } = countAtTub({ ...round, players: round.players.filter((p) => p !== fighter) });
  const isPusher = fighter.team === round.pushing;
  return speedWith(pushers + (isPusher ? 1 : 0), defenders + (isPusher ? 0 : 1)) !== speedWith(pushers, defenders);
}

/** The fighters at the tub decide how fast it rolls in this tick. `before` are the same fighters one tick ago. */
export function updateTub(round: PayloadRound, before: readonly Place[]): void {
  const { pushers, defenders } = countAtTub(round);
  const wanted = speedWith(pushers, defenders);
  const change = PAYLOAD.TUB_SPEED_CHANGE * SECONDS;
  rollTub(round, Math.max(round.tubSpeed - change, Math.min(round.tubSpeed + change, wanted)), before);
}

/** Roll the tub for one tick and keep everyone out of it. */
export function rollTub(round: PayloadRound, speed: number, before: readonly Place[]): void {
  round.tubSpeed = speed;
  round.tubAt = Math.min(PAYLOAD.PATH_LENGTH, round.tubAt + speed * SECONDS);

  const tub = pathPoint(round.tubAt);
  round.players.forEach((p, i) => {
    // A dash goes across.
    if (p.alive && p.fallingMs < 0 && !isDashing(p)) keepOut(p, before[i]!, tub);
  });
}

/**
 * Nobody comes closer than the rim. Whoever is closer already, because the tub rolled up to them or a dash
 * ended there, only gets further away from the middle, and slides there slowly without doing anything.
 */
function keepOut(p: PayloadPlayer, before: Place, tub: Place): void {
  const rim = PAYLOAD.TUB_RADIUS + CONFIG.PLAYER_RADIUS;
  const closest = Math.min(rim, distance(before, tub) + PAYLOAD.TUB_SLIDE * SECONDS);
  const now = distance(p, tub);
  if (now >= closest) return;
  // From the tub to the fighter. In the exact middle, any direction will do.
  const nx = now > 0 ? (p.x - tub.x) / now : 1;
  const nz = now > 0 ? (p.z - tub.z) / now : 0;
  p.x = tub.x + nx * closest;
  p.z = tub.z + nz * closest;
  const inward = Math.min(0, p.vx * nx + p.vz * nz);
  p.vx -= nx * inward;
  p.vz -= nz * inward;
}
