/** Seeded 4-player matches with every fighter in them, for the sims that compare how often each of them wins. */
import { BotController } from "../../src/bots/bot";
import { arenaView, floorSafety, predict } from "../../src/bots/scoring";
import { enduranceMult, powerMult, type FighterId } from "../../src/characters";
import { CONFIG } from "../../src/config";
import { applyRadialImpulse } from "../../src/physics";
import { createMatch, step } from "../../src/simulation";
import { isShelled } from "../../src/skills";
import { SkillPhase, type BotDifficulty, type Inputs, type MatchState, type Player, type PlayerInput } from "../../src/types";

const MAX_MS = 240_000;
const FIGHTERS: FighterId[] = ["skunk", "elephant", "monkey", "turtle"];
/** About how fast a fighter runs, m/s. */
const RUN = 6;
const DASH_SPEED = CONFIG.DASH_DISTANCE / (CONFIG.DASH_DURATION_MS / 1000);
/** Center to center when two fighters touch, plus a little. */
const TOUCH = 0.9;

/** Ground Slam, in very good hands: only at a rival this close, with a hole within this many meters behind them. */
const SLAM_CLOSE = 1.3;
const SLAM_FLOOR_BEHIND = 3.5;

type StrongFighter = "skunk" | "monkey" | "elephant";
const standing = (p: Player) => p.alive && p.fallingMs < 0;

/**
 * A stand-in for a very good player. It moves like a bot, but uses its skill the moment a rival is within reach
 * and then runs straight at that rival. Pardon Me and Ground Slam also never miss (see `playFourFighters`).
 */
class StrongPlayer {
  target: string | null = null;
  private readonly bot: BotController;
  private chargeUntilMs = -1;

  constructor(readonly playerId: string, private readonly fighter: StrongFighter, level: BotDifficulty, seed: number) {
    this.bot = new BotController(playerId, level, seed);
  }

  input(s: MatchState, seq: number): PlayerInput {
    const asBot = this.bot.input(s, seq);
    const me = s.players.find((p) => p.id === this.playerId)!;
    if (!me.alive) return asBot;
    const out = { ...asBot, skill: false };
    if (!standing(me)) return out;

    const view = arenaView(s, CONFIG.BOT_WEIGHTS.hard.warnSenseMs);
    const ready = me.skillPhase === SkillPhase.NONE && me.skillCooldownMs <= 0 && me.hitStunMs <= 0;
    const nearest = (ok: (o: Player) => boolean) => {
      let best: { o: Player; dist: number } | null = null;
      for (const o of s.players) {
        const dist = Math.hypot(o.x - me.x, o.z - me.z);
        if (o !== me && standing(o) && !isShelled(o) && ok(o) && dist < (best?.dist ?? Infinity)) best = { o, dist };
      }
      return best;
    };
    /** Toward where the rival will be in `sec`. */
    const toward = (o: Player, sec: number) => {
      const x = o.x + o.vx * sec - me.x;
      const z = o.z + o.vz * sec - me.z;
      const dist = Math.hypot(x, z) || 1;
      return { dirX: x / dist, dirZ: z / dist, dist };
    };
    const charge = ({ o, dist }: { o: Player; dist: number }, leadSec: number): PlayerInput => {
      const { dirX, dirZ } = toward(o, leadSec);
      const at = predict(me, dirX, dirZ, Math.min(0.5, Math.max(0.1, (dist - TOUCH) / RUN)));
      return floorSafety(view, at.x, at.z, 300) > 0 ? { ...out, dirX, dirZ } : out;
    };

    if (this.fighter === "skunk") {
      const rival = ready ? nearest((o) => o.slipMs <= 0) : null;
      if (rival && rival.dist <= CONFIG.SPRAY_REACH && floorSafety(view, me.x, me.z, 900) > 0.5) {
        this.target = rival.o.id;
        const { dirX, dirZ } = toward(rival.o, 0);
        return { seq, dirX: -dirX, dirZ: -dirZ, skill: true }; // her fan points behind her
      }
      const slipping = nearest((o) => o.slipMs > 0);
      return slipping ? charge(slipping, Math.min(0.4, slipping.dist / RUN) * 0.7) : out;
    }

    if (this.fighter === "elephant") {
      const rival = nearest(() => true);
      if (ready && rival && floorSafety(view, me.x, me.z, CONFIG.SLAM_WINDUP_MS + 500) > 0.5) {
        const holeBehind = (o: Player) => {
          const { dirX, dirZ } = toward(o, 0);
          for (let m = 0; m < SLAM_FLOOR_BEHIND; m += 0.1) if (floorSafety(view, o.x + dirX * m, o.z + dirZ * m, 0) < 0) return true;
          return false;
        };
        const victim = nearest((o) => Math.hypot(o.x - me.x, o.z - me.z) <= SLAM_CLOSE && holeBehind(o));
        if (victim) {
          this.target = victim.o.id;
          this.chargeUntilMs = s.timeMs + CONFIG.SLAM_WINDUP_MS + 1000;
          return { ...out, skill: true };
        }
      }
      const isAfter = rival && ((ready && rival.dist < 4) || s.timeMs <= this.chargeUntilMs);
      return isAfter ? charge(rival, Math.min(0.4, rival.dist / RUN) * 0.7) : out;
    }

    const rival = nearest(() => true);
    if (!rival) return out;
    const lead = rival.dist / DASH_SPEED;
    const { dirX, dirZ, dist } = toward(rival.o, lead);
    const stop = Math.max(0, dist - TOUCH);
    if (ready && rival.dist < CONFIG.DASH_DISTANCE - 0.3 && floorSafety(view, me.x + dirX * stop, me.z + dirZ * stop, 900) > 0.5) {
      this.chargeUntilMs = s.timeMs + CONFIG.DASH_DURATION_MS + 1000;
      return { seq, dirX, dirZ, skill: true };
    }
    return s.timeMs <= this.chargeUntilMs ? charge(rival, lead) : out;
  }
}

interface Players {
  /** Plays like a very good player. */
  strong?: StrongFighter;
  /** Never uses its skill. */
  resting?: FighterId;
  /** Who takes part. With three, they take turns to be in a match twice, but never the strong one. */
  cast?: readonly FighterId[];
}

/**
 * Every fighter gets every spawn slot equally often, and everyone plays as a bot of `level`, except the `strong`
 * one. Returns each fighter's share of the matches that had a winner, and how often Pardon Me was used and hit.
 */
export function playFourFighters(level: BotDifficulty, matches: number, seedBase: number, { strong, resting, cast = FIGHTERS }: Players = {}) {
  const twice = cast.length < 4 ? cast.filter((f) => f !== strong) : [];
  const wins: Record<FighterId, number> = { skunk: 0, elephant: 0, monkey: 0, turtle: 0 };
  let sprays = 0;
  let hits = 0;
  for (let k = 1; k <= matches; k++) {
    const seed = seedBase + k;
    const four = twice.length > 0 ? [...cast, twice[Math.floor(k / 8) % twice.length]!] : cast;
    const seats = four.map((_, i) => four[(i + k) % 4]!);
    if (k % 8 >= 4) seats.reverse(); // the neighbors change sides too
    let s = createMatch(seed, seats.map((character, i) => ({ id: `p${i}`, nickname: `Bot ${i}`, character, isBot: true })));
    const players = seats.map((fighter, i) => {
      const botSeed = seed * 1013 + i * 17 + 1;
      return fighter === strong ? new StrongPlayer(`p${i}`, strong, level, botSeed) : new BotController(`p${i}`, level, botSeed);
    });
    const star = players.find((p) => p instanceof StrongPlayer) as StrongPlayer | undefined;
    for (let seq = 1; !s.result && s.timeMs < MAX_MS; seq++) {
      const inputs: Inputs = {};
      for (const p of players) inputs[p.playerId] = p.input(s, seq);
      for (const p of s.players) if (p.alive && p.character === resting) inputs[p.id] = { ...inputs[p.id]!, skill: false };
      const { state, events } = step(s, inputs);
      s = state;
      for (const e of events) {
        if (e.type !== "sprayImpact" && e.type !== "slamImpact") continue;
        const isSpray = e.type === "sprayImpact";
        if (isSpray) {
          sprays++;
          hits += e.hitIds.length;
        }
        if (e.playerId !== star?.playerId || e.hitIds.length > 0) continue;
        const missed = s.players.find((p) => p.id === star.target);
        if (!missed || !standing(missed)) continue;
        if (isSpray) {
          missed.slipMs = CONFIG.SLIP_MS;
          hits++;
        } else if (!isShelled(missed)) {
          const speed = (CONFIG.SLAM_KNOCK_SPEED * powerMult("elephant")) / enduranceMult(missed.character);
          applyRadialImpulse(missed, e.x, e.z, speed, CONFIG.HIT_STUN_MS, e.playerId, s.timeMs);
        }
      }
    }
    const winner = s.result?.winnerId;
    if (winner) wins[seats[Number(winner.slice(1))]!]++;
  }
  const decided = FIGHTERS.reduce((n, f) => n + wins[f], 0);
  const share = (f: FighterId) => wins[f] / decided;
  const text =
    `${cast.map((f) => `${f} ${(share(f) * 100).toFixed(1)}%`).join(", ")}; draws ${matches - decided}; ` +
    (sprays > 0 ? `${(sprays / matches).toFixed(1)} sprays per match, ${((hits / sprays) * 100).toFixed(0)} rivals hit per 100` : "no sprays");
  return { share, hits, text };
}
