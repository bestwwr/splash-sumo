/**
 * The gate the pushers wait behind in the set-up: a rope with floats, like between the lanes of a swimming pool, from
 * one side of the floor to the other. With GO! it opens in the middle, and each half slides to its post.
 */
import * as THREE from "three";
import { isSetup, PAYLOAD, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { placeOnPath } from "./landmarks";
import { merge, shape } from "./shapes";

/** The posts stand in the lava on both sides of the floor, this far from the middle of the path (m). */
const POSTS = [-4.3, 5.4] as const;
/** The tops of the two posts. */
export const GATE_POSTS = POSTS.map((side) => {
  const top = new THREE.Object3D();
  placeOnPath(top, PAYLOAD.GATE, side, 1);
  return top.position;
});
/** From a post to the middle between them (m). */
const HALF = (POSTS[1] - POSTS[0]) / 2;
/** How high the rope hangs (m). */
const ROPE = 0.5;
const FLOATS = 16;
/** So long it takes to open (ms). */
const OPENS = 350;

export interface Gate {
  group: THREE.Group;
  /** Closed in the set-up, and open from then on. */
  show(match: PayloadMatch): void;
}

/** With `still`, it does not slide, but is open at once. */
export function createGate(still: boolean): Gate {
  const wood = new THREE.MeshStandardMaterial({ color: "#e7c79a", roughness: 0.8 });
  const yellow = new THREE.MeshStandardMaterial({ color: "#ffd23f", roughness: 0.6, emissive: "#6b4a00", emissiveIntensity: 0.5 });
  const white = new THREE.MeshStandardMaterial({ color: "#fff6ec", roughness: 0.6, emissive: "#5a4a44", emissiveIntensity: 0.5 });
  const half = merge(createHalf(yellow, white, wood));
  const halves = [half, half.clone()];
  const posts = new THREE.Group();
  POSTS.forEach((side, i) => {
    halves[i]!.position.z = side;
    halves[i]!.rotation.y = i * Math.PI;
    posts.add(shape(new THREE.CylinderGeometry(0.07, 0.07, 2.2, 8), wood, 0, -0.3, side));
    posts.add(shape(new THREE.SphereGeometry(0.14, 12, 8), yellow, 0, 0.85, side));
  });
  const group = new THREE.Group().add(merge(posts), ...halves);
  placeOnPath(group, PAYLOAD.GATE);
  return {
    group,
    show({ round }) {
      const open = isSetup(round) ? 0 : still ? 1 : Math.min(1, round.timeMs / OPENS);
      for (const part of halves) {
        part.visible = open < 1;
        part.scale.z = 1 - open;
      }
    },
  };
}

/** From its post to the middle. */
function createHalf(yellow: THREE.Material, white: THREE.Material, rope: THREE.Material): THREE.Group {
  const length = HALF / FLOATS;
  const g = new THREE.Group();
  g.add(shape(new THREE.CylinderGeometry(0.03, 0.03, HALF, 6).rotateX(Math.PI / 2), rope, 0, ROPE, HALF / 2));
  for (let i = 0; i < FLOATS; i++) {
    const float = new THREE.CylinderGeometry(0.11, 0.11, length * 0.8, 12).rotateX(Math.PI / 2);
    g.add(shape(float, i % 2 ? white : yellow, 0, ROPE, (i + 0.5) * length));
  }
  return g;
}
