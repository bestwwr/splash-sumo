import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { CharacterId } from "@splash-sumo/shared";
import elephantUrl from "../assets/models/elephant.glb?url";

/**
 * Rigged GLB fighters (Meshy export, Mixamo skeleton, textures shrunk to 1K WebP).
 * Characters without an entry here keep the primitive model in fighters.ts.
 */
interface ModelSpec {
  url: string;
  /** Clip played while moving. */
  walkClip: string;
  /** Clip for standing still; falls back to the walk clip's first frame when missing. */
  idleClip?: string;
}

const SPECS: Partial<Record<CharacterId, ModelSpec>> = {
  // TODO: add idleClip: "Idle" once the PO re-exports with an idle animation.
  elephant: { url: elephantUrl, walkClip: "Walking" },
};

export interface LoadedModel {
  scene: THREE.Group;
  walk: THREE.AnimationClip;
  idle: THREE.AnimationClip | null;
}

const cache = new Map<CharacterId, Promise<LoadedModel | null>>();
let loader: GLTFLoader | null = null;

export function hasModel(character: CharacterId): boolean {
  return character in SPECS;
}

/** Loads (once) and caches the GLB. Resolves null on failure so callers keep the primitive fallback. */
export function loadModel(character: CharacterId): Promise<LoadedModel | null> {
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

export interface ModelInstance {
  object: THREE.Object3D;
  /** Model height after fitting, for placing the slot belt. */
  height: number;
  /** t in seconds; moving=true plays the walk loop, false holds idle. */
  pose(moving: boolean, t: number): void;
}

/** Clone a loaded model, scaled so it stands `height` tall with its feet at y=0, facing +Z. */
export function instantiate(model: LoadedModel, height: number): ModelInstance {
  const obj = cloneSkinned(model.scene);
  const box = new THREE.Box3().setFromObject(obj);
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
  let last: boolean | null = null;

  return {
    object: obj,
    height,
    pose(moving, t) {
      if (moving !== last) {
        walk.setEffectiveWeight(moving || !idle ? 1 : 0);
        idle?.setEffectiveWeight(moving ? 0 : 1);
        last = moving;
      }
      // Drive time directly from the caller's clock (setPose is stateless about dt).
      if (moving) walk.time = t % model.walk.duration;
      else if (idle) idle.time = t % model.idle!.duration;
      else walk.time = 0;
      mixer.update(0);
    },
  };
}

// Start fetching right away so models are usually ready before the first match.
for (const c of Object.keys(SPECS) as CharacterId[]) void loadModel(c);
