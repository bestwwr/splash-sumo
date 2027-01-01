import type * as THREE from "three";
import { CONFIG, cooldownOf, SKILL_OF, SkillPhase } from "@splash-sumo/shared";
import { isProtected, winnerOf, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import type { GameAnalytics } from "../analytics/analytics";
import type { Sound } from "../audio/sound";
import type { Controls, SkillButtonState } from "../input/input";
import { SKILL_INFO } from "../meta/catalog";
import { prefersReducedMotion } from "../ui/resultsMotion";
import { createSoundControls } from "../ui/soundControl";
import { createBuzz } from "./buzz";
import { createView, mapPoints, type Margins, type Shot, type View } from "./camera";
import { createClips } from "./clips";
import { createCounts } from "./counts";
import { createEndings } from "./endings";
import { createExamples } from "./examples";
import { createFighters } from "./fighters";
import { createFollow } from "./follow";
import { createGate } from "./gate";
import { createGoal } from "./goal";
import { createResult } from "./result";
import { backIn, createSigns } from "./signs";
import { createSoloMatches, YOU, type Me } from "./solo";
import { createSounds } from "./sounds";
import { createStage } from "./stage";
import { createTags } from "./tags";
import { createTub } from "./tub";
import { createWay } from "./way";
import "./signs.css";

/** Room for the signs above the map and for the thumbs below it, in screen points. */
const WHOLE_MAP = { upright: { left: 8, right: 8, top: 138, bottom: 170 }, sideways: { left: 24, right: 24, top: 60, bottom: 90 } };
/** The same around the tub and the player when the camera is close. */
const CLOSE = { upright: { left: 12, right: 12, top: 138, bottom: 170 }, sideways: { left: 70, right: 70, top: 62, bottom: 30 } };
/** The same around the player in the set-up, for the countdown, a line of help and the examples (signs.css). */
const IN_SETUP = { upright: { ...CLOSE.upright, top: 210, bottom: 205 }, sideways: { ...CLOSE.sideways, bottom: 110 } };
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
  analytics: GameAnalytics;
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
export function createPayload({ renderer, controls, ui, sound, analytics, player, onHome, onChangeFighter }: PayloadPage): () => void {
  const lessMotion = prefersReducedMotion();
  const matches = createSoloMatches(player, () => Math.floor(Math.random() * 2 ** 32));
  const counts = createCounts(analytics);
  const { tiles } = matches.frame().round;
  const stage = createStage(tiles, lessMotion);
  const tub = createTub();
  const gate = createGate(lessMotion);
  const way = createWay();
  const goal = createGoal();
  const clips = createClips();
  const endings = createEndings(tub, lessMotion, (ending) => sound.play(clips[ending]));
  stage.scene.add(tub.group, gate.group, way.group, goal.group, endings.group);
  const fighters = createFighters(stage.scene, stage.floor, lessMotion);
  const pageLayers = [...ui.children];
  const showExamples = createExamples(ui, controls.device);
  const showSigns = createSigns(ui);
  const showTags = createTags(ui, lessMotion); // behind the signs
  const showResult = createResult(ui, {
    highlights: matches.highlights,
    rematch() {
      sound.stopAll();
      counts.rematchClicked();
      matches.rematch();
      counts.start(matches.frame());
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
    } else shoot = createFollow(view, clearOfNotch(CLOSE[way]), clearOfNotch(EDGES), clearOfNotch(IN_SETUP[way]));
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
    counts.frame(match, ms, moments);
    // The clock stops with the round, but a tile that is sinking then still goes all the way down.
    sinceEnd = match.phase === "round" ? 0 : sinceEnd + ms;
    stage.floor.update(round.tiles, round.timeMs + sinceEnd);
    tub.place(round.tubAt);
    gate.show(match);
    way.show(match);
    goal.show(match);
    const seen = endings.update(match, ms / 1000);
    fighters.update(match, now / 1000, ms / 1000);
    showSigns(match);
    showExamples(match);
    playSounds(match, moments);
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
    counts.start(matches.frame());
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
 * The skill button is lit when the skill can be used. While the player is out, it counts the seconds until they come
 * back.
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
