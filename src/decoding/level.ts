import type { SoundFormat } from "./format.js";

/** The level of a sound whose track doesn't set one. */
export const DEFAULT_LEVEL = 100;

/** What the highest level multiplies by. The first two games had a little more. */
const HIGHEST_MULTIPLIER = 0xff << 7;
const HIGHEST_MULTIPLIER_EARLY = 0x7fff;

const FULL_VOLUME = 0x7ffe;

export interface FrameGain {
  /** What each sample is multiplied by, as an unsigned fraction. */
  multiplier: number;
  /** The multiplier is this many powers of two too large, to keep precision in the transform. */
  shift: number;
}

/** Calculates the gain for a level from -128 to 127, at full volume and with one sound playing. */
export function frameGain(level: number, format: SoundFormat): FrameGain {
  const { multipliers, shift } = mixGains([multiplierForLevel(level, format)]);
  return { multiplier: multipliers[0], shift };
}

/** The gains of sounds that play at the same time. They share the shift, so that the sum fits. */
export function mixGains(levelMultipliers: readonly number[]) {
  const sum = levelMultipliers.reduce((total, value) => total + value * FULL_VOLUME, 0);
  const shift = Math.max(0, Math.min(8, Math.clz32(Math.floor(sum / 4)) - 4));
  const multipliers = levelMultipliers.map(
    (value) => Math.floor((value * FULL_VOLUME * 2 * 2 ** shift) / 65536) & 0xffff,
  );
  return { multipliers, shift };
}

/** Every step down multiplies by the same factor. The factor is squared for each bit. */
export function multiplierForLevel(level: number, format: SoundFormat): number {
  const position = level + 128;
  let multiplier = format === "1993-early" ? HIGHEST_MULTIPLIER_EARLY : HIGHEST_MULTIPLIER;
  let factor = 0x7c94;
  for (let bit = 1; bit <= 128; bit <<= 1) {
    if ((position & bit) === 0) multiplier = (multiplier * factor) >> 15;
    factor = (factor * factor) >> 15;
  }
  return multiplier * 2;
}
