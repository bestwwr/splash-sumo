/** Edge entry: HTTP room API + CORS, forwarding WebSocket upgrades to the per-room MatchRoom DO. */
import { PROTOCOL_VERSION, generateRoomCode, normalizeRoomCode } from "@splash-sumo/shared";
import type { MatchRoom } from "./matchRoom";
import { handleDelete, handleMerge, type AccountDeps } from "./account";
import { createAppleRevoker } from "./apple";
import { createJwtVerifier } from "./auth/jwt";
import { allowedOrigin } from "./origins";
import { overLimit } from "./requestLimits";
import { adminFromEnv, runKeepAlive } from "./stats";

export { MatchRoom } from "./matchRoom";

export interface Env {
  /** "on" only in local development (package.json `dev`): local pages may use the server too. */
  LOCAL_ORIGINS?: string;
  ROOMS: DurableObjectNamespace<MatchRoom>;
  /** Request limits per network address: creating rooms and account calls / room lookups and connections. */
  LIMIT_WRITES?: RateLimit;
  LIMIT_ROOMS?: RateLimit;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_KEY?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_SERVICES_ID?: string;
  APPLE_PRIVATE_KEY?: string;
  /** PostHog project key; unset = no analytics from the server. */
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
  /** "prod" or "staging" (wrangler.toml). */
  APP_ENV?: string;
}

const MAX_CLAIM_ATTEMPTS = 5;

function withCors(res: Response, allowed: string | null): Response {
  if (allowed === null || res.status === 101) return res;
  const out = new Response(res.body, res);
  out.headers.set("Access-Control-Allow-Origin", allowed);
  out.headers.append("Vary", "Origin");
  return out;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** Verifier is cached per isolate so its JWKS cache survives across requests. */
let cachedVerify: { url: string; verify: AccountDeps["verify"] } | undefined;

/** Apple revocation only when all four Apple secrets are set. */
function revokerFromEnv(env: Env): AccountDeps["revokeApple"] {
  if (!env.APPLE_TEAM_ID || !env.APPLE_KEY_ID || !env.APPLE_SERVICES_ID || !env.APPLE_PRIVATE_KEY) return undefined;
  return createAppleRevoker({
    teamId: env.APPLE_TEAM_ID,
    keyId: env.APPLE_KEY_ID,
    servicesId: env.APPLE_SERVICES_ID,
    privateKeyPem: env.APPLE_PRIVATE_KEY,
  });
}

function accountDeps(env: Env, ctx: ExecutionContext): AccountDeps | null {
  const admin = adminFromEnv(env);
  if (!admin) return null;
  const url = env.SUPABASE_URL!;
  if (cachedVerify?.url !== url) cachedVerify = { url, verify: createJwtVerifier({ supabaseUrl: url }) };
  return { admin, verify: cachedVerify.verify, revokeApple: revokerFromEnv(env), waitUntil: (p) => ctx.waitUntil(p) };
}

function randomCode(): string {
  const buf = new Uint32Array(1);
  return generateRoomCode(() => {
    crypto.getRandomValues(buf);
    return buf[0]! / 0x1_0000_0000;
  });
}

/** The room code in a URL segment, or null if it is not one (malformed percent codes included). */
function roomCodeFrom(segment: string): string | null {
  try {
    return normalizeRoomCode(decodeURIComponent(segment));
  } catch {
    return null;
  }
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/health" && request.method === "GET") return json({ ok: true });

  if (path === "/account/merge" || path === "/account/delete") {
    if (request.method !== "POST") return json({ error: "METHOD_NOT_ALLOWED" }, 405);
    const limited = await overLimit(request, env, "account");
    if (limited) return limited;
    const deps = accountDeps(env, ctx);
    if (!deps) return json({ error: "ACCOUNTS_OFF" }, 503);
    return path === "/account/merge" ? handleMerge(request, deps) : handleDelete(request, deps);
  }

  if (path === "/rooms" && request.method === "POST") {
    const limited = await overLimit(request, env, "create");
    if (limited) return limited;
    for (let i = 0; i < MAX_CLAIM_ATTEMPTS; i++) {
      const code = randomCode();
      const res = await env.ROOMS.getByName(code).fetch("http://room/claim", { method: "POST" });
      if (res.status === 200) return json({ code });
    }
    return json({ error: "NO_CODE_AVAILABLE" }, 503);
  }

  const m = /^\/rooms\/([^/]+)(\/ws)?$/.exec(path);
  if (m) {
    const code = roomCodeFrom(m[1]!);
    if (code === null) return json({ error: "NOT_FOUND" }, 404);
    const stub = env.ROOMS.getByName(code);
    if (m[2]) {
      // Browsers always send Origin with a WebSocket, and CORS does not cover it.
      if (allowedOrigin(request, env.LOCAL_ORIGINS) === null) return json({ error: "FORBIDDEN" }, 403);
      if (request.method !== "GET" || request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const limited = await overLimit(request, env, "ws");
      if (limited) return limited;
      const v = url.searchParams.get("v") ?? "";
      return stub.fetch(`http://room/ws?v=${encodeURIComponent(v)}&expected=${PROTOCOL_VERSION}`, request);
    }
    if (request.method === "GET") return (await overLimit(request, env, "look")) ?? stub.fetch("http://room/status");
  }

  return json({ error: "NOT_FOUND" }, 404);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const allowed = allowedOrigin(request, env.LOCAL_ORIGINS);
    if (request.method === "OPTIONS") {
      if (allowed === null) return new Response(null, { status: 204 });
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": allowed,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "600",
          Vary: "Origin",
        },
      });
    }
    return withCors(await route(request, env, ctx), allowed);
  },
  /** Daily cron (prod): keeps the Supabase project from pausing. */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runKeepAlive(env).catch((e) => console.warn("keepalive failed:", e instanceof Error ? e.message : "error")));
  },
} satisfies ExportedHandler<Env>;
