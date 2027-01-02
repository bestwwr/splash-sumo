/**
 * Match view: renders any MatchSource (local sim or network) and drives HUD, FX, haptics and results.
 * Free of networking and sim timing; sources own both.
 */
import * as THREE from "three";
import { CONFIG, Phase, SKILL_OF, SkillPhase, cooldownOf, hexKey, worldToHex, type MatchResult, type MatchState, type SimEvent } from "@splash-sumo/shared";
import type { GameScene } from "../render/scene";
import { thrownBy, type SlamImpact } from "../render/groundSlam";
import { createPlayers, type PlayersView } from "../render/players";
import type { Controls } from "../input/input";
import type { Hud } from "../ui/hud";
import { SKILL_INFO } from "../meta/catalog";
import type { MatchSource } from "./matchSource";
import type { XpPanelInput } from "../ui/xpPanel";
import { createMatchCues } from "../audio/matchCues";
import type { Sound } from "../audio/sound";
import type { MatchPerf } from "../analytics/analytics";
import { fpsStats } from "../analytics/fps";
import type { FirstMatchHelp } from "./firstMatchHelp";

/** Bumps come in quick runs: the phone gives at most one short pulse in this time (ms). */
const BUMP_PULSE_GAP_MS = 500;

export interface MatchViewOptions {
  subtitle: (r: MatchResult) => string;
  /** Called once when the match result is known (before the results screen's delay). */
  onResult?: (r: MatchResult, perf: MatchPerf) => void;
  /** Called right after the results screen is shown. */
  afterResults?: () => void;
  /** The XP card to show with the results (read when they appear, so late updates are not lost). */
  xp?: () => XpPanelInput | undefined;
  actions: Array<{ id: string; label: string; onClick: () => void }>;
  /** Sound effects and music (optional: the match never depends on them). */
  sound?: Sound;
  /** The short lines a new player sees in their first match (optional). */
  help?: FirstMatchHelp;
}

export function runMatchView(gs: GameScene, controls: Controls, hud: Hud, source: MatchSource, opts: MatchViewOptions) {
  const localId = source.localId;
  let state = source.frame().cur;
  const players: PlayersView = createPlayers(state.players, localId, (at) => gs.fx.dust(at));
  gs.scene.add(players.group);
  gs.skillFx.reset();
  hud.setPlayers(state.players, localId);
  hud.setVisible(true);
  hud.hideResults();

  const tileIdx = new Map(state.tiles.map((t, i) => [hexKey(t.q, t.r), i]));
  const groundY = (x: number, z: number) => {
    const h = worldToHex(x, z);
    const i = tileIdx.get(hexKey(h.q, h.r));
    return i === undefined ? -0.6 : gs.arena.surfaceHeight(i);
  };

  controls.setEnabled(true);
  const cues = opts.sound ? createMatchCues(opts.sound, localId) : null;
  const help = opts.help?.start({ localId, camera: gs.camera, hud, controls }) ?? null;

  let last = performance.now();
  let lastPulse = -Infinity;
  let lastShown: number | string | null = null;
  let running = true;
  let raf = 0;
  let resultsScheduled = false;
  const frameTimes: number[] = [];
  let fpsTimer = 0;
  /** Whole-match counters for analytics (Appendix B). */
  const allFrameTimes: number[] = [];
  const used = { skillsUsed: 0, rocksThrown: 0, rocksHit: 0 };

  /** Show the results screen once (a matchEnd event and the RESULTS-phase fallback can both ask). */
  function scheduleResults(result: MatchResult, st: MatchState, delayMs: number) {
    if (resultsScheduled) return;
    resultsScheduled = true;
    opts.onResult?.(result, { ...fpsStats(allFrameTimes), ...used });
    controls.setEnabled(false);
    window.setTimeout(() => {
      if (!running) return;
      hud.showResults(result, st.players, localId, opts.actions, opts.subtitle(result), opts.xp?.());
      cues?.results(result);
      opts.afterResults?.();
    }, delayMs);
  }

  /** The slam that has thrown your own fighter ahead of time; its event must not throw it again. */
  let ownThrow: SlamImpact | null = null;

  /** `sinceMs`: from these events to the moment that is drawn, below 0 when the picture is not there yet. */
  function handleEvents(events: SimEvent[], state: MatchState, sinceMs: number) {
    for (const e of events) {
      switch (e.type) {
        case "hit": {
          const a = state.players.find((p) => p.id === e.attackerId)!;
          const v = state.players.find((p) => p.id === e.victimId)!;
          const mid = new THREE.Vector3((a.x + v.x) / 2, 0, (a.z + v.z) / 2);
          gs.fx.bonk(mid, e.strength);
          players.squash(a.id, v.x - a.x, v.z - a.z);
          players.squash(v.id, a.x - v.x, a.z - v.z);
          if ((a.id === localId || v.id === localId) && last - lastPulse >= BUMP_PULSE_GAP_MS) {
            lastPulse = last;
            navigator.vibrate?.(25);
          }
          break;
        }
        case "slamImpact":
          for (const id of thrownBy(e, state.players)) {
            if (id !== localId || e !== ownThrow) players.thrown(id, e.x, e.z, Math.min(0, sinceMs));
          }
          break;
        case "eliminated": {
          const p = state.players.find((q) => q.id === e.playerId)!;
          gs.fx.poof(new THREE.Vector3(p.x, 0, p.z));
          if (p.id === localId) {
            gs.shake("fall");
            navigator.vibrate?.([60, 40, 90]);
            hud.banner("You fell in the lava!", 2200);
          } else hud.banner(`${p.nickname} is out!`, 1400);
          break;
        }
        case "eruptionIncoming":
          hud.banner("ERUPTION! Get out of the circles!", 2200, true);
          break;
        case "suddenDeath":
          hud.banner("SUDDEN DEATH!", 2200);
          gs.shake("suddenDeath");
          break;
        case "matchEnd":
          if (e.result.winnerId) players.won(e.result.winnerId);
          scheduleResults(e.result, state, CONFIG.RESULTS_DELAY_MS);
          break;
        case "skillUsed":
          if (e.playerId === localId) used.skillsUsed++;
          break;
        case "lavaRockThrown":
          if (e.fromId === localId) used.rocksThrown++;
          break;
        case "rockImpact":
          if (e.fromId === localId && e.hitIds.length > 0) used.rocksHit++;
          break;
        case "edgeShrink":
        case "fall":
          break;
      }
    }
  }

  function frame(now: number) {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    let dtMs = now - last;
    last = now;
    if (dtMs > 250) dtMs = 250; // tab was hidden; don't fast-forward
    const dtSec = dtMs / 1000;

    const input = controls.read();
    const events = source.advance(dtMs, input);
    const f = source.frame();
    state = f.cur;
    const thrownNow = source.ownThrow?.();
    if (thrownNow) {
      ownThrow = thrownNow;
      players.thrown(localId, thrownNow.x, thrownNow.z);
    }
    for (const batch of events) {
      for (const ev of batch.events) gs.skillFx.onEvent(ev, batch.state);
      handleEvents(batch.events, batch.state, f.renderTimeMs - batch.state.timeMs);
      cues?.events(batch.events, batch.state);
      help?.events(batch.events);
    }

    // Rejoined into a finished match: no matchEnd event will ever arrive, so go by the state itself.
    // Online, the interpolated frame can reach RESULTS before the matchEnd event is drained, so keep the same delay.
    if (!resultsScheduled && state.phase === Phase.RESULTS && state.result) scheduleResults(state.result, state, CONFIG.RESULTS_DELAY_MS);

    const n = source.countdown();
    if (n !== lastShown) {
      hud.countdown(n);
      cues?.countdown(n);
      lastShown = n;
    }
    cues?.frame(state);

    const t = now / 1000;
    gs.arena.update(state.tiles, f.renderTimeMs, t);
    players.update(f.prev.players, state.players, f.alpha, t, dtSec, groundY);
    gs.skillFx.update(state, f.renderTimeMs, dtSec, f.prev.players, f.alpha);
    const me = state.players.find((p) => p.id === localId);
    if (!me) {
      // Not a participant (spectating): no skill button.
      controls.setEnabled(false);
    } else if (me.alive) {
      const sk = SKILL_OF[me.character];
      const total = cooldownOf(sk);
      const busy = me.skillPhase !== SkillPhase.NONE;
      controls.setSkillState({ label: SKILL_INFO[sk].name, cooldownFrac: me.skillCooldownMs / total, ready: me.skillCooldownMs <= 0 && !busy });
    } else {
      controls.setSkillState({ label: "THROW", cooldownFrac: me.rockCooldownMs / CONFIG.ROCK_COOLDOWN_MS, ready: me.rockCooldownMs <= 0 });
    }
    help?.frame({ dtMs, state, countingDown: typeof n === "number", steering: input.dirX !== 0 || input.dirZ !== 0 });
    gs.updateLava(t);
    hud.update(state.players, state.timeMs, state.suddenDeath);
    gs.render(dtSec, players);

    // FPS readout (avg over 0.5 s). The whole match is kept for analytics (§4.5).
    allFrameTimes.push(dtMs);
    frameTimes.push(dtMs);
    fpsTimer += dtMs;
    if (fpsTimer >= 500) {
      const avg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
      hud.setFps(1000 / avg);
      frameTimes.length = 0;
      fpsTimer = 0;
    }
  }
  raf = requestAnimationFrame(frame);

  /** Tear down this match: loop, scene objects, FX, HUD, results, input. */
  function stop() {
    running = false;
    cues?.stop();
    help?.stop();
    cancelAnimationFrame(raf);
    gs.scene.remove(players.group);
    players.dispose();
    gs.skillFx.reset();
    source.dispose();
    hud.hideResults();
    hud.countdown(null);
    hud.setVisible(false);
    controls.setEnabled(false);
  }

  return { stop };
}
