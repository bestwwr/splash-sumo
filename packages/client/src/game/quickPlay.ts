/**
 * Quick Play: a full local match against 3 bots (BotController, same PlayerInput as a human).
 * Thin wrapper: shared match view + LocalSource (fixed 30 Hz sim, render interpolation).
 */
import type { GameScene } from "../render/scene";
import type { Controls } from "../input/input";
import type { Hud } from "../ui/hud";
import { resultsSubtitle } from "../ui/resultsText";
import type { Profile } from "../meta/profile";
import { statLines } from "@splash-sumo/shared";
import type { Account } from "../account/session";
import type { Nudge } from "../account/nudge";
import type { SoloQueue } from "../account/soloQueue";
import { localDate } from "../meta/localDate";
import { LocalSource, LOCAL_ID } from "./localSource";
import { runMatchView } from "./matchView";

export interface QuickPlayOptions {
  profile: Profile;
  account?: Account;
  soloQueue?: SoloQueue;
  nudge?: Nudge;
  onHome: () => void;
  onChangeFighter: () => void;
}

export function startQuickPlay(gs: GameScene, controls: Controls, hud: Hud, opts: QuickPlayOptions) {
  const { profile } = opts;
  const seed = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
  const matchKey = `solo:${seed}:${Date.now()}`;
  /** Settles once this match has been recorded (and counted toward the guest nudge). */
  let recorded: Promise<void> = Promise.resolve();
  const view = runMatchView(gs, controls, hud, new LocalSource(profile, seed), {
    onResult: (r) => {
      const line = statLines(r).find((l) => l.playerId === LOCAL_ID);
      if (line && opts.soloQueue) {
        const pending = { matchKey, line, fighter: profile.equippedFighter, difficulty: profile.difficulty, localDate: localDate() };
        recorded = opts.soloQueue.submit(pending).then(
          (res) => {
            if (res?.recorded) opts.nudge?.countGuestMatch();
          },
        );
      }
    },
    afterResults: () => void recorded.then(() => opts.nudge?.maybeShow()),
    subtitle: (r) => resultsSubtitle(profile.difficulty, r.durationMs),
    actions: [
      { id: "again", label: "Play again", onClick: () => { view.stop(); startQuickPlay(gs, controls, hud, opts); } },
      { id: "change", label: "Change fighter", onClick: () => { view.stop(); opts.onChangeFighter(); } },
      { id: "home", label: "Home", onClick: () => { view.stop(); opts.onHome(); } },
    ],
  });
  return { stop: view.stop };
}
