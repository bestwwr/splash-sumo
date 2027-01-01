// @vitest-environment happy-dom
import * as THREE from "three";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalSource } from "../src/game/localSource";
import { applyServerProfile, equip, fighterOf, loadProfile, saveProfile, type KeyValueStorage, type Profile } from "../src/meta/profile";
import { createSelectionGesture } from "../src/render/selectionMoves";
import { offerMissHush } from "../src/trial/skunk";
import model from "../src/trial/skunk.glb?url&inline";
import { createInventoryScreen } from "../src/ui/screens/inventory";
import { createSetupScreen } from "../src/ui/screens/setup";
import { fakePreview } from "./fakePreview";

const NAMES = ["Magma Tank", "Ember Dash", "Iron Gramp"];
const fresh = (): Profile => ({ ...loadProfile(null, () => "Player"), equippedFighter: "turtle" });
const texts = (selector: string) => [...document.querySelectorAll(selector)].map((el) => el.textContent);

function open() {
  document.body.innerHTML = "";
  let profile = fresh();
  const deps = { getProfile: () => profile, setProfile: (p: Profile) => void (profile = p), onBack: vi.fn(), onFight: vi.fn(), loadPayload: vi.fn(), preview: fakePreview() };
  return { deps, get: () => profile, click: (s: string) => document.querySelector<HTMLElement>(s)!.click() };
}

it("nobody meets her before she is offered", () => {
  const { deps } = open();
  createSetupScreen(document.body, deps).show();
  expect(texts(".setup-fighter .setup-name")).toEqual(NAMES);
});

describe("a fighter on trial", () => {
  beforeAll(offerMissHush);
  let t: ReturnType<typeof open>;
  beforeEach(() => void (t = open()));

  it("can be picked before a match, next to the others", () => {
    createSetupScreen(document.body, t.deps).show();
    expect(texts(".setup-fighter .setup-name")).toEqual([...NAMES, "Miss Hush"]);
    t.click('[data-fighter="skunk"]');
    expect(fighterOf(t.get())).toBe("skunk");
    expect(texts(".setup-fighter.selected .setup-name")).toEqual(["Miss Hush"]);
    t.click('[data-fighter="monkey"]');
    expect([fighterOf(t.get()), t.get().equippedFighter]).toEqual(["monkey", "monkey"]);
  });

  it("is not in the payload mode, which goes on with the equipped fighter", () => {
    createSetupScreen(document.body, t.deps).show();
    t.click('[data-fighter="skunk"]');
    t.click('[data-arena="arena.payload"]');
    expect(texts(".setup-fighter .setup-name")).toEqual(NAMES);
    expect(texts(".setup-fighter.selected .setup-name")).toEqual(["Iron Gramp"]);
  });

  it("who picked her is told that she is not in the payload mode, and nobody else is", () => {
    createSetupScreen(document.body, t.deps).show();
    const note = () => document.querySelector('.setup-note[role="status"]')!.textContent;
    t.click('[data-arena="arena.payload"]');
    expect(note()).toBe("");
    t.click('[data-arena="arena.volcano"]');
    t.click('[data-fighter="skunk"]');
    expect(note()).toBe("");
    t.click('[data-arena="arena.payload"]');
    expect(note()).toBe("Miss Hush can't play Big Splash yet");
    t.click('[data-arena="arena.volcano"]');
    expect(note()).toBe("");
    t.click('[data-arena="arena.payload"]');
    t.click('[data-fighter="turtle"]'); // the one with the check mark: the player takes it from here
    expect(note()).toBe("");
  });

  it("can be looked at and equipped in the inventory", () => {
    createInventoryScreen(document.body, t.deps).show();
    t.click('[data-id="fighter.skunk"]');
    expect(t.deps.preview.show).toHaveBeenLastCalledWith("skunk", true, expect.any(Function));
    expect(texts(".inv-skill b")).toEqual(["Pardon Me"]);
    t.click(".inv-equip");
    expect(texts(".inv-cell.equipped .inv-name")).toEqual(["Miss Hush"]);
  });

  it("is never the equipped fighter, which rooms and accounts get, and is gone after a reload", () => {
    const kept = new Map<string, string>();
    const storage: KeyValueStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
    const picked = equip(fresh(), "skunk");
    expect(picked.equippedFighter).toBe("turtle");
    saveProfile(storage, picked);
    const reloaded = loadProfile(storage, () => "Player");
    expect([reloaded.equippedFighter, fighterOf(reloaded)]).toEqual(["turtle", "turtle"]);
  });

  it("stays picked when the account answers", () => {
    const server = { nickname: "Player", equipped_fighter: "monkey", equipped_skins: {}, difficulty: "easy", arena: "arena.volcano" } as const;
    const merged = applyServerProfile(equip(fresh(), "skunk"), server, []);
    expect([merged.equippedFighter, fighterOf(merged)]).toEqual(["monkey", "skunk"]);
  });

  it("fights in a solo match against the bots everybody gets", () => {
    const fighters = (p: Profile) => new LocalSource(p, 7).frame().cur.players.map((q) => q.character);
    const [me, ...bots] = fighters(equip(fresh(), "skunk"));
    expect(me).toBe("skunk");
    expect(bots).toEqual(fighters(fresh()).slice(1));
  });

  it("bows when she is picked", () => {
    const gesture = createSelectionGesture(() => true);
    gesture.start("skunk");
    expect(gesture.frame(1 / 60).turns.map((t) => t.joint)).toEqual(expect.arrayContaining(["Spine1", "Head", "TailBase"]));
  });

  it("has a model with the clips and the belt the game looks for", () => {
    const glb = Uint8Array.from(atob(model.split(",")[1]!), (c) => c.charCodeAt(0));
    const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + new DataView(glb.buffer).getUint32(12, true)))) as Record<"animations" | "materials" | "nodes", Array<{ name: string }>>;
    const names = (list: Array<{ name: string }>) => list.map((x) => x.name);
    expect(names(json.animations)).toEqual(["Idle", "Walking"]);
    expect(names(json.materials)).toContain("Belt");
    // The names as the game sees them, without the colon.
    expect(names(json.nodes).map((n) => THREE.PropertyBinding.sanitizeNodeName(n))).toEqual(expect.arrayContaining(["mixamorigHead", "mixamorigTailBase", "mixamorigTailBend", "mixamorigTailTip"]));
  });
});
