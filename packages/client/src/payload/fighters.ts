/**
 * The six fighters, drawn with what today's mode has: its figures, the sparks of a shove, the rings and glows of
 * the skills, and a puff when somebody has fallen. Only the marks under their feet are this mode's own.
 */
import * as THREE from "three";
import { createMatch } from "@splash-sumo/shared";
import { isProtected, type PayloadMatch, type PayloadSetup } from "@splash-sumo/shared/src/payload";
import { createFx } from "../render/fx";
import { thrownBy } from "../render/groundSlam";
import { createPlayers, type PlayersView } from "../render/players";
import { createSkillFx } from "../render/skillFx";
import type { Floor } from "./floor";
import { createBubble, createMark } from "./marks";
import { YOU, type Moment } from "./solo";

/** Dust that shows on the light floor. */
const DUST = "#a89488";
/** The colors of today's four players: 1 is blue, 0 is red. */
const COLOR_OF_TEAM = [1, 0] as const;

export interface Fighters {
  /** Everyone at their place in this match. `seconds` keep the figures moving. */
  update(match: PayloadMatch, seconds: number, sinceLast: number): void;
  /** Shows what has just happened. */
  show(moment: Moment): void;
  /** Where this fighter's figure stands. */
  feet(id: string): THREE.Vector3;
}

/** With `still`, the figures keep still poses while they go around. */
export function createFighters(scene: THREE.Scene, floor: Floor, still: boolean): Fighters {
  const fx = createFx(scene);
  const skillFx = createSkillFx(scene, { lightFloor: true });
  /** The skill effects expect one of today's matches. This one has no rocks and no eruption. */
  const today = createMatch(0, []);
  let figures: PlayersView | undefined;
  let bubbles: THREE.Mesh[] = [];
  let teams: PayloadSetup[] | undefined;

  function enter({ setups, round }: PayloadMatch): void {
    if (figures) {
      scene.remove(figures.group);
      figures.dispose();
      // Each figure has bones of its own, which would stay in the graphics memory.
      figures.group.traverse((part) => part instanceof THREE.SkinnedMesh && part.skeleton.dispose());
    }
    // Nobody is "the player" for today's mode, so nobody gets its blinking ring.
    figures = createPlayers(round.players.map((p) => ({ ...p, slot: COLOR_OF_TEAM[p.team] })), "", (at) => fx.dust(at, DUST));
    bubbles = figures.group.children.map((figure, i) => {
      const { id, team } = round.players[i]!;
      const bubble = createBubble();
      figure.add(createMark(id === YOU ? "YOU" : team === 0 ? "TEAMMATE" : "RIVAL"), bubble);
      // Today's colored ring comes a bit later, together with the model. The mark is there instead.
      figure.addEventListener("childadded", ({ child }) => void (child.visible = false));
      return bubble;
    });
    scene.add(figures.group);
    teams = setups;
  }

  return {
    update(match, seconds, sinceLast) {
      if (match.setups !== teams) enter(match);
      const { players, timeMs } = match.round;
      const clock = still ? 0 : seconds;
      figures!.update(players, players, 1, clock, sinceLast, floor.heightAt);
      bubbles.forEach((bubble, i) => (bubble.visible = match.phase === "round" && isProtected(players[i]!, timeMs)));
      // Without those who are out: today's mode shows them as spirits.
      skillFx.update({ ...today, players: players.filter((p) => p.alive) }, clock * 1000, sinceLast);
      fx.update(sinceLast);
    },
    show({ events, match }) {
      const find = (id: string) => match.round.players.find((p) => p.id === id)!;
      for (const e of events) {
        if (e.type === "returned") continue;
        skillFx.onEvent(e, { ...today, players: match.round.players });
        if (e.type === "hit") {
          const [a, b] = [find(e.attackerId), find(e.victimId)];
          fx.bonk(new THREE.Vector3((a.x + b.x) / 2, 0, (a.z + b.z) / 2), e.strength);
          if (still) continue;
          figures?.squash(a.id, b.x - a.x, b.z - a.z);
          figures?.squash(b.id, a.x - b.x, a.z - b.z);
        } else if (e.type === "slamImpact") {
          for (const id of thrownBy(e, match.round.players)) figures?.thrown(id, e.x, e.z);
        } else if (e.type === "eliminated") {
          const { x, z } = find(e.playerId);
          fx.poof(new THREE.Vector3(x, 0, z));
        }
      }
    },
    feet: (id) => figures!.positionOf(id)!,
  };
}
