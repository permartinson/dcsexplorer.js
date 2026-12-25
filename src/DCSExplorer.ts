import { Rom } from "./rom/Rom.js";

export { DcsExplorerError } from "./DcsExplorerError.js";
export type { DcsExplorerErrorCode } from "./DcsExplorerError.js";
export type { GameInfo } from "./rom/gameInfo.js";
export { Rom } from "./rom/Rom.js";
export type { RomChecksum, RomFile } from "./rom/RomFile.js";

export class DCSExplorer {
  private constructor() {}

  /**
   * Reads the sound ROMs of a game, in any order. Other files are ignored. Copies the data, and
   * throws a DcsExplorerError if a file is missing or can't be read.
   */
  public static load(files: readonly Uint8Array[]): Rom {
    return Rom.load(files);
  }
}
