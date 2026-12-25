/**
 * What says who is who on the floor, by its shape and not only by its color: two white rings are the player, one
 * ring is a teammate, a diamond is a rival. Dark edges make the marks stand out from light stone and from lava.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { ON_FLOOR, shape } from "./shapes";

const DARK = "#171528";
const WHITE = "#ffffff";

/** From the middle to the outside: up to this many meters, in this color, this solid. */
type Rings = [to: number, color: string, opacity: number][];

const MARKS = {
  YOU: flat(48, [[0.46, DARK, 0.45], [0.53, WHITE, 1], [0.6, DARK, 0.45], [0.69, WHITE, 1], [0.74, DARK, 0.6]]),
  TEAMMATE: flat(48, [[0.54, "#0f4a52", 0.55], [0.66, "#4ff0e6", 1], [0.71, DARK, 0.6]]),
  RIVAL: flat(4, [[0.66, "#5e1f1c", 0.55], [0.81, "#ff7d66", 1], [0.87, DARK, 0.6]]),
};
const PAINT = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false });

/** Lies under a fighter's feet. */
export function createMark(who: keyof typeof MARKS): THREE.Mesh {
  const mark = shape(MARKS[who], PAINT, 0, 0.01);
  mark.renderOrder = ON_FLOOR[who];
  return mark;
}

function flat(corners: number, rings: Rings): THREE.BufferGeometry {
  let from = 0;
  const parts = rings.map(([to, color, opacity]) => {
    const ring = new THREE.RingGeometry(from, to, corners).rotateX(-Math.PI / 2);
    const { r, g, b } = new THREE.Color(color);
    const colors = Array.from({ length: ring.getAttribute("position").count }, () => [r, g, b, opacity]);
    ring.setAttribute("color", new THREE.Float32BufferAttribute(colors.flat(), 4));
    from = to;
    return ring;
  });
  return mergeGeometries(parts);
}

const BALL = new THREE.SphereGeometry(0.95, 32, 20);
/** Almost clear in the middle and bright at its edge, from wherever one looks. */
const SOAP = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  vertexShader: /* glsl */ `
    varying vec3 vNormal;
    varying vec3 vToEye;
    void main() {
      vec4 place = modelViewMatrix * vec4(position, 1.0);
      vNormal = normalMatrix * normal;
      vToEye = -place.xyz;
      gl_Position = projectionMatrix * place;
    }
  `,
  fragmentShader: /* glsl */ `
    varying vec3 vNormal;
    varying vec3 vToEye;
    void main() {
      float edge = 1.0 - dot(normalize(vNormal), normalize(vToEye));
      gl_FragColor = vec4(0.78, 0.97, 1.0, 0.1 + 0.85 * pow(edge, 2.5));
    }
  `,
});

/** A soap bubble around somebody who has just come back and is safe for a second. It does not move or blink. */
export function createBubble(): THREE.Mesh {
  const bubble = shape(BALL, SOAP, 0, 0.8);
  bubble.renderOrder = 1; // after everything on the floor
  return bubble;
}
