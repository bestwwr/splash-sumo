/**
 * The plate with the dizzy stars over each fighter who slips, in the color of their ring, so that in a pileup nobody's
 * stars seem to belong to somebody else. Everything here is measured in CSS px on the screen, y downwards.
 * A plate only ever moves up and down, never sideways, and never blinks.
 */
import * as THREE from "three";
import { SLOT_COLORS } from "./fighters";

export const PLATE = { width: 42, height: 21, radius: 6, rim: 2, fill: "#1b182c" };
export const STARS = { width: 36, height: 15 };
/** Between a plate and the head below it, two plates, and a plate and the top of the screen. */
export const GAP = { head: 4, plate: 2, screen: 4 };

/** Something that was in the way stays in the way until it is this far off (px) ... */
const LET_GO = 6;
/** ... and the plate stays up until it could have come down for this long (ms). Going up never waits.
 *  Tried on recorded matches of four who spray: shorter, and a plate may come down only to go up again at once. */
const STAY_MS = 300;
/** A way down that is shorter than this (px) is only the other fighter moving a little: the plate goes along. */
const GO_ALONG = 6;
/** How fast a plate follows a head that goes down (ms), so that it does not bob with every step. */
const SETTLE_MS = 250;

/** A fighter who can be seen. */
export interface Figure {
  slot: number;
  /** Where the middle of the fighter is, and a height that goes with them: the plate is measured from it. */
  x: number;
  y: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  /** Their stars, 0 to 3. */
  stars: number;
}
export interface Plate {
  slot: number;
  stars: number;
  /** The middle. */
  x: number;
  top: number;
}

interface Obstacle {
  key: string;
  left: number;
  right: number;
  top: number;
  bottom: number;
  gap: number;
}
interface Memory {
  /** How far the head is above `y`, without the quick ways down. */
  head: number;
  /** How far the plate has been lifted, and since when (ms) it could be lower. */
  lift: number;
  waited: number;
  /** What it had to go over. */
  over: Set<string>;
}

/** Decides where the plates are, frame by frame. */
export function createPlateLayout() {
  const memories = new Map<number, Memory>();

  /** From here up, the first place for the plate that is free. Notes in `over` what it goes over. */
  function rise(bottom: number, x: number, obstacles: readonly Obstacle[], held: ReadonlySet<string>, over: Set<string>): number {
    for (let moved = true; moved; ) {
      moved = false;
      for (const o of obstacles) {
        const slack = held.has(o.key) ? LET_GO : 0;
        if (x + PLATE.width / 2 <= o.left - slack || x - PLATE.width / 2 >= o.right + slack) continue;
        if (bottom <= o.top - o.gap || bottom - PLATE.height >= o.bottom + slack) continue;
        bottom = o.top - o.gap;
        over.add(o.key);
        moved = true;
      }
    }
    return bottom;
  }

  return {
    /** `figures` are all who can be seen, `dt` the ms since the last frame. */
    place(figures: readonly Figure[], dt: number): Plate[] {
      const heads = new Map<number, number>();
      for (const f of figures) {
        const now = f.y - f.top;
        let m = memories.get(f.slot);
        if (!m) memories.set(f.slot, (m = { head: now, lift: 0, waited: 0, over: new Set() }));
        m.head = Math.max(now, now + (m.head - now) * Math.exp(-dt / SETTLE_MS));
        heads.set(f.slot, f.y - m.head);
      }
      for (const slot of memories.keys()) if (!heads.has(slot)) memories.delete(slot);

      const plates: Plate[] = [];
      const taken: Obstacle[] = [];
      // The higher number stays below, so it is placed first and the others go over it.
      for (const f of [...figures].sort((a, b) => b.slot - a.slot)) {
        const m = memories.get(f.slot)!;
        if (!f.stars) {
          m.lift = m.waited = 0;
          m.over.clear();
          continue;
        }
        const others = figures.filter((o) => o !== f).map((o) => ({ key: `fighter ${o.slot}`, left: o.left, right: o.right, top: heads.get(o.slot)!, bottom: o.bottom, gap: GAP.head }));
        const obstacles = [...others, ...taken];
        const own = heads.get(f.slot)! - GAP.head;
        let over = new Set<string>();
        let bottom = rise(own, f.x, obstacles, m.over, over);
        const down = m.lift - (own - bottom);
        m.waited = down > GO_ALONG ? m.waited + dt : 0;
        if (m.waited > 0 && m.waited < STAY_MS) {
          over = new Set([...m.over, ...over]);
          bottom = rise(own - m.lift, f.x, obstacles, m.over, over);
        } else m.waited = 0;
        m.lift = own - bottom;
        m.over = over;
        plates.push({ slot: f.slot, stars: f.stars, x: f.x, top: bottom - PLATE.height });
        taken.push({ key: `plate ${f.slot}`, left: f.x - PLATE.width / 2, right: f.x + PLATE.width / 2, top: bottom - PLATE.height, bottom: bottom + GAP.plate, gap: GAP.plate });
      }

      // No plate leaves the screen. Where that leaves too little room, the higher number goes below the other one.
      plates.reverse();
      plates.forEach((plate, i) => {
        plate.top = Math.max(plate.top, GAP.screen);
        for (let moved = true; moved; ) {
          moved = false;
          for (const upper of plates.slice(0, i)) {
            if (Math.abs(plate.x - upper.x) >= PLATE.width || Math.abs(plate.top - upper.top) > PLATE.height + GAP.plate - 0.01) continue;
            plate.top = upper.top + PLATE.height + GAP.plate;
            moved = true;
          }
        }
      });
      return plates;
    },
    reset() {
      memories.clear();
    },
  };
}

/** One who stands on the arena in the picture. */
export interface Standing {
  id: string;
  slot: number;
  stars: number;
  x: number;
  z: number;
  /** How tall they stand (m). */
  height: number;
}
/** Where the figures of a match are drawn (players.ts). */
export interface Outlines {
  outline(playerId: string, visit: (point: THREE.Vector3) => void): void;
}

/** A rounded rectangle around the origin. */
function rounded(width: number, height: number, radius: number): THREE.ShapeGeometry {
  const [x, y] = [width / 2 - radius, height / 2 - radius];
  const shape = new THREE.Shape();
  shape.absarc(x, y, radius, 0, Math.PI / 2);
  shape.absarc(-x, y, radius, Math.PI / 2, Math.PI);
  shape.absarc(-x, -y, radius, Math.PI, 1.5 * Math.PI);
  shape.absarc(x, -y, radius, 1.5 * Math.PI, 2 * Math.PI);
  return new THREE.ShapeGeometry(shape, 8);
}

/** `picture` has the stars, 1 to 3. */
export function createStarPlates(parent: THREE.Group, picture: (stars: number) => THREE.Texture) {
  const layout = createPlateLayout();
  const rim = rounded(PLATE.width, PLATE.height, PLATE.radius);
  const face = rounded(PLATE.width - 2 * PLATE.rim, PLATE.height - 2 * PLATE.rim, PLATE.radius - PLATE.rim);
  const quad = new THREE.PlaneGeometry(STARS.width, STARS.height);
  const signs = new Map<number, { group: THREE.Group; stars: THREE.MeshBasicMaterial }>();

  function sign(slot: number) {
    let s = signs.get(slot);
    if (!s) {
      const group = new THREE.Group();
      const stars = new THREE.MeshBasicMaterial({ map: picture(3) });
      const layers: Array<[THREE.BufferGeometry, THREE.MeshBasicMaterial]> = [
        [rim, new THREE.MeshBasicMaterial({ color: SLOT_COLORS[slot % 4]! })],
        [face, new THREE.MeshBasicMaterial({ color: PLATE.fill })],
        [quad, stars],
      ];
      layers.forEach(([geometry, material], i) => {
        // Always in front: nobody may hide how long somebody still slips.
        Object.assign(material, { transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false });
        const layer = new THREE.Mesh(geometry, material);
        layer.renderOrder = 10 + i;
        layer.frustumCulled = false;
        group.add(layer);
      });
      parent.add(group);
      signs.set(slot, (s = { group, stars }));
    }
    return s;
  }
  function hide() {
    for (const { group } of signs.values()) group.visible = false;
  }

  const point = new THREE.Vector3();
  /** Frames without stars. */
  let quiet = 0;
  return {
    /** Call it when the camera and the figures are where this frame shows them. `height` is that of the screen (CSS px). */
    place(standing: readonly Standing[], outlines: Outlines, camera: THREE.PerspectiveCamera, height: number, dtMs: number) {
      hide();
      if (!standing.some((s) => s.stars)) {
        layout.reset();
        // The first look at a model takes a few ms: one at a time now, not all of them at the first slip.
        const next = standing[quiet++ % standing.length];
        if (next) outlines.outline(next.id, () => {});
        return;
      }
      camera.updateMatrixWorld();
      const width = height * camera.aspect;
      const onScreen = (p: THREE.Vector3) => {
        p.project(camera);
        return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
      };
      const figures = standing.map(({ id, slot, stars, x, z, height: tall }) => {
        const figure: Figure = { slot, stars, ...onScreen(point.set(x, tall, z)), left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
        outlines.outline(id, (p) => {
          const at = onScreen(point.copy(p));
          figure.left = Math.min(figure.left, at.x);
          figure.right = Math.max(figure.right, at.x);
          figure.top = Math.min(figure.top, at.y);
          figure.bottom = Math.max(figure.bottom, at.y);
        });
        return figure;
      });
      // One meter in front of the camera, where this is one pixel.
      const pixel = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / height;
      for (const plate of layout.place(figures, dtMs)) {
        const { group, stars } = sign(plate.slot);
        stars.map = picture(plate.stars);
        group.position.set((plate.x - width / 2) * pixel, (height / 2 - plate.top - PLATE.height / 2) * pixel, -1).applyMatrix4(camera.matrixWorld);
        group.quaternion.copy(camera.quaternion);
        group.scale.setScalar(pixel);
        group.visible = true;
      }
    },
    reset() {
      hide();
      layout.reset();
    },
  };
}
