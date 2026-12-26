/**
 * Online flow: Friends screen -> Lobby -> match (NetSource) -> back to Lobby.
 * Owns the room connection; screens and the match view are driven from its messages.
 */
import type { CharacterId, ClientMsg, ServerMsg, StartMsg } from "@splash-sumo/shared";
import { CONFIG, Phase } from "@splash-sumo/shared";
import type { GameScene } from "../render/scene";
import type { FighterPreview } from "../render/fighterPreview";
import type { Controls } from "../input/input";
import type { Hud } from "../ui/hud";
import type { Nudge } from "../account/nudge";
import type { Profile } from "../meta/profile";
import { checkRoom, connectRoom, createRoom, TooManyRequestsError, playerToken, type RoomConnection } from "../net/roomClient";
import { NetSource } from "../net/netSource";
import { setVisitRoom, visitRoom } from "../net/visitRoom";
import { createFriendsScreen } from "../ui/screens/friends";
import { createLobbyScreen } from "../ui/screens/lobby";
import { toast } from "../ui/toast";
import { runMatchView } from "./matchView";
import type { FirstMatchHelp } from "./firstMatchHelp";
import type { Account } from "../account/session";
import { fetchProgress } from "../account/progress";
import type { XpPanelInput } from "../ui/xpPanel";
import type { Sound } from "../audio/sound";
import type { GameAnalytics, MatchInfo } from "../analytics/analytics";
import type { JoinFailure, RoomVia } from "../analytics/events";
import { cachedProgress, previewXp, primeXpCache, setCachedProgress, settleOnlineXp, xpEnabled } from "./xpPreview";

export interface OnlineDeps {
  root: HTMLElement;
  gs: GameScene;
  controls: Controls;
  hud: Hud;
  /** The live fighter for the lobby portrait. */
  preview: FighterPreview;
  getProfile(): Profile;
  setProfile(p: Profile): void;
  /** Idle arena animates behind menu screens; false while a match view is running. */
  setIdle(active: boolean): void;
  /** Return to the Home screen (all online screens already hidden). */
  onHome(): void;
  /** Supabase access token for room joins (null = join as an unlinked guest). */
  accessToken?(): Promise<string | null>;
  /** Guest login nudge: counts online matches that reach results and shows the one-time prompt. */
  nudge?: Nudge;
  /** XP on the results screen (omitted/off: no XP card). */
  account?: Account;
  sound?: Sound;
  analytics?: GameAnalytics;
  help?: FirstMatchHelp;
  /** Test seams; default to the real implementations. */
  api?: Partial<OnlineApi>;
}

export interface OnlineApi {
  connectRoom: typeof connectRoom;
  createRoom: typeof createRoom;
  checkRoom: typeof checkRoom;
  runMatchView: typeof runMatchView;
  makeSource(start: StartMsg, you: string, send: (m: ClientMsg) => void): NetSource;
}

/** When the online results card looks for the server-recorded XP (ms after results), and its one retry. */
const ONLINE_XP_LOOK_MS = 2000;
const ONLINE_XP_RETRY_MS = 5000;
/** Why a room did not let the player in, and what to do next. */
const REFUSED = {
  FULL: `This room is full: ${CONFIG.NET_MAX_HUMANS} players. Create your own room, or tap Join again later`,
  IN_PROGRESS: "A match is running in this room. Tap Join again in about a minute",
  NOT_FOUND: "No open room has this code. Check it, or ask your friend for a new link",
};
const CLOSED = "Your room is closed now. Create a new one";
/** Why the way back from Home did not work. */
const NO_WAY_BACK = {
  FULL: "Your room is full right now",
  IN_PROGRESS: "A match is running in your room. Try again when it ends",
  NOT_FOUND: "Your room is closed now",
};
const JOIN_FAILURE = { FULL: "full", IN_PROGRESS: "in_progress", NOT_FOUND: "not_found", TOO_MANY: "too_many", DOWN: "down" } as const satisfies Record<string, JoinFailure>;
const DOWN = "Online play is down or busy — try Quick Play";
const TOO_MANY = "Too many tries on this network — wait a minute";

export function createOnlineFlow(deps: OnlineDeps) {
  const { root, gs, controls, hud } = deps;
  const api: OnlineApi = {
    connectRoom,
    createRoom,
    checkRoom,
    runMatchView,
    makeSource: (st, id, snd) => new NetSource(st, id, snd, () => performance.now()),
    ...deps.api,
  };
  /** Bumped on back/leave/teardown; async steps compare it after each await. */
  let gen = 0;
  let conn: RoomConnection | null = null;
  let you = "";
  let code = "";
  let view: { stop(): void } | null = null;
  let net: NetSource | null = null;
  let hadLobby = false;
  /** Takes "Reconnecting…" away; null while it is not on the screen. */
  let hideReconnecting: (() => void) | null = null;
  /** Latest lobby facts, used for the XP preview (online rows are recorded by the server). */
  let lobbyHumans = 1;
  let lobbyDifficulty: "easy" | "medium" | "hard" = "medium";
  /** Some join on this connection carried an access token; without one the server has no account to credit. */
  let tokenSent = false;
  /** How the player came to the current room; `entered` once the server has let them in. */
  let via: RoomVia = "code";
  let entered = false;
  /** The player tapped the way back on Home: if it does not work, they stay on Home. */
  let goingBack = false;

  const send = (m: ClientMsg) => conn?.send(m);

  const friends = createFriendsScreen(root, {
    onCreate: () => void create(),
    onJoin: (c) => void join(c, "code"),
    onBack: () => {
      teardown();
      deps.onHome();
    },
  });
  const lobby = createLobbyScreen(root, {
    send,
    onLeave: () => leave(),
    onPick: (c: CharacterId) => deps.setProfile({ ...deps.getProfile(), equippedFighter: c }),
    onNotice: (t) => toast(root, t),
    preview: deps.preview,
  });

  function stopView() {
    const v = view;
    view = null;
    net = null;
    v?.stop();
  }

  function connected() {
    hideReconnecting?.();
    hideReconnecting = null;
  }

  /** Drop the connection and all online UI. */
  function teardown() {
    gen++;
    goingBack = false;
    stopView();
    const c = conn;
    conn = null;
    c?.close();
    connected();
    hadLobby = false;
    lobby.hide();
    friends.hide();
  }

  function leave() {
    const c = conn;
    c?.send({ t: "leave" });
    setVisitRoom(null);
    teardown();
    deps.onHome();
  }

  function showFriends(message: string | null, isError: boolean) {
    deps.setIdle(true);
    friends.setBusy(false);
    friends.setMessage(message, isError);
    friends.show();
  }

  function fail(message: string) {
    teardown();
    showFriends(message, true);
  }

  function startMatch(s: StartMsg) {
    stopView();
    lobby.hide();
    friends.hide();
    deps.setIdle(false);
    const source = api.makeSource(s, you, send);
    net = source;
    const xpOn = xpEnabled(deps.account);
    let xp: XpPanelInput | null = null;
    const humans = lobbyHumans;
    const difficulty = lobbyDifficulty;
    /** True until this match's view is stopped (a new match or leaving replaces `net`). */
    const live = () => net === source;
    primeXpCache(deps.account);
    const mine = s.setups.find((p) => p.id === you);
    const seatedHumans = s.setups.filter((p) => !p.isBot).length;
    const match: MatchInfo | null = mine
      ? {
          mode: "online", seed: s.seed, series: `room-${gen}`, character: mine.character, difficulty,
          humans: seatedHumans, bots: s.setups.length - seatedHumans, viaInvite: via === "link",
        }
      : null;
    if (match) deps.analytics?.matchStart(match);
    view = api.runMatchView(gs, controls, hud, source, {
      subtitle: () => "Online match",
      sound: deps.sound,
      help: deps.help,
      xp: () => xp ?? undefined,
      onResult: (r, perf) => {
        const winnerIsBot = s.setups.find((p) => p.id === r.winnerId)?.isBot === true;
        if (match) deps.analytics?.matchEnd(match, you, r, winnerIsBot, perf);
        deps.nudge?.countGuestMatch();
        if (!xpOn || !tokenSent) return; // joined unverified: nothing is recorded, so no card (not "saving…" forever)
        const fighter = deps.getProfile().equippedFighter;
        const uid = deps.account?.state().userId ?? null;
        const before = cachedProgress(uid);
        const p = previewXp({ mode: "online", difficulty, humans, localId: you, userId: uid, fighter, result: r }, before);
        if (p) xp = p;
      },
      afterResults: () => {
        deps.nudge?.maybeShow();
        if (!xpOn || !xp || !deps.account) return;
        const account = deps.account;
        // The server records online matches: look after it has had a moment to, and once more if not seen yet.
        const uid = account.state().userId;
        const was = cachedProgress(uid);
        const look = (delayMs: number, retry: boolean) =>
          window.setTimeout(() => {
            if (!live() || !xp) return;
            void fetchProgress(account).then((now) => {
              if (!live() || !xp || account.state().userId !== uid) return;
              xp = settleOnlineXp(xp, was, now);
              if (now) setCachedProgress(uid, now);
              hud.updateXp(xp);
              if (xp.state === "saving" && retry) look(ONLINE_XP_RETRY_MS - ONLINE_XP_LOOK_MS, false);
            });
          }, delayMs);
        look(ONLINE_XP_LOOK_MS, true);
      },
      actions: [
        { id: "again", label: "Play again", onClick: () => { deps.analytics?.rematchClicked("online"); send({ t: "again" }); } },
        { id: "leave", label: "Leave", onClick: () => leave() },
      ],
    });
  }

  function onMsg(m: ServerMsg) {
    switch (m.t) {
      case "welcome":
        you = m.you;
        code = m.code;
        if (!entered) deps.analytics?.roomJoined(via);
        entered = true;
        goingBack = false;
        setVisitRoom(code);
        break;
      case "lobby":
        lobbyHumans = Math.max(1, m.members.length);
        lobbyDifficulty = m.difficulty;
        if (m.phase === Phase.LOBBY) {
          if (view || !hadLobby) {
            // First lobby, or back from results.
            stopView();
            hadLobby = true;
            friends.hide();
            deps.setIdle(true);
            lobby.show();
          }
          lobby.update(m, you, code);
        } else if (m.phase === Phase.RESULTS && !view) {
          // Joined (or rejoined without being in the match) while results are up: show the lobby with a
          // "Match finishing…" note until the room returns to LOBBY.
          if (!hadLobby) {
            hadLobby = true;
            friends.hide();
            deps.setIdle(true);
            lobby.show();
          }
          lobby.update(m, you, code);
        }
        break;
      case "start":
        startMatch(m);
        break;
      case "snap":
        net?.onSnap(m, performance.now());
        break;
      case "error":
        if (m.code === "REPLACED" || m.code === "KICKED" || m.code === "NOT_FOUND") setVisitRoom(null);
        if (m.code === "UPDATE_REQUIRED") location.reload();
        else if (m.code === "REPLACED") {
          teardown();
          deps.onHome();
          toast(root, "Joined from another tab");
        } else if (m.code === "KICKED") {
          teardown();
          deps.onHome();
          toast(root, "You were removed from the room");
        } else if (m.code === "FULL" || m.code === "IN_PROGRESS" || m.code === "NOT_FOUND") {
          if (goingBack) {
            teardown();
            deps.onHome();
            toast(root, NO_WAY_BACK[m.code], 4000);
            break;
          }
          if (!entered) deps.analytics?.joinFailed(via, JOIN_FAILURE[m.code]);
          const closed = entered && m.code === "NOT_FOUND";
          fail(closed ? CLOSED : REFUSED[m.code]);
          friends.setCode(closed ? "" : code);
        }
        break;
    }
  }

  function enter(c: string) {
    const p = deps.getProfile();
    code = c;
    const g = gen;
    let reconnected = false;
    tokenSent = false;
    entered = false;
    conn = api.connectRoom(
      c,
      { token: playerToken(), nickname: p.nickname, character: p.equippedFighter },
      {
        onMsg: (m) => {
          if (g === gen) onMsg(m);
        },
        onJoinSent(withToken) {
          if (g === gen && withToken) tokenSent = true;
        },
        onState(s) {
          if (g !== gen) return;
          if (s === "open") {
            connected();
            if (reconnected) net?.resetInput();
          } else if (s === "reconnecting") {
            reconnected = true;
            hideReconnecting ??= toast(root, "Reconnecting…", 0);
          } else {
            if (!entered) deps.analytics?.joinFailed(via, "down");
            teardown();
            deps.onHome();
            toast(root, "Connection lost");
          }
        },
      },
      deps.accessToken ? { accessToken: deps.accessToken } : undefined,
    );
  }

  async function create() {
    friends.setBusy(true);
    friends.setMessage("Creating room…");
    const g = ++gen;
    try {
      const c = await api.createRoom();
      if (g !== gen) return;
      deps.analytics?.roomCreated();
      via = "create";
      enter(c);
    } catch (e) {
      if (g !== gen) return;
      friends.setBusy(false);
      friends.setMessage(e instanceof TooManyRequestsError ? TOO_MANY : DOWN, true);
    }
  }

  async function join(c: string, how: RoomVia) {
    via = how;
    friends.setBusy(true);
    friends.setMessage("Joining…");
    const g = ++gen;
    const r = await api.checkRoom(c);
    if (g !== gen) return;
    // IN_PROGRESS may be our own rejoin; the server decides (replies IN_PROGRESS error if not a member).
    // The same when our own room counts as full.
    if (r === "ok" || r === "IN_PROGRESS" || (r === "FULL" && c === visitRoom())) enter(c);
    else {
      deps.analytics?.joinFailed(via, JOIN_FAILURE[r]);
      friends.setBusy(false);
      friends.setMessage(r === "TOO_MANY" ? TOO_MANY : r === "DOWN" ? DOWN : REFUSED[r], true);
      friends.setCode(c);
    }
  }

  return {
    openFriends() {
      showFriends(null, false);
    },
    /** Deep link: go straight to joining a code. */
    joinCode(c: string) {
      showFriends(null, false);
      void join(c, "link");
    },
    /** This visit was in a room and did not leave it. */
    canGoBack: () => visitRoom() !== null,
    /** Forgets that room if the server says it is closed. */
    async checkWayBack() {
      const c = visitRoom();
      if (c && (await api.checkRoom(c)) === "NOT_FOUND" && visitRoom() === c) setVisitRoom(null);
    },
    /** The way back from Home. The server decides: it knows its players, also in a full room or a running match. */
    goBack() {
      const c = visitRoom();
      if (!c) return deps.onHome();
      showFriends("Going back to your room…", false);
      friends.setBusy(true);
      gen++;
      goingBack = true;
      enter(c);
      entered = true; // already counted when they first came in
    },
    /** Animates the lobby's fighter preview; call each frame before the main scene renders. */
    tick: lobby.tick,
  };
}
