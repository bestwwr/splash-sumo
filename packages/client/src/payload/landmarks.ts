/**
 * What stands along the path and never moves: the spring at the start, rails all the way, pipes at the two narrow
 * places, and the drain at the finish. Cool water colors turn into hot copper halfway.
 */
import * as THREE from "three";
import { PAYLOAD, pathPoint } from "@splash-sumo/shared/src/payload";
import { merge, ON_FLOOR, shape } from "./shapes";

const NARROW_PLACES = [5, 15];
const HALFWAY = PAYLOAD.PATH_LENGTH / 2;
/** Meters from the middle of the path: the pipes stand in the lava beside it, and the thin lines lie just inside its edges. */
const PIPES = 3.3;
const EDGE_LINES = 2.1;
/** The two rails run under the wheels of the tub. */
const RAILS = 0.72;
/** From the middle of the drain to the inside of its copper ring (m). */
export const DRAIN = 1.53;
/** Flat lines lie just above the tiles, and fighters walk just above the lines. */
export const LINE_Y = 0.105;

/** Puts something on the path, or `side` meters beside its middle, turned the way the path leads. */
export function placeOnPath(object: THREE.Object3D, meters: number, side = 0, y = 0): void {
  const { x, z, dirX, dirZ } = pathPoint(meters);
  object.position.set(x - dirZ * side, y, z + dirX * side);
  object.rotation.y = -Math.atan2(dirZ, dirX);
}

export function createLandmarks(): THREE.Group {
  const copper = new THREE.MeshStandardMaterial({ color: "#d98549", roughness: 0.45, metalness: 0.25, emissive: "#5a2408", emissiveIntensity: 0.35 });
  const dark = new THREE.MeshStandardMaterial({ color: "#2a1b1d", roughness: 0.8 });
  const water = new THREE.MeshStandardMaterial({ color: "#33d8d2", emissive: "#0f9a9c", emissiveIntensity: 0.75, roughness: 0.15 });

  const all = new THREE.Group();
  const add = (object: THREE.Object3D, meters: number, side = 0, y = 0) => {
    placeOnPath(object, meters, side, y);
    all.add(object);
  };
  add(spring(water), 0);
  for (const meters of NARROW_PLACES) {
    const inside = meters < HALFWAY ? water : dark;
    // As low as the floor, so that nobody's feet are hidden behind the one in front.
    for (const side of [-PIPES, PIPES]) add(pipe(copper, inside), meters, side, -0.25);
  }
  add(drain(copper), PAYLOAD.PATH_LENGTH);
  const lines = merge(rails());
  for (const line of lines.children) line.renderOrder = ON_FLOOR.LINES;
  return merge(all).add(lines);
}

function spring(water: THREE.Material): THREE.Group {
  const stone = new THREE.MeshStandardMaterial({ color: "#e0b98a", roughness: 0.8, flatShading: true });
  const foam = new THREE.MeshStandardMaterial({ color: "#f3ffff", transparent: true, opacity: 0.85, roughness: 0.2 });
  const g = new THREE.Group();
  g.add(shape(new THREE.CylinderGeometry(1.87, 2, 0.1, 36), stone, 0, 0.065));
  g.add(shape(new THREE.CircleGeometry(1.6, 40).rotateX(-Math.PI / 2), water, 0, 0.12));
  for (const [x, z, size] of [[0.58, -0.5, 0.18], [-0.67, 0.42, 0.14], [0.17, 0.75, 0.11], [-0.33, -0.75, 0.1]] as const) {
    g.add(shape(new THREE.SphereGeometry(size, 10, 8), foam, x, 0.15, z));
  }
  return g;
}

function drain(copper: THREE.Material): THREE.Group {
  const hot = new THREE.MeshStandardMaterial({ color: "#241215", emissive: "#8a1f0c", emissiveIntensity: 0.7 });
  const rivet = new THREE.MeshStandardMaterial({ color: "#ffd9a0", roughness: 0.8 });
  const g = new THREE.Group();
  g.add(shape(new THREE.CylinderGeometry(2, 2.13, 0.12, 36), copper, 0, 0.055));
  g.add(shape(new THREE.CircleGeometry(DRAIN, 40).rotateX(-Math.PI / 2), hot, 0, 0.12));
  for (let bar = -4; bar <= 4; bar++) {
    const x = bar * 0.32;
    g.add(shape(new THREE.BoxGeometry(0.13, 0.07, 2 * Math.sqrt((DRAIN - 0.03) ** 2 - x ** 2)), copper, x, 0.1));
  }
  for (let i = 0; i < 12; i++) {
    const angle = (i / 12) * Math.PI * 2 + 0.2;
    g.add(shape(new THREE.SphereGeometry(0.08, 8, 6), rivet, Math.cos(angle) * 1.78, 0.11, Math.sin(angle) * 1.78));
  }
  return g;
}

/** A pipe on two legs that stand in the lava, open at both ends. */
function pipe(copper: THREE.Material, inside: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const lying = (radius: number, length: number) => new THREE.CylinderGeometry(radius, radius, length, 18).rotateZ(Math.PI / 2);
  g.add(shape(lying(0.34, 1.2), copper));
  for (const end of [-1, 1]) {
    g.add(shape(lying(0.43, 0.2), copper, end * 0.6));
    g.add(shape(new THREE.CircleGeometry(0.3, 18).rotateY((end * Math.PI) / 2), inside, end * 0.706));
    g.add(shape(new THREE.CylinderGeometry(0.1, 0.14, 2.2, 8), copper, end * 0.4, -1.1));
  }
  return g;
}

/** Two dark rails for the tub, and a thin line along each edge of the path. */
function rails(): THREE.Group {
  const iron = flat("#5b4a55", 0.9);
  const edge = flat("#ffffff", 0.55);
  edge.vertexColors = true;
  const cool = new THREE.Color("#8fe6dd");
  const hot = new THREE.Color("#ffb27a");
  const change = (meters: number) => cool.clone().lerp(hot, THREE.MathUtils.smoothstep(meters, HALFWAY - 1.5, HALFWAY + 1.5));
  const g = new THREE.Group();
  for (const side of [-1, 1]) {
    g.add(new THREE.Mesh(band(side * RAILS, 0.14), iron));
    g.add(new THREE.Mesh(band(side * EDGE_LINES, 0.06, change), edge));
  }
  return g;
}

function flat(color: string, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, side: THREE.DoubleSide });
}

/** A flat band along the whole path, `side` meters beside its middle. */
function band(side: number, width: number, colorAt?: (meters: number) => THREE.Color): THREE.BufferGeometry {
  const pieces = 134;
  const places: number[] = [];
  const colors: number[] = [];
  const corners: number[] = [];
  for (let i = 0; i <= pieces; i++) {
    const meters = -1.8 + ((PAYLOAD.PATH_LENGTH + 3.6) * i) / pieces; // from under the spring to under the drain
    const { x, z, dirX, dirZ } = pathPoint(meters);
    for (const s of [side - width / 2, side + width / 2]) {
      places.push(x - dirZ * s, LINE_Y, z + dirX * s);
      if (colorAt) colors.push(...colorAt(meters).toArray());
    }
    const k = i * 2;
    if (i < pieces) corners.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(places, 3));
  if (colorAt) geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return geometry.setIndex(corners);
}
