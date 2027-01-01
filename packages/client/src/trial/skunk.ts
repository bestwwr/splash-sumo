/**
 * Miss Hush, on trial. Only a dev or test build may load this folder (main.ts); the live build stops when it finds
 * one of its files (net/buildGuard.ts).
 */
import { offerFighter } from "../meta/catalog";
import { offerMoves } from "../render/fighterMoves";
import { offerModel } from "../render/fighterModels";
import { offerSelectionMove, type Move } from "../render/selectionMoves";
import moves from "./moves.json";
import modelUrl from "./skunk.glb?url";
import portrait from "./skunk.jpg";

/** JSON knows no fixed lengths and no joint names; test/trialFighter.test.ts checks the file. */
const move = (m: unknown) => m as Move;

export function offerMissHush(): void {
  const { bow, warning, spray, bumped, slip, fall, win } = moves.missHush;
  offerSelectionMove("skunk", move(bow));
  offerMoves("skunk", { warning: move(warning), spray: move(spray), bumped: move(bumped), slip: move(slip), fall: move(fall), win: move(win) });
  for (const id of ["elephant", "monkey", "turtle"] as const) offerMoves(id, { slip: move(moves.slippingOnStarters[id]), slipStillsArms: true });
  offerModel("skunk", { url: modelUrl, walkClip: "Walking", idleClip: "Idle", calmIdle: true });
  offerFighter(
    { id: "fighter.skunk", kind: "fighter", name: "Miss Hush", role: "Trickster", fighterId: "skunk", order: 3, defaultOwned: false, onTrial: true },
    portrait,
  );
}
