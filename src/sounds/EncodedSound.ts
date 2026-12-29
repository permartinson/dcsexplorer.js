import type { SoundFormat } from "../decoding/format.js";
import type { EncodingSettings } from "../encoding/encodeSound.js";
import { DcsSound } from "./DcsSound.js";
import type { DcsSoundData } from "./DcsSound.js";

export interface EncodedSoundData extends DcsSoundData {
  readonly bytes: Uint8Array;
  readonly highCut: number;
  /** Without it, `edit()` and `add()` can't tell if the sound is for another kind of game. */
  readonly format?: SoundFormat;
}

export interface EncodeOptions extends EncodingSettings {
  /** The most bytes that the sound can take. Without it: all the room that the old sound has. */
  readonly maxSize?: number;
}

export interface EncodeNewOptions extends EncodeOptions {
  /** How loud the track will play the sound, from -128 to 127. Without it: 100. */
  readonly level?: number;
}

/**
 * A new sound in the game's own format, ready for `rom.sounds.edit()`. The samples are what the
 * game will play, so this is what to listen to before changing anything.
 */
export class EncodedSound extends DcsSound {
  /** The sound as it is stored in the ROM. */
  public readonly bytes: Uint8Array;
  /** Where the treble ends, in Hz. */
  public readonly highCut: number;
  /** The games that can play it: those with the same `rom.sounds.format`. */
  public readonly format: SoundFormat | undefined;

  constructor({ bytes, highCut, format, ...sound }: EncodedSoundData) {
    super(sound);
    this.bytes = bytes;
    this.highCut = highCut;
    this.format = format;
  }

  /** How many bytes it takes. */
  public get size(): number {
    return this.bytes.length;
  }
}
