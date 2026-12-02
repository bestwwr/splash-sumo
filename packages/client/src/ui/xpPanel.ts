import {
  GOAL_TEMPLATES,
  HERO_LEVEL_CAP,
  PLAYER_LEVEL_CAP,
  XP_PER_SHOVE,
  XP_PLACE_BONUS,
  goalLabel,
  levelFromXp,
  type BotDifficulty,
  type CharacterId,
  type XpMode,
  type XpBreakdown,
} from "@splash-sumo/shared";
import type { CompletedGoal } from "../account/progress";
import { CATALOG } from "../meta/catalog";

export interface XpPanelInput {
  state: "preview" | "saving" | "saved" | "offline";
  breakdown: XpBreakdown;
  goalXp: number;
  goalsCompleted: CompletedGoal[];
  /** XP totals before this match; null hides the bars (breakdown still shows). */
  before: { playerXp: number; fighterXp: number } | null;
  fighter: CharacterId;
  /** Drives the place line ("Draw") and the multiplier label. */
  draw: boolean;
  mode: XpMode;
  difficulty: BotDifficulty;
}

const ORDINAL = ["1st", "2nd", "3rd"];
const OFFLINE_COPY = "Your XP will be saved when you're back online.";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fighterName = (id: CharacterId) => CATALOG.find((c) => c.fighterId === id)?.name ?? id;

function multiplierLine(i: XpPanelInput): [string, string] {
  const m = i.breakdown.multiplier;
  const label = i.mode === "online" && m === 1.5 ? "Online" : `${i.difficulty[0]!.toUpperCase()}${i.difficulty.slice(1)} bots`;
  return [label, `×${m}`];
}

function lines(i: XpPanelInput): string {
  const b = i.breakdown;
  const rows: Array<[string, string, string]> = [["Played", `+${b.base}`, ""]];
  const placeIdx = XP_PLACE_BONUS.findIndex((v) => v === b.place);
  if (b.place > 0 && placeIdx >= 0) rows.push([i.draw ? "Draw" : `${ORDINAL[placeIdx]} place`, `+${b.place}`, ""]);
  if (b.shoves > 0) rows.push([`Shoves ×${b.shoves / XP_PER_SHOVE}`, `+${b.shoves}`, ""]);
  const [mLabel, mVal] = multiplierLine(i);
  rows.push([mLabel, mVal, ""]);
  if (b.firstWinDoubled) rows.push(["First win of the day", "×2", "xp-bonus"]);
  for (const g of i.goalsCompleted) {
    const t = GOAL_TEMPLATES.find((x) => x.id === g.templateId);
    if (!t) continue;
    const name = g.fighter ? fighterName(g.fighter) : undefined;
    rows.push([`Daily goal: ${goalLabel(t, name)}`, `+${g.xp}`, "xp-goal"]);
  }
  // "Played +20" reads as one string: label and value are adjacent spans.
  // Goal XP beyond the listed goals (e.g. learned from a progress refetch) as one summary line.
  const rest = i.goalXp - i.goalsCompleted.reduce((n, g) => n + g.xp, 0);
  if (rest > 0) rows.push(["Daily goals", `+${rest}`, "xp-goal"]);
  return rows
    .map(([l, v, c]) => `<div class="xp-line ${c}"><span>${esc(l)}</span> <span class="xp-val">${esc(v)}</span></div>`)
    .join("");
}

function bar(name: string, beforeXp: number, gain: number, cap: number): string {
  const was = levelFromXp(beforeXp, cap);
  const now = levelFromXp(beforeXp + gain, cap);
  const up = now.level > was.level;
  const lvl = now.capped ? `Lv ${now.level} · Max` : `Lv ${now.level}`;
  const label = up && !now.capped ? `${esc(name)} · <span class="xp-up">Level up! ${lvl}</span>` : `${esc(name)} · ${lvl}`;
  const pct = now.capped ? 100 : Math.round((now.intoLevel / now.toNext) * 100);
  const readout = now.capped ? "" : `${now.intoLevel} / ${now.toNext}`;
  return `<div class="xp-bar"><div class="xp-bar-head"><span class="xp-label">${label}</span><span class="xp-readout">${readout}</span></div>
    <div class="xp-track"><div class="xp-fill" style="width:${pct}%"></div></div></div>`;
}

function status(state: XpPanelInput["state"]): string {
  if (state === "saving") return "saving…";
  if (state === "saved") return "✓ saved";
  if (state === "offline") return OFFLINE_COPY;
  return "";
}

export function renderXpPanel(el: HTMLElement, i: XpPanelInput): void {
  const total = i.breakdown.total + i.goalXp;
  let bars = "";
  if (i.before) {
    const fighterGoalXp = i.goalsCompleted.filter((g) => g.fighter === i.fighter).reduce((s, g) => s + g.xp, 0);
    bars =
      bar("Player", i.before.playerXp, total, PLAYER_LEVEL_CAP) +
      bar(fighterName(i.fighter), i.before.fighterXp, i.breakdown.total + fighterGoalXp, HERO_LEVEL_CAP);
  }
  el.innerHTML = `
    <div class="xp-head"><h3>XP gained</h3><span class="xp-total">+${total}</span></div>
    <div class="xp-lines">${lines(i)}</div>
    ${bars}
    <p class="xp-status">${esc(status(i.state))}</p>`;
}
