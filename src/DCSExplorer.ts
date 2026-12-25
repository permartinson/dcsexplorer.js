import { Rom } from "./rom/Rom.js";

export { DcsExplorerError } from "./DcsExplorerError.js";
export type { DcsExplorerErrorCode } from "./DcsExplorerError.js";
export { formatAddress, formatTrackNumber } from "./hex.js";
export type { GameInfo } from "./rom/gameInfo.js";
export { Rom } from "./rom/Rom.js";
export type { RomChecksum, RomFile } from "./rom/RomFile.js";
export { DcsSound } from "./sounds/DcsSound.js";
export type { DcsSoundData, WavOptions } from "./sounds/DcsSound.js";
export type { SoundInfo, SoundOptions, Sounds } from "./sounds/Sounds.js";
export { FRAME_SECONDS, SAMPLE_RATE } from "./time.js";
export type { FrameRange, TrackEvent } from "./tracks/playTrack.js";
export type { Track, TrackSound } from "./tracks/Track.js";
export type { Tracks } from "./tracks/Tracks.js";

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
