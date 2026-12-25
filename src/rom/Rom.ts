import { DcsExplorerError } from "../DcsExplorerError.js";
import { Sounds } from "../sounds/Sounds.js";
import { Tracks } from "../tracks/Tracks.js";
import { chooseFiles } from "./chooseFiles.js";
import { readGameInfo } from "./gameInfo.js";
import type { GameInfo } from "./gameInfo.js";
import { RomContext } from "./RomContext.js";
import type { RomFile } from "./RomFile.js";

/** A sound ROM that isn't as it was when it was loaded. */
export interface ChangedFile {
  /** Its place in the array that was given to `load()`, for example to find its file name. */
  readonly inputIndex: number;
  /** The number of the chip: 2 for U2 or S2, 3 for U3 or S3 and so on. */
  readonly chip: number;
  /** A copy of the whole file, with the changes. */
  readonly bytes: Uint8Array;
}

/** The sound ROMs of one loaded game. Several games can be open at the same time. */
export class Rom {
  /** The files that belong to the game, starting with U2 or S2. */
  public readonly files: readonly RomFile[];
  /** The sounds, as they are stored in the ROM. */
  public readonly sounds: Sounds;
  /** The tracks, which play the sounds. */
  public readonly tracks: Tracks;
  /** What the first file says about the game. */
  public readonly game: GameInfo;

  private readonly data: readonly Uint8Array[];

  private constructor(input: readonly Uint8Array[]) {
    const { files, data, catalog } = chooseFiles(input);
    const ctx = new RomContext(data, catalog);
    this.files = files;
    this.data = data;
    this.tracks = new Tracks(ctx);
    this.sounds = new Sounds(ctx, this.tracks);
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

  /** The size of all files in bytes. */
  public get size(): number {
    return this.files.reduce((sum, { size }) => sum + size, 0);
  }

  /** The files to save after `rom.sounds.edit()` or `rom.tracks.edit()`. Empty if nothing has changed. */
  public get changedFiles(): ChangedFile[] {
    return [...new Set([...this.sounds.changedFiles, ...this.tracks.changedFiles])]
      .sort((a, b) => a - b)
      .map((file) => {
        const { inputIndex, chip } = this.files[file];
        return { inputIndex, chip, bytes: this.data[file].slice() };
      });
  }
}
