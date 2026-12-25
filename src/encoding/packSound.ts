import { BAND_COUNT, END_OF_BANDS, scaleFactor } from "../decoding/bands.js";
import { BitWriter } from "./BitWriter.js";
import {
  bandFormat,
  bandPart,
  HIGHEST_SCALE,
  LINKED_BANDS,
  SUBTYPES,
  TypeChooser,
  typeChangeCodewords,
} from "./chooseTypes.js";
import type { BandChoice, EncodingTask, Subtype } from "./chooseTypes.js";
import type { PackedSound } from "./createPackers.js";
import { bandCodewords } from "./quantizeBand.js";

const FLAG = 0x80;
const USUAL_SCALE = 22;
const FIRST_SEARCH_STEP = 8;
const NEXT_SEARCH_STEP = 2;

/** The best choices for each band, for both subtypes. */
export type BandChoices = readonly (readonly BandChoice[])[];

/**
 * Finds the best scale and types for every band. `near` has the choices for almost the same task,
 * so that the search is shorter.
 */
export function chooseBands(task: EncodingTask, near?: BandChoices): BandChoices {
  const choices: BandChoice[][] = [];
  for (const subtype of SUBTYPES) {
    choices.push(
      Array.from({ length: BAND_COUNT }, (_, band) => {
        if (subtype > 0 && band >= LINKED_BANDS) return choices[0][band];
        return findScale(new TypeChooser(task, band, subtype), near?.[subtype][band].scale);
      }),
    );
  }
  return choices;
}

/** Goes up or down in smaller and smaller steps for as long as it gets better. */
export function findScale(
  chooser: { choose(scale: number): BandChoice },
  near: number | undefined,
): BandChoice {
  const tried = new Map<number, BandChoice>();
  const tryScale = (scale: number): BandChoice => {
    const choice = tried.get(scale) ?? chooser.choose(scale);
    tried.set(scale, choice);
    return choice;
  };
  let best = tryScale(near ?? USUAL_SCALE);
  let step = near === undefined ? FIRST_SEARCH_STEP : NEXT_SEARCH_STEP;
  while (step >= 1) {
    const better = [best.scale + step, best.scale - step]
      .filter((scale) => scale >= 0 && scale <= HIGHEST_SCALE)
      .map(tryScale)
      .find(({ cost }) => cost < best.cost);
    if (better) best = better;
    else step >>= 1;
  }
  return best;
}

/** Writes the sound as it is in the ROM: the number of frames, the header and the frames. */
export function packSound(task: EncodingTask, choices: BandChoices): PackedSound {
  const totals = choices.map((bands) => bands.reduce((sum, { cost }) => sum + cost, 0));
  const subtype: Subtype = totals[1] < totals[0] ? 1 : 0;
  const bands = choices[subtype];
  const isUsed = bands.map(({ types }) => types.some((type) => type !== 0));
  const bandCount = isUsed.lastIndexOf(true) + 1;
  const header = Array.from({ length: BAND_COUNT }, (_, band) => {
    const isFlagged = band === 0 || (band === 2 && subtype === 1);
    return (band < bandCount ? bands[band].scale : END_OF_BANDS) | (isFlagged ? FLAG : 0);
  });

  const writer = new BitWriter();
  const used = bands.slice(0, bandCount);
  for (let frame = 0; frame < task.frames.length; frame++) {
    const typeBefore = (band: number) => (frame === 0 ? 0 : bands[band].types[frame - 1]);
    used.forEach(({ types }, band) => {
      const word = typeChangeCodewords.get(types[frame] - typeBefore(band));
      if (word) writer.write(word.bits, word.length);
    });
    used.forEach(({ types, scale }, band) => {
      if (types[frame] === 0) return;
      const format = bandFormat(band, { scale, subtype }, types[frame], typeBefore(band));
      const step = scaleFactor(format.scaleCode);
      for (const word of bandCodewords(bandPart(task, frame, band), format.sampleType, step)) {
        writer.write(word.bits, word.length);
      }
    });
  }
  const frameCount = task.frames.length;
  return {
    bytes: Uint8Array.from([frameCount >> 8, frameCount & 0xff, ...header, ...writer.toBytes()]),
    cost: totals[subtype],
  };
}
