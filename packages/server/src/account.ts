/** Account endpoints: merge a guest's progress into a logged-in account, and delete an account. */
import type { VerifiedUser } from "./auth/jwt";
import type { SupabaseAdmin } from "./supabaseAdmin";

export interface AccountDeps {
  verify: (token: string) => Promise<VerifiedUser | null>;
  admin: SupabaseAdmin;
  /** Revokes the Sign in with Apple grant on account deletion (optional until Apple login ships). */
  revokeApple?: (refreshToken: string) => Promise<void>;
  /** Keeps the Worker alive for background work after the response (ctx.waitUntil). */
  waitUntil?: (p: Promise<unknown>) => void;
}

/** Tokens are at most 4096 chars, so anything near this is not a legitimate request. */
const MAX_BODY_BYTES = 16 * 1024;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function bearer(req: Request): string | null {
  const m = /^bearer\s+(\S+)$/i.exec(req.headers.get("Authorization")?.trim() ?? "");
  return m ? m[1]! : null;
}

type Body = { ok: true; value: Record<string, unknown> } | { ok: false; res: Response };

/** Reads an optional JSON object body. Empty body is `{}`; malformed is 400; oversized is 413. */
async function readBody(req: Request): Promise<Body> {
  const declared = Number(req.headers.get("Content-Length") ?? "0");
  if (declared > MAX_BODY_BYTES) return { ok: false, res: json({ error: "TOO_LARGE" }, 413) };
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, res: json({ error: "TOO_LARGE" }, 413) };
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    const v: unknown = JSON.parse(text);
    if (typeof v === "object" && v !== null && !Array.isArray(v)) return { ok: true, value: v as Record<string, unknown> };
  } catch {
    // fall through
  }
  return { ok: false, res: json({ error: "BAD_REQUEST" }, 400) };
}

function reason(e: unknown): string {
  return e instanceof Error ? e.message : "error";
}

export async function handleMerge(req: Request, deps: AccountDeps): Promise<Response> {
  const targetToken = bearer(req);
  if (targetToken === null) return json({ error: "UNAUTHORIZED" }, 401);
  const body = await readBody(req);
  if (!body.ok) return body.res;
  const guestToken = body.value.guestAccessToken;
  if (typeof guestToken !== "string" || guestToken === "") return json({ error: "BAD_REQUEST" }, 400);

  const [target, guest] = await Promise.all([deps.verify(targetToken), deps.verify(guestToken)]);
  if (!target || !guest) return json({ error: "UNAUTHORIZED" }, 401);
  if (!guest.isAnonymous) return json({ error: "NOT_A_GUEST" }, 400);
  if (guest.userId === target.userId) return json({ error: "SAME_USER" }, 400);
  if (target.isAnonymous) return json({ error: "TARGET_IS_GUEST" }, 400);

  let result: unknown;
  try {
    result = await deps.admin.rpc("merge_guest_into", { p_guest: guest.userId, p_target: target.userId });
  } catch (e) {
    console.warn("merge_guest_into failed:", reason(e));
    return json({ error: "MERGE_FAILED" }, 502);
  }
  // The data is already merged (merged_users makes a retry safe), so a failed cleanup is not an error.
  try {
    await deps.admin.deleteUser(guest.userId);
  } catch (e) {
    console.warn("guest cleanup failed after merge:", reason(e));
  }
  return json({ result: result === "already" ? "already" : "merged" });
}

export async function handleDelete(req: Request, deps: AccountDeps): Promise<Response> {
  const token = bearer(req);
  if (token === null) return json({ error: "UNAUTHORIZED" }, 401);
  const body = await readBody(req);
  if (!body.ok) return body.res;
  const user = await deps.verify(token);
  if (!user) return json({ error: "UNAUTHORIZED" }, 401);

  try {
    await deps.admin.deleteUser(user.userId);
  } catch (e) {
    console.warn("deleteUser failed:", reason(e));
    return json({ error: "DELETE_FAILED" }, 502);
  }
  // Revoke only after the account is gone, in the background: a slow Apple must never fail or stall the delete.
  const apple = body.value.appleRefreshToken;
  if (typeof apple === "string" && apple !== "" && deps.revokeApple) {
    const revoked = deps.revokeApple(apple).catch((e) => console.warn("apple revoke failed:", reason(e)));
    deps.waitUntil?.(revoked);
  }
  return json({ ok: true });
}
