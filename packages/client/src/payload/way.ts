/**
 * Two arrows on the floor in front of the player that show the way to the tub: for a guard in the set-up, and for
 * everyone in the first seconds after GO! They do not move by themselves, and there are none in the circle of the tub.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { isSetup, PAYLOAD, pathPoint, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { ON_FLOOR, shape } from "./shapes";
import { isPushing, isStart, wayToTub } from "./signs";
import { YOU } from "./solo";

/** So far in front of the player, but never under the tub (m). */
const AHEAD = 1.5;
const TUB_EDGE = 1.7;
/** From one arrow to the other, and just above the bars of the drain (m). */
const GAP = 0.36;
const HEIGHT = 0.16;

export interface Way {
  group: THREE.Group;
  show(match: PayloadMatch): void;
}

export function createWay(): Way {
  // First the dark edges, and then the arrows on top of them.
  const parts = (["#171528", "#4ff0e6"] as const).flatMap((color, i) => [-GAP / 2, GAP / 2].map((at) => createArrow(at, i ? 0 : 0.055, color)));
  const paint = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false });
  const arrows = shape(mergeGeometries(parts), paint, 0, HEIGHT);
  arrows.renderOrder = ON_FLOOR.RIVAL; // above the lines and the circle, below the player's rings
  const group = new THREE.Group().add(arrows);
  return {
    group,
    show(match) {
      const { round } = match;
      const far = wayToTub(match) ?? 0;
      const isOpen = !isSetup(round) || !isPushing(match);
      group.visible = match.phase === "round" && isStart(match) && isOpen && far > PAYLOAD.TUB_REACH;
      if (!group.visible) return;
      const tub = pathPoint(round.tubAt);
      const me = round.players.find((p) => p.id === YOU)!;
      const part = Math.max(TUB_EDGE, far - AHEAD) / far;
      group.position.set(tub.x + (me.x - tub.x) * part, 0, tub.z + (me.z - tub.z) * part);
      group.rotation.y = -Math.atan2(tub.z - me.z, tub.x - me.x);
    },
  };
}

/** A ">" flat on the floor, `at` meters along +x. `edge` makes it bigger on all sides (m). */
function createArrow(at: number, edge: number, color: string): THREE.BufferGeometry {
  const more = edge * Math.SQRT2;
  const tip = at + 0.2 + more;
  const arm = 0.31 + more;
  const thick = (0.16 + 2 * edge) / Math.SQRT2;
  const [outside, inside] = [[tip - arm, arm], [tip - arm - thick, arm - thick]] as const;
  const corners = [[tip, 0], outside, inside, [tip - 2 * thick, 0], [inside[0], -inside[1]], [outside[0], -outside[1]]] as const;
  const flat = new THREE.ShapeGeometry(new THREE.Shape(corners.map(([x, y]) => new THREE.Vector2(x, y)))).rotateX(-Math.PI / 2);
  const { r, g, b } = new THREE.Color(color);
  const colors = Array.from({ length: flat.getAttribute("position").count }, () => [r, g, b]);
  return flat.setAttribute("color", new THREE.Float32BufferAttribute(colors.flat(), 3));
}
