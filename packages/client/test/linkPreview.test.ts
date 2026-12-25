// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import index from "../index.html?raw";
import manifestText from "../public/manifest.webmanifest?raw";

const LIVE = "https://bestwwr.github.io/splash-sumo/";
const page = new DOMParser().parseFromString(index, "text/html");
const card = (name: string) => page.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute("content") ?? "";
/** Every picture in public/, by file name, as a data URL. */
const pictures = Object.fromEntries(
  Object.entries(import.meta.glob<string>("../public/*.{jpg,png}", { eager: true, query: "?inline", import: "default" })).map(([path, data]) => [path.split("/").pop()!, data]),
);

function read(name: string): { size: string; bytes: number } {
  const raw = atob(pictures[name]!.split(",")[1]!);
  const n = (at: number) => raw.charCodeAt(at) * 256 + raw.charCodeAt(at + 1);
  if (raw.startsWith("\x89PNG")) return { size: `${n(18)}x${n(22)}`, bytes: raw.length };
  let at = 2; // JPEG: walk its blocks to the one that holds the size
  while (raw.charCodeAt(at + 1) < 0xc0 || raw.charCodeAt(at + 1) > 0xc2) at += 2 + n(at + 2);
  return { size: `${n(at + 7)}x${n(at + 5)}`, bytes: raw.length };
}

describe("shared links", () => {
  it("show a title, a short text and a large picture at its full live address", () => {
    expect(card("og:title")).toBe("Splash Sumo");
    expect(card("og:description")).toBe(card("description"));
    expect(card("og:description").length).toBeLessThanOrEqual(100);
    expect(card("twitter:card")).toBe("summary_large_image");
    expect(card("og:image")).toBe(`${LIVE}splash-sumo-share.jpg`);
    expect(card("og:image:alt")).not.toBe("");
    const { size, bytes } = read("splash-sumo-share.jpg");
    expect(size).toBe(`${card("og:image:width")}x${card("og:image:height")}`);
    expect(size).toBe("1200x630");
    expect(bytes).toBeLessThan(300_000); // some chat apps skip larger pictures
  });

  it("name no fixed page address, so a room invite keeps its room", () => {
    expect(page.querySelector('meta[property="og:url"], link[rel="canonical"]')).toBeNull();
  });

  it("the page itself never loads the shared picture", () => {
    expect([...page.querySelectorAll("[src], [href]")].some((e) => /splash-sumo-share/.test(e.outerHTML))).toBe(false);
    const code = import.meta.glob<string>("../src/**/*.{ts,css}", { eager: true, query: "?raw", import: "default" });
    expect(Object.values(code).filter((text) => text.includes("splash-sumo-share"))).toEqual([]);
  });
});

describe("home-screen icon", () => {
  it("exists in the sizes the page and the manifest name", () => {
    const apple = page.querySelector('link[rel="apple-touch-icon"]')!;
    expect(read(apple.getAttribute("href")!.slice(1)).size).toBe(apple.getAttribute("sizes"));
    const manifest = JSON.parse(manifestText) as { name: string; start_url: string; icons: { src: string; sizes: string }[] };
    expect(manifest).toMatchObject({ name: "Splash Sumo", start_url: "./" });
    expect(manifest.icons.map((i) => i.sizes)).toContain("512x512");
    for (const icon of manifest.icons) expect(read(icon.src).size).toBe(icon.sizes);
  });
});
