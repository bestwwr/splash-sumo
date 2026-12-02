# XP, player level, hero level and daily goals: design

Status: **draft for PO approval** · 2026-11-30 · Project **a** of the progression track (b = fighter/skin unlocks,
c = alternate skills + trade-off mods). Builds on accounts v2
(`2026-11-19-accounts-and-stats-design.md`, branch `feat/accounts-v2`) and ships after it.

## 1. Intent

The PO wants players to **come back and play regularly**. Every match should visibly move something forward, and
there should be a reason to open the game **every day**, not just to play longer. Players should see the level and XP
of their account and of each fighter ("hero"), so they know how much they've played each one.

The whole progression track keeps **matches fair**: progress gives variety and goals, never raw power (PO decision).
Because XP never makes anyone stronger, faking XP only fools yourself, so solo matches count without anti-cheat.

**Success:** a new player finishes their first match and sees XP fill two bars (player + that fighter). On day two
the Home screen shows three fresh daily goals and the "first win ×2" badge, and they play to clear them.

## 2. Goals / non-goals / anti-goals

**Goals (this project)**
- XP from every match, solo and online, for guests and logged-in players alike.
- A **player level** (whole account) and a **hero level** per fighter, both from XP.
- **First win of the day: double XP.**
- **3 daily goals** per player per day, each worth bonus XP.
- Show it: XP breakdown + filling bars on the results screen, player level on Home, hero level + bar on each
  inventory fighter card, a daily-goals panel.

**Non-goals (later projects)**
- Anything a level *unlocks*: fighters, skins, titles (project b). Credits, alternate skills, trade-off mods
  (project c). Levels in this project are a number and a bar; nothing is gated by them.
- Leaderboards, comparing levels with friends, showing other players' levels in a match.
- XP boosts, purchases, battle pass, streak rewards beyond the daily first win.

**Anti-goals (failure even if it works)**
- Losing or double-counting XP: on retries, merges, a reconnect, or a failed network call.
- New players feeling stuck: losing must still give real XP.
- Easy bots as the fastest way to level.
- XP or levels affecting gameplay in any way.
- A client able to set its own XP or level directly (it may report a solo result; the server applies the rules).

## 3. Constraints

- Everything is stored and computed server-side in the accounts v2 Supabase schema; RLS on every new table, writes
  only by `security definer` functions or the Worker's service key, exactly like stats.
- All XP goes through the existing single path: `apply_match_result` (called by `record_solo_match` and
  `record_online_match`). Its idempotency (`recorded_matches`) already protects against double counting.
- XP rules live once, in `packages/shared`, so the client can preview XP instantly and the tests pin the numbers;
  the SQL implementation must match them (a shared test table of cases checks both).
- Guest merge (`merge_guest_into`) must merge progression the same way it merges stats.
- US-first; the "day" for daily features is the **player's local day**.
- Mobile-first UI, matching existing screens.

## 4. Approaches considered

1. **Build on accounts (picked by the PO).** Progression lives in Supabase beside stats; server applies rules.
   Safe across devices, no self-granted progress. Cost: waits for the Supabase setup (accounts Task 12).
2. Device-only first, migrate later. Fastest, but progress is lost when browser data is cleared, it contradicts the
   accounts rule that only the server grants, and the migration is extra risk.
3. Show XP on device now, keep unlocks for accounts. Earlier visible progress, but half of it gets built twice.

## 5. Design

### 5.1 XP per match (shared rule, starting numbers — tuning expected)
`matchXp = round((base + placeBonus + shoveBonus) × modeMultiplier)`, then daily doubling and goal bonuses on top.

| Part | Value |
|---|---|
| base (finished a match) | 20 |
| place bonus 1st / 2nd / 3rd / 4th | +30 / +15 / +5 / 0 |
| per shove dealt | +10, max 5 per match counted |
| mode multiplier | solo Easy ×0.5, Medium ×1, Hard ×1.25, online with **2+ humans** ×1.5 |
| draw | everyone tied gets the 2nd-place bonus *(builder's call, revisit)* |

- **What counts as online** (*PO asked for Claude's recommendation; chosen to block farming*): an online room can be
  started alone and filled with bots at any difficulty. A match counts as online (×1.5, and for "online" goals)
  only if **2 or more humans** were in it at the start. A room with one human and bots counts as **solo at the
  room's bot difficulty**. So `record_online_match` rows carry `humans` (count at start) and the room's bot
  `difficulty`, and `apply_match_result`'s check that online rows have no difficulty is relaxed accordingly.
- **First win of the day:** the *first* match with place 1 (not a draw) in the player's local day has its `matchXp`
  doubled. Goal bonuses are not doubled.
- Same XP goes to the **player** and to the **fighter played**.
- **Disconnecting mid-match** (*Claude's call*): today a dropped player's fighter is taken over by a bot and stats
  credit them with the bot's result. For XP that would reward going AFK, so a player not connected at the end gets
  **base XP only**: no place bonus, no shoves, no first-win doubling, no goal progress. Online stat rows gain a
  `connected_at_end` flag. Stats keep their current rule, so stats and XP can differ for those matches.

### 5.2 Levels
- Store **total XP** (player, and per fighter); the level is *derived* from it. This makes merges a simple addition.
- XP to go from level L to L+1: `100 + 50 × (L − 1)` (100, 150, 200 …). Roughly 2–3 matches for level 2 and ~15–20
  matches for level 5 on Medium. No cap on player level; hero level cap 30 for now.
- A level-up in this project is a celebration only ("Level 4!"); rewards arrive with project b.

### 5.3 Daily goals
- Each day the player gets **3 goals** drawn from a template pool, chosen **deterministically** from
  (user ID, local date) so nothing has to be generated ahead. At most one goal per day names a fighter, and it picks
  a fighter the player has played least (encourages trying others).
- Starter pool (builder may add more of the same kinds):
  - Play N matches (N 3–5) · Finish top 2 N times · Win N matches · Shove N players · Survive to the end N times
  - Any of the above "with <fighter>" · Play N online matches (2+ humans, as §5.1)
- Rewards: easy goal +40 XP, medium +70, hard +100 (to the player; if the goal names a fighter, also to that
  fighter). Progress updates in `apply_match_result`; completion is granted once.
- Goals reset at the player's local midnight. Unfinished goals expire.

### 5.4 The player's "day"
- The client sends its local date (`YYYY-MM-DD`) with each solo result; for online, with `join`. The server accepts
  it if within ±14 h of the UTC date, else uses the UTC date. Changing the phone clock can at most shift the day by
  a few hours, and since XP gives no power that's acceptable.

### 5.5 Data model (new, Supabase)
- `player_progress` (1 row per user): `total_xp`, `daily_date`, `daily_first_win_used` (bool), `updated_at`.
- `fighter_progress` (`user_id`, `fighter`): `total_xp`, `matches`. PK (`user_id`, `fighter`).
- `daily_goals` (`user_id`, `date`, `slot` 0–2): `template`, `target`, `progress`, `completed_at`, `xp`.
  Rows created lazily on the first match (or read) of that day. Old days pruned after 7 days.
- `match_history` gains `xp_gained` (jsonb breakdown) so the results screen and history can show it.
- RLS: owners can read; only the existing functions write.
- **Merge:** total XPs added (player and per fighter), `daily_*` and today's goals keep the target's.
- **Delete account:** new tables deleted with the rest.

### 5.6 Where it is shown
- **Results screen:** XP breakdown lines (Played +20, 2nd place +15, Shoves ×2 +20, Medium ×1, First win ×2 …), then
  the player bar and the fighter bar fill; "Level up!" moment if crossed; daily goal ticks if any progressed. The
  client shows its own preview from the shared rule at once, then corrects to the server's answer when it returns.
- **Home:** player level badge on the name chip; a **Daily goals** button with "2/3" progress and a "×2" badge while
  the first win of the day is still available.
- **Daily goals panel:** the 3 goals with progress bars, rewards, and time until reset.
- **Inventory fighter cards:** "Lv 7" and an XP bar under the Power / Agility / Endurance bars.
- **Profile screen** (accounts v2): player level and per-fighter levels next to per-fighter wins.
- **Approved mockups (PO, 2026-12-01):** https://claude.ai/artifact/27FmBfCPV3hLC2tJYFj7xP — Results: XP card beside the
  results list (headline total incl. goal XP, breakdown lines, player + fighter bars, "Level up! Lv N" inline, small
  saved/saving/offline line); Home: "Lv N" pill in the Profile chip, fighter "Lv N" in the name chip, "Daily goals x/3"
  button with a "First win ×2" pill; Daily goals screen (back button, reset timer, ×2 banner, 3 goal rows with bars,
  done rows green); Inventory: "Lv N" + thin bar on each card, "XP to Lv N+1" bar in the detail panel; Profile: level
  pill, player XP bar, per-fighter "Lv N · W wins" chips.

### 5.7 Offline / failures
*Claude's call, required by the anti-goal "never lose XP on a failed network call".* Accounts v2 sends a solo
result once and drops it on any error (or never sends it if the session isn't ready). This project adds:
- A **persistent local queue** of unsent solo results (device storage, `splashsumo.*` key, max ~50, oldest dropped
  first). It's retried when the session becomes ready, on next launch, and after each new match.
- `record_solo_match` returns the stored XP breakdown even when the `match_key` was already recorded, so a retry
  whose first reply was lost still gets its answer. The breakdown is kept in a small `match_xp` table keyed by
  `match_key` (not in `match_history`, which keeps only 20 rows), pruned after 30 days.
- Results screen: shows the shared-rule preview marked "saving…" until the server answers; if it can't save now,
  "Your XP will be saved when you're back online." A queued result confirmed later shows a small toast on Home
  ("+85 XP saved"). If the server and preview disagree, the server wins silently.

## 6. Testing
- Shared rule: table of cases (places, shoves, cap, each multiplier, draw, first-win doubling) used by both the TS
  unit tests and the DB function tests.
- DB: XP applied once per `match_key`; first win only once per day; goal progress and completion once; merge adds
  XP; RLS denies client writes.
- Level curve: boundaries (99 / 100 / 250 XP).
- Client: results breakdown and bars from a given server reply; Home badge; inventory card level.
- Manual on staging: guest plays → XP; next day → new goals; log in on laptop → same levels.

## 7. Left to the builder
Exact SQL layout (columns vs jsonb), goal template encoding, animation details, pruning job, copy wording within the
tone of existing screens.

## 8. Open
- Final XP numbers after playtesting (start with §5.1).
