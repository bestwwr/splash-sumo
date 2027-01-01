import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { hexKey, worldToHex } from "@splash-sumo/shared";
import { createPayloadMatch, createPayloadTiles, PAYLOAD, pathPoint, pickPayloadTeams, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { createGate, GATE_POSTS } from "../src/payload/gate";
import { YOU } from "../src/payload/solo";
import { LAVA_Y } from "../src/payload/volcano";

const floor = new Set(createPayloadTiles().map((t) => hexKey(t.q, t.r)));
const GATE = pathPoint(PAYLOAD.GATE);

function matchAt(seconds: number, phase: PayloadMatch["phase"] = "round"): PayloadMatch {
  const match = createPayloadMatch(1, pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "monkey" }), 0);
  return { ...match, phase, round: { ...match.round, timeMs: seconds * 1000 } };
}

/** What one sees of it at the end of these moments: along the path from the gate, height, and to the side of the path. */
function look(moments: PayloadMatch[], still = false) {
  const { group, show } = createGate(still);
  for (const match of moments) show(match);
  group.updateMatrixWorld(true);
  const all = { rope: [] as THREE.Vector3[], posts: [] as THREE.Vector3[] };
  const [posts, ...halves] = group.children as THREE.Group[];
  for (const [part, name] of [[posts!, "posts"], ...halves.map((half) => [half, "rope"])] as [THREE.Group, "rope" | "posts"][]) {
    if (!part.visible) continue;
    part.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const places = o.geometry.getAttribute("position");
      for (let i = 0; i < places.count; i++) all[name].push(o.localToWorld(new THREE.Vector3().fromBufferAttribute(places, i)));
    });
  }
  return all;
}

const along = ({ x, z }: { x: number; z: number }) => (x - GATE.x) * GATE.dirX + (z - GATE.z) * GATE.dirZ;
const aside = ({ x, z }: { x: number; z: number }) => (z - GATE.z) * GATE.dirX - (x - GATE.x) * GATE.dirZ;
const isFloor = ({ x, z }: { x: number; z: number }) => {
  const { q, r } = worldToHex(x, z);
  return floor.has(hexKey(q, r));
};
/** The place on the gate's line, so far beside the path. */
const onLine = (side: number) => ({ x: GATE.x - GATE.dirZ * side, z: GATE.z + GATE.dirX * side });

/** Beside the path, from the left end of the floor to the right one: is there a rope? In steps of 0.1 m. */
function ropeAcross(rope: THREE.Vector3[]): boolean[] {
  const sides = Array.from({ length: 121 }, (_, i) => i / 10 - 6).filter((side) => isFloor(onLine(side)));
  const sorted = rope.map(aside).sort((a, b) => a - b);
  return sides.map((side) => sorted.some((at, i) => at <= side && side <= (sorted[i + 1] ?? -Infinity) && sorted[i + 1]! - at < 0.6));
}

describe("the gate of the payload mode", () => {
  it("closes the whole floor in the set-up, exactly where the pushers have to stop", () => {
    for (const seconds of [-30, -0.1]) {
      const { rope } = look([matchAt(seconds)]);
      const across = ropeAcross(rope);
      expect(across.length).toBeGreaterThan(80); // the floor is more than 8 m wide here
      expect(across).not.toContain(false);
      for (const point of rope) {
        expect(Math.abs(along(point))).toBeLessThan(0.15);
        // In front of the hips, so one sees the head and the feet of whoever stands behind it.
        expect(point.y).toBeGreaterThan(0.3);
        expect(point.y).toBeLessThan(0.7);
      }
    }
  });

  it("hangs between two posts that stand in the lava beside the floor", () => {
    const { posts, rope } = look([matchAt(-30)]);
    const sides = posts.map(aside);
    for (const [end, reaches] of [[Math.min(...sides), Math.min(...rope.map(aside))], [Math.max(...sides), Math.max(...rope.map(aside))]] as const) {
      const post = posts.filter((point) => Math.abs(aside(point) - end) < 0.5);
      expect(Math.min(...post.map(({ y }) => y))).toBeLessThan(LAVA_Y);
      for (const point of post) expect(isFloor(point)).toBe(false);
      expect(Math.abs(end - reaches)).toBeLessThan(0.2);
    }
    expect(GATE_POSTS.map((top) => aside(top).toFixed(1))).toEqual([Math.min(...sides) + 0.14, Math.max(...sides) - 0.14].map((side) => side.toFixed(1)));
    for (const top of GATE_POSTS) expect(Math.max(...posts.map(({ y }) => y))).toBeCloseTo(top.y, 1);
  });

  it("opens in the middle with GO!, and is gone a moment later", () => {
    const openAt = (seconds: number) => ropeAcross(look([matchAt(-1), matchAt(seconds)]).rope);
    expect(openAt(0)).not.toContain(false);
    const half = openAt(0.18);
    expect([half[0], half[Math.floor(half.length / 2)], half.at(-1)]).toEqual([true, false, true]);
    expect(openAt(0.35)).not.toContain(true);
    expect(look([matchAt(0.35)]).rope).toHaveLength(0);
    expect(look([matchAt(0.35)]).posts.length).toBeGreaterThan(0);
  });

  it("is open at once for whoever wants less motion", () => {
    expect(ropeAcross(look([matchAt(-0.1)], true).rope)).not.toContain(false);
    expect(look([matchAt(0)], true).rope).toHaveLength(0);
  });

  it("stays open until the next set-up", () => {
    const after = [matchAt(60, "break"), matchAt(60, "ride"), matchAt(60, "over")];
    for (const match of after) expect(look([matchAt(-1), match]).rope).toHaveLength(0);
    expect(ropeAcross(look([matchAt(-1), ...after, matchAt(-30)]).rope)).not.toContain(false);
  });
});
