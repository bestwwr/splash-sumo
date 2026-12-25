import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createPayloadTiles, pathPoint } from "@splash-sumo/shared/src/payload";
import { createView, mapPoints } from "../src/payload/camera";

const SCREENS = [
  [390, 844],
  [320, 568],
  [768, 1024],
  [844, 390],
  [932, 430],
  [1280, 720],
] as const;
const MARGINS = { left: 10, right: 30, top: 60, bottom: 100 };

/** Where on the screen a point appears, in screen points from the top left corner. */
function onScreen(point: THREE.Vector3, camera: THREE.Camera, width: number, height: number) {
  const p = point.clone().project(camera);
  return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
}

/** A camera that shows the whole map. */
function wholeMap(width: number, height: number) {
  const points = mapPoints(createPayloadTiles());
  const camera = new THREE.PerspectiveCamera();
  const view = createView(width, height);
  view.aim(camera, view.fit(points, MARGINS));
  camera.updateMatrixWorld();
  return { points, camera };
}

describe("the payload camera", () => {
  it.each(SCREENS)("shows the whole map on a screen of %i x %i, as big as the margins allow", (width, height) => {
    const { points, camera } = wholeMap(width, height);
    const places = points.map((p) => onScreen(p, camera, width, height));
    const xs = places.map((p) => p.x);
    const ys = places.map((p) => p.y);
    const room = {
      left: Math.min(...xs) - MARGINS.left,
      right: width - MARGINS.right - Math.max(...xs),
      top: Math.min(...ys) - MARGINS.top,
      bottom: height - MARGINS.bottom - Math.max(...ys),
    };
    for (const free of Object.values(room)) expect(free).toBeGreaterThan(-0.01);
    // In one direction, the map reaches from edge to edge.
    expect(Math.min(Math.max(room.left, room.right), Math.max(room.top, room.bottom))).toBeLessThan(0.01);
  });

  it("shows the path from left to right on a wide screen, and from bottom to top on a tall one", () => {
    const ends = [0, 20].map((meters) => {
      const { x, z } = pathPoint(meters);
      return new THREE.Vector3(x, 0, z);
    });
    const wide = ends.map((p) => onScreen(p, wholeMap(844, 390).camera, 844, 390));
    expect(wide[1]!.x - wide[0]!.x).toBeGreaterThan(400);
    const tall = ends.map((p) => onScreen(p, wholeMap(390, 844).camera, 390, 844));
    expect(tall[0]!.y - tall[1]!.y).toBeGreaterThan(300);
  });

  it.each(SCREENS)("steers to where the thumb points on a screen of %i x %i", (width, height) => {
    const { camera } = wholeMap(width, height);
    const view = createView(width, height);
    // In the middle of the screen, where nothing leans.
    const from = new THREE.Raycaster();
    from.setFromCamera(new THREE.Vector2(0, 0), camera);
    const middle = from.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0)), new THREE.Vector3())!;
    const move = (dirX: number, dirZ: number) => {
      const to = view.steer({ dirX, dirZ, skill: true });
      expect(to.skill).toBe(true);
      expect(Math.hypot(to.dirX, to.dirZ)).toBeCloseTo(Math.hypot(dirX, dirZ));
      const at = onScreen(middle.clone().add(new THREE.Vector3(to.dirX, 0, to.dirZ)), camera, width, height);
      return { right: at.x - width / 2, down: at.y - height / 2 };
    };
    expect(move(1, 0).right).toBeGreaterThan(5);
    expect(move(1, 0).down).toBeCloseTo(0);
    expect(move(0, -0.5).down).toBeLessThan(-1);
    expect(move(0, -0.5).right).toBeCloseTo(0);
  });
});
