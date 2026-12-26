import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createPayloadMatch, pathPoint, pickPayloadTeams, type RoundResult } from "@splash-sumo/shared/src/payload";
import { createGoal } from "../src/payload/goal";
import { YOU } from "../src/payload/solo";
import { LAVA_Y } from "../src/payload/volcano";

const TEAMS = pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "monkey" });

/** What stands on the road after rounds with these results. */
function goalAfter(...results: Partial<RoundResult>[]) {
  const { group, show } = createGoal();
  const full = results.map((result) => ({ team: 0 as const, home: false, meters: 12.4, seconds: 60, ...result }));
  show({ ...createPayloadMatch(1, TEAMS, 0), results: full });
  group.updateMatrixWorld(true);
  const [line, ...towels] = group.children as THREE.Group[];
  return { group, line: line!, towels };
}

function pointsOf(object: THREE.Object3D): THREE.Vector3[] {
  const points: THREE.Vector3[] = [];
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const places = o.geometry.getAttribute("position");
    for (let i = 0; i < places.count; i++) points.push(o.localToWorld(new THREE.Vector3().fromBufferAttribute(places, i)));
  });
  return points;
}

/** The smallest and the largest of these numbers. */
const range = (numbers: number[]) => [Math.min(...numbers), Math.max(...numbers)] as const;

describe("the mark to beat on the road", () => {
  it("is there after the first round, unless that tub got home", () => {
    expect(goalAfter().group.visible).toBe(false);
    expect(goalAfter({ home: false }).group.visible).toBe(true);
    expect(goalAfter({ home: true, meters: 20 }).group.visible).toBe(false);
  });

  it.each([0, 4.5, 10, 19.9])("lies %f m from the start, across the path, and has a towel at each edge", (meters) => {
    const { line, towels } = goalAfter({ meters }, { meters: 8 });
    const { x, z, dirX, dirZ } = pathPoint(meters);
    const along = (p: THREE.Vector3) => (p.x - x) * dirX + (p.z - z) * dirZ;
    const aside = (p: THREE.Vector3) => (p.z - z) * dirX - (p.x - x) * dirZ;

    const points = pointsOf(line);
    const [back, front] = range(points.map(along));
    expect(-back).toBeCloseTo(front);
    expect(front).toBeLessThan(0.1);
    const [left, right] = range(points.map(aside));
    expect(left).toBeCloseTo(-1.75);
    expect(right).toBeCloseTo(1.75);
    // Just above the tiles, where the rails lie too.
    for (const { y } of points) expect(y).toBeCloseTo(0.11);

    expect(towels.map(({ position }) => aside(position).toFixed(2))).toEqual(["-1.75", "1.75"]);
    for (const { position } of towels) expect(along(position)).toBeCloseTo(0);
  });

  it("has towels that one sees from the front and from the side, on posts that reach down into the lava", () => {
    for (const towel of [0, 4.5, 10].flatMap((meters) => goalAfter({ meters }).towels)) {
      const points = pointsOf(towel);
      const [xs, ys, zs] = (["x", "y", "z"] as const).map((way) => range(points.map((p) => p[way])));
      expect(xs![1] - xs![0]).toBeGreaterThan(0.4);
      expect(zs![1] - zs![0]).toBeGreaterThan(0.4);
      expect(ys![0]).toBeLessThan(LAVA_Y);
      expect(ys![1]).toBeLessThan(1);
    }
  });

  it("is turquoise and white if the player's team has set it, and coral and white if the rivals have", () => {
    const colorsOf = (object: THREE.Object3D) => {
      const colors: string[] = [];
      object.traverse((o) => {
        if (o instanceof THREE.Mesh) colors.push((o.material as THREE.MeshBasicMaterial).color.getHexString());
      });
      return colors;
    };
    for (const [team, color] of [[0, "4ff0e6"], [1, "ff7d66"]] as const) {
      const { line, towels } = goalAfter({ team });
      expect(colorsOf(line)).toEqual([color, "fff6ec"]);
      for (const towel of towels) expect(colorsOf(towel).slice(0, 2)).toEqual([color, "fff6ec"]);
    }
  });
});
