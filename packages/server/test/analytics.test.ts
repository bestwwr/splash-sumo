import { describe, expect, it, vi } from "vitest";
import { reportOnlineMatch } from "../src/analytics";

const SUMMARY = { humans: 2, humansConnected: 1, difficulty: "hard" as const, durationMs: 60_000, draw: false, winnerIsBot: true };
const ENV = { POSTHOG_KEY: "phc_test", APP_ENV: "staging" };

describe("reportOnlineMatch", () => {
  it("does nothing without a key or a known environment", async () => {
    const f = vi.fn();
    await reportOnlineMatch({ APP_ENV: "prod" }, SUMMARY, f as never);
    await reportOnlineMatch({ POSTHOG_KEY: "phc_test" }, SUMMARY, f as never);
    expect(f).not.toHaveBeenCalled();
  });

  it("sends one labelled event with no player, account or room", async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    await reportOnlineMatch(ENV, SUMMARY, f as never);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe("https://eu.i.posthog.com/batch/");
    const { batch } = JSON.parse(String(init.body)) as { batch: Array<Record<string, unknown>> };
    expect(batch).toEqual([{
      event: "online_match_end", distinct_id: "game-server", uuid: expect.any(String), timestamp: expect.any(String),
      properties: {
        app_env: "staging", humans_count: 2, humans_connected: 1, bot_difficulty: "hard", duration_ms: 60_000, draw: false,
        winner_is_bot: true, $process_person_profile: false, $geoip_disable: true, $ip: "0.0.0.0",
      },
    }]);
  });

  it("tries twice when PostHog is down, with the same uuid, and never throws", async () => {
    const f = vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => { throw new Error("down"); });
    await reportOnlineMatch(ENV, SUMMARY, f as never);
    const uuids = f.mock.calls.map((c) => (JSON.parse(String(c[1].body)) as { batch: Array<{ uuid: string }> }).batch[0]!.uuid);
    expect(uuids).toHaveLength(2);
    expect(uuids[0]).toBe(uuids[1]);
  });
});
