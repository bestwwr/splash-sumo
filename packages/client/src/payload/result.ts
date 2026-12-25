/**
 * The card after a match: how far both tubs came, or how fast they got home, what each fighter did best, and the
 * ways to go on.
 */
import { PAYLOAD, type PayloadMatch, type PayloadSetup, type RoundResult } from "@splash-sumo/shared/src/payload";
import { FIGHTER_ART } from "../meta/catalog";
import { YOU } from "./solo";

const team = (name: string, side: "us" | "them") => `
  <div class="pl-team" data-side="${side}">
    <b>${name}</b><b class="pl-reached"></b><span class="pl-course"><i class="pl-way"></i><i class="pl-duck"></i></span><ul></ul>
  </div>`;

const fighter = ({ id, character }: PayloadSetup, line: string) => `
  <li><img src="${FIGHTER_ART[character]}" alt="${character}">${id === YOU ? '<i class="pl-you">YOU</i>' : ""}${line}</li>`;

export interface ResultLinks {
  /** One line about each fighter, by id. */
  highlights(): Map<string, string>;
  rematch(): void;
  changeFighter(): void;
  home(): void;
}

export function createResult(
  ui: HTMLElement,
  { highlights, rematch, changeFighter, home }: ResultLinks,
): (match: PayloadMatch, open: boolean) => void {
  const card = document.createElement("div");
  card.className = "pl-result";
  card.hidden = true;
  card.innerHTML = `${team("Your team", "us")}${team("Rivals", "them")}
    <div class="pl-ways">
      <button class="btn primary" type="button">Rematch</button>
      <button class="btn ghost" type="button">Change fighter</button>
      <button class="btn ghost" type="button">Home</button>
    </div>`;
  ui.append(card);
  const teams = [...card.querySelectorAll<HTMLElement>(".pl-team")];
  const buttons = card.querySelectorAll("button");
  [rematch, changeFighter, home].forEach((goOn, i) => (buttons[i]!.onclick = goOn));

  return ({ results, setups }, open) => {
    if (open !== card.hidden) return;
    card.hidden = !open;
    if (!open) return;
    for (const result of results) showWay(teams[result.team]!, result);
    const lines = highlights();
    teams.forEach((box, i) => {
      const fighters = setups.filter((s) => s.team === i);
      box.querySelector("ul")!.innerHTML = fighters.map((s) => fighter(s, lines.get(s.id)!)).join("");
    });
    buttons[0]!.focus({ preventScroll: true });
  };
}

function showWay(box: HTMLElement, { home, meters, seconds }: RoundResult): void {
  box.querySelector<HTMLElement>(".pl-course")!.style.setProperty("--at", (meters / PAYLOAD.PATH_LENGTH).toFixed(3));
  box.querySelector(".pl-reached")!.textContent = home ? `Home in ${seconds.toFixed(1)} s` : `${meters.toFixed(1)} m`;
}
