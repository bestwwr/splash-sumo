import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  createPayloadTiles,
  pathPoint,
  PAYLOAD,
  PayloadBot,
  returnPlace,
  rowAcross,
  type PayloadMatch,
  type RoundResult,
} from "@splash-sumo/shared/src/payload";
import { createView, mapPoints, type Shot, type View } from "../src/payload/camera";
import { createFollow } from "../src/payload/follow";
import { GATE_POSTS } from "../src/payload/gate";
import { createSoloMatches, YOU } from "../src/payload/solo";

const SCREENS = [
  [390, 844],
  [320, 568],
  [768, 1024],
  [844, 390],
  [932, 430],
  [1024, 768],
  [1280, 720],
] as const;
const MARGINS = { left: 10, right: 30, top: 60, bottom: 100 };

/** Where on the screen a point appears, in screen points from the top left corner. */
function onScreen(point: THREE.Vector3, camera: THREE.Camera, width: number, height: number) {
  const p = point.clone().project(camera);
  return { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height };
}

function cameraAt(view: View, shot: Shot): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera();
  view.aim(camera, shot);
  camera.updateMatrixWorld();
  return camera;
}

/** A camera that shows the whole map. */
function wholeMap(width: number, height: number) {
  const points = mapPoints(createPayloadTiles());
  const view = createView(width, height);
  return { points, camera: cameraAt(view, view.fit(points, MARGINS)) };
}

describe("the payload camera", () => {
  it.each(SCREENS)("shows the whole map on a screen of %i x %i, as big as the margins allow", (width, height) => {
    const { points, camera } = wholeMap(width, height);
    const places = points.map((p) => onScreen(p, camera, width, height));
    const xs = places.map((p) => p.x);
    const ys = places.map((p) => p.y);
    const room = {
      left: Math.min(...xs) - MARGINS.left,
      right: width - MARGINS.right - Math.max(...xs),
      top: Math.min(...ys) - MARGINS.top,
      bottom: height - MARGINS.bottom - Math.max(...ys),
    };
    for (const free of Object.values(room)) expect(free).toBeGreaterThan(-0.01);
    // In one direction, the map reaches from edge to edge.
    expect(Math.min(Math.max(room.left, room.right), Math.max(room.top, room.bottom))).toBeLessThan(0.01);
  });

  it("shows the path from left to right on a wide screen, and from bottom to top on a tall one", () => {
    const ends = [0, 20].map((meters) => {
      const { x, z } = pathPoint(meters);
      return new THREE.Vector3(x, 0, z);
    });
    const wide = ends.map((p) => onScreen(p, wholeMap(844, 390).camera, 844, 390));
    expect(wide[1]!.x - wide[0]!.x).toBeGreaterThan(400);
    const tall = ends.map((p) => onScreen(p, wholeMap(390, 844).camera, 390, 844));
    expect(tall[0]!.y - tall[1]!.y).toBeGreaterThan(200);
  });

  it.each(SCREENS)("steers to where the thumb points on a screen of %i x %i", (width, height) => {
    const { camera } = wholeMap(width, height);
    const view = createView(width, height);
    // In the middle of the screen, where nothing leans.
    const from = new THREE.Raycaster();
    from.setFromCamera(new THREE.Vector2(0, 0), camera);
    const middle = from.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0)), new THREE.Vector3())!;
    const move = (dirX: number, dirZ: number) => {
      const to = view.steer({ dirX, dirZ, skill: true });
      expect(to.skill).toBe(true);
      expect(Math.hypot(to.dirX, to.dirZ)).toBeCloseTo(Math.hypot(dirX, dirZ));
      const at = onScreen(middle.clone().add(new THREE.Vector3(to.dirX, 0, to.dirZ)), camera, width, height);
      return { right: at.x - width / 2, down: at.y - height / 2 };
    };
    expect(move(1, 0).right).toBeGreaterThan(5);
    expect(move(1, 0).down).toBeCloseTo(0);
    expect(move(0, -0.5).down).toBeLessThan(-1);
    expect(move(0, -0.5).right).toBeCloseTo(0);
  });
});

describe.each(SCREENS)("a close-up on a screen of %i x %i", (width, height) => {
  const view = createView(width, height);
  const tub = new THREE.Vector3(9, 0, 1);
  const closeUp = view.closeUp(tub, MARGINS);
  const right = view.steer({ dirX: 1, dirZ: 0, skill: false });
  const beside = (meters: number) => new THREE.Vector3(tub.x + right.dirX * meters, 0, tub.z + right.dirZ * meters);
  const place = (point: THREE.Vector3, shot: Shot) => onScreen(point, cameraAt(view, shot), width, height);
  /** From the middle of the screen to its edge, in meters. */
  const half = (4.7 * width) / Math.min(width, height);

  it("shows the point in the middle, and 9.4 m from edge to edge of the shorter side", () => {
    const { x, y } = place(tub, closeUp);
    expect(x).toBeCloseTo((MARGINS.left + width - MARGINS.right) / 2);
    expect(y).toBeCloseTo((MARGINS.top + height - MARGINS.bottom) / 2);
    expect(place(beside(half), closeUp).x - x).toBeCloseTo(width / 2);
  });

  it("stays the same while everything is in the picture", () => {
    expect(view.keep(closeUp, [tub, beside(1)], MARGINS)).toEqual(closeUp);
  });

  it("moves only as far as it takes to show one more point", () => {
    const shot = view.keep(closeUp, [tub, beside(half)], MARGINS);
    expect(place(beside(half), shot).x).toBeCloseTo(width - MARGINS.right);
    expect(shot).toEqual({ ...closeUp, right: shot.right });
  });

  it("backs off only as far as it takes to show two points that are far apart", () => {
    const shot = view.keep(closeUp, [tub, beside(2 * half)], MARGINS);
    expect(place(tub, shot).x).toBeCloseTo(MARGINS.left);
    expect(place(beside(2 * half), shot).x).toBeCloseTo(width - MARGINS.right);
  });
});

describe("the payload camera during a match", () => {
  const FRAME = 1 / 30; // seconds
  const EDGES = { left: 0, right: 0, top: 0, bottom: 0 };
  const frames = playMatch();

  /** What a match of bots looks like, frame by frame. One of them plays for the player, and often runs off the floor. */
  function playMatch(): PayloadMatch[] {
    const matches = createSoloMatches(() => ({ nickname: "Player", character: "monkey" }), () => 3);
    const hands = new PayloadBot(YOU, "easy", 3);
    const seen = [matches.frame()];
    for (let seq = 1; seen.at(-1)!.phase !== "over"; seq++) {
      const { dirX, dirZ, skill } = seq % 450 > 360 ? { dirX: 0, dirZ: 1, skill: false } : hands.input(seen.at(-1)!, seq);
      matches.advance(FRAME * 1000, { dirX, dirZ, skill });
      seen.push(matches.frame());
    }
    return seen;
  }

  /** A match in which the tub and the player are at these meters of the path. */
  function matchAt(tubAt: number, playerAt: number, end: Pick<PayloadMatch, "phase" | "results"> = { phase: "round", results: [] }): PayloadMatch {
    const [{ round, ...match }] = frames as [PayloadMatch];
    const players = round.players.map((p) => (p.id === YOU ? { ...p, ...pathPoint(playerAt) } : p));
    return { ...match, ...end, round: { ...round, timeMs: 1000, tubAt, players } };
  }

  /** This team stopped before it was home. */
  const stopped = (team: 0 | 1, meters: number): RoundResult => ({ team, home: false, meters, seconds: 60 });

  /** How far inside the margins a place on the floor is, in screen points. */
  function inside({ x, z }: { x: number; z: number }, camera: THREE.Camera, [width, height]: readonly [number, number], margins = EDGES) {
    const at = onScreen(new THREE.Vector3(x, 0, z), camera, width, height);
    return Math.min(at.x - margins.left, width - margins.right - at.x, at.y - margins.top, height - margins.bottom - at.y);
  }

  it.each(SCREENS)("never loses the tub or the player, and never rushes, on a screen of %i x %i", (...screen) => {
    const view = createView(...screen);
    const shoot = createFollow(view, MARGINS, EDGES);
    const least = { tub: Infinity, player: Infinity, back: Infinity };
    let returns = 0;
    let fastest = 0;
    let last: { camera: THREE.Camera; alive: boolean } | undefined;
    for (const match of frames) {
      const camera = cameraAt(view, shoot(match, FRAME));
      const me = match.round.players.find((p) => p.id === YOU)!;
      least.tub = Math.min(least.tub, inside(pathPoint(match.round.tubAt), camera, screen));
      // After a round, it shows only the tub and the finish.
      if (match.phase === "round" && me.alive && me.fallingMs < 0) least.player = Math.min(least.player, inside(me, camera, screen));
      if (last && match.round.timeMs > 0) {
        fastest = Math.max(fastest, camera.position.distanceTo(last.camera.position) / FRAME);
        if (me.alive && !last.alive) {
          returns++;
          least.back = Math.min(least.back, inside(me, camera, screen, MARGINS));
        }
      }
      last = { camera, alive: me.alive };
    }
    expect(least.tub).toBeGreaterThan(50);
    expect(least.player).toBeGreaterThan(15);
    // While the player was out, it went to the place where they came back.
    expect(returns).toBeGreaterThan(5);
    expect(least.back).toBeGreaterThan(0);
    expect(fastest).toBeLessThan(20); // meters a second
  });

  it.each(SCREENS)("is there when the player comes back, however long the way is, on a screen of %i x %i", (...screen) => {
    const view = createView(...screen);
    const shoot = createFollow(view, MARGINS, EDGES);
    const match = matchAt(1, 1);
    match.round.pushing = 1; // guards come back at the finish
    let shot = shoot(match, FRAME);
    const me = match.round.players.find((p) => p.id === YOU)!;
    me.alive = false;
    for (let ms = 0; ms < PAYLOAD.OUT_MS; ms += FRAME * 1000) shot = shoot(match, FRAME);
    expect(inside(returnPlace(match.round, me), cameraAt(view, shot), screen, MARGINS)).toBeGreaterThan(0);
  });

  it.each(SCREENS)("slides to the player who comes back at the other side than it went to, on a screen of %i x %i", (...screen) => {
    const view = createView(...screen);
    const [, RIGHT, LEFT] = [0, 1, 2];
    for (const [tubAt, from, to] of [[3, RIGHT, LEFT], [7, LEFT, RIGHT], [12, LEFT, RIGHT]] as const) {
      const shoot = createFollow(view, MARGINS, EDGES);
      const match = matchAt(tubAt, tubAt);
      const { round } = match;
      const me = round.players.find((p) => p.id === YOU)!;
      const places = rowAcross(tubAt - PAYLOAD.PUSHERS_RETURN, "ahead");
      // Two rivals leave only one side free, and go away when it is too late for the camera.
      const rivals = round.players.filter((p) => p.team !== me.team);
      places.filter((_, i) => i !== from).forEach(({ x, z }, i) => Object.assign(rivals[i]!, { x, z }));
      me.alive = false;
      expect(returnPlace(round, me)).toMatchObject({ x: places[from]!.x, z: places[from]!.z });
      for (let ms = 0; ms < PAYLOAD.OUT_MS; ms += FRAME * 1000) shoot(match, FRAME);

      let last = cameraAt(view, shoot(match, 0)).position;
      let fastest = 0;
      const { x, z } = places[to]!;
      Object.assign(me, { alive: true, x, z, protectedUntilMs: round.timeMs + PAYLOAD.PROTECTED_MS });
      for (let ms = 0; ms < 2 * PAYLOAD.PROTECTED_MS; ms += FRAME * 1000) {
        round.timeMs += FRAME * 1000;
        const camera = cameraAt(view, shoot(match, FRAME));
        fastest = Math.max(fastest, camera.position.distanceTo(last) / FRAME);
        last = camera.position;
        // By the time the player is no longer safe, they are well inside the picture.
        if (round.timeMs >= me.protectedUntilMs) expect(inside(me, camera, screen, MARGINS)).toBeGreaterThan(0);
      }
      expect(fastest).toBeLessThan(7); // meters a second
    }
  });

  it.each(SCREENS)("shows both at once, however strong a shove was, on a screen of %i x %i", (...screen) => {
    const view = createView(...screen);
    const shoot = createFollow(view, MARGINS, EDGES);
    shoot(matchAt(18, 18), FRAME);
    const camera = cameraAt(view, shoot(matchAt(18, -4), FRAME));
    for (const meters of [18, -4]) expect(inside(pathPoint(meters), camera, screen)).toBeGreaterThan(0);
  });

  it.each(SCREENS)("is close as long as the player is near the tub, on a screen of %i x %i", (...screen) => {
    const away = (match: PayloadMatch) => createFollow(createView(...screen), MARGINS, EDGES)(match, FRAME).away;
    const close = away(matchAt(18, 18));
    expect(away(matchAt(18, 16))).toBe(close);
    expect(away(matchAt(18, -4))).toBeGreaterThan(close);
    // On the ride home, it goes along with the tub alone.
    expect(away(matchAt(10, -2, { phase: "ride", results: [stopped(1, 9), stopped(0, 10)] }))).toBe(away(matchAt(10, 10)));
  });

  it.each(SCREENS)("shows the whole gate to whoever waits behind it, and only to them, on a screen of %i x %i", (...screen) => {
    const view = createView(...screen);
    const [width, height] = screen;
    /** The tub has not moved yet. `playerAt` is where the player is on the path. */
    const inSetup = (playerAt: number, pushing: 0 | 1, timeMs = -9000) => {
      const match = matchAt(0, playerAt);
      return createFollow(view, MARGINS, EDGES)({ ...match, round: { ...match.round, timeMs, pushing } }, FRAME);
    };
    for (const playerAt of [-4, -3.05]) {
      const camera = cameraAt(view, inSetup(playerAt, 0));
      for (const post of GATE_POSTS) {
        const { x, y } = onScreen(post, camera, width, height);
        expect(Math.min(x - MARGINS.left, width - MARGINS.right - x)).toBeGreaterThan(-0.01);
        expect(Math.min(y - MARGINS.top, height - MARGINS.bottom - y)).toBeGreaterThan(-0.01);
      }
    }
    // After GO!, and for the guards, the tub is in the middle again. A wide screen has room for both.
    if (height > width) expect(inSetup(-4, 0, 0)).not.toEqual(inSetup(-4, 0));
    expect(inSetup(1.8, 1)).toEqual(inSetup(1.8, 1, 0));
  });

  it.each(SCREENS)("has other margins in the set-up, as there are more signs then, on a screen of %i x %i", (...screen) => {
    const view = createView(...screen);
    const [width, height] = screen;
    const more = { ...MARGINS, top: MARGINS.top + 60 };
    const headAt = (timeMs: number) => {
      const match = matchAt(0, 20); // a guard who has walked to the finish
      const camera = cameraAt(view, createFollow(view, MARGINS, EDGES, more)({ ...match, round: { ...match.round, timeMs, pushing: 1 } }, FRAME));
      const { x, z } = pathPoint(20);
      return onScreen(new THREE.Vector3(x, 1.6, z), camera, width, height).y;
    };
    expect(headAt(-9000)).toBeGreaterThan(more.top - 0.01);
    expect(headAt(0)).toBeGreaterThan(MARGINS.top - 0.01);
    if (height > width) expect(headAt(0)).toBeLessThan(more.top);
  });

  it.each(SCREENS)("slides to the drain when the tub did not get home, on a screen of %i x %i", (...screen) => {
    for (const meters of [5, 12, 19]) {
      const view = createView(...screen);
      const shoot = createFollow(view, MARGINS, EDGES);
      let last = cameraAt(view, shoot(matchAt(meters, meters), FRAME)).position;
      let fastest = 0;
      const after = (seconds: number) => {
        let camera!: THREE.Camera;
        for (let t = 0; t < seconds; t += FRAME) {
          camera = cameraAt(view, shoot(matchAt(meters, meters, { phase: "break", results: [stopped(0, meters)] }), FRAME));
          fastest = Math.max(fastest, camera.position.distanceTo(last) / FRAME);
          last = camera.position;
        }
        return camera;
      };
      // It is there when the plug lands.
      expect(inside(pathPoint(20), after(1.6), screen)).toBeGreaterThan(0);
      const camera = after(2);
      for (const place of [pathPoint(20), pathPoint(meters)]) expect(inside(place, camera, screen, MARGINS)).toBeGreaterThan(0);
      expect(fastest).toBeLessThan(7); // meters a second
    }
  });

  it("begins a round where it should be, instead of sliding across the map", () => {
    const newCamera = () => createFollow(createView(390, 844), MARGINS, EDGES);
    const secondRound = frames.findIndex((m) => m.phase === "round" && m.results.length === 1);
    const shoot = newCamera();
    const shots = frames.slice(0, secondRound + 1).map((m) => shoot(m, FRAME));
    expect(shots.at(-1)).toEqual(newCamera()(frames[secondRound]!, FRAME));
    expect(shots.at(-1)).not.toEqual(shots.at(-2));
  });

  it("shows more of the path than of the wall behind it when the tub is at the finish", () => {
    const [width, height] = [390, 844];
    const view = createView(width, height);
    const camera = cameraAt(view, createFollow(view, MARGINS, EDGES)(matchAt(20, 20), FRAME));
    const { x, z } = pathPoint(20);
    const middle = (MARGINS.top + height - MARGINS.bottom) / 2;
    expect(onScreen(new THREE.Vector3(x, 0, z), camera, width, height).y).toBeLessThan(middle - 50);
  });
});
