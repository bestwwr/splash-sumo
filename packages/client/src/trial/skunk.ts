/**
 * Miss Hush, on trial. Only a dev or test build may load this folder (main.ts); the live build stops when it finds
 * one of its files (net/buildGuard.ts).
 */
import { offerFighter } from "../meta/catalog";
import { offerModel } from "../render/fighterModels";
import modelUrl from "./skunk.glb?url";
import portrait from "./skunk.jpg";

export function offerMissHush(): void {
  offerModel("skunk", { url: modelUrl, walkClip: "Walking", idleClip: "Idle", calmIdle: true });
  offerFighter(
    { id: "fighter.skunk", kind: "fighter", name: "Miss Hush", role: "Trickster", fighterId: "skunk", order: 3, defaultOwned: false, onTrial: true },
    portrait,
  );
}
