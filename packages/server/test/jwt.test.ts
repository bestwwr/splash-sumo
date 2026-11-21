import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createJwtVerifier, type JsonWebKeyWithKid } from "../src/auth/jwt.js";

const URL_ = "https://abc.supabase.co";
const NOW = 1_800_000_000;

const b64u = (b: ArrayBuffer | Uint8Array | string): string => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b);
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

let pair: CryptoKeyPair;
let otherPair: CryptoKeyPair;
let jwk: JsonWebKeyWithKid;

async function sign(
  claims: Record<string, unknown>,
  key: CryptoKey,
  kid = "k1",
): Promise<string> {
  const head = b64u(JSON.stringify({ alg: "ES256", typ: "JWT", kid }));
  const body = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${b64u(sig)}`;
}

const good = (over: Record<string, unknown> = {}) => ({
  sub: "user-1",
  aud: "authenticated",
  iss: `${URL_}/auth/v1`,
  exp: NOW + 3600,
  is_anonymous: false,
  app_metadata: { provider: "google" },
  ...over,
});

beforeEach(() => {
  nowMs = NOW * 1000;
});

beforeAll(async () => {
  const gen = () =>
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]) as Promise<CryptoKeyPair>;
  pair = await gen();
  otherPair = await gen();
  jwk = { ...((await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey), kid: "k1", alg: "ES256" };
});

let nowMs = NOW * 1000;
const verifier = (fetchJwks: () => Promise<{ keys: JsonWebKeyWithKid[] }> = async () => ({ keys: [jwk] })) =>
  createJwtVerifier({ supabaseUrl: `${URL_}/`, fetchJwks, now: () => nowMs });

describe("createJwtVerifier", () => {
  it("accepts a valid token and maps the provider", async () => {
    const v = verifier();
    expect(await v(await sign(good(), pair.privateKey))).toEqual({
      userId: "user-1",
      isAnonymous: false,
      provider: "google",
    });
    expect(
      await v(await sign(good({ is_anonymous: true, app_metadata: { provider: "google" } }), pair.privateKey)),
    ).toMatchObject({ isAnonymous: true, provider: "anonymous" });
    expect(
      await v(await sign(good({ app_metadata: { provider: "email" } }), pair.privateKey)),
    ).toMatchObject({ provider: "other" });
  });

  it("rejects an expired token but allows 60s leeway", async () => {
    const v = verifier();
    expect(await v(await sign(good({ exp: NOW - 120 }), pair.privateKey))).toBeNull();
    expect(await v(await sign(good({ exp: NOW - 30 }), pair.privateKey))).not.toBeNull();
  });

  it("rejects a wrong signature", async () => {
    expect(await verifier()(await sign(good(), otherPair.privateKey))).toBeNull();
  });

  it("rejects wrong iss and wrong aud", async () => {
    const v = verifier();
    expect(await v(await sign(good({ iss: "https://evil.example/auth/v1" }), pair.privateKey))).toBeNull();
    expect(await v(await sign(good({ aud: "anon" }), pair.privateKey))).toBeNull();
  });

  it("refetches once on unknown kid, then rejects", async () => {
    const fetchJwks = vi.fn(async () => ({ keys: [jwk] }));
    const v = verifier(fetchJwks);
    expect(await v(await sign(good(), pair.privateKey, "nope"))).toBeNull();
    expect(fetchJwks).toHaveBeenCalledTimes(2);
  });

  it("picks up a rotated key via the refetch", async () => {
    let keys: JsonWebKeyWithKid[] = [];
    const fetchJwks = vi.fn(async () => ({ keys }));
    const v = verifier(fetchJwks);
    expect(await v(await sign(good(), pair.privateKey))).toBeNull();
    keys = [jwk];
    expect(await v(await sign(good(), pair.privateKey))).toBeNull(); // inside cooldown
    nowMs += 61_000;
    expect(await v(await sign(good(), pair.privateKey))).not.toBeNull();
  });

  it("shares one in-flight JWKS fetch", async () => {
    const fetchJwks = vi.fn(async () => ({ keys: [jwk] }));
    const v = verifier(fetchJwks);
    const t = await sign(good(), pair.privateKey);
    await Promise.all([v(t), v(t), v(t)]);
    expect(fetchJwks).toHaveBeenCalledTimes(1);
  });

  it("bounds upstream fetches under many concurrent random-kid tokens", async () => {
    const fetchJwks = vi.fn(async () => ({ keys: [jwk] }));
    const v = verifier(fetchJwks);
    const tokens = await Promise.all(
      Array.from({ length: 30 }, (_, i) => sign(good(), pair.privateKey, `rand-${i}`)),
    );
    const results = await Promise.all(tokens.map((t) => v(t)));
    expect(results.every((r) => r === null)).toBe(true);
    expect(fetchJwks.mock.calls.length).toBeLessThanOrEqual(2);
    await Promise.all(tokens.map((t) => v(t)));
    expect(fetchJwks.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("keeps the last good key set when a refetch fails or returns no keys", async () => {
    let mode: "ok" | "throw" | "bad" = "ok";
    const fetchJwks = vi.fn(async () => {
      if (mode === "throw") throw new Error("down");
      if (mode === "bad") return {} as { keys: JsonWebKeyWithKid[] };
      return { keys: [jwk] };
    });
    const v = verifier(fetchJwks);
    const t = await sign(good(), pair.privateKey);
    expect(await v(t)).not.toBeNull();
    mode = "throw";
    expect(await v(await sign(good(), pair.privateKey, "x"))).toBeNull();
    nowMs += 61_000;
    mode = "bad";
    expect(await v(await sign(good(), pair.privateKey, "y"))).toBeNull();
    expect(await v(t)).not.toBeNull();
    nowMs += 11 * 60_000; // cache expired, refetch yields bad JWKS, stale keys still used
    expect(await v(t)).not.toBeNull();
  });

  it("returns null on malformed input and fetch failure", async () => {
    const v = verifier();
    for (const bad of ["", "abc", "a.b.c", "....", "%%.%%.%%"]) expect(await v(bad)).toBeNull();
    const failing = verifier(async () => {
      throw new Error("network");
    });
    expect(await failing(await sign(good(), pair.privateKey))).toBeNull();
  });

  it("verifies RS256 tokens", async () => {
    const rsa = (await crypto.subtle.generateKey(
      { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const rjwk: JsonWebKeyWithKid = { ...((await crypto.subtle.exportKey("jwk", rsa.publicKey)) as JsonWebKey), kid: "r1", alg: "RS256" };
    const head = b64u(JSON.stringify({ alg: "RS256", kid: "r1" }));
    const body = b64u(JSON.stringify(good()));
    const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", rsa.privateKey, new TextEncoder().encode(`${head}.${body}`));
    const v = verifier(async () => ({ keys: [rjwk] }));
    expect(await v(`${head}.${body}.${b64u(sig)}`)).toMatchObject({ userId: "user-1" });
  });
});
