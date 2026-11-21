import { describe, expect, it, vi } from "vitest";
import { createAppleRevoker } from "../src/apple";

const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const json = (s: string) => JSON.parse(new TextDecoder().decode(unb64u(s)));

async function keypair() {
  const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", kp.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/(.{64})/g, "$1\n")}\n-----END PRIVATE KEY-----\n`;
  return { pem, publicKey: kp.publicKey };
}

const NOW = 1_800_000_000_000;
const cfg = { teamId: "TEAM123456", keyId: "KEY1234567", servicesId: "com.example.services" };

describe("createAppleRevoker", () => {
  it("POSTs a form with a verifiable ES256 client secret and the refresh token", async () => {
    const { pem, publicKey } = await keypair();
    const fetchFn = vi.fn(async () => new Response("", { status: 200 }));
    await createAppleRevoker({ ...cfg, privateKeyPem: pem, fetch: fetchFn as never, now: () => NOW })("refresh-tok");

    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://appleid.apple.com/auth/revoke");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");
    const body = new URLSearchParams(init.body as string);
    expect(body.get("client_id")).toBe(cfg.servicesId);
    expect(body.get("token")).toBe("refresh-tok");
    expect(body.get("token_type_hint")).toBe("refresh_token");

    const [h, p, s] = body.get("client_secret")!.split(".") as [string, string, string];
    expect(json(h)).toEqual({ alg: "ES256", kid: cfg.keyId, typ: "JWT" });
    expect(json(p)).toEqual({ iss: cfg.teamId, sub: cfg.servicesId, aud: "https://appleid.apple.com", iat: NOW / 1000, exp: NOW / 1000 + 300 });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, unb64u(s), new TextEncoder().encode(`${h}.${p}`));
    expect(ok).toBe(true);
  });

  it("accepts a PEM stored with literal \\n escapes (as pasted into a secret)", async () => {
    const { pem } = await keypair();
    const escaped = pem.trim().replace(/\n/g, "\\n");
    expect(escaped).not.toContain("\n");
    const fetchFn = vi.fn(async () => new Response("", { status: 200 }));
    await createAppleRevoker({ ...cfg, privateKeyPem: escaped, fetch: fetchFn as never })("t");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("uses a 3 s default timeout", async () => {
    const { pem } = await keypair();
    let started!: () => void;
    const fetchStarted = new Promise<void>((r) => (started = r));
    const hang = ((_u: string, init: RequestInit) => {
      started();
      return new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new Error("aborted"))));
    }) as never;
    vi.useFakeTimers();
    try {
      const settled = createAppleRevoker({ ...cfg, privateKeyPem: pem, fetch: hang })("t").then(() => "ok", () => "rejected");
      await fetchStarted; // the abort timer is armed right before fetch
      let done = false;
      void settled.then(() => (done = true));
      await vi.advanceTimersByTimeAsync(2900);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(await settled).toBe("rejected");
    } finally {
      vi.useRealTimers();
    }
  });

  it("throws on a non-2xx answer without leaking the token", async () => {
    const { pem } = await keypair();
    const revoke = createAppleRevoker({ ...cfg, privateKeyPem: pem, fetch: (async () => new Response("bad", { status: 400 })) as never });
    const err = await revoke("secret-refresh").catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("400");
    expect((err as Error).message).not.toContain("secret-refresh");
  });

  it("times out a hanging request", async () => {
    const { pem } = await keypair();
    const hang = ((_u: string, init: RequestInit) =>
      new Promise((_r, rej) => init.signal!.addEventListener("abort", () => rej(new Error("aborted"))))) as never;
    const revoke = createAppleRevoker({ ...cfg, privateKeyPem: pem, fetch: hang, timeoutMs: 20 });
    await expect(revoke("t")).rejects.toThrow();
  });
});
