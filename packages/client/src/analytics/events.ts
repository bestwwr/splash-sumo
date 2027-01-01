/**
 * Every analytics event and property the game may send (docs/analytics.md). Anything not listed here is dropped
 * before sending. Never add a nickname, email, room code, account ID, URL or free text.
 */
import type { BotDifficulty, CharacterId, StatCause } from "@splash-sumo/shared";

export type GameMode = "solo" | "online" | "big_splash";
/** How a player got into a room: made it, followed an invite link, or typed the code. */
export type RoomVia = "create" | "link" | "code";
export type JoinFailure = "full" | "in_progress" | "not_found" | "too_many" | "down";

interface MatchProps {
  mode: GameMode;
  character: CharacterId;
  /** Null is not sent: in Big Splash, the bots adapt to the player. */
  bot_difficulty: BotDifficulty | null;
  humans_count: number;
  bots_count: number;
  /** 1 for the first match of the session, 2 for the second… */
  match_number: number;
}

export interface EventProps {
  session_start: { device_type: "touch" | "desktop" };
  invite_opened: Record<never, never>;
  room_created: Record<never, never>;
  room_joined: { via: RoomVia };
  room_join_failed: { via: RoomVia; reason: JoinFailure };
  match_start: MatchProps & { is_rematch: boolean; via_invite: boolean };
  match_end: MatchProps & {
    placement: number;
    draw: boolean;
    /** Null is not sent: in Big Splash, everyone comes back. */
    eliminated_by: StatCause | null;
    duration_ms: number;
    winner_is_bot: boolean;
    fps_avg: number;
    fps_p10: number;
    skills_used: number;
    rocks_thrown: number;
    rocks_hit: number;
  };
  rematch_clicked: { mode: GameMode };
}
export type EventName = keyof EventProps;

const MATCH_KEYS = ["mode", "character", "bot_difficulty", "humans_count", "bots_count", "match_number"] as const;

/** Runtime allow-list; the type makes a missing or misspelled property a compile error. */
const ALLOWED: { [E in EventName]: ReadonlyArray<keyof EventProps[E]> } = {
  session_start: ["device_type"],
  invite_opened: [],
  room_created: [],
  room_joined: ["via"],
  room_join_failed: ["via", "reason"],
  match_start: [...MATCH_KEYS, "is_rematch", "via_invite"],
  match_end: [
    ...MATCH_KEYS, "placement", "draw", "eliminated_by", "duration_ms", "winner_is_bot",
    "fps_avg", "fps_p10", "skills_used", "rocks_thrown", "rocks_hit",
  ],
  rematch_clicked: ["mode"],
};

export type SafeProps = Record<string, string | number | boolean>;

/** Keeps only allow-listed properties whose value is a finite number, a boolean or a short lowercase label. */
export function safeProps<E extends EventName>(event: E, props: EventProps[E]): SafeProps {
  const out: SafeProps = {};
  for (const key of ALLOWED[event] as readonly string[]) {
    const v = (props as Record<string, unknown>)[key];
    if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[key] = v;
    else if (typeof v === "string" && /^[a-z_]{1,20}$/.test(v)) out[key] = v;
  }
  return out;
}
