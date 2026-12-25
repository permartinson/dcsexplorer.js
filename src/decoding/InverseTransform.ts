import { addAndRound, product, round, saturate, subtractAndRound, wrap } from "./fixedPoint.js";

export const SAMPLES_PER_FRAME = 240;
export const FRAME_SIZE = 256;
export const OVERLAP = FRAME_SIZE - SAMPLES_PER_FRAME;

/** The buffer has two extra elements, which the first step of the transform uses. */
export const FRAME_BUFFER_SIZE = FRAME_SIZE + 2;

/** How the end of one frame is mixed with the start of the next, as unsigned fractions. */
export const overlapCoefficients = [
  0x013c, 0x0734, 0x1090, 0x1cec, 0x2bf6, 0x3d07, 0x4ef6, 0x6029, 0x6eec, 0x79fa, 0x80df, 0x8405,
  0x8463, 0x8326, 0x816e, 0x8030,
];

export function reverseBits(value: number, bitCount: number): number {
  let reversed = 0;
  for (let i = 0; i < bitCount; i++) reversed |= ((value >> i) & 1) << (bitCount - 1 - i);
  return reversed;
}

function toFraction(value: number): number {
  return saturate(Math.round(value * 32768));
}

const steps = Array.from({ length: 128 }, (_, i) => i);
export const sines = steps.map((step) => toFraction(-Math.sin((Math.PI * step) / 128)));
export const cosines = steps.map((step) => toFraction(-Math.cos((Math.PI * step) / 128)));
const blockSines = steps.map((block) => sines[reverseBits(block, 7)]);
const blockCosines = steps.map((block) => cosines[reverseBits(block, 7)]);

/** Where each pair of samples ends up in the buffer after the transform. */
const samplePositions = Array.from({ length: FRAME_SIZE }, (_, i) =>
  i % 2 === 0 ? reverseBits(i, 9) : reverseBits(i - 1, 9) + 1,
);

/** Turns the frequencies of one frame into samples, as the games from 1994 and on. Remembers the overlap between frames. */
export class InverseTransform {
  private readonly overlap = new Int16Array(OVERLAP);

  /** Changes `frame` while calculating. `shift` divides the result by a power of two. */
  transform(frame: Int16Array, shift: number): Int16Array {
    splitSymmetry(frame);
    rotateUpperHalf(frame);
    combineHalves(frame);
    for (let blockSize = 64; blockSize >= 2; blockSize /= 2) butterflies(frame, blockSize);

    const output = new Int16Array(SAMPLES_PER_FRAME);
    const sampleAt = (index: number) => frame[samplePositions[index]] >> shift;
    for (let i = 0; i < SAMPLES_PER_FRAME; i++) output[i] = sampleAt(i);
    for (let i = 0; i < OVERLAP; i++) {
      const current = product(output[i], overlapCoefficients[i]);
      const previous = product(this.overlap[i], overlapCoefficients[OVERLAP - 1 - i]);
      output[i] = round(current + previous);
      this.overlap[i] = sampleAt(SAMPLES_PER_FRAME + i);
    }
    return output;
  }
}

function splitSymmetry(frame: Int16Array): void {
  frame[128] = wrap(-frame[128]);
  for (let low = 0, high = 256; low < 128; low += 2, high -= 2) {
    const [x0, x1, y0, y1] = [frame[low], frame[low + 1], frame[high], frame[high + 1]];
    frame[low] = wrap(-saturate(x0 + y0));
    frame[low + 1] = wrap(-saturate(x1 - y1));
    frame[high] = wrap(-saturate(x0 - y0));
    frame[high + 1] = wrap(-saturate(x1 + y1));
  }
}

function rotateUpperHalf(frame: Int16Array): void {
  for (let step = 0; step < 64; step++) {
    const low = step * 2;
    const high = FRAME_SIZE - step * 2;
    const [sine, cosine] = [sines[step], cosines[step]];
    const [real, imaginary] = [frame[high], frame[high + 1]];
    const x = addAndRound(product(imaginary, cosine), product(real, sine));
    const y = subtractAndRound(product(imaginary, sine), product(real, cosine));
    const [x0, x1] = [frame[low], frame[low + 1]];
    frame[low] = saturate(x0 + x);
    frame[low + 1] = saturate(x1 + y);
    frame[high] = saturate(x0 - x);
    frame[high + 1] = saturate(y - x1);
  }
}

function combineHalves(frame: Int16Array): void {
  for (let i = 0; i < 128; i++) {
    const [x, y] = [frame[i], frame[i + 128]];
    frame[i] = saturate(x + y);
    frame[i + 128] = saturate(x - y);
  }
}

function butterflies(frame: Int16Array, blockSize: number): void {
  for (let block = 0, start = 0; start < FRAME_SIZE; block++, start += blockSize * 2) {
    const [sine, cosine] = [blockSines[block], blockCosines[block]];
    for (let low = start; low < start + blockSize; low += 2) {
      const high = low + blockSize;
      const [real, imaginary] = [frame[high], frame[high + 1]];
      const x = subtractAndRound(product(real, cosine), product(imaginary, sine));
      const y = addAndRound(product(imaginary, cosine), product(real, sine));
      const [x0, x1] = [frame[low], frame[low + 1]];
      frame[low] = saturate(x0 - x);
      frame[low + 1] = saturate(x1 - y);
      frame[high] = saturate(x0 + x);
      frame[high + 1] = saturate(x1 + y);
    }
  }
}
