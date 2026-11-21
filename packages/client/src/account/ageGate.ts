/** 13+ check before any login. Only the outcome is kept on the device; the birth year is never stored or sent. */
import { CONFIG } from "@splash-sumo/shared";
import type { KeyValueStorage } from "../meta/profile";

const KEY = "splashsumo.ageGate";
const DAY_MS = 24 * 60 * 60 * 1000;

export type AgeGateStatus = "unknown" | "passed" | "blocked";

export function ageGateStatus(storage: KeyValueStorage | null, nowMs: number): AgeGateStatus {
  let v: unknown;
  try {
    v = JSON.parse(storage?.getItem(KEY) ?? "null");
  } catch {
    return "unknown";
  }
  if (!v || typeof v !== "object") return "unknown";
  const { s, until } = v as { s?: unknown; until?: unknown };
  if (s === "passed") return "passed";
  if (s === "blocked" && typeof until === "number" && nowMs < until) return "blocked";
  return "unknown";
}

/**
 * Year alone can't tell whether this year's birthday has passed, so the conservative rule is used:
 * currentYear − birthYear − 1 ≥ AGE_GATE_MIN_AGE. Out-of-range input blocks defensively.
 */
export function submitBirthYear(storage: KeyValueStorage | null, birthYear: number, nowMs: number): "passed" | "blocked" {
  const year = new Date(nowMs).getFullYear();
  const valid = Number.isInteger(birthYear) && birthYear >= year - 120 && birthYear <= year;
  const result = valid && year - birthYear - 1 >= CONFIG.AGE_GATE_MIN_AGE ? "passed" : "blocked";
  const value = result === "passed" ? { s: "passed" } : { s: "blocked", until: nowMs + CONFIG.AGE_GATE_RETRY_DAYS * DAY_MS };
  try {
    storage?.setItem(KEY, JSON.stringify(value));
  } catch {
    /* storage unavailable: the answer still applies to this attempt */
  }
  return result;
}
