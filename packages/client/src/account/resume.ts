/**
 * What runs once the account has settled after boot: finish (or clean up) a Google/Apple login that left this page,
 * then a confirmed Apple deletion, then make sure the deletion marker can never be replayed. Order matters:
 * resumeLogin first (it strips the OAuth params and owns pendingMerge), then resumeAppleDelete (it needs the
 * returned code from the boot URL snapshot), then the discard. Best-effort throughout: play never depends on it.
 */
import type { Profile } from "../meta/profile";
import { discardAppleDeleteReturn, resumeAppleDelete } from "./appleDelete";
import { resumeLogin, stripAuthParams, type LoginOutcome, type LoginStorage } from "./login";
import type { Account } from "./session";

export interface ResumeSequenceDeps {
  account: Account;
  storage: LoginStorage | null;
  /** The page URL as it arrived (captured before supabase-js runs). */
  url: URL;
  replaceUrl(u: string): void;
  fetch: typeof fetch;
  /** Worker base URL, no trailing slash. */
  serverHttp: string;
  now(): number;
  /** Receives the fresh default profile after a deletion. */
  setProfile(p: Profile): void;
  /** A guest was merged into the signed-in account: pull the server profile again, hand over guest results. */
  onMerged(ids: { guestId: string; targetId: string } | null): void;
  /** The final outcome, once known (not called when accounts are off/offline). */
  onOutcome(o: LoginOutcome): void;
}

/** Call once the account is no longer "connecting". */
export async function runResumeSequence(deps: ResumeSequenceDeps): Promise<LoginOutcome> {
  const { account, storage, url, replaceUrl } = deps;
  if (account.state().status !== "ready" || !storage) {
    // Accounts off/offline: still drop the auth params so a reload doesn't loop.
    const clean = stripAuthParams(url);
    if (clean !== url.pathname + url.search + url.hash) replaceUrl(clean);
    discardAppleDeleteReturn(storage, url, replaceUrl);
    return "none";
  }
  let outcome: LoginOutcome = "none";
  let mergedIds: { guestId: string; targetId: string } | null = null;
  try {
    outcome = await resumeLogin(account, storage, {
      mergeUrl: `${deps.serverHttp}/account/merge`,
      fetch: deps.fetch,
      nowMs: deps.now(),
      url,
      replaceUrl,
      onMerged: (guestId, targetId) => void (mergedIds = { guestId, targetId }),
    });
  } catch {
    /* best-effort */
  }
  // Back from the Apple re-sign-in that Delete started: finish the deletion (needs the marker, a confirmed pendingDelete and a fresh code).
  try {
    const del = await resumeAppleDelete(account, storage, {
      url,
      nowMs: deps.now(),
      replaceUrl,
      fetch: deps.fetch,
      serverHttp: deps.serverHttp,
      setProfile: deps.setProfile,
    });
    if (del === "deleted") outcome = "deleted";
    else if (del === "failed") outcome = "deleteFailed";
    else if (del === "cancelled") outcome = "deleteCancelled";
  } catch {
    /* best-effort */
  }
  // Whatever happened above, a confirmed deletion can never be replayed by reloading this URL.
  discardAppleDeleteReturn(storage, url, replaceUrl);
  if (outcome === "merged") {
    try {
      deps.onMerged(mergedIds);
    } catch {
      /* best-effort */
    }
  }
  deps.onOutcome(outcome);
  return outcome;
}

/** Runs the sequence exactly once, as soon as the account leaves "connecting". */
export function resumeWhenSettled(deps: ResumeSequenceDeps): void {
  let done = false;
  const settle = (s: { status: string }) => {
    if (done || s.status === "connecting") return;
    done = true;
    void runResumeSequence(deps).catch(() => {});
  };
  deps.account.onChange(settle);
  settle(deps.account.state());
}
