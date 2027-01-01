/**
 * Pardon Me on screen: the fan behind her while she warns, the spray in the same place, and stars over whoever has
 * slippery feet. The pictures come with the fighter (src/trial); without them nothing here is drawn.
 * The fan is exactly the area that is hit. Nothing moves or blinks, so it is the same with reduced motion.
 */
import * as THREE from "three";
import { CONFIG, SKILL_OF, type Player, type SimEvent } from "@splash-sumo/shared";
import { fighterHeight } from "./fighters";
import { windupBetween, windupMs } from "./groundSlam";

/** Addresses of the pictures. */
export interface SprayArt {
  warning: string;
  burst: string;
  /** One star left, two, three. */
  stars: readonly [string, string, string];
}
let art: SprayArt | null = null;
export function offerSpray(pictures: SprayArt): void {
  art = pictures;
}

export type SprayImpact = Extract<SimEvent, { type: "sprayImpact" }>;

/** The fan pictures are 300 x 160, she stands at (150, 10), and 140 of these are the reach. */
const FAN = { width: 300, height: 160, x: 150, y: 10, reach: 140 };
/** Just above the tiles, like the lines of Ground Slam. */
const Y = 0.13;
/** How long the spray stays (ms). */
export const BURST_MS = 160;
/** The stars on the screen (px), and how far above the head. */
const STARS = { width: 36, height: 15, above: 4 };

/** A flat picture with her at the origin. She looks towards +z, so the fan goes towards -z. */
export function fanGeometry(): THREE.BufferGeometry {
  const scale = CONFIG.SPRAY_REACH / FAN.reach;
  const geometry = new THREE.PlaneGeometry(FAN.width * scale, FAN.height * scale);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((FAN.width / 2 - FAN.x) * scale, 0, (FAN.height / 2 - FAN.y) * scale);
  geometry.rotateY(Math.PI);
  return geometry;
}

/** How many stars somebody has between two moments of the match: one goes after each third of the time. */
export function starsBetween(before: Player, now: Player, alpha: number): number {
  const left = THREE.MathUtils.lerp(before.slipMs, now.slipMs, alpha);
  return before.slipMs > 0 && left > 0 ? Math.min(3, Math.ceil((3 * left) / CONFIG.SLIP_MS - 1e-6)) : 0;
}

/** What one fighter needs. */
export interface SprayMarks {
  /** The picture is `alpha` of the way from `before` to `now`, at (x, z). */
  show(before: Player, now: Player, alpha: number, x: number, z: number): void;
  hide(): void;
}

export interface SprayFx {
  marks(): SprayMarks;
  /** The spray, from the moment the picture reaches it. */
  burst(spray: SprayImpact): void;
  step(dtMs: number): void;
  reset(): void;
}

export function createSprayFx(group: THREE.Group): SprayFx {
  const fan = fanGeometry();
  const loader = new THREE.TextureLoader();
  const looks = new Map<string, THREE.Texture>();
  function look(url: string): THREE.Texture {
    let texture = looks.get(url);
    if (!texture) {
      texture = loader.load(url);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 4;
      looks.set(url, texture);
    }
    return texture;
  }
  let ready = false;
  /** Loads all of it when a fighter who sprays is first in a match, so that nothing is late. */
  function prepare(pictures: SprayArt) {
    if (ready) return;
    ready = true;
    for (const url of [pictures.warning, pictures.burst, ...pictures.stars]) look(url);
  }
  const painted = { transparent: true, depthWrite: false, toneMapped: false, fog: false };

  function flat(url: string): THREE.Mesh {
    const mesh = new THREE.Mesh(fan, new THREE.MeshBasicMaterial({ ...painted, map: look(url) }));
    mesh.position.y = Y;
    mesh.visible = false;
    group.add(mesh);
    return mesh;
  }
  function place(mesh: THREE.Mesh, x: number, z: number, facing: number) {
    mesh.position.set(x, Y, z);
    mesh.rotation.y = facing;
    mesh.visible = true;
  }

  const size = new THREE.Vector2();
  function starSprite(pictures: SprayArt): THREE.Sprite {
    // Always in front: nobody may hide how long somebody still slips.
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ ...painted, depthTest: false, sizeAttenuation: false, map: look(pictures.stars[2]) }));
    sprite.center.set(0.5, -STARS.above / STARS.height);
    sprite.renderOrder = 10;
    sprite.visible = false;
    // The same number of pixels on every screen.
    sprite.onBeforeRender = (renderer, _scene, camera) => {
      const perPixel = (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov) / 2)) / renderer.getSize(size).y;
      sprite.scale.set(STARS.width * perPixel, STARS.height * perPixel, 1);
      sprite.updateMatrixWorld();
    };
    group.add(sprite);
    return sprite;
  }

  const bursts: Array<{ mesh: THREE.Mesh; ms: number }> = [];
  const burstsFree: THREE.Mesh[] = [];

  return {
    marks() {
      let warning: THREE.Mesh | null = null;
      let stars: THREE.Sprite | null = null;
      /** The heading of the tap. Your own fighter may be drawn turning again a moment before the release. */
      let heading: number | null = null;
      return {
        show(before, now, alpha, x, z) {
          if (!art) return;
          if (SKILL_OF[now.character] === "spray") prepare(art);
          const warns = windupBetween(before, now, alpha, "spray") >= 0;
          if (warns) {
            heading ??= (windupMs(now, "spray") >= 0 ? now : before).facing;
            place((warning ??= flat(art.warning)), x, z, heading);
          } else {
            heading = null;
            if (warning) warning.visible = false;
          }

          const count = starsBetween(before, now, alpha);
          if (count) {
            stars ??= starSprite(art);
            stars.material.map = look(art.stars[count - 1]!);
            stars.position.set(x, fighterHeight(now.character), z);
          }
          if (stars) stars.visible = count > 0;
        },
        hide() {
          heading = null;
          if (warning) warning.visible = false;
          if (stars) stars.visible = false;
        },
      };
    },
    burst({ x, z, facing }) {
      if (!art) return;
      const mesh = burstsFree.pop() ?? flat(art.burst);
      place(mesh, x, z, facing);
      bursts.push({ mesh, ms: 0 });
    },
    step(dtMs) {
      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i]!;
        b.ms += dtMs;
        if (b.ms < BURST_MS) continue;
        b.mesh.visible = false;
        burstsFree.push(b.mesh);
        bursts.splice(i, 1);
      }
    },
    reset() {
      for (const { mesh } of bursts.splice(0)) {
        mesh.visible = false;
        burstsFree.push(mesh);
      }
    },
  };
}
