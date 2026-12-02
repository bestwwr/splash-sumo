import type { BotDifficulty, CharacterId, StatLine } from "@splash-sumo/shared";
import type { SoloRecordResult } from "./progress";

export interface PendingSolo {
  matchKey: string;
  line: StatLine;
  fighter: CharacterId;
  difficulty: BotDifficulty;
  /** Captured at match end so a late retry still counts for the day it was played. */
  localDate: string;
}

export const SOLO_QUEUE_KEY = "splashsumo.pendingSolo.v1";
const MAX = 50;

export interface SoloQueueDeps {
  storage: Storage | null;
  record: (p: PendingSolo) => Promise<SoloRecordResult | null>;
  /** Called for items sent by `flush` (not for the immediate `submit`). */
  onSaved: (r: SoloRecordResult, p: PendingSolo) => void;
}

/** Solo results that could not be sent yet; persisted so they survive a reload. Never throws. */
export function createSoloQueue(deps: SoloQueueDeps) {
  const { storage } = deps;
  let items: PendingSolo[] = load();
  const inFlight = new Set<string>();
  let flushing: Promise<void> | null = null;

  function load(): PendingSolo[] {
    try {
      const raw = storage?.getItem(SOLO_QUEUE_KEY);
      if (!raw) return [];
      const v: unknown = JSON.parse(raw);
      return Array.isArray(v) ? v.filter((p): p is PendingSolo => !!p && typeof p.matchKey === "string").slice(-MAX) : [];
    } catch {
      return [];
    }
  }
  function persist(): void {
    try {
      storage?.setItem(SOLO_QUEUE_KEY, JSON.stringify(items));
    } catch {
      /* behave as if there is no storage */
    }
  }
  function remove(key: string): void {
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
    items = [...items.filter((x) => x.matchKey !== p.matchKey), p].slice(-MAX);
    persist();
    inFlight.add(p.matchKey);
    try {
      const res = await attempt(p);
      if (res) remove(p.matchKey);
      return res;
    } finally {
      inFlight.delete(p.matchKey);
    }
  }

  function flush(): Promise<void> {
    if (flushing) return flushing;
    flushing = (async () => {
      for (const p of [...items]) {
        if (inFlight.has(p.matchKey)) continue;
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

  return { submit, flush, size: () => items.length };
}

export type SoloQueue = ReturnType<typeof createSoloQueue>;
