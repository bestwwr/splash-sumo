import { CHARACTERS, HERO_LEVEL_CAP, SKILL_OF, levelFromXp } from "@splash-sumo/shared";
import type { Progress } from "../../account/progress";
import { CATALOG, SKILL_INFO, fighterFaceHtml, type CatalogItem } from "../../meta/catalog";
import { fightersForGrid, type Profile } from "../../meta/profile";
import type { FighterPreview } from "../../render/fighterPreview";

export interface InventoryDeps {
  getProfile(): Profile;
  setProfile(p: Profile): void;
  /** `missedMove`: a different fighter is now equipped and the player has not seen its move here. */
  onBack(missedMove: boolean): void;
  /** The live fighter shown in the detail panel's portrait. */
  preview: FighterPreview;
}

export interface InventoryScreen {
  show(): void;
  hide(): void;
  /** Hero levels and XP bars. Null progress hides them. */
  setProgress(p: Progress | null): void;
  /** Animates the previewed fighter; call each frame before the main scene renders. */
  tick(t: number): void;
}

const faceOf = (item: CatalogItem, cls: string) =>
  item.fighterId ? fighterFaceHtml(item.fighterId, cls) : `<span class="${cls}">?</span>`;

export function createInventoryScreen(root: HTMLElement, deps: InventoryDeps): InventoryScreen {
  const el = document.createElement("div");
  el.className = "inv-screen hidden";
  el.innerHTML = `
    <div class="inv-top">
      <button class="btn ghost inv-back" type="button">◂ Home</button>
      <div class="inv-tabs" role="tablist">
        <button class="inv-tab on" type="button" role="tab" aria-selected="true" data-tab="fighters"></button>
        <button class="inv-tab" type="button" role="tab" aria-selected="false" data-tab="skins">Skins · soon</button>
      </div>
    </div>
    <div class="inv-body fighters-pane">
      <div class="inv-grid"></div>
      <div class="inv-panel"></div>
    </div>
    <div class="inv-body skins-pane hidden">
      <p class="inv-empty">Skins are coming soon. Your fighters will be able to wear them here.</p>
    </div>`;
  root.appendChild(el);

  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  const grid = q<HTMLDivElement>(".inv-grid");
  const panel = q<HTMLDivElement>(".inv-panel");
  const fightersTab = q<HTMLButtonElement>('[data-tab="fighters"]');
  const skinsTab = q<HTMLButtonElement>('[data-tab="skins"]');
  const fightersPane = q<HTMLDivElement>(".fighters-pane");
  const skinsPane = q<HTMLDivElement>(".skins-pane");

  let selectedId = "";
  let equippedOnEntry = "";
  /** Fighters whose move needs no second chance on Home: main pose seen, or ended by the player. */
  const settled = new Set<string>();
  let progress: Progress | null = null;

  const heroLevel = (item: CatalogItem) => levelFromXp(progress?.fighters[item.fighterId!]?.totalXp ?? 0, HERO_LEVEL_CAP);
  const pctOf = (l: ReturnType<typeof levelFromXp>) => (l.capped ? 100 : Math.round((l.intoLevel / l.toNext) * 100));

  function cellFor(id: string): CatalogItem | undefined {
    return fightersForGrid(deps.getProfile()).find((c) => c?.id === id) ?? undefined;
  }

  function renderGrid() {
    const p = deps.getProfile();
    const cells = fightersForGrid(p);
    const count = cells.filter(Boolean).length;
    fightersTab.textContent = `Fighters (${count})`;
    grid.textContent = "";
    for (const c of cells) {
      if (!c) {
        const e = document.createElement("div");
        e.className = "inv-cell empty";
        e.setAttribute("aria-hidden", "true");
        e.textContent = "?";
        grid.appendChild(e);
        continue;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "inv-cell";
      b.dataset.id = c.id;
      const equipped = c.fighterId === p.equippedFighter;
      const selected = c.id === selectedId;
      b.classList.toggle("selected", selected);
      b.classList.toggle("equipped", equipped);
      b.setAttribute("aria-pressed", String(selected));
      b.innerHTML = `${faceOf(c, "inv-face")}<span class="inv-name">${c.name}</span>${
        equipped ? '<span class="inv-tag">EQUIPPED</span>' : ""
      }`;
      if (progress && c.fighterId) {
        const l = heroLevel(c);
        b.insertAdjacentHTML(
          "beforeend",
          `<span class="inv-lv">Lv ${l.level}</span><span class="inv-xp" aria-hidden="true"><i style="width:${pctOf(l)}%"></i></span>`,
        );
      }
      grid.appendChild(b);
    }
  }

  function bar(label: string, v: number): string {
    return `<div class="inv-stat"><span>${label}</span><div class="inv-bar" role="img" aria-label="${label} ${v} of 5"><i style="width:${(v / 5) * 100}%"></i></div><b>${v}/5</b></div>`;
  }

  function heroXpHtml(item: CatalogItem): string {
    if (!progress) return "";
    const l = heroLevel(item);
    const readout = l.capped ? `Lv ${l.level} · Max` : `${l.intoLevel} / ${l.toNext} to Lv ${l.level + 1}`;
    return `<div class="inv-herox"><span>Hero XP</span><div class="inv-bar" role="img" aria-label="Hero XP ${readout}"><i style="width:${pctOf(l)}%"></i></div><b>${readout}</b></div>`;
  }

  function renderPanel() {
    const item = cellFor(selectedId);
    if (!item?.fighterId) {
      panel.textContent = "";
      return;
    }
    const ch = CHARACTERS[item.fighterId];
    const skill = SKILL_INFO[SKILL_OF[item.fighterId]];
    const equipped = deps.getProfile().equippedFighter === item.fighterId;
    panel.innerHTML = `
      <div class="inv-head"><div class="inv-portrait">${faceOf(item, "inv-big")}</div><div><div class="inv-title">${item.name}${progress ? ` <span class="inv-lv-pill">Lv ${heroLevel(item).level}</span>` : ""}</div><div class="inv-role">${item.role ?? ""}</div></div></div>
      ${heroXpHtml(item)}
      ${bar("Power", ch.stats.power)}${bar("Agility", ch.stats.agility)}${bar("Endurance", ch.stats.endurance)}
      <div class="inv-skill"><b>${skill.name}</b> — ${skill.blurb}</div>
      <button class="btn primary inv-equip" type="button" ${equipped ? "disabled" : ""}>${equipped ? "✓ Equipped" : "Equip"}</button>`;
    // Same canvas every time: Equip and level updates redraw the panel without touching a running move.
    panel.querySelector(".inv-portrait")!.append(deps.preview.canvas);
  }

  function render() {
    renderGrid();
    renderPanel();
  }

  function setTab(tab: "fighters" | "skins") {
    deps.preview.stop();
    const f = tab === "fighters";
    fightersTab.classList.toggle("on", f);
    skinsTab.classList.toggle("on", !f);
    fightersTab.setAttribute("aria-selected", String(f));
    skinsTab.setAttribute("aria-selected", String(!f));
    fightersPane.classList.toggle("hidden", !f);
    skinsPane.classList.toggle("hidden", f);
  }

  // Listeners attached once; the grid and panel are re-rendered, so delegate.
  grid.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button.inv-cell");
    if (!b?.dataset.id) return;
    if (b.dataset.id === selectedId) {
      deps.preview.stop();
      const current = cellFor(selectedId)?.fighterId;
      if (current) settled.add(current);
      return;
    }
    selectedId = b.dataset.id;
    render();
    const fighter = cellFor(selectedId)?.fighterId;
    if (fighter) deps.preview.show(fighter, true, () => settled.add(fighter));
  });
  panel.addEventListener("click", (e) => {
    if (!(e.target as HTMLElement).closest(".inv-equip")) return;
    const item = cellFor(selectedId);
    const p = deps.getProfile();
    if (!item?.fighterId || item.fighterId === p.equippedFighter) return;
    deps.setProfile({ ...p, equippedFighter: item.fighterId });
    render();
  });
  fightersTab.addEventListener("click", () => setTab("fighters"));
  skinsTab.addEventListener("click", () => setTab("skins"));
  q<HTMLButtonElement>(".inv-back").addEventListener("click", () => {
    const { equippedFighter } = deps.getProfile();
    deps.onBack(equippedFighter !== equippedOnEntry && !settled.has(equippedFighter));
  });

  return {
    show() {
      const p = deps.getProfile();
      selectedId = CATALOG.find((c) => c.kind === "fighter" && c.fighterId === p.equippedFighter)?.id ?? "";
      equippedOnEntry = p.equippedFighter;
      settled.clear();
      setTab("fighters");
      render();
      deps.preview.show(p.equippedFighter, false);
      el.classList.remove("hidden");
    },
    hide() {
      deps.preview.hide();
      el.classList.add("hidden");
    },
    setProgress(p) {
      progress = p;
      render();
    },
    tick(t) {
      if (!el.classList.contains("hidden")) deps.preview.tick(t);
    },
  };
}
