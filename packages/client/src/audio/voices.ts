/** Which effects may sound together. Lower tier = more important; nothing is ever queued. */
export const TIER = {
  /** The tile under you, an eruption, a rival's Slam winding up beside you, the match's own signals. */
  WARNING: 0,
  /** Your fall, skill and hits. */
  MINE: 1,
  NEARBY: 2,
  /** Distant rivals and menu taps. */
  DISTANT: 3,
} as const;
export type Tier = (typeof TIER)[keyof typeof TIER];

export const MAX_VOICES = 4;

export interface Voice {
  tier: Tier;
  /** Playback gain; within a tier the quietest (farthest) gives way. */
  gain: number;
}

/**
 * Room for `next`? Returns the voice to cut (or null when a slot is free), or false when `next` should be dropped.
 */
export function makeRoom<V extends Voice>(active: readonly V[], next: Voice): V | null | false {
  if (active.length < MAX_VOICES) return null;
  let worst = active[0]!;
  for (const v of active) if (v.tier > worst.tier || (v.tier === worst.tier && v.gain < worst.gain)) worst = v;
  if (worst.tier > next.tier || (worst.tier === next.tier && worst.gain < next.gain)) return worst;
  return false;
}
