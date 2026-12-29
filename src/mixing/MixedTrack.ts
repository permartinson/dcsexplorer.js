import { writeWav } from "../sounds/wav.js";
import type { SampleRange } from "../sounds/wav.js";
import { SAMPLE_RATE } from "../time.js";

export interface MixedTrackData {
  readonly number: number;
  readonly samples: Int16Array;
  readonly loop: SampleRange | undefined;
  readonly isCut?: boolean;
}

/** A whole track as one sound: mono, 31,250 samples per second. */
export class MixedTrack {
  /** The number of the track. */
  public readonly number: number;
  /** From -32768 to 32767. */
  public readonly samples: Int16Array;
  /**
   * The samples that repeat until another track takes over, from `start` up to but not including
   * `end`. They are chosen so that the step from the end to the start isn't heard. After the end
   * the samples fade out.
   */
  public readonly loop: SampleRange | undefined;
  /**
   * True if the track goes on for more than ten minutes without repeating. The rest is left out, so
   * the samples end in the middle of something.
   */
  public readonly isCut: boolean;
  public readonly sampleRate = SAMPLE_RATE;

  constructor({ number, samples, loop, isCut = false }: MixedTrackData) {
    this.number = number;
    this.samples = samples;
    this.loop = loop;
    this.isCut = isCut;
  }

  /** The length in seconds, one time through the loop. */
  public get duration(): number {
    return this.samples.length / this.sampleRate;
  }

  /** A complete WAV file: mono, 16 bits. It has loop points if the track repeats. */
  public toWav(): Uint8Array {
    return writeWav(this);
  }
}
