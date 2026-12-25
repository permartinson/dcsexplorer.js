import {
  bitCountCodes,
  END_OF_FRAME,
  FIRST_SCALE,
  SCALE_COUNT,
  pairsPerBand,
  scaleChangeCode,
} from "../decoding/PairDecoder.js";
import { BitWriter } from "./BitWriter.js";
import type { EncodingTask } from "./chooseTypes.js";
import type { PackedSound, Packer } from "./createPackers.js";
import { findPairOptions, pairBandStarts, pairNumbers } from "./pairCosts.js";
import type { PairOption } from "./pairCosts.js";

const TYPE_1 = 0x80;
const CODE_SHIFT = 5;

const bitCountCodewords = bitCountCodes.map((code) => code.codewords());
const scaleChangeCodewords = scaleChangeCode.codewords();
const scaleChangeLengths = Array.from(
  { length: SCALE_COUNT },
  (_, change) => scaleChangeCodewords.get(change)?.length ?? Infinity,
);

/** The cheapest way to a scale: the last option, and what came before it. */
interface Path {
  readonly cost: number;
  readonly scale: number;
  readonly option?: PairOption;
  readonly before?: Path;
}

/**
 * The ways to pack a sound with pairs of samples, as in some sounds in Judge Dredd: one for each
 * code. The errors are the same for all of them, so they are only calculated once.
 */
export function createPairPackers(sound: Omit<EncodingTask, "bitCost">, end: number): Packer[] {
  const bandCount = pairBandStarts.slice(0, -1).filter((start) => start < end).length;
  const bands = Array.from({ length: bandCount }, (_, band) => band);
  const options = sound.frames.map((_, frame) =>
    bands.map((band) => findPairOptions(sound, frame, band)),
  );
  return bitCountCodewords.map(
    (_, code): Packer =>
      (bitCost) =>
        packPairs(sound, options, { code, bitCost, bandCount }),
  );
}

interface PairSettings {
  readonly code: number;
  readonly bitCost: number;
  readonly bandCount: number;
}

function packPairs(
  { frames }: Omit<EncodingTask, "bitCost">,
  options: readonly (readonly (readonly PairOption[])[])[],
  settings: PairSettings,
): PackedSound {
  const writer = new BitWriter();
  let cost = 0;
  frames.forEach((frequencies, frame) => {
    const best = chooseOptions(options[frame], settings);
    cost += best.cost;
    writeFrame(writer, frequencies, best.chosen, settings.code);
  });
  const header = TYPE_1 | (settings.code << CODE_SHIFT) | settings.bandCount;
  const count = frames.length;
  return { bytes: Uint8Array.from([count >> 8, count & 0xff, header, ...writer.toBytes()]), cost };
}

/** The scale is written as the change from the band before, and it is less with more bits. */
function scaleChange({ bitCount, scale }: PairOption, before: number): number {
  return (scale - before + 1 - bitCount * 2 + SCALE_COUNT * 2) % SCALE_COUNT;
}

/** Finds the cheapest options for the bands of a frame. */
function chooseOptions(bands: readonly (readonly PairOption[])[], settings: PairSettings) {
  const { code, bitCost } = settings;
  let paths: Path[] = [{ cost: 0, scale: FIRST_SCALE }];
  for (const [band, options] of bands.entries()) {
    const next = new Map<number, Path>();
    for (const option of options) {
      const word = bitCountCodewords[code].get(option.bitCount);
      if (!word) continue;
      const isEmpty = option.bitCount === 0;
      const bits = word.length + option.bitCount * pairsPerBand[band];
      for (const before of paths) {
        const change = isEmpty ? 0 : scaleChangeLengths[scaleChange(option, before.scale)];
        const cost = before.cost + option.errorCost + bitCost * (bits + change);
        const scale = isEmpty ? before.scale : option.scale - option.bitCount * 2;
        if (cost < (next.get(scale)?.cost ?? Infinity)) {
          next.set(scale, { cost, scale, option, before });
        }
      }
    }
    paths = [...next.values()];
  }
  const best = paths.reduce((a, b) => (b.cost < a.cost ? b : a));
  const chosen: PairOption[] = [];
  for (let path: Path | undefined = best; path?.option; path = path.before) {
    chosen.unshift(path.option);
  }
  return { cost: best.cost, chosen };
}

function writeFrame(
  writer: BitWriter,
  frequencies: Float64Array,
  chosen: readonly PairOption[],
  code: number,
): void {
  const writeBitCount = (value: number) => {
    const word = bitCountCodewords[code].get(value);
    if (word) writer.write(word.bits, word.length);
  };
  const usedCount = chosen.map(({ bitCount }) => bitCount > 0).lastIndexOf(true) + 1;
  let scale = FIRST_SCALE;
  chosen.slice(0, usedCount).forEach((option, band) => {
    const { bitCount } = option;
    writeBitCount(bitCount);
    if (bitCount === 0) return;
    const word = scaleChangeCodewords.get(scaleChange(option, scale));
    if (word) writer.write(word.bits, word.length);
    scale = option.scale - bitCount * 2;
    for (const number of pairNumbers(frequencies, band, option)) writer.write(number, bitCount);
  });
  if (usedCount < chosen.length) writeBitCount(END_OF_FRAME);
}
