/**
 * Ground Slam on the floor. Before the landing: a line around the area that will be hit, and one that closes in on
 * the Tank as the time runs out. After it: one thick wave with stones, which stops at that same line, and a star of
 * cracked, glowing stone under his fists. Chunks and dust are in slamDebris.ts.
 * Nothing here reaches further than CONFIG.SLAM_RADIUS, the real reach.
 */
import * as THREE from "three";
import { CONFIG } from "@splash-sumo/shared";
import { clamp01, smooth } from "./groundSlam";
import { DEBRIS_END, createDebris, evenRandom } from "./slamDebris";

const REACH = CONFIG.SLAM_RADIUS;
const LANDING = CONFIG.SLAM_WINDUP_MS;
/** Just above the tiles and the danger signs on them. */
const Y = 0.13;
const SEGMENTS = 72;

const COLORS = { line: "#fff0d2", shade: "#1c100c", wave: "#ffe9c2", glow: "#ff8a5c", stone: "#5b4a45", stoneTop: "#8d7468", stoneGlow: "#6d5850" };
/** On a light floor the lines are dark. */
const DARK_LINE = "#4a342b";

/** The wave starts at the fists and is at full reach after this long (ms). */
const WAVE_MS = 120;
const WAVE_FROM = 0.6;
/** The lines, the wave and the star have faded by then (ms after the landing). */
const WAVE_END = 420;
/** How long the star takes to open (ms), and how far its glow reaches (m). It only cools down, it never pulses. */
const STAR_MS = 60;
const STAR = 1.2;
const STONES = 17;
const STONE_HEIGHT = 0.36;
/** With nobody hit the wave goes as far, with lower stones. */
const LOW = 0.6;
const SMALL_STAR = 0.8;

/** How far out the wave is, `ms` after the landing (m). */
export function waveReach(ms: number): number {
  return THREE.MathUtils.lerp(WAVE_FROM, REACH, opened(ms, WAVE_MS));
}
/** 0 to 1, fast at first. The first frame is already on its way. */
const opened = (ms: number, duration: number) => 1 - (1 - clamp01((ms + 17) / (duration + 17))) ** 2.2;

/** A flat ring around the origin from [distance, opacity] stops, inside to outside. */
function band(...stops: Array<readonly [radius: number, opacity: number]>): THREE.BufferGeometry {
  const at: number[] = [], color: number[] = [], index: number[] = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    const a = (i / SEGMENTS) * Math.PI * 2;
    for (const [radius, opacity] of stops) {
      at.push(Math.sin(a) * radius, 0, Math.cos(a) * radius);
      color.push(1, 1, 1, opacity);
    }
  }
  const n = stops.length;
  for (let i = 0; i < SEGMENTS; i++) {
    for (let j = 0; j < n - 1; j++) {
      const a = i * n + j;
      index.push(a, a + 1, a + n, a + 1, a + n + 1, a + n);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 4));
  geometry.setIndex(index);
  return geometry;
}

/** A flat star of 8 uneven points around the origin. The longest reach 1. */
function star(): THREE.BufferGeometry {
  const random = evenRandom(5);
  const POINTS = 8;
  const at = [0, 0, 0], index: number[] = [];
  for (let i = 0; i < POINTS; i++) {
    const angle = (i / POINTS) * Math.PI * 2 + (random() - 0.5) * 0.34;
    const tip = i % 2 ? 0.6 + random() * 0.15 : 0.85 + (i / POINTS) * 0.2;
    for (const [a, r] of [[angle - 0.4, 0.3], [angle, tip]] as const) at.push(Math.sin(a) * r, 0, Math.cos(a) * r);
    const own = 1 + i * 2;
    index.push(0, own, own + 1, 0, own + 1, i === POINTS - 1 ? 1 : own + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(new Array((at.length / 3) * 4).fill(1), 4));
  geometry.setIndex(index);
  return geometry;
}

/** Stone with a light top. */
function stoneGeometry(shape: THREE.BufferGeometry): THREE.BufferGeometry {
  const stone = shape.index ? shape.toNonIndexed() : shape;
  const normal = stone.getAttribute("normal");
  const [side, top] = [new THREE.Color(COLORS.stone), new THREE.Color(COLORS.stoneTop)];
  stone.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: normal.count }, (_, i) => (normal.getY(i) > 0.8 ? top : side).toArray()).flat(), 3));
  return stone;
}

function stoneSpots() {
  const random = evenRandom(9);
  return Array.from({ length: STONES }, (_, i) => ({
    angle: (i / STONES) * Math.PI * 2 + (random() - 0.5) * 0.12,
    height: 0.62 + random() * 0.5,
    width: 0.5 + random() * 0.22,
    back: 0.25 + random() * 0.4,
    side: (random() - 0.5) * 0.6,
  }));
}

export interface SlamLines {
  group: THREE.Group;
  /** `ms` since the tap. */
  show(x: number, z: number, ms: number, calm: boolean): void;
  hide(): void;
}

export interface SlamWave {
  group: THREE.Group;
  /** `ms` is below 0 when the picture is not there yet. */
  start(x: number, z: number, opts: { ms: number; hit: boolean; calm: boolean }): void;
  /** False once it is over. */
  step(dtMs: number): boolean;
  hide(): void;
}

/** Makes the lines and waves of one scene, which share their shapes. */
export function createSlamFloor(lightFloor: boolean): { lines(): SlamLines; wave(): SlamWave } {
  const line = lightFloor ? DARK_LINE : COLORS.line;
  const shapes = {
    edge: band([REACH - 0.1, 1], [REACH, 1]),
    shade: band([REACH - 0.17, 1], [REACH, 1]),
    closing: band([0.92, 1], [1, 1]),
    wave: band([0.55, 0], [0.86, 0.75], [0.9, 1], [1, 1]),
    rim: band([0.98, 1], [1, 1]),
    star: star(),
    stone: stoneGeometry(new THREE.CylinderGeometry(0.34, 0.5, 1, 5)),
    chunk: stoneGeometry(new THREE.DodecahedronGeometry(1, 0)),
  };
  const stoneLook = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, emissive: COLORS.stoneGlow, emissiveIntensity: 0.4 });
  const spots = stoneSpots();
  const debrisOf = createDebris(shapes.chunk, stoneLook, lightFloor);

  function flat(shape: THREE.BufferGeometry, color: string, above: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
    const material = new THREE.MeshBasicMaterial({ color, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(shape, material);
    mesh.position.y = Y + above;
    return mesh;
  }
  const fade = (mesh: ReturnType<typeof flat>, opacity: number) => {
    mesh.visible = opacity > 0.004;
    mesh.material.opacity = opacity;
  };
  const hidden = (...parts: THREE.Object3D[]) => {
    const group = new THREE.Group().add(...parts);
    group.visible = false;
    return group;
  };

  return {
    lines() {
      const shade = flat(shapes.shade, COLORS.shade, 0);
      const edge = flat(shapes.edge, line, 0.004);
      const closing = flat(shapes.closing, line, 0.006);
      const group = hidden(shade, edge, closing);
      return {
        group,
        show(x, z, ms, calm) {
          group.visible = true;
          group.position.set(x, 0, z);
          fade(shade, 0.5 * smooth(ms, 0, 50));
          fade(edge, 0.9 * smooth(ms, 0, 50));
          fade(closing, calm ? 0 : 0.75 * smooth(ms, 0, 90));
          closing.scale.setScalar(THREE.MathUtils.lerp(REACH, 0.55, clamp01(ms / LANDING) ** 1.7));
        },
        hide: () => void (group.visible = false),
      };
    },

    wave() {
      const shade = flat(shapes.shade, COLORS.shade, 0);
      const edge = flat(shapes.edge, line, 0.004);
      const wave = flat(shapes.wave, COLORS.wave, 0.01);
      const rim = flat(shapes.rim, DARK_LINE, 0.012);
      const stones = new THREE.InstancedMesh(shapes.stone, stoneLook, STONES);
      stones.frustumCulled = false; // its bounds would have to follow the wave
      const crack = flat(shapes.star, COLORS.shade, 0.001);
      const glow = flat(shapes.star, COLORS.glow, 0.002);
      const heat = flat(shapes.star, COLORS.wave, 0.003);
      const debris = debrisOf();
      for (const part of debris.parts) part.position.y = Y;
      const group = hidden(shade, edge, wave, rim, stones, crack, glow, heat, ...debris.parts);
      const around = new THREE.Object3D(), slab = new THREE.Object3D();
      around.add(slab);
      let at = 0, someone = true, still = false;

      function draw() {
        const ms = Math.max(0, at);
        const reach = still ? REACH : waveReach(ms);
        const strength = still ? 0.8 * (1 - smooth(ms, 120, WAVE_END)) : 0.95 * (1 - smooth(ms, 110, 360));
        fade(shade, 0.5 * (still ? 1 - smooth(ms, 120, WAVE_END) : 1 - smooth(ms, 60, 300)));
        fade(edge, 0.9 * (1 - smooth(ms, still ? 120 : 140, WAVE_END)));
        fade(wave, strength);
        fade(rim, lightFloor ? strength : 0);
        wave.scale.set(reach, 1, reach);
        rim.scale.copy(wave.scale);
        fade(crack, still ? 0 : 0.75 * (1 - smooth(ms, 160, WAVE_END)));
        fade(glow, still ? 0 : 1 - smooth(ms, 90, 330));
        fade(heat, still ? 0 : 1 - smooth(ms, 30, 160));
        const open = STAR * (someone ? 1 : SMALL_STAR) * THREE.MathUtils.lerp(0.55, 1, opened(ms, STAR_MS));
        crack.scale.setScalar(open + 0.1);
        glow.scale.setScalar(open);
        heat.scale.setScalar(open * 0.65);

        const height = someone ? 1 : LOW;
        if (still) debris.hide();
        else debris.draw(ms, height, someone);
        stones.visible = !still && ms < 330;
        if (!stones.visible) return;
        const up = STONE_HEIGHT * height * Math.min(1, 0.55 + ms / 80) * (1 - smooth(ms, 130, 330));
        spots.forEach((spot, i) => {
          const h = up * spot.height;
          const r = reach - 0.42;
          around.rotation.y = spot.angle;
          around.position.set(Math.sin(spot.angle) * r, Y - 0.04, Math.cos(spot.angle) * r);
          slab.position.y = h / 2;
          slab.rotation.set(spot.back, 0, spot.side);
          if (h > 0.02) slab.scale.set(spot.width * (0.45 + (0.55 * reach) / REACH), h + 0.1, 0.26);
          else slab.scale.setScalar(0);
          around.updateMatrixWorld(true);
          stones.setMatrixAt(i, slab.matrixWorld);
        });
        stones.instanceMatrix.needsUpdate = true;
      }

      return {
        group,
        start(x, z, { ms, hit, calm }) {
          at = ms;
          someone = hit;
          still = calm;
          group.position.set(x, 0, z);
          group.visible = true;
          draw();
        },
        step(dtMs) {
          at += dtMs;
          group.visible = at < (still ? WAVE_END : DEBRIS_END);
          if (group.visible) draw();
          return group.visible;
        },
        hide: () => void (group.visible = false),
      };
    },
  };
}
