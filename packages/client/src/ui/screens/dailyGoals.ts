/** Daily goals: today's three goals with progress, the first-win bonus and the time until they refresh. */
import { GOAL_TEMPLATES, goalLabel } from "@splash-sumo/shared";
import type { Daily, DailyGoal } from "../../account/progress";
import { CATALOG } from "../../meta/catalog";

export interface DailyGoalsDeps {
  onBack(): void;
  /** Injectable clock for tests. */
  now?(): Date;
}

export interface DailyGoalsScreen {
  show(d: Daily | null): void;
  hide(): void;
}

const heroName = (id: string | null) => (id ? CATALOG.find((c) => c.fighterId === id)?.name : undefined);

/** "5 h 12 m" until the next local midnight (minutes rounded up so it never reads 0 m early). */
export function untilMidnight(now: Date): string {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  const mins = Math.max(1, Math.ceil((next - now.getTime()) / 60_000));
  return `${Math.floor(mins / 60)} h ${mins % 60} m`;
}

export function createDailyGoalsScreen(root: HTMLElement, deps: DailyGoalsDeps): DailyGoalsScreen {
  const el = document.createElement("div");
  el.className = "dg-screen hidden";
  el.innerHTML = `
    <div class="dg-card" role="dialog" aria-label="Daily goals">
      <div class="dg-top">
        <button class="btn ghost dg-back" type="button" aria-label="Back to Home">◂</button>
        <h2>Daily goals</h2>
        <span class="dg-reset"></span>
      </div>
      <div class="dg-fw hidden"><span class="dg-x2">×2</span><span>Your first win today gives double XP.</span></div>
      <div class="dg-list"></div>
    </div>`;
  root.appendChild(el);
  const list = el.querySelector<HTMLDivElement>(".dg-list")!;
  const reset = el.querySelector<HTMLSpanElement>(".dg-reset")!;
  const fw = el.querySelector<HTMLDivElement>(".dg-fw")!;
  el.querySelector<HTMLButtonElement>(".dg-back")!.addEventListener("click", () => deps.onBack());
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") deps.onBack();
  });

  function row(g: DailyGoal): HTMLElement {
    const t = GOAL_TEMPLATES.find((x) => x.id === g.templateId);
    const label = goalLabel(t ?? { kind: g.kind, target: g.target }, heroName(g.fighter));
    const done = g.completedAt !== null || g.progress >= g.target;
    const r = document.createElement("div");
    r.className = `dg-row${done ? " done" : ""}`;
    const head = document.createElement("div");
    head.className = "dg-head";
    const name = document.createElement("span");
    name.textContent = done ? `✓ ${label}` : label;
    const xp = document.createElement("span");
    xp.className = "dg-xp";
    xp.textContent = done ? `+${g.xp} XP · done` : `+${g.xp} XP`;
    head.append(name, xp);
    r.appendChild(head);
    const prog = Math.min(g.progress, g.target);
    const pct = g.target > 0 ? Math.round((prog / g.target) * 100) : 0;
    const bar = document.createElement("div");
    bar.className = "dg-bar";
    const fill = document.createElement("i");
    fill.style.width = `${done ? 100 : pct}%`;
    bar.appendChild(fill);
    if (done) r.appendChild(bar);
    else {
      const line = document.createElement("div");
      line.className = "dg-prog";
      const count = document.createElement("span");
      count.textContent = `${prog}/${g.target}`;
      line.append(bar, count);
      r.appendChild(line);
    }
    return r;
  }

  return {
    show(d) {
      list.textContent = "";
      fw.classList.toggle("hidden", !d?.firstWinAvailable);
      if (!d) {
        reset.textContent = "";
        const note = document.createElement("p");
        note.className = "dg-note";
        note.textContent = "Daily goals are unavailable right now.";
        list.appendChild(note);
      } else {
        reset.textContent = `New goals in ${untilMidnight((deps.now ?? (() => new Date()))())}`;
        for (const g of [...d.goals].sort((a, b) => a.slot - b.slot)) list.appendChild(row(g));
      }
      el.classList.remove("hidden");
      el.querySelector<HTMLButtonElement>(".dg-back")!.focus();
    },
    hide() {
      el.classList.add("hidden");
    },
  };
}
