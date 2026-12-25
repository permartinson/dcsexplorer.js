import { sampleCodes, TWO_ZEROS } from "../decoding/codebooks.js";
import type { Codeword } from "../decoding/PrefixCode.js";

const HIGHEST_TYPE = 8;
const MAX_BAND_SIZE = 32;
/** Marks two zeros that share one codeword. No sample is this large. */
const PAIR = 1000;

/** What the samples of a band type can be, and how long their codewords are. */
interface SampleType {
  readonly lowest: number;
  readonly highest: number;
  readonly lengths: Uint8Array;
  readonly pairLength: number;
  readonly codewords: ReadonlyMap<number | typeof TWO_ZEROS, Codeword> | undefined;
}

const sampleTypes = Array.from({ length: HIGHEST_TYPE }, (_, i) => describeType(i + 1));

function describeType(type: number): SampleType {
  const lowest = -(2 ** (type - 1));
  const highest = type === 1 ? 0 : 2 ** (type - 1) - 1;
  const codewords = type <= sampleCodes.length ? sampleCodes[type - 1].codewords() : undefined;
  const lengths = Uint8Array.from(
    { length: highest - lowest + 1 },
    (_, i) => codewords?.get(lowest + i)?.length ?? type,
  );
  const pairLength = codewords?.get(TWO_ZEROS)?.length ?? Infinity;
  return { lowest, highest, lengths, pairLength, codewords };
}

export interface BandPart {
  readonly frequencies: Float64Array;
  readonly start: number;
  readonly size: number;
  /** What an error costs, and what a bit costs. */
  readonly importance: number;
  readonly bitCost: number;
}

const costs = new Float64Array(MAX_BAND_SIZE + 1);
const choices = new Int16Array(MAX_BAND_SIZE);

/**
 * Finds the samples with the lowest cost for errors and bits together, from the last to the first.
 * Returns the cost. The samples are left in `choices`.
 */
export function quantizeBand(part: BandPart, type: number, step: number): number {
  const { frequencies, start, size, importance, bitCost } = part;
  const { lowest, highest, lengths, pairLength } = sampleTypes[type - 1];
  costs[size] = 0;
  for (let i = size - 1; i >= 0; i--) {
    const wanted = frequencies[start + i];
    const nearest = Math.max(lowest, Math.min(highest, Math.round(wanted / step)));
    let choice = nearest;
    let best = importance * (wanted - nearest * step) ** 2 + bitCost * lengths[nearest - lowest];
    if (nearest !== 0) {
      const smaller = nearest > 0 ? nearest - 1 : nearest + 1;
      const cost =
        importance * (wanted - smaller * step) ** 2 + bitCost * lengths[smaller - lowest];
      if (cost < best) {
        best = cost;
        choice = smaller;
      }
    }
    best += costs[i + 1];
    if (i + 1 < size && pairLength !== Infinity) {
      const next = frequencies[start + i + 1];
      const cost =
        importance * (wanted * wanted + next * next) + bitCost * pairLength + costs[i + 2];
      if (cost < best) {
        best = cost;
        choice = PAIR;
      }
    }
    costs[i] = best;
    choices[i] = choice;
  }
  return costs[0];
}

/** The codewords for a band, with the same choices as in `quantizeBand()`. */
export function bandCodewords(part: BandPart, type: number, step: number): Codeword[] {
  quantizeBand(part, type, step);
  const { codewords } = sampleTypes[type - 1];
  const words: Codeword[] = [];
  for (let i = 0; i < part.size; i += choices[i] === PAIR ? 2 : 1) {
    const value = choices[i] === PAIR ? TWO_ZEROS : choices[i];
    words.push(codewords?.get(value) ?? { length: type, bits: Number(value) & (2 ** type - 1) });
  }
  return words;
}
