/** Payload matches of one player and five bots, one after the other, played on this device at 30 ticks a second. */
import { CONFIG, type Inputs } from "@splash-sumo/shared";
import {
  createPayloadBots,
  createPayloadMatch,
  nextStep,
  PAYLOAD,
  pickPayloadTeams,
  startSecondRound,
  stepPayloadMatch,
  winnerOf,
  type PayloadBot,
  type PayloadEvent,
  type PayloadFighter,
  type PayloadMatch,
  type Team,
} from "@splash-sumo/shared/src/payload";
import type { InputState } from "../input/input";

/** The id of the player in every match. The player is always in team 0. */
export const YOU = "you";
/** So long after the end of a round, the next one comes by itself (ms). */
export const PAUSE_MS = 3000;

/** One tick in which something happened, and the match right after it. */
export interface Moment {
  events: PayloadEvent[];
  match: PayloadMatch;
}

export interface SoloMatches {
  /** Plays the time since the last frame. */
  advance(frameMs: number, input: InputState): Moment[];
  /** The match as it looks now, somewhere between the last two ticks. */
  frame(): PayloadMatch;
  /** Before each round. */
  countdown(): number | "GO!" | null;
}

export function createSoloMatches(player: { nickname: string; character: PayloadFighter }, pickSeed: () => number): SoloMatches {
  let step: number = PAYLOAD.FIRST_STEP;
  let bots: PayloadBot[] = [];
  let seq = 0;

  let match = newMatch(0); // in the first match, the player's team pushes first
  let before = match;
  /** Below 0 in the countdown (ms). */
  let sinceGo = -CONFIG.SOLO_COUNTDOWN_MS;
  let sinceEnd = 0;
  /** Time that is not played yet, because it is shorter than a tick (ms). */
  let rest = 0;

  function newMatch(pushing: Team): PayloadMatch {
    const seed = pickSeed();
    const setups = pickPayloadTeams(seed, { id: YOU, ...player });
    bots = createPayloadBots(seed, setups, step);
    return createPayloadMatch(seed, setups, pushing);
  }

  /** The second round, or the next match: the bots get better or worse, and the other team pushes first. */
  function goOn(): void {
    if (match.phase === "break") match = startSecondRound(match);
    else {
      step = nextStep(step, winnerOf(match)!);
      match = newMatch(match.results[0]!.team === 0 ? 1 : 0);
    }
    before = match;
    sinceGo = -CONFIG.SOLO_COUNTDOWN_MS;
    sinceEnd = 0;
    rest = 0;
  }

  function playTick(input: InputState): PayloadEvent[] {
    seq++;
    const inputs: Inputs = { [YOU]: { seq, ...input } };
    if (match.phase === "round") for (const bot of bots) inputs[bot.playerId] = bot.input(match, seq);
    before = match;
    const { state, events } = stepPayloadMatch(match, inputs);
    match = state;
    return events;
  }

  return {
    advance(frameMs, input) {
      sinceGo += frameMs;
      if (sinceGo < 0) return [];
      if (match.phase === "break" || match.phase === "over") {
        sinceEnd += frameMs;
        if (sinceEnd >= PAUSE_MS) {
          goOn();
          return [];
        }
      }
      // After a long frame, the match goes on a bit later instead of catching up.
      rest = Math.min(rest + frameMs, CONFIG.TICK_MS * CONFIG.MAX_CATCHUP_STEPS);
      const moments: Moment[] = [];
      for (; rest >= CONFIG.TICK_MS; rest -= CONFIG.TICK_MS) {
        const events = playTick(input);
        if (events.length > 0) moments.push({ events, match });
      }
      return moments;
    },
    frame: () => between(before, match, rest / CONFIG.TICK_MS),
    countdown() {
      if (sinceGo < 0) return Math.ceil(-sinceGo / 1000);
      return sinceGo < CONFIG.GO_DISPLAY_MS ? "GO!" : null;
    },
  };
}

/** `part` of the way from one tick to the next one. */
function between(before: PayloadMatch, match: PayloadMatch, part: number): PayloadMatch {
  const [from, to] = [before.round, match.round];
  const mix = (a: number, b: number) => a + (b - a) * part;
  const players = to.players.map((p, i) => {
    const old = from.players[i]!;
    // Whoever comes back is there at once, and does not fly in from where they fell.
    return old.alive ? { ...p, x: mix(old.x, p.x), z: mix(old.z, p.z) } : p;
  });
  return { ...match, round: { ...to, players, timeMs: mix(from.timeMs, to.timeMs), tubAt: mix(from.tubAt, to.tubAt) } };
}
