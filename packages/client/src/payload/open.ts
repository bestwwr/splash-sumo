import type * as THREE from "three";
import { cooldownOf, SKILL_OF, SkillPhase } from "@splash-sumo/shared";
import { isProtected, type PayloadFighter, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import type { Controls, SkillButtonState } from "../input/input";
import { SKILL_INFO } from "../meta/catalog";
import { prefersReducedMotion } from "../ui/resultsMotion";
import { createView, mapPoints } from "./camera";
import { createFighters } from "./fighters";
import { createSoloMatches, YOU } from "./solo";
import { createStage } from "./stage";
import { createTub } from "./tub";

/** Room for the clock above the map and for the thumbs below it, in screen points. */
const UPRIGHT = { left: 8, right: 8, top: 96, bottom: 170 };
const SIDEWAYS = { left: 24, right: 24, top: 52, bottom: 90 };

export interface PayloadPage {
  /** The page's own renderer. The mode has a scene of its own. */
  renderer: THREE.WebGLRenderer;
  controls: Controls;
  /** The element that holds what lies above the picture. */
  ui: HTMLElement;
  player: { nickname: string; character: PayloadFighter };
}

/** Opens the payload mode: one player and five bots, match after match, until the page is closed. */
export function openPayload({ renderer, controls, ui, player }: PayloadPage): void {
  const matches = createSoloMatches(player, () => Math.floor(Math.random() * 2 ** 32));
  const { tiles } = matches.frame().round;
  const stage = createStage(tiles, { sparks: !prefersReducedMotion() });
  const tub = createTub();
  stage.scene.add(tub.group);
  const fighters = createFighters(stage.scene, stage.floor);
  const showCountdown = createCountdown(ui);
  controls.setEnabled(true);

  const points = mapPoints(tiles);
  let view = createView(window.innerWidth, window.innerHeight);
  /** The whole map, from a camera that stands still. */
  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    const { left, right, top, bottom } = height > width ? UPRIGHT : SIDEWAYS;
    view = createView(width, height);
    stage.look(
      view,
      view.fit(points, {
        left: left + covered("l"),
        right: right + covered("r"),
        top: top + covered("t"),
        bottom: bottom + covered("b"),
      }),
    );
  }
  window.addEventListener("resize", resize);
  resize();

  let last = performance.now();
  let sinceEnd = 0;
  function frame(now: number) {
    requestAnimationFrame(frame);
    const ms = Math.min(Math.max(0, now - last), 250); // a page in the background does not play on
    last = now;
    for (const moment of matches.advance(ms, view.steer(controls.read()))) fighters.show(moment);

    const match = matches.frame();
    const { round } = match;
    // The clock stops with the round, but a tile that is sinking then still goes all the way down.
    sinceEnd = match.phase === "round" ? 0 : sinceEnd + ms;
    stage.floor.update(round.tiles, round.timeMs + sinceEnd);
    tub.place(round.tubAt);
    fighters.update(match, now / 1000, ms / 1000);
    showCountdown(matches.countdown());
    controls.setSkillState(skillState(match));
    stage.update(now / 1000);
    renderer.render(stage.scene, stage.camera);
  }
  requestAnimationFrame(frame);
}

/** How much of the screen a notch or a round corner covers at this edge (--safe-… in style.css). */
function covered(edge: "l" | "r" | "t" | "b"): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--safe-${edge}`)) || 0;
}

/** The skill button is lit when the skill can be used and, as in today's game, also in the countdown. */
export function skillState({ phase, round }: PayloadMatch): SkillButtonState {
  const me = round.players.find((p) => p.id === YOU)!;
  const skill = SKILL_OF[me.character];
  const canAct = phase === "round" && me.alive && me.fallingMs < 0 && !isProtected(me, round.timeMs);
  return {
    label: SKILL_INFO[skill].name,
    cooldownFrac: me.skillCooldownMs / cooldownOf(skill),
    ready: canAct && me.skillCooldownMs <= 0 && me.skillPhase === SkillPhase.NONE,
  };
}

/** The big number in the middle of the screen before a round. */
function createCountdown(ui: HTMLElement): (count: number | "GO!" | null) => void {
  const text = document.createElement("div");
  text.className = "center-text";
  text.style.pointerEvents = "none";
  ui.append(text);
  let shown: number | "GO!" | null = null;
  return (count) => {
    if (count === shown) return;
    shown = count;
    text.textContent = count === null ? "" : String(count);
    text.classList.remove("pop");
    void text.offsetWidth; // lets the animation start again
    if (count !== null) text.classList.add("pop");
  };
}
