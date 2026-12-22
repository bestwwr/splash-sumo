/**
 * Results screen choreography: placements land one by one, the XP lines tick in, the player's XP bar fills,
 * then that bar grows into the main button. Any tap or key skips straight to the end, so nobody waits for it.
 */
import { paintXpPanel, playerBar, renderXpPanel, xpGains, type XpGains, type XpPanelInput } from "./xpPanel";

/** Timeline in ms from the moment the screen shows. Row and line steps match the CSS delays in style.css. */
const ROWS_END = 750;
const LINES_AT = 600;
const LINE_STEP = 90;
const FILL_MS = 1000;
const MORPH_PAUSE = 350;
/** Late server answers slide from the shown numbers to the new ones over this long. */
const CORRECT_MS = 500;
/** Ignore input this early: players are still mashing the skill key when the match ends. */
const SKIP_GUARD = 450;

export interface ResultsMotion {
  update(xp: XpPanelInput): void;
  skip(): void;
  stop(): void;
}

export interface ResultsMotionParts {
  results: HTMLElement;
  xpCard: HTMLElement | null;
  xp: XpPanelInput | undefined;
  /** The main button; it carries the XP bar until the bar is full. */
  cta: HTMLButtonElement | null;
  reducedMotion?: boolean;
}

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function startResultsMotion({ results, xpCard, xp: firstXp, cta, reducedMotion = prefersReducedMotion() }: ResultsMotionParts): ResultsMotion {
  let xp = firstXp;
  const start = performance.now();
  let raf = 0;
  let done = false;
  let shown: XpGains = { player: 0, fighter: 0 };
  let tween: { from: XpGains; to: XpGains; at: number; ms: number } | null = null;
  let level = 0;
  let endAt = ROWS_END;

  const hasBar = () => !!(xp?.before && cta);

  function paint() {
    if (!xp || !xpCard) return;
    paintXpPanel(xpCard, xp, shown);
    if (!cta || !hasBar() || done) return;
    const bar = playerBar(xp, shown.player)!;
    cta.querySelector<HTMLElement>(".cta-fill")!.style.width = `${bar.pct}%`;
    cta.querySelector<HTMLElement>(".cta-name")!.textContent = bar.leveledUp ? `Level up! Lv ${bar.level}` : `Player · Lv ${bar.level}`;
    cta.querySelector<HTMLElement>(".cta-read")!.textContent = bar.readout;
    if (level && bar.level > level) {
      cta.classList.remove("leveled");
      void cta.offsetWidth; // restart the pulse when two levels are gained in one match
      cta.classList.add("leveled");
    }
    level = bar.level;
  }

  function finish() {
    if (done) return;
    done = true;
    tween = null;
    if (xp) shown = xpGains(xp);
    paint();
    results.classList.remove("enter");
    results.classList.add("done");
    const fill = cta?.querySelector<HTMLElement>(".cta-fill");
    if (fill) fill.style.width = "100%";
    cta?.focus({ preventScroll: true });
  }

  function frame() {
    const now = performance.now();
    if (tween) {
      const k = Math.min(1, Math.max(0, (now - tween.at) / tween.ms));
      const e = easeOut(k);
      shown = {
        player: tween.from.player + (tween.to.player - tween.from.player) * e,
        fighter: tween.from.fighter + (tween.to.fighter - tween.from.fighter) * e,
      };
      paint();
      if (k >= 1) tween = null;
    }
    if (!done && now - start >= endAt) finish();
    raf = !done || tween ? requestAnimationFrame(frame) : 0;
  }

  function renderCard() {
    if (!xp || !xpCard) return;
    // Re-rendering restarts CSS entrances; a negative delay resumes them where they were.
    xpCard.style.setProperty("--elapsed", `${Math.round(performance.now() - start)}ms`);
    renderXpPanel(xpCard, xp);
    paint();
  }

  /** While it plays, a tap anywhere means "skip", never "Play again" by accident. */
  const onClick = (e: Event) => {
    if (done || (e.target as Element | null)?.closest?.(".nudge")) return;
    e.preventDefault();
    e.stopPropagation();
    if (performance.now() - start >= SKIP_GUARD) finish();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (results.classList.contains("hidden") || !results.isConnected) return;
    if (done) {
      if (e.repeat) e.preventDefault(); // a key held since the match must not press the button
      return;
    }
    if ((e.target as Element | null)?.closest?.(".nudge")) return;
    e.preventDefault();
    if (!e.repeat && performance.now() - start >= SKIP_GUARD) finish();
  };
  results.addEventListener("click", onClick, true);
  window.addEventListener("keydown", onKey, true);

  results.classList.remove("done");
  results.classList.add("enter");
  cta?.classList.toggle("has-bar", hasBar());
  xpCard?.classList.toggle("cta-owns-bar", hasBar());
  if (xp) {
    renderCard();
    const lines = xpCard?.querySelectorAll(".xp-line").length ?? 0;
    const fillAt = LINES_AT + lines * LINE_STEP + 150;
    tween = { from: shown, to: xpGains(xp), at: start + fillAt, ms: FILL_MS };
    endAt = fillAt + FILL_MS + MORPH_PAUSE;
  }
  if (reducedMotion) finish();
  else raf = requestAnimationFrame(frame);

  return {
    update(next) {
      xp = next;
      const to = xpGains(next);
      const now = performance.now();
      if (tween && !done) {
        // Still counting: keep the schedule and aim at the corrected totals.
        tween = now <= tween.at ? { ...tween, to } : { from: shown, to, at: now, ms: Math.max(CORRECT_MS, tween.at + tween.ms - now) };
        endAt = Math.max(endAt, tween.at + tween.ms - start + MORPH_PAUSE);
      } else if (reducedMotion) shown = to;
      else if (to.player !== shown.player || to.fighter !== shown.fighter) tween = { from: shown, to, at: now, ms: CORRECT_MS };
      renderCard();
      if (tween && !raf) raf = requestAnimationFrame(frame);
    },
    skip: finish,
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
      tween = null;
      done = true;
      results.removeEventListener("click", onClick, true);
      window.removeEventListener("keydown", onKey, true);
      results.classList.remove("enter", "done");
    },
  };
}
