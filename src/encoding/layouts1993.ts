import { BAND_COUNT } from "../decoding/bands.js";
import type { SoundFormat } from "../decoding/format.js";

const FREQUENCY_COUNT = 256;
const SAMPLES_PER_BAND = 16;

/** The frequencies of a band. At half density it only has every other one. */
export interface BandPlace {
  readonly isHalf: boolean;
  /** Where it starts, and how many frequencies it covers. */
  readonly start: number;
  readonly width: number;
  /** The first frequency that it has, from the start, and the distance between them. */
  readonly first: number;
  readonly step: number;
  readonly sampleCount: number;
}

/** How a sound from 1993 is divided into bands. */
export interface Layout {
  readonly isType1: boolean;
  readonly bands: readonly BandPlace[];
}

/** How many of the lowest bands can have all their frequencies. The games' sounds have 2 to 8. */
const fullBandCounts = [4, 2, 6, 8, BAND_COUNT];

/**
 * The layouts to choose from, for frequencies below `end`. The games before Star Trek: The Next
 * Generation have another type 1, which isn't encoded, since type 0 can be used for any sound.
 */
export function findLayouts(format: SoundFormat, end: number): Layout[] {
  const types = format === "1993" ? [true, false] : [false];
  return types.flatMap((isType1) => {
    const layouts = fullBandCounts.map((count) => ({
      isType1,
      bands: placeBands(isType1, count, end),
    }));
    // With few bands, those with many full ones are the same
    return layouts.filter(({ bands }, i) => {
      const key = (places: readonly BandPlace[]) => places.map(({ isHalf }) => isHalf).join();
      return layouts.findIndex((other) => key(other.bands) === key(bands)) === i;
    });
  });
}

function placeBands(isType1: boolean, fullCount: number, end: number): BandPlace[] {
  const bands: BandPlace[] = [];
  let start = 1;
  while (bands.length < BAND_COUNT && start < end) {
    const place = isType1
      ? placeType1(start, bands.length, fullCount)
      : placeType0(start, bands.length >= fullCount);
    if (start + place.first + (place.sampleCount - 1) * place.step >= FREQUENCY_COUNT) break;
    bands.push(place);
    start += place.width;
  }
  return bands;
}

function placeType0(start: number, isHalf: boolean): BandPlace {
  const width = isHalf ? SAMPLES_PER_BAND * 2 : SAMPLES_PER_BAND;
  const [first, step] = isHalf ? [1, 2] : [0, 1];
  return { isHalf, start, width, first, step, sampleCount: SAMPLES_PER_BAND };
}

/** The first band has one frequency less. */
function placeType1(start: number, band: number, fullCount: number): BandPlace {
  const isHalf = band >= fullCount;
  const width = band === 0 ? SAMPLES_PER_BAND - 1 : SAMPLES_PER_BAND;
  const [step, sampleCount] = isHalf ? [2, SAMPLES_PER_BAND / 2] : [1, width];
  return { isHalf, start, width, first: 0, step, sampleCount };
}
