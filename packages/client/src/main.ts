import "./style.css";
import { createTiles } from "@splash-sumo/shared";
import { createScene } from "./render/scene";
import { createControls } from "./input/input";
import { createHud } from "./ui/hud";
import { startQuickPlay } from "./game/quickPlay";
import { defaultRandomNick, loadProfile, saveProfile, type Profile } from "./meta/profile";
import { createSplashScreen } from "./ui/screens/splash";
import { createHomeScreen } from "./ui/screens/home";
import { createInventoryScreen } from "./ui/screens/inventory";
import { createSetupScreen } from "./ui/screens/setup";
import { createOnlineFlow } from "./game/onlinePlay";
import { mountEnvBadge } from "./ui/toast";
import { normalizeRoomCode } from "@splash-sumo/shared";
import { migrateStorageKeys } from "./meta/storageKeys";
import { accountConfig } from "./account/env";
import { createAccount } from "./account/session";
import { createProfileSync } from "./account/sync";
import { resumeLogin, stripAuthParams } from "./account/login";
import { serverUrl } from "./net/roomClient";

// Must run before anything below reads storage (the game was renamed from Lava Sumo).
try {
  migrateStorageKeys(localStorage);
} catch {
  /* storage unavailable */
}

const ID_KEY = "splashsumo.anonId";

function storage(key: string, value?: string): string | null {
  try {
    if (value !== undefined) localStorage.setItem(key, value);
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Anonymous ID for analytics (D8). Generated once per browser. */
if (!storage(ID_KEY)) storage(ID_KEY, crypto.randomUUID?.() ?? String(Math.random()).slice(2));

const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
const ui = document.querySelector<HTMLDivElement>("#ui")!;
const tiles = createTiles();
const gs = createScene(canvas, tiles.length);
const controls = createControls(ui);
controls.setEnabled(false);
const hud = createHud(ui);

// --- Profile (device-only; localStorage may be unavailable) ---
let profileStore: Storage | null = null;
try {
  profileStore = localStorage;
} catch {
  profileStore = null;
}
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
    account,
    onHome: () => {
      idleActive = true;
      homeActive = true;
      home.show();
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
});
// Accounts: a silent guest session in the background; never awaited by boot or play.
const accountCfg = accountConfig();
const account = createAccount(() =>
  accountCfg ? import("./account/supabasePort").then((m) => m.createSupabasePort(accountCfg)) : null,
);
const sync = createProfileSync(account, { getProfile: () => profile, setProfile: applyLocalProfile });
account.onChange((s) => {
  if (s.status === "ready") void sync.onReady();
});

/** Finish (or clean up) a Google/Apple login that left this page; runs once. */
let loginResumed = false;
function replaceUrl(u: string) {
  try {
    history.replaceState(history.state, "", u);
  } catch {
    /* ignore */
  }
}
function resumeLoginOnce(returnUrl: URL) {
  const settle = (s: { status: string }) => {
    if (loginResumed || s.status === "connecting") return;
    loginResumed = true;
    if (s.status !== "ready" || !profileStore) {
      // Accounts off/offline: still drop the auth params so a reload doesn't loop.
      const clean = stripAuthParams(returnUrl);
      if (clean !== returnUrl.pathname + returnUrl.search + returnUrl.hash) replaceUrl(clean);
      return;
    }
    resumeLogin(account, profileStore, {
      mergeUrl: `${serverUrl().http}/account/merge`,
      fetch: (...a) => fetch(...a),
      nowMs: Date.now(),
      url: returnUrl,
      replaceUrl,
    })
      .then((outcome) => {
        if (outcome === "merged") void sync.refresh();
      })
      .catch(() => {
        /* best-effort: play never depends on it */
      });
  };
  account.onChange(settle);
  settle(account.state());
}

const online = createOnlineFlow({
  accessToken: () => account.accessToken(),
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
  },
});
const inventory = createInventoryScreen(ui, {
  getProfile: () => profile,
  setProfile: commitProfile,
  onBack: () => {
    inventory.hide();
    home.show();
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
});
// ?room=ABCD deep link: consumed once, then removed from the address bar.
const linkedRoom = normalizeRoomCode(new URLSearchParams(location.search).get("room") ?? "");
if (new URLSearchParams(location.search).has("room")) {
  try {
    history.replaceState(null, "", location.pathname + location.hash);
  } catch {
    /* ignore */
  }
}
const splash = createSplashScreen(ui, {
  onContinue: () => {
    splash.hide();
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
splash.show();
// Captured before supabase-js runs, so the provider's return params are read as they arrived.
const returnUrl = new URL(location.href);
account.start();
resumeLoginOnce(returnUrl);

// --- Portrait prompt (A.7) ---
const rotate = document.createElement("div");
rotate.className = "rotate";
rotate.innerHTML = `<div><div class="phone">📱</div><p>Rotate your phone for the best view</p><button class="btn ghost">Play anyway</button></div>`;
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
