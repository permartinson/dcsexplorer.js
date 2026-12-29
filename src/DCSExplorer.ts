import { identifyFiles } from "./rom/identifyFiles.js";
import type { IdentifiedFiles } from "./rom/identifyFiles.js";
import { Rom } from "./rom/Rom.js";

export { DcsExplorerError } from "./DcsExplorerError.js";
export type { DcsExplorerErrorCode } from "./DcsExplorerError.js";
export type { SoundFormat } from "./decoding/format.js";
export { formatAddress, formatTrackNumber } from "./hex.js";
export type { Expansion } from "./rom/expansion.js";
export type { GameInfo } from "./rom/gameInfo.js";
export type { FoundGame, IdentifiedFiles, OtherFile } from "./rom/identifyFiles.js";
export { MixedTrack } from "./mixing/MixedTrack.js";
export type { MixedTrackData } from "./mixing/MixedTrack.js";
export type { SoundSection } from "./encoding/importance.js";
export { Rom } from "./rom/Rom.js";
export type { ChangedFile } from "./rom/Rom.js";
export type { RomChecksum, RomFile } from "./rom/RomFile.js";
export { DcsSound } from "./sounds/DcsSound.js";
export type { DcsSoundData, WavOptions } from "./sounds/DcsSound.js";
export { EncodedSound } from "./sounds/EncodedSound.js";
export type { EncodedSoundData, EncodeNewOptions, EncodeOptions } from "./sounds/EncodedSound.js";
export type { SampleRange } from "./sounds/wav.js";
export type { SoundInfo, SoundOptions, Sounds } from "./sounds/Sounds.js";
export { FRAME_SECONDS, SAMPLE_RATE } from "./time.js";
export type { FrameRange, TrackEvent } from "./tracks/playTrack.js";
export type {
  EndStep,
  LevelStep,
  LoopEndStep,
  LoopStartStep,
  OtherStep,
  PlayStep,
  SignalStep,
  StartDeferredStep,
  StartTrackStep,
  StopStep,
  TrackStep,
} from "./tracks/steps.js";
export type { Track, TrackSound } from "./tracks/Track.js";
export type { NewTrackOptions, Tracks } from "./tracks/Tracks.js";

export class DCSExplorer {
  private constructor() {}

  /**
   * Reads the sound ROMs of a game, in any order. Other files are ignored. Copies the data, and
   * throws a DcsExplorerError if a file is missing or can't be read.
   */
  public static load(files: readonly Uint8Array[]): Rom {
    return Rom.load(files);
  }

  /**
   * Tells which games the files belong to and which sound ROMs are missing, without reading the
   * sounds. For files that come one at a time. Any files are fine, so it never throws for them.
   */
  public static identify(files: readonly Uint8Array[]): IdentifiedFiles {
    return identifyFiles(files);
  }
}
