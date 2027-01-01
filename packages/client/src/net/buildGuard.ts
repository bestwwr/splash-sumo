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

/** Fighters on trial are not in the game yet: the test build may contain their files, and no other build may. */
export function assertOnlyReleased(env: Record<string, string | undefined>, files: string[]): void {
  const found = files.find((file) => /(^|\/)src\/trial\//.test(file));
  if (found && env.VITE_APP_ENV !== "staging") {
    throw new Error(`A fighter on trial is not in the game yet, but this build contains ${found}. Only the test build (VITE_APP_ENV=staging) may.`);
  }
}
