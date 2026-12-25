import {
  bandTypeTable,
  samplesPerBand,
  scaleChangeSubtype0,
  scaleChangeSubtype3,
  scaleFactor,
} from "../decoding/bands.js";
import { bandTypeChangeCode } from "../decoding/codebooks.js";
import { bandStarts } from "./frequencies.js";
import type { Frequencies } from "./frequencies.js";
import type { Importance } from "./importance.js";
import { quantizeBand } from "./quantizeBand.js";
import type { BandPart } from "./quantizeBand.js";

const TYPE_COUNT = 16;
export const HIGHEST_SCALE = 63;
/** Bands with their own scale change after each type. Only these depend on the subtype. */
export const LINKED_BANDS = 3;
/** A band that disappears is heard more than the same amount of noise. */
export const SILENCE_COST = 1.5;
/** The band in the 1994 format that each frequency belongs to. The importance has those bands. */
export const bandOfFrequency = [
  0,
  ...samplesPerBand.flatMap((size, band) => Array(size).fill(band)),
];
/** A step this much larger than anything in the band can only give silence. */
const TOO_COARSE = 8;

export const typeChangeCodewords = bandTypeChangeCode.codewords();
const typeChangeLengths = Array.from({ length: TYPE_COUNT }, (_, before) =>
  Array.from(
    { length: TYPE_COUNT },
    (_, after) => typeChangeCodewords.get(after - before)?.length ?? Infinity,
  ),
);

const subtypes = [scaleChangeSubtype0, scaleChangeSubtype3];
export type Subtype = 0 | 1;
export const SUBTYPES: readonly Subtype[] = [0, 1];

/** A sound to encode, and what a bit costs compared to an error. */
export interface EncodingTask {
  readonly frames: readonly Frequencies[];
  readonly importance: readonly Importance[];
  readonly bitCost: number;
}

/** The scale of a band, its type in each frame, and what they cost. */
export interface BandChoice {
  readonly scale: number;
  readonly types: Uint8Array;
  readonly cost: number;
}

export function bandPart(
  { frames, importance, bitCost }: EncodingTask,
  frame: number,
  band: number,
) {
  return {
    frequencies: frames[frame],
    start: bandStarts[band],
    size: samplesPerBand[band],
    importance: importance[frame][band],
    bitCost,
  };
}

/** The type of the samples and their scale, for a band's type and the one in the frame before. */
export function bandFormat(
  band: number,
  { scale, subtype }: { scale: number; subtype: Subtype },
  type: number,
  typeBefore: number,
) {
  const [sampleType, scaleChange] = bandTypeTable(band)[type];
  const extraChange = band < LINKED_BANDS ? subtypes[subtype][typeBefore] : 0;
  return { sampleType, scaleCode: scale + scaleChange + extraChange };
}

/** Finds the types with the lowest cost for a band, for one scale at a time. */
export class TypeChooser {
  private readonly parts: readonly BandPart[];
  private readonly silenceCosts: readonly number[];
  private readonly peaks: readonly number[];
  private readonly known: Map<number, number>[];

  constructor(
    task: EncodingTask,
    private readonly band: number,
    private readonly subtype: Subtype,
  ) {
    this.parts = task.frames.map((_, frame) => bandPart(task, frame, band));
    const values = this.parts.map(({ frequencies, start, size }) =>
      frequencies.subarray(start, start + size),
    );
    this.silenceCosts = values.map(
      (own, frame) =>
        own.reduce((sum, value) => sum + value ** 2, 0) *
        this.parts[frame].importance *
        SILENCE_COST,
    );
    this.peaks = values.map((own) => own.reduce((max, v) => Math.max(max, Math.abs(v)), 0));
    this.known = this.parts.map(() => new Map<number, number>());
  }

  /** Goes through the frames and keeps the cheapest way to each type. */
  public choose(scale: number): BandChoice {
    const frameCount = this.parts.length;
    const cameFrom = new Uint8Array(frameCount * TYPE_COUNT);
    let costs = new Float64Array(TYPE_COUNT).fill(Infinity);
    costs[0] = 0;
    for (let frame = 0; frame < frameCount; frame++) {
      const next = new Float64Array(TYPE_COUNT).fill(Infinity);
      const { bitCost } = this.parts[frame];
      for (let type = 0; type < TYPE_COUNT; type++) {
        for (let before = 0; before < TYPE_COUNT; before++) {
          if (costs[before] === Infinity) continue;
          const cost =
            costs[before] +
            bitCost * typeChangeLengths[before][type] +
            this.frameCost(frame, scale, type, before);
          if (cost < next[type]) {
            next[type] = cost;
            cameFrom[frame * TYPE_COUNT + type] = before;
          }
        }
      }
      costs = next;
    }
    let type = costs.indexOf(Math.min(...costs));
    const cost = costs[type];
    const types = new Uint8Array(frameCount);
    for (let frame = frameCount - 1; frame >= 0; frame--) {
      types[frame] = type;
      type = cameFrom[frame * TYPE_COUNT + type];
    }
    return { scale, types, cost };
  }

  private frameCost(frame: number, scale: number, type: number, before: number): number {
    if (type === 0) return this.silenceCosts[frame];
    const { subtype, band } = this;
    const { sampleType, scaleCode } = bandFormat(band, { scale, subtype }, type, before);
    if (scaleCode > HIGHEST_SCALE) return Infinity;
    const key = scaleCode * TYPE_COUNT + sampleType;
    const known = this.known[frame].get(key);
    if (known !== undefined) return known;
    const cost = this.sampleCost(frame, sampleType, scaleFactor(scaleCode));
    this.known[frame].set(key, cost);
    return cost;
  }

  private sampleCost(frame: number, sampleType: number, step: number): number {
    // Larger samples than this don't fit in the 16 bits that the decoder has
    if (step * 2 ** (sampleType - 1) > 0x8000) return Infinity;
    if (step > Math.max(64, this.peaks[frame] * TOO_COARSE)) return Infinity;
    return quantizeBand(this.parts[frame], sampleType, step);
  }
}
