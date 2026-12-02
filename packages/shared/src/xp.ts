import type { BotDifficulty } from "./types";

export type XpMode = "solo" | "online";

export interface XpInput {
  mode: XpMode;
  difficulty: BotDifficulty;
  humans: number;
  place: number;
  draw: boolean;
  shovesDealt: number;
  connectedAtEnd: boolean;
  firstWinAvailable: boolean;
}

export interface XpBreakdown {
  base: number;
  place: number;
  shoves: number;
  multiplier: number;
  firstWinDoubled: boolean;
  total: number;
}

export const XP_BASE = 20;
export const XP_PLACE_BONUS = [30, 15, 5, 0] as const;
export const XP_PER_SHOVE = 10;
export const XP_MAX_SHOVES = 5;
export const HERO_LEVEL_CAP = 30;
/** Player level has no cap. */
export const PLAYER_LEVEL_CAP = Infinity;

const DIFFICULTY_MULTIPLIER: Record<BotDifficulty, number> = {
  easy: 0.5,
  medium: 1,
  hard: 1.25,
};

export function countsAsOnline(mode: XpMode, humans: number): boolean {
  return mode === "online" && humans >= 2;
}

export function xpMultiplier(mode: XpMode, difficulty: BotDifficulty, humans: number): number {
  return countsAsOnline(mode, humans) ? 1.5 : DIFFICULTY_MULTIPLIER[difficulty];
}

export function computeMatchXp(i: XpInput): XpBreakdown {
  const multiplier = xpMultiplier(i.mode, i.difficulty, i.humans);
  if (!i.connectedAtEnd) {
    return {
      base: XP_BASE,
      place: 0,
      shoves: 0,
      multiplier,
      firstWinDoubled: false,
      total: Math.round(XP_BASE * multiplier),
    };
  }
  const placeIdx = i.draw ? 1 : Math.min(Math.max(i.place, 1), 4) - 1;
  const place = XP_PLACE_BONUS[placeIdx] ?? 0;
  const shoves = Math.min(Math.max(i.shovesDealt, 0), XP_MAX_SHOVES) * XP_PER_SHOVE;
  const matchXp = Math.round((XP_BASE + place + shoves) * multiplier);
  const firstWinDoubled = i.place === 1 && !i.draw && i.firstWinAvailable;
  return {
    base: XP_BASE,
    place,
    shoves,
    multiplier,
    firstWinDoubled,
    total: firstWinDoubled ? matchXp * 2 : matchXp,
  };
}

export interface LevelInfo {
  level: number;
  intoLevel: number;
  toNext: number;
  capped: boolean;
}

/** XP needed to go from `level` to `level + 1`. */
function levelCost(level: number): number {
  return 100 + 50 * (level - 1);
}

export function levelFromXp(totalXp: number, cap: number = HERO_LEVEL_CAP): LevelInfo {
  let level = 1;
  let rest = Math.max(0, Math.floor(totalXp));
  while (level < cap && rest >= levelCost(level)) {
    rest -= levelCost(level);
    level++;
  }
  if (level >= cap) return { level, intoLevel: 0, toNext: levelCost(level), capped: true };
  return { level, intoLevel: rest, toNext: levelCost(level), capped: false };
}

export interface GoalTemplate {
  id: string;
  kind: "play" | "top2" | "win" | "shove" | "survive" | "online_play";
  target: number;
  withFighter: boolean;
  xp: 40 | 70 | 100;
}

export const GOAL_TEMPLATES: readonly GoalTemplate[] = [
  { id: "play_3", kind: "play", target: 3, withFighter: false, xp: 40 },
  { id: "play_5", kind: "play", target: 5, withFighter: false, xp: 70 },
  { id: "top2_3", kind: "top2", target: 3, withFighter: false, xp: 70 },
  { id: "win_1", kind: "win", target: 1, withFighter: false, xp: 40 },
  { id: "win_3", kind: "win", target: 3, withFighter: false, xp: 100 },
  { id: "shove_5", kind: "shove", target: 5, withFighter: false, xp: 70 },
  { id: "shove_10", kind: "shove", target: 10, withFighter: false, xp: 100 },
  { id: "survive_2", kind: "survive", target: 2, withFighter: false, xp: 70 },
  { id: "online_2", kind: "online_play", target: 2, withFighter: false, xp: 100 },
  { id: "with_play_3", kind: "play", target: 3, withFighter: true, xp: 40 },
  { id: "with_win_1", kind: "win", target: 1, withFighter: true, xp: 70 },
];

export function goalLabel(t: { kind: GoalTemplate["kind"]; target: number }, fighterName?: string): string {
  const n = t.target;
  const one = n === 1;
  const withName = fighterName ? ` with ${fighterName}` : "";
  switch (t.kind) {
    case "play":
      return `Play ${n} ${one ? "match" : "matches"}${withName}`;
    case "top2":
      return `Finish top 2 in ${n} ${one ? "match" : "matches"}${withName}`;
    case "win":
      return `Win ${n} ${one ? "match" : "matches"}${withName}`;
    case "shove":
      return `Shove ${n} ${one ? "player" : "players"}${withName}`;
    case "survive":
      return `Survive to the end ${n} ${one ? "time" : "times"}${withName}`;
    case "online_play":
      return `Play ${n} online ${one ? "match" : "matches"}${withName}`;
  }
}
