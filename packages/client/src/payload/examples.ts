/**
 * When the tub rolls. Whoever waits behind the gate reads it the first two times: the rule, and then three examples.
 * They change by themselves, there is nothing to tap, and the thumb steers right through them.
 */
import { isSetup, PAYLOAD, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import type { ControlDevice } from "../input/input";
import { COUNT, countIn, isPushing, write } from "./signs";

/** So many times. It counts from match to match, until the page is closed. */
const WAITS = 2;
/** The rule stays for so long, and then each example (ms). The last three seconds belong to the countdown. */
const RULE_MS = 3000;
const EXAMPLE_MS = 8000;
const RULE = "More arrows than brakes make the tub roll.";
const EXAMPLES = [
  { pushers: 2, defenders: 1, text: "2 against 1? The tub rolls." },
  { pushers: 2, defenders: 2, text: "A tie? The tub stops." },
  { pushers: 3, defenders: 2, text: "3 against 2? The tub rolls." },
];

/** `device` says what the player steers with. */
export function createExamples(ui: HTMLElement, device: () => ControlDevice): (match: PayloadMatch) => void {
  const layer = document.createElement("div");
  layer.className = "pl-lesson";
  layer.innerHTML = `<small></small><b></b>${COUNT}<span></span>`;
  ui.prepend(layer); // behind the buttons
  const [title, text, , steer] = layer.children as unknown as HTMLElement[];
  const showCount = countIn(layer);
  let waits = 0;
  let isWaiting = false;

  return (match) => {
    const wasWaiting = isWaiting;
    isWaiting = isSetup(match.round) && isPushing(match);
    if (isWaiting && !wasWaiting) waits++;
    /** -1 is the rule. */
    const at = Math.floor((PAYLOAD.SETUP_MS + match.round.timeMs - RULE_MS) / EXAMPLE_MS);
    layer.hidden = !isWaiting || waits > WAITS || at >= EXAMPLES.length;
    if (layer.hidden) return;
    const example = EXAMPLES[at];
    write(title!, example ? `EXAMPLE ${at + 1} / ${EXAMPLES.length}` : "THE RULE");
    write(text!, example?.text ?? RULE);
    showCount(example ?? EXAMPLES[0]!);
    write(steer!, device() === "keys" ? "Walk with WASD or arrows" : "Drag on the left to walk");
  };
}
