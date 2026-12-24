/** Builds the real analytics for this page, or the silent stand-in when analytics is off. */
import { NO_ANALYTICS, createGameAnalytics, type GameAnalytics } from "./analytics";
import { analyticsConfig, trackingRefused } from "./config";
import { createTransport } from "./transport";

/** crypto.randomUUID needs a secure page; getRandomValues does not. */
function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function startAnalytics(cfg = analyticsConfig()): GameAnalytics {
  try {
    if (!cfg || trackingRefused(navigator as { globalPrivacyControl?: unknown; doNotTrack?: unknown })) return NO_ANALYTICS;
    const analytics = createGameAnalytics({
      storage: localStorage,
      transport: createTransport(cfg, {
        fetch: (...a) => fetch(...a),
        now: () => Date.now(),
        uuid,
        online: () => navigator.onLine !== false,
      }),
      appEnv: cfg.appEnv,
      deviceType: window.matchMedia("(pointer: coarse)").matches ? "touch" : "desktop",
      now: () => Date.now(),
      uuid,
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") analytics.flush();
    });
    window.addEventListener("pagehide", () => analytics.flush());
    window.addEventListener("online", () => analytics.flush());
    return analytics;
  } catch {
    return NO_ANALYTICS; // e.g. localStorage access refused
  }
}
