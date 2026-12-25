/**
 * One good line for each fighter at the end of a match. There are three jobs in this mode: push the tub, stop it,
 * and throw rivals into the lava. The line shows the job that the fighter did best.
 */
import { CONFIG } from "@splash-sumo/shared";
import { countAtTub, fightersAtTub, type PayloadEvent, type PayloadMatch, type PayloadSetup } from "@splash-sumo/shared/src/payload";

const JOBS = ["push", "stop", "splash"] as const;
type Job = (typeof JOBS)[number];

/** What a bot reaches in an average match. With it, one can compare meters with seconds and with rivals. */
const USUAL: Record<Job, number> = { push: 10, stop: 16, splash: 5 };

const LINE: Record<Job, (much: number) => string> = {
  push: (meters) => `Pushed it ${cut(meters, 10).toFixed(1)} m`,
  stop: (seconds) => `Stopped it for ${cut(seconds, 1)} s`,
  splash: (rivals) => `Splashed ${rivals} ${rivals === 1 ? "rival" : "rivals"}`,
};

export interface Highlights {
  /** Every tick of the match, once. */
  count(before: PayloadMatch, after: PayloadMatch, events: readonly PayloadEvent[]): void;
  /** The line of each fighter, by id. */
  lines(): Map<string, string>;
}

export function createHighlights(setups: readonly PayloadSetup[]): Highlights {
  const done = new Map(setups.map(({ id }) => [id, { push: 0, stop: 0, splash: 0, falls: 0 }]));

  return {
    count(before, { round }, events) {
      if (before.phase === "round") {
        const { pushers, defenders } = countAtTub(round);
        for (const p of fightersAtTub(round)) {
          const own = done.get(p.id)!;
          if (p.team === round.pushing) own.push += round.tubAt - before.round.tubAt;
          else if (pushers > 0 && pushers <= defenders) own.stop += 1 / CONFIG.TICK_HZ;
        }
      }
      for (const e of events) {
        if (e.type !== "eliminated") continue;
        done.get(e.playerId)!.falls++;
        if (e.byId !== null) done.get(e.byId)!.splash++;
      }
    },
    lines() {
      const shown = { 0: new Set<Job>(), 1: new Set<Job>() };
      return new Map(
        setups.map(({ id, team }) => {
          const own = done.get(id)!;
          // What a teammate already shows is worth only half, so that the three lines tell more.
          const worth = (job: Job) => (own[job] < 1 ? 0 : own[job] / USUAL[job] / (shown[team].has(job) ? 2 : 1));
          const best = JOBS.reduce((a, b) => (worth(b) > worth(a) ? b : a));
          if (worth(best) === 0) return [id, own.falls === 0 ? "Never fell once" : "Never gave up"];
          shown[team].add(best);
          return [id, LINE[best](own[best])];
        }),
      );
    },
  };
}

/** Cut and not rounded, like the results. Many small steps do not add up exactly. */
const cut = (much: number, parts: number) => Math.floor(much * parts + 1e-6) / parts;
