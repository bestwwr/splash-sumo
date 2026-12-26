import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { hexKey, worldToHex } from "@splash-sumo/shared";
import { createPayloadTiles, isPath, metersAlong, PAYLOAD, pathPoint } from "@splash-sumo/shared/src/payload";
import { createLandmarks, LINE_Y } from "../src/payload/landmarks";
import { createTub } from "../src/payload/tub";

const tiles = new Map(createPayloadTiles().map((t) => [hexKey(t.q, t.r), t]));

function tileUnder({ x, z }: THREE.Vector3) {
  const { q, r } = worldToHex(x, z);
  return tiles.get(hexKey(q, r));
}

/** Every corner of every shape of it. */
function points(object: THREE.Object3D): THREE.Vector3[] {
  const all: THREE.Vector3[] = [];
  object.updateMatrixWorld(true);
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const places = o.geometry.getAttribute("position");
    for (let i = 0; i < places.count; i++) all.push(new THREE.Vector3().fromBufferAttribute(places, i).applyMatrix4(o.matrixWorld));
  });
  return all;
}

describe("what stands along the path", () => {
  const all = points(createLandmarks());
  const lines = all.filter((p) => Math.abs(p.y - LINE_Y) < 1e-6);

  it("has its rails and thin lines on the path, from the start to the finish", () => {
    const between = lines.filter((p) => metersAlong(p) > 0 && metersAlong(p) < PAYLOAD.PATH_LENGTH);
    expect(between.length).toBeGreaterThan(500);
    for (const p of between) {
      const tile = tileUnder(p);
      expect(tile && isPath(tile), `at ${metersAlong(p).toFixed(1)} m`).toBe(true);
    }
  });

  it("has rails under the wheels of the tub, from the middle of the spring to the middle of the drain", () => {
    const wheels = points(createTub().body).filter((p) => p.y < 0.1).map((p) => Math.abs(p.z));
    for (const meters of [0, PAYLOAD.PATH_LENGTH / 2, PAYLOAD.PATH_LENGTH]) {
      const { x, z, dirX, dirZ } = pathPoint(meters);
      const near = lines.filter((p) => Math.hypot(p.x - x, p.z - z) < 1.5);
      const rails = near.map((p) => Math.abs((p.z - z) * dirX - (p.x - x) * dirZ));
      expect(Math.min(...rails), `at ${meters} m`).toBeLessThan(Math.max(...wheels));
      expect(Math.max(...rails), `at ${meters} m`).toBeGreaterThan(Math.min(...wheels));
    }
  });

  it("has its pipes in the lava beside the floor, and not in it", () => {
    const pipes = all.filter((p) => p.y < -0.1);
    expect(pipes.length).toBeGreaterThan(100);
    for (const p of pipes) expect(tileUnder(p), `at ${metersAlong(p).toFixed(1)} m`).toBeUndefined();
  });
});
