export function accountConfig(
  env: { VITE_SUPABASE_URL?: string; VITE_SUPABASE_ANON_KEY?: string; VITE_APPLE_LOGIN?: string } = import.meta.env,
): { url: string; anonKey: string; appleLogin: boolean } | null {
  const url = env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, "");
  const anonKey = env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;
  return { url, anonKey, appleLogin: env.VITE_APPLE_LOGIN === "true" };
}
