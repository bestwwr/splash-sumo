import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EliminationCause } from "@splash-sumo/shared";
import type { PayloadEvent } from "@splash-sumo/shared/src/payload";
import { createBuzz } from "../src/payload/buzz";
import { YOU } from "../src/payload/solo";

const BUMP = 25;
const FALL = [60, 40, 90];

const hit = (attackerId: string, victimId: string): PayloadEvent => ({ type: "hit", attackerId, victimId, strength: 3 });
const fall = (playerId: string): PayloadEvent => ({ type: "eliminated", playerId, cause: EliminationCause.SHOVE, byId: null });

describe("the buzz of the phone in the payload mode", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["performance"] }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** What happens after what time (ms), and the buzzes that one feels then. */
  function buzzesOf(...ticks: [ms: number, ...PayloadEvent[]][]): unknown[] {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    const buzz = createBuzz();
    for (const [ms, ...events] of ticks) {
      vi.advanceTimersByTime(ms);
      buzz(events);
    }
    return vibrate.mock.calls.flat(1);
  }

  it("is short when the player shoves a rival or gets shoved, and does not come again at once", () => {
    expect(buzzesOf([0, hit(YOU, "bot1")])).toEqual([BUMP]);
    expect(buzzesOf([0, hit("bot1", YOU)])).toEqual([BUMP]);
    expect(buzzesOf([0, hit(YOU, "bot1"), hit(YOU, "bot3")], [499, hit(YOU, "bot1")])).toEqual([BUMP]);
    expect(buzzesOf([0, hit(YOU, "bot1")], [500, hit(YOU, "bot1")])).toEqual([BUMP, BUMP]);
  });

  it("is long when the player falls, also right after a shove", () => {
    expect(buzzesOf([0, hit("bot1", YOU)], [100, fall(YOU)])).toEqual([BUMP, FALL]);
  });

  it("is only for what happens to the player", () => {
    expect(buzzesOf([0, hit("bot1", "bot2"), fall("bot2"), { type: "returned", playerId: YOU }])).toEqual([]);
  });

  it("is not needed: many phones and computers have none", () => {
    vi.stubGlobal("navigator", {});
    expect(() => createBuzz()([hit(YOU, "bot1"), fall(YOU)])).not.toThrow();
  });
});
