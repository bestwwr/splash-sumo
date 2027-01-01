import { describe, expect, it } from "vitest";
import { assertOnlyReleased, assertProdServerUrl, assertPublicPosthogKey } from "../src/net/buildGuard";

describe("assertProdServerUrl (M1)", () => {
  it("fails a prod build with an empty or missing server url", () => {
    expect(() => assertProdServerUrl({ VITE_APP_ENV: "prod" })).toThrow(/VITE_SERVER_URL/);
    expect(() => assertProdServerUrl({ VITE_APP_ENV: "prod", VITE_SERVER_URL: "  " })).toThrow(/VITE_SERVER_URL/);
  });
  it("passes prod with a url and non-prod without", () => {
    expect(() => assertProdServerUrl({ VITE_APP_ENV: "prod", VITE_SERVER_URL: "https://x.workers.dev" })).not.toThrow();
    expect(() => assertProdServerUrl({ VITE_APP_ENV: "prod", VITE_SERVER_URL: "self" })).not.toThrow();
    expect(() => assertProdServerUrl({})).not.toThrow();
    expect(() => assertProdServerUrl({ VITE_APP_ENV: "staging" })).not.toThrow();
  });
});

describe("assertPublicPosthogKey", () => {
  it("lets no key or a project key through, and stops private keys without printing them", () => {
    expect(() => assertPublicPosthogKey({})).not.toThrow();
    expect(() => assertPublicPosthogKey({ VITE_POSTHOG_KEY: "phc_abc" })).not.toThrow();
    for (const key of ["phx_abc", " phs_abc"]) {
      expect(() => assertPublicPosthogKey({ VITE_POSTHOG_KEY: key })).toThrow(/private PostHog key/);
      expect(() => assertPublicPosthogKey({ VITE_POSTHOG_KEY: key })).not.toThrow(/abc/);
    }
  });
});

describe("assertOnlyReleased", () => {
  const today = ["/repo/packages/client/src/main.ts", "/repo/packages/shared/src/index.ts"];
  it("stops every build that contains the payload mode or a fighter on trial, except the test build", () => {
    // Pictures and models come with their path from the client folder.
    const files = ["/repo/packages/client/src/payload/open.ts", "/repo/packages/shared/src/payload/map.ts", "/repo/packages/client/src/trial/skunk.ts", "src/trial/skunk.glb"];
    for (const file of files) {
      for (const VITE_APP_ENV of ["prod", "pr", undefined]) {
        expect(() => assertOnlyReleased({ VITE_APP_ENV }, [...today, file])).toThrow(/not in the game yet/);
      }
      expect(() => assertOnlyReleased({ VITE_APP_ENV: "staging" }, [...today, file])).not.toThrow();
    }
  });
  it("lets today's game through", () => {
    expect(() => assertOnlyReleased({ VITE_APP_ENV: "prod" }, today)).not.toThrow();
  });
});
