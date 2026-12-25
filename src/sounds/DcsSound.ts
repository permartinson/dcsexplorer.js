import { SAMPLES_PER_FRAME } from "../decoding/InverseTransform.js";
import { SAMPLE_RATE } from "../time.js";
import { writeWav } from "./wav.js";

export interface DcsSoundData {
  readonly samples: Int16Array;
  readonly address: number;
  readonly level: number;
}

export interface WavOptions {
  /** Marks the sound as one that repeats, for programs that can play loops. */
  readonly loop?: boolean;
}

/** A decoded sound: mono, 31,250 samples per second. */
export class DcsSound {
  /** From -32768 to 32767. The last 240 are after the end of the sound, where it fades out. */
  public readonly samples: Int16Array;
  /** The address of the sound in the ROM, the way the ROM's own pointers are written. */
  public readonly address: number;
  /** The level it was decoded at, from -128 to 127. */
  public readonly level: number;
  public readonly sampleRate = SAMPLE_RATE;

  constructor({ samples, address, level }: DcsSoundData) {
    this.samples = samples;
    this.address = address;
    this.level = level;
  }

  /** The length in seconds, with the fade-out at the end. */
  public get duration(): number {
    return this.samples.length / this.sampleRate;
  }

  /** A complete WAV file: mono, 16 bits, 31,250 samples per second. */
  public toWav({ loop = false }: WavOptions = {}): Uint8Array {
    const { samples, sampleRate } = this;
    const range = loop ? { start: 0, end: samples.length - SAMPLES_PER_FRAME } : undefined;
    return writeWav({ samples, sampleRate, loop: range });
  }
}
