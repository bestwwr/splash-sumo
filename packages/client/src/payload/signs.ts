/**
 * The signs at the top of the screen: push or guard, the clock, how far the tub has come, and who stands at it. In the
 * set-up, one more counts down to GO! After a round, a headline takes their place. As on the floor, turquoise is the
 * player's team and coral the rivals. The shapes say the rest: an arrow pushes the tub, a brake stops it. Nothing here
 * moves by itself, blinks or fades.
 */
import { CONFIG } from "@splash-sumo/shared";
import { countAtTub, isSetup, PAYLOAD, pathPoint, type PayloadMatch, type RoundResult } from "@splash-sumo/shared/src/payload";
import { headlineOf } from "./headline";
import { YOU } from "./solo";

const ARROW = '<svg class="pl-arrow" viewBox="0 0 16 16"><path d="M3 11l5-6 5 6"/></svg>';
const BRAKE = '<svg class="pl-brake" viewBox="0 0 16 16"><rect x="2" y="1.5" width="12" height="13" rx="3"/><path d="M6 11l4-6"/></svg>';
const GATE = '<svg class="pl-gate" viewBox="0 0 16 16"><path d="M3 1.5v13M13 1.5v13M3 5.5h10M3 10.5h10"/></svg>';
const RIVAL = '<svg class="pl-rival" viewBox="0 0 16 16"><path d="M8 1.8L14.2 8 8 14.2 1.8 8z"/></svg>';
const slots = (symbol: string) => `<i class="pl-slot">${symbol}</i>`.repeat(3);
/** Three places for arrows and three for brakes. */
export const COUNT = `<div class="pl-count">${slots(ARROW)}<i class="pl-gap"></i>${slots(BRAKE)}</div>`;

/** So long it says GO! at the start of a round, and then what to do (ms). */
const GO_MS = 1200;
const FIRST_HELP_MS = 3000;
/** From here on, it soon matters who is at the tub when the time is up. */
const LAST_SECONDS = 10;

export function createSigns(ui: HTMLElement): (match: PayloadMatch) => void {
  const layer = document.createElement("div");
  layer.className = "pl-signs";
  layer.innerHTML = `
    <div class="pl-top">
      <div class="pl-bar">
        <b class="pl-role">${ARROW}${BRAKE}<span></span></b>
        <span class="pl-time"><b></b><small></small></span>
        <span class="pl-course"><i class="pl-way"></i><i class="pl-notch"></i><small class="pl-beat"></small><i class="pl-duck"></i></span>
      </div>
      ${COUNT}
      <div class="pl-headline"><b></b><span></span></div>
    </div>
    <div class="pl-help">
      <div class="pl-wait">${GATE}${RIVAL}<span></span><b></b><i></i></div>
      <div class="help-line pl-hint"></div>
    </div>`;
  ui.prepend(layer); // behind the buttons
  const find = (what: string) => layer.querySelector<HTMLElement>(what)!;
  const headline = find(".pl-headline");
  const [title, text] = headline.children as unknown as [HTMLElement, HTMLElement];
  const role = find(".pl-role span");
  const time = find(".pl-time");
  const clock = find(".pl-time b");
  const part = find(".pl-time small");
  const course = find(".pl-course");
  const notch = find(".pl-notch");
  const beat = find(".pl-beat");
  const wait = find(".pl-wait");
  const waitText = find(".pl-wait span");
  const waitSeconds = find(".pl-wait b");
  const hint = find(".pl-hint");
  const showCount = countIn(layer);

  return (match) => {
    ui.classList.toggle("pl-out", backIn(match) > 0);
    const news = headlineOf(match);
    layer.classList.toggle("after", news !== null);
    if (news) {
      write(title, news.title);
      write(text, news.text);
      headline.dataset.by = news.by === null ? "nobody" : news.by === 0 ? "us" : "them";
      return;
    }

    const { round } = match;
    const push = isPushing(match);
    layer.dataset.role = push ? "push" : "guard";
    write(role, push ? "PUSH" : "GUARD");
    const seconds = secondsLeft(match);
    write(clock, `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
    time.classList.toggle("waits", isSetup(round));
    time.classList.toggle("last", !isSetup(round) && seconds <= LAST_SECONDS);
    write(part, partOf(match));
    course.style.setProperty("--at", partOfCourse(round.tubAt));

    const mark = markOf(match);
    notch.hidden = !mark || mark.home;
    beat.hidden = !mark?.home;
    if (mark) {
      course.classList.toggle("ours", mark.team === 0);
      course.style.setProperty("--mark", partOfCourse(mark.meters));
      write(beat, `TO BEAT ${mark.seconds.toFixed(1)} s`);
    }

    showCount(countAtTub(round));

    const count = countdownOf(match);
    const isGo = count === "GO!";
    wait.hidden = !isSetup(round) && !isGo;
    if (!wait.hidden) {
      wait.classList.toggle("soon", count !== null && !isGo);
      wait.classList.toggle("go", isGo);
      write(waitText, isGo ? `GO! ${push ? "Push" : "Guard"} the tub` : push ? "Gate opens in" : "Rivals start in");
      write(waitSeconds, isGo ? "" : `${Math.ceil(-round.timeMs / 1000)}s`);
      wait.style.setProperty("--left", (-round.timeMs / PAYLOAD.SETUP_MS).toFixed(3));
    }

    const help = hintOf(match);
    write(hint, help);
    hint.hidden = !help;
  };
}

/** Shows so many arrows and brakes, always in the same places. */
export function countIn(layer: HTMLElement): (count: { pushers: number; defenders: number }) => void {
  const places = [...layer.querySelectorAll(".pl-slot")];
  return ({ pushers, defenders }) => places.forEach((place, i) => place.classList.toggle("on", i < 3 ? i < pushers : i - 3 < defenders));
}

export function write(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

const partOfCourse = (meters: number) => (meters / PAYLOAD.PATH_LENGTH).toFixed(3);

export function isPushing({ round }: PayloadMatch): boolean {
  return round.players.find((p) => p.id === YOU)!.team === round.pushing;
}

export const isExtraTime = ({ pusherAtMs }: PayloadMatch): boolean => pusherAtMs >= PAYLOAD.ROUND_MS;

/** In the second round: what the first team reached. */
const markOf = ({ results }: PayloadMatch): RoundResult | undefined => results[0];

/** The last three seconds of the set-up, and then GO! */
export function countdownOf({ phase, round: { timeMs } }: PayloadMatch): number | "GO!" | null {
  if (phase !== "round" || timeMs < -CONFIG.SOLO_COUNTDOWN_MS || timeMs >= GO_MS) return null;
  return timeMs < 0 ? Math.ceil(-timeMs / 1000) : "GO!";
}

/** How many seconds of the round are left. In the set-up they do not run yet. In extra time they count down once more, from 10. */
function secondsLeft(match: PayloadMatch): number {
  const mark = markOf(match);
  const limit = isExtraTime(match) ? PAYLOAD.ROUND_MS + PAYLOAD.EXTRA_MS : PAYLOAD.ROUND_MS;
  const end = mark?.home ? Math.min(mark.seconds * 1000, limit) : limit;
  return Math.ceil((end - Math.max(0, match.round.timeMs)) / 1000);
}

const partOf = (match: PayloadMatch) => (isExtraTime(match) ? "EXTRA TIME" : markOf(match) ? "ROUND 2" : "ROUND 1");

/** While the player is out: how many seconds until they come back, 3, 2 or 1. Otherwise 0. */
export function backIn({ phase, round }: PayloadMatch): number {
  const me = round.players.find((p) => p.id === YOU)!;
  if (phase !== "round" || me.alive) return 0;
  return Math.ceil((me.eliminatedAtMs + PAYLOAD.OUT_MS - round.timeMs) / 1000);
}

/** For so long, it helps the player to get to the tub: until a moment after GO! */
export const isStart = ({ round }: PayloadMatch): boolean => round.timeMs < GO_MS + FIRST_HELP_MS;

/** How far the player is from the middle of the tub (m). Null while they are out. */
export function wayToTub({ round }: PayloadMatch): number | null {
  const me = round.players.find((p) => p.id === YOU)!;
  const { x, z } = pathPoint(round.tubAt);
  return me.alive && me.fallingMs < 0 ? Math.hypot(me.x - x, me.z - z) : null;
}

/**
 * One short line of help for the guards in the set-up, for everyone after GO!, and at the end, where it matters who is
 * at the tub when the time is up.
 */
function hintOf(match: PayloadMatch): string {
  const { round } = match;
  const push = isPushing(match);
  const far = wayToTub(match);
  if (isSetup(round) && !push && far !== null) return far > PAYLOAD.TUB_REACH ? "Move into the tub circle" : "Hold here. A tie stops the tub.";
  if (round.timeMs < GO_MS) return "";
  if (isStart(match)) return goalOf(push, markOf(match));
  if (isExtraTime(match)) return push ? "Extra time! Stay by the tub!" : "Extra time! Get them off the tub!";
  if (secondsLeft(match) > LAST_SECONDS) return "";
  // Who chases a time below 60 seconds gets no extra time.
  const mark = markOf(match);
  if (mark?.home && mark.seconds * 1000 < PAYLOAD.ROUND_MS) return "";
  return push ? "Be at the tub at 0:00 for extra time!" : "Get them off the tub before 0:00!";
}

/** What to do in the first round, and what it takes to win in the second one. */
function goalOf(push: boolean, mark?: RoundResult): string {
  if (!mark) return push ? "Stand by the tub to push it" : "Stand by the tub to stop it";
  if (!mark.home) return push ? "Push past the towels to win!" : "Stop the tub before the towels!";
  const seconds = mark.seconds.toFixed(1);
  return push ? `Be faster than ${seconds} seconds to win!` : `Hold the tub for ${seconds} seconds to win!`;
}
