// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { createHud } from "../src/ui/hud";

function hudText(query: string): string {
  history.replaceState(null, "", `/${query}`);
  const hud = createHud(document.body);
  hud.setFps(59.6);
  return document.querySelector(".hud")!.textContent!;
}

describe("the frame rate counter", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    history.replaceState(null, "", "/");
  });

  it("is not there for players", () => {
    for (const query of ["", "?room=ABCD"]) {
      expect(hudText(query)).not.toContain("fps");
      expect(document.querySelector(".fps")).toBeNull();
      document.body.innerHTML = "";
    }
  });

  it("shows with ?fps in the address", () => {
    expect(hudText("?fps")).toContain("60 fps");
  });
});
