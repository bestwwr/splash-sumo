import * as THREE from "three";
import { CONFIG, isDashing, isShelled, type FighterId, type Player } from "@splash-sumo/shared";

import { prefersReducedMotion } from "../ui/resultsMotion";
import { MovePlayer } from "./fighterMoves";
import { buildFighter, SLOT_COLORS, type FighterModel } from "./fighters";
import { DUST_TIMES, SlamClock, TANK_HOLD_ENDS, THROWN_END, tankPose, thrownPose, windupBetween, type SlamPose } from "./groundSlam";
export { SLOT_COLORS };

function blobShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grd.addColorStop(0, "rgba(0,0,0,0.55)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

interface PlayerMesh {
  fighter: FighterModel;
  root: THREE.Group;
  body: THREE.Group;
  shadow: THREE.Mesh;
  ring: THREE.Mesh | null;
  /** The near part of the ring, drawn over the fighters. Only in dev and test builds. */
  ringFront: THREE.Mesh | null;
  squashT: number;
  squashDir: THREE.Vector2;
  /** The height the feet are drawn at; null until first placed. */
  floorY: number | null;
  /** How fast they drop where the floor is gone (m/s). */
  dropSpeed: number;
  /** The way the body faces (radians); a lean comes on top. */
  facing: number;
  /** A Ground Slam of this fighter. */
  slam: SlamClock;
  slamCalm: boolean;
  /** The short moves of this fighter, if it has any. */
  moves: MovePlayer;
  /** Set while this fighter is thrown by somebody else's Ground Slam. */
  thrown: Throw | null;
  /** Height above the floor (m) and lean (degrees) of a slam or a throw. */
  rise: number;
  lean: number;
  leanAxis: THREE.Vector3;
}

interface Throw {
  /** ms since the landing. */
  ms: number;
  calm: boolean;
  /** The Tank's place; the lean is away from it. */
  fromX: number;
  fromZ: number;
  /** Puffs of dust left behind so far. */
  puffs: number;
}

/** Neighbor tiles stand at slightly different heights; feet reach this far (m) from the fighter's center. */
const FOOT_REACH = CONFIG.PLAYER_RADIUS * 0.85;
/** Tiles further apart than this (m) are sinking or gone, not part of the same floor. */
const STEP_MAX = 0.1;
/** Where the floor is gone (m/s²): a fighter is below the lava when the fall is over. */
const GRAVITY = (2 * 1.4) / (CONFIG.FALL_ELIMINATE_MS / 1000) ** 2;
/** A hop that is cut short comes down this fast (m/s), and stands up this fast (degrees/s). */
const DROP = { rise: 4, lean: 220 };
const FOOT_DIRS = Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3) * FOOT_REACH, Math.sin((i * Math.PI) / 3) * FOOT_REACH] as const);

/** How much of your own ring is seen through the fighters in front of it: the near 120 degrees. */
const RING_FRONT = (2 * Math.PI) / 3;

/** Height to stand at: the highest tile under the feet, so a taller neighbor never covers a foot. */
export function standingHeight(groundY: (x: number, z: number) => number, x: number, z: number): number {
  const center = groundY(x, z);
  let top = center;
  for (const [dx, dz] of FOOT_DIRS) {
    const y = groundY(x + dx, z + dz);
    if (y > top && y - center <= STEP_MAX) top = y;
  }
  return top;
}

// Shared by every player mesh and every match; never disposed (tiny, reused).
let shadowTex: THREE.CanvasTexture | null = null;
let shadowGeo: THREE.PlaneGeometry | null = null;
let shadowMat: THREE.MeshBasicMaterial | null = null;
let ringGeo: THREE.RingGeometry | null = null;
let ringFrontGeo: THREE.RingGeometry | null = null;
function sharedShadow(): { geo: THREE.PlaneGeometry; mat: THREE.MeshBasicMaterial } {
  shadowTex ??= blobShadowTexture();
  shadowGeo ??= new THREE.PlaneGeometry(CONFIG.PLAYER_RADIUS * 2.6, CONFIG.PLAYER_RADIUS * 2.6);
  shadowMat ??= new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
  return { geo: shadowGeo, mat: shadowMat };
}

function buildPlayerMesh(character: FighterId, slot: number, isLocal: boolean): PlayerMesh {
  const fighter = buildFighter(character, slot, { isLocal });
  const { root, body } = fighter;
  const R = CONFIG.PLAYER_RADIUS;
  const sh = sharedShadow();
  const shadow = new THREE.Mesh(sh.geo, sh.mat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  root.add(shadow);
  let ring: THREE.Mesh | null = null;
  let ringFront: THREE.Mesh | null = null;
  if (isLocal) {
    ringGeo ??= new THREE.RingGeometry(R * 1.15, R * 1.4, 32);
    ring = new THREE.Mesh(
      ringGeo,
      // Per-match: opacity is animated on the local ring only.
      new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0.85, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    root.add(ring);
    // On trial (DECISIONS.md, D-HU-4).
    if (import.meta.env.DEV || import.meta.env.VITE_APP_ENV === "staging") {
      // 9 mm wider than the ring: that makes 2 pixels at the far edge of the smallest phone.
      ringFrontGeo ??= new THREE.RingGeometry(R * 1.15, R * 1.42, 16, 1, -Math.PI / 2 - RING_FRONT / 2, RING_FRONT);
      ringFront = new THREE.Mesh(ringFrontGeo, new THREE.MeshBasicMaterial({ color: "#ffffff", transparent: true, depthTest: false, depthWrite: false }));
      ringFront.renderOrder = 5; // above fighters and fans, below the stars of a slip (starPlates.ts)
      ring.add(ringFront);
    }
  }
  return {
    fighter, root, body, shadow, ring, ringFront, squashT: 0, squashDir: new THREE.Vector2(), floorY: null, dropSpeed: 0, facing: 0,
    slam: new SlamClock(), slamCalm: false, moves: new MovePlayer(character), thrown: null, rise: 0, lean: 0, leanAxis: new THREE.Vector3(1, 0, 0),
  };
}

export interface PlayersView {
  group: THREE.Group;
  /** p/prev are sim snapshots; alpha interpolates between them. */
  update(prev: Player[], cur: Player[], alpha: number, frameSec: number, dtSec: number, groundY: (x: number, z: number) => number): void;
  squash(playerId: string, dirX: number, dirZ: number): void;
  /** A Ground Slam at this place throws the fighter. `ms` since the landing, below 0 when the picture is not there yet. */
  thrown(playerId: string, fromX: number, fromZ: number, ms?: number): void;
  /** The match is over and this fighter has won it. */
  won(playerId: string): void;
  positionOf(playerId: string): THREE.Vector3 | null;
  /** Visits points all around this fighter's figure as it is drawn now, in the world. */
  outline(playerId: string, visit: (point: THREE.Vector3) => void): void;
  /** Free per-match GPU resources (the materials of the local ring). Shared shadow/ring geometry stays. */
  dispose(): void;
}

/** `dust` is called where a thrown fighter leaves a puff behind. */
export function createPlayers(players: Player[], localId: string, dust?: (at: THREE.Vector3) => void): PlayersView {
  const group = new THREE.Group();
  const meshes = new Map<string, PlayerMesh>();
  for (const p of players) {
    const m = buildPlayerMesh(p.character, p.slot, p.id === localId);
    meshes.set(p.id, m);
    group.add(m.root);
  }

  const lerpAngle = (a: number, b: number, t: number) => {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  };

  /** Step up at once (feet must clear the tile), settle down softly, and drop where the floor is gone. */
  function toFloor(m: PlayerMesh, floor: number, dtSec: number): number {
    const from = m.floorY ?? floor;
    const drop = from - floor;
    if (drop <= STEP_MAX) {
      m.dropSpeed = 0;
      return drop > 0 ? floor + drop * Math.exp(-dtSec * 14) : floor;
    }
    m.dropSpeed += GRAVITY * dtSec;
    return Math.max(floor, from - m.dropSpeed * dtSec);
  }

  const lean = new THREE.Quaternion();
  const puff = new THREE.Vector3();

  /** What Ground Slam adds to this figure now: as the one who slams, or as the one who is thrown. */
  function slamPose(m: PlayerMesh, before: Player, now: Player, alpha: number, dtMs: number, hole: boolean): SlamPose | null {
    const windup = windupBetween(before, now, alpha);
    if (windup >= 0 && m.slam.ms < 0) m.slamCalm = prefersReducedMotion();
    const ms = m.slam.step(windup, dtMs);

    const t = m.thrown;
    if (t) {
      t.ms += dtMs;
      // No floor below: no hop either, or it looks as if they could still land. The same when they use their skill.
      if (t.ms >= THROWN_END || hole || isDashing(now) || isShelled(now)) m.thrown = null;
    }
    // Everyone must see a slam coming, also from a Tank who is being thrown.
    if (windup >= 0 || !m.thrown) return ms < 0 ? null : tankPose(ms, m.slamCalm);
    return thrownPose(m.thrown.ms, m.thrown.calm);
  }

  /** Lift and tilt the body, on top of the way it faces. Without a pose it comes down fast, but never in one frame. */
  function float(m: PlayerMesh, pose: SlamPose | null, dtSec: number) {
    m.rise = pose ? pose.rise : Math.max(0, m.rise - DROP.rise * dtSec);
    m.lean = pose ? pose.lean : Math.max(0, m.lean - DROP.lean * dtSec);
    m.body.position.y = m.rise;
    m.body.quaternion.premultiply(lean.setFromAxisAngle(m.leanAxis, THREE.MathUtils.degToRad(m.lean)));
  }

  function update(prev: Player[], cur: Player[], alpha: number, frameSec: number, dtSec: number, groundY: (x: number, z: number) => number) {
    cur.forEach((p, i) => {
      const m = meshes.get(p.id);
      const pp = prev[i] ?? p;
      if (!m) return;
      const x = pp.x + (p.x - pp.x) * alpha;
      const z = pp.z + (p.z - pp.z) * alpha;
      m.root.position.x = x;
      m.root.position.z = z;
      m.facing = lerpAngle(m.facing, p.facing, Math.min(1, dtSec * 14));
      m.body.rotation.set(0, m.facing, 0);

      const speed = Math.hypot(p.vx, p.vz);
      const own = m.moves.frame(pp, p, alpha, dtSec * 1000);
      if (p.fallingMs >= 0 || !p.alive) {
        m.slam.stop();
        m.thrown = null;
        // Cartoony sink: drop + shrink, then hide.
        const f = p.alive ? p.fallingMs / CONFIG.FALL_ELIMINATE_MS : 1;
        // From where they stood: the tile below may be gone for a long time, and far down.
        m.floorY ??= groundY(x, z);
        m.floorY = m.root.position.y = toFloor(m, -Infinity, dtSec);
        const s = Math.max(0, 1 - f * 0.6);
        m.body.scale.setScalar(s);
        float(m, null, dtSec);
        m.fighter.setPose("fall", frameSec, own.turns);
        m.shadow.visible = false;
        if (m.ring) m.ring.visible = p.alive;
        if (m.ringFront) m.ringFront.visible = false; // or it would shine through the floor
        m.root.visible = p.alive || f < 1;
        if (!p.alive) m.root.visible = false;
        return;
      }
      m.root.visible = true;
      const floor = standingHeight(groundY, x, z);
      const hole = m.floorY !== null && m.floorY - floor > STEP_MAX;
      // A dash carries over it.
      if (!hole || !isDashing(p)) m.floorY = toFloor(m, floor, dtSec);
      m.root.position.y = m.floorY!;
      m.shadow.visible = !hole;

      // Waddle while moving.
      const waddle = Math.min(1, speed / 4);
      const slam = slamPose(m, pp, p, alpha, dtSec * 1000, hole);
      const planted = own.planted || m.thrown !== null || (m.slam.ms >= 0 && m.slam.ms < TANK_HOLD_ENDS);
      if (isDashing(p)) m.fighter.setPose("dash", frameSec);
      else if (isShelled(p)) m.fighter.setPose("shell", frameSec);
      else {
        const walks = waddle > 0.1 && !planted ? "walk" : "idle";
        if (slam?.turns.length && !own.warns) m.fighter.setPose(walks, frameSec, slam.turns);
        else m.fighter.setPose(walks, frameSec, own.turns, own.stillArms);
      }

      // Squash & stretch on impact.
      let sx = 1, sy = 1;
      if (m.squashT > 0) {
        m.squashT = Math.max(0, m.squashT - dtSec);
        const k = Math.sin((m.squashT / 0.18) * Math.PI);
        sy = 1 - 0.28 * k;
        sx = 1 + 0.22 * k;
      }
      if (p.hitStunMs > 0 && !m.thrown) m.body.rotation.z = Math.sin(frameSec * 60) * 0.08;
      if (slam) {
        sx *= slam.wide;
        sy *= slam.tall;
      }
      m.body.scale.set(sx, sy, sx);
      const t = m.thrown;
      // Around the line across the push, so that the head goes first, whichever way the fighter looks.
      if (t) m.leanAxis.set(z - t.fromZ, 0, t.fromX - x).normalize();
      float(m, slam, dtSec);
      if (t && !t.calm && t.ms >= (DUST_TIMES[t.puffs] ?? Infinity)) {
        t.puffs++;
        dust?.(puff.copy(m.root.position));
      }
      if (m.ring) {
        m.ring.visible = true;
        (m.ring.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.3 * Math.sin(frameSec * 5);
      }
      if (m.ringFront) m.ringFront.visible = !hole;
    });
  }

  return {
    group,
    update,
    squash(id, dirX, dirZ) {
      const m = meshes.get(id);
      if (!m) return;
      m.squashT = 0.18;
      m.squashDir.set(dirX, dirZ);
    },
    thrown(id, fromX, fromZ, ms = 0) {
      const m = meshes.get(id);
      if (m) m.thrown = { ms, calm: prefersReducedMotion(), fromX, fromZ, puffs: 0 };
    },
    won(id) {
      meshes.get(id)?.moves.win();
    },
    dispose() {
      for (const m of meshes.values()) for (const ring of [m.ring, m.ringFront]) (ring?.material as THREE.Material | undefined)?.dispose();
      meshes.clear();
    },
    positionOf(id) {
      return meshes.get(id)?.root.position ?? null;
    },
    outline(id, visit) {
      meshes.get(id)?.fighter.outline(visit);
    },
  };
}
