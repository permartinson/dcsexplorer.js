import { DcsExplorerError } from "../DcsExplorerError.js";
import { readCatalog } from "./catalog.js";
import type { Catalog, CatalogEntry } from "./catalog.js";
import { calculateChecksum } from "./RomFile.js";
import type { RomFile } from "./RomFile.js";

export const FIRST_CHIP = 2;

/** Every file but the first starts with its name and a date, for example `U3 05/10/94`. */
const LABEL = /^[US](\d) /;
const LABEL_SIZE = 3;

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
}

/**
 * Finds the sound ROMs of the game among the files, which can be in any order. The catalog in the
 * first one has the size and checksum of the others. Files that don't belong to it are ignored.
 */
export function chooseFiles(input: readonly Uint8Array[]): ChosenFiles {
  const candidates = input.map(toCandidate);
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

export function toCandidate(bytes: Uint8Array, inputIndex: number): Candidate {
  return { bytes, inputIndex, checksum: calculateChecksum(bytes) };
}

/** Finds the files that the catalog in the first one lists, and the numbers of those missing. */
export function findFiles(candidates: readonly Candidate[], first: Candidate, catalog: Catalog) {
  const files: RomFile[] = [];
  const missingChips: number[] = [];
  catalog.entries.forEach((entry, index) => {
    const chip = index + FIRST_CHIP;
    const file = index === 0 ? first : findOther(candidates, entry, chip);
    if (file) files.push(describeFile(file, chip, entry));
    else missingChips.push(chip);
  });
  return { files, missingChips };
}

function findFirst(candidates: readonly Candidate[]) {
  const found = candidates.flatMap((first) => {
    const catalog = readCatalog(first.bytes);
    return catalog ? [{ first, catalog }] : [];
  });
  if (found.length === 0) {
    throw new DcsExplorerError(
      "not-a-dcs-rom",
      "None of the files is the first sound ROM (U2 or S2) of a game with DCS sound.",
    );
  }
  if (found.some(({ first }) => !isSame(first.bytes, found[0].first.bytes))) {
    throw new DcsExplorerError(
      "several-games",
      "The files have sound ROMs from more than one game or version. Load one at a time.",
    );
  }
  return found[0];
}

/** Goes by the checksum. A file that is damaged or changed is found by its label instead. */
function findOther(candidates: readonly Candidate[], entry: CatalogEntry, chip: number) {
  const rightSize = candidates.filter(({ bytes }) => bytes.length === entry.size);
  return (
    rightSize.find(({ checksum }) => checksum === entry.checksum) ??
    rightSize.find(({ bytes }) => readLabel(bytes) === chip)
  );
}

/** The number of the chip that the file is labelled for. The first file has no label. */
export function readLabel(bytes: Uint8Array): number | undefined {
  const match = LABEL.exec(String.fromCharCode(...bytes.subarray(0, LABEL_SIZE)));
  return match ? Number(match[1]) : undefined;
}

/** The letter before the number in the names of the chips. */
export function readPrefix(files: readonly Uint8Array[]): string {
  const labelled = files.find((bytes) => readLabel(bytes) !== undefined);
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
