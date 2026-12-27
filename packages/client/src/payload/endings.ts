/**
 * What happens at the drain when a round is over. If the tub has got home, the drain takes it, water shoots up, and a
 * big duck comes up where the heat was. If not, a plug closes the drain, and the volcano makes one tiny puff.
 * All the water stays inside the drain, nothing flashes, and in the end nothing moves.
 */
import * as THREE from "three";
import { createRng } from "@splash-sumo/shared";
import { PAYLOAD, winnerOf, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { DRAIN, LINE_Y, placeOnPath } from "./landmarks";
import { merge, shape } from "./shapes";
import { createDuck, type Tub } from "./tub";

/** Everything here is drawn for a drain this small (m), and then all of it grows to the size of the real one. */
const DRAWN = 0.92;
/** The plug starts to fall when the camera can see the drain (follow.ts), and then it lands (s). */
const PLUG_FALLS = 1.3;
const PLUG_LANDS = 1.65;
/** For whoever wants less motion, the puff stands still as it looks after so many seconds. */
const PUFF_STANDS = 0.6;
/** By then, the tub is gone (s). */
const TUB_GONE = 0.35;
/** Turned like this, the duck and the plug are seen well with the phone upright and sideways. */
const TO_PLAYER = (-3 * Math.PI) / 4;

export interface Endings {
  group: THREE.Group;
  /** Shows the match as it is now, `seconds` after the last time. Returns for how long the ending is on (s). */
  update(match: PayloadMatch, seconds: number): number;
}

export type Ending = "splash" | "plug";

/** With the tub at home, maybe after a ride, or with the plug in the drain. Null while the round is on. */
export function endingOf(match: PayloadMatch): Ending | null {
  if (match.phase === "round") return null;
  // Whoever has passed the mark gets home as well.
  return match.results.at(-1)!.home || winnerOf(match) === match.round.pushing ? "splash" : "plug";
}

/** With `still`, the end of the story is there at once. `play` makes its sound, just when there is something to hear. */
export function createEndings(tub: Tub, still: boolean, play: (ending: Ending) => void): Endings {
  const jet = createJet();
  const drops = createDrops();
  const steam = createSteam();
  const pool = createPool();
  const puff = createPuff();
  const plug = createPlug();
  const duck = createDuck();
  duck.scale.setScalar(1.45);
  duck.rotation.y = TO_PLAYER;
  const group = new THREE.Group().add(jet.mesh, drops.mesh, steam.mesh, pool.group, puff.mesh, plug, duck);
  group.scale.setScalar(DRAIN / DRAWN);
  placeOnPath(group, PAYLOAD.PATH_LENGTH, 0, LINE_Y);

  let shown: Ending | null = null;
  let since = 0;
  let isHeard = false;
  return {
    group,
    update(match, seconds) {
      // First the tub rides home, and then comes the splash.
      const ending = match.phase === "ride" && !still ? null : endingOf(match);
      since = ending !== null && ending === shown ? since + seconds : 0;
      if (ending !== shown) isHeard = false;
      shown = ending;
      const t = still ? Infinity : since;
      if (ending !== null && !isHeard && t >= (ending === "plug" ? PLUG_LANDS : 0)) {
        isHeard = true;
        play(ending);
      }

      const splash = ending === "splash";
      tub.circle.visible = match.phase === "round";
      tub.group.visible = !splash || t < TUB_GONE;
      tub.body.position.y = splash ? -1.55 * rise(t, 0.05, TUB_GONE) ** 2 : 0;
      jet.show(splash ? t : null);
      drops.show(splash ? t : null);
      steam.show(splash ? t : null);
      pool.group.visible = splash;
      pool.cool(rise(t, 1.5, 2.3));
      duck.visible = splash && t > 1.2;
      duck.position.y = -0.48 - 1.1 * (1 - slowDown(rise(t, 1.2, 1.75)));

      const held = ending === "plug";
      plug.visible = held && t > PLUG_FALLS;
      plug.position.y = 6 * (1 - rise(t, PLUG_FALLS, PLUG_LANDS) ** 2);
      puff.show(held ? (still ? PUFF_STANDS : t - PLUG_LANDS) : null);
      return since;
    },
  };
}

/** 0 before `from`, 1 after `to`, and evenly in between. */
const rise = (seconds: number, from: number, to: number) => THREE.MathUtils.clamp((seconds - from) / (to - from), 0, 1);
/** From 0 to 1, fast at first and slowly in the end. */
const slowDown = (part: number) => 1 - (1 - part) ** 3;

interface Effect {
  mesh: THREE.Mesh;
  /** What it looks like after so many seconds. It is not there at null, before its time and after it. */
  show(seconds: number | null): void;
}

function effect(mesh: THREE.Mesh, from: number, to: number, update: (seconds: number) => void): Effect {
  return {
    mesh,
    show(seconds) {
      mesh.visible = seconds !== null && seconds >= from && seconds < to;
      if (mesh.visible) update(seconds!);
    },
  };
}

/** The water that shoots up in the middle. */
function createJet(): Effect {
  const outline = [[0.9, 0], [0.8, 0.12], [0.68, 0.4], [0.58, 0.9], [0.46, 1.5], [0.44, 2], [0.54, 2.5], [0.62, 2.85], [0.52, 3.1], [0.28, 3.25], [0, 3.3]];
  const geometry = new THREE.LatheGeometry(outline.map(([away, up]) => new THREE.Vector2(away, up)), 22);
  const [deep, light, foam] = ["#1fb9bd", "#5ff0e8", "#f3ffff"].map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color, THREE.Color];
  const colors: number[] = [];
  const at = geometry.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const angle = Math.atan2(z, x);
    // Five streaks wind around it, and the top is ragged.
    const streak = Math.sin(angle * 5 + y * 2.2);
    const wide = 1 + 0.13 * streak * Math.min(1, y * 2);
    at.setXYZ(i, x * wide, y > 2 ? y + 0.12 * Math.sin(angle * 3) : y, z * wide);
    const white = Math.max(0.9 * THREE.MathUtils.smoothstep(y, 2.6, 3.25), 1 - y / 0.25, streak > 0.75 ? 0.6 : 0);
    colors.push(...deep.clone().lerp(light, 0.5 + 0.5 * streak).lerp(foam, white).toArray());
  }
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = shape(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, emissive: "#0d6f78", emissiveIntensity: 0.5 }));
  return effect(mesh, 0.08, 1.6, (seconds) => {
    const up = slowDown(rise(seconds, 0.08, 0.5));
    const down = rise(seconds, 0.85, 1.6) ** 2;
    const wide = 1 - 0.35 * down;
    mesh.scale.set(wide, Math.max(0.001, up * (1 - down)), wide);
    mesh.rotation.y = seconds * 2.4;
  });
}

/** The drops around it. They all fall back into the drain. */
function createDrops(): Effect {
  const GRAVITY = 10;
  const random = createRng(9);
  const drops = Array.from({ length: 170 }, () => {
    const angle = random() * Math.PI * 2;
    const up = 4 + 4.5 * random();
    return {
      start: 0.05 + random() * 0.8,
      up,
      flight: (2 * up) / GRAVITY,
      x: Math.cos(angle),
      z: Math.sin(angle),
      from: 0.3 + random() * 0.3,
      to: 0.55 + random() * (DRAWN - 0.65),
      size: 0.04 + random() ** 2 * 0.12,
    };
  });
  const { mesh, set } = balls(drops.length, 1, ["#38dcd6", "#63ece4", "#f3ffff", "#4fe3dc", "#bff8f4"], "#0f7f86");
  return effect(mesh, 0.05, 2.6, (seconds) => {
    drops.forEach(({ start, up, flight, x, z, from, to, size }, i) => {
      const t = THREE.MathUtils.clamp(seconds - start, 0, flight);
      const part = t / flight;
      const away = THREE.MathUtils.lerp(from, to, part);
      const stretched = 1 + Math.abs(up - GRAVITY * t) / 8;
      set(i, x * away, up * t - (GRAVITY / 2) * t * t, z * away, size * Math.min(part * 8, (1 - part) * 6, 1), stretched);
    });
  });
}

/** A few small clouds. They stay behind the duck. */
function createSteam(): Effect {
  const random = createRng(4);
  const clouds = Array.from({ length: 12 }, (_, i) => {
    const angle = Math.PI * (i / 11 - 0.75) + random() * 0.3;
    const away = 0.65 + random() * 0.15;
    return { start: 0.9 + random() * 0.8, x: Math.cos(angle) * away, z: Math.sin(angle) * away, up: 0.9 + random() * 0.9, size: 0.08 + random() * 0.1 };
  });
  const { mesh, set } = balls(clouds.length, 2, ["#ffffff", "#dfeef0"], "#8aa5aa");
  return effect(mesh, 0.9, 3, (seconds) => {
    clouds.forEach(({ start, x, z, up, size }, i) => {
      const part = rise(seconds, start, start + 1.3);
      set(i, x, 0.05 + up * part, z, size * Math.sin(Math.PI * part) * (0.6 + part));
    });
  });
}

/** The puff of the volcano. */
function createPuff(): Effect {
  const LASTS = 1.5;
  const parts = [[0, 0, 0, 0.32], [0.27, -0.06, 0.06, 0.22], [-0.24, 0.03, -0.05, 0.24], [0.05, 0.23, 0.03, 0.23]] as const;
  const { mesh, set } = balls(parts.length, 2, ["#9d9099", "#857883"], "#2c2329");
  return effect(mesh, 0, LASTS, (seconds) => {
    const part = seconds / LASTS;
    const size = 1.2 * Math.sin(Math.PI * part ** 0.6);
    parts.forEach(([x, y, z, radius], i) => set(i, x * (1 + part), 0.5 + 1.4 * slowDown(part) + y * (1 + part), z * (1 + part), radius * size));
  });
}

/** Many balls that are drawn in one step. `set` puts ball `i` somewhere and says how big and how stretched it is. */
function balls(count: number, detail: number, colors: string[], glow: string) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.35, emissive: glow, emissiveIntensity: 0.6 });
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, detail), material, count);
  mesh.frustumCulled = false; // three.js would only look at where the first ball was
  for (let i = 0; i < count; i++) mesh.setColorAt(i, new THREE.Color(colors[i % colors.length]!));
  const [matrix, place, upright, size] = [new THREE.Matrix4(), new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
  return {
    mesh,
    set(i: number, x: number, y: number, z: number, radius: number, stretched = 1) {
      const r = Math.max(radius, 0.0001);
      mesh.setMatrixAt(i, matrix.compose(place.set(x, y, z), upright, size.set(r, r * stretched, r)));
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}

/** What closes the drain after a splash: water, and from the rim it cools to black glass. */
function createPool() {
  const random = createRng(8);
  const geometry = new THREE.RingGeometry(0.001, DRAWN, 13, 3).rotateX(-Math.PI / 2);
  const at = geometry.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const [x, z] = [at.getX(i), at.getZ(i)];
    const away = Math.hypot(x, z);
    if (away > 0.05 && away < DRAWN - 0.05) at.setXYZ(i, x + (random() - 0.5) * 0.16, 0, z + (random() - 0.5) * 0.16);
  }
  // There is nothing around it that glass could mirror. So its facets are painted in different shades.
  const facets = geometry.toNonIndexed();
  const colors: number[] = [];
  for (let i = 0; i < facets.getAttribute("position").count; i += 3) {
    const shade = new THREE.Color(["#15111d", "#1f1929", "#2a2238", "#3a3150", "#5c5480"][Math.floor(random() ** 1.6 * 5)]!).toArray();
    colors.push(...shade, ...shade, ...shade);
  }
  facets.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const black = shape(facets, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: "#0b0912" }), 0, 0.035);
  const blue = new THREE.MeshStandardMaterial({ color: "#38dcd6", emissive: "#0f9a9c", emissiveIntensity: 0.7, roughness: 0.12 });
  const water = shape(new THREE.CircleGeometry(DRAWN, 40).rotateX(-Math.PI / 2), blue, 0, 0.045);
  return {
    group: new THREE.Group().add(black, water),
    cool: (part: number) => water.scale.setScalar(1 - 0.26 * part),
  };
}

function createPlug(): THREE.Group {
  const rubber = new THREE.MeshStandardMaterial({ color: "#2f2733", roughness: 0.6 });
  const metal = new THREE.MeshStandardMaterial({ color: "#ffd9a0", roughness: 0.4 });
  const g = new THREE.Group();
  g.add(shape(new THREE.CylinderGeometry(DRAWN, 0.7, 0.3, 36), rubber, 0, -0.05));
  g.add(shape(new THREE.TorusGeometry(DRAWN - 0.06, 0.05, 8, 40).rotateX(Math.PI / 2), rubber, 0, 0.1));
  g.add(shape(new THREE.TorusGeometry(0.27, 0.07, 10, 28).rotateY(TO_PLAYER - Math.PI / 2), metal, 0, 0.38));
  return merge(g);
}
