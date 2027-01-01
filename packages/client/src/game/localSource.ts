/** Solo match source: fixed 30 Hz shared `step` + 3 bots; countdown freezes the sim. */
import {
  BotController,
  CONFIG,
  Phase,
  SkillButton,
  createMatch,
  pickBotSetup,
  step,
  type FighterId,
  type MatchState,
  type PlayerInput,
} from "@splash-sumo/shared";
import type { InputState } from "../input/input";
import { fighterOf, type Profile } from "../meta/profile";
import type { MatchSource, SourceEvents } from "./matchSource";

/** Dev tool: `?fx` spawns one bot of each fighter so every skill can be seen. */
const FX_MODE = import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("fx");
const FX_CHARACTERS = ["elephant", "monkey", "turtle"] as const;

/** Test tool: `?bots=skunk` makes every bot the fighter on trial. */
const TRIAL_BOTS =
  (import.meta.env.DEV || import.meta.env.VITE_APP_ENV === "staging") && typeof location !== "undefined" && new URLSearchParams(location.search).get("bots") === "skunk";

export const LOCAL_ID = "you";

export class LocalSource implements MatchSource {
  readonly localId = LOCAL_ID;
  private state: MatchState;
  private prev: MatchState;
  private readonly bots: BotController[];
  private countdownLeft = CONFIG.SOLO_COUNTDOWN_MS;
  private sinceGo = 0;
  private acc = 0;
  private seq = 0;
  /** On a fast screen, a frame can be over before the next step. */
  private readonly skill = new SkillButton();

  constructor(profile: Profile, seed: number) {
    const botSetups = pickBotSetup(seed, 3);
    const botFighter = (i: number): FighterId => (TRIAL_BOTS ? "skunk" : FX_MODE ? FX_CHARACTERS[i]! : botSetups[i]!.character);
    const botIds = botSetups.map((_, i) => `bot${i + 1}`);
    this.state = createMatch(seed, [
      { id: LOCAL_ID, nickname: profile.nickname, character: fighterOf(profile), isBot: false },
      ...botSetups.map((b, i) => ({
        id: botIds[i]!,
        nickname: b.nickname,
        character: botFighter(i),
        isBot: true,
      })),
    ]);
    this.prev = this.state;
    this.bots = botIds.map((id, i) => new BotController(id, profile.difficulty, (seed ^ (i + 1)) >>> 0));
  }

  advance(frameMs: number, local: InputState): SourceEvents[] {
    const out: SourceEvents[] = [];
    if (this.countdownLeft > 0) {
      this.countdownLeft -= frameMs;
      if (this.countdownLeft <= 0) this.sinceGo = 0;
      return out;
    }
    this.sinceGo += frameMs;
    if (this.state.phase !== Phase.PLAYING) return out;
    this.skill.set(local.skill);
    this.acc += frameMs;
    let steps = 0;
    while (this.acc >= CONFIG.TICK_MS && steps < CONFIG.MAX_CATCHUP_STEPS) {
      this.seq++;
      const inputs: Record<string, PlayerInput> = {
        [LOCAL_ID]: { seq: this.seq, dirX: local.dirX, dirZ: local.dirZ, skill: this.skill.look() },
      };
      for (const b of this.bots) inputs[b.playerId] = b.input(this.state, this.seq);
      this.prev = this.state;
      const r = step(this.state, inputs);
      this.state = r.state;
      if (r.events.length > 0) out.push({ events: r.events, state: r.state });
      this.acc -= CONFIG.TICK_MS;
      steps++;
    }
    if (steps === CONFIG.MAX_CATCHUP_STEPS) this.acc = 0; // avoid spiral of death (§3.7)
    return out;
  }

  frame() {
    const alpha =
      this.state.phase === Phase.PLAYING && this.countdownLeft <= 0 ? Math.min(1, this.acc / CONFIG.TICK_MS) : 1;
    const renderTimeMs = this.prev.timeMs + (this.state.timeMs - this.prev.timeMs) * alpha;
    return { prev: this.prev, cur: this.state, alpha, renderTimeMs };
  }

  countdown(): number | "GO!" | null {
    if (this.countdownLeft > 0) return Math.ceil(this.countdownLeft / 1000);
    return this.sinceGo < CONFIG.GO_DISPLAY_MS ? "GO!" : null;
  }

  dispose(): void {}
}
