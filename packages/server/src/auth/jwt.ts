export interface VerifiedUser {
  userId: string;
  isAnonymous: boolean;
  provider: "anonymous" | "google" | "apple" | "other";
}

export type JsonWebKeyWithKid = JsonWebKey & { kid?: string };

export interface JsonWebKeySet {
  keys: JsonWebKeyWithKid[];
}

const LEEWAY_S = 60;
// Security knob: minimum gap between JWKS refetches triggered by unknown kids.
const FORCED_REFETCH_COOLDOWN_MS = 60_000;

function b64uDecode(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const parseJson = (s: string): Record<string, unknown> =>
  JSON.parse(new TextDecoder().decode(b64uDecode(s)));

async function verifySignature(
  alg: string,
  jwk: JsonWebKey,
  data: Uint8Array,
  sig: Uint8Array,
): Promise<boolean> {
  if (alg === "ES256") {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, data);
  }
  if (alg === "RS256") {
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, data);
  }
  return false;
}

export function createJwtVerifier(opts: {
  supabaseUrl: string;
  fetchJwks?: () => Promise<JsonWebKeySet>;
  now?: () => number;
  cacheMs?: number;
}): (token: string) => Promise<VerifiedUser | null> {
  const base = opts.supabaseUrl.replace(/\/+$/, "");
  const issuer = `${base}/auth/v1`;
  const now = opts.now ?? Date.now;
  const cacheMs = opts.cacheMs ?? 10 * 60_000;
  const fetchJwks =
    opts.fetchJwks ??
    (async () => {
      const res = await fetch(`${issuer}/.well-known/jwks.json`);
      if (!res.ok) throw new Error(`JWKS fetch failed: ${res.status}`);
      return (await res.json()) as JsonWebKeySet;
    });

  let keys: JsonWebKeyWithKid[] | null = null;
  let fetchedAt = 0;
  let lastForcedAt = -Infinity;
  let inflight: Promise<JsonWebKeyWithKid[]> | null = null;

  // Concurrent callers share one fetch. A failed or malformed fetch never
  // replaces the last good key set.
  const load = (): Promise<JsonWebKeyWithKid[]> => {
    inflight ??= (async () => {
      try {
        const set = await fetchJwks();
        if (!set || !Array.isArray(set.keys)) throw new Error("JWKS has no keys array");
        keys = set.keys;
        fetchedAt = now();
        return keys;
      } catch (err) {
        if (keys) return keys;
        throw err;
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  const getKeys = (): Promise<JsonWebKeyWithKid[]> =>
    keys && now() - fetchedAt <= cacheMs ? Promise.resolve(keys) : load();

  // Unknown kid: refetch, but at most once per cooldown across all callers.
  const getKeysForced = (): Promise<JsonWebKeyWithKid[]> => {
    if (inflight) return inflight;
    if (keys && now() - lastForcedAt < FORCED_REFETCH_COOLDOWN_MS) return Promise.resolve(keys);
    lastForcedAt = now();
    return load();
  };

  return async (token) => {
    try {
      const parts = token.split(".");
      if (parts.length !== 3) return null;
      const [h, p, s] = parts as [string, string, string];
      const header = parseJson(h);
      const alg = header.alg;
      const kid = header.kid;
      if (typeof alg !== "string" || typeof kid !== "string") return null;

      let jwk = (await getKeys()).find((k) => k.kid === kid);
      if (!jwk) jwk = (await getKeysForced()).find((k) => k.kid === kid);
      if (!jwk) return null;

      const ok = await verifySignature(alg, jwk, new TextEncoder().encode(`${h}.${p}`), b64uDecode(s));
      if (!ok) return null;

      const c = parseJson(p);
      if (typeof c.exp !== "number" || c.exp + LEEWAY_S < now() / 1000) return null;
      if (c.aud !== "authenticated" || c.iss !== issuer) return null;
      if (typeof c.sub !== "string" || !c.sub) return null;

      const isAnonymous = c.is_anonymous === true;
      const raw = (c.app_metadata as { provider?: unknown } | undefined)?.provider;
      const provider: VerifiedUser["provider"] = isAnonymous
        ? "anonymous"
        : raw === "google" || raw === "apple"
          ? raw
          : "other";
      return { userId: c.sub, isAnonymous, provider };
    } catch {
      return null;
    }
  };
}
