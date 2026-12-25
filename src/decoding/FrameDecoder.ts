import { DcsExplorerError } from "../DcsExplorerError.js";
import {
  BAND_COUNT,
  bandTypeTable,
  END_OF_BANDS,
  samplesPerBand,
  scaleChangeSubtype0,
  scaleChangeSubtype3,
  scaleFactor,
} from "./bands.js";
import type { BitReader } from "./BitReader.js";
import { bandTypeChangeCode, sampleCodes, TWO_ZEROS } from "./codebooks.js";
import { saturate, wrap } from "./fixedPoint.js";
import { FRAME_BUFFER_SIZE } from "./InverseTransform.js";

const HALF_DENSITY = 0x40;

/**
 * Decodes the frames of one sound in the 1994 format, used by every DCS game except Indiana Jones,
 * Judge Dredd and Star Trek: The Next Generation.
 *
 * The header has one byte per frequency band: the scale (6 bits), half density (0x40) and, in the
 * first three bytes, bits that select the type and subtype of the sound (0x80). Each frame starts
 * with the change in type for every band, followed by the samples band by band.
 */
export class FrameDecoder {
  private readonly bandHeaders: number[];
  private readonly isType1: boolean;
  private readonly scaleChanges: readonly number[];
  private readonly bandTypes: number[];
  private readonly reader: BitReader;

  constructor(header: Uint8Array, reader: BitReader) {
    const bytes = [...header];
    const end = bytes.findIndex((byte) => (byte & 0x7f) === END_OF_BANDS);
    this.bandHeaders = bytes.slice(0, end === -1 ? BAND_COUNT : end).map((byte) => byte & 0x7f);
    this.isType1 = (header[0] & 0x80) !== 0;
    this.scaleChanges =
      ((header[1] | header[2]) & 0x80) === 0 ? scaleChangeSubtype0 : scaleChangeSubtype3;
    this.bandTypes = this.bandHeaders.map(() => 0);
    this.reader = reader;
  }

  /** Decodes the next frame to frequencies, ready for the inverse transform. */
  decode(multiplier: number): Int16Array {
    const frame = new Int16Array(FRAME_BUFFER_SIZE);
    const previousTypes = [...this.bandTypes];
    for (let band = 0; band < this.bandTypes.length; band++) this.readBandType(band);

    let position = 1;
    for (let band = 0; band < this.bandHeaders.length; band++) {
      const isHalf = (this.bandHeaders[band] & HALF_DENSITY) !== 0;
      const sampleCount = isHalf ? samplesPerBand[band] / 2 : samplesPerBand[band];
      if (this.bandTypes[band] === 0) {
        // The game's program moves this far even at half density, so the bands after it shift.
        position += sampleCount;
        continue;
      }
      const { type, scaleCode } = this.bandFormat(band, previousTypes[band]);
      for (const sample of this.readSamples(type, sampleCount)) {
        frame[position] = scale(sample, scaleCode, multiplier);
        position += isHalf ? 2 : 1;
      }
    }
    frame[0] = saturate(frame[1]);
    frame[1] = 0;
    return frame;
  }

  private readBandType(band: number): void {
    const type = this.bandTypes[band] + bandTypeChangeCode.read(this.reader);
    if (type < 0 || type > 15) {
      throw new DcsExplorerError(
        "damaged",
        "A frequency band of a sound has a type that doesn't exist.",
      );
    }
    this.bandTypes[band] = type;
  }

  private bandFormat(band: number, previousType: number): { type: number; scaleCode: number } {
    const type = this.bandTypes[band];
    const scaleCode = this.bandHeaders[band];
    if (!this.isType1) return { type, scaleCode };
    const [actualType, scaleChange] = bandTypeTable(band)[type];
    const extraChange = band < 3 ? this.scaleChanges[previousType] : 0;
    return { type: actualType, scaleCode: scaleCode + scaleChange + extraChange };
  }

  private readSamples(type: number, count: number): number[] {
    if (type > sampleCodes.length) {
      return Array.from({ length: count }, () => this.reader.readSigned(type));
    }
    const samples: number[] = [];
    while (samples.length < count) {
      const sample = sampleCodes[type - 1].read(this.reader);
      if (sample === TWO_ZEROS) samples.push(0, 0);
      else samples.push(sample);
    }
    if (samples.length > count) {
      throw new DcsExplorerError("damaged", "A frequency band of a sound has one sample too many.");
    }
    return samples;
  }
}

function scale(sample: number, scaleCode: number, multiplier: number): number {
  const scaled = wrap(sample * scaleFactor(scaleCode));
  return wrap(Math.floor(((scaled & 0xffff) + scaled * multiplier) / 65536));
}
