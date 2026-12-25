import { decodeSound } from "../decoding/decodeSound.js";
import type { SoundFormat } from "../decoding/format.js";
import { SAMPLES_PER_FRAME } from "../decoding/InverseTransform.js";
import { FRAME_SECONDS } from "../time.js";
import { HIGHEST_FREQUENCY, framesFor, removeAbove, toFrequencies } from "./frequencies.js";
import { findImportance } from "./importance.js";
import type { ImportanceOptions } from "./importance.js";
import { createPackers } from "./createPackers.js";
import type { PackedSound, Packer } from "./createPackers.js";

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
  readonly format: SoundFormat;
  /** The address of the sound is odd, as for some in Judge Dredd. */
  readonly startsAtOdd?: boolean;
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

/** How much more space the formats need for the same quality, measured with the same sounds. */
function spaceNeeded({ format, startsAtOdd = false }: EncodingRequest): number {
  if (format === "1994") return 1;
  if (startsAtOdd) return 1.1;
  return format === "1993" ? 1.2 : 1.3;
}

function automaticHighCut(request: EncodingRequest): number {
  const { maxSize, samples } = request;
  const seconds = framesFor(samples.length) * FRAME_SECONDS;
  const kilobits = (maxSize * 8) / 1000 / seconds / spaceNeeded(request);
  return usualHighCuts.find(({ below }) => kilobits < below)?.highCut ?? HIGHEST_FREQUENCY;
}

/**
 * Encodes a sound so that it takes at most `maxSize` bytes, as close to the samples as it can.
 * Returns undefined if there isn't room even for the lowest quality.
 */
export function encodeSound(request: EncodingRequest): EncodingResult | undefined {
  const { level, maxSize, settings, format, startsAtOdd = false } = request;
  const highCut = settings.highCut ?? automaticHighCut(request);
  const input = Float64Array.from(request.samples);
  let packerIndex: number | undefined;
  for (let round = 0; ; round++) {
    const options = { level, maxSize, settings, highCut, format, startsAtOdd, packerIndex };
    const fitting = fitSound(input, options);
    if (!fitting) return undefined;
    const { bytes } = fitting;
    packerIndex = fitting.packerIndex;
    const samples = decodeSound(bytes, 0, level, format);
    if (round === MAX_OVERFLOW_ROUNDS || !lowerOverflows(input, samples)) {
      return { bytes, samples, highCut };
    }
  }
}

interface FitOptions extends Omit<EncodingRequest, "samples"> {
  readonly highCut: number;
  /** Which of the ways to pack the sound to use, if that is already known. */
  readonly packerIndex: number | undefined;
}

/** Finds the best way to divide the sound into bands, and the right size. */
function fitSound(samples: Float64Array, options: FitOptions) {
  const { level, maxSize, settings, highCut, format, startsAtOdd = false } = options;
  const frames = toFrequencies(samples, level, format);
  removeAbove(frames, highCut);
  const importance = findImportance(frames, settings);

  const packers = createPackers({ frames, importance, highCut, format, startsAtOdd });
  const { packerIndex = 0 } = options;
  const first = findBitCost(packers[packerIndex], maxSize, FIRST_BIT_COST);
  if (!first || packers.length === 1 || options.packerIndex !== undefined) {
    return first && { bytes: first.bytes, packerIndex };
  }
  const costs = packers.map((packer) => packer(first.bitCost).cost);
  const best = costs.indexOf(Math.min(...costs));
  const fitting = best === 0 ? first : findBitCost(packers[best], maxSize, first.bitCost);
  return { bytes: (fitting ?? first).bytes, packerIndex: fitting ? best : 0 };
}

interface FittingSound extends PackedSound {
  readonly bitCost: number;
}

/** Tries different costs for a bit until the size is right. */
function findBitCost(packer: Packer, maxSize: number, start: number): FittingSound | undefined {
  let bitCost = start;
  let tooLow = 0;
  let highEnough = Infinity;
  let best: FittingSound | undefined;
  for (let trial = 0; trial < MAX_TRIALS; trial++) {
    const packed = packer(bitCost);
    const size = packed.bytes.length;
    if (size <= maxSize) {
      if (!best || size > best.bytes.length) best = { ...packed, bitCost };
      highEnough = bitCost;
    } else {
      tooLow = bitCost;
    }
    const isFull = best !== undefined && best.bytes.length > maxSize * FULL_ENOUGH;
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
