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
import { createPayloadTiles, pathPoint, rowAcross } from "./map";
import { canHit, resolveContacts, type PayloadPlayer, type PayloadSetup, type Team } from "./teams";

export interface PayloadRound extends PayloadFloor {
  tick: number;
  timeMs: number;
  players: PayloadPlayer[];
  /** The team that pushes in this round. The other one defends. */
  pushing: Team;
  /** How far the tub has come along the path (m). */
  tubAt: number;
}

/** Everyone at their start line, the tub at the start, and the floor whole. Three fighters in each team. */
export function createPayloadRound(seed: number, setups: PayloadSetup[], pushing: Team): PayloadRound {
  const pushers = rowAcross(PAYLOAD.PUSHERS_START, "ahead");
  const defenders = rowAcross(PAYLOAD.DEFENDERS_START, "back");
  // Fighters begin as in today's game. Only their places are different.
  const players = createMatch(seed, setups).players.map((p, i) => {
    const { team } = setups[i]!;
    return { ...p, ...(team === pushing ? pushers : defenders).shift()!, team };
  });
  return {
    rng: seed >>> 0,
    tick: 0,
    timeMs: 0,
    players,
    tiles: createPayloadTiles(),
    nextCrackAtMs: PAYLOAD.CRACK_FIRST_MS,
    pushing,
    tubAt: 0,
  };
}

/** Play one tick. */
export function stepPayloadRound(prev: PayloadRound, inputs: Inputs): { state: PayloadRound; events: SimEvent[] } {
  const state = { ...prev, players: prev.players.map((p) => ({ ...p })), tiles: prev.tiles.map((t) => ({ ...t })) };
  const events: SimEvent[] = [];
  state.tick += 1;
  state.timeMs = Math.round((state.tick * 1000) / CONFIG.TICK_HZ); // whole numbers, so "3 seconds later" is exact

  updateSkills(state, inputs, events, canHit);
  for (const p of state.players) {
    if (p.alive) applyMovement(p, inputs[p.id], CONFIG.TICK_MS);
  }
  events.push(...resolveContacts(state.players, state.timeMs));
  updatePayloadFloor(state, pathPoint(state.tubAt), state.players, state.timeMs);

  return { state, events };
}
