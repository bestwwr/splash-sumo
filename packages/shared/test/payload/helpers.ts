import { pickPayloadTeams } from "../../src/payload";
import { createRng } from "../../src/rng";
import type { Inputs } from "../../src/types";

/** Team 0 is you, bot2 and bot4. Team 1 is bot1, bot3 and bot5. */
export const TEAMS = pickPayloadTeams(3, { id: "you", nickname: "Best", character: "elephant" });

/** All six wander about and press the skill button now and then. */
export function randomThumbs(seed: number): (tick: number) => Inputs {
  const random = createRng(seed);
  const thumbs = new Map(TEAMS.map(({ id }) => [id, { seq: 0, dirX: 0, dirZ: 0, skill: false }]));
  return (tick) => {
    for (const thumb of thumbs.values()) {
      if (tick % 15 === 1) [thumb.dirX, thumb.dirZ] = [random() * 2 - 1, random() * 2 - 1];
      thumb.skill = random() < 0.1;
    }
    return Object.fromEntries([...thumbs].map(([id, thumb]) => [id, { ...thumb }]));
  };
}
