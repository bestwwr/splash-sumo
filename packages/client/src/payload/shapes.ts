import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Flat, see-through things on the floor are drawn in this order, and the fighters' shadows come last. */
export const ON_FLOOR = { CRACKS: -6, LINES: -5, TUB: -4, RIVAL: -3, TEAMMATE: -2, YOU: -1 };

export function shape(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  return mesh;
}

/** Looks the same, but is drawn in as many steps as it has materials, however many shapes there are. */
export function merge(shapes: THREE.Object3D): THREE.Group {
  shapes.updateMatrixWorld(true);
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  shapes.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const { geometry, material, matrixWorld } = o as THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
    parts.set(material, [...(parts.get(material) ?? []), geometry.clone().applyMatrix4(matrixWorld)]);
  });
  const merged = new THREE.Group();
  for (const [material, geometries] of parts) merged.add(new THREE.Mesh(mergeGeometries(geometries), material));
  return merged;
}
