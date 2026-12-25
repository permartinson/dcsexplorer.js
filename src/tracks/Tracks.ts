import { DcsExplorerError } from "../DcsExplorerError.js";
import type { RomContext } from "../rom/RomContext.js";
import { InstructionCode, readInstructions, toAddress, writeInstructions } from "./instructions.js";
import type { Instruction } from "./instructions.js";
import { CHANNEL_COUNT } from "../mixing/Mixer.js";
import { mixTrack } from "../mixing/mixTrack.js";
import type { MixedTrack } from "../mixing/MixedTrack.js";
import { playTrack } from "./playTrack.js";
import { toInstructions, toSteps } from "./steps.js";
import type { TrackStep } from "./steps.js";
import { Track } from "./Track.js";
import { TrackEditor } from "./TrackEditor.js";
import type { TrackPlace } from "./TrackEditor.js";

const HEADER_SIZE = 2;
/** The number of the track that a track asks for. */
const DEFERRED_SIZE = 2;
const FRAME_COUNT_SIZE = 2;
const trackTypes = { program: 1, deferred: 2, deferredIndirect: 3 } as const;

interface TrackProgram {
  readonly number: number;
  readonly address: number;
  readonly channel: number;
  readonly deferredTrack?: number;
  readonly instructions: readonly Instruction[];
}

interface KnownSound {
  readonly index: number;
  readonly frameCount: number;
}

/** The tracks of the game, by the numbers that the game asks for them with. */
export class Tracks implements Iterable<Track> {
  private tracks: ReadonlyMap<number, Track>;
  private programs: ReadonlyMap<number, TrackProgram>;
  private readonly editor: TrackEditor;
  /** @internal Goes up every time the tracks may have changed. */
  public revision = 0;
  /** @internal The address of every sound that a track plays, in order. */
  public readonly soundAddresses: readonly number[];

  constructor(private readonly ctx: RomContext) {
    const programs = readPrograms(ctx);
    const addresses = programs.flatMap(({ instructions }) =>
      instructions.filter(({ code }) => code === InstructionCode.play).map(soundAddress),
    );
    this.soundAddresses = [...new Set(addresses)].sort((a, b) => a - b);
    this.programs = byNumber(programs);
    this.editor = new TrackEditor(ctx, programs.map(toPlace), this.soundAddresses);
    this.tracks = this.followTracks();
  }

  /** @internal Follows the tracks again, after a sound has got another length. */
  public update(): void {
    this.tracks = this.followTracks();
    this.revision++;
  }

  private followTracks(): Map<number, Track> {
    const sounds = this.knownSounds();
    const edited = this.editor.numbers;
    return new Map(
      [...this.programs].map(([number, program]) => [
        number,
        followTrack(program, sounds, edited.has(number)),
      ]),
    );
  }

  private knownSounds(): ReadonlyMap<number, KnownSound> {
    return new Map(
      this.soundAddresses.map((address, index) => [
        address,
        { index, frameCount: this.ctx.read(address, FRAME_COUNT_SIZE) },
      ]),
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
    this.editor.edit(number, toBytes(program));
    this.readAgain();
  }

  /** Puts back the track that the ROM had when it was loaded, or all of them without a number. */
  public revert(number?: number): void {
    this.editor.revert(number);
    this.readAgain();
  }

  /** @internal The indices in `rom.files` of the files that have changed. */
  public get changedFiles(): ReadonlySet<number> {
    return this.editor.changedFiles;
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

  private readAgain(): void {
    this.programs = byNumber(readPrograms(this.ctx));
    this.update();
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

const byNumber = (programs: readonly TrackProgram[]) =>
  new Map(programs.map((program) => [program.number, program]));

/** All bytes of a track that has instructions. */
const toBytes = ({ channel, instructions }: TrackProgram) =>
  Uint8Array.from([trackTypes.program, channel, ...writeInstructions(instructions)]);

function toPlace(program: TrackProgram): TrackPlace {
  const { number, address, instructions } = program;
  const size = instructions.length ? toBytes(program).length : HEADER_SIZE + DEFERRED_SIZE;
  return { number, address, size };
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

const soundAddress = ({ operands }: Instruction) => toAddress(operands.slice(1, 4));

function readPrograms(ctx: RomContext): TrackProgram[] {
  return [...ctx.trackAddresses()].map(([number, address]) => {
    const type = ctx.read(address, 1);
    const channel = ctx.read(address + 1, 1);
    const body = address + HEADER_SIZE;
    const track = { number, address, channel, instructions: [] };
    switch (type) {
      case trackTypes.program:
        return { ...track, instructions: readInstructions(ctx, body) };
      case trackTypes.deferred:
        return { ...track, deferredTrack: ctx.read(body, DEFERRED_SIZE) };
      case trackTypes.deferredIndirect:
        // Picks the track from a table while the game runs. No pinball game has such tracks.
        return track;
      default:
        throw new DcsExplorerError("damaged", "A track has a type that doesn't exist.");
    }
  });
}
