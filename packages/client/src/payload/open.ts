import type * as THREE from "three";
import { createPayloadTiles } from "@splash-sumo/shared/src/payload";
import { prefersReducedMotion } from "../ui/resultsMotion";
import { createView, mapPoints } from "./camera";
import { createStage } from "./stage";

/** Room for the clock above the map and for the thumbs below it, in screen points. */
const UPRIGHT = { left: 8, right: 8, top: 96, bottom: 170 };
const SIDEWAYS = { left: 24, right: 24, top: 52, bottom: 90 };

/** How much of the screen a notch or a round corner covers at this edge (--safe-… in style.css). */
function covered(edge: "l" | "r" | "t" | "b"): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--safe-${edge}`)) || 0;
}

/** Opens the payload mode. It draws with the page's own renderer, in a scene of its own. */
export function openPayload(renderer: THREE.WebGLRenderer): void {
  const tiles = createPayloadTiles();
  const stage = createStage(tiles, { sparks: !prefersReducedMotion() });
  const points = mapPoints(tiles);

  /** The whole map, from a camera that stands still. */
  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    const { left, right, top, bottom } = height > width ? UPRIGHT : SIDEWAYS;
    const view = createView(width, height);
    stage.look(
      view,
      view.fit(points, {
        left: left + covered("l"),
        right: right + covered("r"),
        top: top + covered("t"),
        bottom: bottom + covered("b"),
      }),
    );
  }
  window.addEventListener("resize", resize);
  resize();

  function frame(now: number) {
    requestAnimationFrame(frame);
    stage.update(now / 1000);
    renderer.render(stage.scene, stage.camera);
  }
  requestAnimationFrame(frame);
}
