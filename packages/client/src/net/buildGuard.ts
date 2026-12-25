/** Build-time check (used by vite.config.ts): a prod build without a server URL would ship a dead Online button. */
export function assertProdServerUrl(env: Record<string, string | undefined>): void {
  if (env.VITE_APP_ENV === "prod" && !env.VITE_SERVER_URL?.trim()) {
    throw new Error(
      'Prod build requires VITE_SERVER_URL (VITE_APP_ENV=prod but it is empty/unset). Set the repository variable SERVER_URL to the deployed Worker URL, or use "self".',
    );
  }
}

/** Everything in the client build is public: only PostHog's public project key may go in, never a personal or secret one. */
export function assertPublicPosthogKey(env: Record<string, string | undefined>): void {
  if (/^ph[xs]_/.test(env.VITE_POSTHOG_KEY?.trim() ?? "")) {
    throw new Error("VITE_POSTHOG_KEY is a private PostHog key. Use the project key (starts with phc_) and revoke the private one if it was shared.");
  }
}

/** The payload mode is not in the game yet: the test build may contain its files, and no other build may. */
export function assertNoPayload(env: Record<string, string | undefined>, files: string[]): void {
  const found = files.find((file) => file.includes("/src/payload/"));
  if (found && env.VITE_APP_ENV !== "staging") {
    throw new Error(`The payload mode is not in the game yet, but this build contains ${found}. Only the test build (VITE_APP_ENV=staging) may.`);
  }
}
