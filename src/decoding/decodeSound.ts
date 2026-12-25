import { BitReader } from "./BitReader.js";
import type { Decoder } from "./Decoder.js";
import type { SoundFormat } from "./format.js";
import { FrameDecoder } from "./FrameDecoder.js";
import { FrameDecoder1993 } from "./FrameDecoder1993.js";
import { FRAME_BUFFER_SIZE, InverseTransform, SAMPLES_PER_FRAME } from "./InverseTransform.js";
import { InverseTransform1993 } from "./InverseTransform1993.js";
import { frameGain } from "./level.js";
import { PairDecoder } from "./PairDecoder.js";

const FRAME_COUNT_SIZE = 2;
const HEADER_SIZE = 16;
const TYPE_1 = 0x80;

/** How many frames the sound at `offset` has. */
export function readFrameCount(file: Uint8Array, offset: number): number {
  return (file[offset] << 8) | file[offset + 1];
}

export function createTransform(format: SoundFormat): InverseTransform | InverseTransform1993 {
  return format === "1994" ? new InverseTransform() : new InverseTransform1993();
}

/**
 * Decodes the sound at `offset`: a frame count, a header and the packed frames. The result has one
 * frame more than the sound, where the end of the last frame fades out.
 */
export function decodeSound(
  file: Uint8Array,
  offset: number,
  level: number,
  format: SoundFormat,
): Int16Array {
  const frameCount = readFrameCount(file, offset);
  const reader = new SoundReader(file, offset, format);
  const transform = createTransform(format);
  const { multiplier, shift } = frameGain(level, format);

  const samples = new Int16Array((frameCount + 1) * SAMPLES_PER_FRAME);
  for (let i = 0; i < frameCount; i++) {
    const frame = new Int16Array(FRAME_BUFFER_SIZE);
    reader.addFrame(frame, multiplier);
    samples.set(transform.transform(frame, shift), i * SAMPLES_PER_FRAME);
  }
  const silence = new Int16Array(FRAME_BUFFER_SIZE);
  samples.set(transform.transform(silence, 0), frameCount * SAMPLES_PER_FRAME);
  return samples;
}

/** How many bytes the sound at `offset` takes. Only the frames themselves tell where it ends. */
export function measureSound(file: Uint8Array, offset: number, format: SoundFormat): number {
  const reader = new SoundReader(file, offset, format);
  const unused = new Int16Array(FRAME_BUFFER_SIZE);
  for (let i = readFrameCount(file, offset); i > 0; i--) reader.addFrame(unused, 0);
  return reader.byteOffset - offset;
}

/** Reads the packed frames of the sound at `offset`, from the first one. */
export class SoundReader {
  private readonly bits: BitReader;
  private readonly decoder: Decoder;

  constructor(file: Uint8Array, offset: number, format: SoundFormat) {
    const headerStart = offset + FRAME_COUNT_SIZE;
    if (format === "1993-early" && (file[headerStart] & TYPE_1) !== 0) {
      this.bits = new BitReader(file, headerStart + 1);
      this.decoder = new PairDecoder(file[headerStart], this.bits);
      return;
    }
    const header = file.subarray(headerStart, headerStart + HEADER_SIZE);
    this.bits = new BitReader(file, headerStart + HEADER_SIZE);
    this.decoder =
      format === "1994"
        ? new FrameDecoder(header, this.bits)
        : new FrameDecoder1993(header, this.bits);
  }

  /** The position in the file after the frames that have been read. */
  public get byteOffset(): number {
    return this.bits.byteOffset;
  }

  /** Adds the frequencies of the next frame to those in `mix`. */
  public addFrame(mix: Int16Array, multiplier: number): void {
    this.decoder.addFrame(mix, multiplier);
  }
}
