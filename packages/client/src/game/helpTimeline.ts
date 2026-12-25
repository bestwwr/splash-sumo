/**
 * Which help line a new player sees, and when (Design: First-match help). One line at a time, each gone as soon as
 * the player has done it. Pure timing: no page, no storage, no match state.
 */
export type HelpStep = "move" | "skill" | "goal";

/** The longest each line stays. */
const LINE_MS: Record<HelpStep, number> = { move: 5000, skill: 4000, goal: 3000 };
/** Nothing on screen between two lines, or after a banner. */
const GAP_MS = 250;
/** One last skill line for a player who let the first one pass. */
const REMINDER_AT_MS = 15_000;
const REMINDER_MS = 2000;
/** All help is over this long after the controls opened. */
const END_MS = 25_000;
/** Too short to read: a line with less time left is dropped instead of flashing up. */
const MIN_LINE_MS = 700;

export interface HelpInput {
  dtMs: number;
  /** A banner, a warning or a countdown is up. */
  blocked: boolean;
  skillReady: boolean;
  /** A rival is close enough for the skill to make sense. */
  rivalNear: boolean;
  /** Is there a clear place for this line right now? Asked when a line starts and when `moved` is set. */
  fits: (step: HelpStep) => boolean;
  /** The screen or the control type changed: the current line needs its place checked again. */
  moved?: boolean;
}

export interface HelpTimeline {
  /** The player has done this, whether or not its line was ever shown. */
  done(step: HelpStep): void;
  /** Advance; returns the line to show now. */
  step(i: HelpInput): HelpStep | null;
}

export function createHelpTimeline(): HelpTimeline {
  const left = { ...LINE_MS };
  let reminded = false;
  let t = 0;
  let gap = 0;
  let line: HelpStep | null = null;

  const pending = (s: HelpStep) => left[s] >= MIN_LINE_MS;

  /** Move first, then the skill once it is ready; the goal fills in while it is not. */
  function next(i: HelpInput): HelpStep | null {
    if (pending("move")) return "move";
    if (pending("skill") && i.skillReady) return "skill";
    if (pending("goal")) return "goal";
    return null;
  }

  return {
    done(step) {
      left[step] = 0;
      if (step === "skill") reminded = true;
    },
    step(i) {
      t += i.dtMs;
      if (line) {
        left[line] -= i.dtMs;
        if (left[line] <= 0) {
          line = null;
          gap = GAP_MS;
        }
      } else gap = Math.max(0, gap - i.dtMs);
      if (i.blocked) {
        line = null;
        gap = GAP_MS;
      }
      if (line === "skill" && !i.skillReady) line = null;
      if (line && i.moved && !i.fits(line)) line = null;
      if (t >= END_MS) return (line = null);
      if (line || gap > 0 || END_MS - t < MIN_LINE_MS) return line;

      if (!reminded && t >= REMINDER_AT_MS && !pending("skill") && !pending("goal") && i.skillReady && i.rivalNear) {
        reminded = true;
        left.skill = REMINDER_MS;
      }
      const s = next(i);
      if (s && i.fits(s)) line = s;
      return line;
    },
  };
}
