import {
  HIGHEST_SCALE,
  pairScaleFactor,
  pairsPerBand,
  SCALE_COUNT,
} from "../decoding/PairDecoder.js";
import { samplePairs } from "../decoding/samplePairs.js";
import { bandOfFrequency, SILENCE_COST } from "./chooseTypes.js";
import type { EncodingTask } from "./chooseTypes.js";

export const HIGHEST_BIT_COUNT = 9;
/** The samples in the table are this many times larger than what they stand for. */
const TABLE_UNIT = 0x4000;
/** How many scales to try, around the one that gives the pairs the right size. */
const NEARBY_SCALES = 3;
const LOWEST_SCALE = HIGHEST_SCALE - SCALE_COUNT + 1;

const scales = Array.from({ length: SCALE_COUNT }, (_, i) => LOWEST_SCALE + i);
const steps = new Map(scales.map((scale) => [scale, pairScaleFactor(scale) / TABLE_UNIT]));

/** The usual size of the samples in the pairs for a number of bits. */
const usualSizes = Array.from({ length: HIGHEST_BIT_COUNT + 1 }, (_, bitCount) => {
  const samples = samplePairs.subarray(2 ** bitCount * 2, 2 ** bitCount * 4);
  return Math.sqrt(samples.reduce((sum, value) => sum + value ** 2, 0) / samples.length);
});

/** Where each band starts, and last where they end. */
export const pairBandStarts = pairsPerBand.reduce(
  (starts, count) => [...starts, starts[starts.length - 1] + count * 2],
  [0],
);

/** A number of bits and a scale for a band, and what the error costs. */
export interface PairOption {
  readonly bitCount: number;
  readonly scale: number;
  readonly errorCost: number;
}

/** The sounds from 1993 with pairs have the first frequency first, and then an unused place. */
const frequencyAt = (frequencies: Float64Array, place: number) =>
  place < 2 ? frequencies[1 - place] : frequencies[place];

/** What is reasonable for a band in a frame. The first option is an empty band. */
export function findPairOptions(
  { frames, importance }: Pick<EncodingTask, "frames" | "importance">,
  frame: number,
  band: number,
): PairOption[] {
  const wanted: number[] = [];
  const weights: number[] = [];
  for (let place = pairBandStarts[band]; place < pairBandStarts[band + 1]; place++) {
    wanted.push(frequencyAt(frames[frame], place));
    weights.push(importance[frame][bandOfFrequency[place]]);
  }
  const energy = wanted.reduce((sum, value, i) => sum + value ** 2 * weights[i], 0);
  const options = [{ bitCount: 0, scale: 0, errorCost: energy * SILENCE_COST }];
  const size = Math.sqrt(wanted.reduce((sum, value) => sum + value ** 2, 0) / wanted.length);
  if (size < 1) return options;
  for (let bitCount = 1; bitCount <= HIGHEST_BIT_COUNT; bitCount++) {
    for (const scale of scalesNear(size / usualSizes[bitCount])) {
      let errorCost = 0;
      for (let i = 0; i < wanted.length; i += 2) {
        errorCost += findPair(wanted, i, { bitCount, scale }, weights).cost;
      }
      options.push({ bitCount, scale, errorCost });
    }
  }
  return options;
}

function scalesNear(step: number): number[] {
  const usual = scales.findIndex((scale) => (steps.get(scale) ?? 0) >= step);
  const middle = usual === -1 ? scales.length - 1 : usual;
  return scales.slice(Math.max(0, middle - NEARBY_SCALES), middle + NEARBY_SCALES + 1);
}

/** The numbers for the pairs in a band. */
export function pairNumbers(
  frequencies: Float64Array,
  band: number,
  format: Pick<PairOption, "bitCount" | "scale">,
): number[] {
  const numbers: number[] = [];
  for (let place = pairBandStarts[band]; place < pairBandStarts[band + 1]; place += 2) {
    const wanted = [frequencyAt(frequencies, place), frequencyAt(frequencies, place + 1)];
    numbers.push(findPair(wanted, 0, format, [1, 1]).number);
  }
  return numbers;
}

/** The nearest pair in the table to the values at `i` and after it. */
function findPair(
  wanted: readonly number[],
  i: number,
  { bitCount, scale }: Pick<PairOption, "bitCount" | "scale">,
  weights: readonly number[],
) {
  const step = steps.get(scale) ?? 0;
  const count = 2 ** bitCount;
  const [x, y] = [wanted[i], wanted[i + 1]];
  let number = 0;
  let cost = Infinity;
  for (let candidate = 0; candidate < count; candidate++) {
    const pair = (count + candidate) * 2;
    const own =
      (x - samplePairs[pair] * step) ** 2 * weights[i] +
      (y - samplePairs[pair + 1] * step) ** 2 * weights[i + 1];
    if (own < cost) {
      cost = own;
      number = candidate;
    }
  }
  return { number, cost };
}
