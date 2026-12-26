// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadProfile, type Profile } from "../src/meta/profile";
import { createSetupScreen } from "../src/ui/screens/setup";

/** The map picker. `loaded` says how the loading of the payload mode ends. */
function openPicker({ canLoad = true, create = createSetupScreen } = {}) {
  let profile: Profile = { ...loadProfile(null, () => "Player"), difficulty: "hard" };
  const setProfile = vi.fn((p: Profile) => void (profile = p));
  const onFight = vi.fn();
  const open = vi.fn();
  const loads: Array<(open: () => void) => void> = [];
  const loadPayload = vi.fn(() => new Promise<() => void>((done) => loads.push(done)));
  const root = document.createElement("div");
  const screen = create(root, { getProfile: () => profile, setProfile, onBack: vi.fn(), onFight, ...(canLoad && { loadPayload }) });
  screen.show();
  const texts = (selector: string) => [...root.querySelectorAll(selector)].map((el) => el.textContent);
  const maps = () => texts(".setup-map .setup-name");
  const picked = () => [...texts(".setup-map.selected .setup-name"), ...texts('.setup-map[aria-pressed="true"] .setup-name')];
  const pick = (name: string) => [...root.querySelectorAll<HTMLElement>(".setup-card")].find((card) => card.textContent!.includes(name))!.click();
  const fight = root.querySelector<HTMLButtonElement>(".setup-fight")!;
  const loaded = async () => {
    loads.shift()!(open);
    await Promise.resolve().then();
  };
  return { screen, root, texts, maps, picked, pick, fight, setProfile, onFight, open, loadPayload, loaded };
}

describe("the map of the payload mode in the picker", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("stands next to the volcano, with a picture of its own", () => {
    const { root, maps, picked } = openPicker();
    expect(maps()).toEqual(["Volcano", "Big Splash", "Coming soon"]);
    expect(picked()).toEqual(["Volcano", "Volcano"]);
    const [volcano, bigSplash] = [...root.querySelectorAll(".setup-map svg.setup-face")].map((face) => face.innerHTML);
    expect(bigSplash).toMatch(/^<path /);
    expect(bigSplash).not.toBe(volcano);
  });

  it("can be picked, and the profile does not hear of it", () => {
    const { texts, picked, pick, setProfile } = openPicker();
    pick("Big Splash");
    expect(picked()).toEqual(["Big Splash", "Big Splash"]);
    expect(texts(".setup-check")).toHaveLength(2); // the map and the fighter
    // The bots of this mode look for the right level on their own.
    expect(texts(".setup-diff")).toEqual(["3 vs 3 · They adjust to you"]);

    pick("Volcano");
    expect(picked()).toEqual(["Volcano", "Volcano"]);
    expect(texts(".setup-diff")).toEqual(["Easy", "Medium", "✓ Hard"]);
    expect(setProfile).not.toHaveBeenCalled();
  });

  it("loads the mode once and then opens it", async () => {
    const { pick, fight, onFight, open, loadPayload, loaded } = openPicker();
    pick("Big Splash");
    expect(loadPayload).not.toHaveBeenCalled();
    fight.click();
    expect(fight.textContent).toBe("Loading…");
    fight.click();
    expect(loadPayload).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();

    open.mockImplementation(() => expect([fight.textContent, fight.disabled]).toEqual(["FIGHT!", false]));
    await loaded();
    expect(open).toHaveBeenCalledOnce();
    expect(onFight).not.toHaveBeenCalled();
  });

  it("leaves the volcano to today's match", () => {
    const { pick, fight, onFight, loadPayload } = openPicker();
    pick("Big Splash");
    pick("Volcano");
    fight.click();
    expect(onFight).toHaveBeenCalledOnce();
    expect(loadPayload).not.toHaveBeenCalled();
  });

  it.each<[string, (picker: ReturnType<typeof openPicker>) => void]>([
    ["went back", ({ screen }) => screen.hide()],
    ["went back and came again", ({ screen }) => (screen.hide(), screen.show())],
    ["picked the volcano", ({ pick }) => pick("Volcano")],
    ["picked another fighter", ({ pick }) => pick("Ember Dash")],
  ])("does not open for whoever %s while it was loading", async (_, goOn) => {
    const picker = openPicker();
    picker.pick("Big Splash");
    picker.fight.click();
    goOn(picker);
    await picker.loaded();
    expect(picker.open).not.toHaveBeenCalled();

    picker.screen.show();
    expect([picker.fight.textContent, picker.fight.disabled]).toEqual(["FIGHT!", false]);
  });

  it("is still picked after a match", async () => {
    const { screen, picked, pick, fight, open, loaded } = openPicker();
    open.mockImplementation(() => screen.hide());
    pick("Big Splash");
    fight.click();
    await loaded();
    screen.show();
    expect(picked()).toEqual(["Big Splash", "Big Splash"]);
    pick("Ember Dash");
    fight.click();
    await loaded();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("is not there when nobody can load it", () => {
    expect(openPicker({ canLoad: false }).maps()).toEqual(["Volcano", "Coming soon", "Coming soon"]);
  });

  it.each([
    ["is not in the live build", "prod", ["Volcano", "Coming soon", "Coming soon"]],
    ["is not in the build of a pull request", "pr", ["Volcano", "Coming soon", "Coming soon"]],
    ["is in the test build", "staging", ["Volcano", "Big Splash", "Coming soon"]],
  ])("%s", async (_, build, maps) => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("VITE_APP_ENV", build);
    vi.resetModules();
    const { createSetupScreen: create } = await import("../src/ui/screens/setup");
    expect(openPicker({ create }).maps()).toEqual(maps);
  });
});
