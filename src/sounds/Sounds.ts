import { DcsExplorerError } from "../DcsExplorerError.js";
import { decodeSound, measureSound, readFrameCount } from "../decoding/decodeSound.js";
import type { SoundFormat } from "../decoding/format.js";
import { DEFAULT_LEVEL } from "../decoding/level.js";
import type { RomChanges } from "../rom/RomChanges.js";
import type { RomContext } from "../rom/RomContext.js";
import { FRAME_SECONDS } from "../time.js";
import type { Tracks } from "../tracks/Tracks.js";
import { DcsSound } from "./DcsSound.js";
import type { EncodedSound, EncodeNewOptions, EncodeOptions } from "./EncodedSound.js";
import { SoundEditor } from "./SoundEditor.js";

export interface SoundOptions {
  /** How loud the sound is decoded, from -128 to 127. Without it: `info(index).level`. */
  readonly level?: number;
}

/** Where a sound is, and which tracks play it. */
export interface SoundInfo {
  /**
   * The address that the sound had when the ROM was loaded, the way the ROM's own pointers are
   * written. It stays the same when a larger sound moves, so it can be used as a name.
   * A sound that has been added has a number that is too high for the ROM, from 0x1000000. After the
   * files are saved and loaded again it has a real address, as the others.
   */
  readonly address: number;
  /** The index in `rom.files` of the file that holds it. */
  readonly file: number;
  /** The position in that file. */
  readonly offset: number;
  /** How many bytes it takes in the ROM, or undefined if the sound is damaged. */
  readonly size: number | undefined;
  /**
   * How many bytes a new sound can take without moving, or undefined if the sound is damaged. It is
   * a little less than what the sound took from the start, and it stays the same when the sound is
   * changed. For a sound that has been added it is what the sound takes.
   */
  readonly room: number | undefined;
  /**
   * How many bytes a new sound can take if it moves to free space, or undefined if the sound is
   * damaged. It gets less when other changes use the space, and more after `rom.expand()`.
   */
  readonly largestRoom: number | undefined;
  /** True after `edit()`, until `revert()`, and for a sound that has been added. */
  readonly isEdited: boolean;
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
 * The sounds that the tracks play, in the order of their addresses, and then those that have been
 * added. The ROM has no list of sounds and no names for them.
 */
export class Sounds implements Iterable<DcsSound | null> {
  private readonly editor: SoundEditor;
  private uses: ReadonlyMap<number, SoundUse> | undefined;
  /** The `ctx.revision` that `uses` was made for. */
  private usesRevision = 0;

  constructor(
    private readonly ctx: RomContext,
    private readonly changes: RomChanges,
    private readonly tracks: Tracks,
  ) {
    this.editor = new SoundEditor(ctx, changes);
  }

  private get addresses(): readonly number[] {
    return this.tracks.soundAddresses;
  }

  /** How the sounds in the game are packed. An `EncodedSound` only works with the same format. */
  public get format(): SoundFormat {
    return this.ctx.catalog.format;
  }

  public get count(): number {
    return this.addresses.length;
  }

  /** Decodes the sound at the index. Null if there is none, or if it is damaged. */
  public get(index: number, options: SoundOptions = {}): DcsSound | null {
    const address = this.addresses[index];
    if (address === undefined) return null;
    const { file, offset } = this.ctx.locateSound(address);
    const { format } = this.ctx.catalog;
    const level = options.level ?? this.useOf(address).level;
    const samples = undefinedIfDamaged(() =>
      decodeSound(this.ctx.data[file], offset, level, format),
    );
    return samples ? new DcsSound({ samples, address, level }) : null;
  }

  /** Where the sound at the index is, and which tracks play it. Null if there is none. */
  public info(index: number): SoundInfo | null {
    const address = this.addresses[index];
    if (address === undefined) return null;
    const { file, offset } = this.ctx.locateSound(address);
    const bytes = this.ctx.data[file];
    const frameCount = readFrameCount(bytes, offset);
    const size = undefinedIfDamaged(() => measureSound(bytes, offset, this.ctx.catalog.format));
    return {
      address,
      file,
      offset,
      size,
      room: size === undefined ? undefined : this.changes.roomAt(address),
      largestRoom: size === undefined ? undefined : this.changes.largestRoomFor(address),
      isEdited: this.changes.sounds.has(address),
      frameCount,
      duration: frameCount * FRAME_SECONDS,
      ...this.useOf(address),
    };
  }

  /**
   * Makes a new sound for the place of the sound at the index, without changing the ROM. The
   * samples have to be mono, with 31,250 per second, and as loud as `get(index)`. The length can be
   * any, but the tracks go on as if it was the same: they don't wait for a longer sound.
   *
   * What the options leave out is chosen automatically, so that the sound is as good as possible in
   * `info(index).room`. A larger sound has to be asked for with `maxSize`. Takes about as long as the
   * sound, or a few times that. Throws if the samples or options can't be used, or if there isn't
   * room.
   */
  public encode(index: number, samples: Int16Array, options: EncodeOptions = {}): EncodedSound {
    return this.editor.encode(this.placeOf(index), samples, options);
  }

  /**
   * Replaces the sound at the index, for all tracks that play it. A sound that is larger than
   * `info(index).room` moves to free space, and the tracks are changed to find it there. The
   * checksums stay right. Throws, and changes nothing, if there isn't room.
   */
  public edit(index: number, sound: EncodedSound): void {
    this.editor.edit(this.placeOf(index), sound);
  }

  /**
   * Makes a sound for `add()`, without changing the ROM. It works as `encode()`, but `level` is the
   * one that the track will play it at. Without `maxSize` it gets as many bytes for each second as the
   * sounds in the game usually have, if there is room.
   */
  public encodeNew(samples: Int16Array, options: EncodeNewOptions = {}): EncodedSound {
    return this.editor.encodeNew(samples, options);
  }

  /**
   * Adds a sound to free space, and returns its index, which is always after the others. A track has
   * to play it: change one with `rom.tracks.edit()`, or add one with `rom.tracks.add()`. Throws, and
   * changes nothing, if there isn't room.
   */
  public add(sound: EncodedSound): number {
    this.editor.add(sound);
    return this.count - 1;
  }

  /**
   * The most bytes that a sound can take that is added with `add()`, when there is also room for a
   * small new track that plays it.
   */
  public get largestNewRoom(): number {
    return this.changes.largestNewRoom;
  }

  /**
   * Puts back the sound that the ROM had when it was loaded, or all of them without an index. Those
   * that have been added stay, until `rom.revert()`. Throws, and changes nothing, if another sound has
   * moved to its place and there is no other place for it.
   */
  public revert(index?: number): void {
    if (index === undefined) this.changes.revertSounds();
    else if (this.addresses[index] !== undefined) this.changes.revertSounds(this.addresses[index]);
  }

  public *[Symbol.iterator](): Iterator<DcsSound | null> {
    for (let index = 0; index < this.count; index++) yield this.get(index);
  }

  private placeOf(index: number) {
    const info = this.info(index);
    if (info?.size === undefined) {
      throw new DcsExplorerError("damaged", "There is no sound at the index, or it is damaged.");
    }
    return { address: info.address, level: info.level };
  }

  private useOf(address: number): SoundUse {
    if (!this.uses || this.usesRevision !== this.ctx.revision) {
      this.uses = findUses(this.tracks);
      this.usesRevision = this.ctx.revision;
    }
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
