import { decodeSound } from "../decoding/decodeSound.js";
import { SAMPLES_PER_FRAME } from "../decoding/InverseTransform.js";
import { FRAME_SECONDS } from "../time.js";
import { HIGHEST_FREQUENCY, framesFor, removeAbove, toFrequencies } from "./frequencies.js";
import { findImportance } from "./importance.js";
import type { ImportanceOptions } from "./importance.js";
import { chooseBands, packSound } from "./packSound.js";
import type { BandChoices } from "./packSound.js";

/** How the space in the ROM is used. What is left out is chosen automatically. */
export interface EncodingSettings extends ImportanceOptions {
  readonly highCut?: number;
}

export interface EncodingRequest {
  readonly samples: ArrayLike<number>;
  readonly level: number;
  /** The most bytes that the sound can take. */
  readonly maxSize: number;
  readonly settings: EncodingSettings;
}

export interface EncodingResult {
  readonly bytes: Uint8Array;
  readonly samples: Int16Array;
  readonly highCut: number;
}

const FIRST_BIT_COST = 10;
const BIT_COST_STEP = 4;
const MAX_TRIALS = 14;
/** Close enough to the most bytes that the sound can take. */
const FULL_ENOUGH = 0.99;
const SMALLEST_CHANGE = 1.005;

const OVERFLOW = 0x8000;
const MAX_OVERFLOW_ROUNDS = 8;
const LOWER_BY = 0.12;

/**
 * Where the treble ends for a number of kilobits per second. More treble leaves less space for
 * the rest. Most sounds in the games have 20 to 40 kilobits per second and end a step lower, but
 * sounded better with more treble in listening tests. Below 5,859 Hz nothing is gained.
 */
const usualHighCuts = [
  { below: 14, highCut: 5859 },
  { below: 20, highCut: 7812 },
  { below: 44, highCut: 9765 },
  { below: 80, highCut: 11718 },
];

export function automaticHighCut(maxSize: number, sampleCount: number): number {
  const kilobits = (maxSize * 8) / 1000 / (framesFor(sampleCount) * FRAME_SECONDS);
  return usualHighCuts.find(({ below }) => kilobits < below)?.highCut ?? HIGHEST_FREQUENCY;
}

/**
 * Encodes a sound so that it takes at most `maxSize` bytes, as close to the samples as it can.
 * Returns undefined if there isn't room even for the lowest quality.
 */
export function encodeSound(request: EncodingRequest): EncodingResult | undefined {
  const { level, maxSize, settings } = request;
  const highCut = settings.highCut ?? automaticHighCut(maxSize, request.samples.length);
  const input = Float64Array.from(request.samples);
  for (let round = 0; ; round++) {
    const bytes = fitSound(input, { level, maxSize, settings, highCut });
    if (!bytes) return undefined;
    const samples = decodeSound(bytes, 0, level, "1994");
    if (round === MAX_OVERFLOW_ROUNDS || !lowerOverflows(input, samples)) {
      return { bytes, samples, highCut };
    }
  }
}

interface FitOptions {
  readonly level: number;
  readonly maxSize: number;
  readonly settings: EncodingSettings;
  readonly highCut: number;
}

/** Tries different costs for a bit until the size is right. */
function fitSound(samples: Float64Array, options: FitOptions): Uint8Array | undefined {
  const { level, maxSize, settings, highCut } = options;
  const frames = toFrequencies(samples, level);
  removeAbove(frames, highCut);
  const importance = findImportance(frames, settings);

  let bitCost = FIRST_BIT_COST;
  let tooLow = 0;
  let highEnough = Infinity;
  let near: BandChoices | undefined;
  let best: Uint8Array | undefined;
  for (let trial = 0; trial < MAX_TRIALS; trial++) {
    const task = { frames, importance, bitCost };
    near = chooseBands(task, near);
    const bytes = packSound(task, near);
    if (bytes.length <= maxSize) {
      if (!best || bytes.length > best.length) best = bytes;
      highEnough = bitCost;
    } else {
      tooLow = bitCost;
    }
    const isFull = best !== undefined && best.length > maxSize * FULL_ENOUGH;
    if (isFull || highEnough / tooLow < SMALLEST_CHANGE) break;
    if (tooLow === 0) bitCost = highEnough / BIT_COST_STEP;
    else if (highEnough === Infinity) bitCost = tooLow * BIT_COST_STEP;
    else bitCost = Math.sqrt(tooLow * highEnough);
  }
  return best;
}

/**
 * The sound board adds in 16 bits. When the sound is as loud as it can be, the noise from the
 * encoding can make a sum too large, and then it jumps from the highest value to the lowest. The
 * samples around such a place are lowered. Returns false if there is none.
 */
function lowerOverflows(input: Float64Array, output: Int16Array): boolean {
  const places: number[] = [];
  for (let i = 0; i < input.length; i++) {
    if (Math.abs(input[i] - output[i]) > OVERFLOW) places.push(i);
  }
  const gains = new Float64Array(input.length).fill(1);
  for (const place of places) {
    for (let i = -SAMPLES_PER_FRAME; i <= SAMPLES_PER_FRAME; i++) {
      if (place + i < 0 || place + i >= input.length) continue;
      const nearness = 0.5 + 0.5 * Math.cos((Math.PI * i) / SAMPLES_PER_FRAME);
      gains[place + i] = Math.min(gains[place + i], 1 - LOWER_BY * nearness);
    }
  }
  for (let i = 0; i < input.length; i++) input[i] *= gains[i];
  return places.length > 0;
}
