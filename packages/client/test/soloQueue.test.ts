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
  userId: null,
});
const ok = (xp: SoloRecordResult["xp"] = null, recorded = true): SoloRecordResult => ({ recorded, xp });

describe("soloQueue", () => {
  it("keeps a failed submit queued, flush saves it once", async () => {
    const storage = mem();
    let fail = true;
    const record = vi.fn(async () => (fail ? null : ok()));
    const onSaved = vi.fn();
    const q = createSoloQueue({ userId: () => null, storage, record, onSaved });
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
    const q = createSoloQueue({ userId: () => null, storage: mem(), record: async () => ok(), onSaved });
    expect((await q.submit(pend(1)))?.recorded).toBe(true);
    expect(q.size()).toBe(0);
    expect(onSaved).not.toHaveBeenCalled();
  });
  it("caps at 50, dropping the oldest", async () => {
    const storage = mem();
    const q = createSoloQueue({ userId: () => null, storage, record: async () => null, onSaved: () => {} });
    for (let i = 0; i < 51; i++) await q.submit(pend(i));
    expect(q.size()).toBe(50);
    const keys = (JSON.parse(storage.getItem(KEY)!) as PendingSolo[]).map((p) => p.matchKey);
    expect(keys[0]).toBe("k1");
    expect(keys[49]).toBe("k50");
  });
  it("flush stops at the first failure", async () => {
    const record = vi.fn(async () => null as SoloRecordResult | null);
    const q = createSoloQueue({ userId: () => null, storage: mem(), record, onSaved: () => {} });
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
    const q = createSoloQueue({ userId: () => null, storage, record, onSaved: () => {} });
    expect((await q.submit(pend(1)))?.recorded).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    await expect(q.flush()).resolves.toBeUndefined();
  });
  it("null storage works", async () => {
    const q = createSoloQueue({ userId: () => null, storage: null, record: async () => ok(), onSaved: () => {} });
    expect((await q.submit(pend(1)))?.recorded).toBe(true);
  });
  it("corrupt stored JSON is treated as empty", () => {
    const storage = mem();
    storage.setItem(KEY, "{nope");
    const q = createSoloQueue({ userId: () => null, storage, record: async () => null, onSaved: () => {} });
    expect(q.size()).toBe(0);
  });
  it("recorded:false on retry still calls onSaved and removes", async () => {
    let fail = true;
    const xp = { breakdown: { total: 10 }, goalXp: 0, goalsCompleted: [] } as never;
    const onSaved = vi.fn();
    const q = createSoloQueue({ userId: () => null, storage: mem(), record: async () => (fail ? null : ok(xp, false)), onSaved });
    await q.submit(pend(1));
    fail = false;
    await q.flush();
    expect(onSaved).toHaveBeenCalledWith({ recorded: false, xp }, expect.objectContaining({ matchKey: "k1" }));
    expect(q.size()).toBe(0);
  });
  it("concurrent flushes do not double-send", async () => {
    let fail = true;
    const record = vi.fn(async () => (fail ? null : ok()));
    const q = createSoloQueue({ userId: () => null, storage: mem(), record, onSaved: () => {} });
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
    const q = createSoloQueue({ userId: () => null, storage: mem(), record, onSaved });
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
      createSoloQueue({ userId: () => null, storage, record: async (p) => (fail ? null : (sent.push(p.matchKey), ok())), onSaved: () => {} });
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

  it("never sends another account's results; keeps them queued", async () => {
    let uid: string | null = "u2";
    const sent: string[] = [];
    const record = vi.fn(async (p: PendingSolo) => (sent.push(p.matchKey), ok()));
    const q = createSoloQueue({ userId: () => uid, storage: mem(), record, onSaved: () => {} });
    expect(await q.submit({ ...pend(1), userId: "u1" })).toBeNull(); // match ended as u1, account is now u2
    await q.submit({ ...pend(2), userId: null });
    await q.submit({ ...pend(3), userId: "u2" });
    await q.flush();
    expect(sent).toEqual(["k2", "k3"]);
    expect(q.size()).toBe(1);
    uid = "u1";
    await q.flush();
    expect(sent).toEqual(["k2", "k3", "k1"]);
    expect(q.size()).toBe(0);
  });
  it("an unowned item does not block owned items behind it", async () => {
    const storage = mem();
    storage.setItem(KEY, JSON.stringify([{ ...pend(1), userId: "other" }, { ...pend(2), userId: "me" }]));
    const sent: string[] = [];
    const q = createSoloQueue({ userId: () => "me", storage, record: async (p) => (sent.push(p.matchKey), ok()), onSaved: () => {} });
    await q.flush();
    expect(sent).toEqual(["k2"]);
  });
  it("clear() empties memory and storage", async () => {
    const storage = mem();
    const q = createSoloQueue({ userId: () => null, storage, record: async () => null, onSaved: () => {} });
    await q.submit(pend(1));
    q.clear();
    expect(q.size()).toBe(0);
    expect(storage.getItem(KEY)).toBeNull();
  });
  it("guest items re-stamped to the merge target are sent", async () => {
    let uid = "guest";
    const sent: string[] = [];
    const record = vi.fn(async (p: PendingSolo) => (uid === "guest" ? null : (sent.push(`${p.matchKey}:${p.userId}`), ok())));
    const q = createSoloQueue({ userId: () => uid, storage: mem(), record, onSaved: () => {} });
    await q.submit({ ...pend(1), userId: "guest" }); // offline as the guest
    await q.submit({ ...pend(2), userId: "someone" });
    uid = "target"; // login switched to the existing account; the server merged the guest into it
    await q.flush();
    expect(sent).toEqual([]);
    await q.restamp("guest", "target");
    expect(sent).toEqual(["k1:target"]);
    expect(q.size()).toBe(1); // "someone" is never re-stamped
  });
  it("submit flushes older queued items before sending the new one", async () => {
    let fail = true;
    const order: string[] = [];
    const record = vi.fn(async (p: PendingSolo) => (fail ? null : (order.push(p.matchKey), ok())));
    const q = createSoloQueue({ userId: () => null, storage: mem(), record, onSaved: () => {} });
    await q.submit(pend(1));
    await q.submit(pend(2));
    fail = false;
    expect((await q.submit(pend(3)))?.recorded).toBe(true);
    expect(order).toEqual(["k1", "k2", "k3"]);
    await q.flush();
    expect(order).toEqual(["k1", "k2", "k3"]);
    expect(q.size()).toBe(0);
  });
  it("submit while a flush is running waits for it and still sends the new one once", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const order: string[] = [];
    let first = true;
    const record = vi.fn(async (p: PendingSolo) => {
      if (first) { first = false; return null; }
      if (p.matchKey === "k1") await gate;
      order.push(p.matchKey);
      return ok();
    });
    const q = createSoloQueue({ userId: () => null, storage: mem(), record, onSaved: () => {} });
    await q.submit(pend(1));
    const f = q.flush();
    const s = q.submit(pend(2));
    release();
    await Promise.all([f, s]);
    await q.flush();
    expect(order).toEqual(["k1", "k2"]);
  });
  it("drops corrupt stored items on load so they cannot block the queue", async () => {
    const storage = mem();
    const { line: _l, ...noLine } = pend(1);
    storage.setItem(KEY, JSON.stringify([noLine, { ...pend(2), line: { place: "1" } }, 7, null, pend(3), { ...pend(4), userId: 5 }]));
    const sent: string[] = [];
    const q = createSoloQueue({ userId: () => null, storage, record: async (p) => (sent.push(p.matchKey), ok()), onSaved: () => {} });
    expect(q.size()).toBe(1);
    await q.flush();
    expect(sent).toEqual(["k3"]);
  });
});
