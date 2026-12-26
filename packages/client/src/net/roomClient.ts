/** Online room client: REST helpers + a WebSocket that auto-reconnects and re-sends `join`. */
import { localDate } from "../meta/localDate";
import { watchSilence, type SilenceWatch } from "./silence";
import { CONFIG, MAX_ACCESS_TOKEN_LENGTH, PROTOCOL_VERSION, type CharacterId, type ClientMsg, type ServerMsg } from "@splash-sumo/shared";

export function serverUrl(
  env: string | undefined = import.meta.env.VITE_SERVER_URL,
  loc: { origin: string; protocol: string; hostname: string } = location,
): { http: string; ws: string } {
  let http: string;
  if (env === "self") http = loc.origin;
  else if (env) http = env.replace(/\/+$/, "");
  else http = `${loc.protocol}//${loc.hostname}:8787`;
  return { http, ws: http.replace(/^http/, "ws") };
}

const TOKEN_KEY = "splashsumo.playerToken";
const ANON_KEY = "splashsumo.anonId";

/** Stable per-browser secret for rejoining a room; older players keep their former anon id. Never goes to analytics. */
export function playerToken(): string {
  try {
    let t = localStorage.getItem(TOKEN_KEY);
    if (!t) {
      t = localStorage.getItem(ANON_KEY) ?? crypto.randomUUID?.() ?? String(Math.random()).slice(2);
      t = t.slice(0, 64);
      localStorage.setItem(TOKEN_KEY, t);
    }
    return t;
  } catch {
    return (crypto.randomUUID?.() ?? String(Math.random()).slice(2)).slice(0, 64);
  }
}

/** fetch with a timeout that also works under fake timers (AbortSignal.timeout does not). */
async function fetchTimeout(url: string, init: RequestInit = {}): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CONFIG.NET_HTTP_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** createRoom failed only because this network sent too many requests; waiting a minute helps. */
export class TooManyRequestsError extends Error {}

export async function createRoom(): Promise<string> {
  const res = await fetchTimeout(`${serverUrl().http}/rooms`, { method: "POST" });
  if (res.status === 429) throw new TooManyRequestsError("createRoom 429");
  if (!res.ok) throw new Error(`createRoom ${res.status}`);
  const body = (await res.json()) as { code?: unknown };
  if (typeof body.code !== "string") throw new Error("createRoom: bad body");
  return body.code;
}

export type RoomCheck = "ok" | "NOT_FOUND" | "FULL" | "IN_PROGRESS" | "TOO_MANY" | "DOWN";

export async function checkRoom(code: string): Promise<RoomCheck> {
  try {
    const res = await fetchTimeout(`${serverUrl().http}/rooms/${encodeURIComponent(code)}`);
    if (res.status === 200) return "ok";
    if (res.status === 404) return "NOT_FOUND";
    if (res.status === 429) return "TOO_MANY";
    if (res.status === 409) {
      const body = (await res.json().catch(() => ({}))) as { reason?: string };
      return body.reason === "FULL" ? "FULL" : "IN_PROGRESS";
    }
    return "DOWN";
  } catch {
    return "DOWN";
  }
}

export interface JoinInfo {
  token: string;
  nickname: string;
  character: CharacterId;
}
export type ConnState = "open" | "reconnecting" | "lost";
export interface RoomHandlers {
  onMsg(m: ServerMsg): void;
  onState(s: ConnState): void;
  /** Called as each (re)join goes out: whether it carried an access token (else the server records nothing). */
  onJoinSent?(withToken: boolean): void;
}
export interface RoomConnection {
  send(m: ClientMsg): void;
  close(): void;
}

const BACKOFF_MS = [500, 1000, 2000, 4000];
/** A first connection that never works is given up sooner than a room the player was already in. */
const FIRST_TRY_MS = 15_000;
/** Server errors after which retrying cannot help. */
const TERMINAL = new Set(["REPLACED", "KICKED", "FULL", "IN_PROGRESS", "NOT_FOUND", "UPDATE_REQUIRED"]);

export interface ConnectOpts {
  /** Fetched on every (re)connect just before `join` is sent; null = join without one. */
  accessToken?: () => Promise<string | null>;
}

export function connectRoom(code: string, join: JoinInfo, handlers: RoomHandlers, opts: ConnectOpts = {}): RoomConnection {
  const url = `${serverUrl().ws}/rooms/${encodeURIComponent(code)}/ws?v=${PROTOCOL_VERSION}`;
  let ws: WebSocket | null = null;
  let closed = false;
  let terminal = false;
  let attempt = 0;
  let deadline = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wasIn = false;
  const tryUntil = () => Date.now() + (wasIn ? CONFIG.NET_REJOIN_TRY_MS : FIRST_TRY_MS);
  /** Time ran out while the page was in the background: the next try is when the player looks at it again. */
  let parked = false;

  /** The player is back on the page, or the phone is back online: try at once, with the full time again. */
  function wake() {
    if (document.hidden || deadline === 0) return;
    deadline = tryUntil();
    if (timer === null && !parked) return; // a try is already running
    if (timer) clearTimeout(timer);
    attempt = 0;
    open();
  }
  function stopListening() {
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("online", wake);
  }
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("online", wake);

  function open() {
    timer = null;
    parked = false;
    const sock = new WebSocket(url);
    ws = sock;
    let done = false;
    let watch: SilenceWatch | null = null;
    // A socket that never opens would otherwise hang the UI: treat it like any other drop.
    const connectTimer = setTimeout(() => {
      if (ws !== sock || sock.readyState === 1) return;
      try {
        sock.close();
      } catch {
        /* already closed */
      }
      onDown();
    }, CONFIG.NET_CONNECT_TIMEOUT_MS);
    sock.onopen = () => {
      if (ws !== sock) return;
      clearTimeout(connectTimer);
      attempt = 0;
      deadline = 0;
      wasIn = true;
      const sendJoin = (accessToken: string | null) => {
        if (ws !== sock || sock.readyState !== 1) return;
        // A token the server's parser would reject would fail the whole join (and loop reconnects): join unverified.
        const ok = accessToken && accessToken.length <= MAX_ACCESS_TOKEN_LENGTH;
        sock.send(JSON.stringify({ t: "join", localDate: localDate(), ...join, ...(ok ? { accessToken } : {}) }));
        handlers.onJoinSent?.(!!ok);
        // "open" only once the join is out, so callers' sends can never overtake it.
        handlers.onState("open");
        watch = watchSilence(() => {
          sock.close();
          onDown(); // the close event of a silent line can take a minute
        });
      };
      if (opts.accessToken) opts.accessToken().then(sendJoin, () => sendJoin(null));
      else sendJoin(null);
    };
    sock.onmessage = (e) => {
      if (ws !== sock) return;
      let m: ServerMsg;
      try {
        m = JSON.parse(String(e.data)) as ServerMsg;
      } catch {
        return;
      }
      watch?.heard(m);
      if (m.t === "error" && TERMINAL.has(m.code)) {
        terminal = true;
        stopListening();
      }
      handlers.onMsg(m);
    };
    sock.onclose = () => onDown();
    function onDown() {
      clearTimeout(connectTimer);
      watch?.stop();
      if (done) return;
      done = true;
      if (ws !== sock || closed || terminal) return;
      if (deadline === 0) deadline = tryUntil();
      const left = deadline - Date.now();
      if (left <= 0) {
        if (wasIn && document.hidden) {
          parked = true;
          return;
        }
        stopListening();
        handlers.onState("lost");
        return;
      }
      handlers.onState("reconnecting");
      const delay = Math.min(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!, left);
      attempt++;
      timer = setTimeout(open, delay);
    }
  }
  open();

  return {
    send(m) {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(m));
    },
    close() {
      closed = true;
      stopListening();
      if (timer) clearTimeout(timer);
      try {
        ws?.close();
      } catch {
        /* already closed */
      }
    },
  };
}
