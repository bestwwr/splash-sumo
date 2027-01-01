// @vitest-environment happy-dom
import * as THREE from "three";
import { expect, it, vi } from "vitest";
import { createMatch, type FighterId } from "@splash-sumo/shared";
import type { FighterModel } from "../src/render/fighters";
import { createScene } from "../src/render/scene";
import { createHomeScreen } from "../src/ui/screens/home";
import { equip, loadProfile, type Profile } from "../src/meta/profile";
import { offerMissHush } from "../src/trial/skunk";

vi.mock("three", async (original) => ({
  ...(await original<typeof THREE>()),
  WebGLRenderer: class { setPixelRatio() {} setSize() {} render() {} },
}));
vi.mock("../src/render/fighterModels", () => ({ hasModel: () => false, offerModel() {} }));

const tiles = createMatch(1, [{ id: "a", nickname: "A", character: "monkey", isBot: false }]).tiles;
const center = tiles.findIndex((t) => t.q === 0 && t.r === 0);

it("Miss Hush stands on the tile on Home, and the others as before", () => {
  const gradient = { addColorStop() {} };
  const pen = new Proxy({}, { get: (_, key) => (key === "createRadialGradient" || key === "createLinearGradient" ? () => gradient : () => undefined), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as never);
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  offerMissHush();
  const gs = createScene(document.createElement("canvas"), tiles.length);
  const setShowcase = vi.spyOn(gs, "setShowcase");
  let profile: Profile = loadProfile(null, () => "Player");
  const nothing = () => {};
  const home = createHomeScreen(document.body, {
    gs, getProfile: () => profile, setProfile: nothing, onQuickPlay: nothing, onInventory: nothing, onFriends: nothing, onDailyGoals: nothing, onProfile: nothing,
    accountBadge: () => "",
  });
  /** How far the fighter's soles are above the top of the center tile (m). */
  const above = (id: FighterId) => {
    profile = equip(profile, id);
    home.show();
    gs.arena.update(tiles, 0, 0);
    gs.render(1 / 60);
    const y = (setShowcase.mock.lastCall![0] as FighterModel).root.position.y;
    home.hide();
    return y - gs.arena.surfaceHeight(center);
  };

  const tileTop = -above("monkey");
  expect(tileTop).toBeGreaterThan(0.05);
  expect(above("skunk")).toBe(0);
  expect([above("elephant"), above("turtle")]).toEqual([-tileTop, -tileTop]);
});
