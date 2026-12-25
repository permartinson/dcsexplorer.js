import { DcsExplorerError } from "../DcsExplorerError.js";
import type { RomContext } from "../rom/RomContext.js";
import { InstructionCode, readInstructions, toAddress } from "./instructions.js";
import type { Instruction } from "./instructions.js";
import { playTrack } from "./playTrack.js";
import { Track } from "./Track.js";

const HEADER_SIZE = 2;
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
  private readonly tracks: ReadonlyMap<number, Track>;
  /** @internal The address of every sound that a track plays, in order. */
  public readonly soundAddresses: readonly number[];

  constructor(ctx: RomContext) {
    const programs = readPrograms(ctx);
    const addresses = programs.flatMap(({ instructions }) =>
      instructions.filter(({ code }) => code === InstructionCode.play).map(soundAddress),
    );
    this.soundAddresses = [...new Set(addresses)].sort((a, b) => a - b);
    const sounds = new Map(
      this.soundAddresses.map((address, index) => [
        address,
        { index, frameCount: ctx.read(address, FRAME_COUNT_SIZE) },
      ]),
    );
    this.tracks = new Map(
      programs.map((program) => [program.number, followTrack(program, sounds)]),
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

  /** The track with the number, or null if there is none. */
  public get(number: number): Track | null {
    return this.tracks.get(number) ?? null;
  }

  /** All tracks as lists of sounds with their times, for people to read. */
  public toText(): string {
    return [...this].map((track) => track.toText()).join("\n");
  }

  public [Symbol.iterator](): Iterator<Track> {
    return this.tracks.values();
  }
}

function followTrack(program: TrackProgram, known: ReadonlyMap<number, KnownSound>): Track {
  const { number, address, channel, deferredTrack, instructions } = program;
  const find = (soundAt: number): KnownSound => {
    const sound = known.get(soundAt);
    if (!sound) throw new DcsExplorerError("damaged", "A track plays a sound that doesn't exist.");
    return sound;
  };
  const playback = playTrack(instructions, channel, (soundAt) => find(soundAt).frameCount);
  const sounds = playback.sounds.map((sound) => ({ sound: find(sound.address).index, ...sound }));
  return new Track({ number, address, channel, deferredTrack, ...playback, sounds });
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
        return { ...track, deferredTrack: ctx.read(body, 2) };
      case trackTypes.deferredIndirect:
        // Picks the track from a table while the game runs. No pinball game has such tracks.
        return track;
      default:
        throw new DcsExplorerError("damaged", "A track has a type that doesn't exist.");
    }
  });
}
