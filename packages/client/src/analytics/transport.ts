/**
 * Sends events to PostHog's batch endpoint in small groups. A tiny replacement for posthog-js, which is many times
 * larger and adds page URLs, referrers and device details to every event by default (DECISIONS D-AN-1).
 * Nothing here may throw or block the game: failures are retried a few times, then dropped.
 */
import { CONFIG } from "@splash-sumo/shared";
import type { AnalyticsConfig } from "./config";
import type { SafeProps } from "./events";

const FLUSH_MS = 10_000;
const FLUSH_AT = 20;
const MAX_BATCH = 50;
const MAX_QUEUE = 200;
/** Consecutive failures (e.g. an ad blocker) before giving up until the next visit. */
const MAX_FAILURES = 5;

interface QueuedEvent {
  event: string;
  distinct_id: string;
  uuid: string;
  timestamp: string;
  properties: SafeProps;
}

export interface TransportDeps {
  fetch: typeof fetch;
  now(): number;
  uuid(): string;
  online(): boolean;
}

export interface Transport {
  add(event: string, distinctId: string, properties: SafeProps): void;
  flush(): void;
}

export function createTransport(cfg: AnalyticsConfig, deps: TransportDeps): Transport {
  let queue: QueuedEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;

  function schedule(ms: number) {
    if (timer === null && queue.length > 0) timer = setTimeout(() => flush(), ms);
  }

  async function post(batch: QueuedEvent[]): Promise<boolean> {
    const ac = new AbortController();
    const timeout = setTimeout(() => ac.abort(), CONFIG.NET_HTTP_TIMEOUT_MS);
    try {
      const res = await deps.fetch(`${cfg.host}/batch/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ api_key: cfg.key, sent_at: new Date(deps.now()).toISOString(), batch }),
        // Lets the last events leave while the tab closes.
        keepalive: true,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: ac.signal,
      });
      // Other 4xx answers mean the request itself is wrong; sending it again cannot help.
      return res.status < 500 && res.status !== 408 && res.status !== 429;
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  function flush() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (queue.length === 0 || failures >= MAX_FAILURES || !deps.online()) return;
    const batch = queue.slice(0, MAX_BATCH);
    queue = queue.slice(MAX_BATCH);
    void post(batch).then((ok) => {
      if (ok) {
        failures = 0;
        schedule(FLUSH_MS);
        return;
      }
      // Being offline is not a refusal: keep the events for when the connection is back.
      if (deps.online()) failures++;
      queue = failures >= MAX_FAILURES ? [] : [...batch, ...queue].slice(-MAX_QUEUE);
      schedule(FLUSH_MS * 2 ** failures);
    });
  }

  return {
    add(event, distinct_id, properties) {
      if (failures >= MAX_FAILURES) return;
      // The uuid lets PostHog drop the copy if a batch is retried after it had in fact arrived.
      queue.push({ event, distinct_id, uuid: deps.uuid(), timestamp: new Date(deps.now()).toISOString(), properties });
      if (queue.length > MAX_QUEUE) queue.shift();
      if (queue.length >= FLUSH_AT && failures === 0) flush();
      else schedule(FLUSH_MS);
    },
    flush,
  };
}
