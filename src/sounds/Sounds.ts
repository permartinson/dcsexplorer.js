import { DcsExplorerError } from "../DcsExplorerError.js";
import { decodeSound, measureSound, readFrameCount } from "../decoding/decodeSound.js";
import { DEFAULT_LEVEL } from "../decoding/level.js";
import type { RomContext } from "../rom/RomContext.js";
import { FRAME_SECONDS } from "../time.js";
import type { Tracks } from "../tracks/Tracks.js";
import { DcsSound } from "./DcsSound.js";
import type { EncodedSound, EncodeOptions } from "./EncodedSound.js";
import { SoundEditor } from "./SoundEditor.js";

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
  /**
   * How many bytes a new sound can take, or undefined if the sound is damaged. It is a little less
   * than what the sound took from the start, and it stays the same when the sound is changed.
   */
  readonly room: number | undefined;
  /** True after `edit()`, until `revert()`. */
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
 * The sounds that the tracks play, in the order of their addresses. The ROM has no list of sounds
 * and no names for them.
 */
export class Sounds implements Iterable<DcsSound | null> {
  private readonly addresses: readonly number[];
  private readonly editor: SoundEditor;
  private uses: ReadonlyMap<number, SoundUse> | undefined;
  /** The `tracks.revision` that `uses` was made for. */
  private usesRevision = 0;

  constructor(
    private readonly ctx: RomContext,
    private readonly tracks: Tracks,
  ) {
    this.addresses = tracks.soundAddresses;
    this.editor = new SoundEditor(ctx);
  }

  public get count(): number {
    return this.addresses.length;
  }

  /**
   * False for the games from 1993: Indiana Jones, Judge Dredd and Star Trek: The Next Generation.
   * `encode()` and `edit()` don't work for them yet.
   */
  public get canEncode(): boolean {
    return this.ctx.catalog.format === "1994";
  }

  /** Decodes the sound at the index. Null if there is none, or if it is damaged. */
  public get(index: number, options: SoundOptions = {}): DcsSound | null {
    const address = this.addresses[index];
    if (address === undefined) return null;
    const { file, offset } = this.ctx.locate(address);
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
    const { file, offset } = this.ctx.locate(address);
    const bytes = this.ctx.data[file];
    const frameCount = readFrameCount(bytes, offset);
    const size = undefinedIfDamaged(() => measureSound(bytes, offset, this.ctx.catalog.format));
    return {
      address,
      file,
      offset,
      size,
      room: size === undefined ? undefined : this.editor.roomAt({ address, size }),
      isEdited: this.editor.addresses.has(address),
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
   * the room there is. Takes about as long as the sound, or a few times that. Throws if the samples
   * or options can't be used, or if there isn't room.
   */
  public encode(index: number, samples: Int16Array, options: EncodeOptions = {}): EncodedSound {
    this.checkFormat();
    return this.editor.encode(this.placeOf(index), samples, options);
  }

  /**
   * Replaces the sound at the index, for all tracks that play it. Nothing else in the ROM changes,
   * and the checksums stay right. Throws, and changes nothing, if the sound doesn't fit.
   */
  public edit(index: number, sound: EncodedSound): void {
    this.checkFormat();
    this.editor.edit(this.placeOf(index), sound);
    this.update();
  }

  /** Puts back the sound that the ROM had when it was loaded, or all of them without an index. */
  public revert(index?: number): void {
    const addresses = index === undefined ? [...this.editor.addresses] : [this.addresses[index]];
    addresses.forEach((address) => this.editor.revert(address));
    this.update();
  }

  /** @internal The indices in `rom.files` of the files that have changed. */
  public get changedFiles(): ReadonlySet<number> {
    return this.editor.changedFiles;
  }

  public *[Symbol.iterator](): Iterator<DcsSound | null> {
    for (let index = 0; index < this.count; index++) yield this.get(index);
  }

  private checkFormat(): void {
    if (this.canEncode) return;
    throw new DcsExplorerError(
      "unsupported-format",
      "The game has the sound format from 1993, and sounds in it can't be replaced yet.",
    );
  }

  private placeOf(index: number) {
    const info = this.info(index);
    if (info?.size === undefined) {
      throw new DcsExplorerError("damaged", "There is no sound at the index, or it is damaged.");
    }
    return { address: info.address, level: info.level, size: info.size };
  }

  private update(): void {
    this.tracks.update();
  }

  private useOf(address: number): SoundUse {
    if (!this.uses || this.usesRevision !== this.tracks.revision) {
      this.uses = findUses(this.tracks);
      this.usesRevision = this.tracks.revision;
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
