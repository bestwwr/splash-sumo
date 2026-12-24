/** Analytics is on only in a prod or staging build that was given a PostHog project key. */
export interface AnalyticsConfig {
  key: string;
  /** PostHog ingestion host, no trailing slash. */
  host: string;
  /** Sent with every event, so test-site data can never be counted as live data. */
  appEnv: "prod" | "staging";
}

const DEFAULT_HOST = "https://eu.i.posthog.com";

export function analyticsConfig(
  env: { VITE_POSTHOG_KEY?: string; VITE_POSTHOG_HOST?: string; VITE_APP_ENV?: string } = import.meta.env,
): AnalyticsConfig | null {
  const key = env.VITE_POSTHOG_KEY?.trim();
  const appEnv = env.VITE_APP_ENV;
  if (!key || (appEnv !== "prod" && appEnv !== "staging")) return null;
  return { key, host: env.VITE_POSTHOG_HOST?.trim().replace(/\/+$/, "") || DEFAULT_HOST, appEnv };
}

/** The browser asks sites not to track (Global Privacy Control or Do Not Track). */
export function trackingRefused(nav: { globalPrivacyControl?: unknown; doNotTrack?: unknown }): boolean {
  return nav.globalPrivacyControl === true || nav.doNotTrack === "1";
}
