/** Online multiplayer wire protocol (client <-> room server). Pure data + validation. */
import { CHARACTER_IDS, type CharacterId } from "./characters";
import { clampInput } from "./physics";
import type { PlayerSetup } from "./simulation";
import type { Snap } from "./snapshot";
import type { BotDifficulty, Phase } from "./types";

/** Upper bound on the optional Supabase access token carried by `join`. */
export const MAX_ACCESS_TOKEN_LENGTH = 4096;
export const PROTOCOL_VERSION = 2;

export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_CODE_LENGTH = 4;

/** Uppercase, strip whitespace; null unless exactly 4 alphabet characters. */
export function normalizeRoomCode(raw: string): string | null {
  const code = raw.toUpperCase().replace(/\s+/g, "");
  if (code.length !== ROOM_CODE_LENGTH) return null;
  for (const c of code) if (!ROOM_CODE_ALPHABET.includes(c)) return null;
  return code;
}

export function generateRoomCode(rand: () => number): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const idx = Math.min(ROOM_CODE_ALPHABET.length - 1, Math.floor(rand() * ROOM_CODE_ALPHABET.length));
    code += ROOM_CODE_ALPHABET[idx];
  }
  return code;
}

export type ClientMsg =
  | { t: "join"; token: string; nickname: string; character: CharacterId; accessToken?: string; localDate?: string }
  | { t: "in"; seq: number; dirX: number; dirZ: number; skill: boolean }
  | { t: "pick"; character: CharacterId }
  | { t: "diff"; difficulty: BotDifficulty }
  | { t: "start" }
  | { t: "again" }
  | { t: "leave" };

export interface LobbyMember {
  id: string;
  nickname: string;
  character: CharacterId;
  connected: boolean;
}

export type ErrorCode =
  | "UPDATE_REQUIRED"
  | "FULL"
  | "IN_PROGRESS"
  | "NOT_FOUND"
  | "BAD_MESSAGE"
  | "REPLACED"
  | "KICKED";

export interface StartMsg {
  t: "start";
  seed: number;
  setups: PlayerSetup[];
  countdownMs: number;
}

export type ServerMsg =
  | { t: "welcome"; you: string; code: string }
  | { t: "lobby"; phase: Phase; hostId: string; difficulty: BotDifficulty; members: LobbyMember[] }
  | StartMsg
  | ({ t: "snap" } & Snap)
  | { t: "beat" }
  | { t: "error"; code: ErrorCode };

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar date in YYYY-MM-DD (round-trips through Date.UTC), e.g. not "2026-02-30" or "0000-00-00". */
function isLocalDate(v: unknown): v is string {
  if (typeof v !== "string" || !LOCAL_DATE_RE.test(v)) return false;
  const [y, mo, d] = v.split("-").map(Number) as [number, number, number];
  if (y < 1) return false;
  const t = new Date(Date.UTC(y, mo - 1, d));
  t.setUTCFullYear(y); // Date.UTC maps years 0-99 to 1900-1999
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}
const DIFFICULTIES: readonly BotDifficulty[] = ["easy", "medium", "hard"];

function isCharacter(v: unknown): v is CharacterId {
  return typeof v === "string" && (CHARACTER_IDS as readonly string[]).includes(v);
}

export function parseClientMsg(raw: unknown): ClientMsg | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case "join":
      if (typeof m.token !== "string" || typeof m.nickname !== "string" || !isCharacter(m.character)) return null;
      if (m.accessToken !== undefined && (typeof m.accessToken !== "string" || m.accessToken.length > MAX_ACCESS_TOKEN_LENGTH)) return null;
      return {
        t: "join",
        token: m.token,
        nickname: m.nickname,
        character: m.character,
        ...(m.accessToken !== undefined ? { accessToken: m.accessToken as string } : {}),
        // Optional and advisory: an invalid date is dropped (the server falls back to UTC), never the whole join.
        ...(isLocalDate(m.localDate) ? { localDate: m.localDate } : {}),
      };
    case "in": {
      if (typeof m.seq !== "number" || !Number.isFinite(m.seq) || typeof m.skill !== "boolean") return null;
      if (typeof m.dirX !== "number" || typeof m.dirZ !== "number") return null;
      const { dirX, dirZ } = clampInput(m.dirX, m.dirZ);
      return { t: "in", seq: m.seq, dirX, dirZ, skill: m.skill };
    }
    case "pick":
      return isCharacter(m.character) ? { t: "pick", character: m.character } : null;
    case "diff": {
      const d = DIFFICULTIES.find((x) => x === m.difficulty);
      return d ? { t: "diff", difficulty: d } : null;
    }
    case "start":
    case "again":
    case "leave":
      return { t: m.t };
    default:
      return null;
  }
}
