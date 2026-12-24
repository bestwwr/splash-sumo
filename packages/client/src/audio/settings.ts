/** The player's sound choices, kept on this device. */
export interface SoundSettings {
  /** The main switch (the speaker button). */
  on: boolean;
  music: boolean;
  effects: boolean;
}

export const SOUND_KEY = "splashsumo.sound";
/** First visit: quiet, with both channels ready behind the main switch. */
export const FIRST_VISIT: SoundSettings = { on: false, music: true, effects: true };

type Store = Pick<Storage, "getItem" | "setItem">;

export function loadSettings(storage: Store | null): SoundSettings {
  try {
    const v = JSON.parse(storage?.getItem(SOUND_KEY) ?? "null") as Partial<SoundSettings> | null;
    if (typeof v?.on === "boolean" && typeof v.music === "boolean" && typeof v.effects === "boolean")
      return { on: v.on, music: v.music, effects: v.effects };
  } catch {
    /* unreadable or blocked: start quiet */
  }
  return { ...FIRST_VISIT };
}

export function saveSettings(storage: Store | null, s: SoundSettings): void {
  try {
    storage?.setItem(SOUND_KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: the choice lasts for this session */
  }
}

/** Is anything meant to be heard? Both channels off counts as muted. */
export const audible = (s: SoundSettings): boolean => s.on && (s.music || s.effects);

/** A tap on the speaker. Turning sound back on with both channels off brings back Effects only. */
export function toggleMain(s: SoundSettings): SoundSettings {
  if (audible(s)) return { ...s, on: false };
  return { on: true, music: s.music, effects: s.effects || !s.music };
}
