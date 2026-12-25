import { DcsExplorerError } from "../DcsExplorerError.js";
import type { BitReader } from "./BitReader.js";
import type { Decoder } from "./Decoder.js";
import { addAndRound, product, wrap } from "./fixedPoint.js";
import { samplePairs } from "./samplePairs.js";
import { PrefixCode } from "./PrefixCode.js";

/** How many pairs of samples each band has. */
export const pairsPerBand = [2, 2, 2, 2, 3, 4, 5, 6, 5, 6, 7, 9, 11, 14, 12, 12, 12, 13];

export const END_OF_FRAME = -1;

/** The number of bits for each pair in a band. The header of the sound selects one of the codes. */
// prettier-ignore
export const bitCountCodes = [
  [[3, 0], [4, END_OF_FRAME], [4, 5], [3, 1], [3, 2], [2, 3], [2, 4]],
  [[3, 0], [4, END_OF_FRAME], [4, 3], [4, 4], [4, 7], [3, 1], [3, 2], [3, 5], [2, 6]],
  [[4, 0], [4, 1], [4, END_OF_FRAME], [4, 2], [4, 3], [4, 8], [3, 4], [3, 5], [3, 6], [2, 7]],
  [[4, 0], [4, 1], [4, END_OF_FRAME], [4, 2], [4, 3], [4, 9], [3, 4], [3, 5], [3, 6], [3, 7], [3, 8]],
].map((entries) => new PrefixCode(entries as [number, number][]));

/** How much higher the scale is than in the band before, plus one. */
// prettier-ignore
export const scaleChangeCode = new PrefixCode<number>([
  [2, 0], [2, 1], [4, 52], [4, 53], [4, 2], [4, 3], [7, 44], [7, 45], [7, 46],
  [7, 47], [7, 48], [7, 49], [7, 50], [7, 51], [7, 4], [7, 5], [7, 6], [7, 7],
  [7, 8], [7, 9], [7, 10], [7, 11], [8, 28], [8, 29], [8, 30], [8, 31], [8, 32],
  [8, 33], [8, 34], [8, 35], [8, 36], [8, 37], [8, 38], [8, 39], [8, 40], [8, 41],
  [8, 42], [8, 43], [8, 12], [8, 13], [8, 14], [8, 15], [8, 16], [8, 17], [8, 18],
  [8, 19], [8, 20], [8, 21], [8, 22], [8, 23], [8, 24], [8, 25], [8, 26], [8, 27],
]);

export const FIRST_SCALE = 26;
export const HIGHEST_SCALE = 57;
export const SCALE_COUNT = 54;
const SCALE_STEP = 0x9838;

/**
 * Decodes the type 1 sounds of the format that came before the one in Star Trek: The Next
 * Generation. Only Judge Dredd has them, and only a few. Each number in the sound stands for a pair
 * of samples in a table. The header is one byte: which code the bit counts have, and the number of
 * bands.
 */
export class PairDecoder implements Decoder {
  private readonly bitCountCode: PrefixCode<number>;
  private readonly bands: readonly number[];

  constructor(
    header: number,
    private readonly reader: BitReader,
  ) {
    this.bitCountCode = bitCountCodes[(header >> 5) & 3];
    const bandCount = header & 0x1f;
    if (bandCount > pairsPerBand.length) {
      throw new DcsExplorerError("damaged", "A sound has too many frequency bands.");
    }
    this.bands = pairsPerBand.slice(0, bandCount);
  }

  public addFrame(mix: Int16Array, multiplier: number): void {
    let scale = FIRST_SCALE;
    let position = 0;
    for (const pairCount of this.bands) {
      const bitCount = this.bitCountCode.read(this.reader);
      if (bitCount === END_OF_FRAME) return;
      if (bitCount === 0) {
        position += pairCount * 2;
        continue;
      }
      let bandScale = scale + scaleChangeCode.read(this.reader) - 1 + bitCount * 2;
      if (bandScale > HIGHEST_SCALE) bandScale -= SCALE_COUNT;
      scale = bandScale - bitCount * 2;
      const factor = wrap(Math.floor((pairScaleFactor(bandScale) * multiplier) / 0x8000));
      for (let i = 0; i < pairCount; i++) {
        const pair = 2 ** bitCount + this.reader.readUnsigned(bitCount);
        for (const sample of [samplePairs[pair * 2], samplePairs[pair * 2 + 1]]) {
          mix[position] = addAndRound(mix[position] * 0x10000, product(sample, factor));
          position++;
        }
      }
    }
  }
}

/** Four steps in the scale double it. */
export function pairScaleFactor(scale: number): number {
  let mantissa = 0x8000;
  for (let i = 0; i < (scale & 3); i++) mantissa = (mantissa * SCALE_STEP) >>> 15;
  return (mantissa << (scale >> 2)) >>> 16;
}
