/** The card after a match: how far both tubs came, or how fast they got home, and the button for the next match. */
import { PAYLOAD, type PayloadMatch, type RoundResult } from "@splash-sumo/shared/src/payload";

const team = (name: string, side: "us" | "them") => `
  <div class="pl-team" data-side="${side}">
    <b>${name}</b><b class="pl-reached"></b><span class="pl-course"><i class="pl-way"></i><i class="pl-duck"></i></span>
  </div>`;

export function createResult(ui: HTMLElement, onRematch: () => void): (match: PayloadMatch, open: boolean) => void {
  const card = document.createElement("div");
  card.className = "pl-result";
  card.hidden = true;
  card.innerHTML = `${team("Your team", "us")}${team("Rivals", "them")}<button class="btn primary" type="button">Rematch</button>`;
  ui.append(card);
  const teams = [...card.querySelectorAll<HTMLElement>(".pl-team")];
  const rematch = card.querySelector("button")!;
  rematch.onclick = onRematch;

  return (match, open) => {
    if (open !== card.hidden) return;
    card.hidden = !open;
    if (!open) return;
    for (const result of match.results) show(teams[result.team]!, result);
    rematch.focus({ preventScroll: true });
  };
}

function show(row: HTMLElement, { home, meters, seconds }: RoundResult): void {
  row.querySelector<HTMLElement>(".pl-course")!.style.setProperty("--at", (meters / PAYLOAD.PATH_LENGTH).toFixed(3));
  row.querySelector(".pl-reached")!.textContent = home ? `Home in ${seconds.toFixed(1)} s` : `${meters.toFixed(1)} m`;
}
