/**
 * Game analytics (docs/analytics.md): turns what happens in the game into the few anonymous events behind the launch
 * targets. Off without a key, when the browser refuses tracking, or when its storage is blocked. Never throws.
 */
import { statLines, type BotDifficulty, type CharacterId, type MatchResult } from "@splash-sumo/shared";
import type { LoginStorage } from "../account/login";
import type { AnalyticsConfig } from "./config";
import { safeProps, type EventName, type EventProps, type GameMode, type JoinFailure, type RoomVia } from "./events";
import type { Transport } from "./transport";

/** Used for nothing but analytics. Never sent to our own servers, so it can't be tied to an account or a room. */
export const ANALYTICS_ID_KEY = "splashsumo.analyticsId";
export const ANALYTICS_SESSION_KEY = "splashsumo.analyticsSession";
/** A session ends after this long without any event (PostHog and GA use the same 30 minutes). */
export const SESSION_IDLE_MS = 30 * 60_000;
/** Starting again this soon after a result, in the same series, counts as a rematch. */
export const REMATCH_WINDOW_MS = 5 * 60_000;

export interface MatchInfo {
  mode: GameMode;
  /** Match seed: only recognises the same match after a reconnect. Kept on the device, never sent. */
  seed: number;
  /** Matches with the same series can be rematches of each other: solo, Big Splash, or one stay in one room. Never sent. */
  series: string;
  character: CharacterId;
  /** Null where the player does not choose one. */
  difficulty: BotDifficulty | null;
  humans: number;
  bots: number;
  viaInvite: boolean;
}

/** What the match view measured for the local player. */
export interface MatchPerf {
  fpsAvg: number;
  fpsP10: number;
  skillsUsed: number;
  rocksThrown: number;
  rocksHit: number;
}

/** How a match of two teams ended for the player's team. */
export interface TeamResult {
  outcome: "won" | "draw" | "lost";
  durationMs: number;
}

export interface GameAnalytics {
  /** The game was opened. */
  opened(viaInvite: boolean): void;
  roomCreated(): void;
  roomJoined(via: RoomVia): void;
  joinFailed(via: RoomVia, reason: JoinFailure): void;
  rematchClicked(mode: GameMode): void;
  matchStart(m: MatchInfo): void;
  matchEnd(m: MatchInfo, localId: string, result: MatchResult, winnerIsBot: boolean, perf: MatchPerf): void;
  teamMatchEnd(m: MatchInfo, result: TeamResult, perf: MatchPerf): void;
  /** Log out or delete account: the next player on this device is somebody new. */
  reset(): void;
  /** Send what is waiting now (the page is being hidden, or is back online). */
  flush(): void;
}

const noop = () => {};
export const NO_ANALYTICS: GameAnalytics = {
  opened: noop, roomCreated: noop, roomJoined: noop, joinFailed: noop, rematchClicked: noop,
  matchStart: noop, matchEnd: noop, teamMatchEnd: noop, reset: noop, flush: noop,
};

interface Session {
  id: string;
  /** Time of the latest event. */
  at: number;
  /** Matches started in this session. */
  matches: number;
  /** Latest match, and whether its result was counted. */
  seed: number | null;
  ended: boolean;
  /** When the latest match finished, and its series. */
  endedAt: number;
  endedSeries: string | null;
}

export interface AnalyticsDeps {
  storage: LoginStorage | null;
  transport: Transport;
  appEnv: AnalyticsConfig["appEnv"];
  deviceType: "touch" | "desktop";
  now(): number;
  uuid(): string;
}

export function createGameAnalytics(deps: AnalyticsDeps): GameAnalytics {
  const { storage, transport } = deps;
  if (!storage) return NO_ANALYTICS;

  /** Null when it can't be saved: every visit would look like a new player, so nothing is sent. */
  function playerId(): string | null {
    const known = storage!.getItem(ANALYTICS_ID_KEY);
    if (known) return known;
    storage!.setItem(ANALYTICS_ID_KEY, deps.uuid());
    return storage!.getItem(ANALYTICS_ID_KEY);
  }

  function savedSession(): Session | null {
    try {
      const s = JSON.parse(storage!.getItem(ANALYTICS_SESSION_KEY) ?? "null") as Session | null;
      return s && typeof s.id === "string" && typeof s.at === "number" && typeof s.matches === "number" ? s : null;
    } catch {
      return null;
    }
  }

  function send<E extends EventName>(id: string, s: Session, event: E, props: EventProps[E]): void {
    transport.add(event, id, {
      ...safeProps(event, props),
      session_id: s.id,
      app_env: deps.appEnv,
      // Anonymous event: PostHog builds no profile of the player.
      $process_person_profile: false,
      // No location lookup, and a placeholder so the real IP address is not stored with the event.
      $geoip_disable: true,
      $ip: "0.0.0.0",
    });
  }

  /** Runs `fn` with the current session, starting a new one after a long pause. Analytics must never break the game. */
  function withSession(fn: (track: <E extends EventName>(event: E, props: EventProps[E]) => void, s: Session) => void): void {
    try {
      const id = playerId();
      if (!id) return;
      const now = deps.now();
      const saved = savedSession();
      const fresh = !saved || now - saved.at >= SESSION_IDLE_MS || now < saved.at;
      const s: Session = fresh ? { id: deps.uuid(), at: now, matches: 0, seed: null, ended: false, endedAt: 0, endedSeries: null } : saved;
      s.at = now;
      if (fresh) send(id, s, "session_start", { device_type: deps.deviceType });
      fn((event, props) => send(id, s, event, props), s);
      storage!.setItem(ANALYTICS_SESSION_KEY, JSON.stringify(s));
    } catch {
      /* storage blocked or full: skip this event */
    }
  }

  const matchProps = (m: MatchInfo, s: Session) => ({
    mode: m.mode,
    character: m.character,
    bot_difficulty: m.difficulty,
    humans_count: m.humans,
    bots_count: m.bots,
    match_number: s.matches,
  });

  type Ending = Pick<EventProps["match_end"], "placement" | "draw" | "eliminated_by" | "duration_ms" | "winner_is_bot">;
  const countEnd = (m: MatchInfo, ending: Ending, perf: MatchPerf) => withSession((track, s) => {
    if (m.seed === s.seed && s.ended) return; // results replayed after a reconnect
    s.seed = m.seed;
    s.ended = true;
    s.endedAt = deps.now();
    s.endedSeries = m.series;
    track("match_end", {
      ...matchProps(m, s),
      ...ending,
      fps_avg: perf.fpsAvg,
      fps_p10: perf.fpsP10,
      skills_used: perf.skillsUsed,
      rocks_thrown: perf.rocksThrown,
      rocks_hit: perf.rocksHit,
    });
  });

  return {
    opened: (viaInvite) => withSession((track) => {
      if (viaInvite) track("invite_opened", {});
    }),
    roomCreated: () => withSession((track) => track("room_created", {})),
    roomJoined: (via) => withSession((track) => track("room_joined", { via })),
    joinFailed: (via, reason) => withSession((track) => track("room_join_failed", { via, reason })),
    rematchClicked: (mode) => withSession((track) => track("rematch_clicked", { mode })),
    matchStart: (m) => withSession((track, s) => {
      if (m.seed === s.seed) return; // reconnected into a match that was already counted
      s.matches++;
      s.seed = m.seed;
      s.ended = false;
      const isRematch = s.endedSeries === m.series && deps.now() - s.endedAt <= REMATCH_WINDOW_MS;
      track("match_start", { ...matchProps(m, s), is_rematch: isRematch, via_invite: m.viaInvite });
      s.endedSeries = null;
    }),
    matchEnd(m, localId, result, winnerIsBot, perf) {
      const line = statLines(result).find((l) => l.playerId === localId);
      if (!line) return;
      countEnd(m, { placement: line.place, draw: line.draw, eliminated_by: line.cause, duration_ms: line.durationMs, winner_is_bot: winnerIsBot }, perf);
    },
    teamMatchEnd(m, { outcome, durationMs }, perf) {
      const lost = outcome === "lost";
      countEnd(m, { placement: lost ? 2 : 1, draw: outcome === "draw", eliminated_by: null, duration_ms: Math.round(durationMs), winner_is_bot: lost }, perf);
    },
    reset() {
      try {
        storage.removeItem(ANALYTICS_ID_KEY);
        storage.removeItem(ANALYTICS_SESSION_KEY);
      } catch {
        /* storage unavailable */
      }
    },
    flush: () => transport.flush(),
  };
}
