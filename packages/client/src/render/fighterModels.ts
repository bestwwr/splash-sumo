import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { FighterId } from "@splash-sumo/shared";
import monkeyUrl from "../assets/models/monkey.glb?url";
import elephantUrl from "../assets/models/elephant.glb?url";
import turtleUrl from "../assets/models/turtle.glb?url";

/**
 * Rigged GLB fighters (Meshy export, Mixamo skeleton, textures shrunk to 1K WebP).
 * Characters without an entry here keep the primitive model in fighters.ts.
 */
export interface ModelSpec {
  url: string;
  /** Clip played while moving. */
  walkClip: string;
  /** Clip for standing still; falls back to the walk clip's first frame when missing. */
  idleClip?: string;
  /** The idle clip is calm already and made for the game: play it as it is. */
  calmIdle?: boolean;
}

const SPECS: Partial<Record<FighterId, ModelSpec>> = {
  monkey: { url: monkeyUrl, walkClip: "Walking", idleClip: "Idle" },
  turtle: { url: turtleUrl, walkClip: "Walking", idleClip: "Idle" },
  elephant: { url: elephantUrl, walkClip: "Walking", idleClip: "Idle" },
};

/** Adds the model of a fighter on trial. It is loaded when somebody first looks at the fighter. */
export function offerModel(character: FighterId, spec: ModelSpec): void {
  SPECS[character] = spec;
}

export interface LoadedModel {
  scene: THREE.Group;
  walk: THREE.AnimationClip;
  idle: THREE.AnimationClip | null;
}

const cache = new Map<FighterId, Promise<LoadedModel | null>>();
let loader: GLTFLoader | null = null;

export function hasModel(character: FighterId): boolean {
  return character in SPECS;
}

/** Loads (once) and caches the GLB. Resolves null on failure so callers keep the primitive fallback. */
export function loadModel(character: FighterId): Promise<LoadedModel | null> {
  const spec = SPECS[character];
  if (!spec) return Promise.resolve(null);
  let p = cache.get(character);
  if (!p) {
    loader ??= new GLTFLoader();
    p = loader
      .loadAsync(spec.url)
      .then((gltf) => {
        const walk = gltf.animations.find((a) => a.name === spec.walkClip);
        if (!walk) throw new Error(`clip "${spec.walkClip}" missing`);
        const idle = spec.idleClip ? (gltf.animations.find((a) => a.name === spec.idleClip) ?? null) : null;
        if (idle && !spec.calmIdle) {
          softenIdle(idle);
          if (character === "elephant") plantElephantFeet(idle, gltf.scene);
        }
        brighten(gltf.scene);
        return { scene: gltf.scene, walk, idle };
      })
      .catch((err: unknown) => {
        console.warn(`[fighters] ${character} model failed to load; using primitive model`, err);
        return null;
      });
    cache.set(character, p);
  }
  return p;
}

// The elephant's bind pose has a wide sumo stance. Meshy's staggered idle
// crosses its feet, so lock the lower body and recenter the torso over the hips.
function plantElephantFeet(clip: THREE.AnimationClip, scene: THREE.Group) {
  for (const track of clip.tracks) {
    const [name, property] = track.name.split(".");
    if (!name) continue;
    const bone = scene.getObjectByName(name);
    if (!bone) continue;
    const lower = /^mixamorig(Hips|(Left|Right)(UpLeg|Leg|Foot|Toe.*))$/.test(name);
    if (lower) {
      if (property === "position") bone.position.toArray(track.values);
      if (property === "quaternion") bone.quaternion.toArray(track.values);
      track.values = track.values.slice(0, track.getValueSize());
      track.times = track.times.slice(0, 1);
    } else if (property === "quaternion" && /^mixamorig(Spine.*|Neck|Head)$/.test(name)) {
      const values = track.values;
      const offset = new THREE.Quaternion().fromArray(values).invert().premultiply(bone.quaternion);
      const key = new THREE.Quaternion();
      for (let i = 0; i < values.length; i += 4) {
        key.fromArray(values, i).premultiply(offset).toArray(values, i);
      }
    }
  }
}

// Meshy's Idle looks far over both shoulders. Keep a small weight shift around
// its starting stance so the character still faces the chosen direction.
function softenIdle(clip: THREE.AnimationClip) {
  for (const track of clip.tracks) {
    const v = track.values;
    if (track.name.endsWith(".quaternion")) {
      const stance = new THREE.Quaternion().fromArray(v);
      const key = new THREE.Quaternion();
      for (let i = 4; i < v.length; i += 4) {
        key.fromArray(v, i).slerp(stance, 0.87).toArray(v, i);
      }
    } else if (track.name.endsWith(".position")) {
      for (let i = 3; i < v.length; i++) v[i] = THREE.MathUtils.lerp(v[i % 3]!, v[i]!, 0.13);
    }
  }
}

/** Emissive lift (0..1) from the model's own base-color texture; keeps it readable on dark tiles. */
const SELF_LIGHT = 0.3;

/**
 * Meshy bakes a metallic-roughness map with metallicFactor 1, so without an environment map
 * the fur renders near-black. Treat it as non-metal and lift it with its own texture.
 * Runs once per loaded GLB; clones share these materials.
 */
function brighten(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      m.metalnessMap = null;
      m.metalness = 0;
      if (m.map) {
        m.emissiveMap = m.map;
        m.emissive.set("#ffffff");
        m.emissiveIntensity = SELF_LIGHT;
      }
      m.needsUpdate = true;
    }
  });
}

/** Turns one joint, and what hangs from it, around the model's own axes. */
export interface JointTurn {
  joint: string;
  turn: THREE.Quaternion;
}

export interface ModelInstance {
  object: THREE.Object3D;
  /** Model height after fitting, for placing the slot belt. */
  height: number;
  /** t in seconds; moving=true plays the walk loop, false holds idle. `turns` are joint turns added on top (selectionMoves.ts). `stillArms`, 0 to 1, holds the arms as in Idle. */
  pose(moving: boolean, t: number, turns?: ReadonlyArray<JointTurn>, stillArms?: number): void;
  /** Lowest sole height of the current pose, measured in `space` (an ancestor of `object`). */
  soleY(space: THREE.Object3D): number;
  /** Visits points all around the current pose, in the world. Together they show how far it reaches, tail and arms included. */
  outline(visit: (point: THREE.Vector3) => void): void;
}

// Measure each rig once in its actual standing pose. The bind pose makes
// crouched fighters appear shorter and places some feet below the floor.
const standingBounds = new WeakMap<LoadedModel, THREE.Box3>();

function measureStanding(model: LoadedModel, obj: THREE.Object3D): THREE.Box3 {
  const cached = standingBounds.get(model);
  if (cached) return cached;
  const mixer = new THREE.AnimationMixer(obj);
  mixer.clipAction(model.idle ?? model.walk).play();
  mixer.update(0);
  obj.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(obj, true);
  mixer.stopAllAction();
  standingBounds.set(model, bounds);
  return bounds;
}

/** Share of the standing height, from the ground up, whose vertices can touch the floor in any pose. */
const SOLE_BAND = 0.16;
/** Sampled vertices per model: enough to follow heel and toe, cheap enough to skin on the CPU each frame. */
const SOLE_SAMPLES = 120;

interface SolePoints {
  mesh: THREE.SkinnedMesh;
  indices: number[];
}

/** Picks the vertices near the floor of the posed, fitted model (the feet), spread over the band. */
function findSoles(obj: THREE.Object3D, height: number): SolePoints[] {
  obj.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  const soles: SolePoints[] = [];
  obj.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (!mesh.isSkinnedMesh) return;
    const near: Array<{ i: number; y: number }> = [];
    for (let i = 0; i < mesh.geometry.getAttribute("position").count; i++) {
      const y = mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).y;
      if (y < height * SOLE_BAND) near.push({ i, y });
    }
    // Lowest first, thinning out upwards: the sole matters most, the sides only when the body leans.
    near.sort((a, b) => a.y - b.y);
    const n = Math.min(SOLE_SAMPLES, near.length);
    const indices = Array.from({ length: n }, (_, k) => near[Math.floor((k / n) ** 1.5 * near.length)]!.i);
    if (n > 0) soles.push({ mesh, indices: [...new Set(indices)] });
  });
  return soles;
}

/** In how many directions the outline of a model is looked for. */
const OUTLINE_DIRECTIONS = 48;
/** The outermost vertices of each rig, per mesh: with the arms hanging, and with the arms wide as in the bind pose. */
const outlines = new WeakMap<LoadedModel, number[][]>();

function skinnedMeshes(obj: THREE.Object3D): THREE.SkinnedMesh[] {
  const meshes: THREE.SkinnedMesh[] = [];
  obj.traverse((o) => void ((o as THREE.SkinnedMesh).isSkinnedMesh && meshes.push(o as THREE.SkinnedMesh)));
  return meshes;
}

function findOutline(model: LoadedModel): number[][] {
  const cached = outlines.get(model);
  if (cached) return cached;
  const obj = cloneSkinned(model.scene);
  const mixer = new THREE.AnimationMixer(obj);
  mixer.clipAction(model.idle ?? model.walk).play();
  mixer.update(0);
  obj.updateMatrixWorld(true);
  // Spread evenly over a sphere.
  const directions = Array.from({ length: OUTLINE_DIRECTIONS }, (_, i) => {
    const y = 1 - (2 * i + 1) / OUTLINE_DIRECTIONS;
    const turn = i * Math.PI * (3 - Math.sqrt(5));
    return new THREE.Vector3(Math.cos(turn) * Math.sqrt(1 - y * y), y, Math.sin(turn) * Math.sqrt(1 - y * y));
  });
  const v = new THREE.Vector3();
  const meshes = skinnedMeshes(obj);
  const found = meshes.map(() => new Set<number>());
  const poses = [
    (mesh: THREE.SkinnedMesh, i: number) => mesh.getVertexPosition(i, v),
    (mesh: THREE.SkinnedMesh, i: number) => v.fromBufferAttribute(mesh.geometry.getAttribute("position"), i),
  ];
  for (const at of poses) {
    const best = directions.map(() => ({ reach: -Infinity, mesh: 0, vertex: 0 }));
    meshes.forEach((mesh, m) => {
      for (let i = 0; i < mesh.geometry.getAttribute("position").count; i++) {
        at(mesh, i).applyMatrix4(mesh.matrixWorld);
        directions.forEach((direction, d) => {
          const reach = v.dot(direction);
          if (reach > best[d]!.reach) best[d] = { reach, mesh: m, vertex: i };
        });
      }
    });
    for (const { mesh, vertex } of best) found[mesh]?.add(vertex);
  }
  const indices = found.map((vertices) => [...vertices]);
  outlines.set(model, indices);
  return indices;
}

/** Clone a loaded model, scaled so it stands `height` tall with its feet at y=0, facing +Z. */
export function instantiate(model: LoadedModel, height: number): ModelInstance {
  const obj = cloneSkinned(model.scene);
  const box = measureStanding(model, obj);
  const size = box.getSize(new THREE.Vector3());
  const k = size.y > 0 ? height / size.y : 1;
  obj.scale.setScalar(k);
  obj.position.y = -box.min.y * k;
  obj.traverse((o) => {
    // Skinned meshes animate outside their bind-pose bounds; don't let culling pop them.
    if ((o as THREE.Mesh).isMesh) o.frustumCulled = false;
  });

  const mixer = new THREE.AnimationMixer(obj);
  const walk = mixer.clipAction(model.walk);
  const idle = model.idle ? mixer.clipAction(model.idle) : null;
  walk.play();
  idle?.play();
  let previousTime = -1;
  let walkWeight = 0;
  mixer.update(0);
  const soles = findSoles(obj, height);
  const skins = skinnedMeshes(obj);
  const toSpace = new THREE.Matrix4();
  const point = new THREE.Vector3();
  /** Joints turned by the last pose, with their animated rotation: the mixer rewrites only what its clips change. */
  const turned = new Map<THREE.Object3D, THREE.Quaternion>();
  const above = new THREE.Quaternion();

  function addTurn({ joint, turn }: JointTurn) {
    const bone = obj.getObjectByName(`mixamorig${joint}`);
    if (!bone) return;
    if (!turned.has(bone)) turned.set(bone, bone.quaternion.clone());
    above.identity();
    for (let o = bone.parent; o && o !== obj; o = o.parent) above.premultiply(o.quaternion);
    // The turn is in model axes, the bone's rotation in its parent's: go there and back.
    bone.quaternion.premultiply(above).premultiply(turn).premultiply(above.invert());
  }

  /** The arms at the start of Idle. */
  const armsInIdle: Array<[THREE.Object3D, THREE.Quaternion]> = [];
  for (const track of model.idle?.tracks ?? []) {
    const bone = /^mixamorig(Left|Right)(Shoulder|Arm|ForeArm|Hand)\.quaternion$/.test(track.name) && obj.getObjectByName(track.name.split(".")[0]!);
    if (bone) armsInIdle.push([bone, new THREE.Quaternion().fromArray(track.values)]);
  }

  return {
    object: obj,
    height,
    pose(moving, t, turns = [], stillArms = 0) {
      for (const [bone, rotation] of turned) bone.quaternion.copy(rotation);
      turned.clear();
      // Crossfade over 150 ms, snapping on first display or a reset of the pose clock.
      const step = previousTime < 0 || t < previousTime ? 1 : (t - previousTime) / 0.15;
      previousTime = t;
      walkWeight = moving ? Math.min(1, walkWeight + step) : Math.max(0, walkWeight - step);
      walk.setEffectiveWeight(idle ? walkWeight : 1);
      walk.time = moving || idle ? t % model.walk.duration : 0;
      if (idle) {
        idle.setEffectiveWeight(1 - walkWeight);
        idle.time = t % idle.getClip().duration;
      }
      mixer.update(0);
      if (stillArms > 0) {
        for (const [bone, idle] of armsInIdle) {
          turned.set(bone, bone.quaternion.clone());
          bone.quaternion.slerp(idle, stillArms);
        }
      }
      turns.forEach(addTurn);
    },
    soleY(space) {
      // updateMatrixWorld on the way down: only it refreshes a SkinnedMesh's bind matrix.
      space.updateWorldMatrix(true, false);
      space.updateMatrixWorld(true);
      toSpace.copy(space.matrixWorld).invert();
      let min = Infinity;
      for (const { mesh, indices } of soles) {
        for (const i of indices) {
          const y = mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld).applyMatrix4(toSpace).y;
          if (y < min) min = y;
        }
      }
      return min === Infinity ? 0 : min;
    },
    outline(visit) {
      // Looked for when it is first needed: most matches never ask.
      const outermost = findOutline(model);
      obj.updateWorldMatrix(true, false);
      obj.updateMatrixWorld(true);
      skins.forEach((mesh, m) => {
        for (const i of outermost[m]!) visit(mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld));
      });
    },
  };
}

// Start fetching right away so models are usually ready before the first match.
for (const c of Object.keys(SPECS) as FighterId[]) void loadModel(c);
