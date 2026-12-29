import type { FrameRange, TrackEvent } from "./playTrack.js";
import { FRAME_SECONDS } from "../time.js";
import { describeTrack } from "./trackText.js";

/** A sound at one place in a track. Frames are 7.68 ms, and times are in seconds. */
export interface TrackSound {
  /** The index of the sound in `rom.sounds`. */
  readonly sound: number;
  readonly address: number;
  readonly channel: number;
  readonly level: number;
  /** How many times it is played in a row. 0: until something stops it. */
  readonly repeats: number;
  readonly startFrame: number;
  /** How long it is played, with all repeats. For `repeats` 0 that nothing stops: once. */
  readonly frameCount: number;
}

export interface TrackData {
  readonly number: number;
  readonly address: number;
  readonly channel: number;
  readonly deferredTrack: number | undefined;
  readonly sounds: readonly TrackSound[];
  readonly events: readonly TrackEvent[];
  readonly loop: FrameRange | undefined;
  readonly frameCount: number;
  readonly isEdited: boolean;
  readonly isDamaged: boolean;
}

/**
 * What the sound board does when the game asks for a number: a small program that plays sounds
 * after each other or at the same time. `rom.tracks.mix()` plays it.
 */
export class Track implements TrackData {
  /** The number that the game sends to the sound board. */
  public readonly number: number;
  public readonly address: number;
  /** The channel that the track runs on. A new track on the same channel stops this one. */
  public readonly channel: number;
  /**
   * The number of the track that starts at the next `start-deferred` on the channel, for a track
   * that only asks for another one. Otherwise undefined.
   */
  public readonly deferredTrack: number | undefined;
  /** The sounds in the order they start, one time through the loop. */
  public readonly sounds: readonly TrackSound[];
  /** Where the track starts other tracks. */
  public readonly events: readonly TrackEvent[];
  /** The part that repeats until another track takes over. What comes before is the intro. */
  public readonly loop: FrameRange | undefined;
  /** The length in frames, one time through the loop. */
  public readonly frameCount: number;
  /** True after `rom.tracks.edit()`, until `revert()`, and for a track that has been added. */
  public readonly isEdited: boolean;
  /** True if the track can't be read. Then it has no sounds, and can't be mixed or changed. */
  public readonly isDamaged: boolean;

  constructor(data: TrackData) {
    this.number = data.number;
    this.address = data.address;
    this.channel = data.channel;
    this.deferredTrack = data.deferredTrack;
    this.sounds = data.sounds;
    this.events = data.events;
    this.loop = data.loop;
    this.frameCount = data.frameCount;
    this.isEdited = data.isEdited;
    this.isDamaged = data.isDamaged;
  }

  /** The length in seconds, one time through the loop. */
  public get duration(): number {
    return this.frameCount * FRAME_SECONDS;
  }

  /** The track as a list of sounds with their times, for people to read. */
  public toText(): string {
    return describeTrack(this);
  }
}
