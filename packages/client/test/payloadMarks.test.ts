// @vitest-environment happy-dom
import * as THREE from "three";
import { describe, expect, it } from "vitest";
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
});
