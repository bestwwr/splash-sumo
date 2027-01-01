import { CHARACTER_IDS, sanitizeNickname as sanitizeNicknameShared, type BotDifficulty, type CharacterId, type FighterId } from "@splash-sumo/shared";
import { ARENAS, CATALOG, DEFAULT_ARENA, type CatalogItem } from "./catalog";

export interface KeyValueStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export interface Profile {
  version: 1;
  nickname: string;
  equippedFighter: CharacterId;
  /**
   * A fighter on trial (test build), picked instead of the equipped one until the page closes. Only solo matches use it:
   * rooms and accounts know only the fighters that players can choose.
   */
  trying?: FighterId;
  difficulty: BotDifficulty;
  arena: string;
  owned: string[];
  equippedSkins: Partial<Record<CharacterId, string>>;
}

const PROFILE_KEY = "splashsumo.profile.v1";
const LEGACY_NICK_KEY = "splashsumo.nickname";
const DIFFICULTIES: readonly BotDifficulty[] = ["easy", "medium", "hard"];

export function sanitizeNickname(raw: string, randomNick: () => string = defaultRandomNick): string {
  return sanitizeNicknameShared(raw, randomNick);
}

export function defaultRandomNick(): string {
  return `Player${Math.floor(100 + Math.random() * 900)}`;
}

function read(storage: KeyValueStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function loadProfile(storage: KeyValueStorage | null, randomNick: () => string): Profile {
  let saved: Record<string, unknown> = {};
  const raw = read(storage, PROFILE_KEY);
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (isRecord(parsed)) saved = parsed;
    } catch {
      /* garbage: fall back to defaults */
    }
  }

  const nickSource = typeof saved.nickname === "string" ? saved.nickname : read(storage, LEGACY_NICK_KEY) ?? "";
  const nickname = sanitizeNickname(nickSource, randomNick);

  const known = new Set(CATALOG.map((c) => c.id));
  const savedOwned = Array.isArray(saved.owned) ? saved.owned.filter((x): x is string => typeof x === "string") : [];
  const owned = [...new Set([...savedOwned, ...CATALOG.filter((c) => c.defaultOwned).map((c) => c.id)])].filter((id) =>
    known.has(id),
  );

  let equippedFighter: CharacterId = "elephant";
  if (typeof saved.equippedFighter === "string") {
    const id = saved.equippedFighter;
    if ((CHARACTER_IDS as readonly string[]).includes(id) && owned.includes(`fighter.${id}`)) {
      equippedFighter = id as CharacterId;
    }
  }

  const difficulty = DIFFICULTIES.find((d) => d === saved.difficulty) ?? "medium";

  const arena = ARENAS.some((a) => a.id === saved.arena && a.available) ? (saved.arena as string) : DEFAULT_ARENA;

  const equippedSkins: Partial<Record<CharacterId, string>> = {};
  if (isRecord(saved.equippedSkins)) {
    for (const c of CHARACTER_IDS) {
      const skin = saved.equippedSkins[c];
      if (typeof skin === "string" && owned.includes(skin)) equippedSkins[c] = skin;
    }
  }

  return { version: 1, nickname, equippedFighter, difficulty, arena, owned, equippedSkins };
}

export function saveProfile(storage: KeyValueStorage | null, p: Profile): void {
  try {
    storage?.setItem(PROFILE_KEY, JSON.stringify(p));
  } catch {
    /* device-only persistence is best effort */
  }
}

/** Who fights in a solo match. */
export function fighterOf(p: Profile): FighterId {
  return p.trying ?? p.equippedFighter;
}

export function equip(p: Profile, id: FighterId): Profile {
  return (CHARACTER_IDS as readonly FighterId[]).includes(id)
    ? { ...p, equippedFighter: id as CharacterId, trying: undefined }
    : { ...p, trying: id };
}

/** Owned fighters, and those on trial, by order, padded with null ("?" slots) to a multiple of 3 that is >= minCells. */
export function fightersForGrid(
  profile: Profile,
  minCells = 6,
  catalog: readonly CatalogItem[] = CATALOG,
): Array<CatalogItem | null> {
  const cells: Array<CatalogItem | null> = catalog
    .filter((c) => c.kind === "fighter" && (c.onTrial || profile.owned.includes(c.id)))
    .sort((a, b) => a.order - b.order);
  const target = Math.max(minCells, Math.ceil(cells.length / 3) * 3);
  while (cells.length < target) cells.push(null);
  return cells;
}

export interface ServerProfile {
  nickname: string;
  equipped_fighter: CharacterId;
  equipped_skins: Record<string, string>;
  difficulty: BotDifficulty;
  arena: string;
}

/**
 * Merge the server's profile + inventory over the device profile. Never yields an invalid Profile:
 * anything the server sends that is unknown or not owned falls back to the device's valid choice.
 */
export function applyServerProfile(local: Profile, server: ServerProfile, owned: string[]): Profile {
  const known = new Set(CATALOG.map((c) => c.id));
  const ownedSet = new Set([...owned, ...CATALOG.filter((c) => c.defaultOwned).map((c) => c.id)].filter((id) => known.has(id)));
  const isOwned = (id: unknown): id is string => typeof id === "string" && ownedSet.has(id);

  const fighterOk = (id: unknown): id is CharacterId =>
    typeof id === "string" && (CHARACTER_IDS as readonly string[]).includes(id) && ownedSet.has(`fighter.${id}`);
  const equippedFighter: CharacterId = fighterOk(server.equipped_fighter)
    ? server.equipped_fighter
    : fighterOk(local.equippedFighter)
      ? local.equippedFighter
      : "elephant";

  const equippedSkins: Partial<Record<CharacterId, string>> = {};
  const serverSkins = isRecord(server.equipped_skins) ? server.equipped_skins : {};
  for (const c of CHARACTER_IDS) {
    if (!(c in serverSkins)) continue;
    const s = serverSkins[c];
    if (isOwned(s)) equippedSkins[c] = s;
    else if (isOwned(local.equippedSkins[c])) equippedSkins[c] = local.equippedSkins[c];
  }

  return {
    version: 1,
    nickname: sanitizeNickname(typeof server.nickname === "string" ? server.nickname : local.nickname, () => local.nickname),
    equippedFighter,
    trying: local.trying,
    difficulty: DIFFICULTIES.find((d) => d === server.difficulty) ?? local.difficulty,
    arena: ARENAS.some((a) => a.id === server.arena && a.available) ? server.arena : local.arena,
    owned: [...ownedSet],
    equippedSkins,
  };
}
