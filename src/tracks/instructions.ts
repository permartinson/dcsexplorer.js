import { DcsExplorerError } from "../DcsExplorerError.js";
import type { SoundFormat } from "../decoding/format.js";
import type { RomContext } from "../rom/RomContext.js";

const WAIT_SIZE = 2;
const CODE_SIZE = 1;
const FOREVER = 0xffff;

export const InstructionCode = {
  end: 0x00,
  play: 0x01,
  stop: 0x02,
  startTrack: 0x03,
  signal: 0x04,
  startDeferred: 0x05,
  setLevel: 0x07,
  raiseLevel: 0x08,
  lowerLevel: 0x09,
  fadeToLevel: 0x0a,
  fadeUp: 0x0b,
  fadeDown: 0x0c,
  loopStart: 0x0e,
  loopEnd: 0x0f,
} as const;

const sizes1994 = [0, 5, 1, 2, 1, 1, 2, 2, 2, 2, 4, 4, 4, 0, 1, 0, 2, 4, 4];
/** Code 6 did nothing, and the last three codes weren't there. */
const sizes1993 = [0, 5, 1, 2, 1, 1, 0, 2, 2, 2, 4, 4, 4, 0, 1, 0];
/** A signal also had the time until it was sent again. */
const sizes1993Early = [0, 5, 1, 2, 3, 1, 0, 2, 2, 2, 4, 4, 4, 0, 1, 0];

/** The number of bytes after each code. */
export const operandSizes: Readonly<Record<SoundFormat, readonly number[]>> = {
  "1993-early": sizes1993Early,
  "1993": sizes1993,
  "1994": sizes1994,
};

/** One step in the small program that a track is. */
export interface Instruction {
  /** How many frames the track waits before the instruction. Infinity: it never gets there. */
  readonly wait: number;
  readonly code: number;
  readonly operands: readonly number[];
}

/** Reads the instructions of a track until it ends, or waits forever. */
export function readInstructions(ctx: RomContext, address: number): Instruction[] {
  const instructions: Instruction[] = [];
  let position = address;
  for (;;) {
    const wait = ctx.read(position, WAIT_SIZE);
    const code = ctx.read(position + WAIT_SIZE, CODE_SIZE);
    const size = operandSizes[ctx.catalog.format][code];
    if (size === undefined) {
      throw new DcsExplorerError("damaged", "A track has an instruction that doesn't exist.");
    }
    position += WAIT_SIZE + CODE_SIZE;
    const operands = Array.from({ length: size }, (_, i) => ctx.read(position + i, 1));
    position += size;
    instructions.push({ wait: wait === FOREVER ? Infinity : wait, code, operands });
    if (code === InstructionCode.end || wait === FOREVER) return instructions;
  }
}

/** Levels are signed bytes. */
export const toSigned = (byte: number) => (byte << 24) >> 24;

export const toAddress = ([high, middle, low]: readonly number[]) =>
  (high << 16) | (middle << 8) | low;

/** The bytes of the instructions, as `readInstructions()` reads them. */
export function writeInstructions(instructions: readonly Instruction[]): Uint8Array {
  return Uint8Array.from(
    instructions.flatMap(({ wait, code, operands }) => {
      const stored = wait === Infinity ? FOREVER : wait;
      return [stored >> 8, stored & 0xff, code, ...operands];
    }),
  );
}
