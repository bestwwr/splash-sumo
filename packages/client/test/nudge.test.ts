import { describe, expect, it, vi } from "vitest";
import { CONFIG } from "@splash-sumo/shared";
import type { AccountState } from "../src/account/session";
import { createNudge } from "../src/account/nudge";
import { onDeviceReset, resetDeviceProfile } from "../src/account/deviceReset";
import { createSoloQueue } from "../src/account/soloQueue";

function memStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

function make(state: AccountState = { status: "ready", userId: "g1", kind: "guest" }) {
  const storage = memStorage();
  const show = vi.fn();
  let st = state;
  const nudge = createNudge({ account: { state: () => st }, storage, showNudge: show });
  return { nudge, show, storage, set: (s: AccountState) => (st = s) };
}

describe("login nudge", () => {
  it("shows once, after the guest's 3rd counted match, with the exact copy", () => {
    const t = make();
    for (let i = 0; i < CONFIG.ACCOUNT_NUDGE_AFTER_MATCHES - 1; i++) {
      t.nudge.countGuestMatch();
      t.nudge.maybeShow();
    }
    expect(t.show).not.toHaveBeenCalled();
    t.nudge.countGuestMatch();
    t.nudge.maybeShow();
    expect(t.show).toHaveBeenCalledTimes(1);
    expect(t.show.mock.calls[0]![0]).toBe("Log in to keep your progress on other devices.");
    expect(t.storage.map.get("splashsumo.nudgeShown")).toBeTruthy();
    t.nudge.countGuestMatch();
    t.nudge.maybeShow();
    expect(t.show).toHaveBeenCalledTimes(1);
  });

  it("stays shown-once across page loads (the flag lives in storage)", () => {
    const t = make();
    for (let i = 0; i < 3; i++) t.nudge.countGuestMatch();
    t.nudge.maybeShow();
    const again = createNudge({ account: { state: () => ({ status: "ready", userId: "g1", kind: "guest" }) }, storage: t.storage, showNudge: t.show });
    again.countGuestMatch();
    again.maybeShow();
    expect(t.show).toHaveBeenCalledTimes(1);
  });

  it("never counts or shows for signed-in players", () => {
    const t = make({ status: "ready", userId: "u1", kind: "google" });
    for (let i = 0; i < 5; i++) t.nudge.countGuestMatch();
    t.nudge.maybeShow();
    expect(t.show).not.toHaveBeenCalled();
    expect(t.storage.map.has("splashsumo.guestMatches")).toBe(false);
  });

  it("never shows when accounts are off or offline", () => {
    for (const status of ["off", "offline"] as const) {
      const t = make({ status, userId: null, kind: null });
      t.storage.map.set("splashsumo.guestMatches", "9");
      t.nudge.maybeShow();
      expect(t.show).not.toHaveBeenCalled();
    }
  });

  it("survives unavailable storage without throwing", () => {
    const bad = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => {} };
    const show = vi.fn();
    const n = createNudge({ account: { state: () => ({ status: "ready", userId: "g", kind: "guest" }) }, storage: bad, showNudge: show });
    expect(() => { n.countGuestMatch(); n.maybeShow(); }).not.toThrow();
    expect(show).not.toHaveBeenCalled();
  });

  it("a reset (log out or delete) clears the count and the shown flag for the next guest", () => {
    const t = make();
    for (let i = 0; i < 3; i++) t.nudge.countGuestMatch();
    t.nudge.maybeShow();
    resetDeviceProfile(t.storage, () => {});
    expect(t.storage.map.has("splashsumo.guestMatches")).toBe(false);
    expect(t.storage.map.has("splashsumo.nudgeShown")).toBe(false);
  });

  it("a reset clears the queued solo results of the account that left", async () => {
    const t = make();
    const q = createSoloQueue({ userId: () => "u1", storage: t.storage as unknown as Storage, record: async () => null, onSaved: () => {} });
    await q.submit({
      matchKey: "k1", line: {} as never, fighter: "monkey", difficulty: "easy", localDate: "2026-11-30", userId: "u1",
    });
    expect(q.size()).toBe(1);
    const off = onDeviceReset(() => q.clear());
    resetDeviceProfile(t.storage, () => {});
    off();
    expect(q.size()).toBe(0);
    expect(t.storage.map.has("splashsumo.pendingSolo.v1")).toBe(false);
  });
});
