import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createDb, createUser, type Db } from "./harness";

let db: Db;
let a: string;
let b: string;

beforeEach(async () => {
  db = await createDb();
  a = await createUser(db);
  b = await createUser(db);
});

type Solo = { key?: string; fighter?: string; difficulty?: string; place?: number; players?: number; cause?: string; shoves?: number; ms?: number; draw?: boolean };

const solo = (uid: string, o: Solo = {}) =>
  asUser(db, uid, (d) =>
    d.query<{ r: string }>("select record_solo_match($1,$2,$3,$4,$5,$6,$7,$8,$9,null)::jsonb ->> 'recorded' as r", [
      o.key ?? crypto.randomUUID(), o.fighter ?? "monkey", o.difficulty ?? "hard", o.place ?? 1,
      o.players ?? 4, o.cause ?? "survived", o.shoves ?? 0, o.ms ?? 30000, o.draw ?? false,
    ]),
  );

const stats = async (uid: string) =>
  (await asService(db, (d) => d.query<Record<string, any>>("select * from player_stats where user_id=$1", [uid]))).rows[0]!;

const count = async (table: string, uid: string) =>
  (await asService(db, (d) => d.query<{ n: number }>(`select count(*)::int n from ${table} where user_id=$1`, [uid]))).rows[0]!.n;

const online = (key: string, rows: object[]) =>
  asService(db, (d) => d.query<{ n: number }>("select record_online_match($1,$2::jsonb) as n", [key, JSON.stringify(rows)]));

const orow = (user_id: string, o: Record<string, unknown> = {}) => ({
  user_id, fighter: "elephant", place: 2, players: 4, cause: "shove", shoves_dealt: 1, duration_ms: 20000, draw: false,
  humans: 2, difficulty: "medium", local_date: null, connected_at_end: true, ...o,
});

describe("record_solo_match", () => {
  it("a solo win updates every counter", async () => {
    expect((await solo(a, { shoves: 2 })).rows[0]!.r).toBe("true");
    const s = await stats(a);
    expect(s).toMatchObject({
      matches: 1, wins: 1, solo_matches: 1, solo_wins: 1, wins_hard: 1, wins_easy: 0,
      online_matches: 0, shoves_dealt: 2, times_shoved: 0, best_place: 1, current_streak: 1, best_streak: 1,
    });
    expect(s.by_fighter).toEqual({ monkey: { m: 1, w: 1 } });
    expect(await count("match_history", a)).toBe(1);
  });

  it("a draw at place 1 is not a win", async () => {
    await solo(a, { draw: true });
    expect(await stats(a)).toMatchObject({ matches: 1, wins: 0, wins_hard: 0, current_streak: 0, best_place: 1 });
  });

  it("a loss resets the streak but keeps best_streak", async () => {
    await solo(a);
    await solo(a);
    await solo(a, { place: 3, cause: "shove" });
    expect(await stats(a)).toMatchObject({ current_streak: 0, best_streak: 2, times_shoved: 1, best_place: 1 });
  });

  it("the same match key is counted once", async () => {
    expect((await solo(a, { key: "m1" })).rows[0]!.r).toBe("true");
    expect((await solo(a, { key: "m1" })).rows[0]!.r).toBe("false");
    expect((await stats(a)).matches).toBe(1);
    expect(await count("match_history", a)).toBe(1);
  });

  it("bad input is rejected", async () => {
    for (const bad of [{ place: 5 }, { players: 1, place: 1 }, { fighter: "dragon" }, { ms: 0 }, { shoves: 4 }, { difficulty: "insane" }, { cause: "x" }, { key: "" }]) {
      await expect(solo(a, bad)).rejects.toThrow(/BAD_INPUT/);
    }
    expect((await stats(a)).matches).toBe(0);
  });

  it("requires a signed-in user", async () => {
    await expect(
      asService(db, (d) => d.query("select record_solo_match('k','monkey','easy',1,4,'survived',0,1000,false,null)")),
    ).rejects.toThrow(/permission denied/);
  });

  it("history keeps only the newest 20", async () => {
    for (let i = 0; i < 23; i++) await solo(a, { ms: 1000 + i });
    expect(await count("match_history", a)).toBe(20);
    const r = await asService(db, (d) => d.query<{ m: number }>("select min(duration_ms) m from match_history where user_id=$1", [a]));
    expect(r.rows[0]!.m).toBe(1003);
    expect((await stats(a)).matches).toBe(23);
  });
});

describe("function privileges", () => {
  it("players cannot call online, merge, keepalive or the internal helper", async () => {
    const calls = [
      "select record_online_match('k','[]')",
      `select merge_guest_into('${a}','${b}')`,
      "select keepalive()",
      "select apply_match_result(auth.uid(),'solo','monkey','easy',1,4,'survived',0,1000,false,1,null,true,'k')",
    ];
    for (const q of calls) await expect(asUser(db, a, (d) => d.query(q))).rejects.toThrow(/permission denied/);
  });

  it("service can keep alive but not call the solo function", async () => {
    expect((await asService(db, (d) => d.query<{ k: number }>("select keepalive() as k"))).rows[0]!.k).toBe(1);
  });
});

describe("record_online_match", () => {
  it("online match credits each verified player and skips unknown users", async () => {
    const ghost = crypto.randomUUID();
    const n = await online("room-1", [orow(a, { place: 1, cause: "survived" }), orow(b), orow(ghost)]);
    expect(n.rows[0]!.n).toBe(2);
    expect(await stats(a)).toMatchObject({ matches: 1, wins: 1, online_matches: 1, online_wins: 1, solo_matches: 0, solo_wins: 0, wins_hard: 0, current_streak: 1 });
    expect(await stats(b)).toMatchObject({ matches: 1, wins: 0, online_matches: 1, times_shoved: 1, best_place: 2, shoves_dealt: 1 });
    expect((await stats(b)).by_fighter).toEqual({ elephant: { m: 1, w: 0 } });
    const h = await asService(db, (d) => d.query<{ mode: string; difficulty: string | null }>("select mode, difficulty from match_history where user_id=$1", [a]));
    expect(h.rows).toEqual([{ mode: "online", difficulty: null }]);
  });

  it("a merged guest's online result goes to the target", async () => {
    const guest = await createUser(db);
    await asService(db, (d) => d.query("select merge_guest_into($1,$2)", [guest, a]));
    await online("room-2", [orow(guest, { place: 1, cause: "survived" })]);
    expect(await stats(a)).toMatchObject({ matches: 1, online_wins: 1 });
  });

  it("the same room key is not double counted and bad rows are rejected", async () => {
    await online("room-3", [orow(a)]);
    expect((await online("room-3", [orow(a)])).rows[0]!.n).toBe(0);
    expect((await stats(a)).matches).toBe(1);
    await expect(online("room-4", [orow(a, { place: 9 })])).rejects.toThrow(/BAD_INPUT/);
  });
});

describe("merge_guest_into", () => {
  const merge = (g: string, t: string) =>
    asService(db, (d) => d.query<{ r: string }>("select merge_guest_into($1,$2) as r", [g, t]));

  it("merge adds counters, unions inventory, keeps target profile", async () => {
    const guest = await createUser(db);
    await asService(db, (d) => d.query("insert into inventory (user_id,item_id,source) values ($1,'skin.x','reward')", [guest]));
    await asService(db, (d) => d.query("insert into profiles (user_id,nickname,equipped_fighter) values ($1,'Guesty','monkey'),($2,'Targ','elephant')", [guest, a]));
    await solo(guest, { fighter: "monkey", place: 1 });
    await solo(guest, { fighter: "monkey", place: 3 });
    await solo(guest, { fighter: "turtle", place: 1 });
    await solo(a, { fighter: "monkey", place: 2 });
    await solo(a, { fighter: "elephant", place: 1 });

    expect((await merge(guest, a)).rows[0]!.r).toBe("merged");

    const s = await stats(a);
    expect(s).toMatchObject({ matches: 5, wins: 3, solo_matches: 5, wins_hard: 3, best_place: 1, current_streak: 1, best_streak: 1 });
    expect(s.by_fighter).toEqual({ monkey: { m: 3, w: 1 }, turtle: { m: 1, w: 1 }, elephant: { m: 1, w: 1 } });
    expect(await count("match_history", a)).toBe(5);

    const inv = await asService(db, (d) => d.query<{ source: string }>("select source from inventory where user_id=$1 and item_id='skin.x'", [a]));
    expect(inv.rows).toEqual([{ source: "merge" }]);
    const starters = await asService(db, (d) => d.query("select 1 from inventory where user_id=$1 and item_id like 'fighter.%'", [a]));
    expect(starters.rows).toHaveLength(3);
    const p = await asService(db, (d) => d.query<{ nickname: string }>("select nickname from profiles where user_id=$1", [a]));
    expect(p.rows).toEqual([{ nickname: "Targ" }]);

    for (const t of ["inventory", "player_stats", "match_history", "profiles", "recorded_matches"]) expect(await count(t, guest)).toBe(0);
  });

  it("merge creates the target profile from the guest's when missing", async () => {
    const guest = await createUser(db);
    await asService(db, (d) => d.query("insert into profiles (user_id,nickname,equipped_fighter) values ($1,'Guesty','monkey')", [guest]));
    await merge(guest, a);
    const p = await asService(db, (d) => d.query<{ nickname: string }>("select nickname from profiles where user_id=$1", [a]));
    expect(p.rows).toEqual([{ nickname: "Guesty" }]);
  });

  it("merge keeps only the newest 20 history rows and skips duplicate match keys", async () => {
    const guest = await createUser(db);
    for (let i = 0; i < 15; i++) await solo(guest, { key: `g${i}` });
    for (let i = 0; i < 15; i++) await solo(a, { key: i === 0 ? "g0" : `t${i}` });
    await merge(guest, a);
    expect(await count("match_history", a)).toBe(20);
    expect(await count("recorded_matches", a)).toBe(29);
  });

  it("merge twice is a no-op", async () => {
    const guest = await createUser(db);
    await solo(guest);
    await solo(a);
    expect((await merge(guest, a)).rows[0]!.r).toBe("merged");
    expect((await merge(guest, a)).rows[0]!.r).toBe("already");
    expect((await stats(a)).matches).toBe(2);
  });

  it("rejects merging a user into itself", async () => {
    await expect(merge(a, a)).rejects.toThrow(/BAD_INPUT/);
  });
});
