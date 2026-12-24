// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { createHud } from "../src/ui/hud";

it("keeps an eruption warning up when other news arrives", () => {
  const hud = createHud(document.body);
  hud.banner("ERUPTION!", 2200, true);
  hud.banner("R1 is out!", 1400);
  const shown = [...document.querySelectorAll(".banner.show")].map((b) => b.textContent);
  expect(shown).toEqual(["ERUPTION!", "R1 is out!"]);
});
