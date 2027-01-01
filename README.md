# Splash Sumo

**Sumo in a volcano.** 90-second matches, one thumb, send a link and play.
Up to 4 players stand on basalt tiles over a lava lake. The floor cracks and melts tile by tile, and you shove each other in. Last one standing wins.

> Portfolio project by **Weerawish (Ben)**: a Product Owner shipping a real-time multiplayer browser game with AI coding agents.
> **📄 Read the [product case study](docs/portfolio/CASE-STUDY.md)**: the problem, key decisions, data and playtests. Full spec: [`SPEC.md`](SPEC.md) · build decisions: [`DECISIONS.md`](DECISIONS.md).

![A Splash Sumo match](docs/portfolio/img/05-match.jpg)

## Play it here

[**Play Splash Sumo**](https://bestwwr.github.io/splash-sumo/): solo vs bots and online play with friends are both live.

## Status

| Milestone | Scope | Status |
|---|---|---|
| 1 · Core loop (local) | Shared deterministic sim, hex arena, collapse, shove, elimination, joystick + keyboard, 3 dummies | ✅ Live |
| 2 · Online | Cloudflare Workers + Durable Objects, private rooms, server snapshots + interpolation, local-player prediction, reconnection | ✅ Live |
| 3 · Characters & bots | Magma Tank / Ember Dash / Iron Gramp (elephant, monkey, turtle) with portrait art and skills, ember spirits, eruption, bot difficulties, solo Quick Play screens | ✅ Live (solo Quick Play) |
| Big Splash | Second mode, 3 vs 3 against bots: push the duck tub to the finish, then defend. Pick its map in Quick Play | ✅ Live (solo) |
| 4 · Polish & launch | Art, audio, PWA, analytics, itch.io | ⏳ |

## Play with friends

Home → **Play with friends** → **Create room**, then share the link or the room code. Up to 4 players; bots fill any empty slots.

## Accounts

Everyone plays as a **guest** right away: the game makes a private account in the background, so stats and items are kept with no sign-up. **Profile → Continue with Google** keeps that account on any device (13+; Apple later). Profile also has Log out and Delete account. Privacy: [`/privacy.html`](packages/client/public/privacy.html).

Backend: Supabase (Postgres + Auth). Schema and functions are in `supabase/migrations/`; see [`supabase/README.md`](supabase/README.md). Without Supabase configured (or reachable) the game is fully playable, just without saved stats.

## Sound

Off on your first visit: tap the speaker to turn it on, and the game remembers your choice. All sounds are CC0; creators and links are in [`docs/audio-sources.md`](docs/audio-sources.md).

## Analytics

Anonymous play counts go to PostHog, only when a project key is set. No key, a blocked request or no connection never affects the game. What is counted, how the launch targets are calculated and how to switch it on: [`docs/analytics.md`](docs/analytics.md).

## Run it

```bash
pnpm install
pnpm dev          # client on http://localhost:5173 (plus a Network URL for phones) and local server on :8787
pnpm test         # shared simulation unit tests
pnpm typecheck
pnpm build
pnpm deploy:staging   # staging Worker splash-sumo-staging (client + server, TEST badge); deploy freely
pnpm deploy:prod      # prod Worker splash-sumo; only with maintainer approval
```

To test online play locally, use two browser windows on different origins (e.g. `localhost:5173` and `127.0.0.1:5173`): tabs on one origin share a player token.

**Controls:** phone: drag anywhere on the left half to move. Desktop: WASD / arrow keys.

## Layout

```
packages/
  shared/   pure deterministic simulation (no DOM, no Date.now, seeded RNG); used by client and server
    src/    config · rng · hex · characters · types · physics · collapse · simulation
    test/   hex, rng, physics/shove, collapse schedule, simulation, recorded matches
  client/   Vite + Three.js
    src/    render/ (scene, arena, lava, players, fx) · input/ · ui/ · game/ (local loop, dummy AI)
```
