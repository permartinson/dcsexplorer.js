import { readFrameCount } from "../decoding/decodeSound.js";
import { byNumber, playedSounds, toBytes, toPointer } from "../tracks/programs.js";
import type { TrackProgram } from "../tracks/programs.js";
import { writeEntries } from "./catalog.js";
import type { Catalog } from "./catalog.js";
import { isSame } from "./chooseFiles.js";
import { createFile } from "./expansion.js";
import { isNewSound, nextNewSound } from "./newSounds.js";
import type { FilePosition, RomContext } from "./RomContext.js";
import { calculateChecksum } from "./RomFile.js";
import { CHECKSUM_SIZE, noRoom, RomLayout } from "./RomLayout.js";
import type { Edits, Layout } from "./RomLayout.js";
import { FILL } from "./Spaces.js";

const EVEN_AND_ODD = 2;

/**
 * Keeps all changes together, and writes them to the ROM. It starts from the files as they were
 * loaded every time, so that the space of earlier changes is free again. Nothing changes if
 * something doesn't fit.
 */
export class RomChanges {
  private edits: Edits;
  private layout: Layout;
  private readonly layouts: RomLayout;
  private readonly loaded: readonly Uint8Array[];
  private readonly loadedCatalog: Catalog;
  private readonly loadedSums: readonly number[];
  private readonly programs: ReadonlyMap<number, TrackProgram>;
  private changed: { readonly revision: number; readonly files: ReadonlySet<number> } | undefined;

  constructor(
    private readonly ctx: RomContext,
    programs: readonly TrackProgram[],
    soundAddresses: readonly number[],
  ) {
    this.loaded = ctx.data;
    this.loadedCatalog = ctx.catalog;
    this.loadedSums = ctx.data.map(calculateChecksum);
    this.programs = byNumber(programs);
    this.layouts = new RomLayout(ctx, this.programs, soundAddresses);
    this.edits = this.noEdits();
    this.layout = this.layouts.arrange(this.edits);
  }

  /** The changed sounds, by the address of the old ones, and the added ones. */
  public get sounds(): Edits["sounds"] {
    return this.edits.sounds;
  }

  /** The changed and the added tracks, by their numbers. */
  public get tracks(): Edits["tracks"] {
    return this.edits.tracks;
  }

  /** All tracks as they are now, with the old addresses of the sounds. */
  public get currentPrograms(): Map<number, TrackProgram> {
    const programs = [...new Map([...this.programs, ...this.edits.tracks]).values()];
    return byNumber(
      programs
        .sort((a, b) => a.number - b.number)
        .map((program) => {
          const moved = this.layout.tracks.get(program.number);
          return moved ? { ...program, address: this.ctx.addressOf(moved) } : program;
        }),
    );
  }

  /** The addresses that the added sounds are called by, in the order they were added. */
  public get newSounds(): number[] {
    return [...this.edits.sounds.keys()].filter(isNewSound).sort((a, b) => a - b);
  }

  /** How many bytes the sounds of the game usually take for each frame. */
  public get usualFrameSize(): number {
    return this.layouts.usualFrameSize;
  }

  /** The indices of the files that aren't as they were when they were loaded. */
  public get changedFiles(): ReadonlySet<number> {
    const { data, revision } = this.ctx;
    if (this.changed?.revision !== revision) {
      const isChanged = (bytes: Uint8Array, file: number) =>
        bytes.length !== this.loaded[file]?.length ||
        bytes.some((byte, i) => byte !== this.loaded[file][i]);
      const files = new Set(data.keys());
      data.forEach((bytes, file) => isChanged(bytes, file) || files.delete(file));
      this.changed = { revision, files };
    }
    return this.changed.files;
  }

  /** How many frames the sound had when the ROM was loaded. Undefined if it has been added. */
  public loadedFrameCount(address: number): number | undefined {
    if (isNewSound(address)) return undefined;
    const { file, offset } = this.ctx.locate(address);
    return readFrameCount(this.loaded[file], offset);
  }

  /** The most bytes for the sound where it was when the ROM was loaded, or where it was added. */
  public roomAt(address: number): number {
    if (isNewSound(address)) return this.edits.sounds.get(address)?.length ?? 0;
    return this.layouts.roomAt(address);
  }

  /** The most bytes for the sound if it can move. */
  public largestRoomFor(address: number): number {
    if (this.edits.sounds.has(address)) return this.layouts.largestRoomFor(address, this.edits);
    return Math.max(this.roomAt(address), this.layout.spaces.largest(address) - CHECKSUM_SIZE);
  }

  /** The most bytes for one more sound, and a track that plays it. */
  public get largestNewRoom(): number {
    return this.layouts.largestNewRoom(nextNewSound(this.newSounds), this.edits);
  }

  /** Adds a sound after the others. */
  public addSound(bytes: Uint8Array): void {
    this.replaceSound(nextNewSound(this.newSounds), bytes);
  }

  public replaceSound(address: number, bytes: Uint8Array): void {
    const sounds = new Map(this.edits.sounds);
    // The last one has to take what space the others leave
    sounds.delete(address);
    this.write({ ...this.edits, sounds: sounds.set(address, bytes.slice()) });
  }

  public replaceTrack(program: TrackProgram): void {
    const { number } = program;
    const original = this.programs.get(number);
    const bytes = toBytes(program);
    if (original && isSame(bytes, toBytes(original))) {
      this.revertTracks(number);
      return;
    }
    // The layout knows if it has moved
    const placed = { ...program, address: original?.address ?? 0 };
    this.write({ ...this.edits, tracks: new Map(this.edits.tracks).set(number, placed) });
  }

  /** Puts back one of the sounds, or all of them without an address. Those that are new stay. */
  public revertSounds(address?: number): void {
    const { sounds } = this.edits;
    const isOld = (it: number) => !isNewSound(it) && (address ?? it) === it;
    if ([...sounds.keys()].some(isOld)) {
      this.write({ ...this.edits, sounds: without(sounds, isOld) });
    }
  }

  /** Puts back one of the tracks, or all of them without a number. Those that are new stay. */
  public revertTracks(number?: number): void {
    const { tracks } = this.edits;
    const isOld = (it: number) => this.programs.has(it) && (number ?? it) === it;
    if ([...tracks.keys()].some(isOld)) {
      this.write({ ...this.edits, tracks: without(tracks, isOld) });
    }
  }

  /** Makes a file larger, or adds one after the last. */
  public resize(file: number, size: number): void {
    const sizes = [...this.edits.sizes];
    sizes[file] = size;
    this.write({ ...this.edits, sizes });
  }

  public correctChecksums(): void {
    this.write({ ...this.edits, isCorrected: true });
  }

  public revertAll(): void {
    this.write(this.noEdits());
  }

  private noEdits(): Edits {
    const sizes = this.loaded.map(({ length }) => length);
    return { sounds: new Map(), tracks: new Map(), sizes, isCorrected: false };
  }

  private write(edits: Edits): void {
    const { ctx } = this;
    const layout = this.layouts.arrange(edits);
    const data = edits.sizes.map((size, file) => createFile(this.loaded, file, size));
    const sums = data.map((bytes, file) => this.loadedSums[file] ?? calculateChecksum(bytes));
    const catalog = this.createCatalog(edits, sums);
    const moved = new Map<number, number>();
    for (const [address, region] of layout.sounds) {
      writeSound(data[region.file], region, edits.sounds.get(address) ?? new Uint8Array());
      const now = ctx.addressOf(region);
      if (now !== address) moved.set(address, now);
    }
    this.writeTracks(data, { edits, layout, moved });
    if (catalog !== this.loadedCatalog) {
      const isLonger = catalog.entries.length > this.loaded.length;
      data[0].set(writeEntries(catalog, isLonger), catalog.offset);
    }
    data.forEach((bytes, file) => {
      const wanted = file === 0 && edits.isCorrected ? 0 : sums[file];
      keepChecksum(bytes, wanted, layout.balance[file]);
    });
    ctx.data = data;
    ctx.catalog = catalog;
    ctx.movedSounds = moved;
    ctx.revision++;
    this.edits = edits;
    this.layout = layout;
  }

  /** The files keep the checksums they have, so only the catalog can have wrong ones to correct. */
  private createCatalog({ sizes, isCorrected }: Edits, sums: readonly number[]): Catalog {
    const old = this.loadedCatalog.entries;
    const entries = sizes.map((size, file) => {
      const keepsOld = file === 0 || (old[file] !== undefined && !isCorrected);
      return { size, checksum: keepsOld ? old[file].checksum : sums[file] };
    });
    const isAsBefore =
      entries.length === old.length &&
      entries.every(({ size, checksum }, file) => {
        return size === old[file].size && checksum === old[file].checksum;
      });
    return isAsBefore ? this.loadedCatalog : { ...this.loadedCatalog, entries };
  }

  /** Writes the changed tracks, and those that play a sound that has moved. */
  private writeTracks(
    data: readonly Uint8Array[],
    { edits, layout, moved }: { edits: Edits; layout: Layout; moved: ReadonlyMap<number, number> },
  ): void {
    const { ctx } = this;
    const put = ({ file, offset }: FilePosition, bytes: ArrayLike<number>) =>
      data[file].set(bytes, offset);
    for (const [number, program] of new Map([...this.programs, ...edits.tracks])) {
      const isEdited = edits.tracks.has(number);
      if (!isEdited && !playedSounds(program).some((address) => moved.has(address))) continue;
      const position = layout.tracks.get(number);
      put(position ?? ctx.locate(program.address), toBytes(program, moved));
      if (position) put(ctx.trackPointer(number), toPointer(ctx.addressOf(position)));
    }
  }
}

function without<T>(
  edits: ReadonlyMap<number, T>,
  isRemoved: (key: number) => boolean,
): Map<number, T> {
  return new Map([...edits].filter(([key]) => !isRemoved(key)));
}

/** Writes the sound and fills what is left. The last two bytes keep both sums of the file. */
function writeSound(
  data: Uint8Array,
  { offset, size }: { readonly offset: number; readonly size: number },
  bytes: Uint8Array,
): void {
  const region = data.subarray(offset, offset + size);
  const differences = [0, 0];
  region.forEach((old, i) => (differences[i % EVEN_AND_ODD] += old - (bytes[i] ?? 0)));
  region.fill(0);
  region.set(bytes);
  for (let i = size - CHECKSUM_SIZE; i < size; i++) region[i] = differences[i % EVEN_AND_ODD];
}

/** Gives the file the checksum, with two bytes that aren't used for anything else. */
function keepChecksum(data: Uint8Array, wanted: number, place: FilePosition | undefined): void {
  const sum = calculateChecksum(data);
  if (sum === wanted) return;
  if (!place) throw noRoom("There isn't enough free space in the ROM to keep its checksum.");
  const differences = [(wanted >> 8) - (sum >> 8), (wanted & FILL) - (sum & FILL)];
  for (let i = place.offset; i < place.offset + CHECKSUM_SIZE; i++) {
    data[i] += differences[i % EVEN_AND_ODD];
  }
}
