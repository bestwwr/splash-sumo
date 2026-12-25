// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { Phase, TileState, createMatch, type CharacterId, type MatchState, type SimEvent } from "@splash-sumo/shared";
import { GUEST_MATCHES_KEY } from "../src/account/nudge";
import type { Progress } from "../src/account/progress";
import { SOLO_QUEUE_KEY } from "../src/account/soloQueue";
import { HELP_SHOWN_KEY, createFirstMatchHelp, floorProbe, helpSlots, helpText } from "../src/game/firstMatchHelp";
import type { ControlDevice } from "../src/input/input";
import type { KeyValueStorage } from "../src/meta/profile";

const MOVE = "Drag on the left to move";
const GOAL = "Shove rivals into the lava";

function mem(init: Record<string, string> = {}): KeyValueStorage & { m: Map<string, string> } {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) } as never;
}

function camera() {
  const c = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 100);
  c.position.set(0, 18, 0.01);
  c.lookAt(0, 0, 0);
  c.updateMatrixWorld();
  return c;
}

function setup(o: { storage?: KeyValueStorage | null; progress?: Progress | null; character?: CharacterId } = {}) {
  const root = document.createElement("div");
  const env = { banner: false, covered: false, device: "touch" as ControlDevice };
  const storage = o.storage === undefined ? mem() : o.storage;
  const help = createFirstMatchHelp({ root, storage, progress: () => o.progress ?? null, covered: () => env.covered });
  const begin = () => {
    const state: MatchState = {
      ...createMatch(1, [
        { id: "me", nickname: "A", character: o.character ?? "elephant", isBot: false },
        { id: "p2", nickname: "B", character: "monkey", isBot: true },
      ]),
      phase: Phase.PLAYING,
    };
    const run = help.start({ localId: "me", camera: camera(), hud: { bannerUp: () => env.banner }, controls: { device: () => env.device } });
    return { state, run };
  };
  const { state, run } = begin();
  const el = root.querySelector<HTMLElement>(".help-line")!;
  const text = () => (el.classList.contains("hidden") ? null : el.textContent);
  /** Runs the match for `ms` and tells what is on screen then. */
  const pass = (ms: number, f: { countingDown?: boolean; steering?: boolean } = {}) => {
    for (let t = 0; t < ms; t += 50) run!.frame({ dtMs: 50, state, countingDown: false, steering: false, ...f });
    return text();
  };
  return { env, storage, begin, state, run, text, pass, me: state.players[0]!, rival: state.players[1]! };
}

const used = (playerId: string) => ({ type: "skillUsed", playerId, skill: "slam" }) as SimEvent;
const out = (playerId: string, byId: string | null) => ({ type: "eliminated", playerId, byId, cause: "shove" }) as unknown as SimEvent;

describe("who sees first-match help", () => {
  it("a new player does, once: it counts as used from the first moment they can move", () => {
    const store = mem();
    const t = setup({ storage: store });
    t.pass(3000, { countingDown: true });
    expect([t.text(), store.m.has(HELP_SHOWN_KEY)]).toEqual([null, false]);
    expect(t.pass(50)).toBe(MOVE);
    expect(store.m.has(HELP_SHOWN_KEY)).toBe(true);
    expect(t.begin().run).toBeNull(); // rematch, or back into the match after a lost connection
    expect(setup({ storage: store }).run).toBeNull(); // reload
  });

  it.each([
    ["has seen it", { [HELP_SHOWN_KEY]: "1" }],
    ["finished a match as a guest before this existed", { [GUEST_MATCHES_KEY]: "2" }],
    ["has a result waiting to be saved", { [SOLO_QUEUE_KEY]: "[]" }],
  ])("not a player who %s", (_name, saved) => {
    expect(setup({ storage: mem(saved) }).run).toBeNull();
  });

  it("not a player whose account has played, on whatever device", () => {
    expect(setup({ progress: { totalXp: 40, fighters: {} } }).run).toBeNull();
    expect(setup({ progress: { totalXp: 0, fighters: { monkey: { totalXp: 0, matches: 1 } } } }).run).toBeNull();
    expect(setup({ progress: { totalXp: 0, fighters: {} } }).run).not.toBeNull();
  });

  it("without storage it still shows only once until the page closes", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } } as unknown as KeyValueStorage;
    for (const storage of [null, blocked]) {
      const t = setup({ storage });
      expect(t.pass(50)).toBe(MOVE);
      expect(t.begin().run).toBeNull();
    }
  });
});

describe("what first-match help reacts to", () => {
  it("steering ends the move line, the player's own skill the skill line, their own shove the goal line", () => {
    const t = setup();
    expect(t.pass(1000)).toBe(MOVE);
    expect(t.pass(50, { steering: true })).toBeNull();
    expect(t.pass(300)).toBe("Tap Ground Slam");
    t.run!.events([used("me")]);
    expect(t.pass(50)).toBeNull();
    expect(t.pass(300)).toBe(GOAL);
    t.run!.events([out("p2", "me")]);
    expect(t.pass(50)).toBeNull();
    expect(t.pass(26_000)).toBeNull();
  });

  it("nothing a rival does counts, and neither does being pushed around", () => {
    const t = setup();
    t.me.vx = 8;
    t.me.x += 1;
    expect(t.pass(1000)).toBe(MOVE);
    t.pass(50, { steering: true });
    t.pass(300);
    t.run!.events([used("p2"), out("p2", null), out("p2", "p2")]);
    expect(t.pass(50)).toBe("Tap Ground Slam");
    t.run!.events([used("me")]);
    expect(t.pass(400)).toBe(GOAL);
  });

  it("a skill used before its line came up is not explained", () => {
    const t = setup();
    t.pass(500);
    t.run!.events([used("me")]);
    t.pass(50, { steering: true });
    expect(t.pass(300)).toBe(GOAL);
  });

  it("while the skill recharges the goal comes first", () => {
    const t = setup();
    t.me.skillCooldownMs = 3000;
    t.pass(50, { steering: true });
    expect(t.pass(300)).toBe(GOAL);
    t.me.skillCooldownMs = 0;
    expect(t.pass(3300)).toBe("Tap Ground Slam");
  });

  it("an unused skill gets one last line, but only next to a rival", () => {
    const t = setup();
    Object.assign(t.rival, { x: t.me.x + 9, z: t.me.z });
    expect(t.pass(16_000)).toBeNull();
    t.rival.x = t.me.x + 2;
    expect(t.pass(100)).toBe("Tap Ground Slam");
    expect(t.pass(2500)).toBeNull();
  });

  it("makes way for a banner and for the turn-your-phone card, then goes on", () => {
    const t = setup();
    for (const k of ["banner", "covered"] as const) {
      expect(t.pass(400)).toBe(MOVE);
      t.env[k] = true;
      expect(t.pass(50)).toBeNull();
      t.env[k] = false;
    }
    expect(t.pass(400)).toBe(MOVE);
  });

  it.each([
    ["falling", (s: MatchState) => (s.players[0]!.fallingMs = 0)],
    ["being out", (s: MatchState) => (s.players[0]!.alive = false)],
    ["the end of the match", (s: MatchState) => (s.phase = Phase.RESULTS)],
  ])("%s ends it for good", (_name, change) => {
    const t = setup();
    expect(t.pass(50)).toBe(MOVE);
    const before = structuredClone(t.state);
    change(t.state);
    expect(t.pass(50)).toBeNull();
    Object.assign(t.state, before);
    expect(t.pass(6000)).toBeNull();
  });

  it("leaving the match takes the line away", () => {
    const t = setup();
    t.pass(50);
    t.run!.stop();
    expect(t.text()).toBeNull();
    expect(t.pass(1000)).toBeNull();
  });

  it("picking up the keyboard rewords the line without starting its time again", () => {
    const t = setup();
    t.pass(3000);
    t.env.device = "keys";
    expect(t.pass(50)).toBe("Move with WASD or arrows");
    expect(t.pass(1900)).toBe("Move with WASD or arrows");
    expect(t.pass(100)).toBeNull();
  });
});

describe("words and places", () => {
  it("names the real skill and the control in use", () => {
    expect(helpText("skill", "Dash", "touch")).toBe("Tap Dash");
    expect(helpText("skill", "Dash", "keys")).toBe("Press Space for Dash");
    expect(helpText("goal", "Dash", "keys")).toBe(GOAL);
  });

  it("upright under the player row; sideways next to the hand that needs it; keyboard at the bottom", () => {
    expect(helpSlots("move", "touch", true)[0]).toBe("top");
    expect(helpSlots("move", "touch", false)[0]).toBe("left");
    expect(helpSlots("skill", "touch", false)[0]).toBe("right");
    expect(helpSlots("goal", "keys", false)[0]).toBe("bottom");
  });

  it("knows where the floor still stands", () => {
    const state = createMatch(1, [{ id: "me", nickname: "A", character: "elephant", isBot: false }]);
    const at = () => floorProbe(camera(), state);
    const [cx, cy] = [window.innerWidth / 2, window.innerHeight / 2];
    expect([at()(cx, cy), at()(2, 2)]).toEqual([true, false]);
    state.tiles.find((t) => t.q === 0 && t.r === 0)!.state = TileState.GONE;
    expect(at()(cx, cy)).toBe(false);
  });
});
