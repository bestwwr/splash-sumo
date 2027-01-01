import { describe, expect, it } from "vitest";
import { CONFIG, Phase, type ClientMsg, type ServerMsg } from "@splash-sumo/shared";
import { RoomLogic, isOversizedMessage, type Outgoing } from "../src/room";

function makeRoom() {
  let n = 0;
  const room = new RoomLogic("ABCD", { random: () => 0.25, randomSeed: () => 1234 + n++ }, 0);
  let now = 0;
  const log: Outgoing[] = [];
  const send = (conn: string, msg: ClientMsg | unknown): Outgoing[] => {
    const out = room.message(conn, msg, now);
    log.push(...out);
    return out;
  };
  const join = (conn: string, token: string, nickname = "Nick", localDate?: string): Outgoing[] => {
    room.connect(conn, now);
    return send(conn, { t: "join", token, nickname, character: "elephant", ...(localDate ? { localDate } : {}) });
  };
  /** Advance the fake clock by ms, ticking every TICK_MS; returns everything emitted. */
  const run = (ms: number): Outgoing[] => {
    const out: Outgoing[] = [];
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + CONFIG.TICK_MS);
      out.push(...room.tick(now));
    }
    log.push(...out);
    return out;
  };
  return { room, send, join, run, log, now: () => now, advance: (ms: number) => (now += ms) };
}

const msgsTo = (out: Outgoing[], to: string, t: string): ServerMsg[] =>
  out.flatMap((o) => ("msg" in o && (o.to === to || o.to === "all") && o.msg.t === t ? [o.msg] : []));
const snaps = (out: Outgoing[]) => out.flatMap((o) => ("msg" in o && o.msg.t === "snap" ? [o.msg] : []));
const closes = (out: Outgoing[]) => out.flatMap((o) => ("close" in o ? [o] : []));
const lastLobby = (out: Outgoing[]) => {
  const l = out.filter((o) => "msg" in o && o.msg.t === "lobby").pop();
  return l && "msg" in l && l.msg.t === "lobby" ? l.msg : null;
};

function startedRoom(humans = 2) {
  const h = makeRoom();
  for (let i = 1; i <= humans; i++) h.join(`c${i}`, `tok${i}`);
  const out = h.send("c1", { t: "start" });
  return { ...h, startOut: out };
}

describe("lobby", () => {
  it("join sends welcome to the joiner and lobby to all; nickname sanitized; host is first joiner", () => {
    const h = makeRoom();
    const out = h.join("c1", "tok1", "  <b>Bob</b>  ");
    expect(msgsTo(out, "c1", "welcome")).toEqual([{ t: "welcome", you: "p1", code: "ABCD" }]);
    const lobby = lastLobby(out)!;
    expect(lobby.hostId).toBe("p1");
    expect(lobby.members.map((m) => m.nickname)).toEqual(["bBobb"]);
    const out2 = h.join("c2", "tok2", "");
    expect(lastLobby(out2)!.members[1]!.nickname.length).toBeGreaterThan(0);
    expect(lastLobby(out2)!.hostId).toBe("p1");
  });

  it("rejects a 5th human with FULL and a join during a match with IN_PROGRESS", () => {
    const h = makeRoom();
    for (let i = 1; i <= 4; i++) h.join(`c${i}`, `tok${i}`);
    expect(h.room.joinable()).toEqual({ ok: false, code: "FULL" });
    expect(closes(h.join("c5", "tok5"))).toEqual([{ close: "c5", code: "FULL" }]);
    h.send("c1", { t: "start" });
    expect(h.room.joinable()).toEqual({ ok: false, code: "IN_PROGRESS" });
    expect(closes(h.join("c6", "tok6"))).toEqual([{ close: "c6", code: "IN_PROGRESS" }]);
    h.run(3100);
    expect(closes(h.join("c7", "tok7"))).toEqual([{ close: "c7", code: "IN_PROGRESS" }]);
  });

  it("same token on a second conn replaces the first", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    const out = h.join("c2", "tok1");
    expect(closes(out)).toEqual([{ close: "c1", code: "REPLACED" }]);
    expect(msgsTo(out, "c2", "welcome")).toEqual([{ t: "welcome", you: "p1", code: "ABCD" }]);
    expect(lastLobby(out)!.members).toHaveLength(1);
    expect(h.room.disconnect("c1", h.now())).toEqual([]);
    expect(lastLobby(h.send("c2", { t: "diff", difficulty: "hard" }))!.difficulty).toBe("hard");
  });

  it("rejects over-long tokens and ignores invalid messages without throwing", () => {
    const h = makeRoom();
    h.room.connect("c1", 0);
    expect(h.send("c1", { t: "join", token: "x".repeat(65), nickname: "a", character: "elephant" })).toEqual([]);
    expect(h.send("c1", "garbage")).toEqual([]);
    expect(h.send("c1", { t: "nope" })).toEqual([]);
    expect(h.send("c1", { t: "start" })).toEqual([]); // not joined
  });

  it("diff and start from non-host are ignored; pick only in LOBBY", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    h.join("c2", "tok2");
    expect(h.send("c2", { t: "diff", difficulty: "hard" })).toEqual([]);
    expect(h.send("c2", { t: "start" })).toEqual([]);
    expect(h.room.joinable()).toEqual({ ok: true });
    const out = h.send("c2", { t: "pick", character: "turtle" });
    expect(lastLobby(out)!.members[1]!.character).toBe("turtle");
    h.send("c1", { t: "start" });
    expect(h.send("c2", { t: "pick", character: "monkey" })).toEqual([]);
  });

  it("host leaving the lobby passes host to the next oldest", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    h.join("c2", "tok2");
    h.join("c3", "tok3");
    const out = h.room.disconnect("c1", h.now());
    const l = lastLobby(out)!;
    expect(l.members.map((m) => m.id)).toEqual(["p2", "p3"]);
    expect(l.hostId).toBe("p2");
  });
});

describe("match", () => {
  it("a ~200 ms timer stall is fully caught up, so match time keeps pace with real time", () => {
    const h = startedRoom(1);
    h.run(3300); // countdown done, playing
    const before = snaps(h.run(100)).pop()!.timeMs;
    h.advance(200); // the timer doesn't fire for 200 ms
    const out = h.room.tick(h.now());
    const after = snaps(out).pop()!.timeMs;
    expect(after - before).toBeGreaterThanOrEqual(200 - CONFIG.TICK_MS);
  });

  it("start from host sends 4 setups, then countdown -> playing with snaps every ~50ms", () => {
    const h = startedRoom(2);
    const start = msgsTo(h.startOut, "c1", "start")[0] as Extract<ServerMsg, { t: "start" }>;
    expect(start.setups.map((s) => s.id)).toEqual(["p1", "p2", "bot1", "bot2"]);
    expect(start.setups.map((s) => s.isBot)).toEqual([false, false, true, true]);
    expect(start.countdownMs).toBe(3000);
    expect(lastLobby(h.startOut)!.phase).toBe(Phase.COUNTDOWN);

    const cd = h.run(2900);
    expect(snaps(cd).every((s) => s.phase === Phase.COUNTDOWN)).toBe(true);
    expect(snaps(cd)[0]!.tiles).toHaveLength(91);
    expect(snaps(cd)[0]!.tick).toBe(0);
    const after = h.run(300);
    expect(snaps(after).some((s) => s.phase === Phase.PLAYING)).toBe(true);
    const play = snaps(h.run(1000));
    expect(play.length).toBeGreaterThanOrEqual(19);
    expect(play.length).toBeLessThanOrEqual(21);
    expect(play.every((s) => s.tiles.length < 91)).toBe(true);
    expect(play[play.length - 1]!.tick).toBeGreaterThan(play[0]!.tick);
  });

  it("applies input, ignores stale seq, reports lastProcessedSeq", () => {
    const h = startedRoom(1);
    h.run(3100);
    h.send("c1", { t: "in", seq: 5, dirX: 1, dirZ: 0, skill: false });
    h.send("c1", { t: "in", seq: 3, dirX: -1, dirZ: 0, skill: false }); // stale
    const s = snaps(h.run(500));
    const p = s[s.length - 1]!.players[0]!;
    expect(p.lastProcessedSeq).toBe(5);
    expect(p.vx).toBeGreaterThan(0);
  });

  it("counts a tap once, also when its press and release arrive in the same tick", () => {
    const h = startedRoom(1);
    let seq = 0;
    const tap = () => [true, false].forEach((skill) => h.send("c1", { t: "in", seq: ++seq, dirX: 0, dirZ: 0, skill }));
    const uses = (ms: number) => snaps(h.run(ms)).flatMap((s) => s.events).filter((e) => e.type === "skillUsed" && e.playerId === "p1").length;
    uses(2000);
    tap();
    expect(uses(1500), "a tap in the countdown is over when the match starts").toBe(0);
    tap();
    expect(uses(500)).toBe(1);
    tap();
    expect(uses(CONFIG.SLAM_COOLDOWN_MS), "a tap while the skill recharges does not wait").toBe(0);
  });

  it("rate-limits inputs and kicks sustained abuse", () => {
    const h = startedRoom(1);
    h.run(3100);
    for (let i = 1; i <= 45; i++) h.send("c1", { t: "in", seq: i, dirX: 0, dirZ: 1, skill: false });
    const s = snaps(h.run(100));
    expect(s[s.length - 1]!.players[0]!.lastProcessedSeq).toBe(CONFIG.NET_SERVER_MSG_MAX_PER_SEC);

    let seq = 100;
    let kicked: Outgoing[] = [];
    for (let sec = 0; sec < 7 && kicked.length === 0; sec++) {
      for (let i = 0; i < 60; i++) h.send("c1", { t: "in", seq: seq++, dirX: 0, dirZ: 1, skill: false });
      kicked = closes(h.run(1000));
      kicked.push(...closes(h.log.splice(0)));
    }
    expect(kicked.some((c) => "code" in c && c.code === "KICKED")).toBe(true);
  });

  it("host disconnecting mid-match: slot goes bot-driven and host passes on", () => {
    const h = startedRoom(2);
    h.run(3100);
    const out = h.room.disconnect("c1", h.now());
    const l = lastLobby(out)!;
    expect(l.hostId).toBe("p2");
    expect(l.members.find((m) => m.id === "p1")!.connected).toBe(false);
    const a = snaps(h.run(100)).pop()!.players[0]!;
    const b = snaps(h.run(1500)).pop()!.players[0]!;
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(0);
  });

  it("gives the same place back for the whole match, but not after Leave", () => {
    const h = startedRoom(2);
    h.run(3100);
    h.room.disconnect("c1", h.now());
    h.run(20_000);
    expect(snaps(h.run(100)).pop()!.phase).toBe(Phase.PLAYING);
    const out = h.join("c9", "tok1");
    expect(msgsTo(out, "c9", "welcome")).toEqual([{ t: "welcome", you: "p1", code: "ABCD" }]);
    expect(lastLobby(out)!.members.find((m) => m.id === "p1")!.connected).toBe(true);
    h.send("c9", { t: "in", seq: 1, dirX: 1, dirZ: 0, skill: false });
    expect(snaps(h.run(300)).pop()!.players[0]!.lastProcessedSeq).toBe(1);

    h.send("c9", { t: "leave" });
    expect(closes(h.join("c10", "tok1"))).toEqual([{ close: "c10", code: "IN_PROGRESS" }]);
  });

  it("runs to RESULTS with a final snap carrying result; again returns to LOBBY", () => {
    const h = startedRoom(1);
    let all: Outgoing[] = [];
    for (let i = 0; i < 400 && !snaps(all).some((s) => s.phase === Phase.RESULTS); i++) all = all.concat(h.run(1000));
    const fin = snaps(all).filter((s) => s.phase === Phase.RESULTS);
    expect(fin).toHaveLength(1);
    expect(fin[0]!.result).not.toBeNull();
    expect(h.run(1000)).toEqual([]);
    const out = h.send("c1", { t: "again" });
    const l = lastLobby(out)!;
    expect(l.phase).toBe(Phase.LOBBY);
    expect(l.members.map((m) => m.id)).toEqual(["p1"]);
    expect(h.room.needsTicking()).toBe(false);
  });
});

describe("fix round 1", () => {
  it("rate-limits every message type; flood of picks does not broadcast; pre-join/invalid flood kicks", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    let lobbies = 0;
    for (let i = 0; i < 45; i++) lobbies += h.send("c1", { t: "pick", character: "turtle" }).length;
    expect(lobbies).toBe(CONFIG.NET_SERVER_MSG_MAX_PER_SEC - 1); // join used 1 of the allowed messages this second
    h.room.connect("x", h.now());
    let kicked = false;
    for (let sec = 0; sec < 7 && !kicked; sec++) {
      for (let i = 0; i < 60; i++) kicked ||= closes(h.room.message("x", "junk", h.now())).length > 0;
      h.advance(1000);
    }
    expect(kicked).toBe(true);
  });

  it("rejoin mid-match resyncs only that conn with start then a full snap", () => {
    const h = startedRoom(2);
    h.run(3100);
    h.room.disconnect("c1", h.now());
    h.run(500);
    const out = h.join("c9", "tok1");
    const mine = out.filter((o) => "msg" in o && o.to === "c9").map((o) => ("msg" in o ? o.msg : null)!);
    const i = mine.findIndex((m) => m.t === "start");
    expect(i).toBeGreaterThan(-1);
    const st = mine[i] as Extract<ServerMsg, { t: "start" }>;
    expect(st.countdownMs).toBe(0);
    expect(st.setups).toHaveLength(4);
    const sn = mine[i + 1] as Extract<ServerMsg, { t: "snap" }>;
    expect(sn.t).toBe("snap");
    expect(sn.tiles).toHaveLength(91);
    expect(out.filter((o) => "msg" in o && o.to !== "c9" && (o.msg.t === "snap" || o.msg.t === "start"))).toEqual([]);
  });

  it("rejoin during countdown reports remaining countdown", () => {
    const h = startedRoom(2);
    h.run(1000);
    h.room.disconnect("c2", h.now());
    const out = h.join("c9", "tok2");
    const st = msgsTo(out, "c9", "start")[0] as Extract<ServerMsg, { t: "start" }>;
    expect(st.countdownMs).toBeGreaterThan(1900);
    expect(st.countdownMs).toBeLessThan(2100);
  });

  it("stale input does not survive disconnect/rejoin or REPLACED takeover", () => {
    const h = startedRoom(2);
    h.run(3100);
    h.send("c1", { t: "in", seq: 5, dirX: 1, dirZ: 0, skill: false });
    h.room.disconnect("c1", h.now());
    h.run(200);
    h.join("c9", "tok1");
    const after = snaps(h.run(300)).pop()!.players[0]!;
    expect(after.lastProcessedSeq).toBe(0);
    h.send("c9", { t: "in", seq: 2, dirX: 1, dirZ: 0, skill: false });
    h.join("c10", "tok1"); // REPLACED
    expect(snaps(h.run(300)).pop()!.players[0]!.lastProcessedSeq).toBe(0);
  });

  it("allows joining during RESULTS; member shows up after again", () => {
    const h = startedRoom(1);
    for (let i = 0; i < 400 && !h.room.joinable().ok; i++) h.run(1000);
    expect(h.room.joinable()).toEqual({ ok: true });
    const out = h.join("c2", "tok2");
    expect(closes(out)).toEqual([]);
    const l = lastLobby(h.send("c1", { t: "again" }))!;
    expect(l.phase).toBe(Phase.LOBBY);
    expect(l.members.map((m) => m.id)).toEqual(["p1", "p2"]);
  });

  it("a room nobody ever joined dies after 30s", () => {
    const h = makeRoom();
    expect(h.room.needsTicking()).toBe(false);
    expect(h.room.isDead(29_999)).toBe(false);
    expect(h.room.isDead(30_000)).toBe(true);
  });
});

describe("empty room", () => {
  it("is dead exactly 30s after everybody pressed Leave", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    expect(h.room.isDead(CONFIG.NET_IDLE_ROOM_MS - 1)).toBe(false);
    const t = h.now();
    h.send("c1", { t: "leave" });
    expect(h.room.needsTicking()).toBe(false);
    expect(h.room.isDead(t + 29_999)).toBe(false);
    expect(h.room.isDead(t + 30_000)).toBe(true);
  });

  it("waits 5 minutes for a player whose connection dropped, also when a friend came and left meanwhile", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    h.room.disconnect("c1", h.now()); // the maker is in another app, sending the link
    expect(h.room.isDead(CONFIG.NET_AWAY_ROOM_MS - 1)).toBe(false);
    expect(h.room.isDead(CONFIG.NET_AWAY_ROOM_MS)).toBe(true);
    h.advance(60_000);
    expect(closes(h.join("c2", "tok2"))).toEqual([]);
    h.send("c2", { t: "leave" });
    expect(h.room.isDead(CONFIG.NET_AWAY_ROOM_MS - 1)).toBe(false);
    h.advance(60_000);
    const l = lastLobby(h.join("c3", "tok1"))!;
    expect(l.members).toHaveLength(1);
    expect(h.room.isDead(CONFIG.NET_AWAY_ROOM_MS)).toBe(false);
  });
});

describe("final review fixes", () => {
  const finish = (h: ReturnType<typeof startedRoom>): Outgoing[] => {
    let all: Outgoing[] = [];
    for (let i = 0; i < 400 && !snaps(all).some((s) => s.phase === Phase.RESULTS); i++) all = all.concat(h.run(1000));
    return all;
  };

  it("I1: rejoin during RESULTS replays matchEnd in the full snap", () => {
    const h = startedRoom(2);
    h.run(3100);
    h.room.disconnect("c2", h.now());
    finish(h);
    const out = h.join("c9", "tok2");
    const sn = msgsTo(out, "c9", "snap")[0] as Extract<ServerMsg, { t: "snap" }>;
    expect(sn.phase).toBe(Phase.RESULTS);
    expect(sn.events.map((e) => e.type)).toEqual(["matchEnd"]);
    expect(sn.result).not.toBeNull();
  });

  it("I2: a friend who joined during RESULTS gets no start/snap on reconnect", () => {
    const h = startedRoom(1);
    finish(h);
    h.join("c2", "tok2");
    h.room.disconnect("c2", h.now());
    const out = h.join("c3", "tok2");
    expect(msgsTo(out, "c3", "start")).toEqual([]);
    expect(msgsTo(out, "c3", "snap")).toEqual([]);
    expect(lastLobby(out)!.phase).toBe(Phase.RESULTS);
  });

  it("I3: a silent connection stops steering after NET_SILENT_INPUT_MS and resumes on the next message", () => {
    const h = startedRoom(1);
    h.run(3100);
    h.send("c1", { t: "in", seq: 7, dirX: 0.15, dirZ: 0, skill: false });
    h.run(CONFIG.NET_SILENT_INPUT_MS - 200);
    const moving = snaps(h.run(200)).pop()!.players[0]!;
    expect(Math.abs(moving.vx)).toBeGreaterThan(0.01);
    const later = snaps(h.run(500)).pop()!.players[0]!;
    expect(later.alive).toBe(true);
    expect(Math.abs(later.vx)).toBeLessThan(Math.abs(moving.vx));
    expect(later.lastProcessedSeq).toBe(7);
    // still connected (no bot takeover): the next message is honoured
    h.send("c1", { t: "in", seq: 8, dirX: 0.15, dirZ: 0, skill: false });
    const back = snaps(h.run(300)).pop()!.players[0]!;
    expect(back.lastProcessedSeq).toBe(8);
  });

  it("only seated players keep a room alive", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    h.room.connect("quiet", h.now());
    h.advance(CONFIG.NET_IDLE_ROOM_MS - 1);
    h.send("quiet", { t: "nonsense" });
    expect(h.room.isDead(CONFIG.NET_IDLE_ROOM_MS)).toBe(true);
    h.send("quiet", { t: "join", token: "tok2", nickname: "B", character: "elephant" });
    expect(h.room.isDead(CONFIG.NET_IDLE_ROOM_MS)).toBe(false);
  });

  it("closes connections that never join, counted from the leave for someone who left; players stay", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    h.join("c2", "tok2");
    h.room.connect("quiet", 0);
    h.advance(5000);
    h.send("c2", { t: "leave" });
    expect(h.room.dropUnjoined(CONFIG.NET_JOIN_TIMEOUT_MS - 1)).toEqual([]);
    expect(closes(h.room.dropUnjoined(CONFIG.NET_JOIN_TIMEOUT_MS)).map((c) => c.close)).toEqual(["quiet"]);
    expect(closes(h.room.dropUnjoined(5000 + CONFIG.NET_JOIN_TIMEOUT_MS)).map((c) => c.close)).toEqual(["c2"]);
    expect(h.room.dropUnjoined(CONFIG.NET_IDLE_ROOM_MS)).toEqual([]);
    expect(h.room.memberTokenFor("c1")).toBe("tok1");
  });

  it("caps unjoined connections by closing the oldest; full rooms still take reconnects and second tabs", () => {
    const h = startedRoom(4);
    h.room.disconnect("c4", h.now());
    for (let i = 0; i < CONFIG.NET_MAX_UNJOINED_CONNS; i++) {
      expect(h.room.connect(`w${i}`, h.now())).toEqual([]);
      h.advance(10);
    }
    // c4 comes back inside the reconnect window, then c1 opens a second tab
    expect(closes(h.join("c4b", "tok4")).map((c) => c.close)).toEqual([]);
    expect(h.room.memberTokenFor("c4b")).toBe("tok4");
    expect(closes(h.join("c1b", "tok1"))).toEqual([{ close: "c1", code: "REPLACED" }]);
    expect(h.room.memberTokenFor("c1b")).toBe("tok1");
    // the reconnects took the places of the two longest-waiting connections, no player's
    expect(h.send("w0", { t: "join", token: "x", nickname: "", character: "elephant" })).toEqual([]);
    expect(closes(h.send("w2", { t: "join", token: "x", nickname: "", character: "elephant" }))).toEqual([{ close: "w2", code: "IN_PROGRESS" }]);
    expect(h.room.memberTokenFor("c2")).toBe("tok2");
  });

  it("I5: LOBBY and RESULTS rooms die after NET_IDLE_ROOM_MS without messages; matches do not", () => {
    const h = makeRoom();
    h.join("c1", "tok1");
    const t = h.now();
    expect(h.room.isDead(t + CONFIG.NET_IDLE_ROOM_MS - 1)).toBe(false);
    expect(h.room.isDead(t + CONFIG.NET_IDLE_ROOM_MS)).toBe(true);
    h.send("c1", { t: "pick", character: "turtle" });
    h.advance(CONFIG.NET_IDLE_ROOM_MS - 1);
    expect(h.room.isDead(h.now())).toBe(false);

    const g = startedRoom(1);
    g.run(5000);
    expect(g.room.isDead(g.now() + CONFIG.NET_IDLE_ROOM_MS * 2)).toBe(false);
    finish(g);
    // the idle clock restarted when RESULTS began (within the last second of stepping)
    expect(g.room.isDead(g.now() + CONFIG.NET_IDLE_ROOM_MS - 1000 - 1)).toBe(false);
    expect(g.room.isDead(g.now() + CONFIG.NET_IDLE_ROOM_MS)).toBe(true);
  });

  it("M3: a conn the logic closes (FULL / IN_PROGRESS) leaves no ConnState behind", () => {
    const h = startedRoom(2);
    const conns = () => (h.room as unknown as { conns: Map<string, unknown> }).conns;
    expect(closes(h.join("c8", "tokX"))).toEqual([{ close: "c8", code: "IN_PROGRESS" }]);
    expect(conns().has("c8")).toBe(false);
    const g = makeRoom();
    for (let i = 1; i <= CONFIG.NET_MAX_HUMANS; i++) g.join(`c${i}`, `t${i}`);
    expect(closes(g.join("c9", "tok9"))).toEqual([{ close: "c9", code: "FULL" }]);
    expect((g.room as unknown as { conns: Map<string, unknown> }).conns.has("c9")).toBe(false);
  });
});

describe("finished match stats", () => {
  function finish(h: ReturnType<typeof startedRoom>): void {
    let all: Outgoing[] = [];
    for (let i = 0; i < 400 && !snaps(all).some((s) => s.phase === Phase.RESULTS); i++) all = all.concat(h.run(1000));
  }

  it("yields one row per verified human (no bots, no unverified) and clears after take", () => {
    const h = startedRoom(3);
    h.room.setUserIdForConn("c1", "tok1", "user-1");
    h.room.setUserIdForConn("c2", "tok2", "user-2");
    expect(h.room.takeFinishedMatch()).toBeNull(); // not finished yet
    finish(h);
    const fin = h.room.takeFinishedMatch()!;
    expect(fin.matchKey).toMatch(/^online:ABCD:\d+$/);
    expect(fin.rows).toHaveLength(2);
    expect(fin.rows.map((r) => r.user_id).sort()).toEqual(["user-1", "user-2"]);
    for (const r of fin.rows) {
      expect(r.fighter).toBe("elephant");
      expect(r.players).toBe(4);
      expect(r.place).toBeGreaterThanOrEqual(1);
      expect(r.place).toBeLessThanOrEqual(4);
      expect(r.duration_ms).toBeGreaterThan(0);
      expect(typeof r.draw).toBe("boolean");
      expect(typeof r.shoves_dealt).toBe("number");
      expect(["survived", "shove", "floor", "eruption", "lava_rock"]).toContain(r.cause);
    }
    expect(h.room.takeFinishedMatch()).toBeNull();
  });

  it("the summary describes the match without naming anyone", () => {
    const h = startedRoom(2);
    finish(h);
    const { summary } = h.room.takeFinishedMatch()!;
    expect(Object.keys(summary).sort()).toEqual(["difficulty", "draw", "durationMs", "humans", "humansConnected", "winnerIsBot"]);
    expect(summary).toMatchObject({ humans: 2, humansConnected: 2, difficulty: "medium" });
    expect(Number.isInteger(summary.durationMs)).toBe(true);
  });

  it("rows carry humans, room difficulty, local_date and connected_at_end", () => {
    const h = makeRoom();
    h.join("c1", "tok1", "A", "2026-11-30");
    h.join("c2", "tok2", "B");
    h.send("c1", { t: "diff", difficulty: "hard" });
    h.send("c1", { t: "start" });
    h.room.setUserIdForConn("c1", "tok1", "user-1");
    h.room.setUserIdForConn("c2", "tok2", "user-2");
    h.run(CONFIG.NET_COUNTDOWN_MS + 100);
    h.room.disconnect("c2", h.now()); // drops mid-match, never returns
    finish(h as unknown as ReturnType<typeof startedRoom>);
    const rows = h.room.takeFinishedMatch()!.rows;
    const r1 = rows.find((r) => r.user_id === "user-1")!;
    const r2 = rows.find((r) => r.user_id === "user-2")!;
    for (const r of rows) {
      expect(r.humans).toBe(2);
      expect(r.difficulty).toBe("hard");
    }
    expect(r1.local_date).toBe("2026-11-30");
    expect(r2.local_date).toBeNull();
    expect(r1.connected_at_end).toBe(true);
    expect(r2.connected_at_end).toBe(false);
  });

  it("a member who dropped and reconnected counts as connected at end", () => {
    const h = startedRoom(1);
    h.room.setUserIdForConn("c1", "tok1", "user-1");
    h.room.disconnect("c1", h.now());
    h.join("c1b", "tok1");
    finish(h);
    expect(h.room.takeFinishedMatch()!.rows[0]!.connected_at_end).toBe(true);
  });

  it("a reconnecting member keeps its userId", () => {
    const h = startedRoom(1);
    h.room.setUserIdForConn("c1", "tok1", "user-1");
    h.room.disconnect("c1", h.now());
    h.join("c1b", "tok1");
    finish(h);
    expect(h.room.takeFinishedMatch()!.rows.map((r) => r.user_id)).toEqual(["user-1"]);
  });

  it("no row when nobody verified; setUserIdForConn for an unknown token is ignored", () => {
    const h = startedRoom(1);
    expect(h.room.setUserIdForConn("c1", "nope", "user-9")).toBe(false);
    finish(h);
    expect(h.room.takeFinishedMatch()!.rows).toEqual([]);
  });

  it("rematches in the same room get different matchKeys", () => {
    const h = startedRoom(1);
    h.room.setUserIdForConn("c1", "tok1", "user-1");
    finish(h);
    const a = h.room.takeFinishedMatch()!.matchKey;
    h.send("c1", { t: "again" });
    h.send("c1", { t: "start" });
    finish(h);
    const b = h.room.takeFinishedMatch()!;
    expect(b.matchKey).not.toBe(a);
    expect(b.rows).toHaveLength(1);
  });
});

describe("userId binding by connection", () => {
  it("binds only for the conn seated as that member token", () => {
    const h = makeRoom();
    h.join("c1", "tokA");
    h.join("c2", "tokB");
    expect(h.room.memberTokenFor("c1")).toBe("tokA");
    expect(h.room.setUserIdForConn("c1", "tokB", "evil")).toBe(false); // c1 is not B
    expect(h.room.setUserIdForConn("c1", "tokA", "uA")).toBe(true);
    expect(h.room.setUserIdForConn("nope", "tokA", "x")).toBe(false);
    h.send("c1", { t: "start" });
    let all: Outgoing[] = [];
    for (let i = 0; i < 400 && !snaps(all).some((s) => s.phase === Phase.RESULTS); i++) all = all.concat(h.run(1000));
    expect(h.room.takeFinishedMatch()!.rows.map((r) => r.user_id)).toEqual(["uA"]);
  });
  it("a second join on a seated conn does not change its member; replaced conn cannot bind", () => {
    const h = makeRoom();
    h.join("c1", "tokA");
    h.join("c2", "tokB");
    h.send("c1", { t: "join", token: "tokB", nickname: "x", character: "elephant" });
    expect(h.room.memberTokenFor("c1")).toBe("tokA");
    h.join("c3", "tokA"); // takes over A's seat
    expect(h.room.setUserIdForConn("c1", "tokA", "late")).toBe(false);
    expect(h.room.setUserIdForConn("c3", "tokA", "ok")).toBe(true);
  });
  it("rejected join leaves no seat", () => {
    const h = makeRoom();
    for (let i = 1; i <= 4; i++) h.join(`c${i}`, `t${i}`);
    h.join("c9", "t9");
    expect(h.room.memberTokenFor("c9")).toBeNull();
  });
});

describe("isOversizedMessage", () => {
  const join = (n: number) => JSON.stringify({ t: "join", token: "t", nickname: "n", character: "elephant", accessToken: "a".repeat(n) });
  it("allows a ~2k-char accessToken join, rejects other long messages and giant joins", () => {
    expect(isOversizedMessage(join(2000))).toBe(false);
    expect(isOversizedMessage(JSON.stringify({ t: "in", pad: "x".repeat(2000) }))).toBe(true);
    expect(isOversizedMessage("x".repeat(2000))).toBe(true);
    expect(isOversizedMessage(join(6000))).toBe(true);
    expect(isOversizedMessage('{"t":"start"}')).toBe(false);
  });
});
