/** The short buzz of the phone, as in today's game: when the player bumps into a rival, and a longer one when they fall. */
import type { PayloadEvent } from "@splash-sumo/shared/src/payload";
import { YOU } from "./solo";

const BUMP = 25;
const FALL = [60, 40, 90];
/** At most one buzz for bumps in this time (ms). */
const BUMP_GAP_MS = 500;

export function createBuzz(): (events: PayloadEvent[]) => void {
  let bumpedAt = -Infinity;
  return (events) => {
    for (const e of events) {
      if (e.type === "eliminated" && e.playerId === YOU) navigator.vibrate?.(FALL);
      if (e.type !== "hit" || (e.attackerId !== YOU && e.victimId !== YOU)) continue;
      const now = performance.now();
      if (now - bumpedAt < BUMP_GAP_MS) continue;
      bumpedAt = now;
      navigator.vibrate?.(BUMP);
    }
  };
}
