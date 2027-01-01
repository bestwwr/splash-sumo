/** Small labels above the fighters: "YOU", and "1 s" on a new bubble. They have the same size wherever the camera is. */
import * as THREE from "three";
import { CONFIG, SkillPhase } from "@splash-sumo/shared";
import { isProtected, type PayloadFighter, type PayloadMatch, type PayloadPlayer } from "@splash-sumo/shared/src/payload";
import { YOU } from "./solo";

/** From the feet to just above the head (m). */
const HEAD: Record<PayloadFighter, number> = { elephant: 1.6, turtle: 1.45, monkey: 1.3 };

/** In a Ground Slam, Magma Tank rises into the "YOU" of the player. It is away from here to here (ms after the tap). */
const GONE = [80, 150] as const;
const BACK = [CONFIG.SLAM_WINDUP_MS, CONFIG.SLAM_WINDUP_MS + 70] as const;

/** `feet` says where a fighter stands. */
export type ShowTags = (match: PayloadMatch, feet: (id: string) => THREE.Vector3, camera: THREE.Camera) => void;

/** With `still`, nobody rises, so "YOU" stays. */
export function createTags(ui: HTMLElement, still = false): ShowTags {
  const layer = document.createElement("div");
  layer.className = "pl-tags";
  ui.prepend(layer); // behind the buttons
  const tags = new Map<string, ReturnType<typeof createTag>>();
  const place = new THREE.Vector3();
  const slamFade = createSlamFade();

  function createTag(id: string) {
    const tag = document.createElement("div");
    const you = document.createElement("span");
    const safe = document.createElement("span");
    tag.className = "pl-tag";
    you.className = "pl-you";
    you.textContent = "YOU";
    you.hidden = id !== YOU;
    safe.className = "pl-safe";
    safe.textContent = "1 s";
    tag.append(you, safe);
    layer.append(tag);
    return { tag, you, safe };
  }

  return ({ phase, round }, feet, camera) => {
    camera.updateMatrixWorld();
    for (const p of round.players) {
      if (!tags.has(p.id)) tags.set(p.id, createTag(p.id));
      const { tag, you, safe } = tags.get(p.id)!;
      safe.hidden = !(phase === "round" && isProtected(p, round.timeMs));
      if (p.id === YOU && !still) you.style.opacity = slamFade(p).toFixed(2);
      tag.hidden = !p.alive || p.fallingMs >= 0 || (p.id !== YOU && safe.hidden);
      if (tag.hidden) continue;
      place.copy(feet(p.id));
      place.y += HEAD[p.character as PayloadFighter];
      place.project(camera);
      const left = ((1 + place.x) / 2) * innerWidth;
      const top = ((1 - place.y) / 2) * innerHeight;
      tag.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px) translate(-50%, -100%)`;
    }
  };
}

/** How much of "YOU" can be seen, from 0 to 1. A slam that is called off brings it back at once. */
function createSlamFade(): (p: PayloadPlayer) => number {
  let slams = false;
  return (p) => {
    const ms = CONFIG.SLAM_COOLDOWN_MS - p.skillCooldownMs;
    if (p.skillPhase === SkillPhase.WINDUP) slams = true;
    else if (ms < BACK[0] || ms >= BACK[1]) slams = false;
    if (!slams) return 1;
    return ms < BACK[0] ? 1 - THREE.MathUtils.smoothstep(ms, ...GONE) : THREE.MathUtils.smoothstep(ms, ...BACK);
  };
}
