// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { createHud } from "../src/ui/hud";

it("keeps an eruption warning up when other news arrives", () => {
  const hud = createHud(document.body);
  hud.banner("ERUPTION!", 2200, true);
  hud.banner("R1 is out!", 1400);
  const shown = [...document.querySelectorAll(".banner.show")].map((b) => b.textContent);
  expect(shown).toEqual(["ERUPTION!", "R1 is out!"]);
});

it("knows whether any banner is up", () => {
  vi.useFakeTimers();
  const hud = createHud(document.createElement("div"));
  expect(hud.bannerUp()).toBe(false);
  hud.banner("R1 is out!", 1400);
  hud.banner("ERUPTION!", 2200, true);
  vi.advanceTimersByTime(1500);
  expect(hud.bannerUp()).toBe(true);
  vi.advanceTimersByTime(800);
  expect(hud.bannerUp()).toBe(false);
  vi.useRealTimers();
});
