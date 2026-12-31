import { DcsExplorerError } from "../DcsExplorerError.js";
import { readFrameCount } from "../decoding/decodeSound.js";
import type { RomChanges } from "../rom/RomChanges.js";
import type { RomContext } from "../rom/RomContext.js";
import { CHANNEL_COUNT } from "../mixing/Mixer.js";
import { mixTrack, mixTrackChunks } from "../mixing/mixTrack.js";
import type { MixedTrack } from "../mixing/MixedTrack.js";
import type { Instruction } from "./instructions.js";
import { playTrack } from "./playTrack.js";
import { soundAddress, startedTracks } from "./programs.js";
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

export interface NewTrackOptions {
  /**
   * The channel that the track runs on, from 0. A new track on the same channel stops it, so a track
   * for speech should have the same one as the game's own speech.
   */
  readonly channel: number;
  /** One of `rom.tracks.unusedNumbers`. Without it: the first of them. */
  readonly number?: number;
}

/** The tracks of the game, by the numbers that the game asks for them with. */
export class Tracks implements Iterable<Track> {
  private known: FollowedTracks;
  private readonly loadedPrograms: ReadonlyMap<number, TrackProgram>;

  constructor(
    private readonly ctx: RomContext,
    private readonly changes: RomChanges,
    /** The address of every sound that a track played when the ROM was loaded, in order. */
    private readonly loadedSounds: readonly number[],
  ) {
    this.known = this.followTracks();
    this.loadedPrograms = this.known.programs;
  }

  /** @internal The address of every sound: those that were loaded, and then the new ones. */
  public get soundAddresses(): readonly number[] {
    return [...this.loadedSounds, ...this.changes.newSounds];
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

  /** The numbers that no track has, and that a new one can get with `add()`. */
  public get unusedNumbers(): number[] {
    const { trackCount } = this.ctx.catalog;
    return Array.from({ length: trackCount }, (_, i) => i).filter((it) => !this.tracks.has(it));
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
   * every time. Null if there is no such track, if it only asks for another one, or if it is
   * damaged.
   */
  public steps(number: number): TrackStep[] | null {
    const program = this.programs.get(number);
    if (!program?.instructions.length) return null;
    const { soundAddresses } = this;
    return toSteps(program.instructions, (step) => soundAddresses.indexOf(soundAddress(step)));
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

  /**
   * Adds a track, and returns its number. Nothing happens in the game until its program asks for the
   * number. Throws, and changes nothing, if the steps or options can't be used or don't fit.
   */
  public add(steps: readonly TrackStep[], { channel, number }: NewTrackOptions): number {
    const { unusedNumbers } = this;
    const chosen = number ?? unusedNumbers[0];
    if (chosen === undefined) {
      throw new DcsExplorerError("no-room", "All track numbers in the game are used.");
    }
    if (!unusedNumbers.includes(chosen)) {
      throw new DcsExplorerError("invalid-track", "A new track can't have that number.");
    }
    if (!Number.isInteger(channel) || channel < 0 || channel >= CHANNEL_COUNT) {
      throw new DcsExplorerError("invalid-track", "A new track can't have that channel.");
    }
    const instructions = this.toInstructions(steps, chosen);
    const program = { number: chosen, address: 0, channel, instructions };
    this.tryOut(program);
    this.changes.replaceTrack(program);
    return chosen;
  }

  /**
   * Puts back the track that the ROM had when it was loaded, or all of them without a number. Those
   * that are new stay, until `rom.revert()`.
   */
  public revert(number?: number): void {
    this.changes.revertTracks(number);
  }

  /**
   * Plays the track with the number, with all its sounds and the tracks that it starts mixed
   * together, as the sound board does. A part that repeats is played once. Null if there is no
   * such track, if it plays nothing, or if it is damaged or uses a sound or track that is. With
   * steps it plays them instead of what the track has, and nothing in the ROM changes.
   */
  public mix(number: number, steps?: readonly TrackStep[]): MixedTrack | null {
    return mixTrack(number, this.ctx, this.trackFinder(number, steps));
  }

  /**
   * The same samples as from `mix()`, about a quarter of a second at a time. Each chunk is made when
   * it is asked for, so a long track can start to play at once. There are none when `mix()` gives
   * null, except that a DcsExplorerError is thrown when it comes to something that is damaged. Don't
   * change the ROM before the last one.
   */
  public mixChunks(
    number: number,
    steps?: readonly TrackStep[],
  ): Generator<Int16Array, void, undefined> {
    return mixTrackChunks(number, this.ctx, this.trackFinder(number, steps));
  }

  /** All tracks as lists of sounds with their times, for people to read. */
  public toText(): string {
    return [...this].map((track) => track.toText()).join("\n");
  }

  public [Symbol.iterator](): Iterator<Track> {
    return this.tracks.values();
  }

  /** Finds what tracks do. With steps, the one with the number does them instead. */
  private trackFinder(number: number, steps?: readonly TrackStep[]) {
    const changed = steps && this.programs.has(number) ? this.withSteps(number, steps) : undefined;
    return (wanted: number): TrackProgram | undefined => {
      const program = wanted === number && changed ? changed : this.programs.get(wanted);
      if (program?.isDamaged) throw new DcsExplorerError("damaged", "A track is damaged.");
      return program?.instructions.length ? program : undefined;
    };
  }

  private withSteps(number: number, steps: readonly TrackStep[]): TrackProgram {
    const program = this.programs.get(number);
    if (!program?.instructions.length) {
      throw new DcsExplorerError("invalid-track", "There is no track with steps at the number.");
    }
    return { ...program, instructions: this.toInstructions(steps, number) };
  }

  /**
   * The number is the one of the track that the steps are for. It can start itself, and what it
   * started when the ROM was loaded: a track in NBA Fastbreak starts one that doesn't exist.
   */
  private toInstructions(steps: readonly TrackStep[], number: number): Instruction[] {
    const loaded = this.loadedPrograms.get(number);
    const started = new Set(loaded ? startedTracks(loaded) : []);
    return toInstructions(steps, {
      soundAddresses: this.soundAddresses,
      channelCount: CHANNEL_COUNT,
      format: this.ctx.catalog.format,
      hasTrack: (other) => other === number || started.has(other) || this.programs.has(other),
    });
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
  const { number, address, channel, deferredTrack, instructions, isDamaged = false } = program;
  const find = (soundAt: number): KnownSound => {
    const sound = known.get(soundAt);
    if (!sound) throw new DcsExplorerError("damaged", "A track plays a sound that doesn't exist.");
    return sound;
  };
  const playback = playTrack(instructions, channel, (soundAt) => find(soundAt).frameCount);
  const sounds = playback.sounds.map((sound) => ({ sound: find(sound.address).index, ...sound }));
  return new Track({
    number,
    address,
    channel,
    deferredTrack,
    ...playback,
    sounds,
    isEdited,
    isDamaged,
  });
}
