import { CONFIG } from "../../src/config";
import {
  createPayloadMatch,
  createPayloadRound,
  pathPoint,
  pickPayloadTeams,
  startSecondRound,
  stepPayloadMatch,
  type PayloadBot,
  type PayloadMatch,
  type PayloadPlayer,
  type PayloadRound,
  type PayloadSetup,
  type Team,
} from "../../src/payload";
import { createRng } from "../../src/rng";
import type { Inputs } from "../../src/types";

/** Team 0 is you, bot2 and bot4. Team 1 is bot1, bot3 and bot5. */
export const TEAMS = pickPayloadTeams(3, { id: "you", nickname: "Player", character: "elephant" });

/** A place around a tub that has come `tubAt` meters. 0° is straight ahead of it, 180° is behind it. */
export function around(tubAt: number, degrees: number, meters: number): { x: number; z: number } {
  const { x, z, dirX, dirZ } = pathPoint(tubAt);
  const turn = (degrees * Math.PI) / 180;
  const [ahead, aside] = [Math.cos(turn) * meters, Math.sin(turn) * meters];
  return { x: x + dirX * ahead - dirZ * aside, z: z + dirZ * ahead + dirX * aside };
}

/** A round without its set-up: the gate is gone, and the clock is at 0. */
export function openRound(seed: number, setups: PayloadSetup[], pushing: Team): PayloadRound {
  return { ...createPayloadRound(seed, setups, pushing), tick: 0, timeMs: 0 };
}

/** You, bot2 and bot4 push the tub, and it is already here. Whoever is not in `changes` stands at their start line. */
export function matchAt(seconds: number, tubAt: number, changes: Record<string, Partial<PayloadPlayer>> = {}): PayloadMatch {
  const match = createPayloadMatch(1, TEAMS, 0);
  const players = match.round.players.map((p) => ({ ...p, ...changes[p.id] }));
  const now = {
    tick: Math.round(seconds * CONFIG.TICK_HZ),
    timeMs: Math.round(seconds * 1000),
    nextCrackAtMs: Math.ceil(seconds + 0.001) * 1000,
  };
  return { ...match, round: { ...match.round, ...now, tubAt, players } };
}

/**
 * All six wander about and press the skill button now and then. Whoever passes in the round sees them meet at
 * the tub: every second time, they walk straight to it.
 */
export function randomThumbs(seed: number): (tick: number, round?: PayloadRound) => Inputs {
  const random = createRng(seed);
  const thumbs = new Map(TEAMS.map(({ id }) => [id, { seq: 0, dirX: 0, dirZ: 0, skill: false }]));
  return (tick, round) => {
    const tub = round && pathPoint(round.tubAt);
    for (const [id, thumb] of thumbs) {
      if (tick % 15 === 1) {
        [thumb.dirX, thumb.dirZ] = [random() * 2 - 1, random() * 2 - 1];
        const p = round?.players.find((q) => q.id === id);
        if (tub && p && random() < 0.5) [thumb.dirX, thumb.dirZ] = [tub.x - p.x, tub.z - p.z];
      }
      thumb.skill = random() < 0.1;
    }
    return Object.fromEntries([...thumbs].map(([id, thumb]) => [id, { ...thumb }]));
  };
}

/** These bots play both rounds of a match. `watch` sees every tick, and what the bots did in it. */
export function playBots(
  seed: number,
  setups: PayloadSetup[],
  pushing: Team,
  bots: readonly PayloadBot[],
  watch: (match: PayloadMatch, inputs: Inputs) => void = () => {},
): PayloadMatch {
  let match = createPayloadMatch(seed, setups, pushing);
  for (let seq = 1; match.results.length < 2; seq++) {
    if (match.phase === "break") match = startSecondRound(match);
    const now = match;
    const inputs = Object.fromEntries(bots.map((bot) => [bot.playerId, bot.input(now, seq)]));
    match = stepPayloadMatch(now, inputs).state;
    watch(match, inputs);
  }
  return match;
}
