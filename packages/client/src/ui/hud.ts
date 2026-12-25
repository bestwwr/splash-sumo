import { CONFIG, type MatchResult, type Player } from "@splash-sumo/shared";
import { causeText } from "./resultsText";
import { SLOT_COLORS } from "../render/players";
import { startResultsMotion, type ResultsMotion } from "./resultsMotion";
import type { XpPanelInput } from "./xpPanel";
import { createSoundButton, createSoundControls } from "./soundControl";
import type { Sound } from "../audio/sound";

const ORDINAL = ["", "1st", "2nd", "3rd", "4th"];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface ResultAction {
  id: string;
  label: string;
  onClick: () => void;
}

export interface Hud {
  setPlayers(players: Player[], localId: string): void;
  update(players: Player[], timeMs: number, suddenDeath: boolean): void;
  countdown(n: number | "GO!" | null): void;
  /** `hazard` banners have their own line, so other news never hides a warning. */
  banner(text: string, ms?: number, hazard?: boolean): void;
  /** Is any banner up right now? */
  bannerUp(): boolean;
  showResults(
    result: MatchResult,
    players: Player[],
    localId: string,
    actions: ResultAction[],
    subtitle: string,
    xp?: XpPanelInput,
  ): void;
  /** Re-render the XP card on the results screen (no-op when there is none). */
  updateXp(input: XpPanelInput): void;
  hideResults(): void;
  /** A one-line dismissible prompt on the results screen (no-op when results are not showing). */
  showNudge(text: string, onOpen: () => void): void;
  /** Does nothing unless the page was opened with ?fps. */
  setFps(fps: number): void;
  setVisible(on: boolean): void;
}

/** For us, not for players: the frame rate shows only when the page is opened with ?fps in the address. */
const fpsWanted = (): boolean => new URLSearchParams(location.search).has("fps");

export function createHud(root: HTMLElement, sound?: Sound): Hud {
  const el = document.createElement("div");
  el.className = "hud hidden";
  el.innerHTML = `
    <div class="hud-top">
      <div class="portraits"></div>
      <div class="hud-right"><div class="timer"><span class="timer-value">1:30</span><small class="timer-label">to sudden death</small></div></div>
    </div>
    ${fpsWanted() ? '<div class="fps"></div>' : ""}
    <div class="center-text"></div>
    <div class="banner hazard"></div>
    <div class="banner news"></div>
    <div class="results hidden"></div>
  `;
  root.appendChild(el);
  const portraits = el.querySelector<HTMLDivElement>(".portraits")!;
  const timerValue = el.querySelector<HTMLSpanElement>(".timer-value")!;
  const timerLabel = el.querySelector<HTMLElement>(".timer-label")!;
  const timer = el.querySelector<HTMLDivElement>(".timer")!;
  const fpsEl = el.querySelector<HTMLDivElement>(".fps");
  const center = el.querySelector<HTMLDivElement>(".center-text")!;
  const banners = [".news", ".hazard"].map((c) => ({ el: el.querySelector<HTMLDivElement>(`.banner${c}`)!, timer: 0 }));
  const results = el.querySelector<HTMLDivElement>(".results")!;
  let motion: ResultsMotion | null = null;
  const portraitEls = new Map<string, HTMLDivElement>();
  if (sound) {
    timer.before(createSoundButton(sound));
    const corner = createSoundControls(sound);
    corner.classList.add("results-sound");
    results.after(corner); // shown together with the results (style.css)
  }

  return {
    setPlayers(players, localId) {
      portraits.innerHTML = "";
      portraitEls.clear();
      for (const p of players) {
        const d = document.createElement("div");
        d.className = "portrait" + (p.id === localId ? " me" : "");
        d.style.setProperty("--slot", SLOT_COLORS[p.slot % 4]!);
        d.innerHTML = `<div class="avatar"><span>P${p.slot + 1}</span></div><div class="pname">${esc(p.id === localId ? "You" : p.nickname)}</div>`;
        portraits.appendChild(d);
        portraitEls.set(p.id, d);
      }
    },
    update(players, timeMs, suddenDeath) {
      for (const p of players) portraitEls.get(p.id)?.classList.toggle("out", !p.alive);
      if (suddenDeath) {
        timerValue.textContent = "SUDDEN DEATH";
        timerLabel.textContent = "";
        timer.classList.add("sd");
      } else {
        const left = Math.max(0, Math.ceil((CONFIG.SUDDEN_DEATH_AT_MS - timeMs) / 1000));
        timerValue.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
        timerLabel.textContent = "to sudden death";
        timer.classList.remove("sd");
        timer.classList.toggle("urgent", left <= 10);
      }
    },
    countdown(n) {
      center.textContent = n === null ? "" : String(n);
      center.classList.remove("pop");
      void center.offsetWidth; // restart animation
      if (n !== null) center.classList.add("pop");
    },
    banner(text, ms = 1800, hazard = false) {
      const b = banners[hazard ? 1 : 0]!;
      b.el.textContent = text;
      b.el.classList.add("show");
      clearTimeout(b.timer);
      b.timer = window.setTimeout(() => b.el.classList.remove("show"), ms);
    },
    bannerUp: () => banners.some((b) => b.el.classList.contains("show")),
    showResults(result, players, localId, actions, subtitle, xp) {
      const byId = new Map(players.map((p) => [p.id, p]));
      const mine = result.placements.find((p) => p.playerId === localId);
      const title = result.draw && mine?.place === 1
        ? "Draw!"
        : result.winnerId === localId
          ? "You win!"
          : `${ORDINAL[mine?.place ?? 4]} place`;
      const rows = result.placements
        .map((pl, i) => {
          const p = byId.get(pl.playerId)!;
          const by = pl.byId ? byId.get(pl.byId) : null;
          const cause = esc(causeText(pl.cause, by ? (by.id === localId ? "you" : by.nickname) : null));
          return `<li class="${pl.playerId === localId ? "me" : ""}" style="--slot:${SLOT_COLORS[p.slot % 4]};--i:${result.placements.length - 1 - i}">
            <span class="place">${ORDINAL[pl.place]}</span>
            <span class="swatch">P${p.slot + 1}</span>
            <span class="rname">${esc(p.id === localId ? `${p.nickname} (you)` : p.nickname)}</span>
            <span class="cause">${cause}</span></li>`;
        })
        .join("");
      const won = result.winnerId === localId && !result.draw;
      const embers = won ? `<span class="embers" aria-hidden="true">${Array.from({ length: 14 }, (_, i) => `<i style="--a:${(i * 360) / 14}deg;--d:${70 + ((i * 37) % 60)}px"></i>`).join("")}</span>` : "";
      motion?.stop();
      results.innerHTML = `
        <div class="card rank-card">
          <h2>${title}${embers}</h2>
          <p class="sub">${esc(subtitle)}</p>
          <ol>${rows}</ol>
        </div>
        ${xp ? '<div class="card xp-card"></div>' : ""}
        <div class="actions"></div>`;
      results.classList.remove("hidden", "has-nudge");
      results.classList.toggle("with-xp", !!xp);
      const bar = results.querySelector<HTMLDivElement>(".actions")!;
      actions.forEach((a, i) => {
        const btn = document.createElement("button");
        btn.className = `btn ${i === 0 ? "primary" : "ghost"} act-${a.id}`;
        if (i === 0) {
          // The player's XP bar lives inside the main button and becomes it once full.
          btn.classList.add("cta");
          btn.setAttribute("aria-label", a.label);
          btn.innerHTML = `<span class="cta-fill"></span><span class="cta-xp" aria-hidden="true"><span class="cta-name"></span><span class="cta-read"></span></span><span class="cta-label">${esc(a.label)}</span>`;
        } else btn.textContent = a.label;
        btn.onclick = a.onClick;
        bar.appendChild(btn);
      });
      motion = startResultsMotion({
        results,
        xpCard: results.querySelector<HTMLElement>(".xp-card"),
        xp,
        cta: bar.querySelector<HTMLButtonElement>(".cta"),
      });
    },
    updateXp(input) {
      if (results.querySelector(".xp-card")) motion?.update(input);
    },
    hideResults() {
      motion?.stop();
      motion = null;
      results.classList.add("hidden");
      results.classList.remove("has-nudge");
    },
    showNudge(text, onOpen) {
      if (results.classList.contains("hidden")) return;
      results.querySelector(".nudge")?.remove();
      const bar = document.createElement("div");
      bar.className = "nudge";
      bar.innerHTML = `<span class="nudge-text">${esc(text)}</span>
        <button class="btn primary nudge-open" type="button">Log in</button>
        <button class="nudge-x" type="button" aria-label="Dismiss">✕</button>`;
      const close = () => {
        bar.remove();
        results.classList.remove("has-nudge");
      };
      bar.querySelector<HTMLButtonElement>(".nudge-open")!.onclick = () => {
        close();
        onOpen();
      };
      bar.querySelector<HTMLButtonElement>(".nudge-x")!.onclick = close;
      results.appendChild(bar);
      results.classList.add("has-nudge");
    },
    setFps(fps) {
      if (fpsEl) fpsEl.textContent = `${Math.round(fps)} fps`;
    },
    setVisible(on) {
      el.classList.toggle("hidden", !on);
    },
  };
}
