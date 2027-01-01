// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CONFIG, SkillPhase } from "@splash-sumo/shared";
import { createPayloadMatch, PAYLOAD, pickPayloadTeams, type PayloadMatch, type PayloadPlayer } from "@splash-sumo/shared/src/payload";
import { createMark } from "../src/payload/marks";
import { YOU } from "../src/payload/solo";
import { createTags } from "../src/payload/tags";

describe("the marks under the fighters", () => {
  /** From the middle of the mark in this direction: how many solid lines are on the way, and how far the mark reaches. */
  function walk(who: "YOU" | "TEAMMATE" | "RIVAL", degrees: number) {
    const mark = createMark(who);
    const angle = THREE.MathUtils.degToRad(degrees);
    const down = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
    let [lines, reach, onLine] = [0, 0, false];
    for (let r = 0.005; r < 1; r += 0.01) {
      down.ray.origin.set(r * Math.cos(angle), 1, r * Math.sin(angle));
      const [hit] = down.intersectObject(mark);
      const solid = !!hit && mark.geometry.getAttribute("color").getW(hit.face!.a) === 1;
      if (solid && !onLine) lines++;
      onLine = solid;
      if (hit) reach = r;
    }
    return { lines, reach };
  }

  it.each([
    ["YOU", "two rings", 2, 1],
    ["TEAMMATE", "one ring", 1, 1],
    ["RIVAL", "a diamond", 1, Math.SQRT1_2],
  ] as const)("show %s as %s, so that nobody needs the color", (who, _, lines, roundness) => {
    const [corner, side] = [walk(who, 0), walk(who, 45)];
    expect([corner.lines, side.lines]).toEqual([lines, lines]);
    expect(side.reach / corner.reach).toBeCloseTo(roundness, 1);
  });
});

describe("the labels above the fighters", () => {
  /** What the labels say, when this is so for the player and for a teammate. The camera looks at the player's feet. */
  function labels(me: Partial<PayloadPlayer>, mate: Partial<PayloadPlayer> = {}, phase: PayloadMatch["phase"] = "round") {
    const match = createPayloadMatch(1, pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "monkey" }), 0);
    match.round.timeMs = 5000;
    const { players } = match.round;
    Object.assign(players[0]!, me);
    Object.assign(players.find((p) => p.team === 0 && p.id !== YOU)!, mate);
    const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight);
    camera.position.set(3, 8, 10);
    camera.lookAt(3, 0, 0);
    const ui = document.createElement("div");
    const show = createTags(ui);
    show({ ...match, phase }, (id) => new THREE.Vector3(id === YOU ? 3 : 5, 0, 0), camera);
    const seen = [...ui.querySelectorAll<HTMLElement>(".pl-tag:not([hidden])")];
    return seen.map((tag) => ({
      says: [...tag.children].filter((o) => !(o as HTMLElement).hidden).map((o) => o.textContent),
      at: tag.style.transform.match(/-?[\d.]+(?=px)/g)!.map(Number),
    }));
  }
  const says = (...args: Parameters<typeof labels>) => labels(...args).map((tag) => tag.says);
  const back = { protectedUntilMs: 5000 + PAYLOAD.PROTECTED_MS };

  it("show where the player is, and nobody else", () => {
    const [you, ...others] = labels({});
    expect(you!.says).toEqual(["YOU"]);
    expect(others).toEqual([]);
    // Right above the feet, which are in the middle of the screen.
    expect(you!.at[0]).toBeCloseTo(innerWidth / 2);
    expect(you!.at[1]).toBeLessThan(innerHeight / 2 - 20);
  });

  it("say that somebody who is back is safe for a second", () => {
    expect(says(back)).toEqual([["YOU", "1 s"]]);
    expect(says({}, back)).toEqual([["YOU"], ["1 s"]]);
    // After a round nobody can be shoved, but that is no news.
    expect(says(back, back, "break")).toEqual([["YOU"]]);
  });

  it("are gone in a fall and while somebody is out", () => {
    expect(says({ fallingMs: 0 })).toEqual([]);
    expect(says({ alive: false }, { ...back, alive: false })).toEqual([]);
  });

  /** How much of "YOU" can be seen this long after the tap on Ground Slam. It is called off at `cancelMs`, if at all. */
  function youInSlam(times: number[], { cancelMs = Infinity, still = false } = {}) {
    const match = createPayloadMatch(1, pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "elephant" }), 0);
    match.round.timeMs = 5000;
    const ui = document.createElement("div");
    const show = createTags(ui, still);
    const seen = new Map<number, number>();
    for (let ms = 0; ms <= 600; ms += 10) {
      const winds = ms < Math.min(CONFIG.SLAM_WINDUP_MS, cancelMs);
      Object.assign(match.round.players[0]!, {
        skillCooldownMs: CONFIG.SLAM_COOLDOWN_MS - ms,
        skillPhase: winds ? SkillPhase.WINDUP : SkillPhase.NONE,
        skillPhaseMs: winds ? CONFIG.SLAM_WINDUP_MS - ms : 0,
      });
      show(match, () => new THREE.Vector3(), new THREE.PerspectiveCamera());
      seen.set(ms, Number(ui.querySelector<HTMLElement>(".pl-you:not([hidden])")!.style.opacity || 1));
    }
    return times.map((ms) => seen.get(ms));
  }

  it("get out of the way of Magma Tank's face in a Ground Slam", () => {
    expect(youInSlam([0, 80, 150, 270, 390, 400, 470, 600])).toEqual([1, 1, 0, 0, 0, 0, 1, 1]);
    const [out, back] = youInSlam([110, 440]);
    for (const part of [out!, back!]) {
      expect(part).toBeGreaterThan(0);
      expect(part).toBeLessThan(1);
    }
  });

  it("are back at once when the slam is called off, and do not blink when it would have landed", () => {
    expect(youInSlam([190, 200, 400, 420, 470], { cancelMs: 200 })).toEqual([0, 1, 1, 1, 1]);
  });

  it("stay with less motion, where Magma Tank does not rise", () => {
    expect(new Set(youInSlam([0, 150, 270, 400, 440], { still: true }))).toEqual(new Set([1]));
  });
});
