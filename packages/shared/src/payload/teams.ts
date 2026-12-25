/**
 * Two teams of three: who plays in them, and what happens when two fighters touch.
 */
import { pickBotSetup } from "../bots/names";
import { CONFIG } from "../config";
import { resolveCollision } from "../physics";
import { nextInt, type RngState } from "../rng";
import type { PlayerSetup } from "../simulation";
import { isShelled } from "../skills";
import type { Player, SimEvent } from "../types";
import { PAYLOAD } from "./config";

export type Team = 0 | 1;
export type PayloadFighter = (typeof PAYLOAD.FIGHTERS)[number];

export interface PayloadSetup extends PlayerSetup {
  team: Team;
}

export interface PayloadPlayer extends Player {
  team: Team;
}

/**
 * One player with two bots (team 0) against three bots (team 1). The player keeps their own fighter, and no
 * team has the same fighter twice. The teams alternate in the list, because fighters also act in this order
 * within a tick.
 */
export function pickPayloadTeams(
  seed: number,
  player: { id: string; nickname: string; character: PayloadFighter },
): PayloadSetup[] {
  const rng: RngState = { rng: seed >>> 0 };
  const mine = [player.character, ...shuffled(PAYLOAD.FIGHTERS.filter((f) => f !== player.character), rng)];
  const theirs = shuffled(PAYLOAD.FIGHTERS, rng);
  const [me, ...bots] = mine.flatMap((character, i): Pick<PayloadSetup, "team" | "character">[] => [
    { team: 0, character },
    { team: 1, character: theirs[i]! },
  ]);
  const names = pickBotSetup(rng.rng, bots.length).map((bot) => bot.nickname);
  return [
    { ...me!, id: player.id, nickname: player.nickname, isBot: false },
    ...bots.map((bot, i) => ({ ...bot, id: `bot${i + 1}`, nickname: names[i]!, isBot: true })),
  ];
}

function shuffled<T>(list: readonly T[], rng: RngState): T[] {
  const rest = [...list];
  return list.map(() => rest.splice(nextInt(rng, rest.length), 1)[0]!);
}

/** Only rivals can shove and hit each other. */
export function canHit(a: PayloadPlayer, b: PayloadPlayer): boolean {
  return a.team !== b.team;
}

/** All fighters who touch: rivals shove each other as in today's game, teammates only make room. */
export function resolveContacts(players: readonly PayloadPlayer[], nowMs: number): SimEvent[] {
  const events: SimEvent[] = [];
  const standing = players.filter((p) => p.alive && p.fallingMs < 0);
  standing.forEach((a, i) => {
    for (const b of standing.slice(i + 1)) {
      if (canHit(a, b)) events.push(...resolveCollision(a, b, nowMs));
      else makeRoom(a, b);
    }
  });
  return events;
}

/** A soft bump: both step aside, half the way each. No stun, and nobody is thrown. A shelled fighter stays put. */
function makeRoom(a: Player, b: Player): void {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const distance = Math.hypot(dx, dz);
  const overlap = CONFIG.PLAYER_RADIUS * 2 - distance;
  if (overlap <= 0) return;
  // From a to b. On exactly the same spot, any direction will do.
  const nx = distance > 0 ? dx / distance : 1;
  const nz = distance > 0 ? dz / distance : 0;
  const shareOfA = isShelled(a) === isShelled(b) ? 0.5 : isShelled(a) ? 0 : 1;
  a.x -= nx * overlap * shareOfA;
  a.z -= nz * overlap * shareOfA;
  b.x += nx * overlap * (1 - shareOfA);
  b.z += nz * overlap * (1 - shareOfA);
}
