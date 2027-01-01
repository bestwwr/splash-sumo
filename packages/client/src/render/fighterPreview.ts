import * as THREE from "three";
import { CHARACTER_IDS, type FighterId } from "@splash-sumo/shared";
import { instantiate, loadModel, type LoadedModel, type ModelInstance } from "./fighterModels";
import { createSelectionGesture } from "./selectionMoves";

/**
 * One live fighter in a portrait frame. Draws with the game's own renderer and copies the result into a small
 * canvas laid over the portrait, so there is no second WebGL context. Until the model is ready (or if it never
 * loads) the canvas stays hidden and the portrait under it shows.
 */
export interface FighterPreview {
  /** Put this inside the portrait frame; it covers its parent. */
  canvas: HTMLCanvasElement;
  /**
   * Shows a fighter in Idle, or starting its selection move. Replaces the previous fighter and move at once.
   * `onMainPose` runs once the player has seen the move's main pose.
   */
  show(character: FighterId, withMove: boolean, onMainPose?: () => void): void;
  /** Ends a running move; the fighter stays, in Idle. */
  stop(): void;
  hide(): void;
  /** Call each frame before the main scene renders (this draws over a corner of the main canvas). t in seconds. */
  tick(t: number): void;
}

/** Smallest frame (CSS px) worth a 3D fighter; below it the portrait stays. */
const MIN_FRAME = 56;
/** Visible height and width in fighter heights: room for the raised shoulder and the waving arm. */
const FRAME = 1.24;
const FOV = 20;

export function createFighterPreview(renderer: THREE.WebGLRenderer): FighterPreview {
  const canvas = document.createElement("canvas");
  canvas.className = "fighter-preview";
  canvas.hidden = true;
  canvas.setAttribute("aria-hidden", "true");
  const view = canvas.getContext("2d");

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#2a1712"); // same as the portrait frame
  scene.add(new THREE.HemisphereLight("#ffe6cc", "#ff7a40", 1.6));
  const key = new THREE.DirectionalLight("#fff1dd", 2);
  key.position.set(-3, 5, 6);
  scene.add(key);
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 20);
  camera.position.set(0, 0.62, FRAME / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
  camera.lookAt(0, 0.52, 0);

  const loaded = new Map<FighterId, LoadedModel>();
  const load = (c: FighterId) => void loadModel(c).then((m) => m && loaded.set(c, m));
  CHARACTER_IDS.forEach(load);
  const models = new Map<FighterId, ModelInstance>();
  const gesture = createSelectionGesture();
  let shown: FighterId | null = null;
  let onStage: ModelInstance | null = null;
  let previous = 0;
  const fullView = new THREE.Vector4();

  // A move cut off by leaving the page is not resumed on return.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) gesture.stop();
  });

  function stage(character: FighterId): ModelInstance | null {
    let model = models.get(character);
    if (!model) {
      const source = loaded.get(character);
      if (!source) return null;
      model = instantiate(source, 1);
      models.set(character, model);
    }
    if (onStage !== model) {
      if (onStage) scene.remove(onStage.object);
      scene.add(model.object);
      onStage = model;
    }
    return model;
  }

  function draw(size: number) {
    const ratio = renderer.getPixelRatio();
    const main = renderer.domElement;
    const px = Math.min(Math.round(size * ratio), main.width, main.height);
    if (canvas.width !== px) canvas.width = canvas.height = px;
    renderer.getViewport(fullView);
    renderer.setViewport(0, 0, px / ratio, px / ratio);
    renderer.setScissor(0, 0, px / ratio, px / ratio);
    renderer.setScissorTest(true);
    renderer.render(scene, camera);
    renderer.setScissorTest(false);
    renderer.setViewport(fullView);
    // WebGL counts from the bottom left, the page from the top left.
    view?.drawImage(main, 0, main.height - px, px, px, 0, 0, px, px);
  }

  return {
    canvas,
    show(character, withMove, onMainPose) {
      if (shown !== character) canvas.hidden = true; // never the old fighter under the new name
      shown = character;
      if (!loaded.has(character)) load(character);
      // A model that is still loading arrives in Idle: no move long after the tap.
      if (withMove && loaded.has(character)) gesture.start(character, onMainPose);
      else gesture.stop();
    },
    stop: gesture.stop,
    hide() {
      shown = null;
      gesture.stop();
      canvas.hidden = true;
    },
    tick(t) {
      const dt = Math.max(0, t - previous);
      previous = t;
      if (!shown || !view) return;
      const size = canvas.parentElement?.clientWidth ?? 0;
      const model = size < MIN_FRAME ? null : stage(shown);
      canvas.hidden = !model;
      if (!model) return;
      const { turns, still } = gesture.frame(dt);
      model.pose(false, still ? 0 : t, turns);
      draw(size);
    },
  };
}
