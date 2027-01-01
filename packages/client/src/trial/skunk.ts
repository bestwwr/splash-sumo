/**
 * Miss Hush, on trial. Only a dev or test build may load this folder (main.ts); the live build stops when it finds
 * one of its files (net/buildGuard.ts).
 */
import { offerPuff } from "../audio/matchCues";
import { offerFighter } from "../meta/catalog";
import { offerMoves } from "../render/fighterMoves";
import { offerModel } from "../render/fighterModels";
import { offerSelectionMove, type Move } from "../render/selectionMoves";
import { offerSpray } from "../render/sprayFx";
import burst from "./fan-burst.png";
import warning from "./fan-warning.png";
import moves from "./moves.json";
import puffUrl from "./puff.wav?url";
import modelUrl from "./skunk.glb?url";
import portrait from "./skunk.jpg";
import stars1 from "./stars-1.png";
import stars2 from "./stars-2.png";
import stars3 from "./stars-3.png";

/** JSON knows no fixed lengths and no joint names; test/trialFighter.test.ts checks the file. */
const move = (m: unknown) => m as Move;

/** Without it, she sprays in silence. */
async function loadPuff(): Promise<void> {
  try {
    const file = await (await fetch(puffUrl)).arrayBuffer();
    offerPuff(await new OfflineAudioContext(1, 1, 44_100).decodeAudioData(file));
  } catch {
    /* offline, or no Web Audio here */
  }
}

export function offerMissHush(): void {
  const { bow, bumped, slip, fall, win } = moves.missHush;
  offerSelectionMove("skunk", move(bow));
  offerMoves("skunk", { warning: move(moves.missHush.warning), spray: move(moves.missHush.spray), bumped: move(bumped), slip: move(slip), fall: move(fall), win: move(win) });
  for (const id of ["elephant", "monkey", "turtle"] as const) offerMoves(id, { slip: move(moves.slippingOnStarters[id]), slipStillsArms: true });
  offerSpray({ warning, burst, stars: [stars1, stars2, stars3] });
  void loadPuff();
  offerModel("skunk", { url: modelUrl, walkClip: "Walking", idleClip: "Idle", calmIdle: true });
  offerFighter(
    { id: "fighter.skunk", kind: "fighter", name: "Miss Hush", role: "Trickster", fighterId: "skunk", order: 3, defaultOwned: false, onTrial: true },
    portrait,
  );
}
