// @vitest-environment happy-dom
import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, SkillPhase, createMatch, type MatchState, type Player } from "@splash-sumo/shared";
import { SlamClock, TANK_END, TANK_HOLD_ENDS, tankPose, thrownBy, thrownPose, windupBetween, type SlamImpact } from "../src/render/groundSlam";
import { createPlayers } from "../src/render/players";
import { createSkillFx } from "../src/render/skillFx";
import { createSlamFloor, waveReach } from "../src/render/slamFloor";

vi.mock("../src/render/fighterModels", () => ({ hasModel: () => false }));

const LANDING = CONFIG.SLAM_WINDUP_MS;
const REACH = CONFIG.SLAM_RADIUS;
const FRAME = 1000 / 60;
const frames = (from: number, to: number) => Array.from({ length: Math.ceil((to - from) / FRAME) }, (_, i) => from + i * FRAME);

let lessMotion = false;
beforeEach(() => {
  lessMotion = false;
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: lessMotion && query.includes("reduced-motion") }));
  const gradient = { addColorStop() {} };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ createRadialGradient: () => gradient, fillRect() {} } as never);
});

function newMatch(...changes: Partial<Player>[]): MatchState {
  const setups = (["elephant", "monkey", "turtle"] as const).map((character, i) => ({ id: `p${i}`, nickname: `${i}`, character, isBot: true }));
  const match = structuredClone(createMatch(1, setups)) as MatchState;
  match.players.forEach((p, i) => Object.assign(p, { x: i * 1.5, z: 0, vx: 0, vz: 0, facing: 0 }, changes[i]));
  return match;
}
const slamAt = (hitIds: string[], x = 0, z = 0): SlamImpact => ({ type: "slamImpact", playerId: "p0", x, z, hitIds }) as SlamImpact;

describe("the Tank's body", () => {
  it("rears up, is back on the floor for the landing, stays low, and stands again", () => {
    expect(Math.max(...frames(0, TANK_END).map((ms) => tankPose(ms, false).rise))).toBeCloseTo(0.5);
    for (const ms of frames(LANDING, TANK_END)) expect(tankPose(ms, false).rise).toBe(0);
    const low = tankPose(LANDING, false).turns;
    expect(low.map((t) => t.joint)).toContain("LeftUpLeg");
    expect(tankPose(TANK_HOLD_ENDS - 10, false).turns).toEqual(low);
    expect(tankPose(TANK_END, false)).toMatchObject({ turns: [], rise: 0, wide: expect.closeTo(1, 1), tall: expect.closeTo(1, 1) });
  });

  it("never jumps from one height to another", () => {
    let before = 0;
    for (const ms of frames(0, TANK_END)) {
      const { rise } = tankPose(ms, false);
      expect(Math.abs(rise - before)).toBeLessThan(0.25);
      before = rise;
    }
  });

  it("with less motion only the arms go up", () => {
    for (const ms of frames(0, TANK_END)) expect(tankPose(ms, true)).toMatchObject({ rise: 0, lean: 0, wide: 1, tall: 1 });
    expect(tankPose(200, true).turns.map((t) => t.joint)).toContain("RightArm");
  });
});

describe("the clock of a slam", () => {
  it("runs evenly between the steps of the match, and lands only when the match says so", () => {
    const clock = new SlamClock();
    const seen: number[] = [];
    // The match moves on every other frame.
    for (let frame = 0; frame < 24; frame++) seen.push(clock.step(Math.floor(frame / 2) * CONFIG.TICK_MS, FRAME));
    for (let i = 1; i < seen.length; i++) expect(seen[i]! - seen[i - 1]!).toBeCloseTo(FRAME, 0);
    for (let i = 0; i < 10; i++) expect(clock.step(LANDING - 1, FRAME)).toBeLessThan(LANDING);
    expect(clock.step(-1, FRAME)).toBeGreaterThanOrEqual(LANDING);
  });

  it("begins between two moments of the match, and knows when there is no slam", () => {
    const { players: [tank, monkey] } = newMatch();
    const slamming = { ...tank!, skillPhase: SkillPhase.WINDUP, skillPhaseMs: LANDING - 100 };
    expect(windupBetween(tank!, tank!, 0.5)).toBe(-1);
    expect(windupBetween(tank!, slamming, 0.5)).toBe(50);
    expect(windupBetween(slamming, tank!, 0.5)).toBe((100 + LANDING) / 2);
    expect(windupBetween(monkey!, { ...monkey!, skillPhase: SkillPhase.WINDUP }, 1)).toBe(-1);
  });
});

describe("a rival who is hit", () => {
  /** The real figures. p0 is the Tank, and `floor` gives the height under a place. */
  function setUp(match: MatchState, floor: (x: number) => number = () => 0) {
    const dust = vi.fn();
    const view = createPlayers(match.players, "p1", dust);
    const body = (i: number) => view.group.children[i]!.children[0]!;
    /** One frame later. */
    const frame = (ms = FRAME) => view.update(match.players, match.players, 1, 1, ms / 1000, floor);
    frame();
    return { view, dust, body, frame, rise: (i: number) => body(i).position.y, lean: (i: number) => body(i).localToWorld(new THREE.Vector3(0, 1, 0)).sub(body(i).localToWorld(new THREE.Vector3())) };
  }

  it("hops once, leans away from the Tank whichever way they look, and leaves dust behind", () => {
    for (const facing of [0, 1.5, 3]) {
      const { view, dust, frame, rise, lean } = setUp(newMatch({}, { facing }));
      view.thrown("p1", 0, 0);
      const heights = frames(0, 700).map(() => (frame(), rise(1)));
      const top = heights.indexOf(Math.max(...heights));
      expect(heights[top]).toBeCloseTo(0.65, 1);
      heights.forEach((h, i) => i > 0 && expect(Math.sign(h - heights[i - 1]!)).toBe(i <= top ? 1 : h === 0 && heights[i - 1] === 0 ? 0 : -1));
      expect(heights.at(-1)).toBe(0);
      expect(dust).toHaveBeenCalledTimes(4);

      view.thrown("p1", 0, 0);
      for (let i = 0; i < 8; i++) frame();
      const up = lean(1);
      expect(up.x).toBeGreaterThan(0.4); // the Tank is at x = 0, the rival at x = 1.5
      expect(Math.abs(up.z)).toBeLessThan(0.01);
    }
  });

  it("only leans a little when the player wants less motion", () => {
    lessMotion = true;
    const { view, dust, frame, rise, lean } = setUp(newMatch());
    view.thrown("p1", 0, 0);
    for (const ms of frames(0, 700)) {
      frame();
      expect(rise(1)).toBe(0);
      if (ms > 100 && ms < 250) expect(lean(1).x).toBeCloseTo(Math.sin(THREE.MathUtils.degToRad(15)), 1);
    }
    expect(lean(1).x).toBeCloseTo(0);
    expect(dust).not.toHaveBeenCalled();
  });

  it.each([
    ["falls", { fallingMs: 0 }],
    ["has no floor below any more", { x: 5 }],
  ])("comes down at once, and never up again, when they %s", (_, change) => {
    const match = newMatch();
    const { view, frame, rise } = setUp(match, (x) => (x > 4 ? -3 : 0));
    const height = () => view.positionOf("p1")!.y + rise(1);
    view.thrown("p1", 0, 0);
    for (let i = 0; i < 6; i++) frame();
    Object.assign(match.players[1]!, change);
    let before = height();
    expect(before).toBeGreaterThan(0.3);
    for (let i = 0; i < 18; i++) {
      frame();
      expect(height()).toBeLessThan(before);
      expect(before - height()).toBeLessThan(0.15);
      before = height();
    }
    expect(rise(1)).toBe(0);
  });

  it("stops the hop for a skill of their own", () => {
    const match = newMatch();
    const { view, frame, rise } = setUp(match);
    view.thrown("p2", 0, 0);
    for (let i = 0; i < 6; i++) frame();
    Object.assign(match.players[2]!, { skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 1000 });
    for (let i = 0; i < 12; i++) frame();
    expect(rise(2)).toBe(0);
  });

  it("does not move in a shell, though the shell is hit as well", () => {
    const { players } = newMatch({}, {}, { skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 1000 });
    expect(thrownBy(slamAt(["p1", "p2"]), players)).toEqual(["p1"]);
  });

  it("is back on the floor before the pose is over", () => {
    expect(thrownPose(420, false)).toMatchObject({ rise: 0 });
    expect(thrownPose(460, false)).toMatchObject({ turns: [], lean: 0 });
  });
});

describe("the floor of a slam", () => {
  /** How far the visible parts reach from the middle of the slam, seen from above (m). */
  function radius(group: THREE.Object3D): number {
    let far = 0;
    if (!group.visible) return far;
    group.updateMatrixWorld(true);
    const at = new THREE.Vector3(), place = new THREE.Matrix4();
    for (const part of group.children as Array<THREE.Mesh<THREE.BufferGeometry> | THREE.InstancedMesh>) {
      if (!part.visible) continue;
      const position = part.geometry.getAttribute("position");
      const copies = part instanceof THREE.InstancedMesh ? part.count : 1;
      for (let c = 0; c < copies; c++) {
        if (part instanceof THREE.InstancedMesh) part.getMatrixAt(c, place);
        else place.identity();
        for (let i = 0; i < position.count; i++) {
          at.fromBufferAttribute(position as THREE.BufferAttribute, i).applyMatrix4(place).applyMatrix4(part.matrixWorld);
          far = Math.max(far, Math.hypot(at.x - group.position.x, at.z - group.position.z));
        }
      }
    }
    return far;
  }

  const kinds = [true, false].flatMap((hit) => [true, false].flatMap((calm) => [true, false].map((light) => ({ hit, calm, light }))));

  it.each(kinds)("shows the real reach and never more: %o", ({ hit, calm, light }) => {
    const floor = createSlamFloor(light);
    const lines = floor.lines();
    for (const ms of frames(0, LANDING)) {
      lines.show(3, -2, ms, calm);
      if (ms > 0) expect(radius(lines.group)).toBeCloseTo(REACH, 3);
      expect(radius(lines.group)).toBeLessThanOrEqual(REACH + 1e-6);
    }
    lines.hide();
    expect(radius(lines.group)).toBe(0);

    const wave = floor.wave();
    wave.start(3, -2, { ms: 0, hit, calm });
    let shown = 0;
    do {
      const now = radius(wave.group);
      // The line of the wind-up stays until the wave has got there, and both are gone together.
      if (shown < 350) expect(now).toBeCloseTo(REACH, 3);
      expect(now).toBeLessThanOrEqual(REACH + 1e-6);
      shown += FRAME;
    } while (wave.step(FRAME));
    expect(shown).toBeLessThan(calm ? 450 : 500);
    expect(wave.group.visible).toBe(false);
  });

  it("sends the wave out to the full reach in 120 ms", () => {
    expect(waveReach(0)).toBeLessThan(1.1);
    expect(waveReach(60)).toBeLessThan(REACH);
    expect(waveReach(120)).toBeCloseTo(REACH);
    expect(waveReach(300)).toBeCloseTo(REACH);
  });

  /** The wave's stones, the chunks and the dust. */
  function piecesOf(ms: number, opts: { hit: boolean; calm: boolean }) {
    const { group, start } = createSlamFloor(false).wave();
    start(0, 0, { ms, ...opts });
    return group.children.filter((o) => o instanceof THREE.InstancedMesh);
  }

  it("raises lower stones when nobody is hit, and none with less motion", () => {
    const stonesOf = (opts: { hit: boolean; calm: boolean }) => {
      const [stones] = piecesOf(100, opts);
      stones!.computeBoundingBox();
      return { shown: stones!.visible, top: stones!.boundingBox!.max.y };
    };
    const [hit, nobody] = [stonesOf({ hit: true, calm: false }), stonesOf({ hit: false, calm: false })];
    expect(hit.shown && nobody.shown).toBe(true);
    expect(nobody.top).toBeLessThan(hit.top - 0.05);
    expect(stonesOf({ hit: true, calm: true }).shown).toBe(false);
  });

  it("throws up chunks and dust, half of them when nobody is hit, and none with less motion", () => {
    const shown = (opts: { hit: boolean; calm: boolean }) => piecesOf(100, opts).slice(1).map((o) => (o.visible ? o.count : 0));
    expect(shown({ hit: true, calm: false })).toEqual([12, 14]);
    expect(shown({ hit: false, calm: false })).toEqual([6, 7]);
    expect(shown({ hit: true, calm: true })).toEqual([0, 0]);
  });

  it.each([{ light: false, most: 0.48 }, { light: true, most: 0.38 }])("the dust stays thin and small, and leaves the stones in sight: light floor $light", ({ light, most }) => {
    const { group, start } = createSlamFloor(light).wave();
    const dust = group.children.filter((o) => o instanceof THREE.InstancedMesh)[2]! as THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
    const place = new THREE.Matrix4();
    const at = (ms: number) => {
      start(0, 0, { ms, hit: true, calm: false });
      const sizes = Array.from({ length: dust.count }, (_, i) => (dust.getMatrixAt(i, place), place.getMaxScaleOnAxis()));
      return { opacity: dust.visible ? dust.material.opacity : 0, largest: Math.max(...sizes) };
    };
    expect(at(25).opacity).toBeLessThan(most);
    for (const ms of [50, 120]) expect(at(ms).opacity).toBeCloseTo(most);
    expect(at(240).opacity).toBeLessThan(most * 0.6);
    expect(at(360).opacity).toBe(0);
    for (const ms of frames(0, 360)) expect(at(ms).largest).toBeLessThanOrEqual(0.2);
  });

  it("half of the chunks and dust still go all the way around", () => {
    const place = new THREE.Matrix4(), at = new THREE.Vector3();
    for (const pieces of piecesOf(100, { hit: false, calm: false }).slice(1)) {
      const sides = Array.from({ length: pieces.count }, (_, i) => (pieces.getMatrixAt(i, place), at.setFromMatrixPosition(place), Math.floor((Math.atan2(at.x, at.z) / Math.PI + 1) * 2)));
      expect(new Set(sides).size).toBe(4);
    }
  });

  it("the star under the fists stays small, smaller when nobody is hit, and is not there with less motion", () => {
    const width = (opts: { hit: boolean; calm: boolean }) => {
      const wave = createSlamFloor(false).wave();
      wave.start(0, 0, { ms: 0, ...opts });
      let widest = 0;
      do {
        for (const part of wave.group.children.slice(5, 8)) {
          const { radius } = (part as THREE.Mesh).geometry.boundingSphere ?? ((part as THREE.Mesh).geometry.computeBoundingSphere(), (part as THREE.Mesh).geometry.boundingSphere!);
          if (part.visible) widest = Math.max(widest, radius * part.scale.x);
        }
      } while (wave.step(FRAME));
      return widest;
    };
    const hit = width({ hit: true, calm: false });
    expect(hit).toBeGreaterThan(1.1);
    expect(hit).toBeLessThan(1.35);
    expect(width({ hit: false, calm: false })).toBeLessThan(hit - 0.15);
    expect(width({ hit: true, calm: true })).toBe(0);
  });
});

describe("slams in a match", () => {
  /** What is on the floor now: lines before a landing, waves after it. */
  function setUp() {
    const scene = new THREE.Scene();
    const fx = createSkillFx(scene);
    const shown = () => scene.children[0]!.children.filter((o) => o instanceof THREE.Group && o.visible) as THREE.Group[];
    return { fx, waves: () => shown().filter((g) => g.children.length > 3), lines: () => shown().filter((g) => g.children.length === 3) };
  }
  const slamming = (ms: number): Partial<Player> => ({ skillPhase: SkillPhase.WINDUP, skillPhaseMs: LANDING - ms });

  it("the lines are gone at once when the Tank falls", () => {
    const { fx, lines } = setUp();
    const match = newMatch(slamming(100));
    fx.update(match, match.timeMs, FRAME / 1000);
    expect(lines()).toHaveLength(1);
    match.players[0]!.fallingMs = 0;
    fx.update(match, match.timeMs, FRAME / 1000);
    expect(lines()).toHaveLength(0);
  });

  it("three slams at the same time have a wave each, and a new match has none", () => {
    const { fx, waves } = setUp();
    const match = newMatch();
    for (const x of [0, 2, 4]) fx.onEvent(slamAt([], x), match);
    fx.update(match, match.timeMs, FRAME / 1000);
    expect(waves().map((w) => w.position.x).sort()).toEqual([0, 2, 4]);
    fx.reset();
    expect(waves()).toHaveLength(0);
    for (const x of [1, 3]) fx.onEvent(slamAt([], x), match);
    fx.update(match, match.timeMs, FRAME / 1000);
    expect(waves().map((w) => w.position.x).sort()).toEqual([1, 3]);
    for (const _ of frames(0, 500)) fx.update(match, match.timeMs, FRAME / 1000);
    expect(waves()).toHaveLength(0);
  });

  // Alone, the event comes with the step of the match that the picture is still on its way to. Online it comes when
  // the picture is there, and then the newest state has known for up to one snap that he is no longer winding up.
  it.each([
    { where: "alone", step: CONFIG.TICK_MS, early: CONFIG.TICK_MS },
    { where: "online", step: CONFIG.NET_SNAP_MS, early: 0 },
  ])("the line around it never goes away between the wind-up and the wave: $where", ({ step, early }) => {
    const { fx, waves, lines } = setUp();
    const TAP = 1000, landing = TAP + LANDING;
    const at = (timeMs: number) => {
      const match = newMatch(timeMs >= TAP && timeMs < landing ? slamming(timeMs - TAP) : { x: 1 });
      match.timeMs = timeMs;
      return match;
    };
    let sent = false;
    for (const now of frames(TAP + 5, landing + 200)) {
      const next = landing + Math.ceil((now - landing) / step) * step;
      const cur = at(next), prev = at(next - step);
      if (!sent && now >= landing - early) {
        sent = true;
        fx.onEvent(slamAt(["p1"]), at(landing));
      }
      fx.update(cur, now, FRAME / 1000, prev.players, 1 - (next - now) / step);
      expect([now - landing, lines().length, waves().length]).toEqual([now - landing, now < landing ? 1 : 0, now < landing ? 0 : 1]);
    }
  });

  it("the lines move with the picture of the Tank", () => {
    const { fx, lines } = setUp();
    const from = newMatch({ ...slamming(100), x: 0, z: 1 }), to = newMatch({ ...slamming(150), x: 1, z: 3 });
    fx.update(to, to.timeMs, FRAME / 1000, from.players, 0.25);
    expect(lines()[0]!.position.toArray()).toEqual([0.25, 0, 1.5]);
  });
});
