import type { SoundFormat } from "../decoding/format.js";
import type { BandChoice, EncodingTask } from "./chooseTypes.js";
import { placeAbove } from "./frequencies.js";
import { findLayouts } from "./layouts1993.js";
import type { Layout } from "./layouts1993.js";
import { createPairPackers } from "./packPairs.js";
import { chooseBands, packSound } from "./packSound.js";
import type { BandChoices } from "./packSound.js";
import { chooseBands1993, packSound1993 } from "./packSound1993.js";

export interface PackedSound {
  readonly bytes: Uint8Array;
  /** What the errors and the bits cost together. */
  readonly cost: number;
}

/** Packs a sound as well as it can for what a bit costs. */
export type Packer = (bitCost: number) => PackedSound;

export interface PackerOptions extends Omit<EncodingTask, "bitCost"> {
  readonly highCut: number;
  readonly format: SoundFormat;
  readonly startsAtOdd: boolean;
}

/** The ways to pack a sound in a format. The usual one is first. */
export function createPackers(options: PackerOptions): Packer[] {
  const { highCut, format, startsAtOdd, ...sound } = options;
  if (format === "1994") return [createPacker(sound)];
  const end = placeAbove(highCut);
  // The packed frames have to start at an even address, or the game's program reads a byte wrong
  // where the sound goes on to the next 4 kB. The header is one byte with pairs, and 16 without.
  if (format === "1993-early" && startsAtOdd) return createPairPackers(sound, end);
  return findLayouts(format, end).map((layout) => createPacker1993(sound, layout));
}

/** The choices for one cost are close to those for the next, so the search starts there. */
function createPacker(sound: Omit<EncodingTask, "bitCost">): Packer {
  let near: BandChoices | undefined;
  return (bitCost) => {
    const task = { ...sound, bitCost };
    near = chooseBands(task, near);
    return packSound(task, near);
  };
}

function createPacker1993(sound: Omit<EncodingTask, "bitCost">, layout: Layout): Packer {
  let near: readonly BandChoice[] | undefined;
  return (bitCost) => {
    const task = { ...sound, bitCost };
    near = chooseBands1993(task, layout, near);
    return packSound1993(task, layout, near);
  };
}
