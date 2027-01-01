// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { createPayloadMatch, pickPayloadTeams, speedWith, type PayloadMatch, type Team } from "@splash-sumo/shared/src/payload";
import type { ControlDevice } from "../src/input/input";
import { createExamples } from "../src/payload/examples";
import { YOU } from "../src/payload/solo";

const [US, THEM] = [0, 1] as const;
const TEAMS = pickPayloadTeams(1, { id: YOU, nickname: "Player", character: "monkey" });

function matchAt(seconds: number, pushing: Team = US): PayloadMatch {
  const match = createPayloadMatch(1, TEAMS, pushing);
  return { ...match, round: { ...match.round, timeMs: seconds * 1000 } };
}

/** Shows moments of the matches of one visit, and returns what one can read then. */
function openExamples(device: () => ControlDevice = () => "touch") {
  const ui = document.createElement("div");
  const button = document.createElement("button");
  ui.append(button);
  const show = createExamples(ui, device);
  const layer = ui.querySelector<HTMLElement>(".pl-lesson")!;
  return {
    ui,
    at(seconds: number, pushing?: Team) {
      show(matchAt(seconds, pushing));
      if (layer.hidden) return null;
      const read = (part: string) => layer.querySelector(part)!.textContent!;
      const on = [...layer.querySelectorAll(".pl-slot")].map((slot) => slot.classList.contains("on"));
      return { title: read("small"), text: read("b"), steer: read("span"), pushers: on.slice(0, 3).filter(Boolean).length, defenders: on.slice(3).filter(Boolean).length };
    },
  };
}

describe("the examples for whoever waits behind the gate", () => {
  it("begin with the rule, and then come one after the other until the last three seconds", () => {
    const { at } = openExamples();
    const titles = [-30, -27.1, -27, -19.1, -19, -11.1, -11, -3.1, -3, -0.1, 0, 20].map((seconds) => at(seconds)?.title ?? null);
    const [rule, first, second, third] = ["THE RULE", "EXAMPLE 1 / 3", "EXAMPLE 2 / 3", "EXAMPLE 3 / 3"];
    expect(titles).toEqual([rule, rule, first, first, second, second, third, third, null, null, null, null]);
    expect(openExamples().at(-30)!.text).toBe("More arrows than brakes make the tub roll.");
  });

  it("are true, and there is one in which the tub stops", () => {
    const { at } = openExamples();
    const examples = [-20, -12, -4].map((seconds) => at(seconds)!);
    for (const { text, pushers, defenders } of examples) {
      expect(text).toContain(pushers === defenders ? "A tie?" : `${pushers} against ${defenders}?`);
      expect(text).toContain(speedWith(pushers, defenders) > 0 ? "The tub rolls." : "The tub stops.");
    }
    expect(examples.map(({ text }) => text.includes("stops"))).toEqual([false, true, false]);
    // The picture next to the rule fits it as well.
    const rule = openExamples().at(-30)!;
    expect(rule.pushers).toBeGreaterThan(rule.defenders);
  });

  it("are there for the first two waits of a visit, however many rounds one guards in between", () => {
    const { at } = openExamples();
    const isThere = (pushing: Team) => [-30, -15, -4].map((seconds) => at(seconds, pushing) !== null);
    const round = (pushing: Team) => {
      const seen = isThere(pushing);
      at(30, pushing);
      return seen;
    };
    const [yes, no] = [[true, true, true], [false, false, false]];
    expect([US, THEM, THEM, US, US, THEM, US].map(round)).toEqual([yes, no, no, yes, no, no, no]);
  });

  it("say how one can walk meanwhile, with a thumb or with keys", () => {
    let device: ControlDevice = "touch";
    const { at } = openExamples(() => device);
    expect(at(-20)!.steer).toBe("Drag on the left to walk");
    device = "keys";
    expect(at(-19.9)!.steer).toBe("Walk with WASD or arrows");
  });

  it("lie behind the buttons", () => {
    expect([...openExamples().ui.children].map((layer) => layer.className || layer.tagName)).toEqual(["pl-lesson", "BUTTON"]);
  });
});
