/**
 * A bot for the payload mode. It gives the same PlayerInput as a player, and it works like the bots of today's game
 * (../bots/bot.ts): it rates 17 ways to move, its level decides how many mistakes it makes, and what it decides
 * only happens after its reaction time. New is that it plays for its team:
 *
 * 1. Teammates are no targets, and neither is a rival who has just come back.
 * 2. It goes to the tub when one more body there changes how fast it rolls. Otherwise it goes for a rival there.
 * 3. It leaves the player room: when they are at the tub, it takes the other side of it.
 * 4. It shoves rivals away from the tub and toward the nearest hole.
 * 5. It saves its skill for rivals at the tub or next to a hole.
 * 6. It follows the path, also on its way back, and never waits where its rivals come back.
 * 7. When the time runs out, everyone goes to the tub.
 * 8. In the set-up, it stays near its start place and saves its skill.
 *
 * Pure and deterministic: its only randomness is its own RngState.
 */
import { arenaView, edgeInfo, floorSafety, isStanding, predict, scoreDirection, type ArenaView, type BotWeights } from "../bots/scoring";
import { maxSpeed, SKILL_OF } from "../characters";
import { CONFIG } from "../config";
import { isDashing } from "../physics";
import { nextFloat, nextRange, type RngState } from "../rng";
import { createMatch } from "../simulation";
import { isShelled } from "../skills";
import { SkillPhase, type BotDifficulty, type MatchState, type Player, type PlayerInput } from "../types";
import { PAYLOAD } from "./config";
import { metersAlong, pathPoint } from "./map";
import { timeLeft, type PayloadMatch } from "./match";
import type { PayloadRound } from "./round";
import { isSetup, startRow } from "./setup";
import { isProtected, type PayloadPlayer } from "./teams";
import { makesADifference } from "./tub";

interface Place {
  x: number;
  z: number;
}

/** Where the thumb points, and whether it taps the skill button. */
interface Move {
  dirX: number;
  dirZ: number;
  skill: boolean;
}

/** All that one decision goes by. */
interface Sight {
  me: PayloadPlayer;
  /** What today's rules for bots look at. The rivals are in it, but no teammates, no eruption and no rocks. */
  world: MatchState;
  view: ArenaView;
  rivals: Player[];
  tub: Place;
  /** Here it wants to be, and how much. Anywhere within `slack` meters of it is just as good. */
  goal: Place;
  pull: number;
  slack: number;
  /** This way it gets to shove the rivals at the tub. The longer, the more it wants to. */
  push: Place;
}

const { BOT } = PAYLOAD;
const IDLE: Move = { dirX: 0, dirZ: 0, skill: false };
const EMPTY_WORLD = createMatch(0, []);

export class PayloadBot {
  readonly playerId: string;
  readonly difficulty: BotDifficulty;
  private readonly rng: RngState;
  private readonly weights: BotWeights;
  private readonly reactionMs: number;
  /** Decided, but the reaction time is not over yet. */
  private queue: (Move & { atMs: number })[] = [];
  private active = IDLE;
  private nextThinkMs = Infinity;
  private last = IDLE;
  private wander: Place = { x: 0, z: 0 };
  private nextWanderMs = -Infinity;

  constructor(playerId: string, difficulty: BotDifficulty, seed: number) {
    this.playerId = playerId;
    this.difficulty = difficulty;
    this.rng = { rng: seed >>> 0 };
    this.weights = { ...CONFIG.BOT_WEIGHTS[difficulty], center: 0, chase: 0 };
    this.reactionMs = CONFIG.BOT_REACTION_MS[difficulty];
  }

  input(match: PayloadMatch, seq: number): PlayerInput {
    const now = match.round.timeMs;
    const me = match.round.players.find((p) => p.id === this.playerId);
    if (match.phase !== "round" || !me?.alive) {
      this.forget();
      return { seq, ...IDLE };
    }
    // The start of a round, or it has just come back: not all bots think in the same tick.
    if (this.nextThinkMs - now > CONFIG.BOT_THINK_MS) {
      this.forget();
      this.nextThinkMs = now + nextFloat(this.rng) * CONFIG.BOT_THINK_MS;
    }
    if (now >= this.nextThinkMs) {
      // In the set-up there is nothing to react to.
      this.queue.push({ ...this.think(match, me), atMs: isSetup(match.round) ? now : now + this.reactionMs });
      while (this.nextThinkMs <= now) this.nextThinkMs += CONFIG.BOT_THINK_MS;
    }
    let skill = false;
    while (this.queue.length > 0 && this.queue[0]!.atMs <= now) {
      this.active = this.queue.shift()!;
      skill = this.active.skill;
    }
    return { seq, dirX: this.active.dirX, dirZ: this.active.dirZ, skill };
  }

  /** What it had in mind before a fall or a break must not move it afterwards. */
  private forget(): void {
    this.queue = [];
    this.active = this.last = IDLE;
    this.nextThinkMs = Infinity;
    this.nextWanderMs = -Infinity;
  }

  private think(match: PayloadMatch, me: PayloadPlayer): Move {
    const { weights: w, rng, last } = this;
    const now = match.round.timeMs;
    if (isSetup(match.round)) return this.stroll(match.round, me);
    if (w.wander > 0 && now >= this.nextWanderMs) this.pickWay(now, CONFIG.BOT_WANDER_MIN_MS, CONFIG.BOT_WANDER_MAX_MS);

    const sight = this.look(match, me);
    const noise = CONFIG.BOT_NOISE[this.difficulty];
    const first = nextFloat(rng);
    const ways = Array.from({ length: CONFIG.BOT_DIRECTIONS }, (_, i): Move => {
      const angle = ((i + first) / CONFIG.BOT_DIRECTIONS) * Math.PI * 2;
      return { dirX: Math.cos(angle) * w.speed, dirZ: Math.sin(angle) * w.speed, skill: false };
    });
    const move = best([IDLE, ...ways], ({ dirX, dirZ }) => {
      const alone = scoreDirection(sight.world, me, dirX, dirZ, w, this.reactionMs * w.threatLead);
      const habit = w.inertia * (dirX * last.dirX + dirZ * last.dirZ) + w.wander * (dirX * this.wander.x + dirZ * this.wander.z);
      return alone + scoreForTeam(sight, dirX, dirZ) + habit + nextFloat(rng) * noise;
    })!;
    this.last = move;

    const aim = this.aimSkill(sight, move, now);
    return aim ? { dirX: aim.x, dirZ: aim.z, skill: true } : move;
  }

  /** Any direction, for some time. */
  private pickWay(now: number, minMs: number, maxMs: number): void {
    const angle = nextFloat(this.rng) * Math.PI * 2;
    this.wander = { x: Math.cos(angle), z: Math.sin(angle) };
    this.nextWanderMs = now + nextRange(this.rng, minMs, maxMs);
  }

  /** The set-up: a few slow steps around its start place now and then, so that it does not look asleep. */
  private stroll(round: PayloadRound, me: PayloadPlayer): Move {
    if (round.timeMs >= this.nextWanderMs) this.pickWay(round.timeMs, BOT.STROLL_MIN_MS, BOT.STROLL_MAX_MS);
    const mates = round.players.filter((p) => p.team === me.team);
    const place = startRow(me.team === round.pushing)[mates.indexOf(me)]!;
    const goal = nextToTub({ x: place.x + this.wander.x * BOT.STROLL, z: place.z + this.wander.z * BOT.STROLL }, pathPoint(round.tubAt));
    if (distance(me, goal) < BOT.STROLL / 2) return IDLE;
    const way = direction(me, goal);
    return { dirX: way.x * BOT.STROLL_SPEED, dirZ: way.z * BOT.STROLL_SPEED, skill: false };
  }

  private look(match: PayloadMatch, me: PayloadPlayer): Sight {
    const { round } = match;
    const now = round.timeMs;
    const rivals = round.players.filter((p) => p.team !== me.team && isStanding(p) && !isProtected(p, now));
    const world: MatchState = { ...EMPTY_WORLD, timeMs: now, tiles: round.tiles, players: [me, ...rivals] };
    const tub = pathPoint(round.tubAt);
    const needed = timeLeft(match) <= BOT.ALL_IN_MS || makesADifference(round, me);

    // Along the path in small steps, so it walks around the bends instead of straight over a hole.
    const at = metersAlong(me);
    const left = round.tubAt + (me.team === round.pushing ? -BOT.SIDE : BOT.SIDE) - at;
    const near = Math.abs(left) <= BOT.STEP;
    let goal: Place = pathPoint(at + Math.max(-BOT.STEP, Math.min(BOT.STEP, left)));
    const player = round.players.find((p) => !p.isBot && p !== me && p.team === me.team && isStanding(p) && atTub(p, tub));
    if (near && player) {
      const way = direction(player, tub);
      goal = aroundTub(me, { x: tub.x + way.x * BOT.ROOM, z: tub.z + way.z * BOT.ROOM }, tub);
    }

    const view = arenaView(world, this.weights.warnSenseMs);
    const shove = BOT.SHOVE[this.difficulty] * (needed ? 1 : BOT.SHOVE_FREE);
    const slack = near ? (needed ? BOT.WITHIN : BOT.WITHIN_FREE) - distance(goal, tub) : 0;
    return { me, world, view, rivals, tub, goal, pull: BOT.PULL[this.difficulty], slack, push: wayToShove(view, me, rivals, tub, shove) };
  }

  /** Is this the moment for its skill, and which way? It saves it for rivals at the tub or next to a hole. */
  private aimSkill({ me, view, rivals, tub }: Sight, move: Move, now: number): Place | null {
    const { reactionMs } = this;
    const lead = reactionMs / 1000;
    if (me.skillPhase !== SkillPhase.NONE || me.skillCooldownMs > reactionMs || me.fallingMs >= 0) return null;
    if (isProtected(me, now + reactionMs)) return null;
    const { skillSmart: smart } = this.weights;
    const K = CONFIG.BOT_SKILL;
    const range = smart === 0 ? "sloppy" : "aimed";
    const counts = (p: Place): boolean => atTub(p, tub) || edgeInfo(view, p.x, p.z).dist < BOT.EDGE;
    const isSafe = (p: Place, ms: number): boolean => floorSafety(view, p.x, p.z, ms) > K.SAFE_FLOOR;
    const targets = rivals.filter((p) => counts(p) && !isShelled(p));
    const start = predict(me, move.dirX, move.dirZ, lead);

    let aim: Place | null = null;
    switch (SKILL_OF[me.character]) {
      case "slam": {
        const t = lead + CONFIG.SLAM_WINDUP_MS / 1000;
        const hits = targets.some((p) => distance(this.whereIn(p, t), start) <= CONFIG.SLAM_RADIUS + K.SLAM_RANGE_OFFSET[range]);
        if (hits && (smart < 2 || isSafe(start, t * 1000))) aim = { x: move.dirX, z: move.dirZ };
        break;
      }
      case "dash": {
        // The floor under it goes down: away from here, if there is floor where it lands.
        const away = direction({ x: 0, z: 0 }, { x: move.dirX, z: move.dirZ });
        const landing = { x: me.x + away.x * CONFIG.DASH_DISTANCE, z: me.z + away.z * CONFIG.DASH_DISTANCE };
        if (smart > 0 && floorSafety(view, me.x, me.z, K.DASH_ESCAPE_SINK_MS) < 0 && isSafe(landing, reactionMs + CONFIG.DASH_DURATION_MS)) {
          aim = away;
          break;
        }
        const hits = targets.flatMap((p) => {
          const to = this.whereIn(p, lead);
          const meters = distance(start, to);
          const way = direction(start, to);
          const before = { x: to.x - way.x * K.DASH_PROBE_BEHIND_M, z: to.z - way.z * K.DASH_PROBE_BEHIND_M };
          const out = shoveWay(view, to, tub);
          const align = way.x * out.x + way.z * out.z;
          const isGood =
            meters <= CONFIG.DASH_DISTANCE + K.DASH_RANGE_OFFSET[range] &&
            (smart < 1 || isSafe(before, reactionMs + K.DASH_PROBE_MS)) &&
            (smart < 2 || align > K.DASH_ALIGN_MIN);
          return isGood ? [{ way, score: align - meters * K.DASH_DIST_PENALTY }] : [];
        });
        aim = best(hits, (hit) => hit.score)?.way ?? null;
        break;
      }
      case "shell": {
        if (smart === 2 && !isSafe(me, reactionMs + CONFIG.SHELL_DURATION_MS)) break;
        const isThreat = (p: Player): boolean => {
          const meters = distance(p, me);
          if (smart === 0) return meters < K.SHELL_SLOPPY_M;
          const way = direction(p, me);
          const closing = p.vx * way.x + p.vz * way.z;
          return (
            (closing > K.SHELL_CLOSING_MIN && meters < K.SHELL_CHARGE_M + closing * lead) ||
            (p.skillPhase === SkillPhase.WINDUP && SKILL_OF[p.character] === "slam" && meters < CONFIG.SLAM_RADIUS + K.SHELL_WINDUP_MARGIN) ||
            (isDashing(p) && closing > 0 && meters < CONFIG.DASH_DISTANCE)
          );
        };
        if (counts(me) && rivals.some(isThreat)) aim = { x: 0, z: 0 };
        break;
      }
    }
    return aim && nextFloat(this.rng) < CONFIG.BOT_SKILL_USE[this.difficulty] ? aim : null;
  }

  /** Where a rival will be in `t` seconds. Only the hardest level thinks ahead. */
  private whereIn(p: Player, t: number): Place {
    if (this.weights.skillSmart < 2) return p;
    const top = maxSpeed(p.character);
    return predict(p, p.vx / top, p.vz / top, t);
  }
}

/** How good a way to move is for the team. Not falling, and shoving rivals who are next to a hole, comes from today's rules. */
function scoreForTeam({ me, goal, pull, slack, push }: Sight, dirX: number, dirZ: number): number {
  const end = predict(me, dirX, dirZ, BOT.LOOK_S);
  return dirX * push.x + dirZ * push.z - pull * Math.max(0, distance(end, goal) - slack);
}

/** Which way to go to shove the rivals at the tub, all in one. Close ones count more. `shove` is for one right here. */
function wayToShove(view: ArenaView, me: Place, rivals: readonly Player[], tub: Place, shove: number): Place {
  const push = { x: 0, z: 0 };
  for (const rival of rivals) {
    if (!atTub(rival, tub) || isShelled(rival)) continue;
    // First get behind them, as far as the tub leaves room for that, and then go through them.
    const way = shoveWay(view, rival, tub);
    const behind = nextToTub({ x: rival.x - way.x * CONFIG.BOT_PRESSURE_BEHIND_M, z: rival.z - way.z * CONFIG.BOT_PRESSURE_BEHIND_M }, tub);
    const meters = distance(me, behind);
    const go = meters > CONFIG.BOT_PRESSURE_SNAP_M ? direction(me, aroundTub(me, behind, tub)) : way;
    const worth = shove / (1 + CONFIG.BOT_DISTANCE_FALLOFF * meters);
    push.x += go.x * worth;
    push.z += go.z * worth;
  }
  return push;
}

/**
 * Where to shove a rival at the tub: halfway between straight away from it and straight to the nearest hole.
 * So it is never against the tub, which is solid.
 */
function shoveWay(view: ArenaView, rival: Place, tub: Place): Place {
  const { hx, hz } = edgeInfo(view, rival.x, rival.z);
  const hole = direction(rival, { x: hx, z: hz });
  const out = direction(tub, rival);
  return direction({ x: 0, z: 0 }, { x: hole.x + out.x, z: hole.z + out.z });
}

/** The tub is solid, so nobody can stand inside. This is the closest place next to it. */
function nextToTub(place: Place, tub: Place): Place {
  const rim = PAYLOAD.TUB_RADIUS + CONFIG.PLAYER_RADIUS;
  const out = direction(tub, place);
  return distance(place, tub) < rim ? { x: tub.x + out.x * rim, z: tub.z + out.z * rim } : place;
}

/** Where to go first on the way to a place at the tub. On the other side of the tub, that is a quarter turn around it. */
function aroundTub(from: Place, to: Place, tub: Place): Place {
  const here = direction(tub, from);
  const there = direction(tub, to);
  if (here.x * there.x + here.z * there.z >= 0) return to;
  const turn = here.x * there.z - here.z * there.x < 0 ? -BOT.ROOM : BOT.ROOM;
  return { x: tub.x - here.z * turn, z: tub.z + here.x * turn };
}

/** At the tub, or about to be. */
const atTub = (p: Place, tub: Place): boolean => distance(p, tub) < PAYLOAD.TUB_REACH + BOT.REACH;

const distance = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.z - b.z);

/** From one place to the other, one meter long. No way at all if they are the same place. */
function direction(from: Place, to: Place): Place {
  const meters = distance(from, to);
  return meters > 0 ? { x: (to.x - from.x) / meters, z: (to.z - from.z) / meters } : { x: 0, z: 0 };
}

/** The first one with the highest score. */
function best<T>(list: readonly T[], scoreOf: (item: T) => number): T | undefined {
  let winner: T | undefined;
  let top = -Infinity;
  for (const item of list) {
    const score = scoreOf(item);
    if (score > top) [winner, top] = [item, score];
  }
  return winner;
}
