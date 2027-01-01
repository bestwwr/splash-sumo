// @vitest-environment happy-dom
import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, HEX_SIZE, createMatch, type Player } from "@splash-sumo/shared";
import { createPlayers } from "../src/render/players";
import { createScene } from "../src/render/scene";

vi.mock("three", async (original) => ({
  ...(await original<typeof THREE>()),
  WebGLRenderer: class { setPixelRatio() {} setSize() {} render() {} },
}));
vi.mock("../src/render/fighterModels", () => ({ hasModel: () => false }));

const FLOOR = 0.05;
const match = createMatch(1, [{ id: "me", nickname: "A", character: "monkey", isBot: false }, { id: "bot", nickname: "B", character: "turtle", isBot: true }]);

function setUp() {
  const players = match.players.map((p): Player => ({ ...p, x: 0, z: 0, vx: 0, vz: 0 }));
  const view = createPlayers(players, "me");
  /** The parts that are drawn over the fighters. */
  const fronts: THREE.Mesh[] = [];
  view.group.traverse((o) => {
    if (((o as THREE.Mesh).material as THREE.Material | undefined)?.depthTest === false) fronts.push(o as THREE.Mesh);
  });
  return {
    view, fronts,
    frame(change: Partial<Player> = {}, floor = FLOOR) {
      Object.assign(players[0]!, change);
      view.update(players, players, 1, 1, 1 / 60, () => floor);
    },
  };
}

describe("the near part of your own ring", () => {
  beforeEach(() => {
    const gradient = { addColorStop() {} };
    const pen = new Proxy({}, { get: (_, key) => (String(key).endsWith("Gradient") ? () => gradient : () => undefined), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as never);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("is drawn over everybody, at full strength, and only for you", () => {
    const { view, fronts, frame } = setUp();
    frame();
    expect(fronts).toHaveLength(1);
    expect((fronts[0]!.material as THREE.Material).opacity).toBe(1);
    expect(fronts[0]!.visible).toBe(true);
    expect(view.group.children[0]!.getObjectById(fronts[0]!.id)).toBe(fronts[0]);
  });

  it("is not in the live build yet", () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_APP_ENV", "prod");
    expect(setUp().fronts).toHaveLength(0);
    vi.stubEnv("VITE_APP_ENV", "staging");
    expect(setUp().fronts).toHaveLength(1);
  });

  it("covers the 120 degrees that face the player, in the place of the ring", () => {
    const { view, fronts, frame } = setUp();
    frame();
    view.group.updateMatrixWorld(true);
    const at = new THREE.Vector3();
    const points = fronts[0]!.geometry.attributes.position!;
    const angles: number[] = [], radii: number[] = [];
    for (let i = 0; i < points.count; i++) {
      at.fromBufferAttribute(points, i).applyMatrix4(fronts[0]!.matrixWorld);
      angles.push(THREE.MathUtils.radToDeg(Math.atan2(at.x, at.z))); // 0 is towards the camera
      radii.push(Math.hypot(at.x, at.z));
    }
    expect([Math.min(...angles), Math.max(...angles)].map(Math.round)).toEqual([-60, 60]);
    const ring = (fronts[0]!.parent as THREE.Mesh<THREE.RingGeometry>).geometry.parameters;
    expect(Math.min(...radii)).toBeCloseTo(ring.innerRadius);
    expect(Math.max(...radii) - ring.outerRadius).toBeCloseTo(0.009);
  });

  it.each([[320, 568], [568, 320], [390, 844], [844, 390]])("is at least 2 pixels thick on a %i x %i screen, also at the far edge", (w, h) => {
    Object.assign(window, { innerWidth: w, innerHeight: h });
    const { camera } = createScene(document.createElement("canvas"), match.tiles.length);
    camera.updateMatrixWorld();
    const { view, fronts, frame } = setUp();
    frame({ x: 0, z: -CONFIG.ARENA_RADIUS * 1.5 * HEX_SIZE });
    view.group.updateMatrixWorld(true);
    const { innerRadius, outerRadius } = (fronts[0]!.geometry as THREE.RingGeometry).parameters;
    const y = (r: number) => (new THREE.Vector3(0, -r, 0).applyMatrix4(fronts[0]!.matrixWorld).project(camera).y / 2) * h;
    expect(y(innerRadius) - y(outerRadius)).toBeGreaterThanOrEqual(2);
  });

  it("is gone as soon as you drop, so it never shines through the floor", () => {
    const { fronts, frame } = setUp();
    frame();
    frame({}, -3);
    expect(fronts[0]!.visible).toBe(false);
    frame({}, FLOOR);
    expect(fronts[0]!.visible).toBe(true);
    frame({ fallingMs: 100 });
    expect(fronts[0]!.visible).toBe(false);
  });

  it("frees its material with the match", () => {
    const { view, fronts } = setUp();
    const freed = vi.spyOn(fronts[0]!.material as THREE.Material, "dispose");
    view.dispose();
    expect(freed).toHaveBeenCalledOnce();
  });
});
