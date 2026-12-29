import { DcsExplorerError } from "../DcsExplorerError.js";
import type { RomContext } from "../rom/RomContext.js";
import { InstructionCode, readInstructions, toAddress, writeInstructions } from "./instructions.js";
import type { Instruction } from "./instructions.js";
import { playTrack } from "./playTrack.js";

const HEADER_SIZE = 2;
/** The number of the track that a track asks for. */
const DEFERRED_SIZE = 2;
const trackTypes = { program: 1, deferred: 2, deferredIndirect: 3 } as const;

/** A track as it is stored. Sounds have the addresses that they had when the ROM was loaded. */
export interface TrackProgram {
  readonly number: number;
  readonly address: number;
  readonly channel: number;
  readonly deferredTrack?: number;
  readonly instructions: readonly Instruction[];
  /** True if the track can't be read. Then it has no instructions. */
  readonly isDamaged?: boolean;
}

/**
 * Reads all tracks. One that is damaged has no instructions, so that the others can still be used.
 * Throws if all of them are.
 */
export function readPrograms(ctx: RomContext): TrackProgram[] {
  const programs = [...ctx.trackAddresses()].map(([number, address]) => {
    try {
      return readProgram(ctx, number, address);
    } catch (error) {
      if (!(error instanceof DcsExplorerError)) throw error;
      return { number, address, channel: 0, instructions: [], isDamaged: true };
    }
  });
  if (programs.length > 0 && programs.every(({ isDamaged }) => isDamaged)) {
    throw new DcsExplorerError("damaged", "None of the tracks in the ROM can be read.");
  }
  return programs;
}

function readProgram(ctx: RomContext, number: number, address: number): TrackProgram {
  const type = ctx.read(address, 1);
  const channel = ctx.read(address + 1, 1);
  const body = address + HEADER_SIZE;
  const track = { number, address, channel, instructions: [] };
  switch (type) {
    case trackTypes.program: {
      const program = { ...track, instructions: readInstructions(ctx, body) };
      checkProgram(ctx, program);
      return program;
    }
    case trackTypes.deferred:
      return { ...track, deferredTrack: ctx.read(body, DEFERRED_SIZE) };
    case trackTypes.deferredIndirect:
      // Picks the track from a table while the game runs. No pinball game has such tracks.
      return track;
    default:
      throw new DcsExplorerError("damaged", "A track has a type that doesn't exist.");
  }
}

/** Throws if the track plays a sound outside the files, or never comes to an end. */
function checkProgram(ctx: RomContext, program: TrackProgram): void {
  const { instructions, channel } = program;
  playedSounds(program).forEach((address) => ctx.locate(address));
  playTrack(instructions, channel, () => 0);
}

export const byNumber = (programs: readonly TrackProgram[]) =>
  new Map(programs.map((program) => [program.number, program]));

export const soundAddress = ({ operands }: Instruction) => toAddress(operands.slice(1, 4));

/** The addresses of the sounds that the track plays, as many times as it plays them. */
export const playedSounds = ({ instructions }: TrackProgram): number[] =>
  instructions.filter(({ code }) => code === InstructionCode.play).map(soundAddress);

/** The numbers of the tracks that the track starts. */
export const startedTracks = ({ instructions }: TrackProgram): number[] =>
  instructions
    .filter(({ code }) => code === InstructionCode.startTrack)
    .map(({ operands: [high, low] }) => (high << 8) | low);

export const toPointer = (address: number) => [
  address >> 16,
  (address >> 8) & 0xff,
  address & 0xff,
];

/** All bytes of a track that has instructions. `moved` has the new addresses of some sounds. */
export function toBytes(
  { channel, instructions }: TrackProgram,
  moved: ReadonlyMap<number, number> = new Map(),
): Uint8Array {
  const pointed = instructions.map((instruction) => {
    if (instruction.code !== InstructionCode.play) return instruction;
    const address = moved.get(soundAddress(instruction));
    if (address === undefined) return instruction;
    const [soundChannel] = instruction.operands;
    const operands = [soundChannel, ...toPointer(address), ...instruction.operands.slice(4)];
    return { ...instruction, operands };
  });
  return Uint8Array.from([trackTypes.program, channel, ...writeInstructions(pointed)]);
}

/** How many bytes the track takes, starting with its type and channel. */
export const sizeOf = (program: TrackProgram): number =>
  program.instructions.length ? toBytes(program).length : HEADER_SIZE + DEFERRED_SIZE;
