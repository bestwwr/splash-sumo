/**
 * Tuning numbers of the payload mode only. How fighters move, shove and use skills stays in ../config.ts.
 * Units: meters, milliseconds, meters per second.
 */
export const PAYLOAD = {
  // --- Teams ---
  /** Who can play here. A new fighter is not in this mode until it is added to this list. */
  FIGHTERS: ["elephant", "monkey", "turtle"],
  /** Where the teams start, in meters along the path: the pushers behind the tub, the defenders in front of it. */
  PUSHERS_START: -3,
  DEFENDERS_START: 4,

  // --- Rounds ---
  ROUND_MS: 60_000,
  /** With a pusher at the tub when the time runs out, the round goes on for this long at most. */
  EXTRA_MS: 10_000,
  /** The extra time ends this long after the last pusher has left the tub. */
  EXTRA_LEFT_MS: 1000,
  /** A team that wins by distance sees its tub ride the rest of the way in this time. */
  RIDE_HOME_MS: 3000,

  // --- The tub ---
  /** How fast it rolls with 0, 1, 2 or 3 more pushers than defenders at it. */
  TUB_SPEEDS: [0, 0.6, 0.8, 1],
  /** It speeds up and slows down by this much in a second, so a start or a stop takes about 0.3 s. */
  TUB_SPEED_CHANGE: 2.5,
  /** "At the tub": from the middle of the tub to the middle of the fighter. */
  TUB_REACH: 2,
  /** One tile wide. */
  TUB_RADIUS: 0.6,
  /** Whoever is in its way slides aside this fast. */
  TUB_SLIDE: 1,

  // --- Falling and coming back ---
  /** Out for this long, after the fall itself. */
  OUT_MS: 3000,
  /** After coming back: cannot shove, use a skill or be shoved for this long. */
  PROTECTED_MS: 1000,
  /** Pushers come back this far behind the tub, but never behind their start line. */
  PUSHERS_RETURN: 6,
  /** Defenders always come back here, in meters along the path: 3 m behind the finish. */
  DEFENDERS_RETURN: 23,
  /** They come back in the middle of the path. If someone is closer to it than this, one of the sides may be better. */
  RETURN_ROOM: 3,

  // --- The path. Its floor is drawn in map.ts: change both together. ---
  /** The tub is home after this many meters. */
  PATH_LENGTH: 20,
  /** The finish is this far to the right of the start. With the two bends, the way there is PATH_LENGTH long. */
  FINISH_X: 18,
  /** How far each bend swings to the side. */
  PATH_BEND: 2,
  /** Three fighters fit side by side on the path: one in the middle, and one this far to each side. */
  SIDE_STEP: 1.05,

  // --- Tiles beside the path. Warning and sinking take as long as in today's game. ---
  CRACK_FIRST_MS: 4000,
  CRACK_INTERVAL_MS: 1000,
  /** Only tiles this close to the tub crack (middle to middle). */
  CRACK_RADIUS: 6,
  /** A sunk tile comes back after this long, or later when a fighter is in the way. */
  TILE_RETURN_MS: 8000,
} as const;
