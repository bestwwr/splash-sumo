/**
 * Character skills (SPEC §3.1 step 2). Runs after inputs are read and before
 * movement integration. Pure: only mutates the (already cloned) state.
 */
import { CONFIG } from "./config";
import { enduranceMult, maxSpeed, powerMult, SKILL_OF, type SkillId } from "./characters";
import { applyRadialImpulse, clampInput } from "./physics";
import { SkillPhase, type Inputs, type Player, type SimEvent } from "./types";

const EPS = 1e-6;

/** True while a turtle's shell is up (immobile, knockback-immune, reflects hits). */
export function isShelled(p: Player): boolean {
  return p.skillPhase === SkillPhase.ACTIVE && p.skillPhaseMs > 0 && SKILL_OF[p.character] === "shell";
}

/** Full cooldown (ms) of a skill. */
export function cooldownOf(skill: SkillId): number {
  switch (skill) {
    case "slam":
      return CONFIG.SLAM_COOLDOWN_MS;
    case "dash":
      return CONFIG.DASH_COOLDOWN_MS;
    case "shell":
      return CONFIG.SHELL_COOLDOWN_MS;
  }
}

/** The part of a match that skills read and change. */
interface SkillState<P extends Player> {
  players: P[];
  timeMs: number;
}

/** May this fighter hit that one? */
export type CanHit<P extends Player> = (attacker: P, victim: P) => boolean;

function slamImpact<P extends Player>(state: SkillState<P>, p: P, events: SimEvent[], canHit: CanHit<P>): void {
  const hitIds: string[] = [];
  for (const v of state.players) {
    if (v === p || !v.alive || v.fallingMs >= 0 || !canHit(p, v)) continue;
    if (Math.hypot(v.x - p.x, v.z - p.z) > CONFIG.SLAM_RADIUS) continue;
    const speed = (CONFIG.SLAM_KNOCK_SPEED * powerMult(p.character)) / enduranceMult(v.character);
    applyRadialImpulse(v, p.x, p.z, speed, CONFIG.HIT_STUN_MS, p.id, state.timeMs);
    hitIds.push(v.id);
  }
  events.push({ type: "slamImpact", playerId: p.id, x: p.x, z: p.z, hitIds });
}

/** Without `canHit`, everyone can hit everyone. A mode with teams leaves teammates out. */
export function updateSkills<P extends Player>(
  state: SkillState<P>,
  inputs: Inputs,
  events: SimEvent[],
  canHit: CanHit<P> = () => true,
): void {
  const dtMs = CONFIG.TICK_MS;
  for (const p of state.players) {
    if (!p.alive) continue;
    const input = inputs[p.id];
    const pressed = !!input?.skill && !p.skillHeld;
    p.skillHeld = !!input?.skill;

    p.skillCooldownMs = Math.max(0, p.skillCooldownMs - dtMs);
    const skill = SKILL_OF[p.character];

    // Advance an in-progress phase.
    if (p.skillPhase !== SkillPhase.NONE) {
      if (p.fallingMs >= 0) {
        p.skillPhase = SkillPhase.NONE;
        p.skillPhaseMs = 0;
      } else if (skill === "slam") {
        p.skillPhaseMs -= dtMs;
        if (p.skillPhaseMs <= EPS) {
          p.skillPhase = SkillPhase.NONE;
          p.skillPhaseMs = 0;
          slamImpact(state, p, events, canHit);
        }
      } else if (skill === "dash") {
        // applyMovement consumes skillPhaseMs while moving; finish once it runs out.
        // (A contact during the dash already reset the phase in resolveCollision.)
        if (p.skillPhaseMs <= EPS) {
          p.skillPhase = SkillPhase.NONE;
          p.skillPhaseMs = 0;
          const vmax = maxSpeed(p.character);
          p.vx = p.dashDirX * vmax;
          p.vz = p.dashDirZ * vmax;
        }
      } else {
        p.skillPhaseMs -= dtMs;
        if (p.skillPhaseMs <= EPS) {
          p.skillPhase = SkillPhase.NONE;
          p.skillPhaseMs = 0;
        }
      }
    }

    // Activation.
    if (
      pressed &&
      p.skillCooldownMs === 0 &&
      p.fallingMs < 0 &&
      p.hitStunMs === 0 &&
      p.skillPhase === SkillPhase.NONE
    ) {
      if (skill === "slam") {
        p.skillPhase = SkillPhase.WINDUP;
        p.skillPhaseMs = CONFIG.SLAM_WINDUP_MS;
      } else if (skill === "dash") {
        const { dirX, dirZ } = clampInput(input?.dirX ?? 0, input?.dirZ ?? 0);
        const len = Math.hypot(dirX, dirZ);
        if (len > EPS) {
          p.dashDirX = dirX / len;
          p.dashDirZ = dirZ / len;
          p.facing = Math.atan2(dirX, dirZ);
        } else {
          p.dashDirX = Math.sin(p.facing);
          p.dashDirZ = Math.cos(p.facing);
        }
        p.skillPhase = SkillPhase.ACTIVE;
        p.skillPhaseMs = CONFIG.DASH_DURATION_MS;
      } else {
        p.skillPhase = SkillPhase.ACTIVE;
        p.skillPhaseMs = CONFIG.SHELL_DURATION_MS;
        p.vx = 0;
        p.vz = 0;
      }
      p.skillCooldownMs = cooldownOf(skill);
      events.push({ type: "skillUsed", playerId: p.id, skill });
    }
  }
}
