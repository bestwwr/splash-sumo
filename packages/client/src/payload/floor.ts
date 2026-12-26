/**
 * The tiles of the payload map. The path is light and never breaks. The tiles beside it are dark, with thin old
 * cracks. One that is about to sink gets a bright split and stays perfectly still: no shaking, no blinking.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CONFIG, HEX_SIZE, TileState, createRng, hexKey, hexToWorld, worldToHex, type Tile } from "@splash-sumo/shared";
import { isPath } from "@splash-sumo/shared/src/payload";
import { ON_FLOOR } from "./shapes";
import { LAVA_Y } from "./volcano";

/** How far a tile has gone down when it no longer holds anybody. */
const SUNK = 1.2;
/** After that it falls this much further, out of sight. */
const FALL = { DEPTH: 2.5, MS: 600 };
/** How long a tile takes to come back up. The rules let fighters stand on it from the start, so this is short. */
const RISE_MS = 250;

const COLUMN = 3;
const PLATE = 0.07;
/** Fighters walk on the path at this height: just above everything that is painted on it. */
const WALK_Y = 0.12;

const PATH = ["#a596a0", "#9a8b96", "#af9fa7"].map((c) => new THREE.Color(c));
const SIDE = ["#5a4a55", "#52434d"].map((c) => new THREE.Color(c));
const ABOUT_TO_SINK = new THREE.Color("#e2622a");
const SINKING = new THREE.Color("#8a2411");
const SPLIT = new THREE.Color("#ffb020");

export interface TileLook {
  /** Meters below its usual height. */
  sunk: number;
  /** Brightness of the split, from 0 to 1. */
  split: number;
  visible: boolean;
}

export function tileLook(tile: Tile, timeMs: number): TileLook {
  const since = timeMs - tile.changedAtMs;
  switch (tile.state) {
    case TileState.WARNING:
      return { sunk: 0, split: 1, visible: true };
    case TileState.SINKING: {
      const k = Math.min(1, since / CONFIG.SINKING_MS);
      return { sunk: SUNK * k * k, split: 1 - k, visible: true };
    }
    case TileState.GONE: {
      const k = Math.min(1, since / FALL.MS);
      return { sunk: SUNK + FALL.DEPTH * k, split: 0, visible: k < 1 };
    }
    default: {
      // Only a tile that was gone comes back up. At the start of a round they all stand still.
      const k = tile.changedAtMs > 0 ? Math.min(1, since / RISE_MS) : 1;
      return { sunk: SUNK * (1 - k) ** 2, split: 0, visible: true };
    }
  }
}

export interface Floor {
  group: THREE.Group;
  update(tiles: readonly Tile[], timeMs: number): void;
  /** How high fighters stand at this place. It is the same above a hole, because falling is a move of their own. */
  heightAt(x: number, z: number): number;
}

export function createFloor(tiles: readonly Tile[]): Floor {
  const stones = new THREE.InstancedMesh(
    stoneGeometry(),
    new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true, vertexColors: true }),
    tiles.length,
  );
  const flat = new THREE.CircleGeometry(HEX_SIZE * 0.88, 6).rotateX(-Math.PI / 2).rotateY(Math.PI / 2);
  const oldCracks = new THREE.InstancedMesh(
    flat,
    new THREE.MeshBasicMaterial({ map: crackTexture(3, 6), color: "#3a2d35", transparent: true, opacity: 0.55, depthWrite: false }),
    tiles.length,
  );
  const splits = new THREE.InstancedMesh(
    flat,
    new THREE.MeshBasicMaterial({ map: crackTexture(5, 11), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    tiles.length,
  );
  const group = new THREE.Group();
  for (const mesh of [stones, oldCracks, splits]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false; // its tiles are spread over the whole map
    mesh.renderOrder = ON_FLOOR.CRACKS;
    group.add(mesh);
  }

  const random = createRng(3);
  const places = tiles.map((tile) => {
    const path = isPath(tile);
    const bump = random() * 0.05;
    const colors = path ? PATH : SIDE;
    return {
      ...hexToWorld(tile),
      path,
      y: path ? bump * 0.4 : bump - 0.045, // the path is smoother and a bit higher
      turn: (Math.floor(random() * 6) * Math.PI) / 3,
      color: colors[Math.floor(random() * colors.length)]!,
    };
  });
  const heights = new Map(tiles.map((tile, i) => [hexKey(tile.q, tile.r), places[i]!.path ? WALK_Y : places[i]!.y + PLATE]));

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const color = new THREE.Color();
  const upwards = new THREE.Vector3(0, 1, 0);

  function update(now: readonly Tile[], timeMs: number): void {
    now.forEach((tile, i) => {
      const place = places[i]!;
      const { sunk, split, visible } = tileLook(tile, timeMs);
      color.copy(place.color);
      if (tile.state === TileState.WARNING) color.lerp(ABOUT_TO_SINK, 0.5);
      else if (tile.state !== TileState.SOLID) color.lerp(SINKING, 0.7);
      rotation.setFromAxisAngle(upwards, place.turn);
      stones.setMatrixAt(i, matrix.compose(position.set(place.x, place.y - sunk, place.z), rotation, scale.setScalar(visible ? 1 : 0)));
      stones.setColorAt(i, color);

      position.y += PLATE + 0.005;
      oldCracks.setMatrixAt(i, matrix.compose(position, rotation, scale.setScalar(visible && !place.path ? 1 : 0)));
      splits.setMatrixAt(i, matrix.compose(position, rotation, scale.setScalar(split > 0 ? 1 : 0)));
      splits.setColorAt(i, color.copy(SPLIT).multiplyScalar(split * 1.2));
    });
    for (const mesh of [stones, oldCracks, splits]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  update(tiles, 0);

  return {
    group,
    update,
    heightAt(x, z) {
      const { q, r } = worldToHex(x, z);
      return heights.get(hexKey(q, r)) ?? 0;
    },
  };
}

/** A column of dark stone that glows close to the lava, and a lighter plate on it with a warm seam all around. */
function stoneGeometry(): THREE.BufferGeometry {
  const column = new THREE.CylinderGeometry(HEX_SIZE * 0.985, HEX_SIZE * 0.93, COLUMN, 6, 6).translate(0, -COLUMN / 2, 0);
  const plate = new THREE.CylinderGeometry(HEX_SIZE * 0.9, HEX_SIZE * 0.96, PLATE, 6).translate(0, PLATE / 2, 0);
  const glow = new THREE.Color("#ff5a1c");
  const stone = new THREE.Color("#8d7a80");
  const seam = new THREE.Color("#ff7d4a");
  const white = new THREE.Color("#ffffff");
  paint(column, (y) => glow.clone().lerp(stone, THREE.MathUtils.clamp((y - LAVA_Y) / 1.1, 0, 1) ** 0.6));
  paint(plate, (y) => (y > 0 ? white : seam));
  return mergeGeometries([column, plate]);
}

function paint(geometry: THREE.BufferGeometry, colorAt: (y: number) => THREE.Color): void {
  const at = geometry.getAttribute("position");
  const colors = new Float32Array(at.count * 3);
  for (let i = 0; i < at.count; i++) colorAt(at.getY(i)).toArray(colors, i * 3);
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

/** White cracks from the middle outwards, to be tinted. */
function crackTexture(arms: number, width: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  g.strokeStyle = "#fff";
  g.lineCap = "round";
  const random = createRng(7);
  const branch = (x: number, y: number, angle: number, length: number, thick: number, more: number) => {
    if (more === 0) return;
    g.lineWidth = thick;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < 4; i++) {
      angle += (random() - 0.5) * 0.9;
      x += (Math.cos(angle) * length) / 4;
      y += (Math.sin(angle) * length) / 4;
      g.lineTo(x, y);
    }
    g.stroke();
    branch(x, y, angle + 0.6, length * 0.6, thick * 0.7, more - 1);
    if (random() > 0.4) branch(x, y, angle - 0.7, length * 0.55, thick * 0.65, more - 1);
  };
  for (let i = 0; i < arms; i++) {
    branch(size / 2, size / 2, (i / arms) * Math.PI * 2 + random() * 0.5, 74 + random() * 30, width, 3);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8; // stays sharp from the side
  return texture;
}
