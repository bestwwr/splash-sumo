import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { PAYLOAD, pathPoint } from "@splash-sumo/shared/src/payload";
import { createTub } from "../src/payload/tub";

describe("the tub", () => {
  it("is as wide as in the rules, and no taller than a fighter, so that one sees whoever is behind it", () => {
    const { body } = createTub();
    const size = new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3());
    expect(size.z).toBeCloseTo(PAYLOAD.TUB_RADIUS * 2, 1);
    expect(size.y).toBeLessThanOrEqual(1.4);
  });

  it.each([0, 4.5, 10, 20])("stands on the path after %i m, and looks where the path leads", (meters) => {
    const { group, place } = createTub();
    place(meters);
    const { x, z, dirX, dirZ } = pathPoint(meters);
    expect(group.position.x).toBeCloseTo(x);
    expect(group.position.z).toBeCloseTo(z);
    const ahead = new THREE.Vector3(1, 0, 0).applyQuaternion(group.quaternion);
    expect(ahead.x).toBeCloseTo(dirX);
    expect(ahead.z).toBeCloseTo(dirZ);
  });
});
