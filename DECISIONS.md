# Decisions log

Decisions made while building, per SPEC §0. Spec-level decision records (D1–D13) live in `SPEC.md` §5.

## Milestone 1 — Core loop (local)

### D-M1-1 · Floor collapse cadence slowed to fit a 90 s match
- **Spec (A.3):** edge shrink every 10 s from t = 10 s; random tile every 1.5 s from t = 15 s; sudden death at 90 s.
- **Problem:** measured headlessly, those rates empty a radius-5 arena (91 tiles) by **~45 s**, so sudden death never happens and matches can't be "90 seconds".
- **Chosen:** edge shrink every **20 s**, random tile every **3 s**, and before sudden death the inner 7 tiles (rings 0–1) are protected: the edge stops at ring 2 and random tiles skip rings < 2. Sudden death (×3 random rate, edge every 4 s) then clears the last ring.
- **Resulting floor arc:** 91 → 61 (15 s) → ~28 (40 s) → ~10 (55 s) → 7-tile final ring (70–90 s) → gone ≈ 100 s.
- **Revisit:** week 7–8 playtests. All numbers are in `packages/shared/src/config.ts`.

### D-M1-2 · Shove tuning
- **Spec:** formula from §3.1 kept exactly; constants were not specified.
- **Chosen:** `BASE_KNOCK = 0.78`, `MIN_SHOVE_SPEED = 1.2 m/s`, `KNOCKBACK_DECAY_RATE = 3.3/s`. A full-speed Elephant charge pushes a passive Elephant **≈ 1.85 m (~1.5 tiles)**; bracing cuts that to ~1.3 m; a standing bump is ~0.3 m. Locked in by regression tests in `physics.test.ts`.
- **Why:** first-pass constants pushed ~2.8 m, so nearly every hit killed (median dummy match 14 s). With these, edge position matters: sumo, not pinball.

### D-M1-3 · Collision resolution details
- On contact the closing velocity along the normal is cancelled (inelastic) **before** both shove impulses are applied, so the pair always separates and can't re-hit every tick.
- Both players get the 0.15 s hit-stun (the spec says "receiver", and with both-direction impulses both are receivers).
- The "attacker" in `hit` events is whoever was moving harder into the contact (for VFX/analytics only).

### D-M1-4 · Elimination & win rules
- Once a player is unsupported they are committed to the fall (no grabbing back on); eliminated after 0.5 s.
- A fall within **2.5 s** of being shoved is credited as `SHOVE` by that player; otherwise `FLOOR`.
- The match ends when nobody is alive, or exactly one player is alive **and standing**. Placement is by elimination time; same tick = tied place; a tie for 1st = draw.

### D-M1-5 · "Never isolate all players in the first 30 s"
- Implemented as: a random tile is rejected if removing it would split the floor that survives the *next* edge shrink into more than one island. This also stops a later ring removal from stranding tiles that were only connected through the edge.

### D-M1-6 · Placeholder character
- Everyone uses Elephant stats (5/2/3) and a placeholder sumo model in M1. All three characters' stats already live in `characters.ts`; skills and models are Milestone 3.

### D-M1-7 · Dummy players
- "3 random dummy players" = wander + edge avoidance + occasional short charges + bracing against knockback. Median 4-dummy match ≈ 31 s. These are throwaway: real utility-AI bots with difficulties are Milestone 3.

### D-M1-8 · Camera & controls mapping
- Camera sits on +z, pitched 58°, auto-fit to the arena for any aspect ratio. Screen-right = +x, screen-up = −z, so the joystick maps directly without rotation.
- Floating joystick on the left 55 % of the screen; its base follows the thumb if dragged past the rim.

### D-M1-9 · Name
- The spec first said **Lava Sumo** while the repo was **Splash Sumo**. **Resolved 2026-11-20:** the PO named the game **Splash Sumo**. Everything was renamed: the title, share text, docs, packages (`@splash-sumo/*`) and Workers (`splash-sumo`, `splash-sumo-staging`). Saved browser data moves from `lavasumo.*` to `splashsumo.*` keys on first load, so players keep their profile. "Volcano" stays the name of the first stage; the lava itself belongs to that stage, and future stages may have other hazards.

## Solo Quick Play

### D-SQP-1 · Utility-AI bots (Easy / Medium / Hard)
- Code: `packages/shared/src/bots/` (`bot.ts` controller, `scoring.ts` direction scoring, `names.ts`). Pure and deterministic: each `BotController` has its own seeded `RngState`.
- Every `BOT_THINK_MS` (100 ms) a bot scores 16 directions + "stand still" and picks the best after adding uniform noise `[0, BOT_NOISE)`. The decision is queued and takes effect `BOT_REACTION_MS` later (600 / 300 / 120 ms); each tick the bot outputs the active decision. Skill presses (and spirit rock throws) are one-tick rising edges.
- Score = floor safety on the predicted path (7 samples over 0.8 s using the real steering model incl. current knockback; once a sample loses support the rest of the path counts as fallen) + distance from the edge (capped) − distance from the safe-floor centroid + pressure (aim for the spot behind an opponent who is near an edge, so the shove pushes them into it; Medium and Hard pull harder toward one with slippery feet) + chase − threats (slam wind-up ring — a path through the rooted elephant counts as blocked — dash line, eruption circles in phase 1, incoming rocks).
- "Edge" is derived from the tiles, not the arena radius: distance to the nearest missing neighbor cell, SINKING/GONE tile, or warned tile that sinks within the bot's `warnSenseMs`. A larger `warnSenseMs` makes a bot both avoid warnings earlier and treat opponents near warning tiles as "near the edge" (Hard's baiting onto warning tiles).
- Skills: Easy uses sloppy triggers at 8% per think (it slams only when nobody in range stands near an edge); Medium uses "opponent in range" (current positions) at 50%; Hard times them and leads targets (dash only to push a near-edge target toward its hole, or to jump a sinking tile; shell against chargers, wind-ups, dashes, eruption circles and rocks, and only on floor that lasts the shell). Medium and Hard slam only when a target is near an edge or two are in range, and their own tile stays solid through the wind-up (D-SQP-6).
- Dead bots play their ember spirit: aim at the living player in range who is nearest the edge, throw when the rock is ready.
- **Dodge range (real 400 ms slam wind-up):** a settled Hard bot (own skill on cooldown) escapes on every seed (60/60) from **≥ 1.7 m** for Elephant and Turtle and **≥ 1.8 m** for all three fighters (Monkey: 60/60 at 1.6 m, 58/60 at 1.7 m). Below that it is physics: after the 120 ms reaction plus up to 67 ms of think wait, a 4.5 m/s fighter covers only ≈ 0.42 m before impact. Escape rates by start distance (60 seeds): Elephant/Turtle 1.4 m 0, 1.5 m 16, 1.6 m 45, 1.7 m 60; Monkey 1.4 m 45, 1.5 m 45, 1.6 m 60. `test/bots.test.ts` checks 1.8 m for all fighters with the real wind-up; a second test holds a dummy wind-up at 1 s from 1 m to check the dodge logic itself. Turtles normally shell instead.
- Hard judges threat timings net of its own reaction delay (`threatLead` 1: it has `impact − reaction` to get clear). Easy and Medium don't (0).

Chosen tuning (`config.ts`; shared bot constants such as threat multipliers and zone margins, the pressure offset, the wander interval and skill-trigger distances/thresholds live in `BOT_THREAT`, `BOT_SKILL` and the other `BOT_*` keys):

| | Easy | Medium | Hard |
|---|---|---|---|
| Reaction | 600 ms | 300 ms | 120 ms |
| Noise | 1.0 | 0.8 | 0.15 |
| Skill use | 0.08 | 0.5 | 1 |
| floor / warnSenseMs | 2 / 500 | 4 / 1000 | 5 / 1800 |
| edge / edgeCap | 1 / 1.5 m | 1.4 / 2.5 m | 1.8 / 3 m |
| center | 0.05 | 0.25 | 0.2 |
| pressure / chase | 0.3 / 0.25 | 1.2 / 0.35 | 3 / 0.4 |
| slipPressure (× pressure) | 1 | 2 | 2 |
| threat / threatLead | 0 / 0 | 1.5 / 0 | 4 / 1 |
| wander / inertia | 0.6 / 0.2 | 0 / 0.25 | 0 / 0.25 |
| skill timing / stick speed | sloppy / 0.7 | in range / 1 | timed + lead / 1 |

Difficulty sim (`pnpm --filter @splash-sumo/shared sim`, ~40 s): 200 seeded 4-bot matches per pairing, random fighters, sides alternate by slot. Share = strong wins / decided matches (draws excluded; counting draws as losses lowers each by ≤ 1 point).

| Pairing | Strong wins | Weak wins | Draws | Strong share |
|---|---|---|---|---|
| 2 hard vs 2 easy | 187 | 8 | 5 | 95.9% |
| 2 hard vs 2 medium | 152 | 46 | 2 | 76.8% |
| 2 medium vs 2 easy | 154 | 41 | 5 | 79.0% |

(Before Hard's `threatLead` was added: 97.5 / 79.3 / 79.0%. Moving the inline bot constants into `CONFIG.BOT_*` alone left the table identical.)

- Tuning history: first pass gave 95.9 / 75.0 / 80.1%, but Easy bots walked off the rim on their own (half of Easy deaths were FLOOR, ~14 s matches); Easy now moves at 0.7 stick with less wander and more edge weight. Tried and dropped: an "exposure" term (don't stand near an edge with an opponent behind you) and a "stay out of a ready elephant's range" term both made Hard more passive and *lowered* Hard vs Medium (69.9% / ~77%). Higher Hard pressure, Medium seeing warnings later (1000 ms) and Hard-only target leading widened the gap. Run-to-run sensitivity to small weight changes is about ±3 points.
- Bot `input()` averages ≈ 15–20 µs per call (budget 1 ms).

### D-SQP-2 · Fighter balance deferred to the playtest
- **Measured (600 matches, 4 Hard bots):** Elephant 13.7%, Monkey 68.0%, Turtle 18.4% of wins. Design target is 30–36% each.
- **Why not tuned now:** every config that hits the target either changes spec-fixed values (dash ×1.5, shell reflects at full force) or makes slam/shell very swingy.
- **Decision (PO, 2026-11-19):** keep the current spec values for the first playtest. `test/sim/balance.sim.test.ts` prints shares instead of asserting the target. Revisit with playtest feedback; the leading candidate is a Monkey nerf (dash cooldown 6→8 s or distance 4→3.5 m).
- **Update (PO playtest, 2026-11-19):** PO found Monkey too strong and asked for a longer cooldown. Dash cooldown 6 → **10 s**. Sim, 4 Hard bots (600 matches): Monkey 68.0% → 57.6% (8 s gave 64.1%; 8 s + 3.5 m dash gave 63.0%). The 1-v-1 Hard triangle is unchanged (Monkey still beats Elephant and Turtle ~98%), so the next lever, if needed, is the dash knockback (`DASH_KNOCK_MULT`) or the Hard bot's dash aim.

### D-SQP-3 · Arenas: volcano first, data-driven
- **Decision (PO, 2026-11-19):** ship only the volcano (lava) arena now. The map picker shows other arenas as "coming soon" slots. Arenas are defined as data so new ones can be added later without touching the screens.

### D-SQP-4 · Ember Dash: weaker, shorter dash (2026-12-22)
- **Request (PO, 2026-12-22):** lower Ember Dash's (monkey) win rate. Values recommended by the PM; pending playtest on staging.
- **Chosen:** `DASH_KNOCK_MULT` 1.5 → **1.0** and `DASH_DISTANCE` 4 → **3.5 m**. Cooldown stays at 10 s (D-SQP-2). Other fighters are untouched. This changes the original SPEC A.5 values; A.5 now shows the current ones.
- **Also slower:** the dash still takes 0.25 s, so its speed drops 16 → 14 m/s. Shove force scales with closing speed, so the shove impulse on a standing target falls about 42% (×1/1.5 × 14/16), not a third. Counting the momentum carried into the hit, a standing Magma Tank is launched about 32% slower (23.6 → 16.1 m/s).
- **Evidence (`pnpm --filter @splash-sumo/shared sim`, same seeds before and after):**

  | Ember Dash win share | Before | After |
  |---|---|---|
  | 4 Hard bots (600 matches) | 57.6% | **40.0%** |
  | 4 Medium bots (600 matches) | 28.2% | **16.0%** |
  | 1-v-1 vs Magma Tank, Hard (200) | 98.0% | **81.5%** |
  | 1-v-1 vs Iron Gramp, Hard (200) | 98.5% | **86.9%** |

  All shares after, Elephant / Monkey / Turtle: Hard 26.1 / 40.0 / 33.8%, Medium 36.0 / 16.0 / 48.0%. Bot difficulty gaps still pass (≥ 70%): Hard vs Easy 96.9%, Hard vs Medium 82.7%, Medium vs Easy 85.1%.
- **Still open:** Hard is above the 30–36% target, and Medium is well below a fair third, so Ember Dash may feel weak to casual players. Bots are not people: decide from a playtest.
- **Fallback if it feels weak:** keep `DASH_KNOCK_MULT` at 1.0 and put `DASH_DISTANCE` back to 4 (PM's sim: Hard 49.1%, Medium 19.7%).

### D-SQP-5 · Miss Hush and Pardon Me: start values (2026-12-25)
- **What:** a fourth fighter (power 3, agility 4, endurance 3) whose skill gives rivals behind her slippery feet. Not finished, so nobody can choose her.
- **Goal:** at every bot level she wins no more often than the best of the other three.
- **Evidence:** 4 bots of one level, one of each fighter, 800 matches per cell. Her share, next to the best of the other three in the same matches:

  | Bots | No skill | Slip 1.0 s | Slip 1.5 s |
  |---|---|---|---|
  | Easy | 28.3 / 33.8% | **26.9 / 33.3%** | 27.6 / 34.4% |
  | Medium | 15.2 / 45.8% | **18.5 / 42.0%** | 18.5 / 43.5% |
  | Hard | 10.2 / 41.0% | **11.8 / 44.2%** | 13.1 / 41.6% |

- **Chosen:** `SLIP_MS` 1000. The longer slip changed her share by 1.3 points at most, which is within chance, and it is more annoying for the one who slips.
- **Room to spare:** even a much stronger spray (300 degrees, 2.5 m, 1.5 s, nobody avoids it) keeps her below the best of the others: 28.4 / 33.3%, 18.8 / 41.5%, 10.9 / 43.5%.
- **Bots and a slipping rival:** Medium and Hard pull twice as hard toward a rival who slips near an edge or hole (`slipPressure`). Easy does not. Matches in which nobody slips play out exactly as before.
- **It does not change her results:** in the same matches as above she wins 18.3% on Medium and 11.7% on Hard, and the best of the others 41.7% on both. Pulling 4 or 8 times as hard does not help either. Bots already bump nine in ten of the rivals they spray, but slippery feet alone rarely send anyone over the edge: 2 falls within 2 s of a spray per 100 matches on Medium, 6 on Hard.
- **Stronger skill (PM, 2026-12-25):** an ordinary shove hits a rival with slippery feet twice as hard, whoever shoves (`SLIP_KNOCK_MULT` 2), and Pardon Me recharges in 5 s instead of 10 s (`SPRAY_COOLDOWN_MS`). Warning, reach, slip time and stats stay. The tables above were measured before this change.
- **What stays at normal strength:** any hit with a dash in it, Ground Slam and the bounce off a Shell. A dash hit that counted double could carry a rival 9.2 m on a floor about 13 m wide. Slippery feet still skid at the end of any hit, as before: a dash hit carries a standing rival 0.5 to 0.7 m further if they slip.
- **How far it carries:** a full-speed shove by Miss Hush moves a standing rival about 1.5 to 1.9 m, and 3.2 to 4 m with slippery feet.
- **Evidence, bots:** the same 800 matches per level as above. Miss Hush / best of the other three: Easy 26.1 / 35.2%, Medium 19.7 / 41.0%, Hard 13.6 / 44.0%.
- **Evidence, a very good player:** a stand-in whose every spray hits and who shoves right after, against three bots, next to an Ember Dash who uses the dash just as eagerly. Share of the decided matches, 600 per cell:

  | Bots | Strong Miss Hush | Strong Ember Dash |
  |---|---|---|
  | Easy | 68.4% | 71.8% |
  | Medium | 46.3% | 58.5% |
  | Hard | 31.0% | 46.6% |

- **Still open:** how it feels to be sprayed and shoved, and how real players compare with the stand-ins.
- **Check:** `pnpm --filter @splash-sumo/shared sim` fails if she passes the best of the others among bots (`pardonMe.sim.test.ts`), or if a strong Miss Hush passes a strong Ember Dash on Medium or Hard (`pardonMeStrong.sim.test.ts`).

### D-SQP-6 · Ground Slam: twice the push (2026-12-26)
- **Request (PO, 2026-12-26):** Magma Tank's skill looks as if it had no power. It had little, too: a slam carried a standing rival less far than an ordinary shove, and bots won no more often with it than without.
- **Goal (PM):** it is worth about 5 points of his win share or more on Medium and Hard, and a hit near the edge usually sends a rival out. He does not become the top fighter where he is not, and he does not rise on Easy.
- **Chosen:** `SLAM_KNOCK_SPEED` 4.5 → **9**. The 0.4 s warning, the 2.0 m reach and the 8 s wait stay, so it can be dodged as before.
- **How far a hit carries a standing rival** (in brackets: one who runs against it). It is the same at 0.6 m and at 1.8 m from the middle:

  | Hit | Magma Tank | Ember Dash | Iron Gramp | Miss Hush |
  |---|---|---|---|---|
  | Slam before | 1.5 (1.0) m | 1.5 (1.0) m | 1.1 (0.7) m | 1.5 (1.0) m |
  | **Slam now** | **3.7 (2.7) m** | **3.4 (2.5) m** | **2.6 (1.9) m** | **3.5 (2.5) m** |
  | Magma Tank's shove at full speed | 1.9 (1.3) m | 1.7 (1.1) m | 1.4 (1.0) m | 1.7 (1.1) m |
  | Ember Dash's dash | 5.2 (3.9) m | 5.0 (3.6) m | 4.4 (3.2) m | 5.1 (3.7) m |

- **Near the edge:** with 1 to 2 m of floor behind them, 75 to 92% of the rivals he hits fall within 2 s. It was 26 to 38%.
- **Bots:** Medium now waits for a rival near an edge or for two in range, as Hard does. With the old rule it slammed at anyone in range, and the stronger push changed little. Easy spares a rival near an edge, or he would have risen there.
- **Evidence, bots:** four bots of one level, the three fighters of today (they take turns to be in a match twice), 2,400 matches per cell with seeds that were not used for choosing. Shares are Magma Tank / Ember Dash / Iron Gramp. A difference is about 1.4 points off by chance.

  | Bots | He never slams | He slams | Worth |
  |---|---|---|---|
  | Easy | 47.1 / 11.5 / 41.4% | 45.6 / 12.2 / 42.3% | -1.5 |
  | Medium | 35.3 / 14.8 / 49.9% | 39.5 / 16.4 / 44.1% | **+4.2** |
  | Hard | 23.7 / 42.5 / 33.8% | 32.5 / 37.6 / 30.0% | **+8.8** |

  Before, in 800 matches per cell: -0.5, -2.2 and +3.8. A push of 9.5 made him the top fighter on Hard. All runs together (4,000 matches) give Medium +4.0: a little under the goal, and it stays there.
- **Tried for more on Medium:** bots who slam only at a rival with the hole behind them. No better (38.9% in 1,600 matches). A shorter wait was not tried: on Medium a very good Magma Tank is ahead of a very good Ember Dash already.
- **Evidence, a very good player:** a stand-in who slams only at a close rival with a hole behind them and never misses, against three bots, next to an equally eager Ember Dash. No person hits every time, so this is the upper limit. Share of the decided matches, 600 to 800 per cell:

  | Bots | Strong Magma Tank | Strong Ember Dash |
  |---|---|---|
  | Easy | 79.8% | 69.6% |
  | Medium | 55.4% | 50.9% |
  | Hard | 33.8% | 48.9% |

- **Payload mode:** the same push. On its first, narrow lane, the tub got home in 54.7% of the rounds with it, above the limit of 54%. With the wide lane, the big tub and the set-up it is 40% (D-PL-7).
- **Still open:** how it feels to hit and to be hit. With Miss Hush in the matches, Magma Tank and Iron Gramp are level on Medium (37.1 and 36.6%), so look again before she can be chosen.
- **Fallback if it is too strong:** `SLAM_KNOCK_SPEED` 7.5, and nothing else.
- **Check:** `pnpm --filter @splash-sumo/shared sim` fails if the skill wins him nothing on Medium or little on Hard, if he becomes the top fighter there, or if a strong Magma Tank passes a strong Ember Dash on Hard (`groundSlam.sim.test.ts`).

## Online multiplayer

### D-MP-1 · Cloudflare Workers + Durable Objects (supersedes SPEC D5)
- **Decision:** the game server runs on Cloudflare Workers with Durable Objects (free plan, SQLite-backed, one DO per room code), replacing Colyseus on Fly.io (SPEC D5).
- **Why:** free hosting, no card, no cold starts, close to both the US and Thailand.
- **Standard WebSockets (not hibernating):** lobbies stay in memory. Cost: DO duration is billed while sockets are open.

### D-MP-2 · Server-authoritative snapshots, no prediction
- **Decision:** server sends snapshots at 20 Hz; clients interpolate with ~100 ms delay. No client-side prediction this milestone.
- **Rejected:** lockstep, because of cross-browser float determinism risk.

### D-MP-3 · No skin field in the protocol yet
- Skins are "soon"; the protocol carries no skin field until they exist.

### D-MP-4 · Two environments
- **Staging:** Worker `splash-sumo-staging` serves the staging client and server same-origin, with a TEST badge. Deploy freely via `pnpm deploy:staging`.
- **Prod:** Worker `splash-sumo` plus the GitHub Pages client. Deploy only with PO OK.

## Toolchain
- Node 26, pnpm 12 workspaces, TypeScript 7 (`strict`, `noUncheckedIndexedAccess`), Vite 8, Vitest 5, three r187.

### D-NET-JITTER: adaptive render delay for online snaps (2026-11-20)
- **Decision:** the client renders at `localNow − fastestRecentOffset − delay`, where delay = worst (lateness + sim gap) over the last 3 s of PLAYING snaps + 10 ms, clamped to 100–250 ms. Previously render time chased "newest snap − 100 ms", which jumps every time a snap lands.
- **Evidence:** replayed two 25 s traces recorded from the staging server on the PO's laptop connection. Render-speed wobble fell from ±11% to ±5% (sd 0.108→0.043 and 0.112→0.061). Frozen frames were already rare: 0.2–0.4% before and 0.1–0.4% after. The average delay rose by about 18 ms (157→176 ms).
- **What this means:** uneven server updates were only a small part of the "laptop lag". The bigger part is response time: your own fighter waits a full server round trip plus the render delay, ~300 ms. Fixing that needs local prediction (next).
- **Cost if wrong:** about 18 ms of extra delay on other players; revert by setting `NET_INTERP_MAX_DELAY_MS` to 100.

### D-NET-PREDICT: your own fighter moves instantly online (2026-11-20)
- **Decision:** the client draws the local player by replaying its own sent inputs (movement only, the shared `applyMovement`) on top of the newest server state, up to "now + RTT" in server time. Everything else stays server-snapshot interpolation. Collisions, skill starts, tiles and eliminations are not predicted; they arrive with the next snap. Corrections ease out over 120 ms, and jumps over 2 m snap. `NET_PREDICT_LOCAL: false` turns it off.
- **Found while building:** after a timer stall the server dropped up to ~50 ms of match time (catch-up capped at 3 ticks), so match time drifted behind real time and predictions were off by ~0.4 m. Fixes: the online server now catches up to 8 ticks (`NET_SERVER_MAX_CATCHUP_STEPS`; solo stays at 3), and the client's server-clock estimate uses only the last 1 s of arrivals (`NET_OFFSET_WINDOW_MS`).
- **Evidence:** a simulation running the real server room logic, client code and delayed messages, with 5% timer stalls, a human plus bots, and 6 seeds:

  | One-way delay | Press → own fighter moves: off | on | Jumpy frames (on) |
  |---|---|---|---|
  | 60 ± 20 ms | 320 ms | **67 ms** | 2 / 1713 |
  | 100 ± 40 ms | 431 ms | **52 ms** | 31 / 1976 |

  Median prediction error vs the server: 0.08 m with stalls (0.02 m without).
- **Cost if wrong:** brief rubber-banding when you're shoved or walk into someone, since those come from the server about one round trip later. Turn it off with the flag.

### D-NET-SILENT: a line that goes silent is noticed after 3 s (2026-12-25)
- **Before:** when a phone changes its network, the old connection can go silent without closing. The picture stood still for 30 s or more, without a word.
- **Now:** when nothing arrives for 3 s (`NET_SILENT_MS`) although something should, the page shows "Reconnecting…" and connects again. The text stays until it is connected.
- **What should arrive:** in a match the snapshots. In the room and on the results the server now sends a tiny beat every second (`NET_BEAT_MS`), so a friend who waits for the start is covered too. Sent messages cost nothing at Cloudflare.
- **Older page or server:** an older page ignores the beat. With an older server the page only watches during a match.
- **No false alarm:** a page that was hidden, asleep or busy starts to count again from zero.
- **Not covered:** while the player's line is completely dead, friends still see the fighter stand still until the server notices.
- **Cost if wrong:** a line that stops for 3 s and would have recovered connects again, which takes under a second. Raise `NET_SILENT_MS`.

### D-NET-REJOIN: a player who is away for a moment keeps their place (2026-12-25)
- **Before:** a dropped player lost their place after 15 s, although a bot kept playing it. A room with nobody connected closed after 30 s, so a room maker who went to another app to send the link could come back to a dead link.
- **Place in a match:** it can be taken back for as long as the match runs. Not after Leave.
- **Empty room:** it waits 5 minutes for somebody whose connection dropped (`NET_AWAY_ROOM_MS`). After Leave, or when nobody ever joined, it still closes after 30 s. An empty room no longer runs the 30-per-second timer, only a check every second.
- **The player's page:** it keeps trying for 30 s while the player looks at it (`NET_REJOIN_TRY_MS`), and does not give up in the background. It tries at once when the player comes back to the page or the phone is back online.
- **How the empty room stays in memory:** it wakes itself up every 30 s with an alarm. Without connections Cloudflare may drop a room from memory after about 70 s. Its docs say a running timer prevents that for 15 minutes, but on a local server the room was gone after 100 to 112 s.
- **Cost if wrong:** each abandoned room stays in memory up to 5 minutes instead of 30 s, with about 10 alarms. Lower the two numbers in `config.ts`.

### D-NET-WAYBACK: one tap back into the room after a page reload (2026-12-25)
- **Decision:** when the page is loaded again while the player was in a room or a match, Home shows **Back to your room** as its one bright button. Nobody is put back without a tap. It also shows after a lost connection.
- **Kept on the device:** only the room code, in `sessionStorage` (this tab, this visit). Removed after Leave, when removed from the room, when playing in another tab, on log out, and when the server says the room is closed. The page asks once while loading and each time Home appears.
- **The server decides:** the tap connects directly, without the "is there room?" lookup, because a full room or a running match still lets its own players in. If it does not work, the player stays on Home and reads why: closed, full, or a match that started without them (the button stays for the last two).
- **Not counted as a new join** in the game counts.

## Accounts v2 (2026-11-21 → 2026-12-01)

### D-ACC-1 (v2): accounts without a login wall
- **Decision:** every player gets a Supabase account silently (anonymous sign-in) and is a first-class **guest**: profile, starter inventory, stats, match history, solo and online play. **Log in** only adds a way to keep that account on other devices: **Google** now, **Apple** once the developer account exists. No email/password or codes.
- **Age check:** only after tapping Log in; birth year, 13+ continues, under 13 sees a "you'll need a parent" message and stays a guest (remembered 30 days on the device). Nothing about age is stored on the server.
- **Server-controlled inventory:** items are written only by server-side functions; the profile trigger rejects equipping anything not owned.
- **Merging:** logging in with an account already used elsewhere merges the guest into it (stats added, items combined).
- **Supersedes:** SPEC D8 (nickname + anonymous ID only) and D9 (no DB). Spec: `docs/superpowers/specs/2026-11-19-accounts-and-stats-design.md`.
- **Verified on staging 2026-11-30:** guest creation, solo + online stats, Google bind, merge, log out, age check, cancelled login, delete, Supabase unreachable (game fully playable), phone.

### D-ACC-2: match duration rounded for stats (2026-11-30)
- **Found on staging:** sim time advances in `1000/30` ms ticks, so `durationMs` is fractional and Postgres rejected it for the integer `duration_ms` column (`22P02`), so no solo or online match saved.
- **Chosen:** `statLines` rounds to whole ms. Regression test in `packages/shared/test/matchStats.test.ts`.

## First match (2026-12-25)

### D-HELP-1: up to three short lines in a new player's first match
- **Decision:** a new player sees one still line at a time: how to move (5 s at most), the skill once it is ready (4 s), the goal (3 s), and one last skill line after 15 s if the skill is unused and a rival is close. A line goes as soon as the player has done it. Everything is over 25 s after the controls open. No pause, no tap, no sound, no motion.
- **Who:** only the first match on a device, solo or online, counted from the first moment the player can move (`splashsumo.helpShown`). Nobody who has finished a match before, on this device or with this account. No repeat after a rematch, a reload or a lost connection.
- **Place:** the first free place from a short list per screen (`packages/client/src/ui/helpLine.ts`). The line never covers standing floor, the player row, a button or the thumb on the stick. On a wide screen it starts in the left margin, because the bottom centre is floor until the outer ring falls. With no free place it waits.
- **Built as:** `helpTimeline.ts` (when), `firstMatchHelp.ts` (who, and what counts as done), `ui/helpLine.ts` (where).
- **Cost if wrong:** remove the `help` option passed to the matches; nothing in the game reads anything from it.

## Audio (2026-12-24)

### D-AUDIO-1: sound is off on the first visit, then remembered
- **Decision (product owner):** a first visit starts muted, with a clear **Sound off** speaker beside "Tap to play". After that the game restores the player's own choice: the main switch plus separate Music and Effects switches, saved on the device (`splashsumo.sound`). "Tap to play" never unmutes a muted player.
- **Built as:** plain Web Audio, no library (`packages/client/src/audio/`). `sound.ts` loads and plays; `matchCues.ts` turns match events into sounds; `voices.ts` allows four effects at once and lets warnings push out less important sounds. Files load after the loading screen finishes, and only for the channels that are on.
- **Never late:** a sound that is blocked, not loaded yet or missed in the background is skipped, not queued.
- **Never the only signal:** every danger has a visible warning; the game plays the same with sound off.
- **Files:** AAC in `.m4a`, one format for every current browser. The music file repeats a little of its end and start around the loop, so the repeat is exact even though decoders place the first sample differently.
- **Cost if wrong:** remove the `sound` option passed to the matches and the speaker buttons; nothing in the game reads anything from sound.

## Analytics (2026-12-24)

What is sent, exact definitions and setup: `docs/analytics.md`.

### D-AN-1: PostHog through a small own sender
- **Decision:** keep PostHog (SPEC D10), but send events with about 100 lines of our own code to its public batch address, not `posthog-js`/`posthog-node`. On only with a project key in a `prod` or `staging` build. EU servers by default.
- **Why:** the library is 61–121 kB compressed in its slim and standard builds; ours adds 2.3 kB. It also collects page addresses, referrers and device details unless each is switched off. With our own sender, only listed properties can leave the device, which matters because players can be under 13.
- **Cost if wrong:** no ready-made features such as feature flags or replays. The event names stay the same if we switch to the library later.

### D-AN-2: a separate random ID, only for analytics
- **Decision:** a new random ID in browser storage, not linked to the account and never sent to our own servers. Log out and Delete account end it. Honour Global Privacy Control and Do Not Track.
- **Why not an existing ID:** the account ID would tie counts to a person. The older `anonId` is also the secret that lets a player rejoin a room, so it must not go to a third party. `anonId` is no longer created at start-up, only when online play needs it.
- **Cost if wrong:** counts browsers, not people, and a cleared browser looks like a new player.

### D-AN-3: event list changes from SPEC Appendix B
- **Dropped:** `referrer`, `room_code` and other players' `characters[]` (not needed, or identifying); `rtt_ms` (the client does not measure it); `session_end` (phones rarely send it; sessions are worked out from `session_id`).
- **Merged:** `skill_used` and `lava_rock_thrown` became counts on `match_end`, for far fewer events. Hits per skill are not counted.
- **Renamed:** `room_joined_via_link` is `room_joined` with `via`, so codes and own rooms count too.
- **Added:** `invite_opened` and `room_join_failed` for the invite funnel; `is_rematch` and `match_number`; `online_match_end` from the server, without any player ID, as a check on blocked clients.

### D-AN-4: definitions of the launch targets
- **Unique player:** an analytics ID with at least one match started in the 28 days from launch.
- **Rematch rate:** matches started within 5 minutes of the same player's last result, in the same solo run or room stay ÷ matches finished.
- **Matches per session:** average over sessions with at least one match; a session ends after 30 minutes without events.
- **Back on day 7:** started a match 168–192 hours after their first one, among players whose first match was at least 8 days ago.
- **Why matches, not taps or visits:** a tap on Play again that never becomes a match, or a visit without play, would make the game look better than it is.

## Payload mode (2026-12-24)

A second mode, three against three, built in small steps next to today's game.

### D-PL-1: recorded matches guard today's game
- **Decision:** eight matches of today's game are saved in `packages/shared/test/recorded`. `pnpm test` plays them again, and every event, position and tile must be the same.
- **Own maths, only in this test:** `Math.sin`, `cos`, `exp`, `atan2` and `hypot` round their last decimal differently on each kind of processor, and a match grows that into another fight: 9 of the same 36 bot matches had another winner on an Intel chip than on an Apple one. The recordings use the versions in `test/portableMath.ts`. The game keeps the built-in ones; online, only the server decides.
- **Cost if wrong:** every wanted change to today's rules needs new recordings. One command makes them (first comment in `test/recordedMatches.test.ts`).

### D-PL-2: the payload mode has its own folder and a map drawn by hand
- **Own folder:** its rules and numbers live in `packages/shared/src/payload`. They are not exported from the main `index.ts`, so today's game loads exactly the same files as before. Movement, shoves, skills and tiles are reused, not copied.
- **Map:** the floor is a small drawing in `payload/map.ts`, one mark per tile, and the tub follows a line over it. A floor calculated from that line left corners where the tub or a returning fighter stood on a tile that can sink. In the drawing, those corners are path.
- **Same on every device:** the line is made without `Math.sin`, which rounds differently on each kind of processor (see D-PL-1).
- **Cost if wrong:** a longer path means a new drawing. The map tests say what no longer fits.

### D-PL-3: teams need two small changes in shared code
- **The change:** `updateSkills` can be told who may hit whom. Today's game does not tell it anything, so there everyone can still hit everyone.
- **Shoves needed no change:** the payload mode goes through the pairs of fighters itself. Rivals get today's shove. Teammates only make room for each other, half the way each.
- **Fighters in this mode:** they are listed in `payload/config.ts`. A new fighter in today's game does not appear in this mode by itself.
- **Clock:** this mode counts whole milliseconds. Today's clock counts thirds of a millisecond, and with those a wait of 3 seconds ends one tick late now and then.
- **Cost if wrong:** a change to how today's game goes through the pairs (`resolveCollisions`) has to be made in `payload/teams.ts` too.

### D-PL-4: what happens to a fighter who comes back
- **Place:** the middle of the path. When somebody is within 3 m of it, a side with more room is used. A rival counts for more than a teammate.
- **Skill:** the cooldown stands still while a fighter is out, and goes on when they are back. A button held down through the protected second has to be let go first, so no skill goes off by accident.
- **Own copy:** `payload/returns.ts` repeats today's few lines about falling and about who gets the credit for a shove. Today's version also handles rocks and the end of a match, and it stays untouched. The tests compare the two.
- **Cost if wrong:** small. Each of these is one line in `payload/returns.ts` or `payload/round.ts`.

### D-PL-5: the tub counts at once, but rolls and pushes softly
- **Count:** who is at the tub decides in the same tick. Only the speed needs about 0.3 s to change, so the tub can roll up to 0.2 m further after the last pusher has left.
- **Body:** nobody can walk or be shoved into the tub. Whoever is in its way slides aside at 1 m/s or less. That is no hit: it does not stun or throw, and nobody gets the credit when that fighter falls later. A fighter exactly in front of the tub is pushed along the path. A dash goes across.
- **The tub never pushes anyone into the lava:** from its middle to its rim there is only path, along the whole way, and path never breaks.
- **Cost if wrong:** small. The path is wide enough for a tub of 4 m. A wider one needs a new drawing in `payload/map.ts`; the tests of the map fail until it is there.

### D-PL-6: how a round ends, and what counts
- **One decimal, cut:** meters and seconds are cut to one decimal, never rounded up, and those numbers are compared. So a tub that stops 4 cm before the finish shows 19.9 m and is not home, and a team has passed the mark only when it shows more than the mark.
- **Extra time:** it starts only if a pusher is at the tub in the very tick in which the 60 seconds are over. "At the tub" is the same count that moves the tub, so a pusher who falls or has just come back does not count, and more defenders do not end it.
- **After a delivery in the first round:** the second round runs until its clock has passed that time, so a draw stays possible to the end. It does not stop earlier, although now and then nobody could make it any more: a round that stops while the clock still shows time looks like a mistake.
- **Same luck:** both rounds use the same seed.
- **After the end:** the clock stands and nobody can shove or use a skill, but the picture does not freeze. Whoever slides comes to a stop, and whoever falls goes on falling. To the rules, everyone is in their protected second then, so the screen must show that sign only while a round is on.
- **Cost if wrong:** small. All of it is in `payload/match.ts`, and it does not know how long a break is or who begins with the tub: the caller decides.

### D-PL-7: bots that play for a team
- **Own file:** `payload/bot.ts` rates ways to move with today's `bots/scoring.ts`, and it has the reaction times and the mistakes of today's levels. Its few lines about when to use a skill look like those in `bots/bot.ts`. They are repeated on purpose, so today's bots stay untouched.
- **Which way to shove:** halfway between straight away from the tub and straight to the nearest hole. Bots that only went for the hole lost 70 of 100 matches against bots that shoved rivals away from the tub.
- **A bot that makes no difference at the tub** stays close to it and shoves 1.5 times harder. When it kept away until it was needed, its team lost 58 of 100 matches.
- **Room for the player:** teammates take the other side of the tub, so they touch the player for about 31% of the player's time there instead of 43%. At equal levels, that costs their team about 5 of 100 matches. The ladder makes up for it.
- **Ladder:** after every match, one bot changes by one level. The levels are far apart (three medium bots beat three easy ones every time), so more than that at once would be a jump.
- **Fairness check:** `pnpm --filter @splash-sumo/shared sim` plays 600 matches between two equal medium teams. The aims are in the first comment of `test/sim/payloadFairness.sim.test.ts`. Its limits have 4 points more room than the aims: that is two standard errors, and it also covers the difference between chips (D-PL-1). With the wide lane, the big tub, the set-up and the strong Ground Slam (D-SQP-6), the tub got home in 40% of the first rounds, it stood still for 18 seconds or longer in 4% of them, and the team that began won 48%.
- **Three defenders at the tub when the gate opens:** no wall. In 600 matches where all three stood there, the tub got home in 41.5% of the first rounds. Half the time it moved after 1.2 s, and in 99 of 100 rounds within 10 s.
- **Only first rounds count for that:** a second round stops as soon as it is decided, often long before its tub could get home.
- **Cost if wrong:** small. All numbers are in `payload/config.ts`. But bots are no people: what is fair and fun for real players is only known after they have tried it.

### D-PL-8: a screen of its own, opened from the map picker
- **Own screen:** `packages/client/src/payload` has its own scene, camera, signs and frame loop. It uses today's renderer, controls, sound and fighters. It loads only when somebody opens it (about 25 kB, compressed) and is made once per visit. The first load grows by about 10 kB of 4.7 MB, nearly all of it parts of three.js that only this mode uses.
- **Camera:** it looks from the front and a bit from above, slides with the tub, and keeps the tub and the player on the screen. It never shakes. For whoever wants less motion, it stands still and shows the whole map.
- **In the picker:** every build has the map (`BIG_SPLASH` in `ui/screens/setup.ts`). It is not in `ARENAS`: what is in that list can be saved in the profile, also on the server, and starts today's match. So the choice lasts until the page is closed, and a match changes nothing in the profile.
- **No level to choose:** the bots look for the right one on their own (D-PL-7).
- **Cost if wrong:** small. To close the mode again, take its map out of the picker; nothing is saved that would have to be cleaned up.

### D-PL-9: the defenders start first
- **Clock:** the 30 seconds of the set-up are below 0, and the round itself still starts at 0. So the results, the extra time and the cracks in the floor stayed as they were.
- **Gate:** until then, the pushers wait behind a line across the path, and nobody gets through it from either side. It is a rule and no wall of tiles, because both teams cross that place later.
- **At the gate, one stands still:** the path starts at a slant. When fighters could slide along the gate, whoever ran straight to the right slid off the floor within two seconds.
- **No hits before 0:** everyone can walk about and try their skill, but nobody can shove a rival. Bots stay near their start place, so that the player finds them where the round starts.
- **What one sees:** a rope with floats between two posts (`client/src/payload/gate.ts`), and a sign that counts down. There is no big number in the middle of the screen, because the tub is there. The clock of the round is dim until GO!.
- **Cost if wrong:** small. The time, the start of both teams and the place of the gate are four numbers in `payload/config.ts`.

## Fourth fighter (2027-01-01)

### D-HU-1: on trial in the test build first
- **Own folder:** her model, picture and setup are in `packages/client/src/trial`. Only dev and test builds load it (`main.ts`), and `assertOnlyReleased` stops every other build that contains the folder.
- **Solo only:** the server and the accounts know three fighters, and that stays so. Whoever picks her keeps the equipped fighter in the profile; `trying` lies on top of it in memory and is gone after a reload. Rooms get the equipped fighter. Her matches send no result and no statistics.
- **Belt:** in a match, the mesh with the material `Belt` gets the colour of the player. In the menus it stays blue.
- **For a look at all colours:** `?bots=skunk` makes every bot her, only in dev and test builds.
- **Cost if wrong:** small. When she becomes a part of the game, her item moves into `CATALOG`, and the server and the database learn her name.

### D-HU-2: her moves come from the design file
- **Joint turns, no clips:** bow, warning, spray, bumped, slipping, fall and win lie on top of Idle and Walking. The angles are in `trial/moves.json`, just as Yammie made them, and `render/fighterMoves.ts` picks one at a time: fall, win, bumped, warning or spray, slipping.
- **Slipping on the other three:** while they walk, their arms are held as in Idle, or the swing hides the pose.
- **In the live build** nobody has moves of this kind, so the three fighters look as always.
- **Cost if wrong:** small. Everything is only drawn, the match does not know it.

### D-HU-3: Pardon Me on screen
- **The fan is the area that is hit**, to the centimetre (`test/sprayFx.test.ts` checks the picture against the rule). It keeps the heading of the tap and goes with her when she is pushed. The spray takes its place at the release for 0.16 s. A fall cancels it.
- **Stars** over whoever slips: 36 x 15 px on every screen, three, two, one, always in front. Nothing blinks, so it is the same with reduced motion.
- **Whose stars:** they sit on a dark plate of 42 x 21 px with a 2 px rim in the color of the owner's ring, in the middle over the owner and 4 px above the top of the drawn figure, tail included. Where the plate would cover another fighter it goes up, just enough to be 4 px above them. Where two plates meet, the higher player number stays below and the other is 2 px above it. It never goes sideways. At the top of the screen it stops 4 px inside, even over a fighter.
- **No jumping:** a plate goes up at once, and comes down only after it could have done so for 0.3 s. Somebody it went over counts as in the way until they are 6 px off. So two fighters at the edge of touching lift it once. Cost: in a fast scramble a plate may stay up 0.3 s longer than needed. Whoever falls is no longer in the way.
- **One puff** on the release. It is a file of its own on trial; with a release it belongs into `effects.m4a`.
- **Before she may go online:** your own fighter is drawn a little ahead of the server there, so her own fan may slide away just before the release. She is in no online room today.
- **Cost if wrong:** small, it is only drawn.

### D-HU-4: your own ring in front of the others, on trial
- **What:** the near 120 degrees of your own white ring are drawn once more over all fighters, at full strength and in the same place. In a pile, somebody in front of you (her tail most of all) can hide the whole ring.
- **Only in dev and test builds**, because it changes what every player sees with every fighter. To release it, take away the condition in `render/players.ts`.
- **Not while you drop**, or it would shine through the floor. At least 2 pixels thick down to a screen of 320 x 568 (`test/ownRing.test.ts`).
- **Big Splash** has rings of its own and stays as it is.
- **Cost if wrong:** small. It is one mesh, and the match does not know it.
