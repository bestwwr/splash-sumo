/**
 * Short moves a fighter makes in a match, on top of standing or walking: joint turns, like the selection moves.
 * All of it is only drawn. A fighter without moves here looks as always; today only a fighter on trial brings some
 * (src/trial), and with it the slipping pose of the others.
 */
import * as THREE from "three";
import { CONFIG, type FighterId, type Player } from "@splash-sumo/shared";
import { prefersReducedMotion } from "../ui/resultsMotion";
import type { JointTurn } from "./fighterModels";
import { SlamClock, windupBetween } from "./groundSlam";
import { JOINTS, turnsAt, type Joint, type Move } from "./selectionMoves";

export interface FighterMoves {
  /** The wind-up of Pardon Me, and what follows on its release. */
  warning?: Move;
  spray?: Move;
  bumped?: Move;
  slip?: Move;
  /** Slipping with the arms of Idle: a walk that swings them would hide the pose. */
  slipStillsArms?: boolean;
  fall?: Move;
  win?: Move;
}
type MoveName = "warning" | "spray" | "bumped" | "slip" | "fall" | "win";

const MOVES: Partial<Record<FighterId, FighterMoves>> = {};
export function offerMoves(character: FighterId, moves: FighterMoves): void {
  MOVES[character] = moves;
}

/** From one move into another (ms). */
const BLEND_MS = 80;
const WINDUP = CONFIG.SPRAY_WINDUP_MS;

export interface MoveFrame {
  turns: JointTurn[];
  /** 0 to 1: how far the arms are held as in Idle. */
  stillArms: number;
  /** Her feet stay where they are, also when she is pushed. */
  planted: boolean;
  /** Nobody may miss this one, not even on a fighter who is thrown. */
  warns: boolean;
}
const NOTHING: MoveFrame = { turns: [], stillArms: 0, planted: false, warns: false };

/** Picks the move of one fighter, frame by frame. */
export class MovePlayer {
  private readonly moves: FighterMoves | undefined;
  private readonly skill: SlamClock;
  private stun = 0;
  private bumpedMs = Infinity;
  private wonMs = -1;
  private now: MoveName | null = null;
  /** What was on the screen last, and when the move on it changed. */
  private shown = new Map<Joint, THREE.Quaternion>();
  private from = new Map<Joint, THREE.Quaternion>();
  private arms = 0;
  private armsFrom = 0;
  private blendMs = BLEND_MS;

  constructor(character: FighterId) {
    this.moves = MOVES[character];
    this.skill = new SlamClock(WINDUP, WINDUP + (this.moves?.spray?.duration ?? 0) * 1000);
  }

  /** The match is over and this fighter is the last one standing. */
  win(): void {
    this.wonMs = 0;
  }

  /** The picture is `alpha` of the way from `before` to `p`. */
  frame(before: Player, p: Player, alpha: number, dtMs: number): MoveFrame {
    const moves = this.moves;
    if (!moves) return NOTHING;
    const calm = prefersReducedMotion();
    const falling = p.fallingMs >= 0 || !p.alive;
    if (falling) this.skill.stop();
    const skillMs = falling ? -1 : this.skill.step(windupBetween(before, p, alpha, "spray"), dtMs);
    this.bumpedMs += dtMs;
    const bumpedAgain = p.hitStunMs > this.stun;
    if (bumpedAgain) this.bumpedMs = 0;
    this.stun = p.hitStunMs;
    if (this.wonMs >= 0) this.wonMs += dtMs;

    const slipMs = THREE.MathUtils.lerp(before.slipMs || p.slipMs, p.slipMs, alpha);
    const lasts = (name: MoveName) => (moves[name]?.duration ?? 0) * 1000;
    // The first one that is running wins. After the match, the state stands still: nothing else may go on for ever.
    let name: MoveName | null = null;
    let ms = 0;
    if (falling) [name, ms] = ["fall", Math.max(0, p.fallingMs)];
    else if (this.wonMs >= 0) [name, ms] = this.wonMs < lasts("win") ? ["win", this.wonMs] : [null, 0];
    else if (this.bumpedMs < lasts("bumped")) [name, ms] = ["bumped", this.bumpedMs];
    else if (skillMs >= 0) [name, ms] = skillMs < WINDUP ? ["warning", skillMs] : ["spray", skillMs - WINDUP];
    // From its end: a longer slip holds the pose for longer.
    else if (p.slipMs > 0) [name, ms] = ["slip", Math.max(Math.min(CONFIG.SLIP_MS - slipMs, lasts("slip") / 2), lasts("slip") - slipMs)];
    const move = name && moves[name];
    if (!move) name = null;

    const restarted = name === "bumped" && bumpedAgain;
    if (name !== this.now || restarted) {
      // A spray goes on exactly where its warning ends.
      this.blendMs = this.now === "warning" && name === "spray" ? BLEND_MS : 0;
      this.from = new Map(this.shown);
      this.armsFrom = this.arms;
      this.now = name;
    }
    this.blendMs += dtMs;
    const k = calm ? 1 : THREE.MathUtils.smoothstep(this.blendMs, 0, BLEND_MS);

    const at = calm && move ? move.main : ms / 1000;
    const target = new Map(move ? turnsAt(move.keys, at).map((t) => [t.joint, t.turn]) : []);
    const armsTarget = name === "slip" && moves.slipStillsArms ? (calm ? 1 : THREE.MathUtils.smoothstep(at, 0, 0.12) * (1 - THREE.MathUtils.smoothstep(at, 0.85, 1))) : 0;
    this.arms = THREE.MathUtils.lerp(this.armsFrom, armsTarget, k);
    this.shown.clear();
    for (const joint of JOINTS) {
      const a = k < 1 ? this.from.get(joint) : undefined;
      const b = target.get(joint);
      if (k >= 1 ? b : a || b) this.shown.set(joint, k >= 1 ? b! : (a?.clone() ?? new THREE.Quaternion()).slerp(b ?? new THREE.Quaternion(), k));
    }
    return {
      turns: [...this.shown].map(([joint, turn]) => ({ joint, turn })),
      stillArms: this.arms,
      planted: name === "win" || (skillMs >= 0 && skillMs < WINDUP),
      warns: name === "warning" || name === "spray",
    };
  }
}
