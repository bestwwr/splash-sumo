// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { createControls } from "../src/input/input";

afterEach(() => vi.unstubAllGlobals());

function make(mouse: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: mouse && q === "(pointer: fine)" }));
  Element.prototype.setPointerCapture = () => {};
  const root = document.createElement("div");
  const c = createControls(root);
  c.setEnabled(true);
  const press = (code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code }));
  const touch = (where: string) => root.querySelector(where)!.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, bubbles: true }));
  return { c, press, touch };
}

it("before any input the controls go by the screen: keyboard with a mouse, touch without", () => {
  expect(make(true).c.device()).toBe("keys");
  expect(make(false).c.device()).toBe("touch");
});

it("then by what was used last; other keys do not count", () => {
  const t = make(false);
  t.press("Tab");
  expect(t.c.device()).toBe("touch");
  t.press("ArrowLeft");
  expect(t.c.device()).toBe("keys");
  t.touch(".skill-btn");
  expect(t.c.device()).toBe("touch");
  t.press("KeyW");
  t.touch(".joy-zone");
  expect(t.c.device()).toBe("touch");
});
