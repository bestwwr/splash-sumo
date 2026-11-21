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

// A write without privilege either throws or matches no rows; both leave data untouched.
async function noEffect(run: () => Promise<{ affectedRows?: number }>) {
  try {
    expect((await run()).affectedRows).toBe(0);
  } catch (e) {
    expect(String(e)).toMatch(/permission denied|row-level security/);
  }
}

const ids = (r: { rows: { user_id?: string }[] }) => [...new Set(r.rows.map((x) => x.user_id))];

describe("accounts schema", () => {
  it("new user gets the three starter fighters and a zeroed stats row", async () => {
    const inv = await asService(db, (d) => d.query<{ item_id: string; source: string }>("select item_id, source from inventory where user_id=$1", [a]));
    expect(inv.rows.map((r) => r.item_id).sort()).toEqual(["fighter.elephant", "fighter.monkey", "fighter.turtle"]);
    expect(inv.rows.every((r) => r.source === "starter")).toBe(true);
    const st = await asService(db, (d) => d.query<{ matches: number }>("select matches from player_stats where user_id=$1", [a]));
    expect(st.rows[0]!.matches).toBe(0);
  });

  it("a player reads only their own rows", async () => {
    const inv = await asUser(db, a, (d) => d.query<{ user_id: string }>("select user_id from inventory"));
    const st = await asUser(db, a, (d) => d.query<{ user_id: string }>("select user_id from player_stats"));
    expect(ids(inv)).toEqual([a]);
    expect(ids(st)).toEqual([a]);
  });

  it("a player cannot give themselves items", async () => {
    await expect(
      asUser(db, a, (d) => d.query("insert into inventory (user_id,item_id,source) values ($1,'skin.x','reward')", [a])),
    ).rejects.toThrow();
    await noEffect(() => asUser(db, a, (d) => d.query("update inventory set item_id='skin.x' where user_id=$1", [a])));
    const inv = await asService(db, (d) => d.query("select 1 from inventory where user_id=$1 and item_id='skin.x'", [a]));
    expect(inv.rows).toHaveLength(0);
  });

  it("a player cannot write stats or history", async () => {
    await expect(asUser(db, a, (d) => d.query("insert into player_stats (user_id) values ($1)", [a]))).rejects.toThrow();
    await noEffect(() => asUser(db, a, (d) => d.query("update player_stats set matches=99 where user_id=$1", [a])));
    await expect(
      asUser(db, a, (d) =>
        d.query("insert into match_history (user_id,mode,fighter,place,players,cause,shoves_dealt,duration_ms) values ($1,'solo','elephant',1,4,'survived',0,1000)", [a]),
      ),
    ).rejects.toThrow();
    await expect(asUser(db, a, (d) => d.query("insert into recorded_matches (user_id,match_key) values ($1,'k')", [a]))).rejects.toThrow();
    const st = await asService(db, (d) => d.query<{ matches: number }>("select matches from player_stats where user_id=$1", [a]));
    expect(st.rows[0]!.matches).toBe(0);
  });

  it("a player can create and edit only their own profile", async () => {
    await asUser(db, a, (d) =>
      d.query(
        "insert into profiles (user_id,nickname,equipped_fighter,difficulty,arena) values ($1,'Sumo','elephant','easy','a') on conflict (user_id) do update set nickname=excluded.nickname",
        [a],
      ),
    );
    await asService(db, (d) => d.query("insert into profiles (user_id,nickname,equipped_fighter) values ($1,'Bee','monkey')", [b]));
    const r = await asUser(db, a, (d) => d.query("update profiles set nickname='Hax' where user_id=$1", [b]));
    expect(r.affectedRows).toBe(0);
    const n = await asService(db, (d) => d.query<{ nickname: string }>("select nickname from profiles where user_id=$1", [b]));
    expect(n.rows[0]!.nickname).toBe("Bee");
    await expect(
      asUser(db, a, (d) => d.query("insert into profiles (user_id,nickname,equipped_fighter) values ($1,'Hax','monkey')", [b])),
    ).rejects.toThrow();
  });

  it("equipping an unowned item is rejected", async () => {
    await asService(db, (d) => d.query("delete from inventory where user_id=$1 and item_id='fighter.turtle'", [a]));
    await expect(
      asUser(db, a, (d) => d.query("insert into profiles (user_id,nickname,equipped_fighter) values ($1,'Sumo','turtle')", [a])),
    ).rejects.toThrow(/ITEM_NOT_OWNED/);
    await asUser(db, a, (d) => d.query("insert into profiles (user_id,nickname,equipped_fighter) values ($1,'Sumo','elephant')", [a]));
    await expect(
      asUser(db, a, (d) => d.query("update profiles set equipped_fighter='turtle' where user_id=$1", [a])),
    ).rejects.toThrow(/ITEM_NOT_OWNED/);
    await expect(
      asUser(db, a, (d) => d.query(`update profiles set equipped_skins='{"elephant":"skin.nope"}' where user_id=$1`, [a])),
    ).rejects.toThrow(/ITEM_NOT_OWNED/);
  });

  it("deleting the auth user removes all their data", async () => {
    await asService(db, async (d) => {
      await d.query("insert into profiles (user_id,nickname,equipped_fighter) values ($1,'Sumo','elephant')", [a]);
      await d.query("insert into match_history (user_id,mode,fighter,place,players,cause,shoves_dealt,duration_ms) values ($1,'solo','elephant',1,4,'survived',0,1000)", [a]);
      await d.query("insert into recorded_matches (user_id,match_key) values ($1,'k')", [a]);
      await d.query("insert into merged_users (guest_id,target_id) values (gen_random_uuid(),$1)", [a]);
    });
    await db.query("delete from auth.users where id=$1", [a]);
    for (const [t, col] of [["profiles","user_id"],["inventory","user_id"],["player_stats","user_id"],["match_history","user_id"],["recorded_matches","user_id"],["merged_users","target_id"]] as const) {
      const r = await db.query<{ n: number }>(`select count(*)::int as n from ${t} where ${col}=$1`, [a]);
      expect(r.rows[0]!.n, t).toBe(0);
    }
  });
});
