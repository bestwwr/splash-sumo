import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { asService, asUser, createDb, createUser, type Db } from "./harness";

const here = dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(readFileSync(join(here, "../../shared/test/xpCases.json"), "utf8")) as {
  name: string;
  input: Record<string, any>;
  expected: Record<string, unknown>;
}[];

let db: Db;
beforeEach(async () => {
  db = await createDb();
});

describe("xp_for_match", () => {
  for (const c of cases) {
    it(c.name, async () => {
      const i = c.input;
      const r = await db.query<{ x: unknown }>(
        "select xp_for_match($1,$2,$3,$4,$5,$6,$7,$8)::text as x",
        [i.mode, i.difficulty, i.humans, i.place, i.draw, i.shovesDealt, i.connectedAtEnd, i.firstWinAvailable],
      );
      expect(JSON.parse(r.rows[0]!.x as string)).toEqual(c.expected);
    });
  }
});

describe("resolve_local_date", () => {
  it("falls back to the UTC date when far from today", async () => {
    const r = await db.query<{ d: string; u: string }>(
      "select resolve_local_date(current_date + 3)::text d, (now() at time zone 'utc')::date::text u");
    expect(r.rows[0]!.d).toBe(r.rows[0]!.u);
  });
  it("accepts the UTC date unchanged", async () => {
    const r = await db.query<{ d: string; u: string }>(
      "select resolve_local_date((now() at time zone 'utc')::date)::text d, (now() at time zone 'utc')::date::text u");
    expect(r.rows[0]!.d).toBe(r.rows[0]!.u);
  });
  it("null yields the UTC date", async () => {
    const r = await db.query<{ d: string; u: string }>(
      "select resolve_local_date(null)::text d, (now() at time zone 'utc')::date::text u");
    expect(r.rows[0]!.d).toBe(r.rows[0]!.u);
  });
});

describe("progression tables", () => {
  it("seeds goal templates", async () => {
    const r = await db.query<{ n: number }>("select count(*)::int n from goal_templates");
    expect(r.rows[0]!.n).toBe(11);
  });
  it("users cannot insert progress", async () => {
    const u = await createUser(db);
    await expect(
      asUser(db, u, (d) => d.query("insert into player_progress (user_id, total_xp) values ($1, 999)", [u])),
    ).rejects.toThrow();
  });
  it("users read only their own progress; templates readable", async () => {
    const a = await createUser(db);
    const b = await createUser(db);
    await asService(db, (d) => d.query("insert into player_progress (user_id, total_xp) values ($1,5),($2,7)", [a, b]));
    const r = await asUser(db, a, (d) => d.query<{ total_xp: number }>("select total_xp from player_progress"));
    expect(r.rows).toEqual([{ total_xp: 5 }]);
    const t = await asUser(db, a, (d) => d.query("select * from goal_templates"));
    expect(t.rows.length).toBe(11);
  });
  it("deleting the auth user cascades", async () => {
    const u = await createUser(db);
    await asService(db, (d) => d.query("insert into player_progress (user_id) values ($1)", [u]));
    await asService(db, (d) => d.query("insert into fighter_progress (user_id, fighter) values ($1,'monkey')", [u]));
    await db.query("delete from auth.users where id=$1", [u]);
    for (const t of ["player_progress", "fighter_progress"]) {
      const r = await db.query<{ n: number }>(`select count(*)::int n from ${t} where user_id=$1`, [u]);
      expect(r.rows[0]!.n).toBe(0);
    }
  });
  it("match_history has xp_gained", async () => {
    const r = await db.query("select xp_gained from match_history limit 1");
    expect(r.rows).toEqual([]);
  });
});

describe("XP in the match path", () => {
  const solo = (uid: string, o: { key?: string; place?: number; shoves?: number; difficulty?: string; fighter?: string } = {}) =>
    asUser(db, uid, (d) =>
      d.query<{ r: any }>("select record_solo_match($1,$2,$3,$4,4,'survived',$5,30000,false,null)::jsonb as r", [
        o.key ?? crypto.randomUUID(), o.fighter ?? "monkey", o.difficulty ?? "medium", o.place ?? 1, o.shoves ?? 0,
      ]),
    ).then((r) => r.rows[0]!.r);
  const online = (key: string, rows: object[]) =>
    asService(db, (d) => d.query("select record_online_match($1,$2::jsonb)", [key, JSON.stringify(rows)]));
  const orow = (user_id: string, o: Record<string, unknown> = {}) => ({
    user_id, fighter: "elephant", place: 1, players: 4, cause: "survived", shoves_dealt: 0, duration_ms: 20000, draw: false,
    humans: 1, difficulty: "easy", local_date: null, connected_at_end: true, ...o,
  });
  const total = async (u: string) =>
    (await asService(db, (d) => d.query<{ t: number }>("select total_xp t from player_progress where user_id=$1", [u]))).rows[0]!.t;
  // Pin today's goals to online_2 (no solo match can advance them) so XP totals are deterministic.
  const pinGoals = async (u: string) => {
    await asService(db, async (d) => {
      await d.query("select ensure_daily_goals($1, (now() at time zone 'utc')::date)", [u]);
      await d.query(
        `update daily_goals set template_id='online_2', fighter=null, target=2, xp=100, progress=0, completed_at=null
         where user_id=$1 and date=(now() at time zone 'utc')::date`, [u]);
    });
  };
  const setDaily = (u: string, expr: string) =>
    asService(db, (d) => d.query(`update player_progress set daily_date = ${expr}, daily_first_win_used = true where user_id=$1`, [u]));

  it("first solo win doubles and updates player and fighter progress", async () => {
    const u = await createUser(db);
    await pinGoals(u);
    const r = await solo(u, { shoves: 2 });
    expect(r.recorded).toBe(true);
    expect(r.xp.breakdown).toMatchObject({ total: 140, firstWinDoubled: true });
    expect(r.xp).toMatchObject({ goalXp: 0, goalsCompleted: [] });
    expect(await total(u)).toBe(140);
    const f = await asService(db, (d) => d.query("select total_xp, matches from fighter_progress where user_id=$1 and fighter='monkey'", [u]));
    expect(f.rows).toEqual([{ total_xp: 140, matches: 1 }]);
    const h = await asService(db, (d) => d.query<{ x: any }>("select xp_gained x from match_history where user_id=$1", [u]));
    expect(h.rows[0]!.x.total).toBe(140);
  });

  it("second win same date is not doubled; next date doubles again", async () => {
    const u = await createUser(db);
    await pinGoals(u);
    await solo(u, { shoves: 2 });
    const b = await solo(u, { shoves: 2 });
    expect(b.xp.breakdown).toMatchObject({ total: 70, firstWinDoubled: false });
    expect(await total(u)).toBe(210);
    await setDaily(u, "daily_date - 1");
    const c = await solo(u, { shoves: 2 });
    expect(c.xp.breakdown).toMatchObject({ total: 140, firstWinDoubled: true });
    expect(c.xp.goalXp).toBe(0);
    expect(await total(u)).toBe(350);
  });

  it("the same key twice replays the stored result", async () => {
    const u = await createUser(db);
    await pinGoals(u);
    const a = await solo(u, { key: "k1", shoves: 2 });
    const b = await solo(u, { key: "k1", shoves: 2 });
    expect(b.recorded).toBe(false);
    expect(b.xp).toEqual(a.xp);
    expect(await total(u)).toBe(140);
  });

  it("an older-dated result gets no first win and leaves daily state alone", async () => {
    const u = await createUser(db);
    await pinGoals(u);
    await solo(u);
    await asService(db, (d) => d.query("update player_progress set daily_date = daily_date + 1 where user_id=$1", [u]));
    const before = (await asService(db, (d) => d.query<{ d: string }>("select daily_date::text d from player_progress where user_id=$1", [u]))).rows[0]!.d;
    const r = await solo(u);
    expect(r.xp.breakdown).toMatchObject({ firstWinDoubled: false, total: 50 });
    const after = (await asService(db, (d) => d.query<{ d: string; used: boolean }>("select daily_date::text d, daily_first_win_used used from player_progress where user_id=$1", [u]))).rows[0]!;
    expect(after.d).toBe(before);
    expect(after.used).toBe(true);
  });

  it("online solo-human row on easy uses multiplier 0.5", async () => {
    const u = await createUser(db);
    await online("r1", [orow(u, { place: 2 })]);
    const r = await asService(db, (d) => d.query<{ b: any }>("select breakdown b from match_xp where user_id=$1 and match_key='r1'", [u]));
    expect(r.rows[0]!.b.multiplier).toBe(0.5);
  });

  it("a disconnected online row gets the flat 20 base and keeps the first win", async () => {
    const u = await createUser(db);
    await online("r2", [orow(u, { humans: 3, difficulty: "medium", connected_at_end: false })]);
    expect(await total(u)).toBe(30);
    await online("r3", [orow(u, { humans: 3, difficulty: "medium" })]);
    const r = await asService(db, (d) => d.query<{ b: any }>("select breakdown b from match_xp where user_id=$1 and match_key='r3'", [u]));
    expect(r.rows[0]!.b.firstWinDoubled).toBe(true);
  });

  it("online rows without a difficulty are rejected", async () => {
    const u = await createUser(db);
    await expect(online("r4", [orow(u, { difficulty: null })])).rejects.toThrow(/BAD_INPUT/);
  });

  it("an impossible local_date in one row falls back to UTC and the whole batch is recorded", async () => {
    const a = await createUser(db);
    const b = await createUser(db);
    const r = await online("r5", [orow(a, { local_date: "2026-02-30" }), orow(b, { place: 2, local_date: null })]);
    expect((r.rows[0] as any).record_online_match).toBe(2);
    const d = await asService(db, (q) => q.query<{ d: string; u: string }>(
      "select daily_date::text d, (now() at time zone 'utc')::date::text u from player_progress where user_id=$1", [a]));
    expect(d.rows[0]!.d).toBe(d.rows[0]!.u);
    expect(await total(b)).toBeGreaterThan(0);
  });

  it("an old-shape row (no humans, difficulty, local_date, connected_at_end) is recorded with defaults", async () => {
    const u = await createUser(db);
    const old = {
      user_id: u, fighter: "elephant", place: 1, players: 4, cause: "survived", shoves_dealt: 0, duration_ms: 20000, draw: false,
    };
    const r = await online("r6", [old]);
    expect((r.rows[0] as any).record_online_match).toBe(1);
    const x = await asService(db, (d) => d.query<{ b: any }>("select breakdown b from match_xp where user_id=$1 and match_key='r6'", [u]));
    // humans 1 + medium => solo-human multiplier for medium, connected => full base
    const expected = await db.query<{ x: string }>("select xp_for_match('online','medium',1,1,false,0,true,true)::text x");
    expect(x.rows[0]!.b).toEqual(JSON.parse(expected.rows[0]!.x));
  });
});

describe("record_solo_match named args", () => {
  it("records without p_local_date (older clients)", async () => {
    const u = await createUser(db);
    const r = await asUser(db, u, (d) =>
      d.query<{ r: any }>(
        `select record_solo_match(p_match_key => 'old1', p_fighter => 'monkey', p_difficulty => 'medium', p_place => 1,
          p_players => 4, p_cause => 'survived', p_shoves_dealt => 0, p_duration_ms => 30000, p_draw => false)::jsonb as r`,
      ),
    );
    expect(r.rows[0]!.r.recorded).toBe(true);
    expect(r.rows[0]!.r.xp.breakdown.total).toBe(100);
  });
});

describe("daily goals", () => {
  const today = "(now() at time zone 'utc')::date";
  const daily = (u: string) =>
    asUser(db, u, (d) => d.query<{ r: any }>(`select get_daily(${today})::jsonb as r`)).then((r) => r.rows[0]!.r);
  const solo = (uid: string, o: { key?: string; place?: number; fighter?: string } = {}) =>
    asUser(db, uid, (d) =>
      d.query<{ r: any }>("select record_solo_match($1,$2,'medium',$3,4,'survived',0,30000,false,null)::jsonb as r", [
        o.key ?? crypto.randomUUID(), o.fighter ?? "monkey", o.place ?? 1,
      ]),
    ).then((r) => r.rows[0]!.r);
  const online = (key: string, rows: object[]) =>
    asService(db, (d) => d.query("select record_online_match($1,$2::jsonb)", [key, JSON.stringify(rows)]));
  const orow = (user_id: string, o: Record<string, unknown> = {}) => ({
    user_id, fighter: "elephant", place: 1, players: 4, cause: "survived", shoves_dealt: 0, duration_ms: 20000, draw: false,
    humans: 1, difficulty: "easy", local_date: null, connected_at_end: true, ...o,
  });
  // Replace today's goals with exactly one chosen goal in slot 1.
  const onlyGoal = async (u: string, template: string, fighter: string | null = null) => {
    await daily(u);
    await asService(db, async (d) => {
      await d.query(`delete from daily_goals where user_id=$1 and date=${today} and slot <> 1`, [u]);
      await d.query(
        `update daily_goals g set template_id=t.id, target=t.target, xp=t.xp, fighter=$3, progress=0, completed_at=null
         from goal_templates t where g.user_id=$1 and g.date=${today} and g.slot=1 and t.id=$2`,
        [u, template, fighter],
      );
    });
  };
  const goalRow = async (u: string) =>
    (await asService(db, (d) => d.query<any>(`select progress, completed_at from daily_goals where user_id=$1 and date=${today} and slot=1`, [u]))).rows[0]!;
  const total = async (u: string) =>
    (await asService(db, (d) => d.query<{ t: number }>("select total_xp t from player_progress where user_id=$1", [u]))).rows[0]!.t;

  it("get_daily is stable and slot 0 names a fighter", async () => {
    const u = await createUser(db);
    const a = await daily(u);
    const b = await daily(u);
    expect(b).toEqual(a);
    expect(a.firstWinAvailable).toBe(true);
    expect(a.goals).toHaveLength(3);
    expect(a.goals[0].fighter).not.toBeNull();
    expect(a.goals[1].fighter).toBeNull();
    expect(a.goals[2].fighter).toBeNull();
    expect(a.goals[1].templateId).not.toBe(a.goals[2].templateId);
  });

  it("slot 0 targets a least-played fighter", async () => {
    const u = await createUser(db);
    await solo(u, { fighter: "elephant" });
    await asService(db, (d) => d.query(`delete from daily_goals where user_id=$1`, [u]));
    const a = await daily(u);
    expect(a.goals[0].fighter).not.toBe("elephant");
  });

  it("play_3 completes exactly once and adds 40", async () => {
    const u = await createUser(db);
    await onlyGoal(u, "play_3");
    const r1 = await solo(u, { place: 3 });
    const r2 = await solo(u, { place: 3 });
    expect(r1.xp.goalsCompleted).toEqual([]);
    const before = await total(u);
    const r3 = await solo(u, { place: 3 });
    expect(r3.xp.goalXp).toBe(40);
    expect(r3.xp.goalsCompleted).toHaveLength(1);
    expect(r2.xp.goalXp).toBe(0);
    expect(await total(u)).toBe(before + r3.xp.breakdown.total + 40);
    const r4 = await solo(u, { place: 3 });
    expect(r4.xp.goalXp).toBe(0);
    const g = await goalRow(u);
    expect(g.progress).toBe(3);
    expect(g.completed_at).not.toBeNull();
  });

  it("replaying a key returns the original goalXp and goalsCompleted", async () => {
    const u = await createUser(db);
    await onlyGoal(u, "win_1");
    const a = await solo(u, { key: "g1" });
    expect(a.xp.goalXp).toBe(40);
    expect(a.xp.goalsCompleted).toHaveLength(1);
    const b = await solo(u, { key: "g1" });
    expect(b.recorded).toBe(false);
    expect(b.xp).toEqual(a.xp);
  });

  it("goal XP also credits the goal's fighter without counting a match", async () => {
    const u = await createUser(db);
    await onlyGoal(u, "with_win_1", "monkey");
    await solo(u, { fighter: "elephant", place: 1 });
    expect((await goalRow(u)).progress).toBe(0);
    const r = await solo(u, { fighter: "monkey", place: 1 });
    expect(r.xp.goalXp).toBe(70);
    const f = await asService(db, (d) => d.query("select total_xp, matches from fighter_progress where user_id=$1 and fighter='monkey'", [u]));
    expect(f.rows).toEqual([{ total_xp: r.xp.breakdown.total + 70, matches: 1 }]);
  });

  it("online_2 ignores a humans=1 online row but counts humans>=2", async () => {
    const u = await createUser(db);
    await onlyGoal(u, "online_2");
    await online("o1", [orow(u)]);
    expect((await goalRow(u)).progress).toBe(0);
    await online("o2", [orow(u, { humans: 2 })]);
    expect((await goalRow(u)).progress).toBe(1);
  });

  it("a disconnected row advances nothing", async () => {
    const u = await createUser(db);
    await onlyGoal(u, "play_3");
    await online("d1", [orow(u, { humans: 3, connected_at_end: false })]);
    expect((await goalRow(u)).progress).toBe(0);
  });

  it("goals 8 days old are deleted by ensure_daily_goals", async () => {
    const u = await createUser(db);
    await daily(u);
    await asService(db, async (d) => {
      await d.query(`update daily_goals set date = date - 8 where user_id=$1 and slot=0`, [u]);
      await d.query(`update daily_goals set date = date - 7 where user_id=$1 and slot=1`, [u]);
    });
    await asService(db, (d) => d.query(`select ensure_daily_goals($1, ${today})`, [u]));
    const cnt = async (n: number) =>
      (await asService(db, (d) => d.query<{ n: number }>(`select count(*)::int n from daily_goals where user_id=$1 and date = ${today} - ${n}`, [u]))).rows[0]!.n;
    expect(await cnt(8)).toBe(0);
    expect(await cnt(7)).toBe(1);
  });

  it("the two non-fighter goals never share a kind", async () => {
    const dates = ["2026-12-02", "2026-12-03", "2026-12-04"];
    for (let i = 0; i < 50; i++) {
      const u = await createUser(db);
      for (const dt of dates) {
        await asService(db, (d) => d.query("select ensure_daily_goals($1, $2::date)", [u, dt]));
        const rows = (await asService(db, (d) =>
          d.query<{ slot: number; kind: string }>(
            "select g.slot, t.kind from daily_goals g join goal_templates t on t.id=g.template_id where g.user_id=$1 and g.date=$2::date and g.slot in (1,2) order by g.slot",
            [u, dt],
          ))).rows;
        expect(rows.length).toBe(2);
        expect(rows[0]!.kind).not.toBe(rows[1]!.kind);
      }
    }
  });

  it("a past-day result does not advance today's goals", async () => {
    const u = await createUser(db);
    await onlyGoal(u, "win_1");
    await asService(db, (d) =>
      d.query(`insert into player_progress (user_id, daily_date, daily_first_win_used) values ($1, ${today} + 1, true)`, [u]));
    const r = await solo(u, { place: 1 });
    expect(r.xp.goalXp).toBe(0);
    expect(r.xp.goalsCompleted).toEqual([]);
    const g = await goalRow(u);
    expect(g.progress).toBe(0);
    expect(g.completed_at).toBeNull();
  });
});

describe("merge_guest_into progression", () => {
  const merge = (g: string, t: string) =>
    asService(db, (d) => d.query<{ r: string }>("select merge_guest_into($1,$2) as r", [g, t]));
  const q = (sql: string, p: unknown[] = []) => asService(db, (d) => d.query<any>(sql, p));

  it("adds XP per fighter, keeps target daily state, moves non-colliding match_xp, deletes guest rows", async () => {
    const g = await createUser(db);
    const t = await createUser(db);
    await q("insert into player_progress (user_id,total_xp,daily_date,daily_first_win_used) values ($1,300,current_date,true),($2,200,current_date,false)", [g, t]);
    await q("insert into fighter_progress (user_id,fighter,total_xp,matches) values ($1,'elephant',300,3),($2,'monkey',200,2),($2,'elephant',50,1)", [g, t]);
    await q("insert into match_xp (user_id,match_key,breakdown,goal_xp,goals_completed) values ($1,'k-a','{}',0,'[]'),($1,'k-dup','{\"g\":1}',0,'[]'),($2,'k-dup','{\"t\":1}',0,'[]')", [g, t]);
    await q("insert into recorded_matches (user_id,match_key) values ($1,'k-a'),($1,'k-dup')", [g]);
    await q("select ensure_daily_goals($1, current_date)", [g]);
    await q("select ensure_daily_goals($1, current_date)", [t]);

    expect((await merge(g, t)).rows[0]!.r).toBe("merged");

    const p = await q("select total_xp, daily_date = current_date as same, daily_first_win_used from player_progress where user_id=$1", [t]);
    expect(p.rows).toEqual([{ total_xp: 500, same: true, daily_first_win_used: false }]);
    const f = await q("select fighter,total_xp,matches from fighter_progress where user_id=$1 order by fighter", [t]);
    expect(f.rows).toEqual([
      { fighter: "elephant", total_xp: 350, matches: 4 },
      { fighter: "monkey", total_xp: 200, matches: 2 },
    ]);
    const m = await q("select match_key, breakdown from match_xp where user_id=$1 order by match_key", [t]);
    expect(m.rows).toEqual([
      { match_key: "k-a", breakdown: {} },
      { match_key: "k-dup", breakdown: { t: 1 } },
    ]);
    for (const tbl of ["player_progress", "fighter_progress", "match_xp", "daily_goals"]) {
      expect((await q(`select count(*)::int n from ${tbl} where user_id=$1`, [g])).rows[0].n).toBe(0);
    }
    expect((await q("select count(*)::int n from daily_goals where user_id=$1", [t])).rows[0].n).toBe(3);

    expect((await merge(g, t)).rows[0]!.r).toBe("already");
    expect((await q("select total_xp from player_progress where user_id=$1", [t])).rows[0].total_xp).toBe(500);
  });

  it("creates the target row without copying guest daily state", async () => {
    const g = await createUser(db);
    const t = await createUser(db);
    await q("insert into player_progress (user_id,total_xp,daily_date,daily_first_win_used) values ($1,120,current_date,true)", [g]);
    await merge(g, t);
    const p = await q("select total_xp, daily_date, daily_first_win_used from player_progress where user_id=$1", [t]);
    expect(p.rows).toEqual([{ total_xp: 120, daily_date: null, daily_first_win_used: false }]);
  });
});
