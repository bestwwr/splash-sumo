import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { createPayloadMatch, pathPoint, PAYLOAD, pickPayloadTeams, startSecondRound, type PayloadMatch, type RoundResult } from "@splash-sumo/shared/src/payload";
import { createEndings, endingOf } from "../src/payload/endings";
import { createTub } from "../src/payload/tub";

const home = (team: 0 | 1, seconds: number): RoundResult => ({ team, home: true, meters: PAYLOAD.PATH_LENGTH, seconds });
const stopped = (team: 0 | 1, meters: number, seconds = 60): RoundResult => ({ team, home: false, meters, seconds });

/** A match with these results. Team 0 pushes in the first round, and team 1 in the second one. */
function matchWith(phase: PayloadMatch["phase"], ...results: RoundResult[]): PayloadMatch {
  const first = createPayloadMatch(1, pickPayloadTeams(1, { id: "you", nickname: "Player", character: "monkey" }), 0);
  const isSecond = results.length === 2 || phase === "round" && results.length === 1;
  const match = isSecond ? startSecondRound({ ...first, phase: "break" }) : first;
  return { ...match, phase, results };
}

describe("how a round of the payload mode ends", () => {
  it.each<[string, PayloadMatch, ReturnType<typeof endingOf>]>([
    ["the first round is on", matchWith("round"), null],
    ["the second round is on", matchWith("round", home(0, 40)), null],
    ["the first tub got home", matchWith("break", home(0, 40)), "splash"],
    ["the first tub did not get home", matchWith("break", stopped(0, 12)), "plug"],
    ["the second tub has passed the mark", matchWith("ride", stopped(0, 12), stopped(1, 12.1)), "splash"],
    ["the second tub is home after its ride", matchWith("over", stopped(0, 12), stopped(1, 12.1)), "splash"],
    ["the second tub was faster", matchWith("over", home(0, 40), home(1, 39.9)), "splash"],
    ["both were just as fast", matchWith("over", home(0, 40), home(1, 40)), "splash"],
    ["the second tub was too late", matchWith("over", home(0, 40), stopped(1, 19.9, 40.1)), "plug"],
    ["the second tub came less far", matchWith("over", stopped(0, 12), stopped(1, 11.9)), "plug"],
    ["both came just as far", matchWith("over", stopped(0, 12), stopped(1, 12)), "plug"],
  ])("%s", (_, match, ending) => expect(endingOf(match)).toBe(ending));
});

describe("the endings on the map", () => {
  const FRAME = 1 / 60;
  const SPLASH = matchWith("break", home(0, 40));
  const HOLD = matchWith("break", stopped(0, 12));
  const RIDE = matchWith("ride", stopped(0, 12), stopped(1, 12.1));
  const DRAIN = pathPoint(PAYLOAD.PATH_LENGTH);
  /** From the middle of the drain to the middle of its copper ring (m). */
  const RING = 1.77;

  function open(still = false) {
    const tub = createTub();
    const heard = vi.fn();
    const endings = createEndings(tub, still, heard);
    return {
      tub,
      heard,
      group: endings.group,
      /** Goes on for this long. `watch` sees every frame. */
      play(match: PayloadMatch, seconds: number, watch = () => {}) {
        for (let frame = 0; frame < seconds / FRAME; frame++) {
          endings.update(match, FRAME);
          watch();
        }
      },
    };
  }

  function seen(object: THREE.Object3D): THREE.Mesh[] {
    const meshes: THREE.Mesh[] = [];
    if (object.visible) object.traverseVisible((o) => void (o instanceof THREE.Mesh && meshes.push(o)));
    object.updateMatrixWorld(true);
    return meshes;
  }

  /** The space that everything one can see fills. */
  function space(object: THREE.Object3D): THREE.Box3 {
    const box = new THREE.Box3();
    for (const mesh of seen(object)) {
      if (mesh instanceof THREE.InstancedMesh) mesh.boundingBox = null; // its balls have moved
      box.expandByObject(mesh, true);
    }
    return box;
  }

  /** How far from the middle of the drain one can see something (m). */
  function reach(object: THREE.Object3D): number {
    const [point, ball] = [new THREE.Vector3(), new THREE.Matrix4()];
    const away = (mesh: THREE.Mesh) => Math.hypot(mesh.localToWorld(point).x - DRAIN.x, point.z - DRAIN.z);
    let farthest = 0;
    for (const mesh of seen(object)) {
      if (mesh instanceof THREE.InstancedMesh) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, ball);
          point.setFromMatrixPosition(ball);
          farthest = Math.max(farthest, away(mesh) + ball.elements[0]!); // its middle and its radius
        }
      } else {
        const corners = mesh.geometry.getAttribute("position");
        for (let i = 0; i < corners.count; i++) {
          point.fromBufferAttribute(corners, i);
          farthest = Math.max(farthest, away(mesh));
        }
      }
    }
    return farthest;
  }

  /** What one can see, and where. The same picture gives the same text. */
  function picture(...objects: THREE.Object3D[]): string {
    const lines = objects.flatMap(seen).map((mesh) => {
      const balls = mesh instanceof THREE.InstancedMesh ? [...mesh.instanceMatrix.array] : [];
      return [mesh.geometry.getAttribute("position").count, ...mesh.matrixWorld.elements, ...balls].map((n) => n.toFixed(4)).join(" ");
    });
    return lines.join("\n");
  }

  it("tells for how long an ending has been there", () => {
    const seconds = (still: boolean, ...matches: PayloadMatch[]) => {
      const endings = createEndings(createTub(), still, () => {});
      return matches.map((match) => endings.update(match, 0.5));
    };
    const round = matchWith("round");
    expect(seconds(false, round, round, SPLASH, SPLASH, SPLASH, round, HOLD, HOLD)).toEqual([0, 0, 0, 0.5, 1, 0, 0, 0.5]);
    // The splash comes after the ride. For whoever wants less motion, it is there at once.
    const home = { ...RIDE, phase: "over" as const };
    expect(seconds(false, round, RIDE, RIDE, home, home)).toEqual([0, 0, 0, 0, 0.5]);
    expect(seconds(true, round, RIDE, RIDE, home, home)).toEqual([0, 0, 0.5, 1, 1.5]);
  });

  it("shows nothing at the drain during a round, and on the ride home", () => {
    const { tub, group, play } = open();
    for (const match of [matchWith("round"), RIDE]) {
      play(match, 3, () => expect(seen(group)).toEqual([]));
      expect(tub.group.visible).toBe(true);
    }
    // Nobody pushes the tub on its ride. So the circle that shows where to stand is gone.
    expect(tub.circle.visible).toBe(false);
  });

  it("lets the drain take the tub, with a high splash, and a big duck comes up", () => {
    const { tub, group, play } = open();
    const heights: number[] = [];
    play(SPLASH, 0.3, () => heights.push(tub.body.position.y));
    expect(tub.group.visible).toBe(true);
    expect(heights).toEqual([...heights].sort((a, b) => b - a));
    expect(heights.at(-1)).toBeLessThan(-0.75); // the rim of the tub is in the drain
    play(SPLASH, 0.3);
    expect(tub.group.visible).toBe(false);
    expect(seen(group).filter((mesh) => space(mesh).max.y > 4.5)).toHaveLength(2); // a column of water, and drops
    const water = seen(group).find((mesh) => mesh.geometry instanceof THREE.CircleGeometry)!;
    expect(reach(water)).toBeCloseTo(1.53);

    play(SPLASH, 3);
    expect(reach(water)).toBeLessThan(1.2); // around it, the drain has cooled to black glass
    const { min, max } = space(group);
    expect(max.y).toBeGreaterThan(1.4);
    expect(max.y).toBeLessThan(1.9);
    expect((min.x + max.x) / 2).toBeCloseTo(DRAIN.x, 1);
  });

  it("keeps all the water inside the drain", () => {
    const { group, play } = open();
    play(SPLASH, 3.2, () => {
      expect(reach(group)).toBeLessThan(RING);
      expect(space(group).max.y).toBeLessThan(8);
      for (const mesh of seen(group)) if (mesh instanceof THREE.InstancedMesh) expect(space(mesh).min.y).toBeGreaterThan(0);
    });
  });

  it("drops the plug into the drain when the tub did not get home, and the volcano makes a puff", () => {
    const { tub, group, play } = open();
    play(HOLD, 1.2, () => expect(seen(group)).toEqual([])); // the camera is still on its way
    play(HOLD, 0.2);
    expect(space(group).min.y).toBeGreaterThan(4);
    play(HOLD, 0.7);
    const [puffed, plug] = [space(group), space(group.children.find((o) => o.visible && !(o instanceof THREE.InstancedMesh))!)];
    expect(plug.min.y).toBeLessThan(0.1);
    expect(plug.max.y).toBeLessThan(1.4);
    expect(puffed.max.y).toBeGreaterThan(plug.max.y + 0.5);
    expect(tub.group.visible).toBe(true);
    expect(tub.body.position.y).toBe(0);
    play(HOLD, 2);
    expect(space(group)).toEqual(plug); // the puff is gone
  });

  it.each([["splash", SPLASH], ["hold", HOLD]])("comes to rest after a %s", (_, match) => {
    const { tub, group, play } = open();
    play(match, 3.2);
    const rest = picture(tub.group, group);
    play(match, 1, () => expect(picture(tub.group, group)).toBe(rest));
  });

  it("makes the sound of the splash at once, and that of the plug when it lands", () => {
    const { heard, group, play } = open();
    play(RIDE, 1);
    expect(heard).not.toHaveBeenCalled();
    play({ ...RIDE, phase: "over" }, FRAME);
    expect(heard.mock.calls).toEqual([["splash"]]);
    play({ ...RIDE, phase: "over" }, 4);
    play(matchWith("round"), 1);
    expect(heard).toHaveBeenCalledOnce();

    play(HOLD, 1.6);
    expect(space(group).min.y).toBeGreaterThan(1); // the plug is still in the air
    expect(heard).toHaveBeenCalledOnce();
    play(HOLD, 0.1);
    expect(space(group).min.y).toBeLessThan(0);
    expect(heard.mock.calls).toEqual([["splash"], ["plug"]]);
    play(HOLD, 4);
    expect(heard.mock.calls).toEqual([["splash"], ["plug"]]);
  });

  it("clears everything away for the next round", () => {
    const { tub, group, play } = open();
    const start = picture(tub.group);
    play(SPLASH, 0.5);
    expect(picture(tub.group)).not.toBe(start);
    play(matchWith("round", home(0, 40)), FRAME);
    expect(picture(tub.group)).toBe(start);
    expect(seen(group)).toEqual([]);
    // The next ending starts from the beginning again.
    play(HOLD, 1.2, () => expect(seen(group)).toEqual([]));
  });

  it("shows only the last picture to whoever wants less motion", () => {
    const [normal, still] = [open(), open(true)];
    normal.play(SPLASH, 4);
    const rest = picture(normal.tub.group, normal.group);
    // The winner is clear when the ride begins, and nobody has to watch it.
    for (const match of [SPLASH, RIDE]) still.play(match, 0.5, () => expect(picture(still.tub.group, still.group)).toBe(rest));

    normal.play(HOLD, 4);
    still.play(HOLD, FRAME);
    const held = picture(still.tub.group, still.group);
    const [plug, puff] = [normal, still].map(({ group }) => seen(group).length) as [number, number];
    expect(puff).toBe(plug + 1); // the plug is in, and the puff stands above it
    still.play(HOLD, 1, () => expect(picture(still.tub.group, still.group)).toBe(held));
    expect(still.heard.mock.calls).toEqual([["splash"], ["plug"]]);
  });

  it("makes its sound at once for whoever wants less motion", () => {
    for (const [match, ending] of [[RIDE, "splash"], [HOLD, "plug"]] as const) {
      const { heard, play } = open(true);
      play(match, FRAME);
      expect(heard.mock.calls).toEqual([[ending]]);
    }
  });
});
