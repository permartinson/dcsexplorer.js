import { DcsExplorerError } from "../DcsExplorerError.js";
import { readCatalog } from "./catalog.js";
import type { Catalog, CatalogEntry } from "./catalog.js";
import { calculateChecksum } from "./RomFile.js";
import type { RomFile } from "./RomFile.js";

export const FIRST_CHIP = 2;

/**
 * Every file but the first starts with its name and a date, for example `U3 05/10/94`. In some later
 * games the name also has a version: `SAV3_8` or `S3av8`.
 */
const LABEL = /^[US](?:AV)?(\d)(?:av\d|_\d)? /;
/**
 * The names with a version can have the wrong number: U7 in Cactus Canyon is called `SAV6_8`, and
 * S3 in Ticket Tac Toe is called `S8AV3`.
 */
const LABEL_WITH_VERSION = /^S\w*AV\w* /i;
const LABEL_SIZE = 8;

export interface ChosenFiles {
  readonly catalog: Catalog;
  /** The place of each file in the array that was given to `load()`. */
  readonly inputIndexes: readonly number[];
  /** The bytes of each file. */
  readonly data: readonly Uint8Array[];
}

export interface Candidate {
  readonly bytes: Uint8Array;
  readonly inputIndex: number;
  readonly checksum: number;
  /** Only the first sound ROM of a game has one. */
  readonly catalog: Catalog | undefined;
}

/** A place on the sound board, and what the catalog says about its file. */
interface Place {
  readonly chip: number;
  readonly entry: CatalogEntry;
}

/**
 * Finds the sound ROMs of the game among the files, which can be in any order. The catalog in the
 * first one has the size and checksum of the others. Files that don't belong to it are ignored.
 */
export function chooseFiles(input: readonly Uint8Array[]): ChosenFiles {
  const candidates = toCandidates(input);
  const { first, catalog } = findFirst(candidates);
  const { files, missingChips } = findFiles(candidates, first, catalog);
  if (missingChips.length > 0) {
    const missing = missingChips.map((chip) => `U${chip}`).join(", ");
    throw new DcsExplorerError(
      "missing-file",
      `Some of the sound ROMs of the game are missing: ${missing}. They can also be called S instead of U.`,
    );
  }
  const inputIndexes = files.flatMap(({ inputIndex }) => inputIndex ?? []);
  return { catalog, inputIndexes, data: inputIndexes.map((index) => input[index]) };
}

/** Copies of the same file count once. */
export function toCandidates(input: readonly Uint8Array[]): Candidate[] {
  return input
    .map((bytes, inputIndex) => ({ bytes, inputIndex }))
    .filter(({ bytes, inputIndex }) => {
      return !input.slice(0, inputIndex).some((earlier) => isSame(earlier, bytes));
    })
    .map((file) => ({
      ...file,
      checksum: calculateChecksum(file.bytes),
      catalog: readCatalog(file.bytes),
    }));
}

/** Finds the files that the catalog in the first one lists, and the numbers of those missing. */
export function findFiles(candidates: readonly Candidate[], first: Candidate, catalog: Catalog) {
  const places = catalog.entries.map((entry, index) => ({ chip: index + FIRST_CHIP, entry }));
  const found = placeFiles(candidates, first, places);
  const files: RomFile[] = [];
  const missingChips: number[] = [];
  for (const { chip, entry } of places) {
    const file = found.get(chip);
    if (file) files.push(describeFile(file, chip, entry));
    else missingChips.push(chip);
  }
  return { files, missingChips };
}

function findFirst(candidates: readonly Candidate[]) {
  const found = candidates.flatMap((first) => {
    const { catalog } = first;
    return catalog ? [{ first, catalog }] : [];
  });
  if (found.length === 0) {
    throw new DcsExplorerError(
      "not-a-dcs-rom",
      "None of the files is the first sound ROM (U2 or S2) of a game with DCS sound.",
    );
  }
  if (found.length > 1) {
    throw new DcsExplorerError(
      "several-games",
      "The files have sound ROMs from more than one game or version. Load one at a time.",
    );
  }
  return found[0];
}

/**
 * Finds the file for each chip, and uses each file once. The checksum decides, and the label if
 * several files have the same one. A file that is damaged or changed is found by its label. If the
 * label has the wrong number, the file is the one that is left when the others have their places.
 */
function placeFiles(
  candidates: readonly Candidate[],
  first: Candidate,
  places: readonly Place[],
): ReadonlyMap<number, Candidate> {
  const found = new Map([[FIRST_CHIP, first]]);
  // The checksum of a first file is always 0, which another file can have too
  const free = new Set(candidates.filter(({ catalog }) => catalog === undefined));
  const missing = () => places.filter(({ chip }) => !found.has(chip));

  const isRightSum = ({ checksum }: Candidate, { entry }: Place) => checksum === entry.checksum;
  const isNamed = ({ bytes }: Candidate, { chip }: Place) => readLabel(bytes) === chip;
  const isLeft = ({ bytes }: Candidate) => {
    const chip = readLabel(bytes);
    const isMisnamed = hasVersion(bytes) && (chip === undefined || found.has(chip));
    return isMisnamed && missing().length === 1;
  };
  const isBoth = (file: Candidate, place: Place) => isRightSum(file, place) && isNamed(file, place);

  for (const fits of [isBoth, isRightSum, isNamed, isLeft]) {
    for (const place of missing()) {
      const file = [...free].find((it) => it.bytes.length === place.entry.size && fits(it, place));
      if (!file) continue;
      found.set(place.chip, file);
      free.delete(file);
    }
  }
  return found;
}

const labelOf = (bytes: Uint8Array) => String.fromCharCode(...bytes.subarray(0, LABEL_SIZE));
const hasVersion = (bytes: Uint8Array) => LABEL_WITH_VERSION.test(labelOf(bytes));

/** The number of the chip that the file is labelled for. The first file has no label. */
export function readLabel(bytes: Uint8Array): number | undefined {
  const match = LABEL.exec(labelOf(bytes));
  return match ? Number(match[1]) : undefined;
}

/** The letter before the number in the names of the chips. */
export function readPrefix(files: readonly Uint8Array[]): string {
  const labelled = files.find((bytes) => readLabel(bytes) !== undefined || hasVersion(bytes));
  return labelled ? String.fromCharCode(labelled[0]) : "U";
}

function describeFile(file: Candidate, chip: number, entry: CatalogEntry): RomFile {
  const { inputIndex, bytes, checksum: calculated } = file;
  const stored = entry.checksum;
  const checksum = { stored, calculated, isValid: stored === calculated };
  return { chip, inputIndex, size: bytes.length, checksum };
}

export function isSame(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}
