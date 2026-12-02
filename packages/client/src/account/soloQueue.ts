import type { BotDifficulty, CharacterId, StatLine } from "@splash-sumo/shared";
import type { SoloRecordResult } from "./progress";

export interface PendingSolo {
  matchKey: string;
  line: StatLine;
  fighter: CharacterId;
  difficulty: BotDifficulty;
  /** Captured at match end so a late retry still counts for the day it was played. */
  localDate: string;
  /** The account that played it (at match end); null when no account was ready. Never sent as anyone else. */
  userId: string | null;
}

export const SOLO_QUEUE_KEY = "splashsumo.pendingSolo.v1";
const MAX = 50;

export interface SoloQueueDeps {
  storage: Storage | null;
  /** The account signed in now; an item is only sent when it has no owner or this is its owner. */
  userId: () => string | null;
  record: (p: PendingSolo) => Promise<SoloRecordResult | null>;
  /** Called for items sent by `flush` (not for the immediate `submit`). */
  onSaved: (r: SoloRecordResult, p: PendingSolo) => void;
}

/** Solo results that could not be sent yet; persisted so they survive a reload. Never throws. */
export function createSoloQueue(deps: SoloQueueDeps) {
  const { storage } = deps;
  let items: PendingSolo[] = load();
  /** Keys this tab has sent; never resurrected by merging another tab's stored copy. */
  const removed = new Set<string>();
  const inFlight = new Set<string>();
  let flushing: Promise<void> | null = null;

  function load(): PendingSolo[] {
    try {
      const raw = storage?.getItem(SOLO_QUEUE_KEY);
      if (!raw) return [];
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v.filter(isPendingSolo).slice(-MAX) : [];
    } catch {
      return [];
    }
  }
  function owned(p: PendingSolo): boolean {
    return p.userId === null || p.userId === deps.userId();
  }
  /** Pull in items other tabs stored that this tab does not know about. */
  function reload(): void {
    const known = new Set(items.map((p) => p.matchKey));
    const extra = load().filter((p) => !known.has(p.matchKey) && !removed.has(p.matchKey));
    if (extra.length) items = [...extra, ...items].slice(-MAX);
  }
  function persist(): void {
    try {
      storage?.setItem(SOLO_QUEUE_KEY, JSON.stringify(items));
    } catch {
      /* behave as if there is no storage */
    }
  }
  function remove(key: string): void {
    reload();
    removed.add(key);
    items = items.filter((p) => p.matchKey !== key);
    persist();
  }
  async function attempt(p: PendingSolo): Promise<SoloRecordResult | null> {
    try {
      return await deps.record(p);
    } catch {
      return null;
    }
  }

  async function submit(p: PendingSolo): Promise<SoloRecordResult | null> {
    reload();
    removed.delete(p.matchKey);
    items = [...items.filter((x) => x.matchKey !== p.matchKey), p].slice(-MAX);
    persist();
    if (!owned(p)) return null; // the account changed since the match ended: keep it for its owner
    inFlight.add(p.matchKey);
    try {
      // Older results first, so a match from yesterday is not "past-day" behind today's (first win of the day).
      await flush();
      const res = await attempt(p);
      if (res) {
        remove(p.matchKey);
        void flush(); // the server is reachable: retry anything still queued
      }
      return res;
    } finally {
      inFlight.delete(p.matchKey);
    }
  }

  function flush(): Promise<void> {
    if (flushing) return flushing;
    flushing = (async () => {
      reload();
      for (const p of [...items]) {
        if (inFlight.has(p.matchKey) || !owned(p)) continue;
        const res = await attempt(p);
        if (!res) break;
        remove(p.matchKey);
        try {
          deps.onSaved(res, p);
        } catch {
          /* ignore */
        }
      }
    })().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  /** A guest was merged into `to`: its queued results now belong to that account. Then sends them. */
  async function restamp(from: string, to: string): Promise<void> {
    reload();
    if (!items.some((p) => p.userId === from)) return;
    items = items.map((p) => (p.userId === from ? { ...p, userId: to } : p));
    persist();
    await flush();
  }

  /** Log out / delete: forget every queued result (memory and storage). */
  function clear(): void {
    for (const p of items) removed.add(p.matchKey);
    items = [];
    try {
      storage?.removeItem(SOLO_QUEUE_KEY);
    } catch {
      /* storage unavailable */
    }
  }

  return { submit, flush, restamp, clear, size: () => items.length };
}

export type SoloQueue = ReturnType<typeof createSoloQueue>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

/** Shape check for stored items (another version or a corrupt write must not block the queue forever). */
function isPendingSolo(v: unknown): v is PendingSolo {
  if (!isObj(v) || !isObj(v.line)) return false;
  const l = v.line;
  return (
    typeof v.matchKey === "string" && v.matchKey.length > 0 &&
    typeof v.fighter === "string" && typeof v.difficulty === "string" && typeof v.localDate === "string" &&
    (v.userId === null || typeof v.userId === "string") &&
    isInt(l.place) && isInt(l.players) && isInt(l.shovesDealt) && isInt(l.durationMs) &&
    typeof l.cause === "string" && typeof l.draw === "boolean"
  );
}
