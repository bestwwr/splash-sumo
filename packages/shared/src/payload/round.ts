/**
 * One round of the payload mode: one team pushes the tub, the other defends.
 *
 *   stepPayloadRound(state, inputs) → { state, events }     (pure: the input state is not changed)
 *
 * Off in this mode: eruptions, sudden death, shrinking edges, and rocks from fighters who are out.
 */
import { CONFIG } from "../config";
import { applyMovement } from "../physics";
import { createMatch } from "../simulation";
import { updateSkills } from "../skills";
import type { Inputs, SimEvent } from "../types";
import { PAYLOAD } from "./config";
import { updatePayloadFloor, type PayloadFloor } from "./floor";
import { createPayloadTiles, pathPoint } from "./map";
import { updateFalls, type PayloadEvent } from "./returns";
import { closeGate, startRow } from "./setup";
import { canHit, isProtected, resolveContacts, type PayloadPlayer, type PayloadSetup, type Team } from "./teams";
import { rollTub, updateTub } from "./tub";

export interface PayloadRound extends PayloadFloor {
  /** Both are below 0 in the set-up. */
  tick: number;
  timeMs: number;
  players: PayloadPlayer[];
  /** The team that pushes in this round. The other one defends. */
  pushing: Team;
  /** How far the tub has come along the path (m). */
  tubAt: number;
  /** How fast it rolls now (m/s). */
  tubSpeed: number;
}

/** The set-up begins: everyone at their start line, the tub at the start, and the floor whole. Three fighters in each team. */
export function createPayloadRound(seed: number, setups: PayloadSetup[], pushing: Team): PayloadRound {
  const [pushers, defenders] = [startRow(true), startRow(false)];
  const timeMs = -PAYLOAD.SETUP_MS;
  // Fighters begin as in today's game. Only their places are different.
  const players = createMatch(seed, setups).players.map((p, i) => {
    const { team } = setups[i]!;
    return { ...p, ...(team === pushing ? pushers : defenders).shift()!, team, protectedUntilMs: timeMs };
  });
  return {
    rng: seed >>> 0,
    tick: (timeMs * CONFIG.TICK_HZ) / 1000,
    timeMs,
    players,
    tiles: createPayloadTiles(),
    nextCrackAtMs: PAYLOAD.CRACK_FIRST_MS,
    pushing,
    tubAt: 0,
    tubSpeed: 0,
  };
}

/** Play one tick. */
export function stepPayloadRound(prev: PayloadRound, inputs: Inputs): { state: PayloadRound; events: PayloadEvent[] } {
  const tick = prev.tick + 1;
  const timeMs = Math.round((tick * 1000) / CONFIG.TICK_HZ); // whole numbers, so "3 seconds later" is exact
  return advance({ ...prev, tick, timeMs }, inputs, updateTub);
}

/**
 * One tick after the end of the round. The clock stands still and nobody can do anything any more, but whoever
 * slides comes to a stop, and whoever falls goes on falling. The tub rolls by itself at this speed.
 */
export function settlePayloadRound(prev: PayloadRound, tubSpeed: number): { state: PayloadRound; events: PayloadEvent[] } {
  // As in the first second back: no shoves and no skills, in both directions.
  const players = prev.players.map((p) => ({ ...p, protectedUntilMs: prev.timeMs + 1 }));
  return advance({ ...prev, players }, {}, (state, before) => rollTub(state, tubSpeed, before));
}

function advance(
  start: PayloadRound,
  inputs: Inputs,
  moveTub: (state: PayloadRound, before: PayloadPlayer[]) => void,
): { state: PayloadRound; events: PayloadEvent[] } {
  const state = { ...start, players: start.players.map((p) => ({ ...p })), tiles: start.tiles.map((t) => ({ ...t })) };
  const events: SimEvent[] = [];
  const now = state.timeMs;

  for (const p of state.players) {
    // A button that already counts as held does nothing, also when the protection ends.
    if (isProtected(p, now)) p.skillHeld = true;
  }
  updateSkills(state, inputs, events, (attacker, victim) => canHit(attacker, victim, now), PAYLOAD.SLAM_KNOCK_SPEED);
  for (const p of state.players) {
    if (p.alive) applyMovement(p, inputs[p.id], CONFIG.TICK_MS);
  }
  events.push(...resolveContacts(state.players, now));
  closeGate(state, start.players);
  updatePayloadFloor(state, pathPoint(state.tubAt), state.players, now);
  const falls = updateFalls(state);
  moveTub(state, start.players);

  return { state, events: [...events, ...falls] };
}
