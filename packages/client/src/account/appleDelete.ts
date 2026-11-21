/**
 * Deleting an Apple-linked account: Apple only hands out a refresh token at sign-in, so Delete first re-signs in
 * with Apple (returning with ?delete=1), then deletes and sends that token for revocation. The URL marker alone
 * never deletes anything: it also needs a recent pendingDelete the player confirmed on this device. Never logs tokens.
 */
import { CONFIG } from "@splash-sumo/shared";
import { deleteAccount, type DeleteDeps } from "./deleteAccount";
import { stripAuthParams, type LoginStorage } from "./login";
import type { Account } from "./session";

const PENDING_KEY = "splashsumo.pendingDelete";
const ERROR_PARAMS = ["error", "error_code", "error_description"];

export type AppleDeleteOutcome = "none" | "deleted" | "failed" | "cancelled";

/** True when the signed-in account has an Apple identity (even if it signed up with another provider first). */
export const hasAppleIdentity = (s: { providers?: string[]; provider: string }): boolean =>
  (s.providers ?? [s.provider]).includes("apple");

interface PendingDelete {
  userId: string;
  at: number;
}

function readPending(storage: LoginStorage): PendingDelete | null {
  try {
    const v = JSON.parse(storage.getItem(PENDING_KEY) ?? "null") as Partial<PendingDelete> | null;
    if (v && typeof v.userId === "string" && typeof v.at === "number") return { userId: v.userId, at: v.at };
  } catch {
    /* unreadable */
  }
  return null;
}

function clearPending(storage: LoginStorage): void {
  try {
    storage.removeItem(PENDING_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** The URL (path + query + hash) without the `delete` marker or OAuth return params (so it never undoes resumeLogin's cleanup). */
export function stripDeleteParam(url: URL): string {
  const clean = new URL(stripAuthParams(url), url.origin);
  clean.searchParams.delete("delete");
  return `${clean.pathname}${clean.search}${clean.hash}`;
}

/** After the player confirmed Delete: remember it, then re-sign in with Apple. Navigates away. */
export async function beginAppleDelete(
  account: Account,
  storage: LoginStorage,
  nowMs: number,
  loc: { origin: string; pathname: string },
): Promise<void> {
  const port = account.port();
  if (account.state().status !== "ready" || !port) throw new Error("NOT_READY");
  const session = await port.getSession();
  if (!session || session.isAnonymous || !hasAppleIdentity(session)) throw new Error("NOT_APPLE");
  storage.setItem(PENDING_KEY, JSON.stringify({ userId: session.userId, at: nowMs } satisfies PendingDelete));
  try {
    await port.signInWithOAuth("apple", `${loc.origin}${loc.pathname}?profile=1&delete=1`);
  } catch (e) {
    clearPending(storage);
    throw e;
  }
}

export interface ResumeDeleteDeps extends DeleteDeps {
  url: URL;
  nowMs: number;
  replaceUrl(u: string): void;
}

/** Always safe: forgets a confirmed-but-unfinished deletion and drops the marker from the URL. No-op without the marker. */
export function discardAppleDeleteReturn(storage: LoginStorage | null, url: URL, replaceUrl: (u: string) => void): void {
  if (url.searchParams.get("delete") !== "1") return;
  replaceUrl(stripDeleteParam(url));
  if (storage) clearPending(storage);
}

/** Run once when the account is ready: finishes a confirmed Apple deletion after the re-sign-in returns. */
export async function resumeAppleDelete(account: Account, storage: LoginStorage, deps: ResumeDeleteDeps): Promise<AppleDeleteOutcome> {
  if (deps.url.searchParams.get("delete") !== "1") return "none";
  const pending = readPending(storage);
  discardAppleDeleteReturn(storage, deps.url, deps.replaceUrl);

  const age = pending ? deps.nowMs - pending.at : -1;
  if (!pending || age < 0 || age > CONFIG.PENDING_DELETE_MAX_MS) return "none";
  const hash = new URLSearchParams(deps.url.hash.replace(/^#/, ""));
  const has = (k: string) => deps.url.searchParams.has(k) || hash.has(k);
  if (ERROR_PARAMS.some(has)) return "cancelled"; // backed out at Apple
  if (!has("code")) return "none"; // nothing proves a fresh Apple sign-in just happened
  const port = account.port();
  if (account.state().status !== "ready" || !port) return "none";
  const session = await port.getSession();
  if (!session || session.userId !== pending.userId || !hasAppleIdentity(session)) return "none";
  // No provider refresh token: still delete; the server just skips revocation.
  return (await deleteAccount(account, storage, deps, session.providerRefreshToken)) ? "deleted" : "failed";
}
