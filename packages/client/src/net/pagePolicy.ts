/**
 * Build-time (vite.config.ts): writes the page's content security policy, a list of what the page may load and
 * talk to, into index.html. The dev server has none, because its live reload needs more.
 */
const POSTHOG = "https://eu.i.posthog.com"; // analytics, unless VITE_POSTHOG_HOST names another address

export async function pagePolicy(html: string, env: Record<string, string | undefined>): Promise<string> {
  const scripts = await Promise.all(inlineScripts(html).map(sha256));
  return [
    "default-src 'self'",
    ["script-src 'self'", ...scripts].join(" "),
    "style-src 'self' 'unsafe-inline'", // the loading screen's inline <style>
    "img-src 'self' data: blob:", // blob: textures unpacked from the 3D models
    [
      "connect-src 'self' data: blob:",
      ...serverSources(env.VITE_SERVER_URL?.trim()),
      ...origin(env.VITE_SUPABASE_URL),
      ...origin(env.VITE_POSTHOG_HOST?.trim() || POSTHOG),
    ].join(" "),
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** Same rule as serverUrl() in roomClient.ts: "self", an address, or port 8787 on the page's host. */
function serverSources(server: string | undefined): string[] {
  if (server === "self") return []; // 'self' covers its WebSockets too
  if (!server) return ["http://*:8787", "ws://*:8787"];
  const o = new URL(server).origin;
  return [o, o.replace(/^http/, "ws")];
}

function origin(url: string | undefined): string[] {
  return url?.trim() ? [new URL(url.trim()).origin] : [];
}

function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
}

async function sha256(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(hash)))}'`;
}

/** Puts the policy right after the charset, before anything it covers. */
export async function addPagePolicy(html: string, env: Record<string, string | undefined>): Promise<string> {
  const charset = /<meta charset="UTF-8" \/>/;
  if (!charset.test(html)) throw new Error("index.html: no charset tag to put the page policy after");
  const policy = await pagePolicy(html, env);
  return html.replace(charset, (tag) => `${tag}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
}
