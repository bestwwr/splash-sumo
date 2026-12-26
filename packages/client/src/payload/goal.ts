/**
 * The mark to beat in the second round: a striped line across the path where the first team's tub stopped, and a
 * striped towel at each end of it. Turquoise was set by the player's team, coral by the rivals.
 */
import * as THREE from "three";
import type { PayloadMatch } from "@splash-sumo/shared/src/payload";
import { LINE_Y, placeOnPath } from "./landmarks";
import { merge, shape } from "./shapes";

const OURS = "#4ff0e6";
const THEIRS = "#ff7d66";
/** The towels stand at the edge of the path, this far from its middle (m). */
const EDGE = 2.85;
const STRIPES = 26;

export interface Goal {
  group: THREE.Group;
  /** It appears when the first round is over. If that tub got home, there is a time to beat instead (signs.ts). */
  show(match: PayloadMatch): void;
}

export function createGoal(): Goal {
  const team = new THREE.MeshBasicMaterial({ toneMapped: false });
  const white = new THREE.MeshBasicMaterial({ color: "#fff6ec", toneMapped: false });
  const line = merge(createLine(team, white));
  const towels = [-EDGE, EDGE].map((side) => ({ side, towel: merge(createTowel(team, white)) }));
  const group = new THREE.Group().add(line, ...towels.map(({ towel }) => towel));
  return {
    group,
    show({ results: [mark] }) {
      group.visible = mark !== undefined && !mark.home;
      if (!mark) return;
      team.color.set(mark.team === 0 ? OURS : THEIRS);
      placeOnPath(line, mark.meters, 0, LINE_Y + 0.005); // above the rails
      for (const { side, towel } of towels) {
        placeOnPath(towel, mark.meters, side);
        towel.rotation.y = Math.PI / 4; // seen well with the phone upright and sideways
      }
    },
  };
}

function createLine(team: THREE.Material, white: THREE.Material): THREE.Group {
  const length = (2 * EDGE) / STRIPES;
  const g = new THREE.Group();
  for (let i = 0; i < STRIPES; i++) {
    const piece = new THREE.PlaneGeometry(0.16, length).rotateX(-Math.PI / 2);
    g.add(shape(piece, i % 2 ? white : team, 0, 0, (i + 0.5) * length - EDGE));
  }
  return g;
}

/** It hangs between two posts that stand in the lava, so it stays when the tiles there sink. */
function createTowel(team: THREE.Material, white: THREE.Material): THREE.Group {
  const wood = new THREE.MeshStandardMaterial({ color: "#e7c79a", roughness: 0.8 });
  const g = new THREE.Group();
  for (let i = 0; i < 5; i++) g.add(shape(new THREE.BoxGeometry(0.6, 0.1, 0.04), i % 2 ? white : team, 0, 0.42 + i * 0.1));
  for (const x of [-0.33, 0.33]) g.add(shape(new THREE.CylinderGeometry(0.035, 0.035, 2.2, 6), wood, x, -0.15));
  return g;
}
