import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { SLOT_COLORS } from "../src/render/fighters";
import { createPlateLayout, createStarPlates, GAP, PLATE, type Figure, type Standing } from "../src/render/starPlates";

const FRAME = 1000 / 60;

/** A fighter of 40 x 60 px with the top of the head at (x, top). */
function fighter(slot: number, x: number, top: number, more: Partial<Figure> = {}): Figure {
  return { slot, x, y: top, left: x - 20, right: x + 20, top, bottom: top + 60, stars: 0, ...more };
}
const dizzy = (slot: number, x: number, top: number, more: Partial<Figure> = {}) => fighter(slot, x, top, { stars: 3, ...more });
/** The bottom edge of each plate in one picture, by slot. */
function bottoms(...figures: Figure[]) {
  return Object.fromEntries(createPlateLayout().place(figures, FRAME).map((p) => [p.slot, p.top + PLATE.height]));
}

describe("where the plates are", () => {
  it("rule 4: centered on the owner, 4 px above the top, also when the tail sticks out to one side", () => {
    const [plate] = createPlateLayout().place([dizzy(0, 200, 300, { left: 120 })], FRAME);
    expect(plate).toEqual({ slot: 0, stars: 3, x: 200, top: 300 - 4 - 21 });
  });

  it("rule 5: lifted to 4 px above a fighter it would cover, at the same x", () => {
    const [plate] = createPlateLayout().place([dizzy(0, 200, 300), fighter(1, 215, 260)], FRAME);
    expect(plate).toEqual({ slot: 0, stars: 3, x: 200, top: 260 - 4 - 21 });
  });
  it("rule 5: also over the next fighter, if the first way up leads there", () => {
    expect(bottoms(dizzy(0, 200, 300), fighter(1, 215, 260), fighter(2, 190, 205))).toEqual({ 0: 201 });
  });
  it("rule 5: not lifted for a fighter beside it, or one whose feet are higher", () => {
    expect(bottoms(dizzy(0, 200, 300), fighter(1, 200 + 21 + 20, 290), fighter(2, 200, 200))).toEqual({ 0: 296 });
  });
  it("rule 5: it starts going up as soon as the gap is less than 4 px, without a jump", () => {
    expect(bottoms(dizzy(0, 200, 300), fighter(1, 200, 300))).toEqual({ 0: 296 });
    expect(bottoms(dizzy(0, 200, 300), fighter(1, 200, 299))).toEqual({ 0: 295 });
  });

  it("rule 6: the higher number stays below, the other one is 2 px above it", () => {
    expect(bottoms(dizzy(0, 200, 300), dizzy(3, 230, 300, { left: 222, right: 250 }))).toEqual({ 3: 296, 0: 296 - 21 - 2 });
  });
  it("rule 6: four in a heap make a tower in order, every plate at the x of its owner", () => {
    const plates = createPlateLayout().place([0, 1, 2, 3].map((slot) => dizzy(slot, 200 + slot, 300)), FRAME);
    expect(plates.map((p) => [p.slot, p.x, p.top + PLATE.height])).toEqual([[0, 200, 227], [1, 201, 250], [2, 202, 273], [3, 203, 296]]);
  });
  it("rule 6: every plate keeps its own count", () => {
    const plates = createPlateLayout().place([dizzy(0, 200, 300, { stars: 1 }), dizzy(1, 205, 300, { stars: 3 }), dizzy(2, 210, 300, { stars: 2 })], FRAME);
    expect(plates.map((p) => [p.slot, p.stars])).toEqual([[0, 1], [1, 3], [2, 2]]);
  });
  it("no plates side by side are moved", () => {
    expect(bottoms(dizzy(0, 200, 300, { left: 190, right: 210 }), dizzy(1, 242, 300, { left: 232, right: 252 }))).toEqual({ 0: 296, 1: 296 });
  });

  it("the screen edge: a plate stops 4 px inside, even if it then covers a fighter", () => {
    const [plate] = createPlateLayout().place([dizzy(0, 200, 60), fighter(1, 200, 12)], FRAME);
    expect(plate!.top).toBe(4);
  });
  it("the screen edge: two plates there still do not cover each other, and keep their order", () => {
    const plates = createPlateLayout().place([dizzy(0, 200, 20), dizzy(2, 210, 20), dizzy(3, 205, 22)], FRAME);
    expect(plates.map((p) => [p.slot, p.top])).toEqual([[0, 4], [2, 27], [3, 50]]);
  });
});

describe("no jumping", () => {
  /** The bottom of the plate of player 1 in every frame. */
  function play(seconds: number, others: (ms: number) => Figure[], own: (ms: number) => Partial<Figure> = () => ({})) {
    const layout = createPlateLayout();
    return Array.from({ length: seconds * 60 }, (_, i) => layout.place([dizzy(0, 200, 300, own(i * FRAME)), ...others(i * FRAME)], FRAME).find((p) => p.slot === 0)!.top + PLATE.height);
  }
  const jumps = (bottoms: number[]) => bottoms.filter((b, i) => i > 0 && Math.abs(b - bottoms[i - 1]!) > 3).length;

  it("two fighters at the edge of touching: the plate goes up once and stays", () => {
    // 2 px over the edge and back, 7 times a second and then only once in 2 seconds.
    for (const period of [140, 2000]) {
      const seen = play(6, (ms) => [fighter(1, 241 + 2 * Math.sin((ms / period) * 2 * Math.PI), 260)]);
      expect(jumps(seen)).toBe(1);
      expect(seen.at(-1)).toBe(256);
    }
  });
  it("the same with the feet of a fighter behind", () => {
    expect(jumps(play(6, (ms) => [fighter(1, 200, 215 + 2 * Math.sin(ms / 50))]))).toBe(1);
  });
  it("the same with another plate", () => {
    const narrow = (x: number) => ({ left: x - 8, right: x + 8 });
    const seen = play(6, (ms) => [dizzy(1, 242 + 2 * Math.sin(ms / 50), 300, narrow(242))], () => narrow(200));
    expect(jumps(seen)).toBe(1);
  });
  it("fighters who run past each other again and again do not make it go down in between", () => {
    expect(jumps(play(3, (ms) => [fighter(1, ms % 200 < 100 ? 200 : 300, 260)]))).toBe(0);
  });
  it("when the other one has gone, it is back down a third of a second later", () => {
    const seen = play(2, (ms) => [fighter(1, ms < 1000 ? 210 : 300, 260)]);
    const down = seen.findIndex((b, i) => i > 60 && b > 290) * FRAME - 1000;
    expect(down).toBeGreaterThan(250);
    expect(down).toBeLessThan(350);
    expect(seen.at(-1)).toBe(296);
  });
  it("it never waits with going up, also not while it is waiting to go down", () => {
    const seen = play(2, (ms) => (ms < 1000 ? [fighter(1, 210, 260)] : [fighter(1, 300, 260), fighter(2, 200, 245)]));
    expect(seen[61]).toBe(241);
  });
  it("goes along when the other one moves a little lower", () => {
    const seen = play(1, (ms) => [fighter(1, 210, 260 + ms / 50, { y: 260 + ms / 50 })]);
    expect(jumps(seen)).toBe(0);
    expect(seen.at(-1)).toBeCloseTo(256 + 59 * FRAME / 50, 5);
  });
  it("does not bob with a head that nods, and never covers it", () => {
    const top = (ms: number) => 300 + 5 * Math.sin((ms / 300) * 2 * Math.PI);
    const seen = play(2, () => [], (ms) => ({ y: 300, top: top(ms) })).slice(60);
    expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(5);
    seen.forEach((b, i) => expect(b).toBeLessThanOrEqual(top((i + 60) * FRAME) - GAP.head + 1e-9));
  });
});

describe("on the screen", () => {
  const SCREENS = [[390, 844], [1280, 720]] as const;
  /** Stars over fighters who are a box of 0.9 x 1.5 x 0.9 m. */
  function show(width: number, height: number, standing: Array<Partial<Standing>>) {
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 100);
    camera.position.set(0, 15, 10);
    camera.lookAt(0, 0, 0);
    const parent = new THREE.Group();
    const everyone = standing.map((s, i) => ({ id: `p${i}`, slot: i, stars: 3, x: 0, z: 0, height: 1.5, ...s }));
    const corners = ({ x, z }: Standing) => [-0.45, 0.45].flatMap((dx) => [0, 1.5].flatMap((y) => [-0.45, 0.45].map((dz) => new THREE.Vector3(x + dx, y, z + dz))));
    const outlines = { outline: (id: string, visit: (p: THREE.Vector3) => void) => corners(everyone.find((s) => s.id === id)!).forEach(visit) };
    const plates = createStarPlates(parent, (stars) => Object.assign(new THREE.Texture(), { name: `stars-${stars}` }));
    plates.place(everyone, outlines, camera, height, FRAME);
    parent.updateMatrixWorld(true);
    const px = (p: THREE.Vector3) => (p.project(camera), { x: ((p.x + 1) / 2) * width, y: ((1 - p.y) / 2) * height });
    /** The edges of a layer in px. */
    const edges = (o: THREE.Object3D) => {
      const at = ((o as THREE.Mesh).geometry as THREE.BufferGeometry).getAttribute("position");
      const points = Array.from({ length: at.count }, (_, i) => px(new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld)));
      const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
      return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    };
    const shown = parent.children.filter((o) => o.visible);
    return { shown, edges, place: () => plates.place(everyone, outlines, camera, height, FRAME), everyone, plates, tops: everyone.map((s) => Math.min(...corners(s).map((p) => px(p).y))), axis: everyone.map((s) => px(new THREE.Vector3(s.x, s.height, s.z)).x) };
  }

  it.each(SCREENS)("rules 1, 2 and 4 at %d x %d: 42 x 21 px, a 2 px rim, stars of 36 x 15 px in the middle, 4 px over the head", (width, height) => {
    const { shown, edges, tops, axis } = show(width, height, [{ x: 2, z: -3 }]);
    expect(shown).toHaveLength(1);
    const [rim, face, stars] = shown[0]!.children.map(edges) as [ReturnType<typeof edges>, ReturnType<typeof edges>, ReturnType<typeof edges>];
    for (const [layer, w, h] of [[rim, 42, 21], [face, 38, 17], [stars, 36, 15]] as const) {
      expect(layer.right - layer.left).toBeCloseTo(w, 3);
      expect(layer.bottom - layer.top).toBeCloseTo(h, 3);
      expect((layer.left + layer.right) / 2).toBeCloseTo(axis[0]!, 3);
      expect((layer.top + layer.bottom) / 2).toBeCloseTo(tops[0]! - 4 - 21 / 2, 3);
    }
  });

  it("rule 3: each rim has the color of the ring of its owner, on a dark plate, and in front of everything", () => {
    const { shown } = show(1280, 720, [0, 1, 2, 3].map((i) => ({ x: i * 2 - 3 })));
    const material = (o: THREE.Object3D) => (o as THREE.Mesh).material as THREE.MeshBasicMaterial;
    const colors = shown.map((g) => g.children.slice(0, 2).map((o) => `#${material(o).color.getHexString()}`));
    expect(colors).toEqual(expect.arrayContaining(["#ff4d4d", "#3fa7ff", "#5bd85b", "#ffd23f"].map((c) => [c, "#1b182c"])));
    expect(SLOT_COLORS).toEqual(["#ff4d4d", "#3fa7ff", "#5bd85b", "#ffd23f"]);
    for (const o of shown.flatMap((g) => g.children)) expect(material(o)).toMatchObject({ depthTest: false, toneMapped: false, opacity: 1 });
  });

  it("only who has stars has a plate, and it goes with the last star", () => {
    const { shown, everyone, place, plates } = show(390, 844, [{}, { stars: 0, x: 2 }]);
    expect(shown).toHaveLength(1);
    everyone[0]!.stars = 0;
    place();
    expect(shown[0]!.visible).toBe(false);
    everyone[0]!.stars = 1;
    place();
    expect(shown[0]!.visible).toBe(true);
    plates.reset();
    expect(shown[0]!.visible).toBe(false);
  });
});
