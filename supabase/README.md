# Supabase

Database schema, security rules and server-side functions for accounts, inventory and stats.

| Project | Ref | Used by |
|---|---|---|
| `Splash Sumo Staging` (West US, Oregon) | `hvkyaputrmagapcxnpqc` | staging Worker + `pnpm deploy:staging` |
| `Splash Sumo` | `bdlqybmywrtndphgvzxy` | prod Worker + GitHub Pages |

## Applying migrations

Migrations in `migrations/` run in file-name order. **Staging first; prod only with the maintainer's OK.**

```bash
npx supabase login                                   # once, in your own terminal (opens the browser)
npx supabase link --project-ref hvkyaputrmagapcxnpqc # staging
npx supabase db push --dry-run                       # shows which migrations would run
npx supabase db push
```

`link` stores its state in `supabase/.temp/` (git-ignored). Re-link before pushing to a different project.

**Deploy order: migrations → Worker → client.** New SQL stays compatible with the previous Worker (e.g.
`record_online_match` defaults rows without `humans` / `difficulty` / `connected_at_end` / `local_date`), and the
Worker must be live before a client that depends on it. Never deploy a Worker or client ahead of its migrations.

## Tests

`pnpm --filter @splash-sumo/db test` runs every migration on an in-memory Postgres (PGlite) with a small stub of
Supabase's `auth` schema (`packages/db/test/authStub.sql`), then tests RLS and the functions. No Supabase needed.

## Project settings these migrations rely on

- Authentication: **anonymous sign-ins ON**, **manual linking ON**, Google provider enabled.
- JWT signing keys: **asymmetric (ECC P-256)** current key, so the Worker verifies tokens through JWKS. If the Worker
  still uses a legacy `service_role` key (staging), keep the previous HS256 key **un-revoked** until it is switched to
  an `sb_secret_` key.
- URL configuration: redirect URLs for `http://localhost:5173`, the staging Worker URL, and the prod Pages URL.
- Data API ON; "grant API access / enable RLS on new tables automatically" OFF (migrations grant and enable RLS
  themselves, matching the tests).

## Keys

New Supabase projects only have publishable (`sb_publishable_…`) and secret (`sb_secret_…`) keys. The variable names
below keep their old names: the publishable key goes in the `ANON_KEY` ones, the secret key in `SUPABASE_SERVICE_KEY`.

- Client (public, protected by RLS): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, from
  `packages/client/.env.staging.local` (git-ignored) for staging, repo variables
  `SUPABASE_URL` and `SUPABASE_ANON_KEY` for prod.
- Worker (secret): `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` via `wrangler secret put … --env staging`. Never in the
  client, chat or git.
