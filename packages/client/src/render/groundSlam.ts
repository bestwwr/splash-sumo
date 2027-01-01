/**
 * How Ground Slam looks on the fighters: the Tank rears up, drops on both fists and stays low for a moment, and
 * whoever is hit is thrown off their feet. All of it is only drawn: the match knows no height and stops nobody.
 * Times in ms, turns in degrees around the fighter's own axes (selectionMoves.ts). The floor's part is in slamFloor.ts.
 */
import * as THREE from "three";
import { CONFIG, SKILL_OF, SkillPhase, isShelled, type Player, type SimEvent, type SkillId } from "@splash-sumo/shared";
import type { JointTurn } from "./fighterModels";
import { turnOf, type Turn } from "./selectionMoves";

const LANDING = CONFIG.SLAM_WINDUP_MS;

export const smooth = THREE.MathUtils.smoothstep;
export const clamp01 = (x: number) => THREE.MathUtils.clamp(x, 0, 1);

/** From the hips outwards: a joint carries the ones after it. */
const JOINTS = [
  "Spine", "Spine1", "Head",
  "RightShoulder", "RightArm", "RightForeArm", "LeftShoulder", "LeftArm", "LeftForeArm",
  "RightUpLeg", "RightLeg", "LeftUpLeg", "LeftLeg",
] as const;
type Pose = Partial<Record<(typeof JOINTS)[number], Turn>>;

/** The same turn for both sides of the body, given for the right one. */
const both = (part: "Shoulder" | "Arm" | "ForeArm" | "UpLeg" | "Leg", x: number, y: number, z: number): Pose => ({
  [`Right${part}`]: [x, y, z],
  [`Left${part}`]: [x, -y, -z],
});

const DIP: Pose = { Spine: [14, 0, 0], Spine1: [10, 0, 0], Head: [-8, 0, 0], ...both("Arm", 30, 0, 10), ...both("UpLeg", -40, 0, -6), ...both("Leg", 60, 0, 0) };
/** Both arms overhead. */
const REAR: Pose = {
  Spine: [-12, 0, 0], Spine1: [-10, 0, 0], Head: [-10, 0, 0],
  ...both("Shoulder", 0, 0, -20), ...both("Arm", -30, 0, -118), ...both("ForeArm", -20, 0, 18),
  ...both("UpLeg", -18, 0, -10), ...both("Leg", 34, 0, 0),
};
/** Low, with both fists on the floor. */
const DOWN: Pose = {
  Spine: [30, 0, 0], Spine1: [22, 0, 0], Head: [-22, 0, 0],
  ...both("Arm", -52, 0, 22), ...both("ForeArm", -6, 0, 0), ...both("UpLeg", -62, 0, -16), ...both("Leg", 74, 0, 0),
};
/** Arms out, feet off the floor. */
const THROWN: Pose = {
  Spine: [14, 0, 0], Spine1: [10, 0, 0], Head: [18, 0, 0],
  ...both("Arm", -60, 0, -62), ...both("ForeArm", -14, 0, 0), ...both("UpLeg", -58, 0, -14), ...both("Leg", 26, 0, 0),
};

/** A share of each pose, added up joint by joint. */
function mix(...parts: Array<[Pose, number]>): JointTurn[] {
  const shown = parts.filter(([, share]) => share > 0);
  return JOINTS.filter((joint) => shown.some(([pose]) => pose[joint])).map((joint) => {
    const sum = (axis: 0 | 1 | 2) => shown.reduce((all, [pose, share]) => all + (pose[joint]?.[axis] ?? 0) * share, 0);
    return { joint, turn: turnOf([sum(0), sum(1), sum(2)]) };
  });
}

/** What a figure does on top of standing or walking. */
export interface SlamPose {
  turns: JointTurn[];
  /** Height above the floor (m). */
  rise: number;
  /** Lean away from the Tank (degrees). */
  lean: number;
  /** Stretch sideways and upwards. */
  wide: number;
  tall: number;
}

/** From here on he may walk again without the low pose getting in the way. */
export const TANK_HOLD_ENDS = LANDING + 110;
/** He looks as always again. */
export const TANK_END = LANDING + 330;
const TANK_RISE = 0.5;

/** The Tank, `ms` after the tap. `calm` is for whoever wants less motion: the arms go up, he stays on the floor. */
export function tankPose(ms: number, calm: boolean): SlamPose {
  const after = ms - LANDING;
  if (calm) {
    const landed = after >= 0;
    const turns = mix([REAR, landed ? 0 : smooth(ms, 0, 60)], [DOWN, landed ? 1 - smooth(after, 200, 330) : 0]);
    return { turns, rise: 0, lean: 0, wide: 1, tall: 1 };
  }
  const up = smooth(ms, 100, 250) * (1 - smooth(ms, 340, LANDING));
  const turns = mix(
    [DIP, smooth(ms, 0, 90) * (1 - smooth(ms, 100, 230))],
    [REAR, up],
    [DOWN, smooth(ms, 340, LANDING) * (1 - smooth(after, 110, 330))],
  );
  const rise = TANK_RISE * smooth(ms, 110, 270) * (1 - clamp01((ms - 330) / 70) ** 2);
  const bigger = 1 + 0.1 * up;
  const squash = after < 0 ? 0 : Math.exp(-after / 70);
  return { turns, rise, lean: 0, wide: bigger * (1 + 0.2 * squash), tall: bigger * (1 - 0.24 * squash) };
}

/** The hop of a thrown rival. Its push carries it about 2.7 m in this time, and almost another on its feet. */
const HOP_MS = 420;
const HOP_RISE = 0.65;
export const THROWN_END = HOP_MS + 200;
/** The dust it leaves behind on the floor. */
export const DUST_TIMES = [30, 100, 170, 240] as const;

/** Somebody who was hit, `ms` after the landing. */
export function thrownPose(ms: number, calm: boolean): SlamPose {
  if (calm) return { turns: [], rise: 0, lean: 15 * smooth(ms, 0, 60) * (1 - smooth(ms, 300, 460)), wide: 1, tall: 1 };
  const k = smooth(ms, 0, 60) * (1 - smooth(ms, 300, 460));
  const u = clamp01(ms / HOP_MS);
  const squash = ms < 0 ? 0 : 0.25 * Math.exp(-ms / 35) + (ms > HOP_MS ? 0.2 * Math.exp(-(ms - HOP_MS) / 50) : 0);
  return { turns: mix([THROWN, k]), rise: HOP_RISE * 4 * u * (1 - u), lean: 34 * k, wide: 1 + 0.6 * squash, tall: 1 - squash };
}

export type SlamImpact = Extract<SimEvent, { type: "slamImpact" }>;

/** Who a slam throws: a fighter in a shell is hit as well, but does not move. */
export function thrownBy(slam: SlamImpact, players: readonly Player[]): string[] {
  return slam.hitIds.filter((id) => players.some((p) => p.id === id && !isShelled(p)));
}

/** The two skills that warn before they hit. */
type Warned = Extract<SkillId, "slam" | "spray">;
const WINDUP: Record<Warned, number> = { slam: LANDING, spray: CONFIG.SPRAY_WINDUP_MS };

/** ms into the wind-up of a skill, or -1. */
export function windupMs(p: Player, skill: Warned = "slam"): number {
  return SKILL_OF[p.character] === skill && p.skillPhase === SkillPhase.WINDUP ? WINDUP[skill] - p.skillPhaseMs : -1;
}

/** ms into the wind-up between two moments of the match, or -1. */
export function windupBetween(before: Player, now: Player, alpha: number, skill: Warned = "slam"): number {
  const from = windupMs(before, skill), to = windupMs(now, skill);
  if (from < 0 && to < 0) return -1;
  // It began, or it hit, between the two.
  return THREE.MathUtils.lerp(Math.max(0, from), to < 0 ? WINDUP[skill] : to, alpha);
}

/** The match moves in steps; between them this clock runs on with the picture. */
export class SlamClock {
  /** ms since the tap, or -1 when there is nothing to show. */
  ms = -1;

  /** When it hits, and when everything about it is over. */
  constructor(private readonly landing = LANDING, private readonly end = TANK_END) {}

  step(windup: number, dtMs: number): number {
    if (windup >= 0) {
      const next = this.ms >= 0 && this.ms < this.landing ? this.ms + dtMs : windup;
      this.ms = Math.min(this.landing - 1, THREE.MathUtils.clamp(next, windup, windup + CONFIG.TICK_MS));
    } else if (this.ms >= 0) {
      this.ms = Math.max(this.landing, this.ms + dtMs);
      if (this.ms >= this.end) this.ms = -1;
    }
    return this.ms;
  }

  stop(): void {
    this.ms = -1;
  }
}
