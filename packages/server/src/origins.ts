/** Which web pages may use this server: read its answers (CORS) and open room connections. */
const LIVE_SITE = "https://bestwwr.github.io";

/** Local development only: this computer and private network addresses (phones on the same Wi-Fi). */
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10(\.\d{1,3}){3}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})(:\d+)?$/;

/**
 * The request's Origin if it may use this server, else null. Allowed: the live site, a page served by this
 * very server (staging serves its own client), and local pages when LOCAL_ORIGINS is "on" (`pnpm dev` sets it).
 */
export function allowedOrigin(request: Request, localOrigins: string | undefined): string | null {
  const origin = request.headers.get("Origin");
  if (origin === null) return null;
  const allowed =
    origin === LIVE_SITE || origin === new URL(request.url).origin || (localOrigins === "on" && LOCAL_ORIGIN.test(origin));
  return allowed ? origin : null;
}
