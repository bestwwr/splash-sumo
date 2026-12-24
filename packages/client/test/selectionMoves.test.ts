import * as THREE from "three";
import { CHARACTER_IDS } from "@splash-sumo/shared";
import { describe, expect, it, vi } from "vitest";
import { instantiate, type LoadedModel } from "../src/render/fighterModels";
import { SELECTION_MOVES, createSelectionGesture, selectionPose } from "../src/render/selectionMoves";

const degrees = (q: THREE.Quaternion) => THREE.MathUtils.radToDeg(q.angleTo(new THREE.Quaternion()));
const mostTurned = (pose: ReturnType<typeof selectionPose>) => Math.max(0, ...pose.map((p) => degrees(p.turn)));

describe("selection moves", () => {
  it("last as long as the design says, with the main pose on a key", () => {
    expect(SELECTION_MOVES.elephant).toMatchObject({ duration: 1.24, main: 0.88 });
    expect(SELECTION_MOVES.monkey).toMatchObject({ duration: 1.06, main: 0.38 });
    expect(SELECTION_MOVES.turtle).toMatchObject({ duration: 1.36, main: 0.94 });
    for (const { main, keys } of Object.values(SELECTION_MOVES)) expect(keys.map((k) => k.at)).toContain(main);
  });

  it.each(CHARACTER_IDS)("%s starts from and settles into plain Idle without a jump", (id) => {
    const { duration, main } = SELECTION_MOVES[id];
    expect(selectionPose(id, 0)).toEqual([]);
    expect(selectionPose(id, duration)).toEqual([]);
    expect(mostTurned(selectionPose(id, 0.01))).toBeLessThan(2);
    expect(mostTurned(selectionPose(id, duration - 0.01))).toBeLessThan(2);
    expect(mostTurned(selectionPose(id, main))).toBeGreaterThan(5);
  });
});

describe("selection gesture", () => {
  const play = (g: ReturnType<typeof createSelectionGesture>, seconds: number) => {
    let last = g.frame(0);
    for (let i = 0; i < Math.round(seconds * 60); i++) last = g.frame(1 / 60);
    return last;
  };

  it("plays once, then stays in Idle", () => {
    const g = createSelectionGesture(() => false);
    expect(play(g, 0.5).turns).toEqual([]);
    g.start("monkey");
    expect(play(g, 0.4).turns).not.toEqual([]);
    expect(play(g, 1).turns).toEqual([]);
  });

  it("a newer pick replaces the old move and starts from its own beginning", () => {
    const g = createSelectionGesture(() => false);
    g.start("elephant");
    play(g, 0.3);
    g.start("monkey");
    play(g, 0.1);
    g.start("turtle");
    expect(g.frame(0).turns).toEqual([]);
    expect(play(g, 0.3).turns.map((t) => t.joint)).toEqual(["Spine2", "Neck", "Head"]);
  });

  it("stops at once and does not resume", () => {
    const g = createSelectionGesture(() => false);
    g.start("elephant");
    play(g, 0.3);
    g.stop();
    expect(g.frame(1 / 60).turns).toEqual([]);
  });

  it("does not skip ahead after one slow frame", () => {
    const g = createSelectionGesture(() => false);
    g.start("monkey");
    expect(g.frame(5).turns).not.toEqual([]);
  });

  it("reports the main pose once, and only if it was reached", () => {
    const g = createSelectionGesture(() => false);
    const seen = vi.fn();
    g.start("elephant", seen);
    play(g, 0.8);
    g.stop();
    play(g, 1);
    expect(seen).not.toHaveBeenCalled();
    g.start("elephant", seen);
    play(g, 2);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("reduced motion holds the main pose still", () => {
    const g = createSelectionGesture(() => true);
    g.start("turtle");
    const { turns, still } = play(g, 3);
    expect(still).toBe(true);
    expect(turns).toEqual(selectionPose("turtle", SELECTION_MOVES.turtle.main));
  });

  it("changing the motion setting ends the move and waits for a new pick", () => {
    let reduced = false;
    const g = createSelectionGesture(() => reduced);
    g.start("elephant");
    play(g, 0.3);
    reduced = true;
    expect(g.frame(1 / 60)).toEqual({ turns: [], still: true });
    reduced = false;
    expect(g.frame(1 / 60)).toEqual({ turns: [], still: false });
    g.start("elephant");
    expect(play(g, 0.3).turns).not.toEqual([]);
  });
});

describe("joint turns on a model", () => {
  /** Two bones, the lower one already bent, and clips that never touch the upper one. */
  function twoBones(): LoadedModel {
    const geo = new THREE.BoxGeometry(0.4, 1, 0.4);
    const n = geo.getAttribute("position").count;
    geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
    geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
    const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
    const hips = new THREE.Bone(), head = new THREE.Bone();
    hips.name = "mixamorigHips";
    hips.rotation.z = 1;
    head.name = "mixamorigHead";
    head.rotation.x = 0.4;
    hips.add(head);
    mesh.add(hips);
    mesh.bind(new THREE.Skeleton([hips, head]));
    const scene = new THREE.Group();
    scene.add(mesh);
    const still = (name: string) => new THREE.AnimationClip(name, 1, [new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 0, 0, 0, 0])]);
    return { scene, walk: still("Walking"), idle: still("Idle") };
  }
  const headFacing = (o: THREE.Object3D) => o.getObjectByName("mixamorigHead")!.getWorldQuaternion(new THREE.Quaternion());

  it("turns around the fighter's own axes, does not add up over frames, and leaves nothing behind", () => {
    const model = instantiate(twoBones(), 1);
    model.pose(false, 0);
    const rest = headFacing(model.object);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5);
    for (let i = 1; i <= 5; i++) model.pose(false, i / 60, [{ joint: "Head", turn }]);
    expect(headFacing(model.object).angleTo(turn.clone().multiply(rest))).toBeCloseTo(0, 5);
    model.pose(false, 0.2);
    expect(headFacing(model.object).angleTo(rest)).toBeCloseTo(0, 5);
  });
});
