import type { GameScene } from "../../render/scene";
import { buildFighter, type FighterModel } from "../../render/fighters";
import { createSelectionGesture } from "../../render/selectionMoves";
import { CATALOG } from "../../meta/catalog";
import { HERO_LEVEL_CAP, PLAYER_LEVEL_CAP, levelFromXp } from "@splash-sumo/shared";
import type { Daily, Progress } from "../../account/progress";
import { sanitizeNickname, type Profile } from "../../meta/profile";

export interface HomeScreen {
  /** `withMove`: the equipped fighter plays its selection move once. */
  show(withMove?: boolean): void;
  hide(): void;
  /** Animate the showcase fighter's idle pose; call each frame while visible. */
  tick(t: number): void;
  /** Levels and the Daily goals button. Null progress (account off, offline, not ready) hides them all. */
  setProgress(p: Progress | null, d: Daily | null): void;
}

export interface HomeDeps {
  gs: GameScene;
  getProfile(): Profile;
  setProfile(p: Profile): void;
  onQuickPlay(): void;
  onInventory(): void;
  onFriends(): void;
  onDailyGoals(): void;
  onProfile(): void;
  /** Short account label for the Profile button: "Guest", "Saved", or "" when accounts are unavailable. */
  accountBadge(): string;
  /** Speaker and sound settings, shown beside the Profile button. */
  soundControls?: HTMLElement;
}

export function createHomeScreen(root: HTMLElement, deps: HomeDeps): HomeScreen {
  const el = document.createElement("div");
  el.className = "home hidden";
  el.innerHTML = `
    <h1 class="home-title">SPLASH <span>SUMO</span></h1>
    <div class="turntable" role="slider" tabindex="0" aria-label="Rotate fighter" aria-valuemin="0" aria-valuemax="360" aria-valuenow="0"></div>
    <div class="home-fighter">
      <span class="turn-hint">Drag to rotate</span>
      <button class="chip nick-chip" type="button"><span class="nick-text"></span></button>
      <input class="nick-input hidden" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Nickname" />
      <button class="chip change-chip" type="button">Change fighter</button>
    </div>
    <div class="home-top"><button class="profile-btn" type="button" aria-label="Open your profile"><span class="pb-initial" aria-hidden="true"></span><span>Profile</span><span class="pb-lv hidden"></span><span class="pb-badge"></span></button></div>
    <div class="home-menu">
      <button class="btn primary quick" type="button">Quick Play</button>
      <button class="btn ghost goals-btn hidden" type="button"><span>Daily goals</span> <span class="goals-count"></span><span class="fw-pill hidden">First win ×2</span></button>
      <button class="btn ghost inv" type="button">Inventory</button>
      <button class="btn ghost friends" type="button">Play with friends</button>
    </div>`;
  root.appendChild(el);

  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const nickChip = q<HTMLButtonElement>(".nick-chip");
  const nickText = q<HTMLSpanElement>(".nick-text");
  const nickInput = q<HTMLInputElement>(".nick-input");
  const pbInitial = q<HTMLSpanElement>(".pb-initial");
  const pbBadge = q<HTMLSpanElement>(".pb-badge");
  const pbLv = q<HTMLSpanElement>(".pb-lv");
  const goalsBtn = q<HTMLButtonElement>(".goals-btn");
  const goalsCount = q<HTMLSpanElement>(".goals-count");
  const fwPill = q<HTMLSpanElement>(".fw-pill");
  if (deps.soundControls) q(".home-top").prepend(deps.soundControls);
  let progress: Progress | null = null;
  let daily: Daily | null = null;

  // The splash's synthesized click can land on the menu right after it appears; swallow it.
  let shownAt = 0;
  el.addEventListener(
    "click",
    (e) => {
      if (performance.now() - shownAt < 350) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );

  let model: FighterModel | null = null;
  let shownFighter = "";
  const gesture = createSelectionGesture();
  let lastTick = 0;
  // Anything the player does here, or leaving the page, ends the move; it is not resumed.
  el.addEventListener("pointerdown", gesture.stop, true);
  el.addEventListener("keydown", gesture.stop, true);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) gesture.stop();
  });

  const turntable = q(".turntable");
  let pointer: number | null = null;
  let lastX = 0;
  function turn(degrees: number) {
    if (!model) return;
    model.root.rotation.y += degrees * Math.PI / 180;
    const angle = Math.round(model.root.rotation.y * 180 / Math.PI);
    turntable.setAttribute("aria-valuenow", String(((angle % 360) + 360) % 360));
  }
  turntable.addEventListener("pointerdown", (e) => {
    if (pointer !== null || e.button !== 0) return;
    turntable.setPointerCapture(e.pointerId);
    pointer = e.pointerId;
    lastX = e.clientX;
  });
  turntable.addEventListener("pointermove", (e) => {
    if (pointer !== e.pointerId) return;
    turn((e.clientX - lastX) * 360 / Math.min(440, turntable.clientWidth));
    lastX = e.clientX;
  });
  turntable.addEventListener("lostpointercapture", (e) => {
    if (e.pointerId === pointer) pointer = null;
  });
  turntable.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    turn(e.key === "ArrowLeft" ? -15 : 15);
  });

  function fighterName(): string {
    const p = deps.getProfile();
    return CATALOG.find((c) => c.kind === "fighter" && c.fighterId === p.equippedFighter)?.name ?? p.equippedFighter;
  }

  function refresh() {
    const p = deps.getProfile();
    const lv = progress ? ` · Lv ${levelFromXp(progress.fighters[p.equippedFighter]?.totalXp ?? 0, HERO_LEVEL_CAP).level}` : "";
    nickText.textContent = `${p.nickname} · ${fighterName()}${lv}`;
    pbLv.textContent = progress ? `Lv ${levelFromXp(progress.totalXp, PLAYER_LEVEL_CAP).level}` : "";
    pbLv.classList.toggle("hidden", !progress);
    goalsBtn.classList.toggle("hidden", !progress || !daily);
    goalsCount.textContent = daily ? `${daily.goals.filter((g) => g.completedAt !== null || g.progress >= g.target).length}/${daily.goals.length || 3}` : "";
    fwPill.classList.toggle("hidden", !daily?.firstWinAvailable);
    pbInitial.textContent = p.nickname.charAt(0).toUpperCase();
    const badge = deps.accountBadge();
    pbBadge.textContent = badge;
    pbBadge.classList.toggle("hidden", !badge);
    if (!el.classList.contains("hidden") && p.equippedFighter !== shownFighter) {
      shownFighter = p.equippedFighter;
      gesture.stop();
      model = buildFighter(p.equippedFighter, 0, { isLocal: true, showcase: true });
      deps.gs.setShowcase(model);
      turn(0);
    }
  }

  function commitNick() {
    if (nickInput.classList.contains("hidden")) return;
    const p = deps.getProfile();
    const nickname = sanitizeNickname(nickInput.value);
    nickInput.classList.add("hidden");
    nickChip.classList.remove("hidden");
    if (nickname !== p.nickname) deps.setProfile({ ...p, nickname });
    refresh();
  }

  nickChip.addEventListener("click", () => {
    nickInput.value = deps.getProfile().nickname;
    nickChip.classList.add("hidden");
    nickInput.classList.remove("hidden");
    nickInput.focus();
    nickInput.select();
  });
  nickInput.addEventListener("blur", commitNick);
  nickInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") nickInput.blur();
  });
  q<HTMLButtonElement>(".change-chip").addEventListener("click", () => deps.onInventory());
  q<HTMLButtonElement>(".inv").addEventListener("click", () => deps.onInventory());
  goalsBtn.addEventListener("click", () => deps.onDailyGoals());
  q<HTMLButtonElement>(".friends").addEventListener("click", () => deps.onFriends());
  q<HTMLButtonElement>(".profile-btn").addEventListener("click", () => deps.onProfile());
  q<HTMLButtonElement>(".quick").addEventListener("click", () => deps.onQuickPlay());

  return {
    show(withMove = false) {
      el.classList.remove("hidden");
      shownAt = performance.now();
      shownFighter = "";
      refresh();
      if (withMove) gesture.start(deps.getProfile().equippedFighter);
    },
    hide() {
      commitNick();
      el.classList.add("hidden");
      pointer = null;
      gesture.stop();
      model = null;
      shownFighter = "";
      deps.gs.setShowcase(null);
    },
    setProgress(p, d) {
      progress = p;
      daily = p ? d : null;
      refresh();
    },
    tick(t) {
      const { turns, still } = gesture.frame(Math.max(0, t - lastTick));
      lastTick = t;
      model?.setPose("idle", still && turns.length > 0 ? 0 : t, turns);
    },
  };
}
