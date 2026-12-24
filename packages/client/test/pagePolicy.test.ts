import { describe, expect, it } from "vitest";
import index from "../index.html?raw";
import { addPagePolicy, pagePolicy } from "../src/net/pagePolicy";

const part = (policy: string, name: string) => policy.split("; ").find((p) => p.startsWith(`${name} `));

describe("page policy", () => {
  it("allows the game server (https and wss), Supabase and PostHog, and nothing else outside", async () => {
    const env = { VITE_SERVER_URL: "https://srv.example.dev/", VITE_SUPABASE_URL: "https://abc.supabase.co" };
    expect(part(await pagePolicy("", env), "connect-src")).toBe(
      "connect-src 'self' data: blob: https://srv.example.dev wss://srv.example.dev https://abc.supabase.co https://eu.i.posthog.com",
    );
  });

  it("follows the client's server address rule for test-site and local builds", async () => {
    expect(part(await pagePolicy("", { VITE_SERVER_URL: "self" }), "connect-src")).toBe("connect-src 'self' data: blob: https://eu.i.posthog.com");
    expect(part(await pagePolicy("", {}), "connect-src")).toContain("http://*:8787 ws://*:8787");
  });

  it("allows the PostHog address the build is given instead of the default one", async () => {
    const env = { VITE_SERVER_URL: "self", VITE_POSTHOG_HOST: "https://us.i.posthog.com/" };
    expect(part(await pagePolicy("", env), "connect-src")).toBe("connect-src 'self' data: blob: https://us.i.posthog.com");
    expect(part(await pagePolicy("", { ...env, VITE_POSTHOG_HOST: "" }), "connect-src")).toContain("https://eu.i.posthog.com");
  });

  it("index.html: policy right after the charset, its inline script allowed by hash, no inline handlers", async () => {
    const html = await addPagePolicy(index, {});
    expect(html).toMatch(/<meta charset="UTF-8" \/>\s*<meta http-equiv="Content-Security-Policy"/);
    expect(html).toMatch(/script-src 'self' 'sha256-[\w+/=]{44}';/);
    expect(index).not.toMatch(/<[^>]+\son[a-z]+=/);
    await expect(addPagePolicy("<head></head>", {})).rejects.toThrow(/charset/);
  });
});
