import type { SoundFormat } from "../decoding/format.js";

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

interface CodeSample {
  readonly instructions: readonly number[];
  /** The area to search. */
  readonly start: number;
  readonly end: number;
}

/** An instruction is 3 bytes, followed by one that isn't used. */
const INSTRUCTION_SIZE = 4;
/** Instructions that only the games from 1993 have after each other. */
const codeFrom1993: CodeSample = {
  instructions: [0x380026, 0x3c1005, 0x0c00c0],
  start: 0x1400,
  end: 0x1a00,
};
/** Of those games, only Indiana Jones and Judge Dredd have these. */
const earlyCode: CodeSample = { instructions: [0x47fff2, 0x47c946], start: 0x2800, end: 0x2c00 };

export interface CatalogEntry {
  readonly size: number;
  readonly checksum: number;
}

export interface Catalog {
  /** Where the catalog is in the first file. */
  readonly offset: number;
  /** One entry per ROM file, starting with U2 or S2. */
  readonly entries: readonly CatalogEntry[];
  readonly chipShift: number;
  readonly trackListPointer: number;
  readonly trackCount: number;
  readonly format: SoundFormat;
}

/** Reads the catalog, or returns undefined if the file isn't the first sound ROM of a game. */
export function readCatalog(file: Uint8Array): Catalog | undefined {
  for (const { offset, chipShift } of layouts) {
    if (offset + HEADER_SIZE > file.length) continue;
    const entries = readEntries(file, offset, chipShift);
    if (entries === undefined) continue;
    return {
      offset,
      entries,
      chipShift,
      trackListPointer: readNumber(file, offset + TRACK_LIST_POINTER, 3),
      trackCount: readNumber(file, offset + TRACK_COUNT, 2),
      format: findFormat(file),
    };
  }
  return undefined;
}

/** The bytes of the catalog's list of files. A list that got longer needs a new end. */
export function writeEntries({ entries, chipShift }: Catalog, isLonger: boolean): Uint8Array {
  const pair = (number: number) => [number >> 8, number & 0xff];
  const rows = entries.flatMap(({ size, checksum }, chip) => [
    ...pair(size / SIZE_UNIT),
    ...pair((chip << chipShift) >> 12),
    ...pair(checksum),
  ]);
  return Uint8Array.from([...rows, ...(isLonger ? pair(0) : [])]);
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

function findFormat(file: Uint8Array): SoundFormat {
  if (!hasCode(file, codeFrom1993)) return "1994";
  return hasCode(file, earlyCode) ? "1993-early" : "1993";
}

function hasCode(file: Uint8Array, { instructions, start, end }: CodeSample): boolean {
  for (let position = start; position < end; position += INSTRUCTION_SIZE) {
    const isSame = (instruction: number, i: number) =>
      readNumber(file, position + i * INSTRUCTION_SIZE, 3) === instruction;
    if (instructions.every(isSame)) return true;
  }
  return false;
}

/** Reads a number with the highest byte first. */
export function readNumber(bytes: Uint8Array, offset: number, byteCount: number): number {
  let value = 0;
  for (let i = 0; i < byteCount; i++) value = value * 256 + bytes[offset + i];
  return value;
}
