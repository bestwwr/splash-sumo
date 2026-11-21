export interface SupabaseAdmin {
  rpc<T>(fn: string, args: object): Promise<T>;
  deleteUser(id: string): Promise<void>;
}

export function createSupabaseAdmin(opts: {
  url: string;
  serviceKey: string;
  fetch?: typeof fetch;
}): SupabaseAdmin {
  const base = opts.url.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;
  const auth = { apikey: opts.serviceKey, Authorization: `Bearer ${opts.serviceKey}` };

  return {
    async rpc<T>(fn: string, args: object): Promise<T> {
      const res = await doFetch(`${base}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify(args),
      });
      if (!res.ok) throw new Error(`Supabase rpc ${fn} failed: ${res.status}`);
      const text = await res.text();
      return (text ? JSON.parse(text) : null) as T;
    },
    async deleteUser(id: string): Promise<void> {
      const res = await doFetch(`${base}/auth/v1/admin/users/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: auth,
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`Supabase deleteUser failed: ${res.status}`);
      }
    },
  };
}
