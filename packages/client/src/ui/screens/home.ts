import type { GameScene } from "../../render/scene";
import { buildFighter, type FighterModel } from "../../render/fighters";
import { createSelectionGesture } from "../../render/selectionMoves";
import { CATALOG } from "../../meta/catalog";
import { HERO_LEVEL_CAP, PLAYER_LEVEL_CAP, levelFromXp } from "@splash-sumo/shared";
import type { Daily, Progress } from "../../account/progress";
import { fighterOf, sanitizeNickname, type Profile } from "../../meta/profile";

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
  /** The way back into the room this visit was in: offer it, check that the room is still there, take it. */
  wayBack?: { offered(): boolean; check(): Promise<void>; go(): void };
  /** Short account label for the Profile button: "Guest", "Saved", or "" when accounts are unavailable. */
  accountBadge(): string;
  /** Speaker and sound settings, shown beside the Profile button. */
  soundControls?: HTMLElement;
}

const PENCIL = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L8.5 19z"/><path d="M14.5 6l3.5 3.5"/></svg>`;

export function createHomeScreen(root: HTMLElement, deps: HomeDeps): HomeScreen {
  const el = document.createElement("div");
  el.className = "home hidden";
  el.innerHTML = `
    <h1 class="home-title">SPLASH <span>SUMO</span></h1>
    <div class="turntable" role="slider" tabindex="0" aria-label="Rotate fighter" aria-valuemin="0" aria-valuemax="360" aria-valuenow="0"></div>
    <div class="home-fighter">
      <span class="hf-name"></span><span class="hf-lv hidden"></span>
      <button class="chip change-chip" type="button">Change fighter</button>
    </div>
    <div class="home-top"><div class="profile-bar">
      <button class="profile-btn" type="button"></button>
      <span class="pb-initial" aria-hidden="true"></span>
      <span class="pb-nick" aria-hidden="true"></span>
      <button class="nick-edit" type="button" aria-label="Edit nickname">${PENCIL}</button>
      <input class="nick-input hidden" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Nickname" />
      <span class="pb-lv hidden" aria-hidden="true"></span>
      <span class="pb-badge" aria-hidden="true"></span>
    </div></div>
    <div class="home-menu">
      <button class="btn primary way-back hidden" type="button">Back to your room</button>
      <button class="btn primary quick" type="button">Quick Play</button>
      <button class="btn ghost goals-btn hidden" type="button"><span>Daily goals</span> <span class="goals-count"></span><span class="fw-pill hidden">First win ×2</span></button>
      <button class="btn ghost inv" type="button">Inventory</button>
      <button class="btn ghost friends" type="button">Play with friends</button>
    </div>`;
  root.appendChild(el);

  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const heroName = q<HTMLSpanElement>(".hf-name");
  const heroLv = q<HTMLSpanElement>(".hf-lv");
  const profileBtn = q<HTMLButtonElement>(".profile-btn");
  const nickEdit = q<HTMLButtonElement>(".nick-edit");
  const pbNick = q<HTMLSpanElement>(".pb-nick");
  const nickInput = q<HTMLInputElement>(".nick-input");
  const pbInitial = q<HTMLSpanElement>(".pb-initial");
  const pbBadge = q<HTMLSpanElement>(".pb-badge");
  const pbLv = q<HTMLSpanElement>(".pb-lv");
  const goalsBtn = q<HTMLButtonElement>(".goals-btn");
  const goalsCount = q<HTMLSpanElement>(".goals-count");
  const wayBackBtn = q<HTMLButtonElement>(".way-back");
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
    const fighter = fighterOf(deps.getProfile());
    return CATALOG.find((c) => c.kind === "fighter" && c.fighterId === fighter)?.name ?? fighter;
  }

  function refresh() {
    const p = deps.getProfile();
    const fighter = fighterOf(p);
    heroName.textContent = fighterName();
    heroLv.textContent = progress ? `Lv ${levelFromXp(progress.fighters[fighter]?.totalXp ?? 0, HERO_LEVEL_CAP).level}` : "";
    heroLv.classList.toggle("hidden", !progress);
    pbNick.textContent = p.nickname;
    pbLv.textContent = progress ? `Lv ${levelFromXp(progress.totalXp, PLAYER_LEVEL_CAP).level}` : "";
    pbLv.classList.toggle("hidden", !progress);
    goalsBtn.classList.toggle("hidden", !progress || !daily);
    goalsCount.textContent = daily ? `${daily.goals.filter((g) => g.completedAt !== null || g.progress >= g.target).length}/${daily.goals.length || 3}` : "";
    fwPill.classList.toggle("hidden", !daily?.firstWinAvailable);
    wayBackBtn.classList.toggle("hidden", !deps.wayBack?.offered());
    pbInitial.textContent = p.nickname.charAt(0).toUpperCase();
    const badge = deps.accountBadge();
    pbBadge.textContent = badge;
    pbBadge.classList.toggle("hidden", !badge);
    profileBtn.setAttribute("aria-label", ["Open your profile", p.nickname, pbLv.textContent, badge].filter(Boolean).join(", "));
    if (!el.classList.contains("hidden") && fighter !== shownFighter) {
      shownFighter = fighter;
      gesture.stop();
      model = buildFighter(fighter, 0, { isLocal: true, showcase: true });
      // Her feet are so small that the tile hides them. The others stand as deep in it, but it does not show as much.
      deps.gs.setShowcase(model, fighter === "skunk");
      turn(0);
    }
  }

  function commitNick() {
    if (nickInput.classList.contains("hidden")) return;
    const p = deps.getProfile();
    const nickname = sanitizeNickname(nickInput.value);
    nickInput.classList.add("hidden");
    pbNick.classList.remove("hidden");
    nickEdit.classList.remove("hidden");
    if (nickname !== p.nickname) deps.setProfile({ ...p, nickname });
    refresh();
  }

  nickEdit.addEventListener("click", () => {
    nickInput.value = deps.getProfile().nickname;
    pbNick.classList.add("hidden");
    nickEdit.classList.add("hidden");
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
  profileBtn.addEventListener("click", () => deps.onProfile());
  wayBackBtn.addEventListener("click", () => deps.wayBack?.go());
  q<HTMLButtonElement>(".quick").addEventListener("click", () => deps.onQuickPlay());

  return {
    show(withMove = false) {
      el.classList.remove("hidden");
      shownAt = performance.now();
      shownFighter = "";
      refresh();
      void deps.wayBack?.check().then(refresh);
      if (withMove) gesture.start(fighterOf(deps.getProfile()));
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
