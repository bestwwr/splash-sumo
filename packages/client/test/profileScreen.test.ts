// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, AccountState } from "../src/account/session";
import { createProfileScreen, type ProfileDeps } from "../src/ui/screens/profile";
import { loadProfile } from "../src/meta/profile";
import type { Progress } from "../src/account/progress";
import type { PlayerStats, HistoryRow } from "../src/account/stats";

const NOW = new Date(2026, 5, 15, 12).getTime();
const AGE = "splashsumo.ageGate";
const GUEST_NOTE = "You're playing as a guest. Your progress lives on this device. Log in to keep it if you change or reset your phone.";
const UNDER13 = "You'll need a parent to help you log in. You can keep playing as a guest!";
const OFFLINE = "Can't reach the server right now. Your games still work.";

function memStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

const stats: PlayerStats = {
  user_id: "u", matches: 42, wins: 11, solo_matches: 30, solo_wins: 8, online_matches: 12, online_wins: 3,
  wins_easy: 1, wins_medium: 2, wins_hard: 5, by_fighter: { elephant: { m: 10, w: 8 }, turtle: { m: 5, w: 1 } },
  shoves_dealt: 57, times_shoved: 20, best_place: 1, current_streak: 1, best_streak: 4, updated_at: "",
};
const row: HistoryRow = {
  id: "1", user_id: "u", played_at: new Date(NOW - 1000).toISOString(), mode: "solo", difficulty: "hard", fighter: "turtle",
  place: 1, players: 4, cause: "lava", shoves_dealt: 2, duration_ms: 1000,
};

function make(opts: { state?: AccountState; apple?: boolean; storage?: ReturnType<typeof memStorage> | null; stats?: PlayerStats | null; history?: HistoryRow[]; progress?: Progress | null } = {}) {
  let state: AccountState = opts.state ?? { status: "ready", userId: "g1", kind: "guest" };
  const listeners = new Set<(s: AccountState) => void>();
  const account = {
    state: () => state,
    onChange: (cb: (s: AccountState) => void) => (listeners.add(cb), () => void listeners.delete(cb)),
  } as unknown as Account;
  const deps = {
    account,
    storage: opts.storage === undefined ? memStorage() : opts.storage,
    appleLogin: opts.apple ?? true,
    getProfile: () => ({ ...loadProfile(null, () => "Rando42"), nickname: "Ben" }),
    loadStats: vi.fn(async () => (opts.stats === undefined ? null : opts.stats)),
    loadHistory: vi.fn(async () => opts.history ?? []),
    loadProgress: vi.fn(async () => opts.progress ?? null),
    startLogin: vi.fn(async () => {}),
    logOut: vi.fn(async () => {}),
    deleteAccount: vi.fn(async () => true),
    reauthForDelete: vi.fn(async () => false),
    onBack: vi.fn(),
    now: () => NOW,
  } satisfies ProfileDeps;
  const root = document.createElement("div");
  document.body.appendChild(root);
  const screen = createProfileScreen(root, deps);
  return {
    root, deps, screen,
    setState(s: AccountState) { state = s; listeners.forEach((l) => l(s)); },
    act: (name: string) => root.querySelector<HTMLButtonElement>(`[data-act="${name}"]`),
    text: () => root.textContent ?? "",
    year: () => root.querySelector<HTMLSelectElement>(".pf-year")!,
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const pick = (sel: HTMLSelectElement, v: string) => { sel.value = v; sel.dispatchEvent(new Event("change", { bubbles: true })); };

describe("profile screen", () => {
  beforeEach(() => { document.body.innerHTML = ""; });

  it("shows player level, xp bar and per-fighter level chips when progress is known", async () => {
    const progress: Progress = { totalXp: 450, fighters: { elephant: { totalXp: 100, matches: 10 } } };
    const t = make({ stats, progress });
    t.screen.show();
    await flush();
    expect(t.root.querySelector(".pf-lv")!.textContent).toBe("Lv 4");
    expect(t.text()).toContain("Player XP");
    expect(t.text()).toContain("0 / 250 to Lv 5");
    expect(t.text()).toContain("Magma Tank · Lv 2 · 8 wins");
  });

  it("player level is uncapped past 30", async () => {
    const t = make({ stats, progress: { totalXp: 30_000, fighters: {} } });
    t.screen.show();
    await flush();
    const lv = Number(t.root.querySelector(".pf-lv")!.textContent!.replace("Lv ", ""));
    expect(lv).toBeGreaterThan(30);
    expect(t.text()).not.toContain("Max");
  });

  it("hides levels when progress is unavailable", async () => {
    const t = make({ stats, progress: null });
    t.screen.show();
    await flush();
    expect(t.root.querySelector(".pf-lv")).toBeNull();
    expect(t.text()).not.toContain("Player XP");
    expect(t.text()).not.toContain("Lv ");
  });

  it("guest sees the guest note, nickname and both login buttons; Apple hidden when off", async () => {
    const t = make({ stats });
    t.screen.show();
    await flush();
    expect(t.text()).toContain(GUEST_NOTE);
    expect(t.text()).toContain("Guest player");
    expect(t.text()).toContain("Ben");
    expect(t.act("google")!.textContent).toBe("Continue with Google");
    expect(t.act("apple")!.textContent).toBe("Continue with Apple");
    expect(t.act("logout")).toBeNull();
    const off = make({ apple: false });
    off.screen.show();
    expect(off.act("apple")).toBeNull();
    expect(off.act("google")).not.toBeNull();
  });

  it("shows stats, per-fighter wins and recent matches; or 'No matches yet'", async () => {
    const t = make({ stats, history: [row] });
    t.screen.show();
    await flush();
    expect(t.text()).toContain("42");
    expect(t.text()).toContain("Matches");
    expect(t.text()).toContain("Magma Tank 8");
    expect(t.text()).toContain("1st");
    expect(t.text()).toContain("Hard");
    const empty = make({ stats: null });
    empty.screen.show();
    await flush();
    expect(empty.text()).toContain("No matches yet");
  });

  it("unknown age: Continue with Google opens the year step; Continue stays disabled until a year is picked", () => {
    const t = make();
    t.screen.show();
    t.act("google")!.click();
    expect(t.text()).toContain("What year were you born?");
    expect(t.deps.startLogin).not.toHaveBeenCalled();
    const sel = t.year();
    expect(sel.options[0]!.value).toBe("");
    expect(sel.options[1]!.value).toBe("2026");
    expect(sel.options[sel.options.length - 1]!.value).toBe("1926");
    expect(sel.value).toBe("");
    expect(t.act("age-continue")!.disabled).toBe(true);
    pick(sel, "1990");
    expect(t.act("age-continue")!.disabled).toBe(false);
  });

  it("born 1990 passes the check and starts Google login", async () => {
    const t = make();
    t.screen.show();
    t.act("google")!.click();
    pick(t.year(), "1990");
    t.act("age-continue")!.click();
    await flush();
    expect(t.deps.startLogin).toHaveBeenCalledWith("google");
  });

  it("a double tap on Continue starts login once; Continue and Back are disabled while it starts", async () => {
    const t = make();
    let release!: () => void;
    t.deps.startLogin.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    t.screen.show();
    t.act("google")!.click();
    pick(t.year(), "1990");
    t.act("age-continue")!.click();
    expect(t.act("age-continue")?.disabled ?? true).toBe(true);
    expect(t.act("age-back")?.disabled ?? true).toBe(true);
    t.act("age-continue")?.click();
    expect(t.deps.startLogin).toHaveBeenCalledTimes(1);
    expect(JSON.parse(t.deps.storage!.map.get(AGE)!)).toEqual({ s: "passed" });
    release();
    await flush();
    expect(t.deps.startLogin).toHaveBeenCalledTimes(1);
  });

  it("born 2014 shows the under-13 copy and never calls startLogin", async () => {
    const t = make();
    t.screen.show();
    t.act("apple")!.click();
    pick(t.year(), "2014");
    t.act("age-continue")!.click();
    await flush();
    expect(t.text()).toContain(UNDER13);
    expect(t.deps.startLogin).not.toHaveBeenCalled();
  });

  it("a blocked device shows the under-13 copy immediately; a passed one logs in at once", async () => {
    const blocked = make({ storage: memStorage({ [AGE]: JSON.stringify({ s: "blocked", until: NOW + 1e9 }) }) });
    blocked.screen.show();
    blocked.act("google")!.click();
    expect(blocked.text()).toContain(UNDER13);
    expect(blocked.deps.startLogin).not.toHaveBeenCalled();
    const ok = make({ storage: memStorage({ [AGE]: '{"s":"passed"}' }) });
    ok.screen.show();
    ok.act("apple")!.click();
    await flush();
    expect(ok.deps.startLogin).toHaveBeenCalledWith("apple");
  });

  it("login errors never escape: AGE_GATE shows the age step, others say the server is unreachable", async () => {
    const ok = make({ storage: memStorage({ [AGE]: '{"s":"passed"}' }) });
    ok.deps.startLogin.mockRejectedValueOnce(new Error("AGE_GATE"));
    ok.screen.show();
    ok.act("google")!.click();
    await flush();
    expect(ok.text()).toContain("What year were you born?");

    const nr = make({ storage: memStorage({ [AGE]: '{"s":"passed"}' }) });
    nr.deps.startLogin.mockRejectedValueOnce(new Error("NOT_READY"));
    nr.screen.show();
    nr.act("google")!.click();
    await flush();
    expect(nr.text()).toContain(OFFLINE);
    expect(nr.act("google")!.disabled).toBe(false);
  });

  it("offline and off disable the login buttons and say so", () => {
    for (const status of ["offline", "off"] as const) {
      const t = make({ state: { status, userId: null, kind: null } });
      t.screen.show();
      expect(t.text()).toContain(OFFLINE);
      expect(t.act("google")!.disabled).toBe(true);
      expect(t.act("apple")!.disabled).toBe(true);
    }
  });

  it("signed-in players see the provider and Log out; log out calls deps and shows a fresh guest", async () => {
    const t = make({ state: { status: "ready", userId: "u1", kind: "google" }, stats });
    t.screen.show();
    expect(t.text()).toContain("Signed in with Google");
    expect(t.text()).not.toContain(GUEST_NOTE);
    expect(t.act("google")).toBeNull();
    t.deps.logOut.mockImplementation(async () => t.setState({ status: "ready", userId: "g2", kind: "guest" }));
    t.act("logout")!.click();
    await flush();
    expect(t.deps.logOut).toHaveBeenCalledTimes(1);
    expect(t.text()).toContain(GUEST_NOTE);
    expect(t.text()).toContain("Logged out. A new guest started on this device.");
  });

  it("log out where the new guest couldn't start (offline): says logged out and that the server is unreachable", async () => {
    const t = make({ state: { status: "ready", userId: "u1", kind: "google" }, stats });
    t.screen.show();
    t.deps.logOut.mockImplementation(async () => t.setState({ status: "offline", userId: null, kind: null }));
    t.act("logout")!.click();
    await flush();
    expect(t.text()).toContain("Logged out. Can't reach the server right now. Your games still work.");
    expect(t.text()).not.toContain("A new guest started");
  });

  it("log out that left the old account signed in (logOut rejects): couldn't log out", async () => {
    const t = make({ state: { status: "ready", userId: "u1", kind: "google" }, stats });
    t.screen.show();
    t.deps.logOut.mockRejectedValue(new Error("STILL_SIGNED_IN"));
    t.act("logout")!.click();
    await flush();
    expect(t.text()).toContain("Couldn't log out. Please try again.");
    expect(t.text()).toContain("Signed in with Google");
  });

  it("Apple signed-in label", () => {
    const t = make({ state: { status: "ready", userId: "u1", kind: "apple" } });
    t.screen.show();
    expect(t.text()).toContain("Signed in with Apple");
  });

  it("delete needs a confirm step with the exact copy and calls deleteAccount once", async () => {
    const t = make();
    t.screen.show();
    t.act("delete")!.click();
    expect(t.deps.deleteAccount).not.toHaveBeenCalled();
    expect(t.text()).toContain("This permanently deletes your profile, items and stats. This can't be undone.");
    expect(t.act("delete-confirm")!.textContent).toBe("Delete forever");
    t.act("delete-confirm")!.click();
    t.act("delete-confirm")?.click();
    await flush();
    expect(t.deps.deleteAccount).toHaveBeenCalledTimes(1);
    expect(t.text()).toContain("Your account was deleted.");
  });

  it("an Apple user's Delete re-signs in with Apple instead of deleting directly", async () => {
    const t = make({ state: { status: "ready", userId: "a1", kind: "apple" } });
    t.deps.reauthForDelete.mockResolvedValueOnce(true);
    t.screen.show();
    t.act("delete")!.click();
    t.act("delete-confirm")!.click();
    await flush();
    expect(t.deps.reauthForDelete).toHaveBeenCalledTimes(1);
    expect(t.deps.deleteAccount).not.toHaveBeenCalled();
  });

  it("a user without an Apple identity (re-auth not applicable) deletes directly", async () => {
    const t = make({ state: { status: "ready", userId: "g1", kind: "google" } });
    t.screen.show();
    t.act("delete")!.click();
    t.act("delete-confirm")!.click();
    await flush();
    expect(t.deps.reauthForDelete).toHaveBeenCalledTimes(1);
    expect(t.deps.deleteAccount).toHaveBeenCalledTimes(1);
  });

  it("deletion-cancelled outcome shows its own line", () => {
    const t = make();
    t.screen.show("deleteCancelled");
    expect(t.text()).toContain("Deletion cancelled.");
    expect(t.text()).not.toContain("Login cancelled.");
  });

  it("if the Apple re-auth cannot start, shows the retry message", async () => {
    const t = make({ state: { status: "ready", userId: "a1", kind: "apple" } });
    t.deps.reauthForDelete.mockRejectedValueOnce(new Error("net"));
    t.screen.show();
    t.act("delete")!.click();
    t.act("delete-confirm")!.click();
    await flush();
    expect(t.text()).toContain("Couldn't delete your account. Please try again.");
  });

  it("cancel backs out of the delete confirm; a failed delete shows the retry message", async () => {
    const t = make();
    t.screen.show();
    t.act("delete")!.click();
    t.act("delete-cancel")!.click();
    expect(t.act("delete-confirm")).toBeNull();
    expect(t.deps.deleteAccount).not.toHaveBeenCalled();
    t.deps.deleteAccount.mockResolvedValueOnce(false);
    t.act("delete")!.click();
    t.act("delete-confirm")!.click();
    await flush();
    expect(t.text()).toContain("Couldn't delete your account. Please try again.");
  });

  it("login outcome messages", () => {
    const t = make();
    t.screen.show("cancelled");
    expect(t.text()).toContain("Login cancelled.");
    t.screen.show("merged");
    expect(t.text()).toContain("Your progress was added to your account.");
    t.screen.show("failed");
    expect(t.text()).toContain("Couldn't finish logging in. We'll try again next time.");
    t.screen.show("mergeRejected");
    expect(t.text()).toContain("Couldn't add your guest progress to this account.");
    expect(t.text()).not.toContain("try again next time");
    t.screen.show("none");
    expect(t.text()).not.toContain("Login cancelled.");
  });

  it("links to the privacy page with a relative URL; Back calls onBack; hide hides", () => {
    const t = make();
    t.screen.show();
    expect(t.root.querySelector<HTMLAnchorElement>("a.pf-privacy")!.getAttribute("href")).toBe("privacy.html");
    t.act("back")!.click();
    expect(t.deps.onBack).toHaveBeenCalled();
    t.screen.hide();
    expect(t.root.querySelector(".pf-screen")!.classList.contains("hidden")).toBe(true);
  });

  it("an account that becomes ready while open refreshes stats", async () => {
    const t = make({ state: { status: "connecting", userId: null, kind: null }, stats });
    t.screen.show();
    expect(t.act("google")!.disabled).toBe(true);
    t.setState({ status: "ready", userId: "g1", kind: "guest" });
    await flush();
    expect(t.act("google")!.disabled).toBe(false);
    expect(t.text()).toContain("42");
  });
});
