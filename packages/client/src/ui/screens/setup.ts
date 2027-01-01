import { SKILL_OF, type BotDifficulty, type FighterId } from "@splash-sumo/shared";
import { arenasForPicker, SKILL_INFO, fighterFaceHtml } from "../../meta/catalog";
import { equip, fighterOf, fightersForGrid, type Profile } from "../../meta/profile";

export interface SetupDeps {
  getProfile(): Profile;
  setProfile(p: Profile): void;
  onBack(): void;
  onFight(): void;
  /** Loads the payload mode and returns what opens it. Its map is in the picker only with this. */
  loadPayload?(): Promise<() => void>;
}

export interface SetupScreen {
  show(): void;
  hide(): void;
}

const DIFFS: ReadonlyArray<{ id: BotDifficulty; label: string }> = [
  { id: "easy", label: "Easy" },
  { id: "medium", label: "Medium" },
  { id: "hard", label: "Hard" },
];

/** The payload mode is not in the game yet. Only a dev or test build can offer its map; the live build leaves it out. */
const PAYLOAD = import.meta.env.DEV || import.meta.env.VITE_APP_ENV === "staging";
const BIG_SPLASH = {
  id: "arena.payload",
  name: "Big Splash",
  face: '<svg class="setup-face" width="1.4em" height="1em" viewBox="0 0 42 30" aria-hidden="true"><path fill="#ffd23f" d="M9 6c1 3 4 4 8 3a6 6 0 1 1 11 2v4H12C9 13 8 9 9 6Z"/><path fill="#ff853c" d="m28 6 7 2-7 3ZM3 14h36l-4 13H7Z"/><path fill="#622514" d="M5 18h32l-1 4H6ZM23 7h2v2h-2Z"/></svg>',
};

export function createSetupScreen(root: HTMLElement, deps: SetupDeps): SetupScreen {
  const el = document.createElement("div");
  el.className = "setup-screen hidden";
  el.innerHTML = `
    <div class="setup-top">
      <button class="btn ghost setup-back" type="button">◂ Back</button>
      <h1 class="setup-title">QUICK PLAY</h1>
    </div>
    <div class="setup-row"><div class="setup-label">MAP</div><div class="setup-cards setup-maps"></div></div>
    <div class="setup-row"><div class="setup-label">FIGHTER</div><div class="setup-cards setup-fighters"></div></div>
    <div class="setup-row setup-bottom">
      <div class="setup-label">BOTS</div>
      <div class="setup-seg" role="group" aria-label="Bot difficulty"></div>
      <button class="btn primary setup-fight" type="button">FIGHT!</button>
    </div>
    <p class="setup-hint"><span class="hint-fine">WASD / arrows move · Space = skill</span><span class="hint-coarse">Drag to move · tap the button for your skill</span></p>`;
  root.appendChild(el);

  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const maps = q<HTMLDivElement>(".setup-maps");
  const fighters = q<HTMLDivElement>(".setup-fighters");
  const seg = q<HTMLDivElement>(".setup-seg");
  /** Whether that map is picked. The saved profile does not know it yet. */
  let bigSplash = false;

  function render() {
    const p = deps.getProfile();
    if (PAYLOAD) setLoading(false);

    maps.textContent = "";
    for (const a of PAYLOAD && deps.loadPayload ? [...arenasForPicker(1), BIG_SPLASH, null] : arenasForPicker()) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "setup-card setup-map";
      if (!a) {
        b.classList.add("locked");
        b.setAttribute("aria-disabled", "true");
        b.tabIndex = -1;
        b.innerHTML = `<span class="setup-name">Coming soon</span>`;
      } else {
        const sel = a.id === (PAYLOAD && bigSplash ? BIG_SPLASH.id : p.arena);
        b.dataset.arena = a.id;
        b.classList.toggle("selected", sel);
        b.setAttribute("aria-pressed", String(sel));
        b.innerHTML = `<svg class="setup-face" width="1.4em" height="1em" viewBox="0 0 42 30" aria-hidden="true"><path fill="#ff853c" d="M1 29 15 9h12l14 20H1ZM16 1l4 5h-4l-4-5Zm11 0h5l-6 5h-4Z"/><path fill="#622514" d="m9 25 8-12 4 6 4-6 8 12Z"/></svg><span class="setup-name">${a.name}</span>${
          sel ? '<span class="setup-check" aria-hidden="true">✓</span>' : ""
        }`;
        if (PAYLOAD && a === BIG_SPLASH) b.querySelector("svg")!.outerHTML = BIG_SPLASH.face;
      }
      maps.appendChild(b);
    }

    fighters.textContent = "";
    for (const c of fightersForGrid(p)) {
      if (!c?.fighterId) continue;
      // The payload mode has only the fighters that players can choose.
      if (PAYLOAD && bigSplash && c.onTrial) continue;
      const sel = c.fighterId === (PAYLOAD && bigSplash ? p.equippedFighter : fighterOf(p));
      const b = document.createElement("button");
      b.type = "button";
      b.className = "setup-card setup-fighter";
      b.dataset.fighter = c.fighterId;
      b.classList.toggle("selected", sel);
      b.setAttribute("aria-pressed", String(sel));
      b.innerHTML = `${fighterFaceHtml(c.fighterId, "setup-face")}
        <span class="setup-info"><span class="setup-name">${c.name}</span><span class="setup-sub">${c.role ?? ""} · ${
          SKILL_INFO[SKILL_OF[c.fighterId]].name
        }</span></span>${sel ? '<span class="setup-check" aria-hidden="true">✓</span>' : ""}`;
      fighters.appendChild(b);
    }

    seg.textContent = "";
    if (PAYLOAD && bigSplash) {
      seg.innerHTML = '<span class="setup-diff" style="display: grid; place-items: center; cursor: default">3 vs 3 · They adjust to you</span>';
      return;
    }
    for (const d of DIFFS) {
      const sel = d.id === p.difficulty;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "setup-diff";
      b.dataset.diff = d.id;
      b.classList.toggle("selected", sel);
      b.setAttribute("aria-pressed", String(sel));
      b.textContent = sel ? `✓ ${d.label}` : d.label;
      seg.appendChild(b);
    }
  }

  function setLoading(loading: boolean) {
    const fight = q<HTMLButtonElement>(".setup-fight");
    fight.disabled = loading;
    fight.textContent = loading ? "Loading…" : "FIGHT!";
  }

  async function openPayload(load: () => Promise<() => void>) {
    setLoading(true);
    const open = await load();
    // Whoever went back or picked something else in the meantime does not want it any more.
    if (el.classList.contains("hidden") || !q<HTMLButtonElement>(".setup-fight").disabled) return;
    setLoading(false);
    open();
  }

  // Listeners attached once; rows are re-rendered, so delegate.
  maps.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button.setup-map");
    if (!b || b.getAttribute("aria-disabled") === "true" || !b.dataset.arena) return;
    if (PAYLOAD) {
      bigSplash = b.dataset.arena === BIG_SPLASH.id;
      if (bigSplash) return render();
    }
    const p = deps.getProfile();
    if (p.arena !== b.dataset.arena) deps.setProfile({ ...p, arena: b.dataset.arena });
    render();
  });
  fighters.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button.setup-fighter");
    const id = b?.dataset.fighter as FighterId | undefined;
    if (!id) return;
    const p = deps.getProfile();
    if (fighterOf(p) !== id) deps.setProfile(equip(p, id));
    render();
  });
  seg.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button.setup-diff");
    const id = b?.dataset.diff as BotDifficulty | undefined;
    if (!id) return;
    const p = deps.getProfile();
    if (p.difficulty !== id) deps.setProfile({ ...p, difficulty: id });
    render();
  });
  q<HTMLButtonElement>(".setup-back").addEventListener("click", () => deps.onBack());
  q<HTMLButtonElement>(".setup-fight").addEventListener("click", () =>
    PAYLOAD && bigSplash ? void openPayload(deps.loadPayload!) : deps.onFight(),
  );

  return {
    show() {
      render();
      el.classList.remove("hidden");
    },
    hide() {
      el.classList.add("hidden");
    },
  };
}
