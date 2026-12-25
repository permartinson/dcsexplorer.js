import { measureSound } from "../decoding/decodeSound.js";
import type { SoundFormat } from "../decoding/format.js";
import { DcsExplorerError } from "../DcsExplorerError.js";
import type { FilePosition, RomContext } from "../rom/RomContext.js";

/** What unused space at the end of a file is filled with. */
const FILL = 0xff;
/** The last bytes of the first file make its checksum right, so they are in use. */
const FILE_END_SIZE = 2;
/** Left alone at the start of the free space, in case what comes before it isn't known. */
const MARGIN = 16;
/** Two bytes after the moved tracks in a file keep its checksum as it was. */
const CHECKSUM_SIZE = 2;

/** A track as it was when the ROM was loaded. */
export interface TrackPlace {
  readonly number: number;
  readonly address: number;
  /** All its bytes, starting with its type and channel. */
  readonly size: number;
}

interface FreeSpace {
  readonly start: number;
  readonly end: number;
}

interface Patch extends FilePosition {
  readonly original: Uint8Array;
}

/**
 * Writes changed tracks to the ROM. A track stays where it is if it fits there and no other track
 * uses the same bytes. Otherwise it moves to free space at the end of a file.
 */
export class TrackEditor {
  private edits: ReadonlyMap<number, Uint8Array> = new Map();
  private patches: Patch[] = [];
  private readonly places: ReadonlyMap<number, TrackPlace>;
  private readonly freeSpaces: readonly FreeSpace[];
  private readonly sharing: ReadonlySet<number>;

  constructor(
    private readonly ctx: RomContext,
    places: readonly TrackPlace[],
    soundAddresses: readonly number[],
  ) {
    this.places = new Map(places.map((place) => [place.number, place]));
    this.freeSpaces = ctx.data.map((data, file) => {
      const isHere = (address: number) => ctx.locate(address).file === file;
      const lastSound = soundAddresses.filter(isHere).pop();
      const soundEnd =
        lastSound === undefined
          ? 0
          : findSoundEnd(data, ctx.locate(lastSound).offset, ctx.catalog.format);
      return findFreeSpace(data, soundEnd);
    });
    this.sharing = findSharing(places);
  }

  /** The numbers of the tracks that are changed. */
  public get numbers(): ReadonlySet<number> {
    return new Set(this.edits.keys());
  }

  /** The indices of the files that aren't as they were when they were loaded. */
  public get changedFiles(): ReadonlySet<number> {
    const isChanged = ({ file, offset, original }: Patch) =>
      original.some((byte, i) => byte !== this.ctx.data[file][offset + i]);
    return new Set(this.patches.filter(isChanged).map(({ file }) => file));
  }

  /** Replaces all bytes of a track. If there isn't room it throws, and nothing changes. */
  public edit(number: number, bytes: Uint8Array): void {
    const before = this.edits;
    const edits = new Map(before).set(number, bytes);
    if (this.isOriginal(number, bytes)) edits.delete(number);
    try {
      this.write(edits);
    } catch (error) {
      this.write(before);
      throw error;
    }
  }

  /** Puts back the original of a track, or of all tracks. */
  public revert(number?: number): void {
    const edits = new Map(number === undefined ? [] : this.edits);
    if (number !== undefined) edits.delete(number);
    this.write(edits);
  }

  private isOriginal(number: number, bytes: Uint8Array): boolean {
    const { address, size } = this.placeOf(number);
    this.restore();
    const { file, offset } = this.ctx.locate(address);
    const original = this.ctx.data[file].subarray(offset, offset + size);
    return bytes.length === size && bytes.every((byte, i) => byte === original[i]);
  }

  /** Starts from the original every time, so that the space of earlier changes is free again. */
  private write(edits: ReadonlyMap<number, Uint8Array>): void {
    this.restore();
    this.edits = edits;
    const next = this.freeSpaces.map(({ start }) => start);
    const inOrder = [...edits].sort(([a], [b]) => a - b);
    for (const [number, bytes] of inOrder) {
      const { address, size } = this.placeOf(number);
      if (bytes.length <= size && !this.sharing.has(number)) {
        this.put(this.ctx.locate(address), bytes);
        continue;
      }
      // The list of tracks is in the first file, so that one changes anyway
      const file = this.freeSpaces.findIndex(
        ({ end }, i) => next[i] + bytes.length + CHECKSUM_SIZE <= end,
      );
      if (file < 0) throw noRoom();
      const position = { file, offset: next[file] };
      this.put(position, bytes);
      this.put(this.ctx.trackPointer(number), toPointer(this.ctx.addressOf(position)));
      next[file] += bytes.length;
    }
    this.changedFiles.forEach((file) => this.balance(file, next[file]));
  }

  private placeOf(number: number): TrackPlace {
    const place = this.places.get(number);
    if (!place) throw new DcsExplorerError("invalid-track", "There is no track with that number.");
    return place;
  }

  private put({ file, offset }: FilePosition, bytes: ArrayLike<number>): void {
    const data = this.ctx.data[file];
    this.patches.push({ file, offset, original: data.slice(offset, offset + bytes.length) });
    data.set(bytes, offset);
  }

  private restore(): void {
    this.patches.forEach(({ file, offset, original }) => this.ctx.data[file].set(original, offset));
    this.patches = [];
  }

  /** Makes both sums in the checksum of the file the same as before, with two bytes. */
  private balance(file: number, offset: number): void {
    if (offset + CHECKSUM_SIZE > this.freeSpaces[file].end) throw noRoom();
    const data = this.ctx.data[file];
    const differences = [0, 0];
    for (const patch of this.patches.filter((candidate) => candidate.file === file)) {
      patch.original.forEach((byte, i) => {
        const position = patch.offset + i;
        differences[position % 2] += byte - data[position];
      });
    }
    const positions = Array.from({ length: CHECKSUM_SIZE }, (_, i) => offset + i);
    const balanced = positions.map((position) => data[position] + differences[position % 2]);
    this.put({ file, offset }, balanced);
  }
}

const noRoom = () =>
  new DcsExplorerError("no-room", "There isn't enough free space in the ROM for the track.");

const toPointer = (address: number) => [address >> 16, (address >> 8) & 0xff, address & 0xff];

/**
 * The sound can end with many bytes that look like unused space, as one in Junk Yard does. Where a
 * damaged sound ends isn't known, so everything after it is in use.
 */
function findSoundEnd(data: Uint8Array, offset: number, format: SoundFormat): number {
  try {
    return offset + measureSound(data, offset, format);
  } catch (error) {
    if (error instanceof DcsExplorerError) return data.length;
    throw error;
  }
}

function findFreeSpace(data: Uint8Array, soundEnd: number): FreeSpace {
  const end = data.length - FILE_END_SIZE;
  let start = end;
  while (start > 0 && data[start - 1] === FILL) start--;
  return { start: Math.min(Math.max(start, soundEnd) + MARGIN, end), end };
}

/** The numbers of the tracks that have bytes in common with another track. */
function findSharing(places: readonly TrackPlace[]): Set<number> {
  const sharing = new Set<number>();
  const inOrder = [...places].sort((a, b) => a.address - b.address);
  let last: TrackPlace | undefined;
  for (const place of inOrder) {
    if (last && place.address < last.address + last.size) {
      sharing.add(place.number).add(last.number);
    }
    // The one that goes on the longest is the one that a later track can be inside
    if (!last || place.address + place.size > last.address + last.size) last = place;
  }
  return sharing;
}
