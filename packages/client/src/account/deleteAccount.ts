/** Permanently deletes the signed-in player's server data, then continues as a fresh guest. Never logs tokens. */
import { CONFIG } from "@splash-sumo/shared";
import type { Profile } from "../meta/profile";
import { resetDeviceProfile } from "./deviceReset";
import { clearPendingMerge, type LoginStorage } from "./login";
import type { Account } from "./session";

export interface DeleteDeps {
  fetch: typeof fetch;
  /** Worker base URL, no trailing slash. */
  serverHttp: string;
  /** Receives the fresh default profile that replaces the deleted player's. */
  setProfile(p: Profile): void;
}

export async function deleteAccount(account: Account, storage: LoginStorage | null, deps: DeleteDeps, appleRefreshToken?: string): Promise<boolean> {
  const token = await account.accessToken();
  if (!token) return false;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CONFIG.NET_HTTP_TIMEOUT_MS);
  try {
    const res = await deps.fetch(`${deps.serverHttp}/account/delete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(appleRefreshToken ? { appleRefreshToken } : {}),
      signal: ac.signal,
    });
    if (res.status !== 200) return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
  if (storage) clearPendingMerge(storage);
  resetDeviceProfile(storage, deps.setProfile);
  await account.restartAsGuest();
  return true;
}
