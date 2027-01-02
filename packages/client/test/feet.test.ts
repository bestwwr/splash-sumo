import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { instantiate, type LoadedModel } from "../src/render/fighterModels";
import { standingHeight } from "../src/render/players";

/** A one-bone skinned box, 1 m tall and 0.6 m deep: enough to check the floor math without a GLB. */
function boxModel(): LoadedModel {
  const geo = new THREE.BoxGeometry(0.4, 1, 0.6, 2, 8, 4);
  const n = geo.getAttribute("position").count;
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(Float32Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  const bone = new THREE.Bone();
  bone.name = "Hips";
  mesh.add(bone);
  mesh.bind(new THREE.Skeleton([bone]));
  const scene = new THREE.Group();
  scene.add(mesh);
  const still = (name: string) => new THREE.AnimationClip(name, 1, [new THREE.VectorKeyframeTrack("Hips.position", [0, 1], [0, 0, 0, 0, 0, 0])]);
  return { scene, walk: still("Walking"), idle: still("Idle") };
}

it("the outline reaches as far as the model, wherever it stands and however it leans", () => {
  const model = instantiate(boxModel(), 1);
  const rig = new THREE.Group();
  rig.position.set(3, 5, -2);
  rig.rotation.z = Math.PI / 2;
  rig.add(model.object);
  model.pose(false, 1);
  const reach = new THREE.Box3();
  model.outline((point) => void reach.expandByPoint(point));
  for (const [at, wanted] of [[reach.min, [2, 4.8, -2.3]], [reach.max, [3, 5.2, -1.7]]] as const) at.toArray().forEach((n, i) => expect(n).toBeCloseTo(wanted[i]!, 5));
});

describe("feet on the floor", () => {
  it("measures how far a lean pushes the soles below the floor", () => {
    const model = instantiate(boxModel(), 1);
    const body = new THREE.Group();
    const rig = new THREE.Group();
    body.add(rig);
    rig.add(model.object);
    model.pose(false, 1);
    expect(model.soleY(body)).toBeCloseTo(0, 3);

    rig.rotation.x = 0.55; // the dash lean
    const sunk = model.soleY(body);
    expect(sunk).toBeCloseTo(-0.3 * Math.sin(0.55), 2);
    rig.position.y = -sunk;
    expect(model.soleY(body)).toBeCloseTo(0, 3);
  });

  it("ignores where the fighter stands in the world", () => {
    const model = instantiate(boxModel(), 1);
    const body = new THREE.Group();
    body.position.set(3, 5, -2);
    body.add(model.object);
    model.pose(false, 1);
    expect(model.soleY(body)).toBeCloseTo(0, 3);
  });

  it("stands on the taller of two tiles when the feet reach both", () => {
    const step = (x: number) => (x > 0.2 ? 0.06 : 0);
    expect(standingHeight(step, 0, 0)).toBe(0.06);
    expect(standingHeight(step, -1, 0)).toBe(0);
  });

  it("still goes down with a sinking tile", () => {
    const sinking = (x: number) => (Math.abs(x) < 0.3 ? -0.5 : 0);
    expect(standingHeight(sinking, 0, 0)).toBe(-0.5);
  });
});
