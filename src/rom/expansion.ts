import { FIRST_CHIP, readPrefix } from "./chooseFiles.js";
import type { Catalog } from "./catalog.js";
import { FILL } from "./Spaces.js";

/** A ROM that can be added or made larger. */
export interface Expansion {
  /** The number of the chip: 2 for U2 or S2, 3 for U3 or S3 and so on. */
  readonly chip: number;
  /** The size now, in bytes. 0 if the place on the sound board is empty. */
  readonly size: number;
  /** The sizes that it can have instead, in bytes. */
  readonly sizes: readonly number[];
  /**
   * Those of the sizes that some game with the same kind of sound board had from the factory. It
   * isn't known if the board can use the others.
   */
  readonly factorySizes: readonly number[];
}

const HALF_MB = 0x80000;
const FULL_MB = 0x100000;

/** The two kinds of sound boards. They are told apart by how the catalog numbers the chips. */
const boards: ReadonlyMap<number, { places: number; factorySizes: readonly number[] }> = new Map([
  [20, { places: 8, factorySizes: [HALF_MB] }],
  [21, { places: 6, factorySizes: [HALF_MB, FULL_MB] }],
]);

/** The ROMs that can be larger, and the next empty place. The list of files can't have a gap. */
export function findExpansions({ chipShift, entries }: Catalog): Expansion[] {
  const board = boards.get(chipShift);
  if (!board) return [];
  const sizesNow = entries.map(({ size }) => size);
  if (entries.length < board.places) sizesNow.push(0);
  return sizesNow
    .map((size, file) => {
      const isLarger = (other: number) => other > size;
      return {
        chip: file + FIRST_CHIP,
        size,
        sizes: [HALF_MB, FULL_MB].filter(isLarger),
        factorySizes: board.factorySizes.filter(isLarger),
      };
    })
    .filter(({ sizes }) => sizes.length > 0);
}

/**
 * A copy of the loaded file with empty space after it, or a new file if there was none. Everything
 * keeps its address. The empty space doesn't change the checksum, since its sum is 0.
 */
export function createFile(loaded: readonly Uint8Array[], file: number, size: number): Uint8Array {
  const bytes = new Uint8Array(size).fill(FILL);
  const old = loaded[file] as Uint8Array | undefined;
  // The library finds a damaged file by the name that it starts with, as in the original files
  const name = `${readPrefix(loaded)}${file + FIRST_CHIP} dcsexplorer`;
  bytes.set(old ?? Array.from(name, (letter) => letter.charCodeAt(0)));
  return bytes;
}
