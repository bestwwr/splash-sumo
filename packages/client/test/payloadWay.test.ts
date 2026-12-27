import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createPayloadMatch, PAYLOAD, pathPoint, pickPayloadTeams, type PayloadMatch, type PayloadPlayer, type Team } from "@splash-sumo/shared/src/payload";
import { createLandmarks } from "../src/payload/landmarks";
import { YOU } from "../src/payload/solo";
import { createWay } from "../src/payload/way";

const [US, THEM] = [0, 1] as const;

interface Moment {
  seconds: number;
  pushing: Team;
  tubAt: number;
  phase: PayloadMatch["phase"];
  me: Partial<PayloadPlayer>;
}

function matchAt({ seconds = -10, pushing = THEM, tubAt = 0, phase = "round", me = {} }: Partial<Moment>): PayloadMatch {
  const match = createPayloadMatch(1, pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "monkey" }), pushing);
  const players = match.round.players.map((p) => (p.id === YOU ? { ...p, ...me } : { ...p, x: 50, z: 50 }));
  return { ...match, phase, round: { ...match.round, timeMs: seconds * 1000, tubAt, players } };
}

/** So many meters from the middle of the tub, in this direction. */
function from(tubAt: number, meters: number, degrees: number) {
  const { x, z } = pathPoint(tubAt);
  const angle = (degrees * Math.PI) / 180;
  return { x: x + Math.cos(angle) * meters, z: z + Math.sin(angle) * meters };
}

/** The corners of the arrows in one color, or null if there are none. */
function arrowsAt(moment: Partial<Moment>) {
  const { group, show } = createWay();
  show(matchAt(moment));
  if (!group.visible) return null;
  group.updateMatrixWorld(true);
  const mesh = group.children[0] as THREE.Mesh;
  const [places, colors] = ["position", "color"].map((name) => mesh.geometry.getAttribute(name)!) as [THREE.BufferAttribute, THREE.BufferAttribute];
  const corners = Array.from({ length: places.count }, (_, i) => ({
    at: mesh.localToWorld(new THREE.Vector3().fromBufferAttribute(places, i)),
    color: new THREE.Color().fromBufferAttribute(colors, i).getHexString(),
  }));
  const inColor = (color: string) => corners.filter((corner) => corner.color === color).map(({ at }) => at);
  return { all: corners, bright: inColor("4ff0e6"), dark: inColor("171528") };
}

const isShown = (moment: Partial<Moment>) => arrowsAt(moment) !== null;
const range = (numbers: number[]) => [Math.min(...numbers), Math.max(...numbers)] as const;

describe("the arrows to the tub", () => {
  it.each([
    [0, 5, 0],
    [0, 3, 200],
    [7.5, 2.5, 90],
    [12, 18, 175],
  ])("lie between the player and the tub, and point to it (tub at %f m, player %f m away)", (tubAt, meters, degrees) => {
    const me = from(tubAt, meters, degrees);
    const { bright, dark, all } = arrowsAt({ seconds: 2, tubAt, me })!;
    const tub = pathPoint(tubAt);
    /** How far from the tub, and how far beside the line to it. */
    const [x, z] = [(me.x - tub.x) / meters, (me.z - tub.z) / meters];
    const away = (p: THREE.Vector3) => (p.x - tub.x) * x + (p.z - tub.z) * z;
    const aside = (p: THREE.Vector3) => (p.z - tub.z) * x - (p.x - tub.x) * z;

    const [near, far] = range(all.map(({ at }) => away(at)));
    expect(near).toBeGreaterThan(1); // not under the tub
    expect(far).toBeLessThan(meters);
    if (meters > 4) expect(meters - far).toBeLessThan(1.2);
    // Two arrows, one behind the other. Each has a corner in front and one behind it on the line.
    const middle = bright.filter((p) => Math.abs(aside(p)) < 1e-6).map(away).sort((a, b) => a - b);
    expect(middle).toHaveLength(4);
    expect(middle[0]).toBeCloseTo(Math.min(...bright.map(away)));
    for (const i of [1, 2, 3]) expect(middle[i]! - middle[i - 1]!).toBeGreaterThan(0.1); // an arrow, some floor, an arrow
    const [left, right] = range(bright.map(aside));
    expect(left).toBeCloseTo(-right);
    expect(right).toBeGreaterThan(0.25);

    // A dark edge on all sides, so that they stand out from light stone.
    for (const place of [away, aside]) {
      const [inside, outside] = [range(bright.map(place)), range(dark.map(place))];
      expect(outside[0]).toBeLessThan(inside[0] - 0.05);
      expect(outside[1]).toBeGreaterThan(inside[1] + 0.05);
    }
  });

  it("lie flat, and above everything else that lies there", () => {
    const heights = arrowsAt({ me: from(0, 5, 0) })!.all.map(({ at }) => at.y);
    expect(new Set(heights.map((y) => y.toFixed(3))).size).toBe(1);
    expect(heights[0]).toBeLessThan(0.2);
    // The bars of the drain, where a guard can walk as well.
    const drain = pathPoint(PAYLOAD.PATH_LENGTH);
    const bars: number[] = [];
    const landmarks = createLandmarks();
    landmarks.updateMatrixWorld(true);
    landmarks.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const places = o.geometry.getAttribute("position");
      for (let i = 0; i < places.count; i++) {
        const p = o.localToWorld(new THREE.Vector3().fromBufferAttribute(places, i));
        if (Math.hypot(p.x - drain.x, p.z - drain.z) < 1.5) bars.push(p.y);
      }
    });
    expect(bars.length).toBeGreaterThan(50);
    expect(heights[0]).toBeGreaterThan(Math.max(...bars));
  });

  it("are there for whoever is not in the circle of the tub", () => {
    const { TUB_REACH } = PAYLOAD;
    expect([TUB_REACH - 0.01, TUB_REACH + 0.01].map((meters) => isShown({ me: from(0, meters, 40) }))).toEqual([false, true]);
    expect([TUB_REACH - 0.01, TUB_REACH + 0.01].map((meters) => isShown({ tubAt: 9, seconds: 1, me: from(9, meters, 300) }))).toEqual([false, true]);
  });

  it("help the guards in the set-up, and everyone until a moment after GO!, but nobody behind the closed gate", () => {
    const me = from(0, 4, 200);
    const seconds = [-30, -0.1, 0, 4.1, 4.2, 30];
    expect(seconds.map((s) => isShown({ seconds: s, pushing: THEM, me }))).toEqual([true, true, true, true, false, false]);
    expect(seconds.map((s) => isShown({ seconds: s, pushing: US, me }))).toEqual([false, false, true, true, false, false]);
  });

  it("are not there while the player is out, or when the round is over", () => {
    const me = from(0, 4, 200);
    expect(isShown({ me })).toBe(true);
    expect(isShown({ me: { ...me, alive: false } })).toBe(false);
    expect(isShown({ me: { ...me, fallingMs: 100 } })).toBe(false);
    expect(isShown({ me, seconds: 2, phase: "break" })).toBe(false);
  });
});
