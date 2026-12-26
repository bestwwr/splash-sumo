import type { MatchState, SimEvent } from "@splash-sumo/shared";
import type { SlamImpact } from "../render/groundSlam";
import type { InputState } from "../input/input";

/** Feeds runMatchView: a local sim or a network-interpolated one. Sources own all timing. */
/** Events that became visible, paired with the state they occurred in. */
export interface SourceEvents {
  events: SimEvent[];
  state: MatchState;
}

export interface MatchSource {
  readonly localId: string;
  /** Advance by real frame time; returns events that became visible this frame. */
  advance(frameMs: number, input: InputState): SourceEvents[];
  /**
   * Only for a source that draws your own fighter ahead of the others: the Ground Slam that has just thrown it.
   * The same event comes again in `advance`, once everyone else has got that far.
   */
  ownThrow?(): SlamImpact | null;
  /** States to render between; alpha in [0,1]. */
  frame(): { prev: MatchState; cur: MatchState; alpha: number; renderTimeMs: number };
  /** What the HUD should show. */
  countdown(): number | "GO!" | null;
  dispose(): void;
}
