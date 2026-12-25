/**
 * Characters (A.5). Stats are 1–5 and total 10. Skills are in skills.ts.
 */
import { CONFIG } from "./config";

/** Fighters that players can choose. */
export type CharacterId = "elephant" | "monkey" | "turtle";
/** Every fighter the rules know. The skunk is not finished: players and bots cannot pick it (see PlayerSetup). */
export type FighterId = CharacterId | "skunk";

export interface CharacterStats {
  power: number;
  agility: number;
  endurance: number;
}

export const CHARACTERS: Record<FighterId, { name: string; stats: CharacterStats }> = {
  elephant: { name: "Magma Tank", stats: { power: 5, agility: 2, endurance: 3 } },
  monkey: { name: "Ember Dash", stats: { power: 2, agility: 5, endurance: 3 } },
  turtle: { name: "Iron Gramp", stats: { power: 3, agility: 2, endurance: 5 } },
  skunk: { name: "Miss Hush", stats: { power: 3, agility: 4, endurance: 3 } },
};

export type SkillId = "slam" | "dash" | "shell" | "spray";

export const SKILL_OF: Record<FighterId, SkillId> = {
  elephant: "slam",
  monkey: "dash",
  turtle: "shell",
  skunk: "spray",
};

export const CHARACTER_IDS: readonly CharacterId[] = ["elephant", "monkey", "turtle"];

export function maxSpeed(c: FighterId): number {
  return CONFIG.BASE_SPEED + CONFIG.SPEED_PER_AGILITY * CHARACTERS[c].stats.agility;
}

export function powerMult(c: FighterId): number {
  return CONFIG.POWER_MULT_BASE + CONFIG.POWER_MULT_PER_POINT * CHARACTERS[c].stats.power;
}

export function enduranceMult(c: FighterId): number {
  return CONFIG.ENDURANCE_MULT_BASE + CONFIG.ENDURANCE_MULT_PER_POINT * CHARACTERS[c].stats.endurance;
}
