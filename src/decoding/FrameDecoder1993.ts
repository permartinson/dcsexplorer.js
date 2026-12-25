import { DcsExplorerError } from "../DcsExplorerError.js";
import { BAND_COUNT, END_OF_BANDS, HALF_DENSITY, scaleFactor, scaleSample } from "./bands.js";
import { bandTypeChangeCode1993 } from "./bandTypes1993.js";
import type { BitReader } from "./BitReader.js";
import { moveFirstFrequency } from "./Decoder.js";
import type { Decoder } from "./Decoder.js";
import { wrap } from "./fixedPoint.js";

const HIGHEST_TYPE = 15;
const TYPE_BITS = 4;

/** What the numbers in a band are: samples, differences, or differences between differences. */
const codings = { direct: 0, differences: 1, doubleDifferences: 2 } as const;
const CODING_COUNT = 3;

interface Band {
  /** Where the first sample goes, from the start of the band. */
  readonly first: number;
  readonly sampleCount: number;
  readonly step: number;
  /** How far the next band is from the start of this one. */
  readonly width: number;
  readonly factor: number;
}

/** What goes on from one band to the next in a frame. */
interface FrameState {
  coding: number;
  type: number;
  sample: number;
  difference: number;
}

/**
 * Decodes the frames of a sound in the format from 1993. The header has one byte per frequency
 * band: the scale (6 bits) and half density (0x40). The highest bit of the first byte tells the
 * type of the sound. In a frame each band has its type, which is the number of bits per sample,
 * followed by the samples.
 */
export class FrameDecoder1993 implements Decoder {
  private readonly isType1: boolean;
  private readonly bands: readonly Band[];
  /** Only type 1 sounds remember the types from the frame before. */
  private readonly types = new Array<number>(BAND_COUNT).fill(0);

  constructor(
    header: Uint8Array,
    private readonly reader: BitReader,
  ) {
    this.isType1 = (header[0] & 0x80) !== 0;
    const bytes = [...header].map((byte) => byte & 0x7f);
    const end = bytes.indexOf(END_OF_BANDS);
    this.bands = bytes
      .slice(0, end === -1 ? BAND_COUNT : end)
      .map((byte, band) => describeBand(byte, band, this.isType1));
  }

  public addFrame(mix: Int16Array, multiplier: number): void {
    const secondBefore = mix[1];
    const { direct, doubleDifferences } = codings;
    const state: FrameState = {
      coding: this.isType1 ? direct : doubleDifferences,
      type: -1,
      sample: 0,
      difference: 0,
    };
    let start = 1;
    this.bands.forEach((band, index) => {
      this.readType(state, index);
      start += this.addBand(mix, multiplier, { ...band, first: start + band.first }, state);
    });
    moveFirstFrequency(mix, secondBefore);
  }

  /** After an empty band, one bit tells if the next one is the same. */
  private readType(state: FrameState, band: number): void {
    if (state.type === 0 && this.reader.readBit() === 1) return;
    if (this.isType1) {
      const { change, switches } = bandTypeChangeCode1993.read(this.reader);
      if (switches) {
        state.coding = state.coding === codings.direct ? codings.differences : codings.direct;
      }
      this.types[band] += change;
      state.type = this.types[band];
    } else {
      if (this.reader.readBit() === 1) {
        const step = this.reader.readBit() === 1 ? 1 : CODING_COUNT - 1;
        state.coding = (state.coding + step) % CODING_COUNT;
      }
      state.type = this.reader.readUnsigned(TYPE_BITS);
    }
    if (state.type < 0 || state.type > HIGHEST_TYPE) {
      throw new DcsExplorerError(
        "damaged",
        "A frequency band of a sound has a type that doesn't exist.",
      );
    }
  }

  /** Returns how far the next band is from the start of this one. */
  private addBand(mix: Int16Array, multiplier: number, band: Band, state: FrameState): number {
    const { first, sampleCount, step, width, factor } = band;
    if (state.type === 0 && state.coding === codings.direct) {
      state.sample = 0;
      state.difference = 0;
      // The game's program moves this far even at half density, so the bands after it shift
      return this.isType1 ? sampleCount : width;
    }
    if (state.type === 0 && state.coding === codings.differences) {
      repeatSample(mix, multiplier, band, state.sample);
      state.difference = 0;
      return width;
    }
    const bitCount = this.isType1 ? state.type : state.type + 1;
    for (let i = 0; i < sampleCount; i++) {
      advance(state, state.type === 0 ? 0 : this.reader.readSigned(bitCount));
      mix[first + i * step] += scaleSample(state.sample, factor, multiplier);
    }
    return width;
  }
}

function describeBand(byte: number, band: number, isType1: boolean): Band {
  const factor = scaleFactor(byte);
  const isHalf = (byte & HALF_DENSITY) !== 0;
  if (isType1) {
    const width = band === 0 && !isHalf ? 15 : 16;
    return isHalf
      ? { first: 0, sampleCount: 8, step: 2, width, factor }
      : { first: 0, sampleCount: width, step: 1, width, factor };
  }
  return isHalf
    ? { first: 1, sampleCount: 16, step: 2, width: 32, factor }
    : { first: 0, sampleCount: 16, step: 1, width: 16, factor };
}

/** The next sample, from a number that was read. */
function advance(state: FrameState, number: number): void {
  switch (state.coding) {
    case codings.direct:
      state.difference = wrap(number - state.sample);
      state.sample = number;
      break;
    case codings.differences:
      state.difference = number;
      state.sample = wrap(state.sample + number);
      break;
    default:
      state.difference = wrap(state.difference + number);
      state.sample = wrap(state.sample + state.difference);
  }
}

/** The game's program lets what was rounded off go on to the next sample, but only here. */
function repeatSample(
  mix: Int16Array,
  multiplier: number,
  { first, sampleCount, step, factor }: Band,
  sample: number,
): void {
  const scaled = wrap(sample * factor);
  let rest = scaled & 0xffff;
  for (let i = 0; i < sampleCount; i++) {
    const sum = rest + scaled * multiplier;
    const whole = Math.floor(sum / 0x10000);
    rest = sum - whole * 0x10000;
    mix[first + i * step] += whole;
  }
}
