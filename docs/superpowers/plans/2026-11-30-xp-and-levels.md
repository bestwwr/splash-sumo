# XP, Levels and Daily Goals Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every solo and online match earns XP for the player and the fighter played, with first-win-of-the-day ×2 and 3 daily goals, stored server-side and shown on results, Home, inventory and Profile.

**Architecture:** XP rules live once in `packages/shared` (TS) and are mirrored by one SQL function; a shared JSON case table tests both. All XP is applied inside the existing `apply_match_result` path (idempotent via `recorded_matches`). The client previews XP from the shared rule, queues unsent solo results on the device, and shows the server's answer.

**Tech Stack:** TypeScript, Vitest, Supabase Postgres (tests on PGlite via `packages/db/test/harness.ts`), Cloudflare Worker + Durable Object (`packages/server`), three.js client (`packages/client`).

**Spec:** `docs/superpowers/specs/2026-11-30-xp-and-levels-design.md` (builds on `2026-11-19-accounts-and-stats-design.md`). Branch: work on top of `feat/accounts-v2` (not yet merged to main).

## Global Constraints

- XP per match: base 20; place bonus 1st/2nd/3rd/4th = 30/15/5/0; +10 per shove dealt (stats already cap shoves at 3 per match); draw → everyone gets the 2nd-place bonus.
- Mode multiplier: solo Easy ×0.5, Medium ×1, Hard ×1.25; **online ×1.5 only if ≥ 2 humans at start**, otherwise the room's bot difficulty multiplier. `matchXp = round((base + place + shoves) × multiplier)`.
- First win of the player's local day (place 1, not a draw, counts as connected) doubles that match's `matchXp`; goal bonuses never doubled.
- Not connected at end (online): base XP × multiplier only; no place, shoves, first win, or goal progress. Stats unchanged.
- XP for level L → L+1 = `100 + 50 × (L − 1)`. Store totals; derive level. Player level uncapped; hero level cap 30.
- Goals: 3 per player per local day; tiers easy 40 / medium 70 / hard 100 XP to the player (and to the named fighter, if any); reset at local midnight.
- Local date: client sends `YYYY-MM-DD`; server accepts it if within ±14 h of UTC "today", else uses UTC date.
- Storage keys use the `splashsumo.` prefix. RLS on every new table: owner select only; writes only via `security definer` functions or service role.
- New tables reference `auth.users (id) on delete cascade` so account deletion removes them.
- No gameplay code reads XP or levels.

## Review Focus

1. **A retry after a lost reply** (solo queue resends an already-recorded `match_key`) → returns the original breakdown, applies nothing twice. Test in Task 3.
2. **Two matches finishing on the same day out of order** (queued yesterday's result arrives today) → first-win and goals apply to the match's own `local_date`, not today's; a past-day result never resets today's `daily_first_win_used`. Test in Task 3.
3. **Bot-only online room on Easy** → ×0.5, not ×1.5; does not count for "online" goals. Test in Tasks 3 and 4.
4. **Guest merged after both earned XP today** → totals add; target keeps its daily state and goals; guest's progress rows are removed. Test in Task 5.
5. **Device storage unavailable or full** (private mode) → the game still records directly; the queue silently does nothing. Test in Task 8.

---

### Task 1: Shared XP rules

**Files:**
- Create: `packages/shared/src/xp.ts`
- Create: `packages/shared/test/xpCases.json`
- Create: `packages/shared/test/xp.test.ts`
- Modify: `packages/shared/src/index.ts` (export `./xp`)

**Interfaces:**
- Produces:
  - `type XpMode = "solo" | "online"`
  - `interface XpInput { mode: XpMode; difficulty: BotDifficulty; humans: number; place: number; draw: boolean; shovesDealt: number; connectedAtEnd: boolean; firstWinAvailable: boolean }`
  - `interface XpBreakdown { base: number; place: number; shoves: number; multiplier: number; firstWinDoubled: boolean; total: number }`
  - `computeMatchXp(i: XpInput): XpBreakdown`
  - `xpMultiplier(mode: XpMode, difficulty: BotDifficulty, humans: number): number`
  - `countsAsOnline(mode: XpMode, humans: number): boolean` (true iff online and humans ≥ 2)
  - `interface LevelInfo { level: number; intoLevel: number; toNext: number; capped: boolean }`
  - `levelFromXp(totalXp: number, cap?: number): LevelInfo` (`toNext` = XP needed for this level; `capped` true at cap, `intoLevel` then 0)
  - `HERO_LEVEL_CAP = 30`
  - `GOAL_TEMPLATES: readonly GoalTemplate[]` with `interface GoalTemplate { id: string; kind: "play" | "top2" | "win" | "shove" | "survive" | "online_play"; target: number; withFighter: boolean; xp: 40 | 70 | 100 }`
  - `goalLabel(t: { kind: GoalTemplate["kind"]; target: number }, fighterName?: string): string`

- [ ] **Step 1: Write `xpCases.json`** — array of `{ name, input: XpInput, expected: XpBreakdown }`. Must include at least: solo medium 1st 2 shoves → total 70; solo easy 1st → round(50×0.5)=25; solo hard 3rd 0 shoves → round(25×1.25)=31; online humans 2, 1st, 3 shoves, first win available → round(80×1.5)=120 ×2 = 240, `firstWinDoubled: true`; online humans 1 difficulty easy 1st → 25; draw place 1 → place bonus 15, no first-win doubling; not connected at end, place 1, 3 shoves, online humans 3 → base only round(20×1.5)=30, `firstWinDoubled: false`.
- [ ] **Step 2: Write `xp.test.ts`** — `it.each(cases)` asserts `computeMatchXp(input)` deep-equals `expected`; plus `levelFromXp`: 0 → {level 1, intoLevel 0, toNext 100}; 99 → level 1; 100 → level 2, intoLevel 0, toNext 150; 250 → level 3; with cap 30 at a huge total → `{ level: 30, capped: true }`; `countsAsOnline("online", 1) === false`; every `GOAL_TEMPLATES` id unique and `xp ∈ {40,70,100}`.
- [ ] **Step 3: Run** `pnpm --filter @splash-sumo/shared test` — expected FAIL (module missing).
- [ ] **Step 4: Implement `xp.ts`.** Templates (exact): `play_3` (play 3, 40), `play_5` (play 5, 70), `top2_3` (top2 3, 70), `win_1` (win 1, 40), `win_3` (win 3, 100), `shove_5` (shove 5, 70), `shove_10` (shove 10, 100), `survive_2` (survive 2, 70), `online_2` (online_play 2, 100), `with_play_3` (play 3 with fighter, 40), `with_win_1` (win 1 with fighter, 70). `goalLabel` copy (exact patterns, singular when target is 1): "Play 3 matches", "Finish top 2 in 3 matches", "Win 1 match", "Shove 5 players", "Survive to the end 2 times", "Play 2 online matches", "Play 3 matches with Ember Dash", "Win 1 match with Ember Dash".
- [ ] **Step 5: Run** the shared tests — expected PASS.
- [ ] **Step 6: Commit** `feat(shared): XP rules, levels and goal templates`.

### Task 2: Progression tables and SQL XP function

**Files:**
- Create: `supabase/migrations/20261130000100_progression.sql`
- Create: `packages/db/test/progression.test.ts`

**Interfaces:**
- Consumes: `xpCases.json` from Task 1 (read via relative path `../../shared/test/xpCases.json`).
- Produces (SQL):
  - tables `player_progress(user_id pk, total_xp int default 0, daily_date date, daily_first_win_used bool default false, updated_at)`, `fighter_progress(user_id, fighter, total_xp int default 0, matches int default 0, pk(user_id,fighter))`, `match_xp(user_id, match_key, breakdown jsonb, goal_xp int default 0, created_at default now(), pk(user_id, match_key))`, `goal_templates(id pk, kind, target, with_fighter, xp)` seeded with Task 1's templates, `daily_goals(user_id, date, slot 0..2, template_id, fighter null, target, progress default 0, completed_at, xp, pk(user_id,date,slot))`.
  - `match_history` gains `xp_gained jsonb`.
  - `xp_for_match(p_mode text, p_difficulty text, p_humans int, p_place int, p_draw bool, p_shoves int, p_connected bool, p_first_win_available bool) returns jsonb` — keys exactly as the TS `XpBreakdown` (camelCase: `base, place, shoves, multiplier, firstWinDoubled, total`) so the client parses it without mapping.
  - `resolve_local_date(p_local date) returns date` (±14 h rule).
  - RLS + `grant select` to `authenticated` on the progress tables, `goal_templates` readable by all API roles; no insert/update grants.

- [ ] **Step 1: Write tests:** each `xpCases.json` case → `select xp_for_match(...)` equals `expected`; `resolve_local_date(current_date + 3)` returns UTC date; `resolve_local_date(current_date)` returns it unchanged; as a user, `insert into player_progress` fails (RLS/grant); deleting the auth user removes their `player_progress` row.
- [ ] **Step 2: Run** `pnpm --filter @splash-sumo/db test progression` — FAIL.
- [ ] **Step 3: Write the migration.** `round()` in SQL must match JS `Math.round` for .5 (use `floor(x + 0.5)`).
- [ ] **Step 4: Run** — PASS, and the existing `schema.test.ts` / `functions.test.ts` still pass.
- [ ] **Step 5: Commit** `feat(db): progression tables and xp_for_match`.

### Task 3: Apply XP in the match path (+ first win, idempotent replies)

**Files:**
- Create: `supabase/migrations/20261130000200_progression_apply.sql`
- Modify: `packages/db/test/progression.test.ts`

**Interfaces:**
- Consumes: Task 2 tables/functions.
- Produces (SQL; `drop function` the old signatures, then recreate):
  - `apply_match_result(p_user, p_mode, p_fighter, p_difficulty, p_place, p_players, p_cause, p_shoves_dealt, p_duration_ms, p_draw, p_humans int, p_local_date date, p_connected bool, p_match_key text) returns jsonb` — existing stats behaviour kept; online rows now **require** a difficulty in easy/medium/hard; returns `{ breakdown, goalXp, goalsCompleted: [slot…] }` (goals filled by Task 4; return `goalXp 0, goalsCompleted []` here).
  - `record_solo_match(p_match_key, p_fighter, p_difficulty, p_place, p_players, p_cause, p_shoves_dealt, p_duration_ms, p_draw, p_local_date date) returns jsonb` → `{ recorded: bool, xp: <the stored match_xp result> }`; on a repeated key returns `recorded: false` **with the stored result**.
  - `record_online_match(p_match_key, p_rows jsonb)` — each row also carries `humans`, `difficulty`, `local_date`, `connected_at_end`.
- Behaviour: resolve the date; if `date > daily_date` reset `daily_date`/`daily_first_win_used`; first win available only if `date = daily_date and not daily_first_win_used`; a match whose date is **before** `daily_date` gets no first win and doesn't touch daily state. Add `total` to `player_progress.total_xp` and `fighter_progress` (+1 match). Store `match_xp` and `match_history.xp_gained`. `match_xp` rows older than 30 days deleted on insert for that user.

- [ ] **Step 1: Write tests:** solo medium win with 2 shoves → `player_progress.total_xp = 140` (70 × first win 2) and `fighter_progress` for that fighter 140 / 1 match; second identical win same date → +70; next date win → doubled again; same key twice → second call `recorded:false` and identical `xp`, totals unchanged; yesterday-dated result after today's first win → not doubled and `daily_date` stays today; online row humans 1 easy → breakdown multiplier 0.5; online row `connected_at_end:false` placed 1st → total 30 at humans 3, and the next connected win that day is still doubled; online row without difficulty → `BAD_INPUT`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run** all db tests — PASS (update existing `functions.test.ts` calls to the new signatures).
- [ ] **Step 5: Commit** `feat(db): apply XP in match recording`.

### Task 4: Daily goals

**Files:**
- Create: `supabase/migrations/20261130000300_daily_goals.sql`
- Modify: `packages/db/test/progression.test.ts`

**Interfaces:**
- Produces (SQL):
  - `ensure_daily_goals(p_user uuid, p_date date) returns void` — if no rows for that date: slot 0 = a `with_fighter` template for the user's least-played fighter (`fighter_progress.matches`, missing = 0; ties broken by `hashtext(user||date||fighter)`); slots 1–2 = two distinct non-fighter templates chosen by `hashtext(user::text || p_date::text || slot)`. Deterministic for (user, date). Deletes the user's goals older than 7 days.
  - `get_daily(p_local_date date) returns jsonb` (authenticated, own user) → `{ date, firstWinAvailable, goals: [{ slot, templateId, kind, fighter, target, progress, completedAt, xp }] }`; ensures goals exist.
  - `apply_match_result` (create or replace) also: when connected and the match's date equals `daily_date`, ensure goals, advance progress (`play` +1; `top2` if place ≤ 2; `win` if win; `shove` += shoves; `survive` if cause `survived`; `online_play` if `countsAsOnline`; fighter goals only when fighter matches), mark `completed_at` once at target, add goal XP to `player_progress` (and the goal's fighter), and return them in `goalXp`/`goalsCompleted`.

- [ ] **Step 1: Write tests:** `get_daily` twice same date → same 3 goals, slot 0 has a fighter; a user who played only elephant gets a non-elephant fighter goal; after 3 played matches a `play_3` goal completes exactly once and adds 40; `online_2` doesn't advance for a humans=1 online row; a disconnected row advances nothing; goals 8 days old are gone after `ensure_daily_goals`.
- [ ] **Step 2: Run** — FAIL. **Step 3:** Write the migration. **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(db): daily goals`.

### Task 5: Merge progression

**Files:**
- Create: `supabase/migrations/20261130000400_progression_merge.sql`
- Modify: `packages/db/test/progression.test.ts`

**Interfaces:**
- Produces: `merge_guest_into` (create or replace, same signature) additionally adds guest `player_progress.total_xp` and each `fighter_progress` (xp + matches) to the target, keeps the target's `daily_*` and goals, moves guest `match_xp` rows that don't collide, and deletes the guest's progress/goal rows.

- [ ] **Step 1: Test:** guest 300 XP (elephant 300), target 200 XP (monkey 200) both with today's first win used / unused → target 500, elephant 300, monkey 200, target daily state unchanged, guest rows gone; merging twice is a no-op (existing idempotency).
- [ ] **Step 2–4:** Run FAIL → write → PASS.
- [ ] **Step 5: Commit** `feat(db): merge XP on guest merge`.

### Task 6: Worker sends humans, difficulty, local date, connection

**Files:**
- Modify: `packages/shared/src/protocol.ts` (`join` gains optional `localDate: string` matching `/^\d{4}-\d{2}-\d{2}$/`; `PROTOCOL_VERSION = 3`)
- Modify: `packages/server/src/room.ts` (`Member.localDate`, `humansAtStart` captured at match start, `OnlineStatRow` gains `humans: number; difficulty: BotDifficulty; local_date: string | null; connected_at_end: boolean`)
- Test: `packages/shared/test/protocol.test.ts`, `packages/server/test/room.test.ts`

**Interfaces:**
- Produces: `OnlineStatRow` as above (consumed by `record_online_match`, Task 3).

- [ ] **Step 1: Tests:** protocol accepts `localDate:"2026-11-30"`, rejects `"30/11/2026"` (whole message null); room: 2 humans + 2 bots → both rows `humans: 2`, `difficulty` = room difficulty; a human who dropped mid-match and didn't return → `connected_at_end: false`; `local_date` taken from that member's join.
- [ ] **Step 2–4:** FAIL → implement → PASS (`pnpm --filter @splash-sumo/server test`, `pnpm --filter @splash-sumo/shared test`).
- [ ] **Step 5: Commit** `feat(server): XP inputs on online stat rows`.

### Task 7: Client progress API

**Files:**
- Create: `packages/client/src/account/progress.ts`
- Create: `packages/client/src/meta/localDate.ts` (`localDate(now?: Date): string` → device-local `YYYY-MM-DD`)
- Modify: `packages/client/src/account/stats.ts` (`recordSolo` returns `Promise<SoloRecordResult | null>`; passes `p_local_date`)
- Modify: `packages/client/src/game/quickPlay.ts` (nudge counts when result non-null), `packages/client/src/net/roomClient.ts` (send `localDate` in `join`)
- Test: `packages/client/test/progress.test.ts`, update `packages/client/test/stats.test.ts`

**Interfaces:**
- Produces:
  - `interface MatchXpResult { breakdown: XpBreakdown; goalXp: number; goalsCompleted: number[] }`
  - `interface SoloRecordResult { recorded: boolean; xp: MatchXpResult }`
  - `interface Progress { totalXp: number; fighters: Partial<Record<CharacterId, { totalXp: number; matches: number }>> }`
  - `interface DailyGoal { slot: number; templateId: string; kind: GoalTemplate["kind"]; fighter: CharacterId | null; target: number; progress: number; completedAt: string | null; xp: number }`
  - `interface Daily { date: string; firstWinAvailable: boolean; goals: DailyGoal[] }`
  - `fetchProgress(account: Account): Promise<Progress | null>`, `fetchDaily(account: Account): Promise<Daily | null>` (null when not ready or on error, like `fetchStats`)
  - `onProgressChanged(cb: () => void): () => void` and `notifyProgressChanged(): void` (tiny in-module emitter screens use to refresh)

- [ ] **Step 1: Tests** with the existing fake port (see `supabasePort.test.ts`/`stats.test.ts` patterns): `recordSolo` sends `p_local_date` and returns the parsed result; returns null on throw; `fetchProgress` maps rows into `Progress`; `fetchDaily` calls `get_daily` with today's local date; `localDate(new Date(2026, 10, 30, 23, 30))` → `"2026-11-30"`.
- [ ] **Step 2–4:** FAIL → implement → PASS (`pnpm --filter @splash-sumo/client test`).
- [ ] **Step 5: Commit** `feat(client): progress API`.

### Task 8: Solo result queue

**Files:**
- Create: `packages/client/src/account/soloQueue.ts`
- Modify: `packages/client/src/game/quickPlay.ts`, `packages/client/src/main.ts` (flush on start and on account `ready`)
- Test: `packages/client/test/soloQueue.test.ts`

**Interfaces:**
- Consumes: `recordSolo` (Task 7).
- Produces:
  - `interface PendingSolo { matchKey: string; line: StatLine; fighter: CharacterId; difficulty: BotDifficulty; localDate: string }`
  - `createSoloQueue(deps: { storage: Storage | null; record: (p: PendingSolo) => Promise<SoloRecordResult | null>; onSaved: (r: SoloRecordResult, p: PendingSolo) => void }): { submit(p: PendingSolo): Promise<SoloRecordResult | null>; flush(): Promise<void>; size(): number }`
  - Storage key `splashsumo.pendingSolo.v1`, max 50 entries (drop oldest).
- Behaviour: `submit` saves first, then tries; on success removes and returns the result; on null keeps it. `flush` tries each queued item in order, stops at the first failure. Never throws; any storage exception → behaves as no storage (still records directly).

- [ ] **Step 1: Tests:** failed submit stays queued and `size() === 1`; later `flush` succeeds → `onSaved` called once and queue empty; 51 failures keep 50 (oldest dropped); storage whose `setItem` throws → `submit` still calls `record` and returns its result; a flush with a retried key whose server says `recorded:false` still calls `onSaved` with the returned XP and removes it.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** In `quickPlay.ts` replace the direct `recordSolo` call with `queue.submit(...)`; `onSaved` for items flushed later shows the Home toast `"+{total+goalXp} XP saved"` via `toast()` and calls `notifyProgressChanged()`.
- [ ] **Step 6: Commit** `feat(client): queue unsent solo results`.

### Task 9: Mockups for PO approval (gate for Tasks 10–11)

- [ ] **Step 1:** Make an HTML mockup artifact (existing game styling: dark glass panels, orange accents) with: results screen XP block (breakdown lines → two filling bars → "Level up!" → goal ticks; "saving…" and offline states), Home name chip with level badge + "Daily goals 2/3 · ×2" button, daily goals panel (3 goals, bars, rewards, "resets in 5 h"), inventory fighter card with "Lv 7" + bar, Profile levels row.
- [ ] **Step 2:** Share with the PO, apply feedback, get an explicit OK. **Do not start Task 10 without it.** Record approved decisions in the spec §5.6.

### Task 10: Results screen XP

**Files:**
- Create: `packages/client/src/ui/xpPanel.ts`
- Modify: `packages/client/src/ui/hud.ts` (`showResults` gains optional `xp?: XpPanelInput`; new `updateXp(input: XpPanelInput): void`), `packages/client/src/game/quickPlay.ts`, `packages/client/src/game/onlinePlay.ts`
- Test: `packages/client/test/xpPanel.test.ts`

**Interfaces:**
- Consumes: `computeMatchXp`, `levelFromXp`, `HERO_LEVEL_CAP` (Task 1); `Progress`, `MatchXpResult` (Task 7).
- Produces: `interface XpPanelInput { state: "preview" | "saving" | "saved" | "offline"; breakdown: XpBreakdown; goalXp: number; goalsCompleted: DailyGoal[]; before: { playerXp: number; fighterXp: number } | null; fighter: CharacterId }`; `renderXpPanel(el: HTMLElement, input: XpPanelInput): void`.
- Behaviour: solo shows preview immediately (`firstWinAvailable` from the last `fetchDaily`, default false) then `updateXp` with the server result; online shows preview using lobby humans count and room difficulty, then after results re-fetches progress once (~2 s) and updates bars. Offline copy exactly: "Your XP will be saved when you're back online."

- [ ] **Step 1: Tests (happy-dom):** breakdown lines render "Played +20", "1st place +30", "Shoves ×2 +20", "Medium ×1", "First win of the day ×2" only when doubled; a before/after crossing 100 XP shows "Level up!"; `offline` state shows the exact copy.
- [ ] **Step 2–4:** FAIL → implement per approved mockup → PASS.
- [ ] **Step 5: Commit** `feat(client): XP on results screen`.

### Task 11: Home, daily goals panel, inventory and Profile levels

**Files:**
- Create: `packages/client/src/ui/screens/dailyGoals.ts`
- Modify: `packages/client/src/ui/screens/home.ts`, `inventory.ts`, `profile.ts`, `packages/client/src/main.ts` (wire `fetchProgress`/`fetchDaily`, refresh on `onProgressChanged` and account `ready`)
- Test: `packages/client/test/dailyGoals.test.ts`, update `profile.test.ts`, add inventory/home assertions where tests exist

**Interfaces:**
- Consumes: `Progress`, `Daily`, `fetchProgress`, `fetchDaily`, `onProgressChanged` (Task 7); `levelFromXp`, `goalLabel` (Task 1).
- Produces: `createDailyGoalsScreen(root: HTMLElement, deps: { onBack(): void }): { show(d: Daily | null): void; hide(): void }`; `HomeScreen.setProgress(p: Progress | null, d: Daily | null): void`; `InventoryScreen.setProgress(p: Progress | null): void`.
- Behaviour: when progress is null (account off/offline) hide levels entirely rather than show "Lv 1".

- [ ] **Step 1: Tests:** goals panel renders 3 labels with "2/3" style progress and "+70 XP"; completed goal shows a check; home badge shows `Lv 4` for 450 XP and the "×2" badge only when `firstWinAvailable`; inventory card shows "Lv 30" at cap with no bar fill text; null progress → no level elements.
- [ ] **Step 2–4:** FAIL → implement per approved mockup → PASS.
- [ ] **Step 5: Commit** `feat(client): levels on Home, inventory, Profile and daily goals panel`.

### Task 12: Full check and staging

- [ ] **Step 1:** `pnpm -r typecheck && pnpm -r test` — all green.
- [ ] **Step 2:** With the PO's OK, apply migrations to the **staging** Supabase project and `pnpm deploy:staging`.
- [ ] **Step 3:** Manual on staging (spec §6): guest plays solo → XP and bars; airplane mode mid-results → "saved when back online" then toast on reconnect; online with 2 humans → ×1.5; alone + bots → difficulty rate; change device date to tomorrow → new goals and ×2; log in on laptop → same levels.
- [ ] **Step 4:** Report results to the PO. Pushing, merging and prod deploys need the PO's explicit OK.
