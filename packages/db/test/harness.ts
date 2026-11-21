import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type Db = PGlite;

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "../../../supabase/migrations");

export async function createDb(): Promise<Db> {
  const db = new PGlite();
  await db.exec(readFileSync(join(here, "authStub.sql"), "utf8"));
  const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) await db.exec(readFileSync(join(migrationsDir, f), "utf8"));
  return db;
}

export async function createUser(db: Db, opts: { anonymous?: boolean } = {}): Promise<string> {
  const r = await db.query<{ id: string }>(
    "insert into auth.users (is_anonymous) values ($1) returning id",
    [opts.anonymous ?? true],
  );
  return r.rows[0]!.id;
}

async function withRole<T>(db: Db, role: string, sub: string | null, fn: (db: Db) => Promise<T>): Promise<T> {
  await db.exec(`set role ${role}`);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [sub ?? ""]);
  try {
    return await fn(db);
  } finally {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claim.sub', '', false)");
  }
}

export const asUser = <T>(db: Db, id: string, fn: (db: Db) => Promise<T>) =>
  withRole(db, "authenticated", id, fn);

export const asService = <T>(db: Db, fn: (db: Db) => Promise<T>) =>
  withRole(db, "service_role", null, fn);
