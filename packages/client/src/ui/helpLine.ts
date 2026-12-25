/** The one still line of first-match help. It never takes a tap, and never covers the floor or a control. */

/**
 * Where the line can sit (style.css): under the player row, bottom centre, left or right above the buttons, or in the
 * bottom left corner. "-folded" is the same place in two rows, for a small screen.
 */
export type HelpSlot = "top" | "bottom" | "left" | "right" | "right-folded" | "corner" | "corner-folded";

export interface HelpLine {
  /** Shows the text in the first of these places where it covers nothing. False, and hidden, when there is none. */
  show(text: string, slots: readonly HelpSlot[], overFloor: (x: number, y: number) => boolean): boolean;
  hide(): void;
}

const TOP_ROW = ".portrait, .hud-right > *";
const KEEP_CLEAR = `${TOP_ROW}, .skill-btn, .joy-base.active`;
/** How far apart (px) the points are at which the floor under the line is checked. */
const PROBE_PX = 12;

export function createHelpLine(root: HTMLElement): HelpLine {
  const el = document.createElement("div");
  el.className = "help-line hidden";
  root.appendChild(el);

  function clear(overFloor: (x: number, y: number) => boolean): boolean {
    const r = el.getBoundingClientRect();
    if (r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight) return false;
    for (const other of root.querySelectorAll(KEEP_CLEAR)) {
      const o = other.getBoundingClientRect();
      if (r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom) return false;
    }
    const nx = Math.max(1, Math.ceil(r.width / PROBE_PX));
    const ny = Math.max(1, Math.ceil(r.height / PROBE_PX));
    for (let i = 0; i <= nx; i++)
      for (let j = 0; j <= ny; j++) if (overFloor(r.left + (r.width * i) / nx, r.top + (r.height * j) / ny)) return false;
    return true;
  }

  return {
    show(text, slots, overFloor) {
      el.textContent = text;
      el.classList.remove("hidden");
      // The row is taller on narrow phones, where the clock moves under the speaker.
      const rowEnd = Math.max(0, ...Array.from(root.querySelectorAll(TOP_ROW), (e) => e.getBoundingClientRect().bottom));
      el.style.setProperty("--row-end", `${rowEnd}px`);
      for (const s of slots) {
        el.dataset.slot = s;
        if (clear(overFloor)) return true;
      }
      el.classList.add("hidden");
      return false;
    },
    hide() {
      el.classList.add("hidden");
    },
  };
}
