# Audio sources

Every sound in the game is free to use, edit and sell (CC0 1.0, no credit required). We credit the creators anyway. Thank you!

Checked on 24 December 2026. "Licence in download" says what the downloaded file itself contained; copies are in [`audio-licences/`](audio-licences/).

| Creator and page | Original file | Used for | Licence on page | Licence in download |
|---|---|---|---|---|
| [Kenney, Interface Sounds](https://kenney.nl/assets/interface-sounds) | `click_001`, `bong_001`, `confirmation_001`, `drop_002` | Button and draw, countdown, GO!, fall | CC0 | [CC0](audio-licences/kenney-interface-sounds.txt) |
| [Kenney, Impact Sounds](https://kenney.nl/assets/impact-sounds) | `impactBell_heavy_002`, `impactGeneric_light_001` | Shell bounce and sudden death, rock landing | CC0 | [CC0](audio-licences/kenney-impact-sounds.txt) |
| [Kenney, Sci-fi Sounds](https://kenney.nl/assets/sci-fi-sounds) | `explosionCrunch_000`, `impactMetal_004` | Ground Slam landing, Shell | CC0 | [CC0](audio-licences/kenney-sci-fi-sounds.txt) |
| [Jordan Irwin (AntumDeluge), Thwack Sounds](https://opengameart.org/content/thwack-sounds) | `thwack-01.wav` | Hit | CC0 | [CC0](audio-licences/thwack-sounds-readme.txt) |
| [Tsorthan Grove, Bamboo Blitz](https://opengameart.org/content/bamboo-blitz) | `bamboo_blitz.flac` | Match music | CC0 | Single audio file, no notice |
| [Fupi, Win Jingle](https://opengameart.org/content/win-jingle) | `winfretless.ogg` | Win | CC0 | No notice in the zip |
| [EZduzziteh, Silly Sound Effects](https://opengameart.org/content/silly-sound-effects) | `plup.mp3` | Second to fourth place | CC0 | Single audio file, no notice |
| [LEGIT Audio, Fire Staff](https://opengameart.org/content/fire-staff-sound-effects) | clip 20 | Ground Slam wind-up (reversed), lava splash | CC0 | No licence in the zip, only a note inviting an email if the sounds are useful. No message sent. |
| [Almitory, Air Woosh Move](https://opengameart.org/content/air-woosh-move) | `air_move.wav` | Dash, spirit throw | CC0 | Single audio file, no notice |
| [cogitollc, Crunch sounds](https://opengameart.org/content/crunch-sounds-burnt-toast) | `crunch_7.ogg` | Cracking tile | CC0 | Single audio file, no notice |
| [bretbernhoft, Rumbling 17](https://opengameart.org/content/rumbling-sound-effects) | `rumbling17.wav` | Eruption warning | CC0 | Single audio file, no notice |
| [Listener, Dynamite](https://opengameart.org/content/dynamite-sound-effect) | `dynamite.wav` | Lava bombs (blast only) | CC0 | Single audio file, no notice. The page invites a notification. No message sent. |

The payload mode, which is only in dev and test builds, makes four more sounds itself: [`clips.ts`](../packages/client/src/payload/clips.ts) computes them, without any recording.

The fighter on trial, also only in those builds, brings [`puff.wav`](../packages/client/src/trial/puff.wav): the Dash sound above with less bass, less treble and a lower level.

## What we changed

[`tools/audio/build.mjs`](../tools/audio/build.mjs) does all of it from the originals, so any clip can be replaced and rebuilt:

- mixed to mono, cut to length, faded and set to a common loudness, then compressed to AAC (`.m4a`);
- all effects joined into one file; the music cut to an 8-bar loop (24.0 to 43.2 s of the original);
- the deep eruption rumble, lava bombs, countdown and Shell sounds are saturated a little so phone speakers, which cannot play deep bass, still carry them.

The originals are not in the repo. Total shipped: about 237 kB, inside the 300 kB limit.
