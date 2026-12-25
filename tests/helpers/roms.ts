/**
 * The ROM files for the tests: one folder per game in ./roms (ignored by git), or in the folder
 * that DCSEXPLORER_ROMS points to. Tests that need a missing game are skipped.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { DCSExplorer } from "../../src/DCSExplorer.js";
import type { Rom } from "../../src/DCSExplorer.js";

export const romDir = resolve(process.env.DCSEXPLORER_ROMS ?? join(__dirname, "..", "..", "roms"));

const visible = (folder: string) =>
  readdirSync(folder)
    .filter((name) => !name.startsWith("."))
    .sort();

export const games = existsSync(romDir)
  ? visible(romDir).filter((name) => statSync(join(romDir, name)).isDirectory())
  : [];

/** Every file in the folder of a game, also those that aren't sound ROMs. */
export const readFiles = (game: string) =>
  visible(join(romDir, game))
    .map((name) => join(romDir, game, name))
    .filter((path) => statSync(path).isFile())
    .map((path) => new Uint8Array(readFileSync(path)));

/** The game. One that can't be loaded is an error, not something to skip. */
export const loadGame = (game: string): Rom => DCSExplorer.load(readFiles(game));

/** The first 10 characters of the SHA-1 of the sound ROMs, in order. */
export function gameId(game: string): string {
  const files = readFiles(game);
  const hash = createHash("sha1");
  for (const { inputIndex } of loadGame(game).files) hash.update(files[inputIndex]);
  return hash.digest("hex").slice(0, 10);
}
