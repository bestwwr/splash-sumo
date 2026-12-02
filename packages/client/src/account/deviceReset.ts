/** Leaving an account (log out or delete) hands the device back to a brand-new guest: nothing of the old player stays. */
import { defaultRandomNick, loadProfile, saveProfile, type Profile } from "../meta/profile";
import { logOut, type LoginStorage } from "./login";
import { SOLO_QUEUE_KEY } from "./soloQueue";
import type { Account } from "./session";

const resetHooks = new Set<() => void>();

/** Run `fn` on every device reset (e.g. forget queued solo results). Returns an unsubscribe. */
export function onDeviceReset(fn: () => void): () => void {
  resetHooks.add(fn);
  return () => void resetHooks.delete(fn);
}

/** Replace the device profile with a fresh default (new random nickname, starter fighters). */
export function resetDeviceProfile(storage: LoginStorage | null, setProfile: (p: Profile) => void): void {
  const fresh = loadProfile(null, defaultRandomNick);
  saveProfile(storage, fresh);
  // The next guest starts with a clean login-nudge history.
  for (const key of ["splashsumo.guestMatches", "splashsumo.nudgeShown"]) {
    try {
      storage?.removeItem(key);
    } catch {
      /* storage unavailable */
    }
  }
  // Queued solo results belong to the account that left; they must never be sent as the next guest.
  try {
    storage?.removeItem(SOLO_QUEUE_KEY);
  } catch {
    /* storage unavailable */
  }
  for (const fn of resetHooks) {
    try {
      fn();
    } catch {
      /* best-effort */
    }
  }
  setProfile(fresh);
}

/**
 * Log out, then reset the device profile once the old session is gone, even if the new guest couldn't start yet
 * (offline): otherwise the next guest would upload the previous player's name (shared devices). If the old
 * account is still the session, its profile must stay (a blank default could be pushed over it): rejects instead.
 */
export async function logOutAndReset(account: Account, storage: LoginStorage | null, setProfile: (p: Profile) => void): Promise<void> {
  const before = account.state().userId;
  if (storage) await logOut(account, storage);
  else await account.restartAsGuest();
  if (account.state().userId === before) {
    if (before !== null) throw new Error("STILL_SIGNED_IN");
    return;
  }
  resetDeviceProfile(storage, setProfile);
}
