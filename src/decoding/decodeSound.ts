import { BitReader } from "./BitReader.js";
import { FrameDecoder } from "./FrameDecoder.js";
import { FRAME_BUFFER_SIZE, InverseTransform, SAMPLES_PER_FRAME } from "./InverseTransform.js";
import { frameGain } from "./level.js";

const FRAME_COUNT_SIZE = 2;
const HEADER_SIZE = 16;

/** How many frames the sound at `offset` has. */
export function readFrameCount(file: Uint8Array, offset: number): number {
  return (file[offset] << 8) | file[offset + 1];
}

/**
 * Decodes the sound at `offset`: a frame count, a header and the packed frames. The result has one
 * frame more than the sound, where the end of the last frame fades out.
 */
export function decodeSound(file: Uint8Array, offset: number, level: number): Int16Array {
  const frameCount = readFrameCount(file, offset);
  const reader = new SoundReader(file, offset);
  const transform = new InverseTransform();
  const { multiplier, shift } = frameGain(level);

  const samples = new Int16Array((frameCount + 1) * SAMPLES_PER_FRAME);
  for (let i = 0; i < frameCount; i++) {
    samples.set(transform.transform(reader.nextFrame(multiplier), shift), i * SAMPLES_PER_FRAME);
  }
  const silence = new Int16Array(FRAME_BUFFER_SIZE);
  samples.set(transform.transform(silence, 0), frameCount * SAMPLES_PER_FRAME);
  return samples;
}

/** How many bytes the sound at `offset` takes. Only the frames themselves tell where it ends. */
export function measureSound(file: Uint8Array, offset: number): number {
  const reader = new SoundReader(file, offset);
  for (let i = readFrameCount(file, offset); i > 0; i--) reader.nextFrame(0);
  return reader.byteOffset - offset;
}

/** Reads the packed frames of the sound at `offset`, from the first one. */
export class SoundReader {
  private readonly bits: BitReader;
  private readonly decoder: FrameDecoder;

  constructor(file: Uint8Array, offset: number) {
    const headerStart = offset + FRAME_COUNT_SIZE;
    this.bits = new BitReader(file, headerStart + HEADER_SIZE);
    this.decoder = new FrameDecoder(
      file.subarray(headerStart, headerStart + HEADER_SIZE),
      this.bits,
    );
  }

  /** The position in the file after the frames that have been read. */
  public get byteOffset(): number {
    return this.bits.byteOffset;
  }

  /** The frequencies of the next frame, ready for the inverse transform. */
  public nextFrame(multiplier: number): Int16Array {
    return this.decoder.decode(multiplier);
  }
}
