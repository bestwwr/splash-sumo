/** One-time "log in" nudge for guests: counts their finished matches on this device, shows once at the threshold. */
import { CONFIG } from "@splash-sumo/shared";
import type { LoginStorage } from "./login";
import type { AccountState } from "./session";

export const GUEST_MATCHES_KEY = "splashsumo.guestMatches";
const SHOWN_KEY = "splashsumo.nudgeShown";
export const NUDGE_TEXT = "Log in to keep your progress on other devices.";

export interface NudgeDeps {
  account: { state(): AccountState };
  storage: LoginStorage | null;
  /** Puts the line on the results screen; tapping it should open Profile. */
  showNudge(text: string, onOpen: () => void): void;
  onOpen?(): void;
}

export interface Nudge {
  /** A guest finished a match (solo recorded, or an online match reached results). No-op for signed-in players. */
  countGuestMatch(): void;
  /** Call when the results screen is up. */
  maybeShow(): void;
}

export function createNudge(deps: NudgeDeps): Nudge {
  const read = (k: string): string | null => {
    try {
      return deps.storage?.getItem(k) ?? null;
    } catch {
      return null;
    }
  };
  const write = (k: string, v: string): void => {
    try {
      deps.storage?.setItem(k, v);
    } catch {
      /* best effort */
    }
  };
  const isGuest = () => {
    const s = deps.account.state();
    return s.status === "ready" && s.kind === "guest";
  };
  const count = () => {
    const n = Number(read(GUEST_MATCHES_KEY));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  };

  return {
    countGuestMatch() {
      if (isGuest()) write(GUEST_MATCHES_KEY, String(count() + 1));
    },
    maybeShow() {
      if (!isGuest() || read(SHOWN_KEY) || count() < CONFIG.ACCOUNT_NUDGE_AFTER_MATCHES) return;
      write(SHOWN_KEY, "1");
      deps.showNudge(NUDGE_TEXT, () => deps.onOpen?.());
    },
  };
}
