import * as THREE from "three";
import { createArena, createCrater, type ArenaView } from "./arena";
import { createLava } from "./lava";
import { createFx } from "./fx";
import type { FighterModel } from "./fighters";
import { createSkillFx, type SkillFx } from "./skillFx";
import type { Outlines } from "./starPlates";
import { createCameraShake, type ShakeMoment } from "./cameraShake";

export interface GameScene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  arena: ArenaView;
  fx: ReturnType<typeof createFx>;
  skillFx: SkillFx;
  updateLava(t: number): void;
  shake(moment: ShakeMoment): void;
  /** `figures` are those of the match, for the stars over whoever slips. */
  render(dt: number, figures?: Outlines): void;
  resize(): void;
  /** Mounts a fighter at the arena center with a close camera framed left (~35% of width); null restores the match camera.
   *  `onTile` stands it on top of the center tile; without, its soles are a little inside (see home.ts). */
  setShowcase(model: FighterModel | null, onTile?: boolean): void;
}

/** Half-width (m) of the play area the camera must always fit. */
const FIT_RADIUS = 6.7;
/** Showcase camera: distance multiplier and how far (fraction of width) the view shifts so the fighter sits at ~35%. */
const SHOWCASE_DIST = 5.8;
const SHOWCASE_PITCH = THREE.MathUtils.degToRad(18);
const SHOWCASE_YAW = 0.5; // 3/4 view
const SHOWCASE_SHIFT = 0.15;
const CAMERA_PITCH = THREE.MathUtils.degToRad(58); // elevation angle above the floor
/** Fog band for the standard landscape camera, and that camera's distance (m). */
const FOG_NEAR = 22;
const FOG_FAR = 45;
const LANDSCAPE_DIST = 18;

export function createScene(canvas: HTMLCanvasElement, tileCount: number): GameScene {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // DPR cap (§3.5)
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  // Phone screens read darker (smaller, often dimmed, viewed in daylight): brighten touch devices a little.
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  renderer.toneMappingExposure = touch ? 1.35 : 1.1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#1a0d0a");
  const fog = new THREE.Fog("#1a0d0a", FOG_NEAR, FOG_FAR);
  scene.fog = fog;

  // Camera sits on +z looking at the origin: screen-right = +x, screen-up = −z.
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);

  // Lighting: warm lava bounce from below + soft sky + key light. No shadow maps (blob shadows instead).
  scene.add(new THREE.HemisphereLight("#ffd8b0", "#ff4a10", 1.1));
  const key = new THREE.DirectionalLight("#fff1dd", 1.6);
  key.position.set(-4, 10, 6);
  scene.add(key);
  const lavaGlow = new THREE.PointLight("#ff5a1a", 30, 18, 1.6);
  lavaGlow.position.set(0, -1.5, 0);
  scene.add(lavaGlow);

  const lava = createLava();
  scene.add(lava.mesh);
  scene.add(createCrater());
  const arena = createArena(tileCount);
  scene.add(arena.group);
  const fx = createFx(scene);
  const skillFx = createSkillFx(scene);

  const cameraShake = createCameraShake();
  let showcase: FighterModel | null = null;
  let showcaseOnTile = false;
  const base = new THREE.Vector3();
  const footPos = new THREE.Vector3();
  const size = new THREE.Vector2();

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Distance so that FIT_RADIUS fits horizontally and vertically (foreshortened by pitch).
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
    const distV = (FIT_RADIUS * Math.sin(CAMERA_PITCH) + 0.5) / Math.tan(vFov / 2);
    const distH = FIT_RADIUS / Math.tan(hFov / 2);
    const dist = Math.max(distV, distH);
    // Fog is tuned for the landscape camera (~18 m back: 22–45 m). Keep the same margins when a narrow
    // (portrait) screen pushes the camera further out, or the whole arena sinks into the fog.
    fog.near = Math.max(FOG_NEAR, dist + FOG_NEAR - LANDSCAPE_DIST);
    fog.far = Math.max(FOG_FAR, dist + FOG_FAR - LANDSCAPE_DIST);
    const portrait = w < h;
    if (showcase) {
      const distance = portrait ? Math.max(7, 3.8 / camera.aspect) : SHOWCASE_DIST;
      base.set(0, 0.76 + Math.sin(SHOWCASE_PITCH) * distance, Math.cos(SHOWCASE_PITCH) * distance);
    }
    else base.set(0, Math.sin(CAMERA_PITCH) * dist, Math.cos(CAMERA_PITCH) * dist);
    camera.position.copy(base);
    camera.lookAt(0, showcase ? 0.76 : -0.3, showcase ? 0 : 0.4);
    if (showcase) camera.setViewOffset(w, h, portrait ? 0 : w * SHOWCASE_SHIFT, h * (portrait ? 0.17 : 0.05), w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    if (showcase) {
      // Publish the fighter's foot position (px) so the Home chips can sit just under it.
      camera.updateMatrixWorld();
      footPos.set(0, 0, 0).project(camera);
      const rootEl = document.documentElement.style;
      rootEl.setProperty("--showcase-x", `${((footPos.x + 1) / 2) * w}px`);
      rootEl.setProperty("--showcase-y", `${((1 - footPos.y) / 2) * h}px`);
    }
  }
  resize();

  return {
    renderer,
    scene,
    camera,
    arena,
    fx,
    skillFx,
    updateLava: lava.update,
    shake: cameraShake.start,
    render(dt, figures) {
      // Tile 0 is the center. Every frame: after a match the tiles only come back up with the next arena.update.
      if (showcase && showcaseOnTile) showcase.root.position.y = arena.surfaceHeight(0);
      camera.position.copy(base);
      camera.translateY(-cameraShake.step(dt));
      fx.update(dt);
      if (figures) skillFx.placeStars(figures, camera, renderer.getSize(size).y, dt);
      renderer.render(scene, camera);
    },
    resize,
    setShowcase(model, onTile = false) {
      if (showcase) scene.remove(showcase.root);
      showcase = model;
      showcaseOnTile = onTile;
      if (model) {
        model.root.position.set(0, 0, 0);
        model.root.rotation.y = SHOWCASE_YAW;
        scene.add(model.root);
      }
      resize();
    },
  };
}
