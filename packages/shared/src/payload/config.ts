/**
 * Tuning numbers of the payload mode only. How fighters move, shove and use skills stays in ../config.ts, except for
 * the push of Ground Slam.
 * Units: meters, milliseconds, meters per second.
 */
export const PAYLOAD = {
  // --- Teams ---
  /** Who can play here. A new fighter is not in this mode until it is added to this list. */
  FIGHTERS: ["elephant", "monkey", "turtle"],
  /** Where the teams start, in meters along the path: the pushers behind the tub, the defenders right in front of it. */
  PUSHERS_START: -4,
  DEFENDERS_START: 1.8,

  // --- Rounds ---
  /** The defenders start this much earlier. */
  SETUP_MS: 30_000,
  /** Until then, the pushers wait behind a gate across the path, here in meters along it. */
  GATE: -2.6,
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
  TUB_REACH: 2.4,
  /** 2 m wide. */
  TUB_RADIUS: 1,
  /** Whoever is in its way slides aside this fast. */
  TUB_SLIDE: 1,

  // --- Skills ---
  /** Weaker than SLAM_KNOCK_SPEED in ../config.ts: with that one the tub gets home too often. See DECISIONS.md D-SQP-6. */
  SLAM_KNOCK_SPEED: 6,

  // --- Falling and coming back ---
  /** Out for this long, after the fall itself. */
  OUT_MS: 3000,
  /** After coming back: cannot shove, use a skill or be shoved for this long. */
  PROTECTED_MS: 1000,
  /** Pushers come back this far behind the tub, but never behind their start line. */
  PUSHERS_RETURN: 6,
  /** Defenders always come back here, in meters along the path: 1 m away from the ring around a tub at the finish. */
  DEFENDERS_RETURN: 23.4,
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
  SIDE_STEP: 1.5,

  // --- Tiles beside the path. Warning and sinking take as long as in today's game. ---
  CRACK_FIRST_MS: 4000,
  CRACK_INTERVAL_MS: 1000,
  /** Only tiles this close to the tub crack (middle to middle). */
  CRACK_RADIUS: 6,
  /** A sunk tile comes back after this long, or later when a fighter is in the way. */
  TILE_RETURN_MS: 8000,

  // --- Bots. How fast they react, how much they miss and when a skill hits stays in ../config.ts. ---
  /** What a way to move is worth for the team. Compare with BOT_WEIGHTS there: not falling counts most. */
  BOT: {
    /** For each meter closer to its place, which is this far behind the tub, or in front of it for a defender. */
    PULL: { easy: 0.55, medium: 0.9, hard: 0.9 },
    SIDE: 0.3,
    /** This far from the middle of the tub is still good enough. The second number is for a bot that makes no difference there. */
    WITHIN: 1.7,
    WITHIN_FREE: 2.4,
    /** Further away than this, it walks along the path in steps of this length. */
    STEP: 3,
    /** For shoving a rival who is at the tub, and so many times more if it makes no difference at the tub. */
    SHOVE: { easy: 0.75, medium: 1.5, hard: 3.3 },
    SHOVE_FREE: 1.5,
    /** When the player is at the tub, its teammates want to be on the other side, this far from the middle of the tub. */
    ROOM: 1.4,
    /** A rival up to this much further away than TUB_REACH is a target too: they are about to be at the tub. */
    REACH: 0.2,
    /** "Next to a hole", in meters to its rim. */
    EDGE: 1.2,
    /** It rates where a way takes it in this time. */
    LOOK_S: 0.6,
    /** In the last seconds and the extra time, everyone goes to the tub. */
    ALL_IN_MS: 10_000,
    /** In the set-up, it takes a few slow steps now and then, to places this far from where it started. 1 is as fast as it can. */
    STROLL: 0.6,
    STROLL_SPEED: 0.4,
    STROLL_MIN_MS: 2000,
    STROLL_MAX_MS: 5000,
  },
  /**
   * How strong the bots are, from the easiest match to the hardest: the two teammates of the player and the three
   * rivals. From one step to the next, only one bot changes, and only by one level.
   */
  BOT_STEPS: [
    { mates: ["hard", "hard"], rivals: ["easy", "easy", "easy"] },
    { mates: ["hard", "medium"], rivals: ["easy", "easy", "easy"] },
    { mates: ["medium", "medium"], rivals: ["easy", "easy", "easy"] },
    { mates: ["medium", "medium"], rivals: ["medium", "easy", "easy"] },
    { mates: ["medium", "medium"], rivals: ["medium", "medium", "easy"] },
    { mates: ["medium", "medium"], rivals: ["medium", "medium", "medium"] },
    { mates: ["medium", "medium"], rivals: ["hard", "medium", "medium"] },
    { mates: ["medium", "medium"], rivals: ["hard", "hard", "medium"] },
    { mates: ["medium", "medium"], rivals: ["hard", "hard", "hard"] },
  ],
  /** A new player starts here: two medium teammates against one medium and two easy rivals. */
  FIRST_STEP: 3,
} as const;
