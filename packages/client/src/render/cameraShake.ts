import { prefersReducedMotion } from "../ui/resultsMotion";

/** The only moments that move the match camera, and how far (m) it dips. */
export const SHAKE_DIP = { fall: 0.025, suddenDeath: 0.05 } as const;
export type ShakeMoment = keyof typeof SHAKE_DIP;
export const SHAKE_S = 0.35;

/** One short, smooth dip instead of random jumps. Dips never add up, and there are none with reduced motion. */
export function createCameraShake() {
  let dip = 0;
  let t = SHAKE_S;
  return {
    start(moment: ShakeMoment) {
      if (t < SHAKE_S || prefersReducedMotion()) return;
      dip = SHAKE_DIP[moment];
      t = 0;
    },
    /** Moves on by `dt` seconds; returns how far (m) below its place the camera is now. */
    step(dt: number): number {
      if (t >= SHAKE_S) return 0;
      t = Math.min(SHAKE_S, t + dt);
      const eased = 1 - (1 - t / SHAKE_S) ** 2;
      return dip * Math.sin(Math.PI * eased);
    },
  };
}
