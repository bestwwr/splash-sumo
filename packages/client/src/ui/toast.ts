/** Brief message at the top of the screen. Returns how to take it away; with 0 ms it stays until then. */
export function toast(root: HTMLElement, text: string, ms = 2600): () => void {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  root.appendChild(el);
  const remove = () => el.remove();
  if (ms > 0) window.setTimeout(remove, ms);
  return remove;
}

/** Fixed TEST badge on staging builds. */
export function mountEnvBadge(root: HTMLElement, env: string | undefined = import.meta.env.VITE_APP_ENV): void {
  if (env !== "staging") return;
  const el = document.createElement("div");
  el.className = "env-badge";
  el.textContent = "TEST";
  root.appendChild(el);
}
