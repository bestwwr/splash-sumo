import type { GameScene } from "../../render/scene";
import { buildFighter, type FighterModel } from "../../render/fighters";
import { CATALOG } from "../../meta/catalog";
import { HERO_LEVEL_CAP, PLAYER_LEVEL_CAP, levelFromXp } from "@splash-sumo/shared";
import type { Daily, Progress } from "../../account/progress";
import { sanitizeNickname, type Profile } from "../../meta/profile";

export interface HomeScreen {
  show(): void;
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
}

export function createHomeScreen(root: HTMLElement, deps: HomeDeps): HomeScreen {
  const el = document.createElement("div");
  el.className = "home hidden";
  el.innerHTML = `
    <h1 class="home-title">SPLASH <span>SUMO</span></h1>
    <div class="home-fighter">
      <button class="chip nick-chip" type="button"><span class="nick-text"></span></button>
      <input class="nick-input hidden" maxlength="12" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Nickname" />
      <button class="chip change-chip" type="button">Tap to change ▸</button>
    </div>
    <button class="profile-btn" type="button" aria-label="Open your profile"><span class="pb-initial" aria-hidden="true"></span><span>Profile</span><span class="pb-lv hidden"></span><span class="pb-badge"></span></button>
    <div class="home-menu">
      <button class="btn primary quick" type="button">⚡ Quick Play</button>
      <button class="btn ghost goals-btn hidden" type="button">🎯 <span>Daily goals</span> <span class="goals-count"></span><span class="fw-pill hidden">First win ×2</span></button>
      <button class="btn ghost inv" type="button">🎒 Inventory</button>
      <button class="btn ghost friends" type="button">👥 Play with friends</button>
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
    if (p.equippedFighter !== shownFighter) {
      shownFighter = p.equippedFighter;
      model = buildFighter(p.equippedFighter, 0, { isLocal: true, showcase: true });
      deps.gs.setShowcase(model);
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
    show() {
      el.classList.remove("hidden");
      shownAt = performance.now();
      shownFighter = "";
      refresh();
    },
    hide() {
      commitNick();
      el.classList.add("hidden");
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
      model?.setPose("idle", t);
    },
  };
}
