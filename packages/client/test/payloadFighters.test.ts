import * as THREE from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EliminationCause, SkillPhase } from "@splash-sumo/shared";
import { createPayloadMatch, PAYLOAD, pickPayloadTeams, type PayloadEvent, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { createFighters } from "../src/payload/fighters";
import { createBubble, createMark } from "../src/payload/marks";
import { YOU } from "../src/payload/solo";
import { createFx } from "../src/render/fx";
import { createPlayers } from "../src/render/players";
import { createSkillFx } from "../src/render/skillFx";

vi.mock("../src/render/players", () => ({
  createPlayers: vi.fn((players: unknown[]) => ({
    group: new THREE.Group().add(...players.map(() => new THREE.Group())),
    update: vi.fn(),
    squash: vi.fn(),
    thrown: vi.fn(),
    dispose: vi.fn(),
  })),
}));
vi.mock("../src/render/fx", () => ({ createFx: vi.fn(() => ({ poof: vi.fn(), bonk: vi.fn(), dust: vi.fn(), update: vi.fn() })) }));
vi.mock("../src/render/skillFx", () => ({ createSkillFx: vi.fn(() => ({ onEvent: vi.fn(), update: vi.fn(), reset: vi.fn() })) }));

function newMatch(seed: number): PayloadMatch {
  return createPayloadMatch(seed, pickPayloadTeams(seed, { id: YOU, nickname: "Player", character: "monkey" }), 0);
}

/** The fighters, and what they are drawn with. */
function setUp({ still = false } = {}) {
  const scene = new THREE.Scene();
  const fighters = createFighters(scene, { heightAt: () => 0 } as never, still);
  const made = <T>(create: (...args: never[]) => T) => vi.mocked(create).mock.results.map((r) => vi.mocked(r.value as T, true));
  return { scene, fighters, figures: () => made(createPlayers), fx: made(createFx)[0]!, skillFx: made(createSkillFx)[0]! };
}

describe("the fighters of the payload mode", () => {
  beforeEach(() => void vi.clearAllMocks());

  it("shows the player's team in blue and the rivals in red", () => {
    const { fighters } = setUp();
    const match = newMatch(1);
    fighters.update(match, 0, 0.1);
    const [drawn] = vi.mocked(createPlayers).mock.calls[0]!;
    expect(drawn.map((p) => p.slot)).toEqual(match.setups.map(({ team }) => (team === 0 ? 1 : 0)));
  });

  it("puts a mark under everyone's feet, in place of the ring that comes with today's figures", () => {
    const { fighters, figures } = setUp();
    const match = newMatch(1);
    fighters.update(match, 0, 0.1);
    const [drawn, whoBlinks] = vi.mocked(createPlayers).mock.calls[0]!;
    expect(drawn.map((p) => p.id)).not.toContain(whoBlinks);
    figures()[0]!.group.children.forEach((figure, i) => {
      const { id, team } = match.setups[i]!;
      const ring = new THREE.Mesh();
      figure.add(ring);
      const seen = figure.children.filter((o) => o.visible);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toHaveProperty("geometry", createMark(id === YOU ? "YOU" : team === 0 ? "TEAMMATE" : "RIVAL").geometry);
    });
  });

  it("puts a bubble around somebody who is back, for as long as nobody can shove them", () => {
    const { fighters, figures } = setUp();
    const match = newMatch(1);
    match.round.timeMs = 5000;
    match.round.players[4]!.protectedUntilMs = 5000 + PAYLOAD.PROTECTED_MS;
    /** Whose bubbles are there, this long after the return. */
    const bubbles = (sinceMs: number, phase: PayloadMatch["phase"] = "round") => {
      fighters.update({ ...match, phase, round: { ...match.round, timeMs: 5000 + sinceMs } }, 0, 0.1);
      const { geometry } = createBubble();
      return figures()[0]!.group.children.flatMap((figure, i) => figure.children.filter((o) => (o as THREE.Mesh).geometry === geometry && o.visible).map(() => i));
    };
    expect(bubbles(0)).toEqual([4]);
    expect(bubbles(PAYLOAD.PROTECTED_MS - 1)).toEqual([4]);
    expect(bubbles(PAYLOAD.PROTECTED_MS)).toEqual([]);
    expect(bubbles(0, "break")).toEqual([]);
  });

  it("keeps the figures for both rounds, and swaps them for the next match", () => {
    const { scene, fighters, figures } = setUp();
    const match = newMatch(1);
    fighters.update(match, 0, 0.1);
    fighters.update({ ...match, round: { ...match.round, pushing: 1 } }, 1, 0.1);
    expect(figures()).toHaveLength(1);
    // The model comes later, with bones.
    const model = new THREE.SkinnedMesh();
    model.bind(new THREE.Skeleton([new THREE.Bone()]));
    model.skeleton.computeBoneTexture();
    figures()[0]!.group.children[3]!.add(new THREE.Group().add(model));
    fighters.update(newMatch(2), 2, 0.1);
    const [old, now] = figures();
    expect(old!.dispose).toHaveBeenCalledTimes(1);
    expect(model.skeleton.boneTexture).toBeNull();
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

  it("a Ground Slam throws the rivals it hits, but not one in a shell", () => {
    const { fighters, figures, skillFx } = setUp();
    const match = newMatch(1);
    const [tank, hit, shelled] = match.round.players;
    Object.assign(shelled!, { character: "turtle", skillPhase: SkillPhase.ACTIVE, skillPhaseMs: 500 });
    fighters.update(match, 0, 0.1);
    fighters.show({ events: [{ type: "slamImpact", playerId: tank!.id, x: 2, z: 1, hitIds: [hit!.id, shelled!.id] }], match });
    expect(figures()[0]!.thrown.mock.calls).toEqual([[hit!.id, 2, 1]]);
    // The wave needs the players of this mode, to know who was hit.
    expect(skillFx.onEvent.mock.calls[0]![1].players).toBe(match.round.players);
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

  it.each([
    { still: false, clock: 12.3, squashed: 2 },
    { still: true, clock: 0, squashed: 0 },
  ])("moves the figures, or keeps still poses for whoever wants less motion: $still", ({ still, clock, squashed }) => {
    const { fighters, figures, skillFx, fx } = setUp({ still });
    const match = newMatch(1);
    const { players } = match.round;
    fighters.update(match, 12.3, 0.1);
    fighters.show({ events: [{ type: "hit", attackerId: players[0]!.id, victimId: players[1]!.id, strength: 7 }], match });
    expect(figures()[0]!.update).toHaveBeenCalledWith(players, players, 1, clock, 0.1, expect.anything());
    expect(skillFx.update).toHaveBeenCalledWith(expect.anything(), clock * 1000, 0.1);
    expect(figures()[0]!.squash).toHaveBeenCalledTimes(squashed);
    expect(fx.bonk).toHaveBeenCalledTimes(1); // the sparks always show the shove
  });
});
