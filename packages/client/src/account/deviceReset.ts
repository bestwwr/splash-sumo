/** Leaving an account (log out or delete) hands the device back to a brand-new guest: nothing of the old player stays. */
import { defaultRandomNick, loadProfile, saveProfile, type Profile } from "../meta/profile";
import { logOut, type LoginStorage } from "./login";
import type { Account } from "./session";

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
  setProfile(fresh);
}

/**
 * Log out, and only once the new guest session exists reset the device profile. If the restart fails the player
 * is still signed in, so their profile must stay: a blank default could otherwise be pushed over their account.
 */
export async function logOutAndReset(account: Account, storage: LoginStorage | null, setProfile: (p: Profile) => void): Promise<void> {
  const before = account.state().userId;
  if (storage) await logOut(account, storage);
  else await account.restartAsGuest();
  const now = account.state();
  if (now.status === "ready" && now.kind === "guest" && now.userId !== before) resetDeviceProfile(storage, setProfile);
}
