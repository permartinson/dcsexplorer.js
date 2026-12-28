import { DcsExplorerError } from "../DcsExplorerError.js";
import { Sounds } from "../sounds/Sounds.js";
import { Tracks } from "../tracks/Tracks.js";
import { playedSounds, readPrograms } from "../tracks/programs.js";
import { chooseFiles, FIRST_CHIP } from "./chooseFiles.js";
import { findExpansions } from "./expansion.js";
import type { Expansion } from "./expansion.js";
import { readGameInfo } from "./gameInfo.js";
import type { GameInfo } from "./gameInfo.js";
import { RomChanges } from "./RomChanges.js";
import { RomContext } from "./RomContext.js";
import { compareChecksum } from "./RomFile.js";
import type { RomFile } from "./RomFile.js";

/** A sound ROM that isn't as it was when it was loaded. */
export interface ChangedFile {
  /**
   * Its place in the array that was given to `load()`, for example to find its file name. Undefined
   * for a ROM that was added.
   */
  readonly inputIndex: number | undefined;
  /** The number of the chip: 2 for U2 or S2, 3 for U3 or S3 and so on. */
  readonly chip: number;
  /** A copy of the whole file. It has the same size as before, except after `rom.expand()`. */
  readonly bytes: Uint8Array;
}

/** The sound ROMs of one loaded game. Several games can be open at the same time. */
export class Rom {
  /** The sounds, as they are stored in the ROM. */
  public readonly sounds: Sounds;
  /** The tracks, which play the sounds. */
  public readonly tracks: Tracks;
  /** What the first file says about the game. */
  public readonly game: GameInfo;

  private readonly ctx: RomContext;
  private readonly changes: RomChanges;
  private readonly inputIndexes: readonly number[];
  private knownFiles: { readonly revision: number; readonly files: readonly RomFile[] } | undefined;

  private constructor(input: readonly Uint8Array[]) {
    const { inputIndexes, data, catalog } = chooseFiles(input);
    const ctx = new RomContext(data, catalog);
    const programs = readPrograms(ctx);
    const addresses = [...new Set(programs.flatMap(playedSounds))].sort((a, b) => a - b);
    this.ctx = ctx;
    this.inputIndexes = inputIndexes;
    this.changes = new RomChanges(ctx, programs, addresses);
    this.tracks = new Tracks(ctx, this.changes, addresses);
    this.sounds = new Sounds(ctx, this.changes, this.tracks);
    this.game = readGameInfo(data[0]);
  }

  /**
   * Reads the sound ROMs of a game, in any order. Other files are ignored. Copies the data, and
   * throws a DcsExplorerError if a file is missing or can't be read.
   */
  public static load(files: readonly Uint8Array[]): Rom {
    const isBytes = (file: unknown) => ArrayBuffer.isView(file) && "BYTES_PER_ELEMENT" in file;
    if (
      !Array.isArray(files) ||
      !files.every((file) => isBytes(file) && file.BYTES_PER_ELEMENT === 1)
    ) {
      throw new DcsExplorerError("not-a-dcs-rom", "The files must be in an array of Uint8Arrays.");
    }
    // A new array is always a copy, but slice() isn't: a Node.js Buffer shares its bytes with it.
    return new Rom(files.map((file) => new Uint8Array(file)));
  }

  /** The files that belong to the game, starting with U2 or S2. */
  public get files(): readonly RomFile[] {
    const { revision, data, catalog } = this.ctx;
    if (this.knownFiles?.revision !== revision) {
      const files = data.map((bytes, file) => {
        const inputIndex = this.inputIndexes[file] as number | undefined;
        const checksum = compareChecksum(bytes, catalog.entries[file].checksum);
        return { chip: file + FIRST_CHIP, inputIndex, size: bytes.length, checksum };
      });
      this.knownFiles = { revision, files };
    }
    return this.knownFiles.files;
  }

  /** The size of all files in bytes. */
  public get size(): number {
    return this.files.reduce((sum, { size }) => sum + size, 0);
  }

  /** The sound ROMs that can be added or made larger with `expand()`. Empty if there are none. */
  public get expansions(): Expansion[] {
    return findExpansions(this.ctx.catalog);
  }

  /**
   * Makes a sound ROM larger, or adds one, so that there is more room for sounds and tracks.
   * Everything keeps its address, and all changes stay. Throws, and changes nothing, if the size
   * isn't one of those in `expansions`. A machine then needs other chips, and emulators don't expect
   * the new sizes.
   */
  public expand(chip: number, size: number): void {
    const expansion = this.expansions.find((it) => it.chip === chip);
    if (!expansion?.sizes.includes(size)) {
      throw new DcsExplorerError(
        "invalid-size",
        "The game can't have a sound ROM of that size in that place.",
      );
    }
    this.changes.resize(chip - FIRST_CHIP, size);
  }

  /**
   * Makes the checksums of all files right. They stay right after changes anyway, so this is for
   * files that were wrong when they were loaded. A wrong checksum can mean that a file is damaged,
   * so don't use it before you know why it is wrong.
   */
  public updateChecksums(): void {
    this.changes.correctChecksums();
  }

  /** Puts back everything as it was when the ROM was loaded, also the sizes of the files. */
  public revert(): void {
    this.changes.revertAll();
  }

  /** The files to save after a change. Empty if nothing has changed. */
  public get changedFiles(): ChangedFile[] {
    return [...this.changes.changedFiles].map((file) => {
      const { inputIndex, chip } = this.files[file];
      return { inputIndex, chip, bytes: this.ctx.data[file].slice() };
    });
  }
}
