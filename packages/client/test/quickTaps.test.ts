// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, type ClientMsg } from "@splash-sumo/shared";
import { LocalSource } from "../src/game/localSource";
import { createControls, type Controls } from "../src/input/input";
import type { Profile } from "../src/meta/profile";
import { InputSender } from "../src/net/inputSender";
import { createSoloMatches, YOU } from "../src/payload/solo";

const FRAME_MS = 1000 / 60;
const SEED = 7;

let controls: Controls;
let root: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  controls?.destroy();
  controls = createControls((root = document.createElement("div")));
});

/** Down and up again, with no frame in between. */
const TAPS = {
  key() {
    for (const type of ["keydown", "keyup"]) window.dispatchEvent(new KeyboardEvent(type, { code: "Space" }));
  },
  touch() {
    for (const type of ["pointerdown", "pointerup"]) root.querySelector(".skill-btn")!.dispatchEvent(new PointerEvent(type, { bubbles: true }));
  },
};

/** Magma Tank against three bots, and in the payload mode. Both count how often the player used the skill. */
function modes() {
  const profile = { nickname: "Player", equippedFighter: "elephant", difficulty: "easy" } as unknown as Profile;
  const today = new LocalSource(profile, SEED);
  const payload = createSoloMatches(() => ({ nickname: "Player", character: "elephant" }), () => SEED);
  const uses = (events: { type: string; playerId?: string }[], id: string) => events.filter((e) => e.type === "skillUsed" && e.playerId === id).length;
  return {
    "against bots": (ms: number) => today.advance(ms, controls.read()).reduce((n, m) => n + uses(m.events, today.localId), 0),
    payload: (ms: number) => payload.advance(ms, controls.read()).reduce((n, m) => n + uses(m.events, YOU), 0),
  };
}
type Mode = keyof ReturnType<typeof modes>;

/** Plays this many frames and returns how often the skill was used. */
function frames(play: (ms: number) => number, count: number, ms = FRAME_MS): number {
  let uses = 0;
  for (let i = 0; i < count; i++) uses += play(ms);
  return uses;
}
const COUNTDOWN_FRAMES = Math.ceil(CONFIG.SOLO_COUNTDOWN_MS / FRAME_MS);

for (const [by, tap] of Object.entries(TAPS)) {
  describe(`a quick tap by ${by}`, () => {
    it("shows in one read, and no longer", () => {
      controls.read();
      tap();
      expect([controls.read().skill, controls.read().skill]).toEqual([true, false]);
    });

    for (const mode of ["against bots", "payload"] satisfies Mode[]) {
      // At 60 frames a second, every other frame is without a tick. On a slow phone, a frame has two ticks or three.
      it(`${mode}: uses the skill once, whichever frame it falls in`, () => {
        for (const extra of [0, 1]) {
          const play = modes()[mode];
          frames(play, COUNTDOWN_FRAMES + 5 + extra);
          tap();
          expect(frames(play, 30)).toBe(1);
        }
        const play = modes()[mode];
        frames(play, 40, 90);
        tap();
        expect(frames(play, 5, 90)).toBe(1);
      });

      // The payload mode is about to get a set-up in which everyone can try their skill, so this is only for today's game.
      it.skipIf(mode === "payload")(`${mode}: in the countdown it does nothing, also not later`, () => {
        const play = modes()[mode];
        frames(play, COUNTDOWN_FRAMES - 20);
        tap();
        expect(frames(play, 60)).toBe(0);
      });

      it(`${mode}: while the skill recharges it does nothing, also not later`, () => {
        const play = modes()[mode];
        frames(play, COUNTDOWN_FRAMES + 5);
        tap();
        frames(play, 60);
        tap();
        const wait = Math.ceil(CONFIG.SLAM_COOLDOWN_MS / FRAME_MS);
        expect(frames(play, wait)).toBe(0);
        tap();
        expect(frames(play, 60), "the next tap counts again").toBe(1);
      });
    }

    it("online: the press and the release are both sent", () => {
      let now = 0;
      const sent: ClientMsg[] = [];
      const sender = new InputSender((m) => sent.push(m), () => now);
      for (let i = 0; i < 30; i++, now += FRAME_MS) {
        if (i === 10) tap();
        sender.update(controls.read());
      }
      expect(sent.map((m) => m.t === "in" && m.skill)).toEqual([true, false]);
    });

    it("does not wait for the game to come back", () => {
      controls.read();
      tap();
      window.dispatchEvent(new Event("blur"));
      expect(controls.read().skill).toBe(false);
      tap();
      controls.setEnabled(false);
      controls.setEnabled(true);
      expect(controls.read().skill).toBe(false);
    });
  });
}
