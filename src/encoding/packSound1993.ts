import { BAND_COUNT, HALF_DENSITY, scaleFactor } from "../decoding/bands.js";
import { BitWriter } from "./BitWriter.js";
import type { BandChoice, EncodingTask } from "./chooseTypes.js";
import {
  bitsForType,
  EMPTY_AGAIN,
  isEmptyType,
  quantize,
  typeChangeCodewords1993,
  TypeChooser1993,
} from "./chooseTypes1993.js";
import type { FrameStart } from "./chooseTypes1993.js";
import type { PackedSound } from "./createPackers.js";
import type { BandPlace, Layout } from "./layouts1993.js";
import { findScale } from "./packSound.js";

const TYPE_1 = 0x80;
/** The program in the first two games needs all eight bits, although the last seven are enough
 * in Star Trek: The Next Generation. The sounds in all three games have this. */
const AFTER_LAST_BAND = 0xff;
const TYPE_BITS = 4;
/** Type 0 sounds start with differences between differences. This changes to plain samples. */
const PLAIN_SAMPLES = 0b11;

/** Finds the best scale and types for every band, from the lowest, since each affects the next. */
export function chooseBands1993(
  task: EncodingTask,
  { isType1, bands }: Layout,
  near?: readonly BandChoice[],
): BandChoice[] {
  let starts: FrameStart[] = task.frames.map(() => ({ isAfterEmpty: false, shift: 0 }));
  return bands.map((band, i) => {
    const chooser = new TypeChooser1993(task, { band, isType1, starts });
    const choice = findScale(chooser, near?.[i].scale);
    starts = starts.map(({ shift }, frame) => {
      const isEmpty = isEmptyType(choice.types[frame]);
      return { isAfterEmpty: isEmpty, shift: shift + (isEmpty ? missingWidth(band, isType1) : 0) };
    });
    return choice;
  });
}

/** An empty band with half density takes less place than others in type 1 sounds. */
function missingWidth({ isHalf, width, sampleCount }: BandPlace, isType1: boolean): number {
  return isType1 && isHalf ? width - sampleCount : 0;
}

/** Writes the sound as it is in the ROM: the number of frames, the header and the frames. */
export function packSound1993(
  task: EncodingTask,
  layout: Layout,
  choices: readonly BandChoice[],
): PackedSound {
  const isUsed = choices.map(({ types }) => types.some((type) => !isEmptyType(type)));
  // A silent sound has one empty band. Without any it would look like one with pairs.
  const used = choices.slice(0, Math.max(1, isUsed.lastIndexOf(true) + 1));
  const header = Array.from({ length: BAND_COUNT }, (_, band) => {
    if (band >= used.length) return AFTER_LAST_BAND;
    return used[band].scale | (layout.bands[band].isHalf ? HALF_DENSITY : 0);
  });
  if (layout.isType1) header[0] |= TYPE_1;

  const writer = new BitWriter();
  const frameWriter = new FrameWriter(writer, layout, used);
  task.frames.forEach((frequencies, frame) => frameWriter.write(frequencies, frame));
  const frameCount = task.frames.length;
  return {
    bytes: Uint8Array.from([frameCount >> 8, frameCount & 0xff, ...header, ...writer.toBytes()]),
    cost: choices.reduce((sum, { cost }) => sum + cost, 0),
  };
}

class FrameWriter {
  /** The type that each band had last, in type 1 sounds. */
  private readonly types: number[];

  constructor(
    private readonly writer: BitWriter,
    private readonly layout: Layout,
    private readonly choices: readonly BandChoice[],
  ) {
    this.types = choices.map(() => 0);
  }

  public write(frequencies: Float64Array, frame: number): void {
    let isAfterEmpty = false;
    let shift = 0;
    this.choices.forEach(({ scale, types }, i) => {
      const type = types[frame];
      if (isAfterEmpty) this.writer.write(type === EMPTY_AGAIN ? 1 : 0, 1);
      if (type !== EMPTY_AGAIN) this.writeType(type, i);
      const band = this.layout.bands[i];
      isAfterEmpty = isEmptyType(type);
      if (isAfterEmpty) shift += missingWidth(band, this.layout.isType1);
      else this.writeSamples(frequencies.subarray(band.start - shift), { band, scale, type });
    });
  }

  private writeType(type: number, band: number): void {
    if (this.layout.isType1) {
      const word = typeChangeCodewords1993.get(type - this.types[band]);
      if (word) this.writer.write(word.bits, word.length);
      this.types[band] = type;
      return;
    }
    if (band === 0) this.writer.write(PLAIN_SAMPLES, 2);
    else this.writer.write(0, 1);
    this.writer.write(type, TYPE_BITS);
  }

  private writeSamples(
    frequencies: Float64Array,
    { band, scale, type }: { band: BandPlace; scale: number; type: number },
  ): void {
    const bitCount = bitsForType(type, this.layout.isType1);
    const scaleStep = scaleFactor(scale);
    for (let i = 0; i < band.sampleCount; i++) {
      const sample = quantize(frequencies[band.first + i * band.step] / scaleStep, bitCount);
      this.writer.write(sample & (2 ** bitCount - 1), bitCount);
    }
  }
}
