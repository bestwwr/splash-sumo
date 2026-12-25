/**
 * The camera of the payload mode looks at the map from the front and a bit from above (2.5D). Its angle never
 * changes, only its place. A wide screen shows the path from left to right, a tall one from bottom to top.
 */
import * as THREE from "three";
import { HEX_SIZE, hexToWorld, type Tile } from "@splash-sumo/shared";
import type { InputState } from "../input/input";

/** How high above the floor the camera looks from. */
const ANGLE = THREE.MathUtils.degToRad(38);
/** How much the lens takes in from top to bottom, in degrees. */
export const LENS = 38;
/** A close-up shows this much from edge to edge of the screen's shorter side, in meters. */
const CLOSE_UP = 7.2;
/** A fighter with some air above the head, in meters. */
const FIGHTER_HEIGHT = 1.4;

/** Room to keep free at the edges of the screen, in screen points. */
export interface Margins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** A place of the camera, in meters along the picture: to the right, up, and away from the map. */
export interface Shot {
  right: number;
  up: number;
  away: number;
}

export interface View {
  /** The closest shot that keeps every point inside the margins. */
  fit(points: readonly THREE.Vector3[], margins: Margins): Shot;
  /** A close shot of this point, in the middle between the margins. */
  closeUp(point: THREE.Vector3, margins: Margins): Shot;
  /** This shot, changed only as much as it takes to keep every point inside the margins. */
  keep(shot: Shot, points: readonly THREE.Vector3[], margins: Margins): Shot;
  /** Puts the camera there. */
  aim(camera: THREE.PerspectiveCamera, shot: Shot): void;
  /** Turns a direction on the screen into the same direction on the floor. */
  steer(input: InputState): InputState;
}

export function createView(width: number, height: number): View {
  const upright = height > width;
  // The three directions of the picture. The path leads along +x.
  const right = upright ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const down = upright ? new THREE.Vector3(-1, 0, 0) : new THREE.Vector3(0, 0, 1); // on the floor, to the camera
  const away = down.clone().multiplyScalar(Math.cos(ANGLE)).setY(Math.sin(ANGLE));
  const up = new THREE.Vector3().crossVectors(away, right);
  const turn = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, away));
  /** What the lens takes in per meter of distance, from the middle of the screen to its edge. */
  const tall = Math.tan(THREE.MathUtils.degToRad(LENS) / 2);
  const wide = (tall * width) / height;

  /**
   * One direction of the picture: between which places may the camera stand, so that all points are inside the
   * margins? `low` and `high` say how far a point may be from the middle of the screen, per meter of distance.
   */
  function room(points: readonly THREE.Vector3[], direction: THREE.Vector3, low: number, high: number) {
    let from = -Infinity;
    let to = Infinity;
    for (const p of points) {
      const at = p.dot(direction);
      const nearer = p.dot(away);
      from = Math.max(from, at + high * nearer);
      to = Math.min(to, at - low * nearer);
    }
    return {
      /** At this distance only one place is left. */
      closest: (from - to) / (low + high),
      middle: (distance: number) => (from - high * distance + to + low * distance) / 2,
      nearest: (place: number, distance: number) => Math.max(from - high * distance, Math.min(to + low * distance, place)),
    };
  }

  function rooms(points: readonly THREE.Vector3[], margins: Margins) {
    return {
      x: room(points, right, wide * (1 - (2 * margins.left) / width), wide * (1 - (2 * margins.right) / width)),
      y: room(points, up, tall * (1 - (2 * margins.bottom) / height), tall * (1 - (2 * margins.top) / height)),
    };
  }

  return {
    fit(points, margins) {
      const { x, y } = rooms(points, margins);
      const distance = Math.max(x.closest, y.closest);
      return { right: x.middle(distance), up: y.middle(distance), away: distance };
    },
    closeUp(point, margins) {
      const { x, y } = rooms([point], margins);
      const distance = point.dot(away) + CLOSE_UP / (2 * Math.min(wide, tall));
      return { right: x.middle(distance), up: y.middle(distance), away: distance };
    },
    keep(shot, points, margins) {
      const { x, y } = rooms(points, margins);
      const distance = Math.max(shot.away, x.closest, y.closest);
      return { right: x.nearest(shot.right, distance), up: y.nearest(shot.up, distance), away: distance };
    },
    aim(camera, shot) {
      camera.fov = LENS;
      camera.aspect = width / height;
      camera.quaternion.copy(turn);
      camera.position.set(0, 0, 0);
      camera.position.addScaledVector(right, shot.right).addScaledVector(up, shot.up).addScaledVector(away, shot.away);
      camera.updateProjectionMatrix();
    },
    steer: ({ dirX, dirZ, skill }) => ({
      dirX: right.x * dirX + down.x * dirZ,
      dirZ: right.z * dirX + down.z * dirZ,
      skill,
    }),
  };
}

/** Everything that must be on the screen to see the whole map: the corners of its tiles, and a fighter on each. */
export function mapPoints(tiles: readonly Tile[]): THREE.Vector3[] {
  return tiles.flatMap((tile) => {
    const { x, z } = hexToWorld(tile);
    const corners = [0, 1, 2, 3, 4, 5].map((corner) => {
      const angle = (corner * Math.PI) / 3;
      return new THREE.Vector3(x + Math.sin(angle) * HEX_SIZE, 0, z + Math.cos(angle) * HEX_SIZE);
    });
    return [...corners, new THREE.Vector3(x, FIGHTER_HEIGHT, z)];
  });
}
