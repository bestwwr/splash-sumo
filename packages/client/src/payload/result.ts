/**
 * The card after a match: how far both tubs came, or how fast they got home, what each fighter did best, and the
 * button for the next match.
 */
import { PAYLOAD, type PayloadMatch, type PayloadSetup, type RoundResult } from "@splash-sumo/shared/src/payload";
import { FIGHTER_ART } from "../meta/catalog";
import { YOU, type SoloMatches } from "./solo";

const team = (name: string, side: "us" | "them") => `
  <div class="pl-team" data-side="${side}">
    <b>${name}</b><b class="pl-reached"></b><span class="pl-course"><i class="pl-way"></i><i class="pl-duck"></i></span><ul></ul>
  </div>`;

const fighter = ({ id, character }: PayloadSetup, line: string) => `
  <li><img src="${FIGHTER_ART[character]}" alt="${character}">${id === YOU ? '<i class="pl-you">YOU</i>' : ""}${line}</li>`;

export function createResult(
  ui: HTMLElement,
  { highlights, rematch }: Pick<SoloMatches, "highlights" | "rematch">,
): (match: PayloadMatch, open: boolean) => void {
  const card = document.createElement("div");
  card.className = "pl-result";
  card.hidden = true;
  card.innerHTML = `${team("Your team", "us")}${team("Rivals", "them")}<button class="btn primary" type="button">Rematch</button>`;
  ui.append(card);
  const teams = [...card.querySelectorAll<HTMLElement>(".pl-team")];
  const button = card.querySelector("button")!;
  button.onclick = rematch;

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
    button.focus({ preventScroll: true });
  };
}

function showWay(box: HTMLElement, { home, meters, seconds }: RoundResult): void {
  box.querySelector<HTMLElement>(".pl-course")!.style.setProperty("--at", (meters / PAYLOAD.PATH_LENGTH).toFixed(3));
  box.querySelector(".pl-reached")!.textContent = home ? `Home in ${seconds.toFixed(1)} s` : `${meters.toFixed(1)} m`;
}
