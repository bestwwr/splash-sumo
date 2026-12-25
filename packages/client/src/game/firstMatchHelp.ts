/**
 * First-match help: up to three short lines (move, skill, goal) in a new player's first match, and never again.
 * Timing lives in helpTimeline.ts and the line itself in ui/helpLine.ts; this joins them to the match.
 */
import * as THREE from "three";
import { Phase, SKILL_OF, SkillPhase, TileState, hexKey, worldToHex, type MatchState, type SimEvent } from "@splash-sumo/shared";
import { GUEST_MATCHES_KEY } from "../account/nudge";
import type { Progress } from "../account/progress";
import { SOLO_QUEUE_KEY } from "../account/soloQueue";
import type { ControlDevice, Controls } from "../input/input";
import { SKILL_INFO } from "../meta/catalog";
import type { KeyValueStorage } from "../meta/profile";
import { createHelpLine, type HelpSlot } from "../ui/helpLine";
import type { Hud } from "../ui/hud";
import { createHelpTimeline, type HelpStep } from "./helpTimeline";

export const HELP_SHOWN_KEY = "splashsumo.helpShown";
/** A rival this close (m) makes the last skill line worth showing. */
const RIVAL_NEAR_M = 3;
/** Heights (m) at which a floor tile is checked: its top, and where its front side meets the lava. */
const TILE_HEIGHTS = [0, -0.7];

export interface FirstMatchHelpDeps {
  root: HTMLElement;
  storage: KeyValueStorage | null;
  /** The account's saved progress, once it is known. */
  progress(): Progress | null;
  /** A card covers the whole game (turn your phone). */
  covered(): boolean;
}

export interface HelpMatch {
  localId: string;
  camera: THREE.Camera;
  hud: Pick<Hud, "bannerUp">;
  controls: Pick<Controls, "device">;
}

export interface HelpRun {
  events(events: readonly SimEvent[]): void;
  frame(f: { dtMs: number; state: MatchState; countingDown: boolean; steering: boolean }): void;
  stop(): void;
}

export interface FirstMatchHelp {
  /** Call before the match starts; null for everyone who has played before. */
  start(m: HelpMatch): HelpRun | null;
}

export function helpText(step: HelpStep, skill: string, device: ControlDevice): string {
  if (step === "goal") return "Shove rivals into the lava";
  if (step === "move") return device === "keys" ? "Move with WASD or arrows" : "Drag on the left to move";
  return device === "keys" ? `Press Space for ${skill}` : `Tap ${skill}`;
}

/** Best place first. */
export function helpSlots(step: HelpStep, device: ControlDevice, upright: boolean): readonly HelpSlot[] {
  if (device === "keys") return ["bottom", "left", "corner", "corner-folded", "top"];
  if (upright) return ["top", "corner-folded"];
  // A thumb on the stick takes the left side, so the goal can move to the right.
  return step === "skill" ? ["right", "corner", "corner-folded"] : ["left", "corner", "corner-folded", "right", "right-folded"];
}

/** Is this point of the screen over a floor tile that still stands? */
export function floorProbe(camera: THREE.Camera, state: MatchState): (x: number, y: number) => boolean {
  const standing = new Set(state.tiles.filter((t) => t.state !== TileState.GONE).map((t) => hexKey(t.q, t.r)));
  const eye = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
  const ray = new THREE.Vector3();
  return (x, y) => {
    ray.set((x / window.innerWidth) * 2 - 1, 1 - (y / window.innerHeight) * 2, 0.5).unproject(camera).sub(eye);
    if (ray.y >= 0) return false; // looking above the horizon
    return TILE_HEIGHTS.some((h) => {
      const k = (h - eye.y) / ray.y;
      const hex = worldToHex(eye.x + ray.x * k, eye.z + ray.z * k);
      return standing.has(hexKey(hex.q, hex.r));
    });
  };
}

export function createFirstMatchHelp(deps: FirstMatchHelpDeps): FirstMatchHelp {
  const line = createHelpLine(deps.root);
  /** Also kept here, for a browser without storage. */
  let used = false;

  function playedBefore(): boolean {
    const p = deps.progress();
    if (p && (p.totalXp > 0 || Object.values(p.fighters).some((f) => f.matches > 0))) return true;
    try {
      // The last two are written when a match ends, so they also know players from before this help existed.
      return [HELP_SHOWN_KEY, GUEST_MATCHES_KEY, SOLO_QUEUE_KEY].some((k) => (deps.storage?.getItem(k) ?? null) !== null);
    } catch {
      return false;
    }
  }

  function markUsed() {
    used = true;
    try {
      deps.storage?.setItem(HELP_SHOWN_KEY, "1");
    } catch {
      /* storage blocked: remembered until the page closes */
    }
  }

  return {
    start({ localId, camera, hud, controls }) {
      if (used || playedBefore()) return null;
      const timeline = createHelpTimeline();
      let opened = false;
      let over = false;
      let shown: HelpStep | null = null;
      let layout = "";

      function stop() {
        over = true;
        line.hide();
      }

      return {
        events(events) {
          for (const e of events) {
            if (e.type === "skillUsed" && e.playerId === localId) timeline.done("skill");
            else if (e.type === "eliminated" && e.byId === localId && e.playerId !== localId) timeline.done("goal");
          }
        },
        frame({ dtMs, state, countingDown, steering }) {
          if (over) return;
          const me = state.players.find((p) => p.id === localId);
          if (!me?.alive || me.fallingMs >= 0 || state.phase !== Phase.PLAYING || countingDown) {
            if (opened) stop();
            return;
          }
          const first = !opened;
          if (first) {
            opened = true;
            markUsed();
          }
          if (steering) timeline.done("move");

          const device = controls.device();
          const now = `${window.innerWidth} ${window.innerHeight} ${device}`;
          const moved = now !== layout;
          layout = now;
          const skill = SKILL_OF[me.character];
          const next = timeline.step({
            dtMs: first ? 0 : dtMs,
            blocked: hud.bannerUp() || deps.covered(),
            skillReady: me.skillCooldownMs <= 0 && me.skillPhase === SkillPhase.NONE,
            rivalNear: state.players.some((p) => p.id !== localId && p.alive && Math.hypot(p.x - me.x, p.z - me.z) <= RIVAL_NEAR_M),
            moved,
            fits: (s) =>
              line.show(
                helpText(s, SKILL_INFO[skill].name, device),
                helpSlots(s, device, window.innerHeight > window.innerWidth),
                floorProbe(camera, state),
              ),
          });
          if (next === null && shown !== null) line.hide();
          shown = next;
        },
        stop,
      };
    },
  };
}
