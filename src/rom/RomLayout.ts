import { measureSound, readFrameCount } from "../decoding/decodeSound.js";
import { DcsExplorerError } from "../DcsExplorerError.js";
import { sizeOf } from "../tracks/programs.js";
import type { TrackProgram } from "../tracks/programs.js";
import { isNewSound } from "./newSounds.js";
import type { FilePosition, RomContext } from "./RomContext.js";
import { FILE_END_SIZE, findSpaceAtEnd, Spaces } from "./Spaces.js";
import type { Space } from "./Spaces.js";

/** Two bytes after each new sound, and after the tracks in a file, keep the checksum. */
export const CHECKSUM_SIZE = 2;
/** A new file starts with its name, as the others do. */
export const FIRST_FREE = 16;
/** Enough for a track that plays one sound, and lowers and raises the music around it. */
const NEW_TRACK_SIZE = 64;

/** Everything that is changed, compared with the files as they were loaded. */
export interface Edits {
  /**
   * The changed sounds, by the address of the old ones, and the added ones. The last one that was
   * changed is last.
   */
  readonly sounds: ReadonlyMap<number, Uint8Array>;
  /** The changed and the added tracks. */
  readonly tracks: ReadonlyMap<number, TrackProgram>;
  /** The size of every file. There can be more files than were loaded. */
  readonly sizes: readonly number[];
  /** True if checksums that were wrong in the loaded files are made right. */
  readonly isCorrected: boolean;
}

/** Where a sound is, with the two bytes that keep the checksum. */
export interface SoundRegion extends FilePosition {
  readonly size: number;
}

export interface Layout {
  readonly sounds: ReadonlyMap<number, SoundRegion>;
  /** The tracks that have moved. */
  readonly tracks: ReadonlyMap<number, FilePosition>;
  /** Where each file has two bytes that can keep its checksum. */
  readonly balance: readonly (FilePosition | undefined)[];
  /** What is left. */
  readonly spaces: Spaces;
}

/** Decides where changed tracks and sounds are. Knows what was where when the ROM was loaded. */
export class RomLayout {
  private readonly sharing: ReadonlySet<number>;
  private readonly atEnd: readonly Space[];
  private readonly soundSizes = new Map<number, number | undefined>();
  private readonly alone = new Map<number, boolean>();
  private readonly loaded: readonly Uint8Array[];

  constructor(
    private readonly ctx: RomContext,
    private readonly programs: ReadonlyMap<number, TrackProgram>,
    private readonly soundAddresses: readonly number[],
  ) {
    this.loaded = ctx.data;
    this.sharing = findSharing([...programs.values()]);
    this.atEnd = this.loaded.map((data, file) => {
      const last = soundAddresses.filter((address) => ctx.locate(address).file === file).pop();
      // Where a damaged sound ends isn't known, so everything after it is in use. A sound can also
      // end with many bytes that look like unused space, as one in Junk Yard does.
      const size = last === undefined ? 0 : (this.sizeOfSound(last) ?? data.length);
      return findSpaceAtEnd(file, data, last === undefined ? 0 : ctx.locate(last).offset + size);
    });
  }

  /** How many bytes the sound took when the ROM was loaded. Undefined if it is damaged. */
  public sizeOfSound(address: number): number | undefined {
    if (!this.soundSizes.has(address)) this.soundSizes.set(address, this.measure(address));
    return this.soundSizes.get(address);
  }

  /** How many bytes most sounds took for each frame when the ROM was loaded: the median. */
  public get usualFrameSize(): number {
    const sizes = this.soundAddresses.flatMap((address) => {
      const { file, offset } = this.ctx.locate(address);
      const size = this.sizeOfSound(address);
      return size === undefined ? [] : [size / readFrameCount(this.loaded[file], offset)];
    });
    return sizes.sort((a, b) => a - b)[sizes.length >> 1] ?? 0;
  }

  /** The most bytes that a new sound can take if it doesn't move. */
  public roomAt(address: number): number {
    return Math.max(0, (this.sizeOfSound(address) ?? 0) - CHECKSUM_SIZE);
  }

  /** The most bytes that a new sound can take if it can move, after all other changes. */
  public largestRoomFor(address: number, edits: Edits): number {
    const sounds = new Map(edits.sounds);
    sounds.delete(address);
    const { spaces } = this.arrange({ ...edits, sounds });
    return Math.max(this.roomAt(address), spaces.largest(address) - CHECKSUM_SIZE);
  }

  /** The most bytes for one more sound, when a new track that plays it also gets a place. */
  public largestNewRoom(address: number, edits: Edits): number {
    try {
      const { spaces } = this.arrange(edits, NEW_TRACK_SIZE);
      return Math.max(0, spaces.largest(address) - CHECKSUM_SIZE);
    } catch (error) {
      if (error instanceof DcsExplorerError && error.code === "no-room") return 0;
      throw error;
    }
  }

  /**
   * Finds a place for everything, or throws if there isn't room. `sizeOfNewTrack` is for a track
   * that will be added later.
   */
  public arrange(edits: Edits, sizeOfNewTrack = 0): Layout {
    const spaces = new Spaces(this.findSpaces(edits.sizes));
    const tracks = this.arrangeTracks(edits.tracks, spaces);
    if (sizeOfNewTrack > 0) takeForTrack(spaces, sizeOfNewTrack);
    const balance = edits.sizes.map((_, file) => spaces.take({ size: CHECKSUM_SIZE, file }));
    // A moved sound changes the first file, and one that is larger or new is changed too. So a
    // sound that goes there leaves the other files as they are.
    spaces.prefer((file) => file === 0 || edits.sizes[file] !== this.loaded[file]?.length);
    const sounds = this.arrangeSounds(edits.sounds, spaces);
    return { sounds, tracks, balance, spaces };
  }

  private findSpaces(sizes: readonly number[]): Space[] {
    return sizes.flatMap((size, file) => {
      const end = size - FILE_END_SIZE;
      if (file >= this.loaded.length) return [{ file, start: FIRST_FREE, end }];
      const { length } = this.loaded[file];
      return [this.atEnd[file], ...(size > length ? [{ file, start: length, end }] : [])];
    });
  }

  /** A track stays where it is if it fits there and no other track uses the same bytes. */
  private arrangeTracks(edited: Edits["tracks"], spaces: Spaces): Map<number, FilePosition> {
    const moved = new Map<number, FilePosition>();
    for (const [number, program] of [...edited].sort(([a], [b]) => a - b)) {
      const size = sizeOf(program);
      const original = this.programs.get(number);
      if (original && size <= sizeOf(original) && !this.sharing.has(number)) continue;
      moved.set(number, takeForTrack(spaces, size));
    }
    return moved;
  }

  /** The place of a sound that moves can be used by the sounds that come after it. */
  private arrangeSounds(edited: Edits["sounds"], spaces: Spaces): Map<number, SoundRegion> {
    const regions = new Map<number, SoundRegion>();
    const takeFor = (address: number, size: number): SoundRegion => {
      const position = spaces.take({ size, oldAddress: address });
      if (!position) throw noRoom(FULL);
      return { ...position, size };
    };
    for (const [address, bytes] of edited) {
      const size = bytes.length + CHECKSUM_SIZE;
      if (isNewSound(address)) {
        regions.set(address, takeFor(address, size));
        continue;
      }
      const { file, offset } = this.ctx.locate(address);
      const oldSize = this.sizeOfSound(address) ?? 0;
      if (size <= oldSize) {
        regions.set(address, { file, offset, size: oldSize });
        continue;
      }
      regions.set(address, takeFor(address, size));
      const isAlone = this.alone.get(address) ?? this.isAlone(address, oldSize);
      this.alone.set(address, isAlone);
      if (isAlone) {
        spaces.add({ file, start: offset, end: offset + oldSize });
      }
    }
    return regions;
  }

  /** True if nothing else is in the bytes of the sound. */
  private isAlone(address: number, size: number): boolean {
    const isInside = (start: number, length: number) =>
      start < address + size && start + length > address;
    const others = this.soundAddresses.filter((other) => other !== address);
    const before = others.filter((other) => other < address).pop();
    return (
      !others.some((other) => isInside(other, 1)) &&
      (before === undefined || !isInside(before, this.sizeOfSound(before) ?? Infinity)) &&
      ![...this.programs.values()].some((track) => isInside(track.address, sizeOf(track)))
    );
  }

  private measure(address: number): number | undefined {
    const { file, offset } = this.ctx.locate(address);
    try {
      return measureSound(this.loaded[file], offset, this.ctx.catalog.format);
    } catch (error) {
      if (error instanceof DcsExplorerError) return undefined;
      throw error;
    }
  }
}

/** All changes are placed again every time, so the last one isn't always the one without a place. */
const FULL =
  "There isn't enough free space in the ROM. All sounds and tracks that are new, or larger than before, share it.";

function takeForTrack(spaces: Spaces, size: number): FilePosition {
  const position = spaces.take({ size, spare: CHECKSUM_SIZE });
  if (!position) throw noRoom(FULL);
  return position;
}

export const noRoom = (message: string) => new DcsExplorerError("no-room", message);

/** The numbers of the tracks that have bytes in common with another track. */
function findSharing(programs: readonly TrackProgram[]): Set<number> {
  const sharing = new Set<number>();
  const places = programs.map((program) => ({ ...program, size: sizeOf(program) }));
  let last: (typeof places)[number] | undefined;
  for (const place of places.sort((a, b) => a.address - b.address)) {
    if (last && place.address < last.address + last.size) {
      sharing.add(place.number).add(last.number);
    }
    // The one that goes on the longest is the one that a later track can be inside
    if (!last || place.address + place.size > last.address + last.size) last = place;
  }
  return sharing;
}
