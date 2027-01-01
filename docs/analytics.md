# Analytics

Anonymous counts of how the game is played, sent to [PostHog](https://posthog.com). They exist to measure the four launch targets in [`SPEC.md`](../SPEC.md) 1.3 and to find problems. Decisions behind this: `DECISIONS.md`, D-AN-1 to D-AN-4.

## When it is on

Only when **both** are true: a PostHog project key was given to the build, and the build is `prod` or `staging`. Local development and pull request builds never send anything.

- Without a key the game makes no analytics request and stores no analytics ID.
- It is also off when the browser sends Global Privacy Control or Do Not Track, or when browser storage is blocked.
- Blocked, slow or offline: events wait in memory (at most 200), sending stops after 5 failures in a row, and the game carries on. Nothing waits for analytics.
- Every event carries `app_env` (`prod` or `staging`). **Every number below uses only `app_env = 'prod'`.**

## What is sent

| Event | When | Properties |
|---|---|---|
| `session_start` | First event of a session | `device_type` (touch/desktop) |
| `invite_opened` | The game was opened through an invite link | none |
| `room_created` | The player made a room | none |
| `room_joined` | The server let the player into a room | `via` (create/link/code) |
| `room_join_failed` | They could not get in | `via`, `reason` (full/in_progress/not_found/too_many/down) |
| `match_start` | A match started for this player: solo, online or Big Splash | `mode`, `character`, `bot_difficulty`, `humans_count`, `bots_count`, `match_number`, `is_rematch`, `via_invite` |
| `match_end` | The player's match ended | the match facts above without `is_rematch` and `via_invite`, plus `placement`, `draw`, `eliminated_by`, `duration_ms`, `winner_is_bot`, `fps_avg`, `fps_p10`, `skills_used`, `rocks_thrown`, `rocks_hit` |
| `rematch_clicked` | Play again was tapped | `mode` |
| `online_match_end` | **Game server**, once per finished online match | `humans_count`, `humans_connected`, `bot_difficulty`, `duration_ms`, `draw`, `winner_is_bot` |

`mode` is `solo`, `online` or `big_splash`. A Big Splash match sends the same events as a normal solo match, with these differences:

- `placement` is 1 when the player's team won and 2 when it lost. In a draw it is 1 and `draw` is true. `winner_is_bot` means the other team won.
- `bot_difficulty` and `eliminated_by` are missing: the bots adapt to the player, and everyone who falls comes back.
- `duration_ms` is the playing time of both rounds, without the 30 seconds before each one. `bots_count` is 5, and the rock counts are always 0.

Client events also carry `session_id` (random, one per session). `via_invite` means the player came to this room through an invite link.

**Never sent:** nickname, email, account ID, room code, age, page address, referrer, browser or device details, or free text. The list of allowed properties is enforced in code (`packages/client/src/analytics/events.ts`), so an unlisted property is dropped. There is no click or text capture, session recording or ad tracking: the game does not include PostHog's own library.

## Which ID, and why

Each browser gets a random ID (`splashsumo.analyticsId`) used only for analytics. Without some ID that lasts, unique players and day-7 returns cannot be counted.

- It is **not** the account ID and never reaches our own servers, so counts cannot be matched to an account.
- It is **not** the game's older anonymous ID, because that one doubles as the secret that lets a player rejoin a room.
- Log out, Delete account or clearing browser data ends it.
- Events are marked anonymous (`$process_person_profile: false`), so PostHog builds no player profile. Location lookup is off (`$geoip_disable`), and a placeholder replaces the real IP address on the stored event (`$ip: 0.0.0.0`).

## How each launch target is calculated

**These queries count all modes together, Big Splash too. To tell the modes apart, filter by mode:** in the four launch queries, add `AND properties.mode = 'big_splash'` next to `properties.app_env = 'prod'`, or `AND properties.mode != 'big_splash'` for the normal game alone. For numbers that only make sense in one mode, such as `placement`, `duration_ms` or `bot_difficulty`, always filter.

In PostHog, open **SQL editor**, paste a query and replace `2027-01-01` with the public launch date.

### 1. Unique players (target: 300 or more)

**Unique player** = one analytics ID that **started at least one match**, in any mode, in the 28 days from launch. Opening the game without playing does not count.

It counts browsers, not people. One person on a phone and a laptop is two; two people sharing a phone are one.

```sql
SELECT count(DISTINCT distinct_id) AS unique_players
FROM events
WHERE event = 'match_start' AND properties.app_env = 'prod'
  AND timestamp >= toDateTime('2027-01-01 00:00:00')
  AND timestamp < toDateTime('2027-01-01 00:00:00') + INTERVAL 28 DAY
```

### 2. Rematch rate (target: 40% or more)

**Rematch rate** = matches that were a rematch ÷ matches finished.

A match is a **rematch** when the same player starts it within **5 minutes** of their last result, in the same series: solo after solo, Big Splash after Big Splash, or the same stay in the same online room. Changing fighter in between still counts. In a room, everyone who plays the next match counts, not only whoever tapped the button. Taps on Play again that never lead to a match do not count.

```sql
SELECT round(100 * countIf(event = 'match_start' AND toString(properties.is_rematch) = 'true')
             / countIf(event = 'match_end'), 1) AS rematch_rate_percent
FROM events
WHERE event IN ('match_start', 'match_end') AND properties.app_env = 'prod'
  AND timestamp >= toDateTime('2027-01-01 00:00:00')
  AND timestamp < toDateTime('2027-01-01 00:00:00') + INTERVAL 28 DAY
```

### 3. Matches per session (target: 3 or more)

**Matches per session** = the average number of matches started, over sessions with at least one match. A **session** ends after 30 minutes without any event. Read the median and the share with 3 or more too, because a few very long sessions can lift an average.

```sql
SELECT round(avg(matches), 2) AS average, median(matches) AS median_matches,
       round(100 * countIf(matches >= 3) / count(), 1) AS percent_with_3_or_more
FROM (
  SELECT toString(properties.session_id) AS session, count() AS matches
  FROM events
  WHERE event = 'match_start' AND properties.app_env = 'prod'
    AND timestamp >= toDateTime('2027-01-01 00:00:00')
    AND timestamp < toDateTime('2027-01-01 00:00:00') + INTERVAL 28 DAY
  GROUP BY session
)
```

### 4. Back on day 7 (target: 10% or more)

**Day-7 return** = of the players whose first match was at least 8 days ago, the share who started a match between **168 and 192 hours** (day 7) after their first one. Newer players are left out until their day 7 has passed. The first useful number appears 8 days after launch.

```sql
SELECT count() AS players_measured,
       round(100 * countIf(arrayExists(t -> t >= first_match + INTERVAL 168 HOUR
                                        AND t < first_match + INTERVAL 192 HOUR, matches)) / count(), 1) AS day_7_percent
FROM (
  SELECT distinct_id, min(timestamp) AS first_match, groupArray(timestamp) AS matches
  FROM events
  WHERE event = 'match_start' AND properties.app_env = 'prod'
    AND timestamp >= toDateTime('2027-01-01 00:00:00')
  GROUP BY distinct_id
)
WHERE first_match < now() - INTERVAL 8 DAY
```

### Invite funnel: opened, joined, played

```sql
SELECT countIf(did_open) AS opened, countIf(did_open AND did_join) AS joined,
       countIf(did_open AND did_join AND did_play) AS played
FROM (
  SELECT distinct_id,
         countIf(event = 'invite_opened') > 0 AS did_open,
         countIf(event = 'room_joined' AND properties.via = 'link') > 0 AS did_join,
         countIf(event = 'match_start' AND toString(properties.via_invite) = 'true') > 0 AS did_play
  FROM events
  WHERE properties.app_env = 'prod' AND timestamp >= toDateTime('2027-01-01 00:00:00')
  GROUP BY distinct_id
)
```

## How far to trust the numbers

- **Blocked analytics:** ad blockers and privacy signals hide some players, so counts are a lower limit. To estimate how many for online play, compare client `match_end` events (`mode = 'online'`) with the sum of `humans_connected` on `online_match_end`.
- **iPhone Safari** may clear a site's storage after 7 days without a visit. A returning player then looks new, which raises unique players and lowers day-7 returns.
- **Small samples:** with 300 players, a day-7 result of 10% is about 30 people, so read it as roughly 7% to 14%.
- A crash or a closed tab mid-match leaves a `match_start` without a `match_end`.
- PostHog removes rare duplicates from retried requests after a while, not at once.

## Switching it on

1. Create a free PostHog account and choose the **EU** region. (For the US region, also set `POSTHOG_HOST` to `https://us.i.posthog.com` in steps 4 and 6, and correct the server location in `privacy.html`.)
2. In **Settings → Project**, check that **Discard client IP data** is on. Session replay and autocapture can stay off.
3. Copy the **project key**. It starts with `phc_`. It can only send events and is visible in any website that uses it, so it is not a secret. A key starting with `phx_` or `phs_` **is** a secret: the build refuses it.
4. On GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**, name `POSTHOG_KEY`, value the project key.
5. Publish the client (the next build of `main`). The privacy page must go live at the same time or earlier.
6. Optional, for `online_match_end`: in `packages/server`, run `wrangler secret put POSTHOG_KEY`, paste the key, then deploy the server.

To test on the staging site, put `VITE_POSTHOG_KEY` in `packages/client/.env.staging.local` (git-ignored). Its events arrive labelled `staging`. To switch analytics off, delete the variable and publish again.
