import { CONFIG } from "@splash-sumo/shared";
import { applyServerProfile, type Profile, type ServerProfile } from "../meta/profile";
import type { Account } from "./session";

export interface ProfileSyncHooks {
  getProfile(): Profile;
  /** Device-only apply (must not call push). */
  setProfile(p: Profile): void;
}

function profileRow(userId: string, p: Profile) {
  return {
    user_id: userId,
    nickname: p.nickname,
    equipped_fighter: p.equippedFighter,
    equipped_skins: p.equippedSkins,
    difficulty: p.difficulty,
    arena: p.arena,
  };
}

function toServer(p: Profile): ServerProfile {
  return {
    nickname: p.nickname,
    equipped_fighter: p.equippedFighter,
    equipped_skins: p.equippedSkins as Record<string, string>,
    difficulty: p.difficulty,
    arena: p.arena,
  };
}

/** The profile's own choices, re-validated against a server-owned item list. */
function validated(local: Profile, owned: string[]): Profile {
  return applyServerProfile(local, toServer(local), owned);
}

/**
 * Server-backed profile. Every failure is swallowed: the device profile always keeps working.
 * Edits made this session (before ready, or while a pull is in flight) are newer than the server copy and win.
 */
export function createProfileSync(account: Account, hooks: ProfileSyncHooks, debounceMs: number = CONFIG.ACCOUNT_PUSH_DEBOUNCE_MS) {
  let syncedFor: string | null = null;
  let pulling = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** userId is the account the edit was made under (null: before any account was ready). */
  let pending: { userId: string | null; profile: Profile } | null = null;
  /** refresh() was called while a pull was in flight: pull again once it ends. */
  let pullAgain = false;

  function schedule(): void {
    if (!pending || pulling || syncedFor === null) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void flush(), debounceMs);
  }

  /** Pull and apply; a result for an account that is no longer current is discarded. */
  async function pull(userId: string, retried = false): Promise<void> {
    const port = account.port();
    if (!port) return;
    const [profiles, inventory] = await Promise.all([
      port.select<ServerProfile>("profiles", "nickname,equipped_fighter,equipped_skins,difficulty,arena"),
      port.select<{ item_id: string }>("inventory", "item_id"),
    ]);
    if (account.state().userId !== userId) return;
    const owned = inventory.map((i) => i.item_id);
    const row = profiles[0];
    const local = hooks.getProfile();
    if (!row) {
      const fixed = validated(local, owned);
      try {
        await port.upsertProfile(profileRow(userId, fixed));
      } catch (e) {
        if (!retried && e instanceof Error && e.message.includes("ITEM_NOT_OWNED")) return pull(userId, true);
        throw e;
      }
      if (account.state().userId === userId) hooks.setProfile(fixed);
      return;
    }
    if (pending) {
      const merged = validated(local, owned);
      hooks.setProfile(merged);
      pending = { userId, profile: merged };
    } else {
      hooks.setProfile(applyServerProfile(local, row, owned));
    }
  }

  async function flush(): Promise<void> {
    timer = undefined;
    const p = pending;
    const port = account.port();
    const { status, userId } = account.state();
    if (!p || !port || status !== "ready" || !userId || syncedFor !== userId) return;
    pending = null;
    if (p.userId !== null && p.userId !== userId) return; // edit belongs to another account
    try {
      await port.upsertProfile(profileRow(userId, p.profile));
    } catch (e) {
      if (e instanceof Error && e.message.includes("ITEM_NOT_OWNED")) {
        try {
          await pull(userId);
        } catch {
          /* swallow */
        }
      }
    }
    schedule();
  }

  async function onReady(): Promise<void> {
    const { status, userId } = account.state();
    if (status !== "ready" || !userId || syncedFor === userId) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (pending && pending.userId !== null && pending.userId !== userId) pending = null;
    syncedFor = userId;
    pulling = true;
    try {
      await pull(userId);
    } catch {
      syncedFor = null; // allow a retry on the next ready
    } finally {
      pulling = false;
    }
    if (pullAgain) {
      pullAgain = false;
      syncedFor = null;
      return onReady();
    }
    schedule();
  }

  return {
    onReady,
    /** Re-pull even if this account already synced (its server data changed, e.g. a guest was merged in). */
    refresh(): Promise<void> {
      if (pulling) {
        pullAgain = true;
        return Promise.resolve();
      }
      syncedFor = null;
      return onReady();
    },
    push(p: Profile): void {
      const { status, userId } = account.state();
      pending = { userId: status === "ready" ? userId : syncedFor, profile: p };
      schedule();
    },
  };
}
