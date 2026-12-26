/** Notices a line that went silent without closing, as when a phone changes its network (D-NET-SILENT). */
import { CONFIG, Phase, type ServerMsg } from "@splash-sumo/shared";

const LOOK_MS = 500;

export interface SilenceWatch {
  heard(m: ServerMsg): void;
  stop(): void;
}

export function watchSilence(onSilent: () => void): SilenceWatch {
  let last = Date.now();
  let looked = last;
  /** Snapshots arrive all the time in a match. Elsewhere only the beats do, and an older server sends none. */
  let inMatch = false;
  let beats = false;
  const timer = setInterval(() => {
    const now = Date.now();
    // The page was hidden, asleep or busy: messages may still be waiting to be read, so count from now.
    if (document.hidden || now - looked > 2 * LOOK_MS) last = now;
    looked = now;
    if (!(inMatch || beats) || now - last < CONFIG.NET_SILENT_MS) return;
    clearInterval(timer);
    onSilent();
  }, LOOK_MS);
  return {
    heard(m) {
      last = Date.now();
      if (m.t === "beat") beats = true;
      else if (m.t === "lobby") inMatch = m.phase === Phase.COUNTDOWN || m.phase === Phase.PLAYING;
    },
    stop: () => clearInterval(timer),
  };
}
