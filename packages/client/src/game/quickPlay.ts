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
import type { FirstMatchHelp } from "./firstMatchHelp";
import type { XpPanelInput } from "../ui/xpPanel";
import type { Sound } from "../audio/sound";
import type { GameAnalytics, MatchInfo } from "../analytics/analytics";
import { cachedProgress, previewXp, primeXpCache, xpEnabled } from "./xpPreview";

export interface QuickPlayOptions {
  profile: Profile;
  account?: Account;
  soloQueue?: SoloQueue;
  nudge?: Nudge;
  sound?: Sound;
  analytics?: GameAnalytics;
  help?: FirstMatchHelp;
  onHome: () => void;
  onChangeFighter: () => void;
}

export function startQuickPlay(gs: GameScene, controls: Controls, hud: Hud, opts: QuickPlayOptions) {
  const { profile } = opts;
  const seed = (Date.now() ^ (Math.random() * 0xffffffff)) >>> 0;
  const matchKey = `solo:${seed}:${Date.now()}`;
  /** Settles once this match has been recorded (and counted toward the guest nudge). */
  let recorded: Promise<void> = Promise.resolve();
  const xpOn = xpEnabled(opts.account);
  /** The XP card's current content; null when XP is off. Late server answers update it and the HUD. */
  let xp: XpPanelInput | null = null;
  let live = true;
  const setXp = (next: XpPanelInput) => {
    if (!live) return;
    xp = next;
    hud.updateXp(next);
  };
  primeXpCache(opts.account);
  const match: MatchInfo = {
    mode: "solo", seed, series: "solo", character: profile.equippedFighter, difficulty: profile.difficulty, humans: 1, bots: 3, viaInvite: false,
  };
  opts.analytics?.matchStart(match);
  const view = runMatchView(gs, controls, hud, new LocalSource(profile, seed), {
    sound: opts.sound,
    help: opts.help,
    xp: () => xp ?? undefined,
    onResult: (r, perf) => {
      opts.analytics?.matchEnd(match, LOCAL_ID, r, r.winnerId !== null && r.winnerId !== LOCAL_ID, perf);
      if (xpOn) {
        const before = cachedProgress(opts.account?.state().userId ?? null);
        const p = previewXp(
          { mode: "solo", difficulty: profile.difficulty, humans: 1, localId: LOCAL_ID, userId: opts.account?.state().userId ?? null, fighter: profile.equippedFighter, result: r },
          before,
        );
        if (p) xp = { ...p, state: opts.soloQueue ? "saving" : "preview" };
      }
      const line = statLines(r).find((l) => l.playerId === LOCAL_ID);
      if (line && opts.soloQueue) {
        const pending = { matchKey, line, fighter: profile.equippedFighter, difficulty: profile.difficulty, localDate: localDate(), userId: opts.account?.state().userId ?? null };
        recorded = opts.soloQueue.submit(pending).then(
          (res) => {
            if (res?.recorded) opts.nudge?.countGuestMatch();
            if (!xp) return;
            if (!res) setXp({ ...xp, state: "offline" });
            else if (res.xp) {
              setXp({ ...xp, state: "saved", breakdown: res.xp.breakdown, goalXp: res.xp.goalXp, goalsCompleted: res.xp.goalsCompleted });
            } else setXp({ ...xp, state: "saved" });
          },
        );
      }
    },
    afterResults: () => void recorded.then(() => opts.nudge?.maybeShow()),
    subtitle: (r) => resultsSubtitle(profile.difficulty, r.durationMs),
    actions: [
      { id: "again", label: "Play again", onClick: () => { opts.analytics?.rematchClicked("solo"); live = false; view.stop(); startQuickPlay(gs, controls, hud, opts); } },
      { id: "change", label: "Change fighter", onClick: () => { live = false; view.stop(); opts.onChangeFighter(); } },
      { id: "home", label: "Home", onClick: () => { live = false; view.stop(); opts.onHome(); } },
    ],
  });
  return { stop: () => { live = false; view.stop(); } };
}
