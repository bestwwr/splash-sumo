/** Everything around the payload map: the lava lake, the walls of the volcano, and sparks in the air. */
import * as THREE from "three";
import { createRng } from "@splash-sumo/shared";
import { PAYLOAD } from "@splash-sumo/shared/src/payload";

/** The lava lies this far below the floor. */
export const LAVA_Y = -1.15;
/** The middle of the map, and with it of the lake. */
const MIDDLE_X = PAYLOAD.FINISH_X / 2;
/** Half the length and half the width of the lake. */
const LAKE = { X: 20.1, Z: 10.7 };

/** Flowing lava like in today's arena, but darker and for a long lake, so that the floor stands out. */
export function createLava() {
  const time = { value: 0 };
  const material = new THREE.ShaderMaterial({
    uniforms: { uTime: time, uMiddle: { value: MIDDLE_X } },
    vertexShader: /* glsl */ `
      varying vec2 vPlace;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vPlace = world.xz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      uniform float uTime;
      uniform float uMiddle;
      varying vec2 vPlace;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p); vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
                   mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
      }
      float layers(vec2 p) {
        return 0.5 * noise(p) + 0.25 * noise(p * 2.03) + 0.125 * noise(p * 4.12);
      }
      void main() {
        vec2 p = vPlace * 0.35;
        float t = uTime * 0.12;
        float n = layers(p + vec2(t, -t * 0.7) + layers(p * 1.7 - t) * 0.8);
        float bubbles = smoothstep(0.78, 0.92, noise(p * 3.0 + vec2(0.0, uTime * 0.25)));
        vec3 color = mix(vec3(0.45, 0.04, 0.02), vec3(1.0, 0.35, 0.03), smoothstep(0.25, 0.75, n));
        color = mix(color, vec3(1.0, 0.85, 0.35), smoothstep(0.72, 0.95, n) * 0.8 + bubbles * 0.6);
        float d = length(vec2((vPlace.x - uMiddle) * 0.62, vPlace.y));
        gl_FragColor = vec4(color * mix(0.82, 0.3, smoothstep(10.0, 22.0, d)), 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(140, 140).rotateX(-Math.PI / 2), material);
  mesh.position.set(MIDDLE_X, LAVA_Y, 0);
  return { mesh, update: (seconds: number) => void (time.value = seconds) };
}

/**
 * Walls of stone columns around the lake. They are high behind the map and low in front of it, whichever way the
 * phone is held: seen from the front, "behind" is -z on a wide screen and +x on a tall one.
 */
export function createWalls(): THREE.Object3D {
  const random = createRng(21);
  const colors = ["#33242d", "#2b1e27", "#3a2932", "#261a22"].map((c) => new THREE.Color(c));
  const columns: { place: THREE.Vector3; width: number }[] = [];
  for (let ring = 0; ring < 6; ring++) {
    const x = LAKE.X + ring * 1.7;
    const z = LAKE.Z + ring * 1.7;
    const count = Math.round((x + z) * 2.6);
    for (let i = 0; i < count; i++) {
      const angle = ((i + (ring % 2) * 0.5) / count) * Math.PI * 2 + random() * 0.05;
      const behind = THREE.MathUtils.smoothstep((Math.cos(angle) - Math.sin(angle)) * Math.SQRT1_2, -0.1, 0.75);
      if (ring === 0 && random() > 0.5 + behind * 0.4) continue; // a ragged shore
      const height = 0.15 + random() * 0.5 + behind * (0.7 + ring * 0.95 + random() * 0.9) + (1 - behind) * ring * 0.05;
      columns.push({
        place: new THREE.Vector3(
          MIDDLE_X + Math.cos(angle) * x + (random() - 0.5) * 0.7,
          LAVA_Y + height,
          Math.sin(angle) * z + (random() - 0.5) * 0.7,
        ),
        width: 0.85 + random() * 0.35,
      });
    }
  }
  const mesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(1, 1.05, 1, 6).translate(0, -0.5, 0),
    new THREE.MeshStandardMaterial({ roughness: 0.8, flatShading: true }),
    columns.length,
  );
  const upwards = new THREE.Vector3(0, 1, 0);
  columns.forEach(({ place, width }, i) => {
    const turn = new THREE.Quaternion().setFromAxisAngle(upwards, random() * 0.5);
    mesh.setMatrixAt(i, new THREE.Matrix4().compose(place, turn, new THREE.Vector3(width, 9, width)));
    mesh.setColorAt(i, colors[Math.floor(random() * colors.length)]!);
  });
  mesh.frustumCulled = false;
  return mesh;
}

/** Sparks that rise from the lava. */
export function createSparks() {
  const random = createRng(5);
  const sparks = Array.from({ length: 140 }, () => ({
    x: MIDDLE_X + random() * 41 - 20.5,
    z: random() * 26 - 13,
    start: random(),
    speed: 0.4 + random() * 0.8,
  }));
  const places = new THREE.BufferAttribute(new Float32Array(sparks.length * 3), 3);
  const points = new THREE.Points(
    new THREE.BufferGeometry().setAttribute("position", places),
    new THREE.PointsMaterial({ map: glow(), size: 0.16, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  points.frustumCulled = false;
  return {
    points,
    update(seconds: number) {
      sparks.forEach(({ x, z, start, speed }, i) => {
        const rise = (seconds * speed * 0.12 + start) % 1;
        const drift = seconds * speed + i;
        places.setXYZ(i, x + Math.sin(drift) * 0.4, LAVA_Y + rise * 5, z + Math.cos(drift) * 0.4);
      });
      places.needsUpdate = true;
    },
  };
}

function glow(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const g = canvas.getContext("2d")!;
  const light = g.createRadialGradient(16, 16, 1, 16, 16, 16);
  light.addColorStop(0, "rgba(255, 220, 140, 1)");
  light.addColorStop(0.4, "rgba(255, 140, 40, 0.8)");
  light.addColorStop(1, "rgba(255, 80, 0, 0)");
  g.fillStyle = light;
  g.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(canvas);
}
