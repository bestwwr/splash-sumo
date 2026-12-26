/** The payload map on the screen: floor, landmarks and volcano, with their own light and camera. */
import * as THREE from "three";
import type { Tile } from "@splash-sumo/shared";
import { LENS, type Shot, type View } from "./camera";
import { createFloor, type Floor } from "./floor";
import { createLandmarks } from "./landmarks";
import { createLava, createSparks, createWalls } from "./volcano";

const DUSK = "#2a1310";

export interface Stage {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  floor: Floor;
  /** Shows the map from this place. */
  look(view: View, shot: Shot): void;
  /** Keeps the lava and the sparks moving. */
  update(seconds: number): void;
}

/** With `still`, the lava stands still and there are no sparks. */
export function createStage(tiles: readonly Tile[], still: boolean): Stage {
  const scene = new THREE.Scene();
  const fog = new THREE.Fog(DUSK);
  scene.fog = fog;
  scene.background = new THREE.Color(DUSK);
  const camera = new THREE.PerspectiveCamera(LENS, 1, 0.5, 200);

  scene.add(new THREE.HemisphereLight("#ffe2c4", "#ff5a1c", 1.25));
  const sun = new THREE.DirectionalLight("#fff1dd", 2);
  sun.position.set(-5, 10, 7);
  scene.add(sun);

  const floor = createFloor(tiles);
  const lava = createLava();
  const sparks = createSparks();
  sparks.points.visible = !still;
  scene.add(floor.group, createLandmarks(), createWalls(), lava.mesh, sparks.points);

  return {
    scene,
    camera,
    floor,
    look(view, shot) {
      view.aim(camera, shot);
      // The haze starts behind the map, however far away the camera is.
      fog.near = shot.away + 9;
      fog.far = shot.away + 42;
    },
    update(seconds) {
      if (still) return;
      lava.update(seconds);
      sparks.update(seconds);
    },
  };
}
