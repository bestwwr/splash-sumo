/**
 * The camera during a match: close to the tub, and it slides along with it. It backs off only as far as it takes to
 * keep the player on the screen too. While the player is out, it already goes to where they come back. Whoever waits
 * behind the gate sees all of it. After a round in which the tub did not get home, it shows the drain too.
 */
import * as THREE from "three";
import { isProtected, isSetup, PAYLOAD, pathPoint, returnPlace, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import type { Margins, Shot, View } from "./camera";
import { endingOf } from "./endings";
import { GATE_POSTS } from "./gate";
import { YOU } from "./solo";

/** It looks at a point this far in front of the tub, in meters. */
const AHEAD = 0.5;
/** It stops here, so that the last meters show the path and not only the wall behind it. */
const LAST = 16;
/** The floor it wants to show around the tub, around the player and around the drain, in meters. */
const TUB_ROOM = 2.4;
const YOUR_ROOM = 1.2;
const DRAIN_ROOM = 2.1;
/** The floor around them that never leaves the screen, in meters. */
const TUB_SIZE = 1.6;
const YOUR_SIZE = 0.6;
/** How hard it pulls to where it should be. The higher, the faster it gets there. */
const PULL = 4;
/** It heads for a point at most this far away, in meters. So it does not rush: 6 m/s at most. */
const LEASH = 3;
/** While the player cannot move: this part of the way. So it is there in time, and no faster than it takes. */
const LEASH_OUT = 1 / 4;

const WAYS = ["right", "up", "away"] as const;

/**
 * `margins` are where it wants to keep the tub and the player, `edges` are where it must. `inSetup` keeps the player
 * away from the signs that are only there in the set-up.
 */
export function createFollow(view: View, margins: Margins, edges: Margins, inSetup = margins): (match: PayloadMatch, seconds: number) => Shot {
  let shot: Shot | undefined;
  let speed: Shot = { right: 0, up: 0, away: 0 };
  let leash = LEASH;
  let lastMs = 0;

  return (match, seconds) => {
    const { phase, round } = match;
    const held = endingOf(match) === "plug";
    const tub = pathPoint(round.tubAt);
    const me = round.players.find((p) => p.id === YOU)!;
    const wanted = around(tub, TUB_ROOM);
    const you = around(me.alive ? me : returnPlace(round, me), YOUR_ROOM);
    const needed = around(tub, TUB_SIZE);
    if (phase === "round") {
      wanted.push(...you);
      // Who has just come back is safe for a second. If it is not at the place it went to, it slides there instead of jumping.
      if (me.alive && me.fallingMs < 0 && !isProtected(me, round.timeMs)) needed.push(...around(me, YOUR_SIZE));
      if (isSetup(round) && me.team === round.pushing) wanted.push(...GATE_POSTS);
    }
    if (held) wanted.push(...around(pathPoint(PAYLOAD.PATH_LENGTH), DRAIN_ROOM));
    const { x, z } = pathPoint(Math.min(round.tubAt + AHEAD, LAST));
    let goal = view.keep(view.closeUp(new THREE.Vector3(x, 0.5, z), margins), wanted, margins);
    if (isSetup(round)) goal = view.keep(goal, you, inSetup);

    const isNewRound = round.timeMs < lastMs;
    lastMs = round.timeMs;
    if (!shot || isNewRound) {
      shot = goal; // a new round begins somewhere else
      speed = { right: 0, up: 0, away: 0 };
      return shot;
    }
    const far = Math.hypot(goal.right - shot.right, goal.up - shot.up, goal.away - shot.away);
    leash = me.alive && !held ? LEASH : Math.max(leash, far * LEASH_OUT);
    const part = Math.min(1, leash / far);
    const next = { ...shot };
    for (const way of WAYS) {
      const aim = shot[way] + (goal[way] - shot[way]) * part;
      [next[way], speed[way]] = glide(shot[way], speed[way], aim, seconds);
    }
    shot = view.keep(next, needed, edges);
    return shot;
  };
}

/** Starts slowly, stops slowly, and never goes too far (a critically damped spring). */
function glide(at: number, speed: number, goal: number, seconds: number): [at: number, speed: number] {
  const gap = at - goal;
  const push = speed + PULL * gap;
  const left = Math.exp(-PULL * seconds);
  return [goal + (gap + push * seconds) * left, (speed - PULL * push * seconds) * left];
}

/** The floor around a place, and the height of a head above it. */
function around({ x, z }: { x: number; z: number }, room: number): THREE.Vector3[] {
  const corners = [-room, room].flatMap((dx) => [-room, room].map((dz) => new THREE.Vector3(x + dx, 0, z + dz)));
  return [...corners, new THREE.Vector3(x, 1.6, z)];
}
