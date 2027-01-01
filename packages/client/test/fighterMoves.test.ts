// @vitest-environment happy-dom
import * as THREE from "three";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, SkillPhase, createMatch, type FighterId, type MatchState, type Player } from "@splash-sumo/shared";
import { instantiate, type JointTurn, type LoadedModel } from "../src/render/fighterModels";
import { MovePlayer } from "../src/render/fighterMoves";
import { JOINTS, turnsAt, type Move } from "../src/render/selectionMoves";
import moves from "../src/trial/moves.json";
import { offerMissHush } from "../src/trial/skunk";

const FRAME = 1000 / 60;
const SLIP = CONFIG.SLIP_MS;
let lessMotion = false;
beforeEach(() => {
  lessMotion = false;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: lessMotion && query.includes("reduced-motion") }));
});

const hush = moves.missHush as unknown as Record<keyof typeof moves.missHush, Move>;
const starters = moves.slippingOnStarters as unknown as Record<keyof typeof moves.slippingOnStarters, Move>;
const some = (character: FighterId, change: Partial<Player> = {}): Player => {
  const match = structuredClone(createMatch(1, [{ id: "a", nickname: "a", character: "monkey", isBot: true }, { id: "b", nickname: "b", character: "monkey", isBot: true }])) as MatchState;
  return { ...match.players[0]!, character, ...change };
};
/** Degrees between what is shown and a move at a time (s). */
const off = (turns: JointTurn[], move: Move, at: number) => {
  const want = turnsAt(move.keys, at);
  return Math.max(0, ...JOINTS.map((j) => THREE.MathUtils.radToDeg((turns.find((t) => t.joint === j)?.turn ?? new THREE.Quaternion()).angleTo(want.find((t) => t.joint === j)?.turn ?? new THREE.Quaternion()))));
};
/** Shows frames of 1/60 s; `at` gives the fighter at a time (ms). Returns the last frame. */
function play(player: MovePlayer, ms: number, at: (ms: number) => Player, each?: (turns: JointTurn[], ms: number) => void) {
  let frame = player.frame(at(0), at(0), 1, 0);
  for (let t = FRAME; t <= ms + 0.01; t += FRAME) {
    frame = player.frame(at(t), at(t), 1, FRAME);
    each?.(frame.turns, t);
  }
  return frame;
}
const winding = (ms: number) => some("skunk", ms < CONFIG.SPRAY_WINDUP_MS ? { skillPhase: SkillPhase.WINDUP, skillPhaseMs: CONFIG.SPRAY_WINDUP_MS - ms } : {});

it("before somebody offers moves, nobody has any", () => {
  expect(new MovePlayer("monkey").frame(some("monkey"), some("monkey", { slipMs: SLIP / 2 }), 1, FRAME)).toMatchObject({ turns: [], stillArms: 0, planted: false });
});

it("the file has known joints and rising times", () => {
  for (const move of [...Object.values(hush), ...Object.values(starters)]) {
    const times = move.keys.map((k) => k.at);
    expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
    expect([times[0], times.at(-1)]).toEqual([0, move.duration]);
    for (const key of move.keys) for (const [joint, turn] of Object.entries(key.pose)) {
      expect(JOINTS).toContain(joint);
      expect(turn).toHaveLength(3);
    }
  }
});

describe("the moves in a match", () => {
  beforeAll(offerMissHush);

  it("warns with her feet planted, sprays, and stands as before", () => {
    const player = new MovePlayer("skunk");
    const warning = play(player, 300, winding);
    expect(off(warning.turns, hush.warning, 0.3)).toBeLessThan(1);
    expect(warning).toMatchObject({ planted: true, warns: true });
    const after = new MovePlayer("skunk");
    let jump = 0;
    let before: JointTurn[] = [];
    play(after, 900, winding, (turns) => {
      for (const t of turns) jump = Math.max(jump, t.turn.angleTo(before.find((b) => b.joint === t.joint)?.turn ?? new THREE.Quaternion()));
      before = turns;
    });
    expect(before).toEqual([]);
    expect(THREE.MathUtils.radToDeg(jump)).toBeLessThan(35); // the tail snaps in 80 ms, but it is no cut
    expect(off(play(new MovePlayer("skunk"), 480, winding).turns, hush.spray, 0.08)).toBeLessThan(8);
  });

  it("a shove in the warning shows, and does not stop it", () => {
    const shoved = (ms: number) => ({ ...winding(ms), hitStunMs: ms > 50 && ms < 200 ? 200 - ms : 0 });
    const player = new MovePlayer("skunk");
    expect(off(play(player, 150, shoved).turns, hush.bumped, 0.085)).toBeLessThan(3);
    expect(play(new MovePlayer("skunk"), 395, shoved).warns).toBe(true);
    expect(play(new MovePlayer("skunk"), 450, shoved).warns).toBe(true);
  });

  it("a fall beats everything and holds its last pose", () => {
    const falling = (ms: number) => ({ ...winding(ms), ...(ms > 100 && { fallingMs: ms - 100, hitStunMs: 100 }) });
    const end = play(new MovePlayer("skunk"), 590, falling);
    expect(off(end.turns, hush.fall, 0.49)).toBeLessThan(1);
    expect(end.warns).toBe(false);
  });

  it.each(["elephant", "monkey", "turtle", "skunk"] as const)("%s slips for as long as the feet do", (id) => {
    const move = id === "skunk" ? hush.slip : starters[id];
    const slipping = (ms: number) => some(id, { slipMs: Math.max(0, SLIP - ms) });
    const mid = play(new MovePlayer(id), 500, slipping);
    expect(off(mid.turns, move, 0.5)).toBeLessThan(1);
    expect(mid.stillArms).toBe(id === "skunk" ? 0 : 1);
    expect(mid.planted).toBe(false);
    expect(play(new MovePlayer(id), SLIP + 150, slipping)).toMatchObject({ turns: [], stillArms: 0 });
  });

  it("the winner celebrates once, whatever the last moment of the match was", () => {
    const player = new MovePlayer("skunk");
    play(player, 50, () => some("skunk", { slipMs: 400 }));
    player.win();
    const stopped = () => some("skunk", { slipMs: 400 });
    expect(off(play(player, 360, stopped).turns, hush.win, 0.36)).toBeLessThan(2);
    expect(play(player, 1200, stopped).turns).toEqual([]);
  });

  it("with less motion it shows one still per move", () => {
    lessMotion = true;
    const stills = new Set<number>();
    play(new MovePlayer("skunk"), 390, winding, (turns) => stills.add(Math.round(off(turns, hush.warning, hush.warning.main))));
    expect([...stills]).toEqual([0]);
  });
});

it("arms can be held as in Idle while the legs walk", () => {
  const scene = new THREE.Group();
  for (const name of ["mixamorigLeftArm", "mixamorigLeftLeg"]) scene.add(Object.assign(new THREE.Bone(), { name }));
  const swing = (x: number) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, 0, 0)).toArray();
  const clip = (name: string, x: number) => new THREE.AnimationClip(name, 1, ["LeftArm", "LeftLeg"].map((j) => new THREE.QuaternionKeyframeTrack(`mixamorig${j}.quaternion`, [0, 1], [...swing(x), ...swing(x)])));
  const model = instantiate({ scene, walk: clip("Walking", 1), idle: clip("Idle", 0.2) } as LoadedModel, 1);
  const x = (joint: string) => new THREE.Euler().setFromQuaternion(model.object.getObjectByName(`mixamorig${joint}`)!.quaternion).x;
  model.pose(true, 0.1);
  expect([x("LeftArm"), x("LeftLeg")]).toEqual([expect.closeTo(1), expect.closeTo(1)]);
  for (const t of [0.2, 0.3]) {
    model.pose(true, t, [{ joint: "LeftArm", turn: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.1, 0, 0)) }], 1);
    expect([x("LeftArm"), x("LeftLeg")]).toEqual([expect.closeTo(0.3), expect.closeTo(1)]);
  }
  model.pose(true, 0.4);
  expect(x("LeftArm")).toBeCloseTo(1);
});
