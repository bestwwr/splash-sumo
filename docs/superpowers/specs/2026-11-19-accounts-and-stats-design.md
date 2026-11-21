# Player accounts, guest mode, inventory and stats (Supabase): design

Status: **v2, draft for PO approval** · 2026-11-21 (v1 2026-11-19). Changes SPEC F1/privacy row "no accounts" to
"**no required** accounts" (D-ACC-1).

**What changed in v2 (PO decisions 2026-11-21):** US-first launch · login with **Google and Apple only** (no email,
no codes, no passwords) · **age check before login** · guest mode spelled out as a first-class way to play ·
**inventory is server-controlled** · in-game **account deletion** · merge combines items · privacy policy page ·
new workers.dev subdomain `best-ben-studio`.

## 1. Intent

Anyone can open a link and play immediately, with or without logging in. Every player, guest or not, has a profile,
an inventory and stats that the platform remembers. Logging in only adds a way to keep that account on any device,
and a guest can do it at any time later without losing anything.

**Success:** a US player plays a few matches as a guest on their phone, earns stats, later taps "Save my progress",
signs in with Apple, and the next day opens the game on a laptop with the same Apple ID and sees the same nickname,
fighter, items and stats. No screen ever stands between the link and the first match.

## 2. Goals / non-goals / anti-goals

**Goals**
- **Guest mode:** every visitor silently gets a real account (Supabase anonymous user) on first visit. Guests have a
  full profile, inventory, stats, solo and online play. Nothing in the game is login-only in this phase.
- **Optional login with Google or Apple** upgrades that same account ("binding"). Possible at any time later.
- **Binding to an existing login** (e.g. made on another phone) merges the guest into it: stats added, items combined.
- **Age check** before any login; under-13 players keep playing as guests.
- Inventory, profile and stats stored server-side; inventory only changeable by the server.
- In-game account deletion.
- Separate Supabase projects for test (staging) and prod, in a **US region**.

**Non-goals (later)**
- Email, password, phone or LINE login. (Can be added if US players ask.)
- Purchases / a shop. The inventory model is ready for them, but buying is a later phase.
- Leaderboards, public profiles, friends lists, other players' stats.
- "Made for Kids" app-store category and verifiable parental consent.
- Anti-cheat for solo stats (personal only). Analytics.

**Anti-goals** (failure even if it "works")
- Any login wall, pop-up or age question before playing. The age check appears only after the player taps Log in.
- The game breaks or blocks when Supabase is down, slow or paused. Play always works; saving is best-effort.
- Losing a player's progress or items when binding, merging or logging out.
- A client able to give itself items or write online stats or anyone else's data. The service key never in a browser.
- Collecting personal data beyond what login needs. No birth dates stored (§5.4), no real names, no contacts.

## 3. Constraints

- Supabase free plan: 2 projects (exactly test + prod), 50,000 monthly active users (anonymous users count), 500 MB
  database. Free projects pause after ~7 days of inactivity, so prod needs a keep-alive (§5.9). Verify limits at setup.
- **Google login** needs an OAuth client and consent screen in Google Cloud Console (free), created by the PO with
  step-by-step guidance. The consent screen needs a privacy policy URL (§5.8).
- **Apple login** needs a paid Apple Developer account ($99/yr; it's also needed for the iPhone app), a Services ID,
  a Sign in with Apple key and the return URL registered, created by the PO with guidance. Until it exists, the game
  ships with Google only and the Apple button stays hidden (feature flag).
- The PO creates every account and project; Claude never signs up or handles passwords. Keys go into env vars /
  Wrangler secrets that the PO pastes or approves.
- `packages/shared` stays pure (no network, no Supabase SDK). All tuning numbers in `config.ts`.
- Client stays static (GitHub Pages / Cloudflare assets). The Supabase **anon key** may be in the bundle; the
  **service-role key** only in Cloudflare Worker secrets.
- `@supabase/supabase-js` is lazy-loaded after the loading screen is up, so it never delays it.

## 4. Approaches

- **A. Automatic Supabase guest account for everyone; Google/Apple login is linked onto it. (Picked, v1 and v2.)**
- B. Guests stay device-only; Supabase only after login. Dropped: the PO wants guests recognized too, and it makes
  binding a data migration instead of a link.
- C. Own auth on Cloudflare (D1 + custom OAuth). Dropped: costly and risky; the PO asked for Supabase.
- **Login methods (v2):** Google + Apple only. Email was dropped by the PO: a 6-digit code was unwanted, a magic link
  often opens in a different browser on phones (breaking the bind/merge), and passwords add the most friction and the
  most work. Google + Apple cover nearly all US phones with one tap each.

## 5. Design

### 5.1 Guest mode (no login)
- On boot the client restores a saved Supabase session; if there is none, it calls anonymous sign-in in the background.
  The loading screen and Home never wait on it.
- **The player ID is the Supabase user ID** for guests and logged-in players alike.
- Guests get everything: profile, starter inventory, stats, match history, online play.
- Limits, stated honestly on the Profile screen: "You're playing as a guest. Your progress lives on this device. Log in
  to keep it if you change or reset your phone."
- **Nudge:** after a guest's 3rd recorded match, the results screen shows one dismissible line, "Log in to keep your
  progress on other devices." Shown at most once per device.
- If Supabase is unreachable the game runs from the device profile as today (no saving). It retries on the next boot.
- **Device profile upload rule:** if the user has **no `profiles` row yet** (first boot after this ships, or a new
  user), the device profile (`splashsumo.profile.v1`) is uploaded as theirs, so nobody loses their nickname or
  fighter. Otherwise the server copy wins (§5.6).

### 5.2 Data model (Postgres in Supabase)
- `profiles` (1 row per user): `user_id` (PK → auth.users), `nickname`, `equipped_fighter`, `equipped_skins` (jsonb),
  `difficulty`, `arena`, `updated_at`. **Player-editable**, but a trigger rejects equipping an item the user doesn't
  own.
- `inventory` (1 row per owned item): `user_id`, `item_id` (catalog ID, e.g. `fighter.monkey`), `source`
  (`starter` | `reward` | `purchase` | `merge`), `acquired_at`; PK (`user_id`, `item_id`). **Readable by its owner,
  writable only by server-side functions** (rewards, future verified purchases, merge). Starter items (the three
  default fighters, `defaultOwned` in the catalog) are granted when the user is created.
- `player_stats` (1 row per user): `matches`, `wins`, solo/online splits, wins per difficulty, per-fighter matches and
  wins (columns or jsonb, builder's call), `shoves_dealt`, `times_shoved`, `best_place`, `current_streak`,
  `best_streak`, `updated_at`.
- `match_history`: `id`, `user_id`, `played_at`, `mode` (`solo`|`online`), `difficulty` (solo only), `fighter`,
  `place`, `players`, `cause`, `shoves_dealt`, `duration_ms`. Latest 20 per user kept.
- `recorded_matches(user_id, match_key)` unique, for idempotent writes. `merged_users(guest_id → target_id)` aliases.
- **Row Level Security on every table.** Stats, history and inventory are written only by:
  - `record_solo_match(...)` (security definer), callable by a signed-in user for their own ID, inputs validated
    (place 1–4, known fighter and difficulty, sane duration);
  - the Worker with the service key, for online matches, merges and deletion.
- Stat definitions as v1: a win = place 1 and not a draw; "shoves dealt" = eliminations you caused with cause `SHOVE`;
  "times shoved" = you were eliminated by `SHOVE`; the streak counts consecutive wins across modes.

### 5.3 Who writes stats
- **Solo:** the results screen calls `record_solo_match` once (idempotency key = match seed + start time).
- **Online:** at RESULTS the `MatchRoom` DO calls service-only `record_online_match(match_key, rows[])` once, one row
  per human with a verified user ID. Retries are safe through `recorded_matches`. The match never waits on it.
- `join` gains an optional `accessToken` (the Supabase JWT); bump `PROTOCOL_VERSION`. The Worker verifies the JWT
  signature against the project's JWKS (cached), `exp` and audience, once at join and on reconnect. Never trust a
  user ID without a valid token.
- A write for a merged-away guest is credited to the target via `merged_users`.

### 5.4 Age check (before any login)
- Shown only after the player taps **Log in**, once per device, before the Google/Apple buttons appear.
- Neutral wording and input: "What year were you born?" with a year picker that starts empty (no adult year
  pre-selected) and no hint of a "right" answer.
- **13 or older:** continue to the login buttons. The device remembers only "passed" (no year, no date).
- **Under 13:** "You'll need a parent to help you log in. You can keep playing as a guest!" and back to the game. The
  device remembers "under 13" for 30 days, so a different year can't be retried straight away (common practice). The
  account stays a guest; no personal data is collected.
- Nothing about age is stored on the server. *Not legal advice: the PO should have the wording and approach checked
  before a wide US launch.*

### 5.5 Binding a login to a guest
- **Profile screen** (new, from the Home name chip): nickname and fighter, stats summary, per-fighter wins, recent
  matches, account state (Guest / signed in with Google or Apple), Log in buttons (after the age check), Log out,
  Delete account, privacy note. As the approved mockup, with the email buttons replaced by
  "Continue with Google" / "Continue with Apple".
- **New login (identity not used before):** Supabase `linkIdentity` for Google/Apple on the current guest user (manual
  linking enabled in the project). Same user ID, so nothing moves.
- **Login already belongs to an account:** linking fails with "identity already exists". Then:
  1. Before leaving the page for the provider, the client saves the guest's session (refresh token) in local storage
     under `splashsumo.pendingMerge`, since the OAuth redirect leaves the game.
  2. It signs in to the existing account with `signInWithOAuth`.
  3. On return, it calls Worker `POST /account/merge` with the guest's token and the new account's token. The Worker
     verifies both and runs `merge_guest_into(guest, target)` in one transaction:
     stats added (`best_*` = max, streak = target's), history = newest 20 of both, **inventory = union of both**
     (`source = merge`), profile = target's (PO decision, v1), `recorded_matches` keys moved, `merged_users` row
     written, guest data and auth user deleted. Idempotent if repeated.
  4. `pendingMerge` is cleared on success. If the merge fails it is kept and retried on the next boot for 7 days.
     After that the guest's progress is dropped (rare; logged).
- **Redirect URLs:** prod Pages URL, staging `https://splash-sumo-staging.best-ben-studio.workers.dev`, localhost.
  Return to Home with the Profile screen open.

### 5.6 Profile and inventory sync
- Profile edits save to the device immediately, then push to `profiles` debounced (~1 s). On boot/login the server
  profile and inventory are loaded and replace the device copy. Last write wins; no conflict UI.
- Loading never blocks Home: show the device copy first, swap in the server copy quietly.
- The client checks ownership through the server inventory (a device-cached copy is used offline).

### 5.7 Log out and delete account
- **Log out:** signs out, clears that account's data from this device (shared devices), then starts a fresh guest
  with a default profile. A logged-out guest's old progress is not restored.
- **Delete account** (Profile screen, required by both app stores): a confirm step ("This permanently deletes your
  profile, items and stats. This can't be undone."), then Worker `POST /account/delete` verifies the token, deletes all
  the user's rows and the auth user, and for Apple users **revokes the Apple token** (Apple requires this). The device
  then starts a fresh guest. Guests can delete too.

### 5.8 Privacy policy
- A short static page in the client (`/privacy`) covering: what is stored (random ID, nickname, game data; and for
  logged-in players the Google/Apple identity and the email it shares), why, Supabase and Cloudflare as processors,
  deletion in-game, contact. Linked from the Profile screen and used for the Google consent screen and app stores.
  The PO provides the contact address. *Not legal advice; the PO reviews the final text.*

### 5.9 Environments and operations
- Two Supabase projects, **US region**: `splash-sumo-staging` and `splash-sumo`. Schema in versioned SQL migrations in
  the repo (`supabase/migrations/`), applied to staging first, then to prod with PO OK.
- Client env per environment: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_APPLE_LOGIN` (on/off). Prod via
  Pages repo variables like `SERVER_URL`. Worker secrets `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, plus Apple's
  key/Team ID/Services ID for token revocation, set with `wrangler secret put` by the PO or approved per command.
- `/account/merge` and `/account/delete` live on the existing Worker and use its CORS allow-list.
- Keep-alive: a daily Worker cron does a trivial query on the prod project. Staging may pause.
- No Supabase env (local dev) means accounts are off and the game behaves like today.

## 6. Testing
- SQL: RLS denies other users' rows; a player cannot insert into `inventory` or equip an unowned item;
  `record_solo_match` validates and updates; `merge_guest_into` sums, keeps max, unions inventory and is idempotent.
  Against local Supabase (CLI) or staging.
- Worker: JWT checks (valid / expired / wrong signature / wrong project); one stats write per verified human, none for
  bots; merge and delete reject invalid or mismatched tokens; delete removes every row.
- Client: no session → guest sign-in; Supabase down → game playable with no errors; device profile upload; debounced
  push; solo result recorded once on retry; nudge once; age check (13+ continues, under 13 stays guest and is
  remembered, nothing sent to the server); `pendingMerge` survives the redirect and is retried.
- Manual on staging: guest on phone → Google login → laptop → same data; merge case (guest with items and stats logs in
  to an existing account → counts add up, items combined); delete account; Apple flow once the Apple account exists.

## 7. Left to the builder
supabase-js version (pin current stable), stats column layout, JWT verification library vs WebCrypto, history trim
mechanism, Profile and age-check styling (match existing screens), lazy-loading of the auth module, migration tooling.

## 8. Open (not blocking the build)
- Apple Developer account timing (Apple login hidden until it exists).
- Contact address for the privacy policy.
- Whether results show stats ("Win #12!").
