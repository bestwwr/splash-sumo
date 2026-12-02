/**
 * Google/Apple login. The guest is linked to the identity (same account); if the identity already
 * belongs to an account, we sign in to that one and ask the Worker to merge the guest into it.
 */
import { CONFIG } from "@splash-sumo/shared";
import type { KeyValueStorage } from "../meta/profile";
import { ageGateStatus } from "./ageGate";
import type { Provider } from "./port";
import type { Account } from "./session";

export type LoginStorage = KeyValueStorage & { removeItem(k: string): void };
export type LoginOutcome =
  | "none"
  | "linked"
  | "merged"
  /** The server refused the merge for good (NOT_A_GUEST / TARGET_IS_GUEST); nothing is retried. */
  | "mergeRejected"
  | "cancelled"
  | "failed"
  | "deleted"
  | "deleteFailed"
  | "deleteCancelled";

interface PendingMerge {
  guestId: string;
  refreshToken: string;
  provider: Provider;
  at: number;
  /** The signed-in account the first merge attempt went to; retries only ever go there. */
  targetId?: string;
  /**
   * Set when a guest refresh failed transiently: the server may have rotated the token with the response lost,
   * so a later "token rejected" is not proof the guest is gone. Pending is then kept until it expires.
   */
  transientAt?: number;
}

const PENDING_KEY = "splashsumo.pendingMerge";
const DAY_MS = 24 * 60 * 60 * 1000;
const AUTH_PARAMS = ["code", "state", "error", "error_code", "error_description"];

/** Where the provider sends the player back: this page, with the Profile screen open. */
function redirectTo(loc: { origin: string; pathname: string }): string {
  return `${loc.origin}${loc.pathname}?profile=1`;
}

function readPending(storage: LoginStorage): PendingMerge | null {
  try {
    const v = JSON.parse(storage.getItem(PENDING_KEY) ?? "null") as Partial<PendingMerge> | null;
    if (
      v &&
      typeof v.guestId === "string" &&
      typeof v.refreshToken === "string" &&
      (v.provider === "google" || v.provider === "apple") &&
      typeof v.at === "number" &&
      (v.targetId === undefined || typeof v.targetId === "string") &&
      (v.transientAt === undefined || typeof v.transientAt === "number")
    ) {
      return v as PendingMerge;
    }
  } catch {
    /* unreadable */
  }
  return null;
}

function savePending(storage: LoginStorage, p: PendingMerge): void {
  storage.setItem(PENDING_KEY, JSON.stringify(p));
}

/** Call on log-out and account deletion: a kept merge must never land in whoever signs in next. */
export function clearPendingMerge(storage: LoginStorage): void {
  try {
    storage.removeItem(PENDING_KEY);
  } catch {
    /* storage unavailable */
  }
}

function hashParams(url: URL): URLSearchParams {
  return new URLSearchParams(url.hash.replace(/^#/, ""));
}

/** The URL (path + query + hash) without OAuth return params; `profile` and `room` are kept. */
export function stripAuthParams(url: URL): string {
  const query = new URLSearchParams(url.search);
  const hash = hashParams(url);
  for (const k of AUTH_PARAMS) {
    query.delete(k);
    hash.delete(k);
  }
  const q = query.toString();
  const h = hash.toString();
  return `${url.pathname}${q ? `?${q}` : ""}${h ? `#${h}` : ""}`;
}

/** Requires a passed age gate. Navigates away to the provider. */
export async function startLogin(account: Account, provider: Provider, storage: LoginStorage, nowMs: number): Promise<void> {
  if (ageGateStatus(storage, nowMs) !== "passed") throw new Error("AGE_GATE");
  const port = account.port();
  if (account.state().status !== "ready" || !port) throw new Error("NOT_READY");
  const session = await port.getSession();
  if (!session) throw new Error("NOT_READY");
  const isGuest = session.isAnonymous;
  if (isGuest) savePending(storage, { guestId: session.userId, refreshToken: session.refreshToken, provider, at: nowMs });
  else clearPendingMerge(storage); // adding a provider to a signed-in account: no guest to merge
  try {
    await port.linkIdentity(provider, redirectTo(location));
  } catch (e) {
    if (isGuest) clearPendingMerge(storage);
    throw e;
  }
}

/** Log out: forget any kept merge, then continue as a fresh guest. */
export async function logOut(account: Account, storage: LoginStorage): Promise<void> {
  clearPendingMerge(storage);
  await account.restartAsGuest();
}

export interface ResumeDeps {
  mergeUrl: string;
  fetch: typeof fetch;
  nowMs: number;
  url: URL;
  replaceUrl(u: string): void;
  /** Wait between guest-refresh retries (tests pass an instant one). */
  sleep?(ms: number): Promise<void>;
  /** The server merged guest `guestId` into the signed-in `targetId` (e.g. to hand over queued guest results). */
  onMerged?(guestId: string, targetId: string): void;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type MergeResult = "merged" | "retry" | "rejected";

async function postMerge(deps: ResumeDeps, targetToken: string, guestToken: string): Promise<MergeResult> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), CONFIG.NET_HTTP_TIMEOUT_MS);
  try {
    const res = await deps.fetch(deps.mergeUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${targetToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ guestAccessToken: guestToken }),
      signal: ac.signal,
    });
    if (res.ok) return "merged";
    if (res.status === 400) {
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      return body?.error === "SAME_USER" ? "merged" : "rejected";
    }
    return "retry"; // 401, 5xx: try again on the next boot
  } catch {
    return "retry"; // network error or timeout
  } finally {
    clearTimeout(timer);
  }
}

/** Run once when the account first becomes ready: finishes (or cleans up) a login that left this page. */
export async function resumeLogin(account: Account, storage: LoginStorage, deps: ResumeDeps): Promise<LoginOutcome> {
  const query = new URLSearchParams(deps.url.search);
  const hash = hashParams(deps.url);
  const param = (k: string) => query.get(k) ?? hash.get(k);
  const error = param("error");
  const errorCode = param("error_code");
  const hasAuthParams = AUTH_PARAMS.some((k) => query.has(k) || hash.has(k));
  if (hasAuthParams) deps.replaceUrl(stripAuthParams(deps.url));

  const port = account.port();
  if (account.state().status !== "ready" || !port) return "none";
  let pending = readPending(storage);
  if (!pending && storage.getItem(PENDING_KEY) !== null) clearPendingMerge(storage);

  if (errorCode === "identity_already_exists") {
    // Only switch accounts for the guest that started this login, while it is still the active session.
    const current = pending ? await port.getSession() : null;
    if (!pending || !current || current.userId !== pending.guestId || !current.isAnonymous) return "failed";
    // Save its CURRENT refresh token (the old one may have rotated).
    pending = { ...pending, refreshToken: current.refreshToken, at: deps.nowMs };
    savePending(storage, pending);
    try {
      await port.signInWithOAuth(pending.provider, redirectTo(deps.url));
    } catch {
      return "failed";
    }
    return "none"; // the page navigates to the provider
  }
  if (error) {
    clearPendingMerge(storage);
    return "cancelled";
  }
  if (!pending) return "none";
  if (deps.nowMs - pending.at > CONFIG.PENDING_MERGE_MAX_DAYS * DAY_MS) {
    clearPendingMerge(storage);
    return "none";
  }

  const session = await port.getSession();
  if (!session) return "failed";
  if (session.userId === pending.guestId) {
    clearPendingMerge(storage);
    if (!session.isAnonymous) return "linked";
    return hasAuthParams ? "failed" : "none"; // came back without finishing / the code exchange failed
  }

  // Merge only into a signed-in account, and only the one the first attempt targeted.
  if (session.isAnonymous || (pending.targetId !== undefined && pending.targetId !== session.userId)) {
    clearPendingMerge(storage);
    return "none";
  }
  pending = { ...pending, targetId: session.userId };
  try {
    savePending(storage, pending);
  } catch {
    /* storage unavailable: the merge below may still succeed */
  }

  // A transient failure may still have rotated the token server-side (response lost): retry right away, inside
  // GoTrue's reuse window, where the same old token is answered with the current one.
  const sleep = deps.sleep ?? defaultSleep;
  const delays = CONFIG.GUEST_REFRESH_RETRY_DELAYS_MS;
  let guest: { accessToken: string; refreshToken: string } | null | undefined;
  for (let i = 0; guest === undefined; i++) {
    try {
      guest = await port.guestAccessToken(pending.refreshToken);
    } catch {
      if (i >= delays.length) {
        // Still failing: keep pending (token unchanged) for the next boot, remembering it may have rotated.
        try {
          savePending(storage, { ...pending, transientAt: deps.nowMs });
        } catch {
          /* storage unavailable */
        }
        return "failed";
      }
      await sleep(delays[i]!);
    }
  }
  if (!guest) {
    if (pending.transientAt !== undefined) return "failed"; // maybe only our copy is stale: keep it until it expires
    clearPendingMerge(storage);
    return "failed"; // guest really gone
  }
  // The saved refresh token is now used up: keep the rotated one so a failed POST can be retried. The token chain
  // is back in step, so an earlier transient failure no longer matters.
  try {
    const { transientAt: _resynced, ...rest } = pending;
    savePending(storage, { ...rest, refreshToken: guest.refreshToken });
  } catch {
    /* storage unavailable: the merge below may still succeed */
  }
  const result = await postMerge(deps, session.accessToken, guest.accessToken);
  if (result === "retry") return "failed";
  clearPendingMerge(storage);
  if (result === "merged") {
    try {
      deps.onMerged?.(pending.guestId, session.userId);
    } catch {
      /* best-effort */
    }
  }
  return result === "merged" ? "merged" : "mergeRejected";
}
