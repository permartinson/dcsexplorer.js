import { addAndRound, product, round, subtractAndRound, wrap } from "./fixedPoint.js";
import {
  cosines,
  FRAME_SIZE,
  OVERLAP,
  overlapCoefficients,
  reverseBits,
  SAMPLES_PER_FRAME,
  sines,
} from "./InverseTransform.js";

const SIZE = FRAME_SIZE * 2;
const SIZE_BITS = 9;
const BLOCK_BITS = 7;

/** Fractions of 0x8000: what the powers of a number are multiplied by, to get half its root. */
const ROOT_START = 0x0d490000;
const rootFactors = [0x5d1d, -0x5613, 0x46d6, -0x2256, 0x072d];
const HALF_ROOT_OF_TWO = 0x5a82;

/**
 * Turns the frequencies of one frame into samples, as the games from 1993. It is the same formula
 * as in `InverseTransform`, but with twice as many values, which gives other rounding. The result
 * also has the opposite sign.
 */
export class InverseTransform1993 {
  private readonly overlap = new Int16Array(OVERLAP);

  /** `shift` divides the result by a power of two. */
  public transform(frequencies: Int16Array, shift: number): Int16Array {
    const frame = expand(frequencies);
    for (let blockSize = FRAME_SIZE / 2; blockSize >= 2; blockSize /= 2) {
      butterflies(frame, blockSize);
    }

    const output = new Int16Array(SAMPLES_PER_FRAME);
    const sampleAt = (index: number) => frame[reverseBits(index, SIZE_BITS)] >> shift;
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

/** Each pair of values is a complex number. The second half is made from the first by symmetry. */
function expand(frequencies: Int16Array): Int16Array {
  const frame = new Int16Array(SIZE);
  frame.set(frequencies.subarray(0, FRAME_SIZE));
  frame[0] = combineFirstPair(frame[0], frame[1]);
  frame[1] = 0;
  frame[FRAME_SIZE] = frame[0];
  for (let i = 2; i <= FRAME_SIZE / 2; i += 2) {
    const mirrored = FRAME_SIZE - i;
    const [x0, x1, y0, y1] = [frame[i], frame[i + 1], frame[mirrored], frame[mirrored + 1]];
    frame[i] = x0 + y0;
    frame[mirrored] = x0 + y0;
    frame[FRAME_SIZE + i] = x0 - y0;
    frame[SIZE - i] = y0 - x0;
    frame[i + 1] = x1 - y1;
    frame[mirrored + 1] = y1 - x1;
    frame[FRAME_SIZE + i + 1] = x1 + y1;
    frame[SIZE - i + 1] = x1 + y1;
  }
  return frame;
}

function butterflies(frame: Int16Array, blockSize: number): void {
  for (let block = 0, start = 0; start < SIZE; block++, start += blockSize * 2) {
    const step = reverseBits(block, BLOCK_BITS);
    const [sine, cosine] = [sines[step], cosines[step]];
    for (let low = start; low < start + blockSize; low += 2) {
      const high = low + blockSize;
      const [real, imaginary] = [frame[high], frame[high + 1]];
      const x = subtractAndRound(product(real, cosine), product(imaginary, sine));
      const y = addAndRound(product(imaginary, cosine), product(real, sine));
      const [x0, x1] = [frame[low], frame[low + 1]];
      frame[low] = x0 - x;
      frame[low + 1] = x1 - y;
      frame[high] = x0 + x;
      frame[high + 1] = x1 + y;
    }
  }
}

/**
 * The length of the first complex number, with the sign of its real part. The root is calculated
 * with a series, as in the game's program, since that decides the last bits.
 */
function combineFirstPair(real: number, imaginary: number): number {
  const size = wrap(Math.abs(real));
  const square = (product(size, size) + product(imaginary, imaginary)) | 0;
  let shift = Math.clz32(square < 0 ? ~square : square) - 1;
  const fraction = shift > 31 ? 0 : (square << shift) >> 16;
  if (fraction === 0) return 0;

  let power = fraction;
  let root = ROOT_START;
  rootFactors.forEach((factor, i) => {
    if (i > 0) power = addAndRound(0, product(fraction, power));
    root += product(factor, power);
  });
  if (shift % 2 === 1) {
    const last = product(wrap(root >> 16), HALF_ROOT_OF_TWO);
    root = last + 0x8000;
    if ((last & 0xffff) === 0x8000) root -= root & 0x10000;
    shift--;
  }
  const result = wrap(((root * 2) >> (shift / 2)) >> 16);
  return real < 0 ? wrap(-result) : result;
}
