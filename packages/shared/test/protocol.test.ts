import { describe, expect, it } from "vitest";
import { generateRoomCode, normalizeRoomCode, parseClientMsg, PROTOCOL_VERSION, ROOM_CODE_ALPHABET } from "../src/protocol";
import { createRng } from "../src/rng";
import { sanitizeNickname } from "../src/nickname";

describe("PROTOCOL_VERSION", () => {
  it("stays 2: the optional localDate is ignored by older servers, so no bump (no deploy-order trap)", () => {
    expect(PROTOCOL_VERSION).toBe(2);
  });
});

describe("room codes", () => {
  it("normalizes", () => {
    expect(normalizeRoomCode(" ab cd ")).toBe("ABCD");
    expect(normalizeRoomCode("AB1D")).toBeNull();
    expect(normalizeRoomCode("ABCDE")).toBeNull();
  });
  it("generates 4 alphabet chars from a fixed sequence", () => {
    const seq = [0, 0.5, 0.999999, 0.25];
    let i = 0;
    const code = generateRoomCode(() => seq[i++ % seq.length]!);
    expect(code).toHaveLength(4);
    for (const c of code) expect(ROOM_CODE_ALPHABET).toContain(c);
  });
  it("1000 seeded codes all normalize to themselves", () => {
    const rng = createRng(7);
    for (let i = 0; i < 1000; i++) {
      const c = generateRoomCode(rng);
      expect(normalizeRoomCode(c)).toBe(c);
    }
  });
});

describe("parseClientMsg", () => {
  it("accepts a valid input", () => {
    expect(parseClientMsg({ t: "in", seq: 3, dirX: 0.5, dirZ: -0.5, skill: true })).toEqual({
      t: "in", seq: 3, dirX: 0.5, dirZ: -0.5, skill: true,
    });
  });
  it("clamps direction and sanitizes NaN", () => {
    const m = parseClientMsg({ t: "in", seq: 1, dirX: 5, dirZ: 0, skill: false });
    expect(m).toMatchObject({ t: "in", dirX: 1, dirZ: 0 });
    const n = parseClientMsg({ t: "in", seq: 1, dirX: NaN, dirZ: 0, skill: false });
    expect(n).toMatchObject({ dirX: 0 });
  });
  it("rejects bad shapes", () => {
    expect(parseClientMsg({ t: "pick", character: "dragon" })).toBeNull();
    expect(parseClientMsg({ t: "diff", difficulty: "insane" })).toBeNull();
    expect(parseClientMsg({ seq: 1 })).toBeNull();
    expect(parseClientMsg("hi")).toBeNull();
    expect(parseClientMsg(null)).toBeNull();
    expect(parseClientMsg({ t: "in", seq: "1", dirX: 0, dirZ: 0, skill: false })).toBeNull();
    expect(parseClientMsg({ t: "nope" })).toBeNull();
  });
  it("accepts the other message kinds", () => {
    expect(parseClientMsg({ t: "pick", character: "monkey" })).toEqual({ t: "pick", character: "monkey" });
    expect(parseClientMsg({ t: "diff", difficulty: "hard" })).toEqual({ t: "diff", difficulty: "hard" });
    expect(parseClientMsg({ t: "start" })).toEqual({ t: "start" });
    expect(parseClientMsg({ t: "again" })).toEqual({ t: "again" });
    expect(parseClientMsg({ t: "leave" })).toEqual({ t: "leave" });
    expect(parseClientMsg({ t: "join", token: "abc", nickname: "Bo", character: "turtle" })).toEqual({
      t: "join", token: "abc", nickname: "Bo", character: "turtle",
    });
    expect(parseClientMsg({ t: "join", token: "abc", nickname: "Bo", character: "x" })).toBeNull();
    const base = { t: "join", token: "abc", nickname: "Bo", character: "turtle" };
    expect(parseClientMsg({ ...base, accessToken: "jwt" })).toEqual({ ...base, accessToken: "jwt" });
    expect(parseClientMsg({ ...base, accessToken: 5 })).toBeNull();
    expect(parseClientMsg({ ...base, accessToken: "x".repeat(4096) })).not.toBeNull();
    expect(parseClientMsg({ ...base, accessToken: "x".repeat(4097) })).toBeNull();
    expect(parseClientMsg({ ...base, localDate: "2026-11-30" })).toEqual({ ...base, localDate: "2026-11-30" });
    expect(parseClientMsg({ ...base, accessToken: "jwt", localDate: "2026-11-30" })).toEqual({
      ...base, accessToken: "jwt", localDate: "2026-11-30",
    });
    // An invalid date never rejects the join: the field is dropped and the server uses the UTC date.
    for (const bad of ["30/11/2026", 20261130, "2026-02-30", "2026-13-45", "0000-00-00", "2026-11-31", "2026-1-05"]) {
      expect(parseClientMsg({ ...base, localDate: bad })).toEqual(base);
    }
    expect(parseClientMsg({ ...base, localDate: "2028-02-29" })).toEqual({ ...base, localDate: "2028-02-29" });
    expect(parseClientMsg({ ...base, accessToken: "jwt", localDate: "2026-02-30" })).toEqual({ ...base, accessToken: "jwt" });
  });
});

describe("sanitizeNickname (shared)", () => {
  it("strips, trims, truncates, falls back", () => {
    expect(sanitizeNickname("  Bob<script>  ", () => "R")).toBe("Bobscript");
    expect(sanitizeNickname("abcdefghijklmnop", () => "R")).toBe("abcdefghijkl");
    expect(sanitizeNickname("!!!", () => "R")).toBe("R");
  });
});
