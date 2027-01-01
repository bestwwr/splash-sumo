// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CONFIG, SkillPhase, createMatch, type Player } from "@splash-sumo/shared";
import { createPlayers } from "../src/render/players";

vi.mock("../src/render/fighterModels", () => ({ hasModel: () => false }));

const FRAME = 1000 / 60;
const LAVA = -0.7;
/** A tile that sank long ago is drawn far below the lava. */
const LONG_GONE = -3.7;
/** Floor up to x = 1, then a hole, and floor again from x = 3. */
const floor = (x: number) => (x > 1 && x < 3 ? LONG_GONE : 0.05);

function setUp(changes: Partial<Player> = {}) {
  const setups = [{ id: "a", nickname: "A", character: "monkey", isBot: false }, { id: "b", nickname: "B", character: "turtle", isBot: true }] as const;
  const player: Player = { ...createMatch(1, [...setups]).players[0]!, x: 0, z: 0, vx: 0, vz: 0, ...changes };
  const view = createPlayers([player], "a");
  let ms = 0;
  return {
    player,
    /** One frame later. */
    frame(changed: Partial<Player> = {}) {
      Object.assign(player, changed);
      view.update([player], [player], 1, (ms += FRAME) / 1000, FRAME / 1000, floor);
      return { y: view.positionOf("a")!.y, shown: view.group.children[0]!.visible };
    },
  };
}

describe("fighters over a hole", () => {
  beforeEach(() => {
    const gradient = { addColorStop() {} };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ createRadialGradient: () => gradient, fillRect() {} } as never);
  });

  it("are seen falling into it, from the floor to below the lava, however long ago the tile sank", () => {
    const { frame } = setUp();
    let before = frame().y;
    const started = before;
    let aboveLava = 0;
    for (let ms = 0; ms < CONFIG.FALL_ELIMINATE_MS; ms += FRAME) {
      const { y, shown } = frame({ x: 1.5, fallingMs: ms });
      expect(shown).toBe(true);
      expect(y).toBeLessThan(before);
      expect(before - y).toBeLessThan(0.12);
      if (y > LAVA) aboveLava += FRAME;
      before = y;
    }
    expect(aboveLava).toBeGreaterThan(300);
    expect(before - started).toBeLessThan(-1.2);
  });

  it("begin to drop where the floor ends, also when the server has not said yet that they fall", () => {
    const { frame } = setUp();
    const { y } = frame();
    const next = Array.from({ length: 12 }, () => frame({ x: 1.5 }).y);
    expect(next[0]).toBeLessThan(y);
    expect(next[0]).toBeGreaterThan(y - 0.05);
    expect(next[11]).toBeGreaterThan(LAVA);
    expect(frame({ x: 0.5 }).y).toBe(y); // it was not a fall after all
  });

  it("cross it in a dash without going down", () => {
    const { frame } = setUp();
    const { y } = frame();
    for (let x = 0; x < 4; x += 0.25) expect(frame({ x, skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 100 }).y).toBe(y);
  });

  it("still drop when the dash ends too early", () => {
    const { frame } = setUp();
    const { y } = frame();
    frame({ x: 2, skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 100 });
    expect(frame({ skillPhase: SkillPhase.NONE, skillPhaseMs: 0, fallingMs: 0 }).y).toBeLessThan(y);
  });

  it("stand on the floor again when they come back", () => {
    const { frame } = setUp();
    const { y } = frame();
    for (let i = 0; i < 20; i++) frame({ x: 2, fallingMs: i * FRAME });
    expect(frame({ alive: false }).shown).toBe(false);
    expect(frame({ alive: true, fallingMs: -1, x: 0 })).toEqual({ y, shown: true });
  });
});
