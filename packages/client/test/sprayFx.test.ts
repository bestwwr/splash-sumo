// @vitest-environment happy-dom
import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, Phase, SkillPhase, createMatch, sprayDepth, step, type FighterId, type MatchState, type Player, type SimEvent } from "@splash-sumo/shared";
import { createSkillFx } from "../src/render/skillFx";
import { BURST_MS, fanGeometry, offerSpray } from "../src/render/sprayFx";

const FRAME = 1000 / 60;
const TICK = CONFIG.TICK_MS;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(THREE.TextureLoader.prototype, "load").mockImplementation((url) => Object.assign(new THREE.Texture(), { name: url }) as THREE.Texture<HTMLImageElement>);
});

/** Everyone stands around the middle, and nobody moves by themselves. */
function newMatch(...fighters: Array<[FighterId, Partial<Player>]>): MatchState {
  const match = createMatch(1, fighters.map(([character], i) => ({ id: `p${i}`, nickname: `${i}`, character, isBot: true })));
  match.phase = Phase.PLAYING;
  match.players.forEach((p, i) => Object.assign(p, { x: 0, z: 0, facing: 0 }, fighters[i]![1]));
  return match;
}

const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
camera.position.set(0, 15, 10);
camera.lookAt(0, 0, 0);
/** Figures without a size, far from each other. Where their stars go is checked in starPlates.test.ts. */
const figures = { outline: (id: string, visit: (point: THREE.Vector3) => void) => visit(new THREE.Vector3(Number(id.slice(1)) * 3, 1, 0)) };
const look = (o: THREE.Object3D) => ((o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined)?.map?.name ?? "";
/** The pictures of stars that can be seen. */
const starsIn = (scene: THREE.Scene) => scene.children[0]!.children.filter((o) => o.visible).flatMap((o) => o.children.map(look)).filter((name) => name.startsWith("stars"));

/** Plays a match as the solo game does, and notes what is on the floor and over the heads in every frame. */
function film(match: MatchState, ms: number, change?: (state: MatchState) => void) {
  const scene = new THREE.Scene();
  const fx = createSkillFx(scene);
  let prev = match, cur = match;
  const frames: Array<{ ms: number; fans: Array<{ look: string; at: number[]; facing: number }>; stars: string[] }> = [];
  for (let now = match.timeMs; now < match.timeMs + ms; now += FRAME) {
    // The clock of a match stops at its end.
    while (cur.timeMs < now && cur.phase === Phase.PLAYING) {
      const tap = cur === match;
      const next = step(cur, { p0: { seq: 1, dirX: 0, dirZ: 0, skill: tap } });
      change?.(next.state);
      [prev, cur] = [cur, next.state];
      for (const e of next.events) fx.onEvent(e, cur);
    }
    fx.update(cur, now, FRAME / 1000, prev.players, cur === prev ? 1 : 1 - (cur.timeMs - now) / TICK);
    fx.placeStars(figures, camera, 720, FRAME / 1000);
    const shown = scene.children[0]!.children.filter((o) => o.visible);
    frames.push({
      ms: now - match.timeMs,
      fans: shown.filter((o) => look(o).startsWith("fan")).map((o) => ({ look: look(o), at: [o.position.x, o.position.z], facing: o.rotation.y })),
      stars: starsIn(scene),
    });
  }
  return frames;
}
/** The different values one after the other, each with its first time. */
function runs<T>(frames: Array<{ ms: number }>, of: (i: number) => T): Array<[T, number]> {
  const out: Array<[T, number]> = [];
  frames.forEach((f, i) => {
    if (JSON.stringify(out.at(-1)?.[0]) !== JSON.stringify(of(i))) out.push([of(i), f.ms]);
  });
  return out;
}

it("without the pictures of the fighter on trial, nothing is drawn", () => {
  const frames = film(newMatch(["skunk", {}], ["monkey", { z: -1.2 }]), 700);
  expect(frames.every((f) => f.stars.length === 0)).toBe(true);
  expect(THREE.TextureLoader.prototype.load).not.toHaveBeenCalled();
});

describe("Pardon Me on screen", () => {
  beforeEach(() => offerSpray({ warning: "fan-warning", burst: "fan-burst", stars: ["stars-1", "stars-2", "stars-3"] }));

  it.each([0, 1, -2.5])("the picture covers exactly the area that is hit, heading %d", (facing) => {
    const fan = new THREE.Mesh(fanGeometry());
    fan.rotation.y = facing;
    fan.position.set(1, 0, 2);
    fan.updateMatrixWorld();
    /** A pixel of the 300 x 160 picture on the arena. */
    const [at, uv] = [fan.geometry.getAttribute("position"), fan.geometry.getAttribute("uv")];
    const corner = (u: number, v: number) => {
      const i = [0, 1, 2, 3].find((n) => uv.getX(n) === u && uv.getY(n) === v)!;
      return new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(fan.matrixWorld);
    };
    const depth = (px: number, py: number) => {
      const top = corner(0, 1);
      const right = corner(1, 1).sub(top), down = corner(0, 0).sub(top);
      const { x, z } = top.addScaledVector(right, px / 300).addScaledVector(down, py / 160);
      return sprayDepth({ x: 1, z: 2, facing }, { x, z });
    };
    for (const [px, py] of [[150, 10], [51.005, 108.995], [248.995, 108.995], [150, 150], [100, 60], [200, 60]] as const) expect(depth(px, py)).toBeCloseTo(0, 4);
    expect(depth(150, 100)).toBeGreaterThan(0.3);
    expect(depth(150, 2)).toBeLessThan(0);
  });

  it("warns for 0.4 s, sprays at the same place for 0.16 s, and is gone", () => {
    const frames = film(newMatch(["skunk", { x: 0.5, facing: 0.7 }], ["monkey", { z: 3 }]), 900);
    const seen = runs(frames, (i) => frames[i]!.fans.map((f) => f.look));
    expect(seen.map(([look]) => look.join())).toEqual(["", "fan-warning", "fan-burst", ""]);
    const [, warning, burst, over] = seen.map(([, ms]) => ms) as [number, number, number, number];
    expect(Math.abs(burst - warning - CONFIG.SPRAY_WINDUP_MS)).toBeLessThan(2 * TICK);
    expect(over - burst).toBeGreaterThanOrEqual(BURST_MS - 1);
    expect(over - burst).toBeLessThan(BURST_MS + 2 * FRAME);
    for (const { fans } of frames) for (const fan of fans) expect([...fan.at, fan.facing]).toEqual([0.5, 0, 0.7].map((n) => expect.closeTo(n, 5)));
  });

  it("the fan goes with her when she is pushed, and never turns", () => {
    const frames = film(newMatch(["skunk", { facing: 1 }], ["monkey", { z: 3 }]), 600, (state) => {
      const p = state.players[0]!;
      if (p.skillPhase === SkillPhase.WINDUP && p.skillPhaseMs < 200) Object.assign(p, { vx: 6, facing: p.skillPhaseMs < 100 ? 2 : 1 });
    });
    const warnings = frames.flatMap((f) => f.fans.filter((fan) => fan.look === "fan-warning"));
    expect(warnings.at(-1)!.at[0]).toBeGreaterThan(0.5);
    expect(new Set(warnings.map((f) => f.facing))).toEqual(new Set([1]));
  });

  it("a fall during the warning cancels all of it", () => {
    const frames = film(newMatch(["skunk", {}], ["monkey", { z: -1.2 }]), 900, (state) => {
      const p = state.players[0]!;
      if (p.skillPhase === SkillPhase.WINDUP && p.skillPhaseMs < 250) Object.assign(p, { x: 50, z: 50 });
    });
    expect(runs(frames, (i) => frames[i]!.fans.map((f) => f.look).join()).map(([look]) => look)).toEqual(["", "fan-warning", ""]);
    expect(frames.every((f) => f.stars.length === 0)).toBe(true);
  });

  it("whoever slips has three stars, then two, then one, and a shell has none", () => {
    const shell = { z: -0.9, x: -0.6, skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 2000 };
    const frames = film(newMatch(["skunk", {}], ["monkey", { z: -1.2, x: 0.6 }], ["turtle", shell]), 1700);
    const seen = runs(frames, (i) => frames[i]!.stars.join());
    expect(seen.map(([look]) => look)).toEqual(["", "stars-3", "stars-2", "stars-1", ""]);
    const times = seen.map(([, ms]) => ms);
    const burst = frames.find((f) => f.fans[0]?.look === "fan-burst")!.ms;
    expect(Math.abs(times[1]! - burst)).toBeLessThanOrEqual(FRAME + 0.01);
    for (const i of [2, 3, 4]) expect(Math.abs(times[i]! - times[i - 1]! - CONFIG.SLIP_MS / 3)).toBeLessThan(2 * TICK);
  });

  it("the stars go with a fall, and with the end of the match", () => {
    const scene = new THREE.Scene();
    const fx = createSkillFx(scene);
    const stars = () => starsIn(scene).length;
    const match = newMatch(["skunk", {}], ["monkey", { slipMs: 500 }]);
    const show = () => {
      fx.update(match, match.timeMs, FRAME / 1000);
      fx.placeStars(figures, camera, 720, FRAME / 1000);
    };
    show();
    expect(stars()).toBe(1);
    match.players[1]!.fallingMs = 0;
    show();
    expect(stars()).toBe(0);
    match.players[1]!.fallingMs = -1;
    match.phase = Phase.RESULTS;
    show();
    expect(stars()).toBe(0);
  });

  it("a new match starts with a clean floor", () => {
    const scene = new THREE.Scene();
    const fx = createSkillFx(scene);
    const match = newMatch(["skunk", {}], ["monkey", { z: 3 }]);
    const event: SimEvent = { type: "sprayImpact", playerId: "p0", x: 0, z: 0, facing: 0, hitIds: [] };
    const fans = () => scene.children[0]!.children.filter((o) => o.visible).length;
    fx.onEvent(event, match);
    fx.update(match, match.timeMs, FRAME / 1000);
    expect(fans()).toBe(1);
    fx.reset();
    expect(fans()).toBe(0);
  });
});
