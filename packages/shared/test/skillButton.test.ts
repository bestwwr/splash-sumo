import { expect, it } from "vitest";
import { SkillButton } from "../src/skillButton";

/** "d" goes down, "u" goes up, "?" is a look. Returns what the looks saw, 1 for down. */
function play(script: string): string {
  const button = new SkillButton();
  let seen = "";
  for (const c of script) {
    if (c === "?") seen += button.look() ? 1 : 0;
    else button.set(c === "d");
  }
  return seen;
}

it("shows a tap that is over before the next look, once", () => {
  expect(play("?du???")).toBe("0100");
});

it("shows a held button as down until it is let go", () => {
  expect(play("d???u??")).toBe("11100");
});

it("shows two taps as two, also when nobody looked in between", () => {
  expect(play("du?du???")).toBe("1010");
  expect(play("d?ud???")).toBe("1011");
});

it("does not count a message or a key that repeats as a new tap", () => {
  expect(play("dd?d?uu??")).toBe("1100");
});
