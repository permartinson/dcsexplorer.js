import { saturate } from "./fixedPoint.js";

/** Decodes the frames of one sound, from the first to the last. */
export interface Decoder {
  /**
   * Adds the frequencies of the next frame to `mix`, which has those of the other sounds that play
   * at the same time. The processor rounds and overflows as it adds.
   */
  addFrame(mix: Int16Array, multiplier: number): void;
}

/** The first frequency is stored second. Moves what a sound has added to it to the right place. */
export function moveFirstFrequency(mix: Int16Array, secondBefore: number): void {
  const added = saturate(mix[1] - secondBefore);
  mix[0] = saturate(mix[0] + added);
  mix[1] = secondBefore;
}
