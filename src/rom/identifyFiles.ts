import { readCatalog } from "./catalog.js";
import { findFiles, isSame, readLabel, toCandidate } from "./chooseFiles.js";
import { readGameInfo } from "./gameInfo.js";
import type { GameInfo } from "./gameInfo.js";
import type { RomFile } from "./RomFile.js";

/** The sound ROMs of one game or version, as far as they are among the files. */
export interface FoundGame {
  /** What the first file says about the game. */
  readonly game: GameInfo;
  /** False for the games from 1993, whose sounds the library can't read. */
  readonly isSupported: boolean;
  /** The files that belong to the game, starting with U2 or S2. */
  readonly files: readonly RomFile[];
  /** The numbers of the chips whose files are missing: 3 for U3 or S3 and so on. */
  readonly missingChips: readonly number[];
}

/** A file that doesn't belong to any of the games. It can be something else than a sound ROM. */
export interface OtherFile {
  /** Its place in the array that was given to `identify()`. */
  readonly inputIndex: number;
  /** The number in the name of the chip, if the file is labelled as a DCS sound ROM. */
  readonly chip: number | undefined;
}

export interface IdentifiedFiles {
  /** One for each different first sound ROM (U2 or S2) among the files. */
  readonly games: readonly FoundGame[];
  readonly others: readonly OtherFile[];
}

/** Tells which files belong together, and which are missing. Copies of the same file count once. */
export function identifyFiles(input: readonly Uint8Array[]): IdentifiedFiles {
  const candidates = input.map(toCandidate).filter(({ bytes }, index) => {
    return !input.slice(0, index).some((earlier) => isSame(earlier, bytes));
  });
  const games = candidates.flatMap((first) => {
    const catalog = readCatalog(first.bytes);
    if (catalog === undefined) return [];
    const { files, missingChips } = findFiles(candidates, first, catalog);
    const game = readGameInfo(first.bytes);
    return [{ game, isSupported: !catalog.isFrom1993, files, missingChips }];
  });
  const used = new Set(games.flatMap(({ files }) => files.map(({ inputIndex }) => inputIndex)));
  const others = candidates
    .filter(({ inputIndex }) => !used.has(inputIndex))
    .map(({ inputIndex, bytes }) => ({ inputIndex, chip: readLabel(bytes) }));
  return { games, others };
}
