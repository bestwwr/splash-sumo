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
