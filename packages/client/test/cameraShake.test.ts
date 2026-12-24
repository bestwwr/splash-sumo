import { afterEach, describe, expect, it, vi } from "vitest";
import { SHAKE_DIP, SHAKE_S, createCameraShake } from "../src/render/cameraShake";

const FRAME = 1 / 60;
/** The camera's dip on every frame, for a little longer than one shake. */
function dips(shake: ReturnType<typeof createCameraShake>, seconds = SHAKE_S + 0.1): number[] {
  return Array.from({ length: Math.round(seconds / FRAME) }, () => shake.step(FRAME));
}

describe("camera shake", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stays at most a third as strong as the old one (0.075 m for a fall, 0.15 m for sudden death)", () => {
    expect(SHAKE_DIP.fall / 0.075).toBeLessThan(0.334);
    expect(SHAKE_DIP.suddenDeath / 0.15).toBeLessThan(0.334);
  });

  it("rests until something happens, then dips once and is back within the shake time", () => {
    const shake = createCameraShake();
    expect(dips(shake).every((d) => d === 0)).toBe(true);
    shake.start("suddenDeath");
    const d = dips(shake);
    const top = d.indexOf(Math.max(...d));
    expect(d[top]).toBeGreaterThan(SHAKE_DIP.suddenDeath * 0.9);
    expect(d[top]).toBeLessThanOrEqual(SHAKE_DIP.suddenDeath);
    // Up once, down once: no back and forth.
    d.forEach((v, i) => i > 0 && (i <= top ? expect(v).toBeGreaterThan(d[i - 1]!) : expect(v).toBeLessThanOrEqual(d[i - 1]!)));
    expect(d.slice(Math.ceil(SHAKE_S / FRAME) + 1).every((v) => v < 1e-9)).toBe(true);
  });

  it("glides: no frame jumps further than a third of the dip, and it lands softly", () => {
    const shake = createCameraShake();
    shake.start("suddenDeath");
    const d = [0, ...dips(shake)];
    const steps = d.slice(1).map((v, i) => Math.abs(v - d[i]!));
    expect(Math.max(...steps)).toBeLessThan(SHAKE_DIP.suddenDeath / 3);
    expect(steps[Math.floor(SHAKE_S / FRAME) - 1]).toBeLessThan(SHAKE_DIP.suddenDeath / 20);
  });

  it("never adds up: a second moment during a dip changes nothing", () => {
    const one = createCameraShake();
    const two = createCameraShake();
    one.start("fall");
    two.start("fall");
    const first = [one.step(0.05), two.step(0.05)];
    two.start("suddenDeath");
    two.start("fall");
    expect(first[0]).toBe(first[1]);
    expect(dips(two)).toEqual(dips(one));
  });

  it("does not move the camera with reduced motion, also when it is switched on later", () => {
    let reduce = false;
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: reduce && q.includes("prefers-reduced-motion: reduce") }));
    const shake = createCameraShake();
    shake.start("fall");
    expect(Math.max(...dips(shake))).toBeGreaterThan(0);
    reduce = true;
    shake.start("suddenDeath");
    expect(dips(shake).every((d) => d === 0)).toBe(true);
  });
});
