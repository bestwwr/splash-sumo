/** The room this visit is in, so Home can offer the way back after a page reload. Only its code; the browser forgets it with the tab. */
import { normalizeRoomCode } from "@splash-sumo/shared";

export const VISIT_ROOM_KEY = "splashsumo.room";

export function visitRoom(): string | null {
  try {
    return normalizeRoomCode(sessionStorage.getItem(VISIT_ROOM_KEY) ?? "");
  } catch {
    return null;
  }
}

export function setVisitRoom(code: string | null): void {
  try {
    if (code) sessionStorage.setItem(VISIT_ROOM_KEY, code);
    else sessionStorage.removeItem(VISIT_ROOM_KEY);
  } catch {
    /* storage blocked: no way back after a reload, everything else works */
  }
}
