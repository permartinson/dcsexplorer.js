import { wrap } from "./fixedPoint.js";

// How a frame is divided into frequency bands, in the 1994 format if nothing else is said. Used for
// decoding and encoding.
export const BAND_COUNT = 16;
export const END_OF_BANDS = 0x7f;
/** In a header byte: the band only has every other frequency. */
export const HALF_DENSITY = 0x40;
export const samplesPerBand = [7, 8, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 16, 32];

const scaleMantissas = [0x8000, 0x9838, 0xb505, 0xd745];

/** In type 1 sounds a band's type also changes its scale: [type, added to the scale code]. */
type BandTypeTable = readonly (readonly [type: number, scaleChange: number])[];
// prettier-ignore
const bands0To2: BandTypeTable = [
  [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [4, 2], [4, 5], [5, 5],
  [5, 9], [5, 13], [6, 13], [6, 17], [6, 21], [7, 25], [7, 29], [8, 29],
];
// prettier-ignore
const bands3To5: BandTypeTable = [
  [0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [4, 2], [4, 7], [4, 11],
  [5, 11], [5, 15], [5, 19], [5, 23], [6, 23], [6, 27], [6, 31], [7, 31],
];
// prettier-ignore
const bands6To15: BandTypeTable = [
  [0, 0], [1, 0], [2, 0], [3, 0], [3, 2], [4, 2], [4, 7], [4, 11],
  [5, 11], [5, 15], [5, 19], [5, 23], [6, 23], [6, 27], [6, 31], [7, 35],
];

/** The table for a band in a type 1 sound. */
export function bandTypeTable(band: number): BandTypeTable {
  if (band < 3) return bands0To2;
  return band < 6 ? bands3To5 : bands6To15;
}

/** For bands 0 to 2 in type 1 sounds: added to the scale code, by the type in the frame before. */
export const scaleChangeSubtype0 = [0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
export const scaleChangeSubtype3 = [0, 0, 0, 0, 1, 2, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4];

/** What the samples of a band are multiplied by. Four steps in the code double it. */
export function scaleFactor(scaleCode: number): number {
  return scaleMantissas[scaleCode & 3] >> (15 - ((scaleCode >> 2) & 15));
}

/** A sample from a band as it is added to the mix. The factor is from `scaleFactor()`. */
export function scaleSample(sample: number, factor: number, multiplier: number): number {
  const scaled = wrap(sample * factor);
  return wrap(Math.floor(((scaled & 0xffff) + scaled * multiplier) / 65536));
}
