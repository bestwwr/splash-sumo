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

/** Server-backed profile. Every failure is swallowed: the device profile always keeps working. */
export function createProfileSync(account: Account, hooks: ProfileSyncHooks, debounceMs: number = CONFIG.ACCOUNT_PUSH_DEBOUNCE_MS) {
  let syncedFor: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Profile | null = null;

  async function pull(): Promise<void> {
    const port = account.port();
    const userId = account.state().userId;
    if (!port || !userId) return;
    const [profiles, inventory] = await Promise.all([
      port.select<ServerProfile>("profiles", "nickname,equipped_fighter,equipped_skins,difficulty,arena"),
      port.select<{ item_id: string }>("inventory", "item_id"),
    ]);
    const row = profiles[0];
    if (!row) {
      await port.upsertProfile(profileRow(userId, hooks.getProfile()));
      return;
    }
    hooks.setProfile(applyServerProfile(hooks.getProfile(), row, inventory.map((i) => i.item_id)));
  }

  async function flush(): Promise<void> {
    timer = undefined;
    const p = pending;
    pending = null;
    const port = account.port();
    const { status, userId } = account.state();
    if (!p || !port || status !== "ready" || !userId) return;
    try {
      await port.upsertProfile(profileRow(userId, p));
    } catch (e) {
      if (e instanceof Error && e.message.includes("ITEM_NOT_OWNED")) {
        try {
          await pull();
        } catch {
          /* swallow */
        }
      }
    }
  }

  return {
    async onReady(): Promise<void> {
      const { status, userId } = account.state();
      if (status !== "ready" || !userId || syncedFor === userId) return;
      syncedFor = userId;
      try {
        await pull();
      } catch {
        syncedFor = null; // allow a retry on the next ready
      }
    },
    push(p: Profile): void {
      if (account.state().status !== "ready") return;
      pending = p;
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => void flush(), debounceMs);
    },
  };
}
