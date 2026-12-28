import type { FilePosition } from "./RomContext.js";

/** What unused space at the end of a file is filled with. */
export const FILL = 0xff;
/** The last bytes of the first file make its checksum right, so they are in use. */
export const FILE_END_SIZE = 2;
/** Left alone at the start of the free space, in case what comes before it isn't known. */
const MARGIN = 16;
/** The sound program sees the ROM in parts of this size. */
const PAGE_SIZE = 0x1000;
/** The length and the header of a sound. */
const SOUND_START_SIZE = 18;

export interface Space {
  readonly file: number;
  readonly start: number;
  readonly end: number;
}

export interface Request {
  readonly size: number;
  /** Only in this file. */
  readonly file?: number;
  /** Bytes that also have to be free after it, but that aren't taken. */
  readonly spare?: number;
  /** The address that a sound had before, if the place is for a sound. */
  readonly oldAddress?: number;
}

/** The unused space at the end of a file, after the last sound. */
export function findSpaceAtEnd(file: number, data: Uint8Array, soundEnd: number): Space {
  const end = data.length - FILE_END_SIZE;
  let start = end;
  while (start > 0 && data[start - 1] === FILL) start--;
  return { file, start: Math.min(Math.max(start, soundEnd) + MARGIN, end), end };
}

/** The free space in the files. What is first in the list is used first. */
export class Spaces {
  private spaces: Space[];

  constructor(spaces: readonly Space[]) {
    this.spaces = [...spaces];
  }

  /** Finds a place and takes it, or returns undefined if there is none. */
  public take({ size, file, spare = 0, oldAddress }: Request): FilePosition | undefined {
    const index = this.spaces.findIndex(
      (space) =>
        (file === undefined || space.file === file) &&
        firstIn(space, oldAddress) + size + spare <= space.end,
    );
    if (index < 0) return undefined;
    const space = this.spaces[index];
    const offset = firstIn(space, oldAddress);
    this.spaces[index] = { ...space, start: offset + size };
    return { file: space.file, offset };
  }

  /** Adds a space that is used after all the others. */
  public add(space: Space): void {
    this.spaces.push(space);
  }

  /** Uses the space in some of the files before the rest. */
  public prefer(isPreferred: (file: number) => boolean): void {
    const order = ({ file }: Space) => (isPreferred(file) ? 0 : 1);
    this.spaces.sort((a, b) => order(a) - order(b));
  }

  /** The most bytes that there is a place for, for the sound that had the address before. */
  public largest(oldAddress: number): number {
    return Math.max(0, ...this.spaces.map((space) => space.end - firstIn(space, oldAddress)));
  }
}

/**
 * The first position in the space that can be used. A sound stays at an even or odd position, as the
 * encoder expects. Its first bytes have to be in one page, or the sound program stops for good.
 */
function firstIn({ start }: Space, oldAddress: number | undefined): number {
  if (oldAddress === undefined) return start;
  const isOdd = oldAddress % 2;
  const position = start + ((start + isOdd) % 2);
  const left = PAGE_SIZE - (position % PAGE_SIZE);
  return left < SOUND_START_SIZE ? position + left + ((left + position + isOdd) % 2) : position;
}
