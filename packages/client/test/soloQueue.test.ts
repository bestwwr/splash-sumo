import { describe, it, expect, vi } from "vitest";
import { createSoloQueue, type PendingSolo } from "../src/account/soloQueue";
import type { SoloRecordResult } from "../src/account/progress";

const KEY = "splashsumo.pendingSolo.v1";
function mem(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() {
      return m.size;
    },
  } as Storage;
}
const pend = (n: number): PendingSolo => ({
  matchKey: `k${n}`,
  line: { playerId: "p", place: 1, players: 4, cause: "last", shovesDealt: 0, durationMs: 1000, draw: false } as never,
  fighter: "sumo" as never,
  difficulty: "easy" as never,
  localDate: "2026-11-30",
});
const ok = (xp: SoloRecordResult["xp"] = null, recorded = true): SoloRecordResult => ({ recorded, xp });

describe("soloQueue", () => {
  it("keeps a failed submit queued, flush saves it once", async () => {
    const storage = mem();
    let fail = true;
    const record = vi.fn(async () => (fail ? null : ok()));
    const onSaved = vi.fn();
    const q = createSoloQueue({ storage, record, onSaved });
    expect(await q.submit(pend(1))).toBeNull();
    expect(q.size()).toBe(1);
    fail = false;
    await q.flush();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(q.size()).toBe(0);
    expect(storage.getItem(KEY)).toBe("[]");
  });
  it("successful submit returns result, removes it, does not call onSaved", async () => {
    const onSaved = vi.fn();
    const q = createSoloQueue({ storage: mem(), record: async () => ok(), onSaved });
    expect((await q.submit(pend(1)))?.recorded).toBe(true);
    expect(q.size()).toBe(0);
    expect(onSaved).not.toHaveBeenCalled();
  });
  it("caps at 50, dropping the oldest", async () => {
    const storage = mem();
    const q = createSoloQueue({ storage, record: async () => null, onSaved: () => {} });
    for (let i = 0; i < 51; i++) await q.submit(pend(i));
    expect(q.size()).toBe(50);
    const keys = (JSON.parse(storage.getItem(KEY)!) as PendingSolo[]).map((p) => p.matchKey);
    expect(keys[0]).toBe("k1");
    expect(keys[49]).toBe("k50");
  });
  it("flush stops at the first failure", async () => {
    const record = vi.fn(async () => null as SoloRecordResult | null);
    const q = createSoloQueue({ storage: mem(), record, onSaved: () => {} });
    await q.submit(pend(1));
    await q.submit(pend(2));
    record.mockClear();
    await q.flush();
    expect(record).toHaveBeenCalledTimes(1);
    expect(q.size()).toBe(2);
  });
  it("throwing storage still records directly", async () => {
    const storage = { ...mem(), setItem: () => { throw new Error("full"); }, getItem: () => { throw new Error("x"); } } as unknown as Storage;
    const record = vi.fn(async () => ok());
    const q = createSoloQueue({ storage, record, onSaved: () => {} });
    expect((await q.submit(pend(1)))?.recorded).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    await expect(q.flush()).resolves.toBeUndefined();
  });
  it("null storage works", async () => {
    const q = createSoloQueue({ storage: null, record: async () => ok(), onSaved: () => {} });
    expect((await q.submit(pend(1)))?.recorded).toBe(true);
  });
  it("corrupt stored JSON is treated as empty", () => {
    const storage = mem();
    storage.setItem(KEY, "{nope");
    const q = createSoloQueue({ storage, record: async () => null, onSaved: () => {} });
    expect(q.size()).toBe(0);
  });
  it("recorded:false on retry still calls onSaved and removes", async () => {
    let fail = true;
    const xp = { breakdown: { total: 10 }, goalXp: 0, goalsCompleted: [] } as never;
    const onSaved = vi.fn();
    const q = createSoloQueue({ storage: mem(), record: async () => (fail ? null : ok(xp, false)), onSaved });
    await q.submit(pend(1));
    fail = false;
    await q.flush();
    expect(onSaved).toHaveBeenCalledWith({ recorded: false, xp }, expect.objectContaining({ matchKey: "k1" }));
    expect(q.size()).toBe(0);
  });
  it("concurrent flushes do not double-send", async () => {
    let fail = true;
    const record = vi.fn(async () => (fail ? null : ok()));
    const q = createSoloQueue({ storage: mem(), record, onSaved: () => {} });
    await q.submit(pend(1));
    fail = false;
    record.mockClear();
    await Promise.all([q.flush(), q.flush()]);
    expect(record).toHaveBeenCalledTimes(1);
  });
  it("a later successful submit also flushes older queued items", async () => {
    let n = 0;
    const record = vi.fn(async () => (n++ === 0 ? null : ok()));
    const onSaved = vi.fn();
    const q = createSoloQueue({ storage: mem(), record, onSaved });
    await q.submit(pend(1));
    expect(q.size()).toBe(1);
    await q.submit(pend(2));
    await q.flush();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ matchKey: "k1" }));
    expect(q.size()).toBe(0);
  });
  it("two tabs sharing storage do not overwrite each other", async () => {
    const storage = mem();
    let fail = true;
    const sentA: string[] = [];
    const mk = (sent: string[]) =>
      createSoloQueue({ storage, record: async (p) => (fail ? null : (sent.push(p.matchKey), ok())), onSaved: () => {} });
    const a = mk(sentA);
    const b = mk([]);
    await a.submit(pend(1));
    await b.submit(pend(2));
    expect((JSON.parse(storage.getItem(KEY)!) as PendingSolo[]).map((p) => p.matchKey).sort()).toEqual(["k1", "k2"]);
    fail = false;
    await a.flush();
    expect(sentA.sort()).toEqual(["k1", "k2"]);
    expect(storage.getItem(KEY)).toBe("[]");
  });
});
