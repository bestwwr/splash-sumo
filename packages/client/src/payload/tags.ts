/** Small labels above the fighters: "YOU", and "1 s" on a new bubble. They have the same size wherever the camera is. */
import * as THREE from "three";
import { isProtected, type PayloadFighter, type PayloadMatch } from "@splash-sumo/shared/src/payload";
import { YOU } from "./solo";

/** From the feet to just above the head (m). */
const HEAD: Record<PayloadFighter, number> = { elephant: 1.6, turtle: 1.45, monkey: 1.3 };

/** `feet` says where a fighter stands. */
export type ShowTags = (match: PayloadMatch, feet: (id: string) => THREE.Vector3, camera: THREE.Camera) => void;

export function createTags(ui: HTMLElement): ShowTags {
  const layer = document.createElement("div");
  layer.className = "pl-tags";
  ui.prepend(layer); // behind the buttons
  const tags = new Map<string, ReturnType<typeof createTag>>();
  const place = new THREE.Vector3();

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
    return { tag, safe };
  }

  return ({ phase, round }, feet, camera) => {
    camera.updateMatrixWorld();
    for (const p of round.players) {
      if (!tags.has(p.id)) tags.set(p.id, createTag(p.id));
      const { tag, safe } = tags.get(p.id)!;
      safe.hidden = !(phase === "round" && isProtected(p, round.timeMs));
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
