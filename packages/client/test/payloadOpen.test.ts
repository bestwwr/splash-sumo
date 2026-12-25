// @vitest-environment happy-dom
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG, SkillPhase } from "@splash-sumo/shared";
import { createPayloadMatch, PAYLOAD, pickPayloadTeams, type PayloadMatch, type PayloadPlayer } from "@splash-sumo/shared/src/payload";
import type { Shot, View } from "../src/payload/camera";
import { createEndings } from "../src/payload/endings";
import { createFighters } from "../src/payload/fighters";
import { openPayload, skillState } from "../src/payload/open";
import { YOU } from "../src/payload/solo";
import { createStage } from "../src/payload/stage";

const PLAYER = { nickname: "Player", character: "monkey" } as const;

const stage = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), floor: { update: vi.fn() }, look: vi.fn(), update: vi.fn() };
const fighters = { update: vi.fn(), show: vi.fn(), feet: () => new THREE.Vector3() };
const goal = { group: new THREE.Group(), show: vi.fn() };
const endings = { group: new THREE.Group(), update: vi.fn() };
vi.mock("../src/payload/stage", () => ({ createStage: vi.fn(() => stage) }));
vi.mock("../src/payload/fighters", () => ({ createFighters: vi.fn(() => fighters) }));
vi.mock("../src/payload/goal", () => ({ createGoal: () => goal }));
vi.mock("../src/payload/endings", async (real) => ({ ...(await real<object>()), createEndings: vi.fn(() => endings) }));

describe("the payload page", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** Opens the page with the thumb to the right. What it returns plays on, frame by frame. */
  function openPage() {
    vi.spyOn(Math, "random").mockReturnValue(0.5); // always the same match
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => frames.push(next));
    const renderer = { render: vi.fn(), compile: vi.fn() };
    const controls = { setEnabled: vi.fn(), setSkillState: vi.fn(), read: () => ({ dirX: 1, dirZ: 0, skill: false }) };
    document.body.replaceChildren(document.createElement("button"));
    openPayload({ renderer, controls, ui: document.body, player: PLAYER } as never);
    let now = performance.now();
    const play = (ms: number) => {
      for (const end = now + ms; now < end; ) frames.shift()!((now += 20));
      const [match] = fighters.update.mock.lastCall as [PayloadMatch];
      const [, shot] = stage.look.mock.lastCall as [View, Shot];
      return { count: document.querySelector(".center-text")!.textContent, me: match.round.players.find((p) => p.id === YOU)!, shot };
    };
    return { renderer, controls, play };
  }

  it("counts down, and then the thumb moves the player", () => {
    const { renderer, controls, play } = openPage();
    expect(controls.setEnabled).toHaveBeenCalledWith(true);

    const start = play(100);
    expect(start.count).toBe("3");
    expect(play(CONFIG.SOLO_COUNTDOWN_MS).count).toBe("GO!");
    const later = play(CONFIG.GO_DISPLAY_MS);
    expect(later.count).toBe("");
    // The window is wider than high here, so the path leads to the right.
    expect(later.me.x).toBeGreaterThan(start.me.x + 1);
    expect(renderer.render).toHaveBeenLastCalledWith(stage.scene, stage.camera);
    expect(stage.scene.children).toContain(goal.group);
    expect(goal.show.mock.lastCall![0]).toBe(fighters.update.mock.lastCall![0]);
    expect(stage.scene.children).toContain(endings.group);
    expect(endings.update).toHaveBeenLastCalledWith(fighters.update.mock.lastCall![0], expect.closeTo(0.02));
    expect(document.querySelector(".pl-tag:not([hidden])")!.textContent).toContain("YOU");
    expect(controls.setSkillState).toHaveBeenLastCalledWith({ label: "Dash", cooldownFrac: 0, ready: true });
  });

  it("prepares everything for drawing before the first picture, also what shows up later", () => {
    const { renderer } = openPage();
    expect(renderer.compile).toHaveBeenCalledExactlyOnceWith(stage.scene, stage.camera);
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it("has its signs behind the buttons, and the labels of the fighters behind the signs", () => {
    openPage().play(100);
    expect([...document.body.children].map((layer) => layer.className || layer.tagName)).toEqual(["pl-tags", "pl-signs", "BUTTON", "center-text pop"]);
    expect(document.querySelector(".pl-bar")!.textContent!.replace(/\s+/g, " ").trim()).toBe("PUSH 1:00ROUND 1");
  });

  it("has a camera that goes along, or stands still for whoever wants less motion", () => {
    const wayOfCamera = (lessMotion: boolean) => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: lessMotion && q === "(prefers-reduced-motion: reduce)" }));
      const { play } = openPage();
      expect(createStage).toHaveBeenLastCalledWith(expect.anything(), lessMotion);
      expect(createFighters).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), lessMotion);
      expect(createEndings).toHaveBeenLastCalledWith(expect.anything(), lessMotion);
      const from = play(CONFIG.SOLO_COUNTDOWN_MS).shot;
      const to = play(10_000).shot;
      return { from, moved: Math.hypot(to.right - from.right, to.up - from.up, to.away - from.away) };
    };
    const normal = wayOfCamera(false);
    const still = wayOfCamera(true);
    expect(normal.moved).toBeGreaterThan(0.5);
    expect(still.moved).toBe(0);
    // It shows the whole map, so it stands farther away.
    expect(still.from.away).toBeGreaterThan(normal.from.away * 1.2);
  });
});

describe("the skill button of the payload mode", () => {
  function stateOf(me: Partial<PayloadPlayer>, change: { phase?: "break" } = {}) {
    const match = createPayloadMatch(1, pickPayloadTeams(1, { id: YOU, ...PLAYER }), 0);
    match.round.timeMs = 5000;
    Object.assign(match.round.players.find((p) => p.id === YOU)!, me);
    return skillState({ ...match, ...change });
  }

  it("is lit when the skill can be used", () => {
    expect(stateOf({}).ready).toBe(true);
  });

  it.each([
    ["while the skill recharges", { skillCooldownMs: 1 }],
    ["while the skill runs", { skillPhase: SkillPhase.ACTIVE }],
    ["during a fall", { fallingMs: 0 }],
    ["while the player is out", { alive: false }],
    ["in the protected second", { protectedUntilMs: 5000 + PAYLOAD.PROTECTED_MS }],
  ])("is not lit %s", (_, me) => expect(stateOf(me).ready).toBe(false));

  it("is not lit between the rounds", () => {
    expect(stateOf({}, { phase: "break" }).ready).toBe(false);
  });

  it.each([
    [0, "3"],
    [1, "3"],
    [1000, "2"],
    [2999, "1"],
  ])("counts the seconds until the player is back: %i ms after the fall", (ms, label) => {
    expect(stateOf({ alive: false, eliminatedAtMs: 5000 - ms }).label).toBe(label);
    // After a round nobody comes back.
    expect(stateOf({ alive: false, eliminatedAtMs: 5000 - ms }, { phase: "break" }).label).toBe("Dash");
  });

  it("shows how much of the wait is left", () => {
    expect(stateOf({ skillCooldownMs: CONFIG.DASH_COOLDOWN_MS / 2 }).cooldownFrac).toBe(0.5);
  });
});
