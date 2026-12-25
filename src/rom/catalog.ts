/**
 * The first sound ROM (U2, or S2 on the later boards) has a catalog with one entry per ROM: its
 * size in units of 4 kB, its number (in the bits that select a chip in a pointer) and its checksum,
 * 2 bytes each. The size 0 ends the list. Then, 0x40 bytes after the start, come a 3-byte pointer
 * to the list of tracks, another pointer that no pinball game uses, and the number of tracks.
 */
const ENTRY_SIZE = 6;
const MAX_ENTRIES = 8;
const SIZE_UNIT = 4096;
const TRACK_LIST_POINTER = 0x40;
const TRACK_COUNT = 0x46;
const HEADER_SIZE = 0x48;

/** Where the catalog is, and which bit in a pointer is the lowest one of the chip's number. */
const layouts = [
  { offset: 0x3000, chipShift: 20 },
  { offset: 0x4000, chipShift: 20 },
  { offset: 0x6000, chipShift: 21 },
] as const;

/**
 * Three instructions that only the games from 1993 have after each other, and the area to search.
 * An instruction is 3 bytes, followed by one that isn't used.
 */
const instructions1993 = [0x380026, 0x3c1005, 0x0c00c0];
const INSTRUCTION_SIZE = 4;
const CODE_1993_START = 0x1400;
const CODE_1993_END = 0x1a00;

export interface CatalogEntry {
  readonly size: number;
  readonly checksum: number;
}

export interface Catalog {
  /** One entry per ROM file, starting with U2 or S2. */
  readonly entries: readonly CatalogEntry[];
  readonly chipShift: number;
  readonly trackListPointer: number;
  readonly trackCount: number;
  readonly isFrom1993: boolean;
}

/** Reads the catalog, or returns undefined if the file isn't the first sound ROM of a game. */
export function readCatalog(file: Uint8Array): Catalog | undefined {
  for (const { offset, chipShift } of layouts) {
    if (offset + HEADER_SIZE > file.length) continue;
    const entries = readEntries(file, offset, chipShift);
    if (entries === undefined) continue;
    return {
      entries,
      chipShift,
      trackListPointer: readNumber(file, offset + TRACK_LIST_POINTER, 3),
      trackCount: readNumber(file, offset + TRACK_COUNT, 2),
      isFrom1993: hasCodeFrom1993(file),
    };
  }
  return undefined;
}

/** The first entry is the file itself, whose checksum is always 0. */
function readEntries(file: Uint8Array, offset: number, chipShift: number) {
  const entries: CatalogEntry[] = [];
  for (let chip = 0; chip < MAX_ENTRIES; chip++) {
    const entry = offset + chip * ENTRY_SIZE;
    const size = readNumber(file, entry, 2) * SIZE_UNIT;
    if (size === 0) break;
    const chipSelect = readNumber(file, entry + 2, 2);
    if (chipSelect !== (chip << chipShift) >> 12) return undefined;
    entries.push({ size, checksum: readNumber(file, entry + 4, 2) });
  }
  const [first] = entries;
  return first?.size === file.length && first.checksum === 0 ? entries : undefined;
}

function hasCodeFrom1993(file: Uint8Array): boolean {
  for (let start = CODE_1993_START; start < CODE_1993_END; start += INSTRUCTION_SIZE) {
    const isSame = (instruction: number, i: number) =>
      readNumber(file, start + i * INSTRUCTION_SIZE, 3) === instruction;
    if (instructions1993.every(isSame)) return true;
  }
  return false;
}

/** Reads a number with the highest byte first. */
export function readNumber(bytes: Uint8Array, offset: number, byteCount: number): number {
  let value = 0;
  for (let i = 0; i < byteCount; i++) value = value * 256 + bytes[offset + i];
  return value;
}
