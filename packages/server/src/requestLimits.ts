/**
 * Request limits per network address, counted by Cloudflare's rate limiting binding (wrangler.toml).
 * The address is only passed to that counter: we never store or log it. Friends often share one address,
 * so the limits are far above normal play. If the binding or address is missing, or the counter fails, requests pass.
 */
import type { Env } from "./worker";

/** Both limits use a 60 s window in wrangler.toml. */
const RETRY_AFTER_S = "60";

export type LimitedKind = "create" | "account" | "look" | "ws";

/** IPv4 as it is; IPv6 cut to its /64, the block one home or phone gets. */
export function clientKey(address: string): string {
  if (!address.includes(":")) return address;
  const [head = "", tail] = address.toLowerCase().split("::");
  const groups = head.split(":").filter(Boolean);
  if (tail !== undefined) {
    const last = tail.split(":").filter(Boolean);
    const missing = 8 - groups.length - last.length - (tail.includes(".") ? 1 : 0); // a dotted ending is two groups
    groups.push(...Array<string>(Math.max(0, missing)).fill("0"), ...last);
  }
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

/** A 429 response when this address is over the limit for `kind`, else null. */
export async function overLimit(request: Request, env: Env, kind: LimitedKind): Promise<Response | null> {
  const limiter = kind === "create" || kind === "account" ? env.LIMIT_WRITES : env.LIMIT_ROOMS;
  const address = request.headers.get("CF-Connecting-IP");
  if (!limiter || !address) return null;
  try {
    if ((await limiter.limit({ key: `${kind}:${clientKey(address)}` })).success) return null;
  } catch {
    return null;
  }
  return Response.json({ error: "TOO_MANY_REQUESTS" }, { status: 429, headers: { "Retry-After": RETRY_AFTER_S } });
}
