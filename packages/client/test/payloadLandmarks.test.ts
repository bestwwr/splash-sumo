import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { hexKey, worldToHex } from "@splash-sumo/shared";
import { createPayloadTiles, isPath, metersAlong, PAYLOAD } from "@splash-sumo/shared/src/payload";
import { createLandmarks, LINE_Y } from "../src/payload/landmarks";

const tiles = new Map(createPayloadTiles().map((t) => [hexKey(t.q, t.r), t]));

function tileUnder({ x, z }: THREE.Vector3) {
  const { q, r } = worldToHex(x, z);
  return tiles.get(hexKey(q, r));
}

/** Every corner of every shape that stands along the path. */
function points(): THREE.Vector3[] {
  const all: THREE.Vector3[] = [];
  createLandmarks().traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const places = o.geometry.getAttribute("position");
    for (let i = 0; i < places.count; i++) all.push(new THREE.Vector3().fromBufferAttribute(places, i));
  });
  return all;
}

describe("what stands along the path", () => {
  it("has its rails and thin lines on the path, from the start to the finish", () => {
    const lines = points().filter((p) => Math.abs(p.y - LINE_Y) < 1e-6 && metersAlong(p) > 0 && metersAlong(p) < PAYLOAD.PATH_LENGTH);
    expect(lines.length).toBeGreaterThan(500);
    for (const p of lines) {
      const tile = tileUnder(p);
      expect(tile && isPath(tile), `at ${metersAlong(p).toFixed(1)} m`).toBe(true);
    }
  });

  it("has its pipes in the lava beside the floor, and not in it", () => {
    const pipes = points().filter((p) => p.y < -0.1);
    expect(pipes.length).toBeGreaterThan(100);
    for (const p of pipes) expect(tileUnder(p), `at ${metersAlong(p).toFixed(1)} m`).toBeUndefined();
  });
});
