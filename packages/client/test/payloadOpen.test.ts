// @vitest-environment happy-dom
import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CONFIG, SkillPhase } from "@splash-sumo/shared";
import { createPayloadMatch, PAYLOAD, pickPayloadTeams, type PayloadMatch, type PayloadPlayer } from "@splash-sumo/shared/src/payload";
import type { Shot, View } from "../src/payload/camera";
import { createEndings } from "../src/payload/endings";
import { createFighters } from "../src/payload/fighters";
import { createGate } from "../src/payload/gate";
import { createPayload, skillState } from "../src/payload/open";
import { YOU, type Me } from "../src/payload/solo";
import { createStage } from "../src/payload/stage";

const PLAYER: Me = { nickname: "Player", character: "monkey" };

const stage = { scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), floor: { update: vi.fn() }, look: vi.fn(), update: vi.fn() };
const fighters = { update: vi.fn(), show: vi.fn(), feet: () => new THREE.Vector3() };
const gate = { group: new THREE.Group(), show: vi.fn() };
const way = { group: new THREE.Group(), show: vi.fn() };
const goal = { group: new THREE.Group(), show: vi.fn() };
const endings = { group: new THREE.Group(), update: vi.fn((): number => 0) };
const clips = { tubStarts: "tub starts", tubStops: "tub stops", splash: "splash", plug: "plug" };
vi.mock("../src/payload/clips", () => ({ createClips: () => clips }));
vi.mock("../src/payload/stage", () => ({ createStage: vi.fn(() => stage) }));
vi.mock("../src/payload/fighters", () => ({ createFighters: vi.fn(() => fighters) }));
vi.mock("../src/payload/gate", async (real) => ({ ...(await real<object>()), createGate: vi.fn(() => gate) }));
vi.mock("../src/payload/way", () => ({ createWay: () => way }));
vi.mock("../src/payload/goal", () => ({ createGoal: () => goal }));
vi.mock("../src/payload/endings", async (real) => ({ ...(await real<object>()), createEndings: vi.fn(() => endings) }));

describe("the payload page", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    endings.update.mockReset();
  });

  /** Opens the page with the thumb to the right. `play` plays on, in frames of 20 ms or longer ones. */
  function openPage() {
    vi.spyOn(Math, "random").mockReturnValue(0.5); // always the same match
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const frames = new Map<number, FrameRequestCallback>();
    let asked = 0;
    vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => (frames.set(++asked, next), asked));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    const renderer = { render: vi.fn(), compile: vi.fn() };
    const controls = { setEnabled: vi.fn(), setSkillState: vi.fn(), read: () => ({ dirX: 1, dirZ: 0, skill: false }), device: () => "keys" };
    const heard: string[] = [];
    const hear = (what: string) => () => void heard.push(what);
    const sound = {
      settings: () => ({ on: true, music: true, effects: true }),
      status: () => "on",
      onChange: vi.fn(),
      tapSpeaker: hear("speaker"),
      play: (cue: string) => (heard.push(cue), () => {}),
      startMusic: hear("music"),
      stopMusic: hear("music off"),
      playWin: hear("win"),
      stopAll: hear("cut"),
    };
    document.body.replaceChildren(document.createElement("button"));
    const me = { ...PLAYER };
    const menus = { onHome: vi.fn(), onChangeFighter: vi.fn() };
    /** What the play counts heard, and with which mode. */
    const counted: string[] = [];
    const count = (what: string) => (m: { mode: string } | string) => void counted.push(`${what} ${typeof m === "string" ? m : m.mode}`);
    const analytics = { matchStart: count("start"), teamMatchEnd: count("end"), rematchClicked: count("rematch") };
    const open = createPayload({ renderer, controls, ui: document.body, sound, analytics, player: () => me, ...menus } as never);
    open();
    const play = (ms: number, frameMs = 20) => {
      for (const end = now + ms; now < end; ) {
        const [[id, next]] = frames as unknown as [[number, FrameRequestCallback]];
        frames.delete(id);
        next((now += frameMs));
      }
      const [match] = fighters.update.mock.lastCall as [PayloadMatch];
      const [, shot] = stage.look.mock.lastCall as [View, Shot];
      const wait = document.querySelector<HTMLElement>(".pl-wait")!;
      return { match, wait: wait.hidden ? "" : wait.textContent!.trim(), me: match.round.players.find((p) => p.id === YOU)!, shot };
    };
    const pause = (ms: number) => void (now += ms);
    return { renderer, controls, play, pause, heard, counted, open, me, menus, frames };
  }

  it("counts down to GO!, and then the thumb moves the player along the path", () => {
    const { renderer, controls, play } = openPage();
    const start = play(100);
    expect(controls.setEnabled).toHaveBeenLastCalledWith(true);
    expect(start.wait).toBe("Gate opens in30s");
    expect(play(PAYLOAD.SETUP_MS - 1000).wait).toBe("Gate opens in1s");
    expect(play(1000).wait).toBe("GO! Push the tub");
    const later = play(600);
    // The window is wider than high here, so the path leads to the right.
    expect(later.me.x).toBeGreaterThan(start.me.x + 1);
    expect(renderer.render).toHaveBeenLastCalledWith(stage.scene, stage.camera);
    for (const { group, show } of [gate, way, goal]) {
      expect(stage.scene.children).toContain(group);
      expect(show.mock.lastCall![0]).toBe(fighters.update.mock.lastCall![0]);
    }
    expect(stage.scene.children).toContain(endings.group);
    expect(endings.update).toHaveBeenLastCalledWith(fighters.update.mock.lastCall![0], expect.closeTo(0.02));
    expect(document.querySelector(".pl-tag:not([hidden])")!.textContent).toContain("YOU");
    expect(controls.setSkillState).toHaveBeenLastCalledWith({ label: "Dash", cooldownFrac: 0, ready: true });
    expect(play(600).wait).toBe("");
  });

  it("prepares everything for drawing before the first picture, also what shows up later", () => {
    const { renderer } = openPage();
    expect(renderer.compile).toHaveBeenCalledExactlyOnceWith(stage.scene, stage.camera);
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it("has its signs and examples behind the buttons, and the labels of the fighters behind the signs", () => {
    openPage().play(100);
    expect([...document.body.children].map((layer) => layer.className || layer.tagName)).toEqual(["pl-tags", "pl-signs", "pl-lesson", "BUTTON", "pl-result", "sound-controls pl-sound"]);
    expect(document.querySelector(".pl-bar")!.textContent!.replace(/\s+/g, " ").trim()).toBe("PUSH 1:00ROUND 1");
    const examples = document.querySelector<HTMLElement>(".pl-lesson")!;
    expect([examples.hidden, examples.lastElementChild!.textContent]).toEqual([false, "Walk with WASD or arrows"]);
  });

  it.each([
    ["when one has seen the ending", false, 2.3, 2.5],
    ["sooner for whoever wants less motion, as there is less to see", true, 1, 1.2],
  ])("opens the result %s", (_, lessMotion, before, after) => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: lessMotion && q === "(prefers-reduced-motion: reduce)" }));
    const { controls, play, counted } = openPage();
    const card = document.querySelector<HTMLElement>(".pl-result")!;
    const playUntil = (phases: PayloadMatch["phase"][]) => {
      while (!phases.includes(play(100, 100).match.phase));
    };
    endings.update.mockReturnValue(after);
    playUntil(["break"]);
    play(100);
    expect(counted).toEqual(["start big_splash"]);
    expect(card.hidden).toBe(true); // the match goes on
    expect(controls.setEnabled).toHaveBeenLastCalledWith(true);

    endings.update.mockReturnValue(before);
    playUntil(["round"]);
    playUntil(["ride", "over"]);
    expect(card.hidden).toBe(true);
    expect(controls.setEnabled).toHaveBeenLastCalledWith(false); // the stick makes room for the button
    endings.update.mockReturnValue(after);
    play(20);
    expect(card.hidden).toBe(false);
    expect(counted).toEqual(["start big_splash", "end big_splash"]);
    const lines = [...card.querySelectorAll("li")].map((li) => li.textContent);
    expect(lines).toEqual(Array(6).fill(expect.stringMatching(/^(YOU)?(Pushed|Stopped|Splashed|Never) /)));

    card.querySelector("button")!.click();
    expect(play(20).match).toMatchObject({ phase: "round", results: [] });
    expect(counted.slice(2)).toEqual(["rematch big_splash", "start big_splash"]);
    expect(card.hidden).toBe(true);
    expect(controls.setEnabled).toHaveBeenLastCalledWith(true);
  }, 30_000);

  it("has sounds from the first number to the winner, a buzz when the player falls, and a speaker", () => {
    const vibrate = vi.fn();
    vi.stubGlobal("navigator", { vibrate });
    const { play, heard } = openPage();
    while (!["ride", "over"].includes(play(100, 100).match.phase));
    const round = ["tick", "tick", "tick", "go", "music", "music off"];
    const outcomes = ["win", "lose", "button"];
    expect(heard.filter((what) => round.includes(what) || outcomes.includes(what))).toEqual([...round, ...round, expect.toBeOneOf(outcomes)]);
    for (const what of ["hit", "tub starts", "tub stops"]) expect(heard).toContain(what);
    const [, , hear] = vi.mocked(createEndings).mock.lastCall!;
    for (const ending of ["splash", "plug"] as const) {
      hear(ending);
      expect(heard.at(-1)).toBe(ending);
    }
    expect(vibrate).toHaveBeenCalledWith([60, 40, 90]);

    heard.length = 0;
    document.querySelector<HTMLElement>(".pl-result .btn")!.click();
    play(20);
    expect(heard).toEqual(["cut"]);
    document.querySelector<HTMLElement>(".pl-sound .sound-btn")!.click();
    expect(heard.at(-1)).toBe("speaker");
  }, 30_000);

  it.each([
    ["Home", "onHome"],
    ["Change fighter", "onChangeFighter"],
  ] as const)("goes back to the menus with \"%s\", and opens again as if it was a rematch", (text, way) => {
    const margins = vi.spyOn(window, "getComputedStyle");
    /** So often, open pages look at their margins when the window changes. The other tests leave theirs open. */
    const awake = () => {
      margins.mockClear();
      window.dispatchEvent(new Event("resize"));
      return margins.mock.calls.length;
    };
    const others = awake();
    const { renderer, play, pause, heard, counted, open, me, menus, frames } = openPage();
    const layers = () => [...document.body.children].filter((layer) => !layer.classList.contains("hidden")).map((layer) => layer.tagName);
    const created = [createStage, createFighters, createEndings].map((create) => vi.mocked(create).mock.calls.length);
    endings.update.mockReturnValue(9);
    const { match } = play(100, 100);
    while (!["ride", "over"].includes(play(100, 100).match.phase));
    expect(awake()).toBeGreaterThan(others);
    expect(layers()).toHaveLength(6);

    menus[way].mockImplementation(() => {
      // Everything is quiet by the time the menu shows.
      expect(heard.at(-1)).toBe("cut");
      expect(layers()).toEqual(["BUTTON"]);
    });
    [...document.querySelectorAll<HTMLElement>(".pl-result .btn")].find((b) => b.textContent === text)!.click();
    expect(menus[way]).toHaveBeenCalledOnce();
    expect(menus.onHome.mock.calls.length + menus.onChangeFighter.mock.calls.length).toBe(1);
    expect(frames.size).toBe(0);
    expect(awake()).toBe(others);

    me.character = "turtle";
    pause(60_000);
    open();
    expect(frames.size).toBe(1);
    expect(awake()).toBeGreaterThan(others);
    const again = play(980);
    expect(counted).toEqual(["start big_splash", "end big_splash", "start big_splash"]);
    expect(again.match).toMatchObject({ phase: "round", results: [], round: { pushing: 1 - match.round.pushing } });
    expect(again.me.character).toBe("turtle");
    // The time in the menus does not count.
    expect(again.match.round.timeMs).toBeLessThan(-29_000);
    expect(play(60).match.round.timeMs).toBeGreaterThan(-29_000);
    expect(layers()).toHaveLength(6);
    expect(document.querySelector<HTMLElement>(".pl-result")!.hidden).toBe(true);
    // What takes long is done only once.
    expect(renderer.compile).toHaveBeenCalledOnce();
    expect([createStage, createFighters, createEndings].map((create) => vi.mocked(create).mock.calls.length)).toEqual(created);
  }, 30_000);

  it("has a camera that goes along with the tub, or stands still for whoever wants less motion", () => {
    const wayOfCamera = (lessMotion: boolean) => {
      vi.stubGlobal("matchMedia", (q: string) => ({ matches: lessMotion && q === "(prefers-reduced-motion: reduce)" }));
      const { play } = openPage();
      expect(createStage).toHaveBeenLastCalledWith(expect.anything(), lessMotion);
      expect(createFighters).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), lessMotion);
      expect(createGate).toHaveBeenLastCalledWith(lessMotion);
      expect(createEndings).toHaveBeenLastCalledWith(expect.anything(), lessMotion, expect.any(Function));
      const from = play(100).shot;
      while (play(100, 100).match.round.tubAt < 3);
      const to = play(100).shot;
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
