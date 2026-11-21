/** Sign in with Apple token revocation (required when an account that used Apple is deleted). Never logs tokens or keys. */
const REVOKE_URL = "https://appleid.apple.com/auth/revoke";
const AUDIENCE = "https://appleid.apple.com";
// Security knobs: the client-secret JWT lives 5 minutes; the revoke call runs after the delete and gives up quickly.
const SECRET_TTL_S = 300;
const REVOKE_TIMEOUT_MS = 3000;

export interface AppleConfig {
  teamId: string;
  keyId: string;
  servicesId: string;
  /** PKCS#8 PEM (the contents of Apple's .p8 file). */
  privateKeyPem: string;
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

const b64u = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const encodeJson = (v: unknown): string => b64u(new TextEncoder().encode(JSON.stringify(v)));

function pemToDer(pem: string): Uint8Array {
  const body = pem.replace(/\\n/g, "\n").replace(/-----(BEGIN|END) [A-Z ]+-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
}

/** ES256 JWS signatures from WebCrypto are already the raw r||s form JWTs need. */
async function clientSecret(cfg: AppleConfig, key: CryptoKey, nowMs: number): Promise<string> {
  const iat = Math.floor(nowMs / 1000);
  const input = `${encodeJson({ alg: "ES256", kid: cfg.keyId, typ: "JWT" })}.${encodeJson({
    iss: cfg.teamId,
    sub: cfg.servicesId,
    aud: AUDIENCE,
    iat,
    exp: iat + SECRET_TTL_S,
  })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input));
  return `${input}.${b64u(new Uint8Array(sig))}`;
}

export function createAppleRevoker(cfg: AppleConfig): (refreshToken: string) => Promise<void> {
  const doFetch = cfg.fetch ?? fetch;
  const now = cfg.now ?? Date.now;
  let key: Promise<CryptoKey> | undefined;
  return async (refreshToken) => {
    key ??= crypto.subtle.importKey("pkcs8", pemToDer(cfg.privateKeyPem), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const secret = await clientSecret(cfg, await key, now());
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), cfg.timeoutMs ?? REVOKE_TIMEOUT_MS);
    try {
      const res = await doFetch(REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: cfg.servicesId,
          client_secret: secret,
          token: refreshToken,
          token_type_hint: "refresh_token",
        }).toString(),
        signal: ac.signal,
      });
      if (!res.ok) throw new Error(`apple revoke failed: ${res.status}`);
    } finally {
      clearTimeout(timer);
    }
  };
}
