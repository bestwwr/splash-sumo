import type * as THREE from "three";
import { CONFIG, cooldownOf, SKILL_OF, SkillPhase } from "@splash-sumo/shared";
import { isProtected, winnerOf, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import type { Sound } from "../audio/sound";
import type { Controls, SkillButtonState } from "../input/input";
import { SKILL_INFO } from "../meta/catalog";
import { prefersReducedMotion } from "../ui/resultsMotion";
import { createSoundControls } from "../ui/soundControl";
import { createBuzz } from "./buzz";
import { createView, mapPoints, type Margins, type Shot, type View } from "./camera";
import { createClips } from "./clips";
import { createEndings } from "./endings";
import { createFighters } from "./fighters";
import { createFollow } from "./follow";
import { createGoal } from "./goal";
import { createResult } from "./result";
import { backIn, createSigns } from "./signs";
import { createSoloMatches, YOU, type Me } from "./solo";
import { createSounds } from "./sounds";
import { createStage } from "./stage";
import { createTags } from "./tags";
import { createTub } from "./tub";
import "./signs.css";

/** Room for the signs above the map and for the thumbs below it, in screen points. */
const WHOLE_MAP = { upright: { left: 8, right: 8, top: 138, bottom: 170 }, sideways: { left: 24, right: 24, top: 60, bottom: 90 } };
/** The same around the tub and the player when the camera is close. */
const CLOSE = { upright: { left: 12, right: 12, top: 138, bottom: 170 }, sideways: { left: 70, right: 70, top: 62, bottom: 30 } };
const EDGES = { left: 0, right: 0, top: 0, bottom: 0 };
/** The card with the result comes when one has seen the ending. Without motion, there is less to see (s). */
const RESULT_AFTER = 2.4;
const RESULT_AFTER_STILL = CONFIG.RESULTS_DELAY_MS / 1000;

export interface PayloadPage {
  /** The page's own renderer. The mode has a scene of its own. */
  renderer: THREE.WebGLRenderer;
  controls: Controls;
  /** The element that holds what lies above the picture. */
  ui: HTMLElement;
  sound: Sound;
  player(): Me;
  /** Where the card after a match leads to, apart from the rematch. The mode is closed by then. */
  onHome(): void;
  onChangeFighter(): void;
}

/**
 * Gets the payload mode ready, once for the whole visit, and returns what opens it: one player and five bots,
 * rematch after rematch, until the player goes back to the menus. The next time it goes on from there, so the bots
 * still know how well the player does.
 */
export function createPayload({ renderer, controls, ui, sound, player, onHome, onChangeFighter }: PayloadPage): () => void {
  const lessMotion = prefersReducedMotion();
  const matches = createSoloMatches(player, () => Math.floor(Math.random() * 2 ** 32));
  const { tiles } = matches.frame().round;
  const stage = createStage(tiles, lessMotion);
  const tub = createTub();
  const goal = createGoal();
  const clips = createClips();
  const endings = createEndings(tub, lessMotion, (ending) => sound.play(clips[ending]));
  stage.scene.add(tub.group, goal.group, endings.group);
  const fighters = createFighters(stage.scene, stage.floor, lessMotion);
  const pageLayers = [...ui.children];
  const showSigns = createSigns(ui);
  const showTags = createTags(ui, lessMotion); // behind the signs
  const showCountdown = createCountdown(ui);
  const showResult = createResult(ui, {
    highlights: matches.highlights,
    rematch() {
      sound.stopAll();
      matches.rematch();
    },
    changeFighter: () => leave(onChangeFighter),
    home: () => leave(onHome),
  });
  const playSounds = createSounds(sound, clips);
  const buzz = createBuzz();
  const speaker = createSoundControls(sound);
  speaker.classList.add("pl-sound");
  ui.append(speaker);
  const layers = [...ui.children].filter((layer) => !pageLayers.includes(layer));

  const points = mapPoints(tiles);
  let view!: View;
  let shoot!: (match: PayloadMatch, seconds: number) => Shot;
  function resize() {
    const { innerWidth: width, innerHeight: height } = window;
    const way = height > width ? "upright" : "sideways";
    view = createView(width, height);
    if (lessMotion) {
      const wholeMap = view.fit(points, clearOfNotch(WHOLE_MAP[way]));
      shoot = () => wholeMap;
    } else shoot = createFollow(view, clearOfNotch(CLOSE[way]), clearOfNotch(EDGES));
  }
  renderer.compile(stage.scene, stage.camera); // also what shows up later, so that nothing stutters then

  let next = 0;
  let last = 0;
  let sinceEnd = 0;
  function frame(now: number) {
    next = requestAnimationFrame(frame);
    const ms = Math.min(Math.max(0, now - last), 250); // a page in the background does not play on
    last = now;
    const moments = matches.advance(ms, view.steer(controls.read()));
    for (const moment of moments) {
      fighters.show(moment);
      buzz(moment.events);
    }

    const match = matches.frame();
    const { round } = match;
    // The clock stops with the round, but a tile that is sinking then still goes all the way down.
    sinceEnd = match.phase === "round" ? 0 : sinceEnd + ms;
    stage.floor.update(round.tiles, round.timeMs + sinceEnd);
    tub.place(round.tubAt);
    goal.show(match);
    const seen = endings.update(match, ms / 1000);
    fighters.update(match, now / 1000, ms / 1000);
    showSigns(match);
    showCountdown(matches.countdown());
    playSounds(match, moments, matches.countdown());
    const isWon = winnerOf(match) !== null;
    showResult(match, isWon && seen >= (lessMotion ? RESULT_AFTER_STILL : RESULT_AFTER));
    controls.setEnabled(!isWon); // the thumb now has buttons to tap where the stick was
    controls.setSkillState(skillState(match));
    stage.look(view, shoot(match, ms / 1000));
    showTags(match, fighters.feet, stage.camera);
    stage.update(now / 1000);
    renderer.render(stage.scene, stage.camera);
  }

  function leave(goOn: () => void) {
    cancelAnimationFrame(next);
    window.removeEventListener("resize", resize);
    for (const layer of layers) layer.classList.add("hidden");
    sound.stopAll();
    goOn();
  }

  return () => {
    matches.rematch(); // the first time, a match is waiting already
    for (const layer of layers) layer.classList.remove("hidden");
    window.addEventListener("resize", resize);
    resize();
    last = performance.now();
    next = requestAnimationFrame(frame);
  };
}

/** The margins, and at each edge what a notch or a round corner covers (--safe-… in style.css). */
function clearOfNotch({ left, right, top, bottom }: Margins): Margins {
  const style = getComputedStyle(document.documentElement);
  const covered = (edge: "l" | "r" | "t" | "b") => parseFloat(style.getPropertyValue(`--safe-${edge}`)) || 0;
  return { left: left + covered("l"), right: right + covered("r"), top: top + covered("t"), bottom: bottom + covered("b") };
}

/**
 * The skill button is lit when the skill can be used and, as in today's game, also in the countdown. While the
 * player is out, it counts the seconds until they come back.
 */
export function skillState(match: PayloadMatch): SkillButtonState {
  const { phase, round } = match;
  const me = round.players.find((p) => p.id === YOU)!;
  const skill = SKILL_OF[me.character];
  const canAct = phase === "round" && me.alive && me.fallingMs < 0 && !isProtected(me, round.timeMs);
  return {
    label: backIn(match) > 0 ? String(backIn(match)) : SKILL_INFO[skill].name,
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
