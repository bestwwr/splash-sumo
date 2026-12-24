import { describe, expect, it } from "vitest";
import { allowedOrigin } from "../src/origins";

const LIVE = "https://bestwwr.github.io";
const STAGING = "https://splash-sumo-staging.best-ben-studio.workers.dev";
const PROD_SERVER = "https://splash-sumo.best-ben-studio.workers.dev";
const LOCAL = ["http://localhost:5173", "http://127.0.0.1:5173", "http://192.168.1.5:5173", "http://10.0.0.2", "http://172.20.1.1:5173"];
const check = (server: string, origin: string | null, local?: string) =>
  allowedOrigin(new Request(`${server}/rooms`, { headers: origin === null ? {} : { Origin: origin } }), local);

describe("allowedOrigin", () => {
  it("live server: the live site only", () => {
    expect(check(PROD_SERVER, LIVE)).toBe(LIVE);
    for (const o of [...LOCAL, STAGING, `${LIVE}.example.com`, "http://bestwwr.github.io", "null", null]) expect(check(PROD_SERVER, o)).toBeNull();
  });

  it("staging: also its own pages, not local ones", () => {
    expect(check(STAGING, STAGING)).toBe(STAGING);
    expect(check(STAGING, LOCAL[0]!)).toBeNull();
  });

  it("local development: also this computer and private network addresses", () => {
    for (const o of LOCAL) expect(check("http://localhost:8787", o, "on")).toBe(o);
    for (const o of ["http://172.32.0.1", "http://192.168.1.5.example.com", "https://example.com"]) expect(check("http://localhost:8787", o, "on")).toBeNull();
  });
});
