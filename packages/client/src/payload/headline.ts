/** What the screen says when a round is over. All of it is said from the player's side, who is in team 0. */
import { winnerOf, type PayloadMatch, type RoundResult, type Team } from "@splash-sumo/shared/src/payload";

export interface Headline {
  title: string;
  text: string;
  /** Whose success it is. Nobody's in a draw. */
  by: Team | null;
}

/** Null while a round is on. As soon as the winner is clear, it names them, even if the tub still has to ride home. */
export function headlineOf(match: PayloadMatch): Headline | null {
  const [first, second] = match.results;
  if (match.phase === "round" || !first) return null;
  if (!second) return firstRound(first);
  const winner = winnerOf(match)!;
  if (winner === "draw") return { title: "Draw!", text: first.home ? "Both tubs were just as fast." : "Both tubs came just as far.", by: null };
  return { title: winner === 0 ? "Your team wins!" : "Rivals win!", text: whyThey(winner, first, second), by: winner };
}

function firstRound({ team, home, meters, seconds }: RoundResult): Headline {
  const ours = team === 0;
  const text = ours ? "Next, you guard." : "Next, you push.";
  if (home) return { title: `${ours ? "You" : "They"} got home in ${seconds.toFixed(1)} s`, text, by: team };
  return { title: `You ${ours ? "pushed it" : "stopped it at"} ${meters.toFixed(1)} m`, text, by: 0 };
}

/** The same words as in the help at the start of the second round (signs.ts). */
function whyThey(winner: Team, first: RoundResult, second: RoundResult): string {
  const who = winner === 0 ? "You" : "They";
  if (first.home && second.home) return `${who} got home ${Math.abs(first.seconds - second.seconds).toFixed(1)} s faster.`;
  if (winner === second.team) return `${who} pushed past the towels.`;
  return first.home ? `${who} held the tub for ${first.seconds.toFixed(1)} s.` : `${who} stopped the tub before the towels.`;
}
