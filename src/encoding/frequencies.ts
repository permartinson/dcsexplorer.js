import { samplesPerBand } from "../decoding/bands.js";
import {
  FRAME_SIZE,
  OVERLAP,
  overlapCoefficients,
  SAMPLES_PER_FRAME,
} from "../decoding/InverseTransform.js";
import type { SoundFormat } from "../decoding/format.js";
import { frameGain } from "../decoding/level.js";
import { SAMPLE_RATE } from "../time.js";

/** The frequencies of one frame, in the order that the format stores them. The first is unused. */
export type Frequencies = Float64Array;

/** Where each band starts in the frequencies of a frame, and last where they end. */
export const bandStarts = samplesPerBand.reduce(
  (starts, size) => [...starts, starts[starts.length - 1] + size],
  [1],
);

/** The highest frequency that a sound can have, in Hz. */
export const HIGHEST_FREQUENCY = SAMPLE_RATE / 2;

/**
 * Undoes the overlap: frames that are multiplied by this before the transform, and mixed by the
 * decoder after it, give the samples that they were made from.
 */
const window = Float64Array.from({ length: FRAME_SIZE }, (_, i) => {
  const position = Math.min(i, FRAME_SIZE - 1 - i);
  if (position >= OVERLAP) return 1;
  const rising = overlapCoefficients[position] / 0x8000;
  const falling = overlapCoefficients[OVERLAP - 1 - position] / 0x8000;
  return rising / (rising ** 2 + falling ** 2);
});

const angles = Array.from({ length: FRAME_SIZE }, (_, i) => (2 * Math.PI * i) / FRAME_SIZE);
const cosines = Float64Array.from(angles, Math.cos);
const sines = Float64Array.from(angles, Math.sin);

/** How many frames it takes to store the samples. The last one ends with its overlap. */
export function framesFor(sampleCount: number): number {
  return Math.max(1, Math.ceil((sampleCount - OVERLAP) / SAMPLES_PER_FRAME));
}

/** The opposite of what the decoder does, except for the rounding. */
export function toFrequencies(
  samples: ArrayLike<number>,
  level: number,
  format: SoundFormat,
): Frequencies[] {
  const { multiplier, shift } = frameGain(level, format);
  // The games from 1993 give the opposite sign
  const sign = format === "1994" ? -1 : 1;
  const scale = sign / (FRAME_SIZE * (multiplier / 65536 / 2 ** shift));
  const windowed = new Float64Array(FRAME_SIZE);
  return Array.from({ length: framesFor(samples.length) }, (_, frame) => {
    const start = frame * SAMPLES_PER_FRAME;
    for (let i = 0; i < FRAME_SIZE; i++) windowed[i] = (samples[start + i] ?? 0) * window[i];
    const frequencies = new Float64Array(FRAME_SIZE);
    frequencies[1] = windowed.reduce((sum, value) => sum + value, 0) * scale;
    for (let k = 1; k < FRAME_SIZE / 2; k++) {
      let real = 0;
      let imaginary = 0;
      for (let i = 0; i < FRAME_SIZE; i++) {
        const angle = (k * i) % FRAME_SIZE;
        real += windowed[i] * cosines[angle];
        imaginary += windowed[i] * sines[angle];
      }
      frequencies[2 * k] = real * scale;
      frequencies[2 * k + 1] = -imaginary * scale;
    }
    return frequencies;
  });
}

/** The place of the first number in a frame that is above a frequency in Hz. */
export function placeAbove(frequency: number): number {
  return Math.max(2, 2 * Math.ceil((frequency * FRAME_SIZE) / SAMPLE_RATE));
}

/** Removes everything above a frequency in Hz. */
export function removeAbove(frames: readonly Frequencies[], frequency: number): void {
  const first = placeAbove(frequency);
  for (const frame of frames) frame.fill(0, first);
}
