import { describe, expect, it } from "vitest";
import { ageGateStatus, submitBirthYear } from "../src/account/ageGate";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 5, 15, 12).getTime(); // mid-2026, local time

function memStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), map: m };
}

describe("age gate", () => {
  it("nothing stored -> unknown", () => {
    expect(ageGateStatus(memStorage(), NOW)).toBe("unknown");
    expect(ageGateStatus(null, NOW)).toBe("unknown");
  });

  it("2000 passes and is remembered without the year", () => {
    const s = memStorage();
    expect(submitBirthYear(s, 2000, NOW)).toBe("passed");
    expect(ageGateStatus(s, NOW)).toBe("passed");
    expect(s.map.get("splashsumo.ageGate")).toBe('{"s":"passed"}');
    expect([...s.map.values()].join()).not.toContain("2000");
  });

  it("2014 blocks in 2026", () => {
    const s = memStorage();
    expect(submitBirthYear(s, 2014, NOW)).toBe("blocked");
    expect(ageGateStatus(s, NOW)).toBe("blocked");
    expect(JSON.parse(s.map.get("splashsumo.ageGate")!)).toEqual({ s: "blocked", until: NOW + 30 * DAY });
  });

  it("2013 blocks (conservative: may still be 12)", () => {
    expect(submitBirthYear(memStorage(), 2013, NOW)).toBe("blocked");
  });

  it("2012 passes in 2026", () => {
    expect(submitBirthYear(memStorage(), 2012, NOW)).toBe("passed");
  });

  it("blocked expires after 30 days", () => {
    const s = memStorage();
    submitBirthYear(s, 2014, NOW);
    expect(ageGateStatus(s, NOW + 30 * DAY - 1)).toBe("blocked");
    expect(ageGateStatus(s, NOW + 30 * DAY)).toBe("unknown");
  });

  it("garbage storage -> unknown", () => {
    for (const v of ["nope", "{}", '{"s":"blocked"}', '{"s":"maybe"}', "null", "[]"]) {
      expect(ageGateStatus(memStorage({ "splashsumo.ageGate": v }), NOW)).toBe("unknown");
    }
  });

  it("out-of-range or non-integer years block defensively", () => {
    for (const y of [2027, 1905, 1999.5, Number.NaN]) {
      expect(submitBirthYear(memStorage(), y, NOW)).toBe("blocked");
    }
    expect(submitBirthYear(memStorage(), 1906, NOW)).toBe("passed");
  });

  it("storage that throws still answers", () => {
    const bad = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(ageGateStatus(bad, NOW)).toBe("unknown");
    expect(submitBirthYear(bad, 2000, NOW)).toBe("passed");
  });
});
