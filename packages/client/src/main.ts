import "./style.css";
import { createTiles } from "@splash-sumo/shared";
import { createScene } from "./render/scene";
import { createFighterPreview } from "./render/fighterPreview";
import { createControls } from "./input/input";
import { createHud } from "./ui/hud";
import { createFirstMatchHelp } from "./game/firstMatchHelp";
import { startQuickPlay } from "./game/quickPlay";
import { defaultRandomNick, loadProfile, saveProfile, type Profile } from "./meta/profile";
import { createSplashScreen } from "./ui/screens/splash";
import { createHomeScreen } from "./ui/screens/home";
import { createInventoryScreen } from "./ui/screens/inventory";
import { createSetupScreen } from "./ui/screens/setup";
import { createProfileScreen } from "./ui/screens/profile";
import { createOnlineFlow } from "./game/onlinePlay";
import { setVisitRoom } from "./net/visitRoom";
import { mountEnvBadge, toast } from "./ui/toast";
import { createSoloQueue } from "./account/soloQueue";
import { fetchDaily, fetchProgress, notifyProgressChanged, onProgressChanged, type Daily, type Progress } from "./account/progress";
import { setCachedDaily, setCachedProgress } from "./game/xpPreview";
import { createDailyGoalsScreen } from "./ui/screens/dailyGoals";
import { normalizeRoomCode } from "@splash-sumo/shared";
import { migrateStorageKeys } from "./meta/storageKeys";
import { accountConfig } from "./account/env";
import { createAccount } from "./account/session";
import { createProfileSync } from "./account/sync";
import { startLogin, type LoginOutcome } from "./account/login";
import { resumeWhenSettled } from "./account/resume";
import { fetchHistory, fetchStats, recordSolo } from "./account/stats";
import { createNudge } from "./account/nudge";
import { deleteAccount } from "./account/deleteAccount";
import { beginAppleDelete, hasAppleIdentity } from "./account/appleDelete";
import { logOutAndReset, onDeviceReset } from "./account/deviceReset";
import { serverUrl } from "./net/roomClient";
import { runBoot } from "./game/boot";
import { createPageSound } from "./audio/sound";
import { createSoundButton, createSoundControls } from "./ui/soundControl";
import { startAnalytics } from "./analytics/browser";

// Must run before anything below reads storage (the game was renamed from Lava Sumo).
try {
  migrateStorageKeys(localStorage);
} catch {
  /* storage unavailable */
}

/** Anonymous usage counts (docs/analytics.md); does nothing without a key. */
const analytics = startAnalytics();

const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
const ui = document.querySelector<HTMLDivElement>("#ui")!;
const tiles = createTiles();
const gs = createScene(canvas, tiles.length);
const controls = createControls(ui);
controls.setEnabled(false);
// --- Profile (device-only; localStorage may be unavailable) ---
let profileStore: Storage | null = null;
try {
  profileStore = localStorage;
} catch {
  profileStore = null;
}
// Off on the first visit; afterwards whatever the player last chose on this device.
const sound = createPageSound(profileStore);
const help = createFirstMatchHelp({
  root: ui, // before the HUD, so the results cover it
  storage: profileStore,
  progress: () => lastProgress,
  covered: () => rotate.classList.contains("show"),
});
const hud = createHud(ui, sound);
let profile: Profile = loadProfile(profileStore, defaultRandomNick);
saveProfile(profileStore, profile);
/** Device-only apply (used by the server sync itself, so it never echoes back). */
function applyLocalProfile(p: Profile) {
  profile = p;
  saveProfile(profileStore, p);
}
/** A change made in the UI: saved on the device, then pushed to the server (debounced). */
function commitProfile(p: Profile) {
  applyLocalProfile(p);
  sync.push(p);
}

/** True while Splash or Home is up and the idle scene should animate. */
let idleActive = true;
let homeActive = false;

function startMatch() {
  idleActive = false;
  homeActive = false;
  // Landscape is preferred; try to lock it on phones that allow it (ignored elsewhere).
  (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })
    .lock?.("landscape")
    .catch(() => {});
  home.hide(); // also restores the match camera
  startQuickPlay(gs, controls, hud, {
    profile,
    // Accounts and statistics do not know a fighter on trial.
    ...(!profile.trying && { account, soloQueue, analytics }),
    nudge,
    sound,
    help,
    onHome: () => {
      idleActive = true;
      homeActive = true;
      home.show();
      void refreshProgress();
    },
    onChangeFighter: () => {
      idleActive = true;
      homeActive = false;
      setup.show();
    },
  });
}

const home = createHomeScreen(ui, {
  gs,
  getProfile: () => profile,
  setProfile: commitProfile,
  onQuickPlay: () => {
    home.hide();
    homeActive = false;
    setup.show();
  },
  onInventory: () => {
    home.hide();
    homeActive = false;
    inventory.show();
  },
  onFriends: () => {
    home.hide();
    homeActive = false;
    online.openFriends();
  },
  onDailyGoals: () => {
    home.hide();
    homeActive = false;
    dailyGoals.show(lastDaily);
  },
  onProfile: () => openProfile(backToHome),
  wayBack: {
    offered: () => online.canGoBack(),
    check: () => online.checkWayBack(),
    go: () => {
      home.hide();
      online.goBack();
    },
  },
  soundControls: createSoundControls(sound),
  accountBadge: () => {
    const s = account.state();
    if (s.status !== "ready") return "";
    return s.kind === "guest" ? "Guest" : "Saved";
  },
});
function backToHome() {
  home.show();
  homeActive = true;
  void refreshProgress();
}
// Accounts: a silent guest session in the background; never awaited by boot or play.
const accountCfg = accountConfig();
const account = createAccount(() =>
  accountCfg ? import("./account/supabasePort").then((m) => m.createSupabasePort(accountCfg)) : null,
);
const sync = createProfileSync(account, { getProfile: () => profile, setProfile: applyLocalProfile });
const soloQueue = createSoloQueue({
  storage: (() => {
    try {
      return localStorage;
    } catch {
      return null;
    }
  })(),
  userId: () => account.state().userId,
  record: (p) => recordSolo(account, p.line, p),
  onSaved: (r) => {
    if (r.xp) toast(ui, `+${r.xp.breakdown.total + r.xp.goalXp} XP saved`);
    notifyProgressChanged();
  },
});
onDeviceReset(() => soloQueue.clear());
onDeviceReset(() => analytics.reset());
onDeviceReset(() => setVisitRoom(null));
/** Levels and goals shown on Home, Inventory and Daily goals; null whenever the account is not ready. */
let lastProgress: Progress | null = null;
let lastDaily: Daily | null = null;
function applyProgress(p: Progress | null, d: Daily | null) {
  lastProgress = p;
  lastDaily = d;
  home.setProgress(p, d);
  inventory.setProgress(p);
}
let refreshSeq = 0;
async function refreshProgress() {
  const seq = ++refreshSeq;
  const uid = account.state().userId;
  if (account.state().status !== "ready") {
    applyProgress(null, null);
    return;
  }
  const [p, d] = await Promise.all([fetchProgress(account), fetchDaily(account)]);
  if (seq !== refreshSeq || account.state().userId !== uid || account.state().status !== "ready") return;
  // A failed fetch keeps what we had for this account rather than flipping levels off.
  applyProgress(p ?? lastProgress, d ?? lastDaily);
  setCachedProgress(uid, p ?? lastProgress);
  setCachedDaily(uid, d ?? lastDaily);
}
let progressUser: string | null = null;
account.onChange((s) => {
  if (s.userId !== progressUser) {
    progressUser = s.userId;
    applyProgress(null, null);
  }
  if (s.status === "ready") {
    void sync.onReady();
    void soloQueue.flush();
    void refreshProgress();
  } else if (lastProgress) applyProgress(null, null);
});
onProgressChanged(() => void refreshProgress());
void soloQueue.flush();

// Profile: reachable from Home, from the results nudge and from a login return (?profile=1).
const clearProfileParam = (u: string): string => {
  const x = new URL(u, location.href);
  x.searchParams.delete("profile");
  return `${x.pathname}${x.search}${x.hash}`;
};
const profileScreen = createProfileScreen(ui, {
  soundButton: createSoundButton(sound),
  account,
  storage: profileStore,
  appleLogin: accountCfg?.appleLogin ?? false,
  getProfile: () => profile,
  loadStats: () => fetchStats(account),
  loadHistory: () => fetchHistory(account),
  loadProgress: () => fetchProgress(account),
  startLogin: async (p) => {
    if (!profileStore) throw new Error("NOT_READY");
    await startLogin(account, p, profileStore, Date.now());
  },
  logOut: async () => {
    await logOutAndReset(account, profileStore, applyLocalProfile);
  },
  deleteAccount: () =>
    deleteAccount(account, profileStore, {
      fetch: (...a) => fetch(...a),
      serverHttp: serverUrl().http,
      setProfile: applyLocalProfile,
    }),
  reauthForDelete: async () => {
    // Only when Apple sign-in is set up here and the account really has an Apple identity; otherwise delete directly.
    if (!profileStore || !accountCfg?.appleLogin) return false;
    const session = await account.port()?.getSession();
    if (!session || session.isAnonymous || !hasAppleIdentity(session)) return false;
    await beginAppleDelete(account, profileStore, Date.now(), location);
    return true;
  },
  onBack: () => closeProfile(),
  now: () => Date.now(),
});
let profileBack: (() => void) | null = null;
function openProfile(back: () => void, outcome: LoginOutcome = "none") {
  profileBack = back;
  home.hide();
  homeActive = false;
  profileScreen.show(outcome);
}
function closeProfile() {
  const back = profileBack;
  profileBack = null;
  profileScreen.hide();
  back?.();
}
const nudge = createNudge({
  account,
  storage: profileStore,
  showNudge: (text, onOpen) => hud.showNudge(text, onOpen),
  // Opened over the results screen: Back just uncovers the results again.
  onOpen: () => openProfile(() => {}),
});

/** Finish (or clean up) a Google/Apple login or an Apple deletion that left this page; runs once. */
function replaceUrl(u: string) {
  try {
    history.replaceState(history.state, "", clearProfileParam(u));
  } catch {
    /* ignore */
  }
}
let loginOutcome: LoginOutcome = "none";
function resumeLoginOnce(returnUrl: URL) {
  resumeWhenSettled({
    account,
    storage: profileStore,
    url: returnUrl,
    replaceUrl,
    fetch: (...a) => fetch(...a),
    serverHttp: serverUrl().http,
    now: () => Date.now(),
    setProfile: applyLocalProfile,
    onMerged: (ids) => {
      if (ids) void soloQueue.restamp(ids.guestId, ids.targetId);
      void sync.refresh();
    },
    onOutcome: (outcome) => {
      loginOutcome = outcome;
      // Profile already open (opened from ?profile=1 before the outcome was known): tell the player now.
      if (profileBack && outcome !== "none" && outcome !== "linked") profileScreen.show(outcome);
    },
  });
}

/** One live fighter, shared by the screens that show it (never two at once). */
const fighterPreview = createFighterPreview(gs.renderer);
const online = createOnlineFlow({
  preview: fighterPreview,
  accessToken: () => account.accessToken(),
  account,
  nudge,
  sound,
  analytics,
  help,
  root: ui,
  gs,
  controls,
  hud,
  getProfile: () => profile,
  setProfile: commitProfile,
  setIdle: (active) => {
    idleActive = active;
    homeActive = false;
  },
  onHome: () => {
    idleActive = true;
    homeActive = true;
    home.show();
    void refreshProgress();
  },
});
const dailyGoals = createDailyGoalsScreen(ui, {
  onBack: () => {
    dailyGoals.hide();
    backToHome();
  },
});
const inventory = createInventoryScreen(ui, {
  preview: fighterPreview,
  getProfile: () => profile,
  setProfile: commitProfile,
  onBack: (missedMove) => {
    inventory.hide();
    home.show(missedMove);
    homeActive = true;
  },
});
const setup = createSetupScreen(ui, {
  getProfile: () => profile,
  setProfile: commitProfile,
  onBack: () => {
    setup.hide();
    home.show();
    homeActive = true;
  },
  onFight: () => {
    setup.hide();
    startMatch();
  },
  // The payload mode is not in the game yet. Only a dev or test build offers it; the live build leaves it out.
  ...((import.meta.env.DEV || import.meta.env.VITE_APP_ENV === "staging") && { loadPayload }),
});
// Miss Hush is not in the game yet. Only a dev or test build offers her.
if (import.meta.env.DEV || import.meta.env.VITE_APP_ENV === "staging") {
  void import("./trial/skunk").then(({ offerMissHush }) => offerMissHush(), () => {});
}
/** What opens the payload mode, once it is made. */
let openPayload: (() => void) | undefined;
/** Loads the payload mode and returns what opens it, or what says that it did not load. */
function loadPayload(): Promise<() => void> {
  return import("./payload/open").then(
    ({ createPayload }) => () => {
      openPayload ??= createPayload({
        renderer: gs.renderer,
        controls,
        ui,
        sound,
        player: () => ({ nickname: profile.nickname, character: profile.equippedFighter }),
        onHome() {
          idleActive = true;
          backToHome();
        },
        onChangeFighter() {
          idleActive = true;
          setup.show();
        },
      });
      setup.hide();
      idleActive = false;
      openPayload();
    },
    () => () => toast(ui, "Couldn't load Big Splash. Please reload the page.", 5000),
  );
}
// ?room=ABCD deep link: consumed once, then removed from the address bar.
const linkedRoom = normalizeRoomCode(new URLSearchParams(location.search).get("room") ?? "");
if (new URLSearchParams(location.search).has("room")) {
  try {
    history.replaceState(null, "", location.pathname + location.hash);
  } catch {
    /* ignore */
  }
}
analytics.opened(linkedRoom !== null);
// ?profile=1 (back from Google/Apple): open Profile once instead of Home, then drop the param.
const openProfileOnBoot = new URLSearchParams(location.search).get("profile") === "1";
if (openProfileOnBoot) replaceUrl(location.pathname + location.search + location.hash);
const splash = createSplashScreen(ui, {
  soundButton: createSoundButton(sound, { text: true }),
  onContinue: () => {
    splash.hide();
    sound.unlock();
    if (openProfileOnBoot) {
      idleActive = true;
      openProfile(backToHome, loginOutcome);
      return;
    }
    if (linkedRoom) {
      idleActive = true;
      online.joinCode(linkedRoom);
      return;
    }
    home.show();
    homeActive = true;
  },
});
mountEnvBadge(document.body);
void online.checkWayBack(); // answered while the game loads, so Home knows at once
splash.show();
// Captured before supabase-js runs, so the provider's return params are read as they arrived.
const returnUrl = new URL(location.href);
// Audio waits for the finished loading screen, so it never slows the game down.
void runBoot(gs, splash).then(() => sound.gameReady());
// The other menus carry the speaker at the right end of their top bar.
for (const bar of ui.querySelectorAll(".setup-top, .inv-top, .friends-top, .lobby-top, .dg-top")) bar.append(createSoundButton(sound));
// Not awaited: the loading screen must never wait on the account service.
account.start();
resumeLoginOnce(returnUrl);

// --- Portrait prompt (A.7) ---
const rotate = document.createElement("div");
rotate.className = "rotate";
rotate.innerHTML = `<div><div class="phone"></div><p>Rotate your phone for the best view</p><button class="btn ghost">Play anyway</button></div>`;
ui.appendChild(rotate);
let rotateDismissed = false;
rotate.querySelector("button")!.addEventListener("click", () => {
  rotateDismissed = true;
  rotate.classList.remove("show");
});
const coarse = window.matchMedia("(pointer: coarse)");
function checkOrientation() {
  const portrait = window.innerHeight > window.innerWidth;
  rotate.classList.toggle("show", coarse.matches && portrait && !rotateDismissed);
}

// --- Idle background: render the arena behind the home screen ---
function idle(now: number) {
  requestAnimationFrame(idle);
  if (!idleActive) return;
  const t = now / 1000;
  if (homeActive) home.tick(t);
  inventory.tick(t);
  online.tick(t);
  gs.arena.update(tiles, 0, t);
  gs.updateLava(t);
  gs.render(1 / 60);
}
requestAnimationFrame(idle);

window.addEventListener("resize", () => {
  gs.resize();
  checkOrientation();
});
checkOrientation();

// Block pinch-zoom / double-tap zoom / context menu during play.
document.addEventListener("gesturestart", (e) => e.preventDefault());
document.addEventListener("contextmenu", (e) => e.preventDefault());
