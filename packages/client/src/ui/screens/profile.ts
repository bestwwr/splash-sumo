/** Profile: who you are, your stats, and the account actions (log in, log out, delete). Plain DOM like the other screens. */
import { CHARACTER_IDS, HERO_LEVEL_CAP, PLAYER_LEVEL_CAP, levelFromXp, type CharacterId } from "@splash-sumo/shared";
import { ageGateStatus, submitBirthYear } from "../../account/ageGate";
import type { Progress } from "../../account/progress";
import type { LoginOutcome } from "../../account/login";
import type { Provider } from "../../account/port";
import type { Account } from "../../account/session";
import type { HistoryRow, PlayerStats } from "../../account/stats";
import { CATALOG } from "../../meta/catalog";
import type { KeyValueStorage, Profile } from "../../meta/profile";

export interface ProfileDeps {
  account: Account;
  storage: KeyValueStorage | null;
  appleLogin: boolean;
  /** Speaker, kept in the top bar. */
  soundButton?: HTMLElement;
  getProfile(): Profile;
  loadStats(): Promise<PlayerStats | null>;
  loadHistory(): Promise<HistoryRow[]>;
  /** Null when levels are unavailable (account off, offline). */
  loadProgress(): Promise<Progress | null>;
  startLogin(p: Provider): Promise<void>;
  logOut(): Promise<void>;
  deleteAccount(): Promise<boolean>;
  /**
   * Accounts with an Apple identity: re-sign in with Apple first (navigates away; the delete finishes on return)
   * and resolve true. Resolve false when that does not apply, and the delete happens directly.
   */
  reauthForDelete(): Promise<boolean>;
  onBack(): void;
  now(): number;
}

export interface ProfileScreen {
  show(outcome?: LoginOutcome): void;
  hide(): void;
}

const GUEST_NOTE = "You're playing as a guest. Your progress lives on this device. Log in to keep it if you change or reset your phone.";
const UNDER_13 = "You'll need a parent to help you log in. You can keep playing as a guest!";
const OFFLINE = "Can't reach the server right now. Your games still work.";
const DELETE_CONFIRM = "This permanently deletes your profile, items and stats. This can't be undone.";
const OUTCOME_TEXT: Partial<Record<LoginOutcome, string>> = {
  cancelled: "Login cancelled.",
  merged: "Your progress was added to your account.",
  failed: "Couldn't finish logging in. We'll try again next time.",
  mergeRejected: "Couldn't add your guest progress to this account.",
  deleted: "Your account was deleted.",
  deleteFailed: "Couldn't delete your account. Please try again.",
  deleteCancelled: "Deletion cancelled.",
};
const ORDINAL = ["", "1st", "2nd", "3rd", "4th"];
const YEARS_BACK = 100;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fighterName = (id: CharacterId) => CATALOG.find((c) => c.kind === "fighter" && c.fighterId === id)?.name ?? id;

type Panel = "choose" | "age" | "blocked" | "confirmDelete";

export function createProfileScreen(root: HTMLElement, deps: ProfileDeps): ProfileScreen {
  const el = document.createElement("div");
  el.className = "pf-screen hidden";
  root.appendChild(el);

  let panel: Panel = "choose";
  let message: string | null = null;
  let provider: Provider = "google";
  let busy = false;
  let stats: PlayerStats | null = null;
  let history: HistoryRow[] = [];
  let progress: Progress | null = null;
  let loading = false;
  let loadSeq = 0;
  let loadedFor: string | null = null;
  let unsubscribe: (() => void) | null = null;

  const state = () => deps.account.state();
  const signedIn = () => state().kind === "google" || state().kind === "apple";

  async function load() {
    const seq = ++loadSeq;
    if (state().status !== "ready") {
      loading = false;
      render();
      return;
    }
    loadedFor = state().userId;
    loading = true;
    render();
    const [s, h, pr] = await Promise.all([
      deps.loadStats().catch(() => null),
      deps.loadHistory().catch(() => [] as HistoryRow[]),
      deps.loadProgress().catch(() => null),
    ]);
    if (seq !== loadSeq) return;
    stats = s;
    history = h;
    progress = pr;
    loading = false;
    render();
  }

  function whenText(iso: string): string {
    const d = new Date(iso);
    const now = new Date(deps.now());
    const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86_400_000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Yesterday";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function statsHtml(): string {
    const st = state();
    if (st.status === "off" || st.status === "offline") return `<p class="pf-note">${OFFLINE}</p>`;
    if (loading || st.status === "connecting") return `<p class="pf-note">Loading…</p>`;
    if (!stats || stats.matches === 0) return `<p class="pf-note">No matches yet. Play one and it shows up here.</p>`;
    const rate = stats.matches > 0 ? ` (${Math.round((stats.wins / stats.matches) * 100)}%)` : "";
    const chips = CHARACTER_IDS.map((id) => {
      const wins = stats!.by_fighter[id]?.w ?? 0;
      if (!progress) return `<span class="pf-chip">${esc(fighterName(id))} ${wins}</span>`;
      const lv = levelFromXp(progress.fighters[id]?.totalXp ?? 0, HERO_LEVEL_CAP).level;
      return `<span class="pf-chip">${esc(fighterName(id))} · Lv ${lv} · ${wins} ${wins === 1 ? "win" : "wins"}</span>`;
    }).join("");
    const recent = history
      .slice(0, 5)
      .map((r) => {
        const what = r.mode === "solo" ? `Solo vs ${r.difficulty ? r.difficulty[0]!.toUpperCase() + r.difficulty.slice(1) : ""} bots` : "Online match";
        return `<li><b class="${r.place === 1 ? "win" : ""}">${ORDINAL[r.place] ?? `${r.place}th`}</b><span>${esc(what)} · ${esc(fighterName(r.fighter))}</span><i>${whenText(r.played_at)}</i></li>`;
      })
      .join("");
    return `
      <div class="pf-tiles">
        <div><b>${stats.matches}</b><span>Matches</span></div>
        <div><b class="win">${stats.wins}</b><span>Wins${rate}</span></div>
        <div><b>${stats.best_streak}</b><span>Best streak</span></div>
      </div>
      <p class="pf-note">Solo ${stats.solo_matches} · Online ${stats.online_matches} · Shoves ${stats.shoves_dealt}</p>
      <div class="pf-chips">${chips}</div>
      ${recent ? `<h3>Recent matches</h3><ul class="pf-recent">${recent}</ul>` : ""}`;
  }

  function levelHtml(): string {
    if (!progress || state().status !== "ready") return "";
    const l = levelFromXp(progress.totalXp, PLAYER_LEVEL_CAP);
    const readout = l.capped ? `Lv ${l.level} · Max` : `${l.intoLevel} / ${l.toNext} to Lv ${l.level + 1}`;
    const pct = l.capped ? 100 : Math.round((l.intoLevel / l.toNext) * 100);
    return `<div class="pf-xp"><span>Player XP</span><div class="pf-xpbar" role="img" aria-label="Player XP ${readout}"><i style="width:${pct}%"></i></div><b>${readout}</b></div>`;
  }

  function accountPanelHtml(): string {
    const st = state();
    const unavailable = st.status !== "ready" || busy;
    const dis = unavailable ? " disabled" : "";
    if (panel === "age") {
      const year = new Date(deps.now()).getFullYear();
      const options = Array.from({ length: YEARS_BACK + 1 }, (_, i) => `<option value="${year - i}">${year - i}</option>`).join("");
      return `
        <label class="pf-h" for="pf-year">What year were you born?</label>
        <select id="pf-year" class="pf-year"${busy ? " disabled" : ""}><option value=""></option>${options}</select>
        <p class="pf-small">We only use this to check you're 13 or older. We don't keep your birth year.</p>
        <button class="btn primary pf-btn" type="button" data-act="age-continue" disabled>Continue</button>
        <button class="btn ghost pf-btn" type="button" data-act="age-back"${busy ? " disabled" : ""}>Back</button>`;
    }
    if (panel === "blocked") {
      return `<p class="pf-h">${UNDER_13}</p><button class="btn ghost pf-btn" type="button" data-act="age-back">OK</button>`;
    }
    if (panel === "confirmDelete") {
      return `
        <p class="pf-h">Delete your account?</p>
        <p class="pf-note">${DELETE_CONFIRM}</p>
        <button class="btn pf-btn pf-danger" type="button" data-act="delete-confirm"${busy ? " disabled" : ""}>Delete forever</button>
        <button class="btn ghost pf-btn" type="button" data-act="delete-cancel"${busy ? " disabled" : ""}>Cancel</button>`;
    }
    const tail = `
      <div class="pf-foot">
        ${st.status === "ready" ? `<button class="pf-link" type="button" data-act="delete">Delete account</button>` : ""}
        <a class="pf-link pf-privacy" href="privacy.html">Privacy</a>
      </div>`;
    if (signedIn()) {
      return `
        <p class="pf-h">Your progress is saved</p>
        <p class="pf-note">Open the game on any phone or laptop and log in the same way to pick up where you left off.</p>
        <button class="btn ghost pf-btn" type="button" data-act="logout"${busy ? " disabled" : ""}>Log out</button>
        <p class="pf-small">Logging out removes your profile from this device. It stays saved in your account.</p>${tail}`;
    }
    return `
      <p class="pf-h">Save your progress on any device</p>
      <p class="pf-note">Log in to see the same name, fighter and stats on your phone and laptop.</p>
      <button class="btn pf-btn pf-google" type="button" data-act="google"${dis}>Continue with Google</button>
      ${deps.appleLogin ? `<button class="btn pf-btn pf-apple" type="button" data-act="apple"${dis}>Continue with Apple</button>` : ""}
      <p class="pf-small">${GUEST_NOTE}</p>${tail}`;
  }

  function render() {
    const p = deps.getProfile();
    const st = state();
    const badge = signedIn() ? `Signed in with ${st.kind === "apple" ? "Apple" : "Google"}` : "Guest player";
    const keepYear = el.querySelector<HTMLSelectElement>(".pf-year")?.value ?? "";
    el.innerHTML = `
      <div class="pf-card" role="dialog" aria-label="Profile">
        <div class="pf-top">
          <button class="btn ghost pf-back" type="button" data-act="back" aria-label="Back to Home">◂</button>
          <h1>Profile</h1>
          <span class="pf-badge${signedIn() ? " saved" : ""}">${badge}</span>
        </div>
        <div class="pf-body">
          <div class="pf-left">
            <div class="pf-who">
              <span class="pf-avatar" aria-hidden="true">${esc(p.nickname.charAt(0).toUpperCase())}</span>
              <div><b>${esc(p.nickname)}${progress && st.status === "ready" ? ` <span class="pf-lv">Lv ${levelFromXp(progress.totalXp, PLAYER_LEVEL_CAP).level}</span>` : ""}</b><span>${esc(fighterName(p.equippedFighter))}</span></div>
            </div>
            ${levelHtml()}
            ${statsHtml()}
          </div>
          <div class="pf-right">
            ${message ? `<p class="pf-msg" role="status">${esc(message)}</p>` : ""}
            ${accountPanelHtml()}
          </div>
        </div>
      </div>`;
    if (deps.soundButton) el.querySelector(".pf-top")!.append(deps.soundButton);
    const sel = el.querySelector<HTMLSelectElement>(".pf-year");
    if (sel && keepYear) {
      sel.value = keepYear;
      el.querySelector<HTMLButtonElement>('[data-act="age-continue"]')!.disabled = busy;
    }
  }

  function focusFirst(selector: string) {
    el.querySelector<HTMLElement>(selector)?.focus();
  }

  function unreachable() {
    panel = "choose";
    message = OFFLINE;
    render();
  }

  /** `askedAge`: the player just answered the age step, so an AGE_GATE error means it couldn't be saved (not a reason to ask again). */
  async function beginLogin(p: Provider, askedAge = false) {
    busy = true;
    message = null;
    render();
    try {
      await deps.startLogin(p);
    } catch (e) {
      busy = false;
      if (e instanceof Error && e.message === "AGE_GATE" && !askedAge) {
        panel = "age";
        render();
        focusFirst(".pf-year");
      } else unreachable();
      return;
    }
    busy = false;
    render();
  }

  function chooseProvider(p: Provider) {
    provider = p;
    const status = ageGateStatus(deps.storage, deps.now());
    if (status === "passed") void beginLogin(p);
    else {
      panel = status === "blocked" ? "blocked" : "age";
      message = null;
      render();
      focusFirst(panel === "age" ? ".pf-year" : '[data-act="age-back"]');
    }
  }

  async function doLogout() {
    busy = true;
    render();
    try {
      await deps.logOut();
      message = state().status === "ready" ? "Logged out. A new guest started on this device." : `Logged out. ${OFFLINE}`;
    } catch {
      message = "Couldn't log out. Please try again.";
    }
    busy = false;
    stats = null;
    history = [];
    progress = null;
    await load();
  }

  async function doDelete() {
    if (busy) return;
    busy = true;
    render();
    let ok = false;
    try {
      if (await deps.reauthForDelete()) return; // the page navigates to Apple; stay busy until it does
      ok = await deps.deleteAccount();
    } catch {
      ok = false;
    }
    busy = false;
    panel = "choose";
    message = ok ? "Your account was deleted." : "Couldn't delete your account. Please try again.";
    if (ok) {
      stats = null;
      history = [];
      await load();
    } else render();
  }

  el.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!target || (target as HTMLButtonElement).disabled) return;
    switch (target.dataset.act) {
      case "back":
        deps.onBack();
        break;
      case "google":
      case "apple":
        chooseProvider(target.dataset.act);
        break;
      case "age-continue": {
        if (busy) return;
        const year = Number(el.querySelector<HTMLSelectElement>(".pf-year")?.value);
        if (!year) return;
        if (submitBirthYear(deps.storage, year, deps.now()) === "passed") void beginLogin(provider, true);
        else {
          panel = "blocked";
          render();
          focusFirst('[data-act="age-back"]');
        }
        break;
      }
      case "age-back":
        panel = "choose";
        render();
        break;
      case "logout":
        void doLogout();
        break;
      case "delete":
        panel = "confirmDelete";
        message = null;
        render();
        focusFirst('[data-act="delete-cancel"]');
        break;
      case "delete-cancel":
        panel = "choose";
        render();
        break;
      case "delete-confirm":
        void doDelete();
        break;
    }
  });
  el.addEventListener("change", (e) => {
    if (!(e.target as HTMLElement).classList.contains("pf-year")) return;
    el.querySelector<HTMLButtonElement>('[data-act="age-continue"]')!.disabled = !(e.target as HTMLSelectElement).value;
  });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !busy) deps.onBack();
  });

  return {
    show(outcome = "none") {
      panel = "choose";
      busy = false;
      message = OUTCOME_TEXT[outcome] ?? null;
      el.classList.remove("hidden");
      render();
      unsubscribe?.();
      unsubscribe = deps.account.onChange((s) => {
        if (s.userId !== loadedFor && s.status === "ready") void load();
        else render();
      });
      void load();
    },
    hide() {
      unsubscribe?.();
      unsubscribe = null;
      loadSeq++;
      el.classList.add("hidden");
    },
  };
}
