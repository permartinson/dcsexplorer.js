import { DcsExplorerError } from "../DcsExplorerError.js";
import { readCatalog } from "./catalog.js";
import type { Catalog, CatalogEntry } from "./catalog.js";
import { calculateChecksum } from "./RomFile.js";
import type { RomFile } from "./RomFile.js";

const FIRST_CHIP = 2;

/** Every file but the first starts with its name and a date, for example `U3 05/10/94`. */
const LABEL = /^[US](\d) /;
const LABEL_SIZE = 3;

export interface ChosenFiles {
  readonly catalog: Catalog;
  readonly files: readonly RomFile[];
  /** The bytes of each file in `files`. */
  readonly data: readonly Uint8Array[];
}

interface Candidate {
  readonly bytes: Uint8Array;
  readonly inputIndex: number;
  readonly checksum: number;
}

/**
 * Finds the sound ROMs of the game among the files, which can be in any order. The catalog in the
 * first one has the size and checksum of the others. Files that don't belong to it are ignored.
 */
export function chooseFiles(input: readonly Uint8Array[]): ChosenFiles {
  const candidates = input.map((bytes, inputIndex) => {
    return { bytes, inputIndex, checksum: calculateChecksum(bytes) };
  });
  const { first, catalog } = findFirst(candidates);
  const chosen = catalog.entries.map((entry, index) =>
    index === 0 ? first : findOther(candidates, entry, index + FIRST_CHIP),
  );
  const missing = chosen.flatMap((file, index) => (file ? [] : [`U${index + FIRST_CHIP}`]));
  if (missing.length > 0) {
    throw new DcsExplorerError(
      "missing-file",
      `Some of the sound ROMs of the game are missing: ${missing.join(", ")}. They can also be called S instead of U.`,
    );
  }
  const found = chosen.filter((file) => file !== undefined);
  return {
    catalog,
    data: found.map(({ bytes }) => bytes),
    files: found.map((file, index) => describeFile(file, index, catalog.entries[index])),
  };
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
  if (found[0].catalog.isFrom1993) {
    throw new DcsExplorerError(
      "unsupported-format",
      "Indiana Jones, Judge Dredd and Star Trek: The Next Generation have an older sound format that isn't supported.",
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

function readLabel(bytes: Uint8Array): number | undefined {
  const match = LABEL.exec(String.fromCharCode(...bytes.subarray(0, LABEL_SIZE)));
  return match ? Number(match[1]) : undefined;
}

function describeFile(file: Candidate, index: number, entry: CatalogEntry): RomFile {
  const { inputIndex, bytes, checksum: calculated } = file;
  const stored = entry.checksum;
  const checksum = { stored, calculated, isValid: stored === calculated };
  return { chip: index + FIRST_CHIP, inputIndex, size: bytes.length, checksum };
}

function isSame(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}
