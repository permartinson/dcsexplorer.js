/** The level of a sound whose track doesn't set one. */
export const DEFAULT_LEVEL = 100;

const FULL_VOLUME = 0x7ffe;

export interface FrameGain {
  /** What each sample is multiplied by, as an unsigned fraction. */
  multiplier: number;
  /** The multiplier is this many powers of two too large, to keep precision in the transform. */
  shift: number;
}

/** Calculates the gain for a level from -128 to 127, at full volume and with one sound playing. */
export function frameGain(level: number): FrameGain {
  const levelMultiplier = multiplierForLevel(level);
  const loudness = Math.floor((levelMultiplier * FULL_VOLUME) / 4);
  const shift = Math.max(0, Math.min(8, Math.clz32(loudness) - 4));
  const multiplier = Math.floor((levelMultiplier * FULL_VOLUME * 2 * 2 ** shift) / 65536) & 0xffff;
  return { multiplier, shift };
}

/** Every step down multiplies by the same factor. The factor is squared for each bit. */
function multiplierForLevel(level: number): number {
  const position = level + 128;
  let multiplier = 0xff << 7;
  let factor = 0x7c94;
  for (let bit = 1; bit <= 128; bit <<= 1) {
    if ((position & bit) === 0) multiplier = (multiplier * factor) >> 15;
    factor = (factor * factor) >> 15;
  }
  return multiplier * 2;
}
