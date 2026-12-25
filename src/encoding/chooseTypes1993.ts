import { scaleFactor } from "../decoding/bands.js";
import { bandTypeChangeCode1993 } from "../decoding/bandTypes1993.js";
import type { Codeword } from "../decoding/PrefixCode.js";
import { bandOfFrequency, SILENCE_COST } from "./chooseTypes.js";
import type { BandChoice, EncodingTask } from "./chooseTypes.js";
import type { BandPlace } from "./layouts1993.js";

const TYPE_COUNT = 16;
const HIGHEST_SAMPLE = 0x7fff;
/** Fewer bits than the highest sample needs can be better, if only a few samples are high. */
const FEWER_BITS = 3;
const MORE_BITS = 2;

/** In type 0 sounds: one bit, and the type. */
const TYPE_0_BITS = 5;
/** Used instead of type 0 for a band that is empty since the one before it is. */
export const EMPTY_AGAIN = 16;
export const isEmptyType = (type: number) => type === 0 || type === EMPTY_AGAIN;

/** The codewords for a change of type, for bands whose samples are stored as they are. */
export const typeChangeCodewords1993 = new Map<number, Codeword>(
  [...bandTypeChangeCode1993.codewords()]
    .filter(([{ switches }]) => !switches)
    .map(([{ change }, word]) => [change, word]),
);

const typeChangeLengths = Array.from({ length: TYPE_COUNT }, (_, before) =>
  Array.from(
    { length: TYPE_COUNT },
    (_, after) => typeChangeCodewords1993.get(after - before)?.length ?? Infinity,
  ),
);

/** What is known about each frame from the bands before this one. */
export interface FrameStart {
  /** The band before is empty. */
  readonly isAfterEmpty: boolean;
  /** How much lower the band starts than in the layout. */
  readonly shift: number;
}

export interface BandContext {
  readonly band: BandPlace;
  readonly isType1: boolean;
  readonly starts: readonly FrameStart[];
}

/** The number of bits for each sample of a type. */
export const bitsForType = (type: number, isType1: boolean) => (isType1 ? type : type + 1);

/** The nearest sample that the bits have room for. */
export function quantize(value: number, bitCount: number): number {
  const limit = 2 ** (bitCount - 1);
  return Math.max(-limit, Math.min(limit - 1, Math.round(value)));
}

/** Finds the types with the lowest cost for a band, for one scale at a time. */
export class TypeChooser1993 {
  private readonly band: BandPlace;
  private readonly isType1: boolean;
  private readonly starts: readonly FrameStart[];
  private readonly silenceCosts: Float64Array;
  private readonly peaks: Float64Array;
  /** The cost of the frequencies that a band with half density doesn't have. */
  private readonly missingCosts: Float64Array;

  constructor(
    private readonly task: EncodingTask,
    { band, isType1, starts }: BandContext,
  ) {
    this.band = band;
    this.isType1 = isType1;
    this.starts = starts;
    const { frames } = task;
    this.silenceCosts = new Float64Array(frames.length);
    this.missingCosts = new Float64Array(frames.length);
    this.peaks = new Float64Array(frames.length);
    const { width, first, step } = band;
    frames.forEach((frequencies, frame) => {
      const start = band.start - starts[frame].shift;
      const energyAt = (i: number) =>
        frequencies[start + i] ** 2 * task.importance[frame][bandOfFrequency[start + i]];
      for (let i = 0; i < width && start + i < bandOfFrequency.length; i++) {
        this.silenceCosts[frame] += energyAt(i) * SILENCE_COST;
        if (i % step !== first % step) this.missingCosts[frame] += energyAt(i);
        else this.peaks[frame] = Math.max(this.peaks[frame], Math.abs(frequencies[start + i]));
      }
    });
  }

  /** Goes through the frames and keeps the cheapest way to each type. */
  public choose(scale: number): BandChoice {
    const paths = this.task.frames.map(() => new Uint8Array(TYPE_COUNT));
    const repeats = this.task.frames.map(() => new Uint8Array(TYPE_COUNT));
    let costs: Float64Array = new Float64Array(TYPE_COUNT).fill(Infinity);
    costs[0] = 0;
    paths.forEach((path, frame) => {
      const next = this.nextCosts(costs, this.frameCosts(frame, scale), path);
      if (this.starts[frame].isAfterEmpty) this.addRepeats(frame, { costs, next }, repeats[frame]);
      costs = next;
    });

    const cost = Math.min(...costs);
    let type = costs.indexOf(cost);
    const types = new Uint8Array(paths.length);
    for (let frame = paths.length - 1; frame >= 0; frame--) {
      const isRepeat = repeats[frame][type] === 1;
      types[frame] = isRepeat ? EMPTY_AGAIN : type;
      if (!isRepeat) type = paths[frame][type];
    }
    return { scale, types, cost };
  }

  /** `path` gets the type in the frame before, for each type. Only type 1 sounds remember it. */
  private nextCosts(costs: Float64Array, own: Float64Array, path: Uint8Array): Float64Array {
    const next = new Float64Array(TYPE_COUNT).fill(Infinity);
    const { bitCost } = this.task;
    if (!this.isType1) {
      const cheapest = costs.indexOf(Math.min(...costs));
      path.fill(cheapest);
      return next.map((_, type) => costs[cheapest] + own[type] + bitCost * TYPE_0_BITS);
    }
    for (let type = 0; type < TYPE_COUNT; type++) {
      if (own[type] === Infinity) continue;
      for (let before = 0; before < TYPE_COUNT; before++) {
        const cost = costs[before] + own[type] + bitCost * typeChangeLengths[before][type];
        if (cost < next[type]) {
          next[type] = cost;
          path[type] = before;
        }
      }
    }
    return next;
  }

  /** One bit tells if the band is as empty as the one before it. Then it keeps its old type. */
  private addRepeats(
    frame: number,
    { costs, next }: { costs: Float64Array; next: Float64Array },
    repeats: Uint8Array,
  ): void {
    const bit = this.task.bitCost;
    for (let type = 0; type < TYPE_COUNT; type++) {
      const repeated = costs[type] + this.silenceCosts[frame];
      repeats[type] = repeated <= next[type] ? 1 : 0;
      next[type] = Math.min(repeated, next[type]) + bit;
    }
  }

  /** What the samples cost with each type: the error, and the bits. */
  private frameCosts(frame: number, scale: number): Float64Array {
    const costs = new Float64Array(TYPE_COUNT).fill(Infinity);
    costs[0] = this.silenceCosts[frame];
    const step = scaleFactor(scale);
    const highest = Math.round(this.peaks[frame] / step);
    if (highest === 0) return costs;
    const bitsNeeded = Math.ceil(Math.log2(highest + 1)) + 1;
    for (let type = 1; type < TYPE_COUNT; type++) {
      const bitCount = bitsForType(type, this.isType1);
      if (bitCount < bitsNeeded - FEWER_BITS || bitCount > bitsNeeded + MORE_BITS) continue;
      if (Math.min(highest, 2 ** (bitCount - 1)) * step > HIGHEST_SAMPLE) continue;
      costs[type] =
        this.missingCosts[frame] +
        this.errorCost(frame, bitCount, step) +
        this.task.bitCost * bitCount * this.band.sampleCount;
    }
    return costs;
  }

  private errorCost(frame: number, bitCount: number, scaleStep: number): number {
    const frequencies = this.task.frames[frame];
    const importance = this.task.importance[frame];
    const { start, first, step, sampleCount } = this.band;
    let place = start - this.starts[frame].shift + first;
    let cost = 0;
    for (let i = 0; i < sampleCount; i++, place += step) {
      const error =
        frequencies[place] - quantize(frequencies[place] / scaleStep, bitCount) * scaleStep;
      cost += error * error * importance[bandOfFrequency[place]];
    }
    return cost;
  }
}
