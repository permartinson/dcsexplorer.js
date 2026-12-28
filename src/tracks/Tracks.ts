import { DcsExplorerError } from "../DcsExplorerError.js";
import { readFrameCount } from "../decoding/decodeSound.js";
import type { RomChanges } from "../rom/RomChanges.js";
import type { RomContext } from "../rom/RomContext.js";
import { CHANNEL_COUNT } from "../mixing/Mixer.js";
import { mixTrack } from "../mixing/mixTrack.js";
import type { MixedTrack } from "../mixing/MixedTrack.js";
import { playTrack } from "./playTrack.js";
import { soundAddress } from "./programs.js";
import type { TrackProgram } from "./programs.js";
import { toInstructions, toSteps } from "./steps.js";
import type { TrackStep } from "./steps.js";
import { Track } from "./Track.js";

interface KnownSound {
  readonly index: number;
  readonly frameCount: number;
}

interface FollowedTracks {
  /** The `ctx.revision` that they were made for. */
  readonly revision: number;
  readonly programs: ReadonlyMap<number, TrackProgram>;
  readonly tracks: ReadonlyMap<number, Track>;
}

/** The tracks of the game, by the numbers that the game asks for them with. */
export class Tracks implements Iterable<Track> {
  private known: FollowedTracks;

  constructor(
    private readonly ctx: RomContext,
    private readonly changes: RomChanges,
    /** @internal The address of every sound that a track plays, in order. */
    public readonly soundAddresses: readonly number[],
  ) {
    this.known = this.followTracks();
  }

  /** Follows the tracks again after a change, since a sound can have got another length. */
  private get followed(): FollowedTracks {
    if (this.known.revision !== this.ctx.revision) this.known = this.followTracks();
    return this.known;
  }

  private get tracks(): ReadonlyMap<number, Track> {
    return this.followed.tracks;
  }

  private get programs(): ReadonlyMap<number, TrackProgram> {
    return this.followed.programs;
  }

  private followTracks(): FollowedTracks {
    const sounds = this.knownSounds();
    const programs = this.changes.currentPrograms;
    const tracks = new Map(
      [...programs].map(([number, program]) => [
        number,
        followTrack(program, sounds, this.changes.tracks.has(number)),
      ]),
    );
    return { revision: this.ctx.revision, programs, tracks };
  }

  private knownSounds(): ReadonlyMap<number, KnownSound> {
    return new Map(
      this.soundAddresses.map((address, index) => {
        const { file, offset } = this.ctx.locateSound(address);
        return [address, { index, frameCount: readFrameCount(this.ctx.data[file], offset) }];
      }),
    );
  }

  /** How many tracks there are. */
  public get count(): number {
    return this.tracks.size;
  }

  /** The numbers of the tracks. Most games skip many numbers. */
  public get numbers(): number[] {
    return [...this.tracks.keys()];
  }

  /**
   * The track with the number, or null if there is none. With steps it is as it would be after
   * `edit()` with them, and nothing in the ROM changes.
   */
  public get(number: number, steps?: readonly TrackStep[]): Track | null {
    const track = this.tracks.get(number) ?? null;
    return track && steps ? this.tryOut(this.withSteps(number, steps)) : track;
  }

  /**
   * What the track does, step by step, to change and give to `edit()`. The steps are new objects
   * every time. Null if there is no such track, or if it only asks for another one.
   */
  public steps(number: number): TrackStep[] | null {
    const program = this.programs.get(number);
    if (!program?.instructions.length) return null;
    return toSteps(program.instructions, (step) => this.soundAddresses.indexOf(soundAddress(step)));
  }

  /**
   * Replaces everything that the track does. The steps can be in any order, and those with the same
   * frame happen in the order they have. The track moves to free space in the ROM if it has to, and
   * the checksums stay right. Throws, and changes nothing, if the steps can't be used or don't fit.
   */
  public edit(number: number, steps: readonly TrackStep[]): void {
    const program = this.withSteps(number, steps);
    this.tryOut(program);
    this.changes.replaceTrack(program);
  }

  /** Puts back the track that the ROM had when it was loaded, or all of them without a number. */
  public revert(number?: number): void {
    this.changes.revertTracks(number);
  }

  /**
   * Plays the track with the number, with all its sounds and the tracks that it starts mixed
   * together, as the sound board does. A part that repeats is played once. Null if there is no
   * such track, if it plays nothing, or if a sound is damaged. With steps it plays them instead of
   * what the track has, and nothing in the ROM changes.
   */
  public mix(number: number, steps?: readonly TrackStep[]): MixedTrack | null {
    const changed = steps && this.programs.has(number) ? this.withSteps(number, steps) : undefined;
    return mixTrack(number, this.ctx, (wanted) => {
      const program = wanted === number && changed ? changed : this.programs.get(wanted);
      return program?.instructions.length ? program : undefined;
    });
  }

  /** All tracks as lists of sounds with their times, for people to read. */
  public toText(): string {
    return [...this].map((track) => track.toText()).join("\n");
  }

  public [Symbol.iterator](): Iterator<Track> {
    return this.tracks.values();
  }

  private withSteps(number: number, steps: readonly TrackStep[]): TrackProgram {
    const program = this.programs.get(number);
    if (!program?.instructions.length) {
      throw new DcsExplorerError("invalid-track", "There is no track with steps at the number.");
    }
    const instructions = toInstructions(steps, {
      soundAddresses: this.soundAddresses,
      channelCount: CHANNEL_COUNT,
      format: this.ctx.catalog.format,
      hasTrack: (other) => this.programs.has(other),
    });
    return { ...program, instructions };
  }

  /** Follows a changed track. One that never ends is the fault of the steps, not of the ROM. */
  private tryOut(program: TrackProgram): Track {
    try {
      return followTrack(program, this.knownSounds(), true);
    } catch (error) {
      if (!(error instanceof DcsExplorerError)) throw error;
      throw new DcsExplorerError("invalid-track", error.message);
    }
  }
}

function followTrack(
  program: TrackProgram,
  known: ReadonlyMap<number, KnownSound>,
  isEdited: boolean,
): Track {
  const { number, address, channel, deferredTrack, instructions } = program;
  const find = (soundAt: number): KnownSound => {
    const sound = known.get(soundAt);
    if (!sound) throw new DcsExplorerError("damaged", "A track plays a sound that doesn't exist.");
    return sound;
  };
  const playback = playTrack(instructions, channel, (soundAt) => find(soundAt).frameCount);
  const sounds = playback.sounds.map((sound) => ({ sound: find(sound.address).index, ...sound }));
  return new Track({ number, address, channel, deferredTrack, ...playback, sounds, isEdited });
}
