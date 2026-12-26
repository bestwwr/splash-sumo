/**
 * What a Ground Slam throws up besides the wave (slamFloor.ts): small chunks that jump out of the floor and drop again,
 * and a ring of dust that rolls out behind the stones. All of it stays inside the real reach.
 */
import * as THREE from "three";
import { CONFIG } from "@splash-sumo/shared";
import { clamp01, smooth } from "./groundSlam";

const REACH = CONFIG.SLAM_RADIUS;
const CHUNKS = 12;
const PUFFS = 14;
/** Thin and close to the color of the floor: paler or thicker dust looks like one more row of stones. */
const DUST = { color: "#c48f61", opacity: 0.48 };
const DUST_ON_LIGHT = { color: "#80543e", opacity: 0.38 };
/** The largest puff (m). */
const PUFF = 0.2;

/** All chunks have dropped by then (ms after the landing). The dust is gone earlier. */
export const DEBRIS_END = 480;

/** Uneven, and always in the same way. */
export function evenRandom(seed: number): () => number {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}

/** All of them around the circle, in an order where the first half alone goes all the way around too. */
function around(count: number, uneven: () => number): number[] {
  const angles = Array.from({ length: count }, (_, i) => (i / count) * Math.PI * 2 + uneven());
  return [...angles.filter((_, i) => i % 2 === 0), ...angles.filter((_, i) => i % 2 === 1)];
}

export interface Debris {
  parts: THREE.Object3D[];
  /** `height` is 1 for a slam that hit somebody. A slam that hit nobody throws up half of everything. */
  draw(ms: number, height: number, hit: boolean): void;
  hide(): void;
}

/** Makes the debris of one scene. The chunks are of the same stone as the wave. */
export function createDebris(chunk: THREE.BufferGeometry, stone: THREE.Material, lightFloor: boolean): () => Debris {
  const random = evenRandom(23);
  const puff = new THREE.IcosahedronGeometry(1, 0);
  const chunkSpots = around(CHUNKS, () => (random() - 0.5) * 0.4).map((angle) => ({
    angle,
    size: 0.09 + random() * 0.09,
    far: 0.85 + random() * 0.6,
    height: 0.55 + random() * 0.5,
    turn: random() * 9,
  }));
  const puffSpots = around(PUFFS, () => random() * 0.3).map((angle) => ({ angle, size: 0.67 + random() * 0.33, turn: random() * 6 }));

  return () => {
    const { color, opacity } = lightFloor ? DUST_ON_LIGHT : DUST;
    const chunks = new THREE.InstancedMesh(chunk, stone, CHUNKS);
    const dustLook = new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true, emissive: color, emissiveIntensity: 0.35, transparent: true, depthWrite: false });
    const dust = new THREE.InstancedMesh(puff, dustLook, PUFFS);
    const piece = new THREE.Object3D();
    const put = (mesh: THREE.InstancedMesh, i: number) => {
      piece.updateMatrix();
      mesh.setMatrixAt(i, piece.matrix);
      mesh.instanceMatrix.needsUpdate = true;
    };
    for (const mesh of [chunks, dust]) mesh.frustumCulled = false; // their bounds would have to follow the pieces

    return {
      parts: [chunks, dust],
      draw(ms, height, hit) {
        chunks.visible = true;
        chunks.count = hit ? CHUNKS : CHUNKS / 2;
        for (let i = 0; i < chunks.count; i++) {
          const spot = chunkSpots[i]!;
          const way = clamp01((ms + 17) / (330 + spot.height * 130));
          const out = THREE.MathUtils.lerp(0.4, spot.far, 1 - (1 - way) ** 1.5);
          piece.position.set(Math.sin(spot.angle) * out, 0.06 + spot.height * height * 4 * way * (1 - way), Math.cos(spot.angle) * out);
          piece.rotation.set(spot.turn + ms * 0.009, spot.turn * 2, ms * 0.007);
          piece.scale.set(1, 0.8, 0.9).multiplyScalar(spot.size * (1 - smooth(way, 0.85, 1)));
          put(chunks, i);
        }

        dustLook.opacity = opacity * smooth(ms, 0, 50) * (1 - smooth(ms, 120, 360));
        dust.visible = dustLook.opacity > 0.004;
        dust.count = hit ? PUFFS : PUFFS / 2;
        const rolled = 1 - (1 - clamp01(ms / 420)) ** 2.2;
        for (let i = 0; i < dust.count; i++) {
          const spot = puffSpots[i]!;
          const out = THREE.MathUtils.lerp(0.5, REACH - 0.32, rolled);
          piece.position.set(Math.sin(spot.angle) * out, 0.1 + 0.19 * rolled * spot.size, Math.cos(spot.angle) * out);
          piece.rotation.set(spot.turn, spot.turn * 2, 0);
          piece.scale.setScalar(PUFF * (0.4 + 0.6 * rolled) * spot.size);
          put(dust, i);
        }
      },
      hide: () => void (chunks.visible = dust.visible = false),
    };
  };
}
