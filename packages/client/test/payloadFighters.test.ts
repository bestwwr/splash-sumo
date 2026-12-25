import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EliminationCause } from "@splash-sumo/shared";
import { createPayloadMatch, pickPayloadTeams, type PayloadEvent, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { createFighters } from "../src/payload/fighters";
import { YOU } from "../src/payload/solo";
import { createFx } from "../src/render/fx";
import { createPlayers } from "../src/render/players";
import { createSkillFx } from "../src/render/skillFx";

vi.mock("../src/render/players", () => ({
  createPlayers: vi.fn(() => ({ group: new THREE.Group(), update: vi.fn(), squash: vi.fn(), dispose: vi.fn() })),
}));
vi.mock("../src/render/fx", () => ({ createFx: vi.fn(() => ({ poof: vi.fn(), bonk: vi.fn(), update: vi.fn() })) }));
vi.mock("../src/render/skillFx", () => ({ createSkillFx: vi.fn(() => ({ onEvent: vi.fn(), update: vi.fn(), reset: vi.fn() })) }));

function newMatch(seed: number): PayloadMatch {
  return createPayloadMatch(seed, pickPayloadTeams(seed, { id: YOU, nickname: "Player", character: "monkey" }), 0);
}

/** The fighters, and what they are drawn with. */
function setUp() {
  const scene = new THREE.Scene();
  const fighters = createFighters(scene, { heightAt: () => 0 } as never);
  const made = <T>(create: (...args: never[]) => T) => vi.mocked(create).mock.results.map((r) => vi.mocked(r.value as T, true));
  return { scene, fighters, figures: () => made(createPlayers), fx: made(createFx)[0]!, skillFx: made(createSkillFx)[0]! };
}

describe("the fighters of the payload mode", () => {
  beforeEach(() => void vi.clearAllMocks());

  it("shows the player's team in blue and the rivals in red", () => {
    const { fighters } = setUp();
    const match = newMatch(1);
    fighters.update(match, 0, 0.1);
    const [drawn, own] = vi.mocked(createPlayers).mock.calls[0]!;
    expect(own).toBe(YOU);
    expect(drawn.map((p) => p.slot)).toEqual(match.setups.map(({ team }) => (team === 0 ? 1 : 0)));
  });

  it("keeps the figures for both rounds, and swaps them for the next match", () => {
    const { scene, fighters, figures } = setUp();
    const match = newMatch(1);
    fighters.update(match, 0, 0.1);
    fighters.update({ ...match, round: { ...match.round, pushing: 1 } }, 1, 0.1);
    expect(figures()).toHaveLength(1);
    fighters.update(newMatch(2), 2, 0.1);
    const [old, now] = figures();
    expect(old!.dispose).toHaveBeenCalledTimes(1);
    expect(scene.children).toEqual([now!.group]);
  });

  it("shows no spirit for somebody who is out", () => {
    const { fighters, skillFx } = setUp();
    const match = newMatch(1);
    match.round.players[2]!.alive = false;
    fighters.update(match, 0, 0.1);
    const { players } = skillFx.update.mock.calls[0]![0];
    expect(players).toHaveLength(5);
    expect(players.every((p) => p.alive)).toBe(true);
  });

  it("shows a shove with sparks between the two, and a fall with a puff", () => {
    const { fighters, figures, fx } = setUp();
    const match = newMatch(1);
    const [me, rival] = [match.round.players[0]!, match.round.players[1]!];
    Object.assign(me, { x: 2, z: 1 });
    Object.assign(rival, { x: 3, z: 1 });
    fighters.update(match, 0, 0.1);
    const show = (event: PayloadEvent) => fighters.show({ events: [event], match });
    show({ type: "hit", attackerId: me.id, victimId: rival.id, strength: 7 });
    expect(fx.bonk).toHaveBeenCalledWith(new THREE.Vector3(2.5, 0, 1), 7);
    expect(figures()[0]!.squash.mock.calls).toEqual([[me.id, 1, 0], [rival.id, -1, 0]]);
    show({ type: "eliminated", playerId: rival.id, cause: EliminationCause.SHOVE, byId: me.id });
    expect(fx.poof).toHaveBeenCalledWith(new THREE.Vector3(3, 0, 1));
  });
});
