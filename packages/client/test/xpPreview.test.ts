// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { computeMatchXp } from "@splash-sumo/shared";
import type { Progress } from "../src/account/progress";
import type { Account } from "../src/account/session";
import { cachedProgress, primeXpCache, settleOnlineXp } from "../src/game/xpPreview";
import type { XpPanelInput } from "../src/ui/xpPanel";

const xp = (): XpPanelInput => ({
  state: "preview",
  breakdown: computeMatchXp({ mode: "online", difficulty: "medium", humans: 2, place: 1, draw: false, shovesDealt: 0, connectedAtEnd: true, firstWinAvailable: false }),
  goalXp: 0,
  goalsCompleted: [],
  before: null,
  fighter: "elephant",
  draw: false,
  mode: "online",
  difficulty: "medium",
});
const prog = (total: number, f = 0): Progress => ({ totalXp: total, fighters: { elephant: { totalXp: f, matches: 1 } } });

describe("settleOnlineXp", () => {
  it("known start: real gain becomes headline via goal remainder, bars from was", () => {
    const x = xp(); // total 75
    const r = settleOnlineXp(x, prog(100, 100), prog(215, 175));
    expect(r.state).toBe("saved");
    expect(r.goalXp).toBe(40); // 115 gained - 75 match
    expect(r.before).toEqual({ playerXp: 100, fighterXp: 100 });
  });
  it("unknown start: bars appear, reconstructed from the new totals", () => {
    const r = settleOnlineXp(xp(), null, prog(215, 175));
    expect(r.state).toBe("saved");
    expect(r.before).toEqual({ playerXp: 140, fighterXp: 100 });
  });
  it("unchanged or failed fetch keeps the preview and says saving", () => {
    expect(settleOnlineXp(xp(), prog(100), prog(100)).state).toBe("saving");
    const r = settleOnlineXp(xp(), prog(100), null);
    expect(r.state).toBe("saving");
    expect(r.goalXp).toBe(0);
  });
});

describe("per-account cache", () => {
  const acct = (uid: string, total: number) => {
    const a = {
      uid,
      state: () => ({ status: "ready", userId: a.uid, kind: "guest" }),
      port: () => ({
        select: async (t: string) => (t === "player_progress" ? [{ total_xp: total }] : []),
        rpc: async () => ({ date: "d", firstWinAvailable: true, goals: [] }),
      }),
    };
    return a as unknown as Account & { uid: string };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("is not reused by a different userId", async () => {
    const a = acct("u1", 50);
    primeXpCache(a);
    await tick();
    expect(cachedProgress("u1")?.totalXp).toBe(50);
    expect(cachedProgress("u2")).toBeNull();
  });

  it("drops a fetch that resolves after the account changed", async () => {
    const a = acct("u3", 70);
    primeXpCache(a);
    a.uid = "u4";
    await tick();
    expect(cachedProgress("u3")).toBeNull();
    expect(cachedProgress("u4")).toBeNull();
  });
});
