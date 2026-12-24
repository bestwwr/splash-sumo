// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Sound, SoundStatus } from "../src/audio/sound";
import { createSoundButton, createSoundControls } from "../src/ui/soundControl";
import { createSplashScreen } from "../src/ui/screens/splash";
import { createHud } from "../src/ui/hud";

function fake(status: SoundStatus = "off") {
  const cbs: Array<() => void> = [];
  const s = { on: status !== "off", music: true, effects: true };
  const f = { status, tapSpeaker: vi.fn(), setChannel: vi.fn((c: "music" | "effects", on: boolean) => ((s[c] = on), cbs.forEach((cb) => cb()))) };
  const sound = { ...f, status: () => f.status, settings: () => s, onChange: (cb: () => void) => void cbs.push(cb) } as unknown as Sound;
  return { sound, f, set: (v: SoundStatus) => ((f.status = v), cbs.forEach((cb) => cb())) };
}

describe("speaker button", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("names what a tap will do, and asks for a tap when the browser blocks sound", () => {
    const { sound, set } = fake();
    const b = createSoundButton(sound, { text: true });
    expect([b.getAttribute("aria-label"), b.textContent!.trim()]).toEqual(["Turn sound on", "Sound off"]);
    set("on");
    expect([b.getAttribute("aria-label"), b.textContent!.trim()]).toEqual(["Mute sound", "Sound on"]);
    set("blocked");
    expect([b.getAttribute("aria-label"), b.textContent!.trim()]).toEqual(["Tap for sound", "Tap for sound"]);
  });

  it("on the loading screen it never starts the game, by touch or by keyboard", () => {
    const { sound, f } = fake();
    const root = document.createElement("div");
    document.body.append(root);
    const onContinue = vi.fn();
    const button = createSoundButton(sound, { text: true });
    const splash = createSplashScreen(root, { onContinue, soundButton: button });
    splash.show();
    splash.ready();
    button.click();
    for (const key of ["Tab", "Enter", " "]) button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    expect(f.tapSpeaker).toHaveBeenCalledTimes(1);
    expect(onContinue).not.toHaveBeenCalled();
    root.querySelector<HTMLElement>(".splash-tap")!.click();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("works with a second finger while the first one steers, and counts that tap once", () => {
    const { sound, f } = fake();
    const b = createSoundButton(sound);
    b.dispatchEvent(new PointerEvent("pointerup", { isPrimary: false, bubbles: true }));
    b.click();
    expect(f.tapSpeaker).toHaveBeenCalledTimes(1);
  });

  it("Sound settings switches Music and Effects separately", () => {
    const { sound, f } = fake("on");
    const el = createSoundControls(sound);
    document.body.append(el);
    const panel = el.querySelector(".sound-panel")!;
    expect(panel.classList.contains("hidden")).toBe(true);
    el.querySelector<HTMLButtonElement>(".sound-settings")!.click();
    expect(panel.classList.contains("hidden")).toBe(false);
    const music = el.querySelector<HTMLButtonElement>('[data-channel="music"]')!;
    music.click();
    expect(f.setChannel).toHaveBeenCalledWith("music", false);
    expect(music.getAttribute("aria-checked")).toBe("false");
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(panel.classList.contains("hidden")).toBe(true);
  });
});

describe("match speaker", () => {
  it("sits directly left of the timer", () => {
    document.body.innerHTML = "";
    createHud(document.body, fake().sound);
    const group = document.querySelector(".hud-right")!;
    expect([...group.children].map((e) => e.className)).toEqual(["sound-btn", "timer"]);
  });
});
