import * as THREE from "three";
import type { CharacterId, FighterId } from "@splash-sumo/shared";

/**
 * The short move a fighter makes when picked: pose adjustments on the upper body, added on top of Idle.
 * Same joints in every model, so there is no extra clip to download.
 */

/** From the hips outwards: a joint carries the ones after it. Only a fighter on trial has the tail. */
export const JOINTS = [
  "Spine1", "Spine2", "Neck", "Head",
  "RightShoulder", "RightArm", "RightForeArm", "RightHand", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand",
  "TailBase", "TailBend", "TailTip",
] as const;
export type Joint = (typeof JOINTS)[number];
/**
 * Turn in degrees around the fighter's own axes: x nods down, y turns to the viewer's right, z tips to the viewer's
 * left. The fighter faces the viewer, so its right arm is on the viewer's left and lifts with a negative z.
 */
export type Turn = readonly [x: number, y: number, z: number];

type Keys = ReadonlyArray<{ at: number; pose: Partial<Record<Joint, Turn>> }>;

export interface Move {
  /** Seconds. */
  duration: number;
  /** When the main pose is reached; also the still shown with reduced motion. */
  main: number;
  /** Poses to pass through; a selection move starts from and ends in plain Idle. */
  keys: Keys;
}

export const SELECTION_MOVES: Record<CharacterId, Move> & Partial<Record<FighterId, Move>> = {
  // Shoulder Shuffle
  elephant: {
    duration: 1.24,
    main: 0.88,
    keys: [
      { at: 0.26, pose: { Spine2: [0, 0, -5], Head: [0, 0, -7], RightShoulder: [0, 0, -28], RightArm: [0, 0, -10], RightForeArm: [0, 0, 36], LeftArm: [0, 0, -4] } },
      { at: 0.56, pose: { Spine2: [0, 0, 5], Head: [0, 0, 7], LeftShoulder: [0, 0, 28], LeftArm: [0, 0, 10], LeftForeArm: [0, 0, -36], RightArm: [0, 0, 4] } },
      { at: 0.88, pose: { Spine1: [-4, 0, 0], Spine2: [-5, 0, 0], Head: [-6, 0, 0], RightArm: [6, 0, -10], LeftArm: [6, 0, 10] } },
    ],
  },
  // Quick Hello
  monkey: {
    duration: 1.06,
    main: 0.38,
    keys: [
      { at: 0.2, pose: { Head: [0, 0, -6], RightShoulder: [0, 0, -10], RightArm: [-20, 0, -62], RightForeArm: [-10, 0, -70], RightHand: [0, 50, 0] } },
      { at: 0.38, pose: { Spine2: [0, 0, -5], Head: [0, 0, -12], RightShoulder: [0, 0, -12], RightArm: [-20, 0, -72], RightForeArm: [-10, 0, -42], RightHand: [0, 55, 0] } },
      { at: 0.58, pose: { Spine2: [0, 0, -2], Head: [0, 0, -7], RightShoulder: [0, 0, -10], RightArm: [-20, 0, -62], RightForeArm: [-10, 0, -70], RightHand: [0, 50, 0] } },
    ],
  },
  // The Nod
  turtle: {
    duration: 1.36,
    main: 0.94,
    keys: [
      { at: 0.3, pose: { Spine2: [0, 5, 0], Neck: [0, 12, 3], Head: [0, 18, 12] } },
      { at: 0.62, pose: { Neck: [10, 0, 0], Head: [16, 0, 0] } },
      { at: 0.94, pose: { Neck: [-5, 0, 0], Head: [-9, 0, 0] } },
    ],
  },
};

/** For a fighter without a move. */
const NO_MOVE: Move = { duration: 0, main: 0, keys: [] };

/** Adds the selection move of a fighter on trial. */
export function offerSelectionMove(character: FighterId, move: Move): void {
  SELECTION_MOVES[character] = move;
}

export const turnOf = (t: Turn | undefined) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...((t ?? [0, 0, 0]).map(THREE.MathUtils.degToRad) as [number, number, number])));

/** The joint turns at a time (s) between poses, hips outwards. The first and the last pose hold. */
export function turnsAt(keys: Keys, at: number): Array<{ joint: Joint; turn: THREE.Quaternion }> {
  const i = keys.findIndex((s) => s.at >= at);
  const to = keys[i < 0 ? keys.length - 1 : i]!, from = keys[i - 1] ?? to;
  const k = from === to ? 1 : THREE.MathUtils.smoothstep(at, from.at, to.at);
  return JOINTS.filter((j) => from.pose[j] || to.pose[j]).map((joint) => ({ joint, turn: turnOf(from.pose[joint]).slerp(turnOf(to.pose[joint]), k) }));
}

/** The joint turns `at` seconds into the fighter's move; empty outside the move. */
export function selectionPose(character: FighterId, at: number): Array<{ joint: Joint; turn: THREE.Quaternion }> {
  const { duration, keys } = SELECTION_MOVES[character] ?? NO_MOVE;
  if (!(at > 0 && at < duration)) return [];
  return turnsAt([{ at: 0, pose: {} }, ...keys, { at: duration, pose: {} }], at);
}

const motionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

/** Plays at most one move, once. A new start replaces the old move; nothing is queued. */
export interface SelectionGesture {
  /** `onMainPose` runs once the player has seen the main pose. */
  start(character: FighterId, onMainPose?: () => void): void;
  /** Back to Idle at once. */
  stop(): void;
  /** Call once a frame. `still` means motion is reduced: hold the body's Idle still too. */
  frame(dt: number): { turns: ReturnType<typeof selectionPose>; still: boolean };
}

/** Longest step per frame (s), so a slow frame at the start does not skip the move. */
const MAX_STEP = 0.1;

export function createSelectionGesture(reducedMotion: () => boolean = () => motionQuery?.matches ?? false): SelectionGesture {
  let move: { character: FighterId; at: number; still: boolean; onMainPose?: () => void } | null = null;
  return {
    start(character, onMainPose) {
      const still = reducedMotion();
      move = { character, still, onMainPose, at: still ? (SELECTION_MOVES[character] ?? NO_MOVE).main : 0 };
    },
    stop() {
      move = null;
    },
    frame(dt) {
      const still = reducedMotion();
      // The motion setting changed under a move or a still: drop it and wait for the next pick.
      if (move && move.still !== still) move = null;
      if (!move) return { turns: [], still };
      if (!still) move.at += Math.min(dt, MAX_STEP);
      const { character, at, onMainPose } = move;
      const { main, duration } = SELECTION_MOVES[character] ?? NO_MOVE;
      if (onMainPose && at >= main) {
        move.onMainPose = undefined;
        onMainPose();
      }
      if (at >= duration) move = null;
      return { turns: selectionPose(character, at), still };
    },
  };
}
