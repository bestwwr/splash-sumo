/** The speaker button and the small Music / Effects panel. Any number can be on screen; they all follow one Sound. */
import type { Sound } from "../audio/sound";

const ICON = `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
  <path fill="currentColor" d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5Z"/>
  <path class="sb-waves" d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>
  <path class="sb-slash" d="M3.5 3.5l17 17"/></svg>`;
const GEAR = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
  <path d="M4 7h7M17 7h3M4 17h3M13 17h7"/><circle cx="14" cy="7" r="2.6"/><circle cx="10" cy="17" r="2.6"/></svg>`;

const LABEL = { on: "Mute sound", off: "Turn sound on", blocked: "Tap for sound" } as const;
/** After a second-finger tap some browsers also send a click; count it once. */
const SAME_TAP_MS = 500;

/** 48 x 48 speaker. `text` adds "Sound off" / "Sound on" for the loading screen. */
export function createSoundButton(sound: Sound, o: { text?: boolean } = {}): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "sound-btn";
  b.innerHTML = `${ICON}<span class="sb-text"></span>`;
  const text = b.querySelector<HTMLSpanElement>(".sb-text")!;
  const render = () => {
    const s = sound.status();
    b.dataset.sound = s;
    b.setAttribute("aria-label", LABEL[s]);
    text.textContent = s === "blocked" ? LABEL.blocked : o.text ? (s === "on" ? "Sound on" : "Sound off") : "";
  };
  let lastTap = -Infinity;
  const tap = (e: Event) => {
    if (e.timeStamp - lastTap > SAME_TAP_MS) sound.tapSpeaker();
  };
  // Kept apart from the game: no movement, no skill, no "tap to play".
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    tap(e);
  });
  // While one thumb steers, a second finger's tap produces no click.
  b.addEventListener("pointerup", (e) => {
    e.stopPropagation();
    if (e.isPrimary) return;
    tap(e);
    lastTap = e.timeStamp;
  });
  sound.onChange(render);
  render();
  return b;
}

/** Speaker plus "Sound settings", for Home and the results screen. */
export function createSoundControls(sound: Sound): HTMLElement {
  const el = document.createElement("div");
  el.className = "sound-controls";
  el.innerHTML = `
    <button class="sound-settings" type="button" aria-label="Sound settings" aria-expanded="false">${GEAR}</button>
    <div class="sound-panel hidden" role="group" aria-label="Sound settings">
      <strong>Sound settings</strong>
      <button class="sound-switch" type="button" role="switch" data-channel="music"><span>Music</span><i></i></button>
      <button class="sound-switch" type="button" role="switch" data-channel="effects"><span>Effects</span><i></i></button>
      <small>Sound is off. Tap the speaker to hear it.</small>
    </div>`;
  el.prepend(createSoundButton(sound));
  const open = el.querySelector<HTMLButtonElement>(".sound-settings")!;
  const panel = el.querySelector<HTMLElement>(".sound-panel")!;
  const show = (on: boolean) => {
    panel.classList.toggle("hidden", !on);
    open.setAttribute("aria-expanded", String(on));
  };
  open.addEventListener("click", () => show(panel.classList.contains("hidden")));
  document.addEventListener("pointerdown", (e) => {
    if (!el.contains(e.target as Node)) show(false);
  });
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || panel.classList.contains("hidden")) return;
    show(false);
    open.focus();
  });
  const switches = [...el.querySelectorAll<HTMLButtonElement>(".sound-switch")];
  const channel = (b: HTMLElement) => b.dataset.channel as "music" | "effects";
  for (const b of switches) b.addEventListener("click", () => sound.setChannel(channel(b), !sound.settings()[channel(b)]));
  const render = () => {
    const s = sound.settings();
    for (const b of switches) b.setAttribute("aria-checked", String(s[channel(b)]));
    el.querySelector("small")!.classList.toggle("hidden", sound.status() !== "off");
  };
  sound.onChange(render);
  render();
  return el;
}
