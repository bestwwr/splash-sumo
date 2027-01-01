/**
 * Turns what happens in a match into sounds. Reads only events and state the screen already shows;
 * nothing here is needed to play.
 */
import { CONFIG, Phase, SkillPhase, TileState, hexKey, hexToWorld, isShelled, worldToHex, type MatchResult, type MatchState, type Player, type SimEvent } from "@splash-sumo/shared";
import type { Sound, Stop } from "./sound";
import { TIER } from "./voices";

export interface MatchCues {
  /** The big 3, 2, 1, GO! changed. */
  countdown(n: number | "GO!" | null): void;
  events(events: SimEvent[], state: MatchState): void;
  /** Once per rendered frame, after events() and countdown(). */
  frame(state: MatchState): void;
  /** The standings just appeared. */
  results(r: MatchResult): void;
  /** Leaving or replaying: cut everything. */
  stop(): void;
}

/** The puff of Pardon Me. Only a fighter on trial brings it (src/trial). */
let puff: AudioBuffer | null = null;
export function offerPuff(sound: AudioBuffer): void {
  puff = sound;
}

/** Within this many metres a rival counts as nearby. */
const NEAR_M = 3.5;
const FAR_DB = -8;
const SAME_HIT_MS = 100;
const CRACK_GAP_MS = 300;
/** Older than this, a warning was missed (tab was hidden, rejoined): stay quiet. */
const STALE_MS = 400;

export function createMatchCues(sound: Sound, localId: string): MatchCues {
  let musicOn = false;
  let ended = false;
  let outcomePlayed = false;
  let rumble: Stop | null = null;
  /** `seen`: the wind-up has shown up in the state (online, the event can come a moment before it). */
  const windups = new Map<string, { stop: Stop; seen: boolean }>();
  let counting = false;
  const lastHit = new Map<string, number>();
  let tiles: TileState[] | null = null;
  let lastCrackMs = -Infinity;

  /** How loud and how important something at (x, z) is to the local player. Spirits and spectators listen from the middle. */
  function place(state: MatchState, x: number, z: number) {
    const me = state.players.find((p) => p.id === localId);
    const d = me?.alive ? Math.hypot(x - me.x, z - me.z) : Math.hypot(x, z);
    return d <= NEAR_M ? { tier: TIER.NEARBY, db: 0 } : { tier: TIER.DISTANT, db: FAR_DB };
  }
  /** Your own actions come through at full level. */
  const by = (state: MatchState, p: Player) => (p.id === localId ? { tier: TIER.MINE, db: 0 } : place(state, p.x, p.z));

  function stopWindup(id: string) {
    windups.get(id)?.stop();
    windups.delete(id);
  }
  function stopRumble() {
    rumble?.();
    rumble = null;
  }
  function startMusic() {
    if (musicOn || ended) return;
    musicOn = true;
    sound.startMusic();
  }

  function onEvent(e: SimEvent, state: MatchState) {
    const player = (id: string) => state.players.find((p) => p.id === id);
    switch (e.type) {
      case "hit": {
        const a = player(e.attackerId);
        const v = player(e.victimId);
        if (!a || !v) return;
        const pair = [a.id, v.id].sort().join();
        if (state.timeMs - (lastHit.get(pair) ?? -Infinity) < SAME_HIT_MS) return;
        lastHit.set(pair, state.timeMs);
        const at = a.id === localId || v.id === localId ? by(state, player(localId)!) : place(state, (a.x + v.x) / 2, (a.z + v.z) / 2);
        if (isShelled(v)) sound.play("shellBounce", at);
        // A brush is about 8 dB softer than a full charge.
        else sound.play("hit", { ...at, db: at.db - 8 * (1 - Math.min(1, e.strength / 6)) });
        return;
      }
      case "skillUsed": {
        const p = player(e.playerId);
        if (!p) return;
        const at = by(state, p);
        if (e.skill === "dash") sound.play("dash", at);
        else if (e.skill === "shell") sound.play("shell", at);
        else if (e.skill === "slam") {
          stopWindup(p.id);
          const threat = p.id !== localId && at.tier === TIER.NEARBY;
          windups.set(p.id, { stop: sound.play("slamWindup", threat ? { tier: TIER.WARNING, duck: true } : at), seen: false });
        }
        return;
      }
      case "slamImpact": {
        stopWindup(e.playerId);
        sound.play("slam", e.playerId === localId ? { tier: TIER.MINE } : place(state, e.x, e.z));
        return;
      }
      case "sprayImpact":
        if (puff) sound.play(puff, e.playerId === localId ? { tier: TIER.MINE } : place(state, e.x, e.z));
        return;
      case "fall": {
        const p = player(e.playerId);
        if (p) sound.play("fall", by(state, p));
        return;
      }
      case "eliminated": {
        const p = player(e.playerId);
        if (p) sound.play("lava", p.id === localId ? { tier: TIER.MINE } : place(state, p.x, p.z));
        return;
      }
      case "lavaRockThrown":
        if (e.fromId === localId) sound.play("throw", { tier: TIER.MINE });
        return;
      case "rockImpact": {
        const at = place(state, e.x, e.z);
        sound.play("rock", e.hitIds.length ? at : { ...at, db: at.db - 8 });
        return;
      }
      case "eruptionIncoming": {
        stopRumble();
        const late = CONFIG.ERUPTION_TELEGRAPH_MS - (e.impactAtMs - state.timeMs);
        rumble = sound.play("rumble", { tier: TIER.WARNING, duck: true, from: late / 1000 });
        return;
      }
      case "eruptionImpact":
        stopRumble();
        sound.play("bombs", { tier: TIER.WARNING, duck: true });
        return;
      case "suddenDeath":
        sound.play("suddenDeath", { tier: TIER.WARNING, duck: true });
        return;
      case "matchEnd":
        end();
        return;
      case "edgeShrink": // its tiles crack one by one, see frame()
        return;
    }
  }

  function end() {
    if (ended) return;
    ended = true;
    stopRumble();
    for (const id of [...windups.keys()]) stopWindup(id);
    sound.stopMusic(0.25);
  }

  /** One crack when a floor tile starts to go: always for the one you stand on, at most one per 300 ms for the rest. */
  function cracks(state: MatchState) {
    const before = tiles;
    tiles = state.tiles.map((t) => t.state);
    if (!before) return;
    const me = state.players.find((p) => p.id === localId);
    const h = me?.alive && me.fallingMs < 0 ? worldToHex(me.x, me.z) : null;
    const under = h && hexKey(h.q, h.r);
    let nearest: { tier: (typeof TIER)["NEARBY"] | (typeof TIER)["DISTANT"]; db: number } | null = null;
    for (const [i, t] of state.tiles.entries()) {
      if (t.state !== TileState.WARNING || before[i] === TileState.WARNING || state.timeMs - t.changedAtMs > STALE_MS) continue;
      if (hexKey(t.q, t.r) === under) {
        sound.play("crack", { tier: TIER.WARNING, duck: true });
        lastCrackMs = state.timeMs;
        return;
      }
      const w = hexToWorld(t);
      const at = place(state, w.x, w.z);
      if (!nearest || at.db > nearest.db) nearest = at;
    }
    if (!nearest || state.timeMs - lastCrackMs < CRACK_GAP_MS) return;
    lastCrackMs = state.timeMs;
    sound.play("crack", { ...nearest, db: nearest.db - 4 });
  }

  return {
    countdown(n) {
      counting = n !== null;
      if (ended) return;
      if (n === "GO!") {
        sound.play("go");
        startMusic();
      } else if (n !== null) sound.play("tick");
    },
    events(events, state) {
      for (const e of events) if (!ended) onEvent(e, state);
    },
    frame(state) {
      if (state.phase === Phase.RESULTS) end();
      if (ended) return;
      if (state.phase === Phase.PLAYING && !counting) startMusic(); // rejoined a running match: no GO!
      for (const [id, w] of [...windups]) {
        const p = state.players.find((q) => q.id === id);
        const winding = p?.skillPhase === SkillPhase.WINDUP;
        if (!p?.alive || p.fallingMs >= 0 || (w.seen && !winding)) stopWindup(id);
        w.seen ||= winding;
      }
      cracks(state);
    },
    results(r) {
      end();
      if (outcomePlayed) return;
      outcomePlayed = true;
      const mine = r.placements.find((p) => p.playerId === localId);
      if (!mine || (r.draw && mine.place === 1)) sound.play("button", { db: 4 });
      else if (r.winnerId === localId) sound.playWin();
      else sound.play("lose");
    },
    stop() {
      ended = true;
      sound.stopAll();
    },
  };
}
