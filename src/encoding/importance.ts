import { BAND_COUNT, samplesPerBand } from "../decoding/bands.js";
import { FRAME_SECONDS } from "../time.js";
import { bandStarts } from "./frequencies.js";
import type { Frequencies } from "./frequencies.js";

/** How much an error costs in each band of a frame. */
export type Importance = Float64Array;

/** A part of a sound that gets more or less of the space than the rest. */
export interface SoundSection {
  /** Where it starts and ends, in seconds. */
  readonly start: number;
  readonly end: number;
  /** How much lower the noise from the encoding should be than in the rest, in dB. */
  readonly quality: number;
}

export interface ImportanceOptions {
  readonly bandQuality?: readonly number[];
  readonly sections?: readonly SoundSection[];
}

/**
 * The noise may grow with the energy in the band, but slower than the energy. The number is
 * close to what the sounds in the games have, and gave the best results in tests with them.
 */
const NOISE_GROWTH = 0.6;
/** How much a band that is weaker in the frame before or after counts. Noise is heard there. */
const NEIGHBOUR_SHARE = 0.5;
const SILENCE = 1;

const fromDecibels = (value: number) => 10 ** (value / 10);

export function findImportance(
  frames: readonly Frequencies[],
  { bandQuality = [], sections = [] }: ImportanceOptions,
): Importance[] {
  const energies = frames.map(bandEnergies);
  return energies.map((energy, frame) => {
    const time = (frame + 0.5) * FRAME_SECONDS;
    const sectionQuality = sections
      .filter(({ start, end }) => time >= start && time < end)
      .reduce((sum, { quality }) => sum + quality, 0);
    return energy.map((own, band) => {
      const before = energies[frame - 1]?.[band] ?? own;
      const after = energies[frame + 1]?.[band] ?? own;
      const weakest = Math.min(own, before, after);
      const heard = own ** (1 - NEIGHBOUR_SHARE) * weakest ** NEIGHBOUR_SHARE;
      const quality = sectionQuality + (bandQuality[band] ?? 0);
      return fromDecibels(quality) / heard ** NOISE_GROWTH;
    });
  });
}

function bandEnergies(frame: Frequencies): Float64Array {
  return Float64Array.from({ length: BAND_COUNT }, (_, band) => {
    let sum = 0;
    for (let i = bandStarts[band]; i < bandStarts[band + 1]; i++) sum += frame[i] ** 2;
    return sum / samplesPerBand[band] + SILENCE;
  });
}
