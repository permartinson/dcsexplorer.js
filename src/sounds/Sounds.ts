import { DcsExplorerError } from "../DcsExplorerError.js";
import { decodeSound, measureSound, readFrameCount } from "../decoding/decodeSound.js";
import { DEFAULT_LEVEL } from "../decoding/level.js";
import type { RomContext } from "../rom/RomContext.js";
import { FRAME_SECONDS } from "../time.js";
import type { Tracks } from "../tracks/Tracks.js";
import { DcsSound } from "./DcsSound.js";

export interface SoundOptions {
  /** How loud the sound is decoded, from -128 to 127. Without it: `info(index).level`. */
  readonly level?: number;
}

/** Where a sound is, and which tracks play it. */
export interface SoundInfo {
  /** The address of the sound, the way the ROM's own pointers are written. */
  readonly address: number;
  /** The index in `rom.files` of the file that holds it. */
  readonly file: number;
  /** The position in that file. */
  readonly offset: number;
  /** How many bytes it takes in the ROM, or undefined if the sound is damaged. */
  readonly size: number | undefined;
  /** The length in frames of 7.68 ms. */
  readonly frameCount: number;
  /** The length in seconds. */
  readonly duration: number;
  /** The level that the first track in `tracks` plays it at, from -128 to 127. */
  readonly level: number;
  /** The numbers of the tracks that play the sound. */
  readonly tracks: readonly number[];
  /** True if a track plays the sound over and over, with nothing in between. */
  readonly isLooped: boolean;
}

interface SoundUse {
  readonly level: number;
  readonly tracks: number[];
  isLooped: boolean;
}

/**
 * The sounds that the tracks play, in the order of their addresses. The ROM has no list of sounds
 * and no names for them.
 */
export class Sounds implements Iterable<DcsSound | null> {
  private readonly addresses: readonly number[];
  private uses: ReadonlyMap<number, SoundUse> | undefined;

  constructor(
    private readonly ctx: RomContext,
    private readonly tracks: Tracks,
  ) {
    this.addresses = tracks.soundAddresses;
  }

  public get count(): number {
    return this.addresses.length;
  }

  /** Decodes the sound at the index. Null if there is none, or if it is damaged. */
  public get(index: number, options: SoundOptions = {}): DcsSound | null {
    const address = this.addresses[index];
    if (address === undefined) return null;
    const { file, offset } = this.ctx.locate(address);
    const level = options.level ?? this.useOf(address).level;
    const samples = undefinedIfDamaged(() => decodeSound(this.ctx.data[file], offset, level));
    return samples ? new DcsSound({ samples, address, level }) : null;
  }

  /** Where the sound at the index is, and which tracks play it. Null if there is none. */
  public info(index: number): SoundInfo | null {
    const address = this.addresses[index];
    if (address === undefined) return null;
    const { file, offset } = this.ctx.locate(address);
    const bytes = this.ctx.data[file];
    const frameCount = readFrameCount(bytes, offset);
    return {
      address,
      file,
      offset,
      size: undefinedIfDamaged(() => measureSound(bytes, offset)),
      frameCount,
      duration: frameCount * FRAME_SECONDS,
      ...this.useOf(address),
    };
  }

  public *[Symbol.iterator](): Iterator<DcsSound | null> {
    for (let index = 0; index < this.count; index++) yield this.get(index);
  }

  private useOf(address: number): SoundUse {
    this.uses ??= findUses(this.tracks);
    return this.uses.get(address) ?? { level: DEFAULT_LEVEL, tracks: [], isLooped: false };
  }
}

function findUses(tracks: Tracks): Map<number, SoundUse> {
  const uses = new Map<number, SoundUse>();
  for (const { number, sounds, loop } of tracks) {
    const inLoop = loop ? sounds.filter(({ startFrame }) => startFrame >= loop.startFrame) : [];
    for (const played of sounds) {
      const use = uses.get(played.address) ?? { level: played.level, tracks: [], isLooped: false };
      if (!use.tracks.includes(number)) use.tracks.push(number);
      const isAloneInLoop = inLoop.length === 1 && inLoop[0] === played;
      use.isLooped ||= played.repeats === 0 || isAloneInLoop;
      uses.set(played.address, use);
    }
  }
  return uses;
}

function undefinedIfDamaged<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (error) {
    if (error instanceof DcsExplorerError && error.code === "damaged") return undefined;
    throw error;
  }
}
