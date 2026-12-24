import { vi } from "vitest";
import type { FighterPreview } from "../src/render/fighterPreview";

/** Stands in for the WebGL fighter preview; records what the screen asks it to show. */
export function fakePreview() {
  return {
    canvas: document.createElement("canvas"),
    show: vi.fn<FighterPreview["show"]>(),
    stop: vi.fn(),
    hide: vi.fn(),
    tick: vi.fn(),
  } satisfies FighterPreview;
}
