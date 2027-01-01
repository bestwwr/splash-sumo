import { CONFIG, type CharacterId, type FighterId, type SkillId } from "@splash-sumo/shared";
import elephantArt from "../assets/fighters/elephant.jpg";
import monkeyArt from "../assets/fighters/monkey.jpg";
import turtleArt from "../assets/fighters/turtle.jpg";

export interface CatalogItem {
  id: string;
  kind: "fighter" | "skin";
  name: string;
  role?: string;
  fighterId?: FighterId;
  order: number;
  defaultOwned: boolean;
  /** Not in the game yet: the test build offers it to everybody, and nobody owns it. */
  onTrial?: true;
}

const items: CatalogItem[] = [
  { id: "fighter.elephant", kind: "fighter", name: "Magma Tank", role: "Tank", fighterId: "elephant", order: 0, defaultOwned: true },
  { id: "fighter.monkey", kind: "fighter", name: "Ember Dash", role: "Speedster", fighterId: "monkey", order: 1, defaultOwned: true },
  { id: "fighter.turtle", kind: "fighter", name: "Iron Gramp", role: "Anchor", fighterId: "turtle", order: 2, defaultOwned: true },
];
export const CATALOG: readonly CatalogItem[] = items;

export const SKILL_INFO: Record<SkillId, { name: string; blurb: string }> = {
  slam: { name: "Ground Slam", blurb: "Wind up, then blast everyone within 2 m." },
  dash: { name: "Dash", blurb: `Burst ${CONFIG.DASH_DISTANCE} m forward and hop small gaps. Mis-aim and you splash.` },
  shell: { name: "Shell", blurb: "Hide for 1.5 s. Nothing moves you, and whoever hits you bounces off." },
  spray: { name: "Pardon Me", blurb: `Spray everyone just behind you. Their feet slide for ${CONFIG.SLIP_MS / 1000} s.` },
};

export interface ArenaInfo {
  id: string;
  name: string;
  blurb: string;
  available: boolean;
  order: number;
}

export const DEFAULT_ARENA = "arena.volcano";

export const ARENAS: readonly ArenaInfo[] = [
  {
    id: DEFAULT_ARENA,
    name: "Volcano",
    blurb: "The floor crumbles into lava. Don't be the one who splashes.",
    available: true,
    order: 0,
  },
];

/** Available arenas by order, padded with null ("coming soon") to at least `minCells`. */
export function arenasForPicker(minCells = 3): Array<ArenaInfo | null> {
  const cells: Array<ArenaInfo | null> = ARENAS.filter((a) => a.available).sort((a, b) => a.order - b.order);
  while (cells.length < minCells) cells.push(null);
  return cells;
}

export const FIGHTER_ART: Record<CharacterId, string> & Partial<Record<FighterId, string>> = { elephant: elephantArt, monkey: monkeyArt, turtle: turtleArt };

/** Adds a fighter on trial to the pickers. Only a dev or test build calls this (trial/). */
export function offerFighter(item: CatalogItem & { fighterId: FighterId }, portrait: string): void {
  items.push(item);
  FIGHTER_ART[item.fighterId] = portrait;
}

export function fighterFaceHtml(id: FighterId, cls: string): string {
  return `<img class="${cls} face-art" src="${FIGHTER_ART[id]}" alt="" draggable="false">`;
}
