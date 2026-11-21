/** Leaving an account (log out or delete) hands the device back to a brand-new guest: nothing of the old player stays. */
import { defaultRandomNick, loadProfile, saveProfile, type Profile } from "../meta/profile";
import { logOut, type LoginStorage } from "./login";
import type { Account } from "./session";

/** Replace the device profile with a fresh default (new random nickname, starter fighters). */
export function resetDeviceProfile(storage: LoginStorage | null, setProfile: (p: Profile) => void): void {
  const fresh = loadProfile(null, defaultRandomNick);
  saveProfile(storage, fresh);
  setProfile(fresh);
}

/** The profile is reset first so the new guest session uploads the fresh default, not the old player's profile. */
export async function logOutAndReset(account: Account, storage: LoginStorage, setProfile: (p: Profile) => void): Promise<void> {
  resetDeviceProfile(storage, setProfile);
  await logOut(account, storage);
}
