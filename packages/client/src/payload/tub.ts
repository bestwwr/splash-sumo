/**
 * The tub: a low wooden bathtub on wheels, and in it a big yellow duck that looks where the path leads. The dashed
 * circle shows how close "at the tub" is. It rolls and does nothing else: no bobbing and no wobbling.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PAYLOAD } from "@splash-sumo/shared/src/payload";
import { LINE_Y, placeOnPath } from "./landmarks";
import { merge, ON_FLOOR, shape } from "./shapes";

/** To the outside of the hoops. */
const RADIUS = PAYLOAD.TUB_RADIUS;
const WHEEL = 0.24;
const DASHES = 31;

export interface Tub {
  group: THREE.Group;
  /** The parts that stand up from the floor. */
  body: THREE.Group;
  /** Shows how close "at the tub" is. */
  circle: THREE.Mesh;
  /** Puts it this far along the path (m). */
  place(meters: number): void;
}

export function createTub(): Tub {
  const axles = [-0.55, 0.55].map((x) => {
    const pair = merge(wheels());
    pair.position.set(x, WHEEL, 0);
    return pair;
  });
  // As tall as a fighter, so that one still sees whoever is behind it.
  const duck = createDuck();
  duck.scale.setScalar(1.55);
  duck.position.y = -0.11;
  const body = new THREE.Group();
  body.add(merge(bath()), duck, ...axles);
  const circle = dashedCircle();
  const group = new THREE.Group();
  group.add(body, shadow(), circle);
  return {
    group,
    body,
    circle,
    place(meters) {
      placeOnPath(group, meters, 0, LINE_Y);
      for (const axle of axles) axle.rotation.z = -meters / WHEEL;
    },
  };
}

function matte(color: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, flatShading: true });
}

function bath(): THREE.Group {
  const wood = ["#d79a5c", "#c98a4c", "#e0a869"].map(matte);
  const hoop = matte("#7a4a2a");
  const water = new THREE.MeshStandardMaterial({ color: "#38dcd6", emissive: "#0f9a9c", emissiveIntensity: 0.7, roughness: 0.12 });
  const foam = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.25 });
  const g = new THREE.Group();
  const staves = 21;
  const middle = RADIUS - 0.11;
  for (let i = 0; i < staves; i++) {
    const angle = (i / staves) * Math.PI * 2;
    const stave = new THREE.BoxGeometry(0.12, 0.56, (2 * Math.PI * middle) / staves + 0.03).rotateY(-angle);
    g.add(shape(stave, wood[i % wood.length]!, Math.cos(angle) * middle, 0.44, Math.sin(angle) * middle));
  }
  for (const y of [0.29, 0.59]) g.add(shape(new THREE.TorusGeometry(RADIUS - 0.045, 0.045, 8, 40).rotateX(Math.PI / 2), hoop, 0, y));
  g.add(shape(new THREE.CircleGeometry(middle, 40).rotateX(-Math.PI / 2), water, 0, 0.6));
  for (const [x, z, size] of [[-0.53, -0.4, 0.14], [-0.66, -0.12, 0.09], [0.16, 0.67, 0.11], [0.36, -0.62, 0.09], [-0.37, 0.61, 0.085]] as const) {
    g.add(shape(new THREE.SphereGeometry(size, 10, 8), foam, x, 0.63, z));
  }
  // The plug hangs over the rim at the back.
  g.add(shape(new THREE.CylinderGeometry(0.02, 0.02, 0.36, 5), matte("#e7c79a"), -RADIUS - 0.015, 0.55));
  g.add(shape(new THREE.SphereGeometry(0.09, 10, 8), matte("#2a1f24"), -RADIUS - 0.015, 0.33));
  return g;
}

export function createDuck(): THREE.Group {
  const yellow = new THREE.MeshStandardMaterial({ color: "#ffc81f", emissive: "#8a5a00", emissiveIntensity: 0.25, roughness: 0.45 });
  const orange = new THREE.MeshStandardMaterial({ color: "#ff7a1c", roughness: 0.5 });
  const ink = new THREE.MeshBasicMaterial({ color: "#1b1210" });
  const ball = (x: number, y: number, z: number) => new THREE.SphereGeometry(1, 20, 14).scale(x, y, z);
  const g = new THREE.Group();
  g.add(shape(ball(0.41, 0.23, 0.33), yellow, -0.05, 0.53));
  g.add(shape(new THREE.ConeGeometry(0.12, 0.24, 10).rotateZ(0.75), yellow, -0.42, 0.68));
  g.add(shape(ball(0.23, 0.23, 0.23), yellow, 0.17, 0.74));
  g.add(shape(ball(0.14, 0.05, 0.12), orange, 0.41, 0.7));
  for (const side of [-1, 1]) {
    g.add(shape(ball(0.23, 0.13, 0.09), yellow, -0.09, 0.59, side * 0.29));
    g.add(shape(ball(0.042, 0.042, 0.042), ink, 0.34, 0.81, side * 0.12));
  }
  return merge(g);
}

/** Two wheels on one axle. They have corners, so that one can see them turn. */
function wheels(): THREE.Group {
  const tire = matte("#4a3a44");
  const hub = matte("#d98549");
  const g = new THREE.Group();
  for (const side of [-0.8, 0.8]) {
    g.add(shape(new THREE.CylinderGeometry(WHEEL, WHEEL, 0.18, 10).rotateX(Math.PI / 2), tire, 0, 0, side));
    g.add(shape(new THREE.CylinderGeometry(0.11, 0.11, 0.23, 6).rotateX(Math.PI / 2), hub, 0, 0, side));
  }
  return g;
}

/** Dark under the tub, and clear at its rim. */
function shadow(): THREE.Mesh {
  const geometry = new THREE.CircleGeometry(1.8, 32).rotateX(-Math.PI / 2);
  const colors = new Float32Array(geometry.getAttribute("position").count * 4); // black and clear everywhere …
  colors[3] = 0.65; // … except for its first point, the middle
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 4));
  return onFloor(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false }));
}

function dashedCircle(): THREE.Mesh {
  const part = (Math.PI * 2) / DASHES;
  const dashes = Array.from({ length: DASHES }, (_, i) =>
    new THREE.RingGeometry(PAYLOAD.TUB_REACH - 0.035, PAYLOAD.TUB_REACH + 0.035, 6, 1, i * part, part * 0.6).rotateX(-Math.PI / 2),
  );
  return onFloor(mergeGeometries(dashes), new THREE.MeshBasicMaterial({ color: "#fff6ec", opacity: 0.85, transparent: true, depthWrite: false }));
}

function onFloor(geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
  const mesh = shape(geometry, material, 0, 0.035);
  mesh.renderOrder = ON_FLOOR.TUB;
  return mesh;
}
