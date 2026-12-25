/**
 * Compares every sound, sample by sample, with the original DCSExplorer. The files in
 * tests/reference/ were made with its decoder, and have one line per sound: the address, the number
 * of frames, and a fingerprint of the samples as a WAV file at level 100. That decoder was in turn
 * compared with the games' own sound program in an emulator.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { formatAddress } from "../src/DCSExplorer.js";
import { gameId, games, loadGame, romDir } from "./helpers/roms.js";

const LEVEL = 100;

describe("reference", () => {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games) {
    const file = join(__dirname, "reference", `${gameId(game)}.txt`);
    test.skipIf(!existsSync(file))(`${game} sounds the same as in the original`, () => {
      const { sounds } = loadGame(game);
      const lines = Array.from({ length: sounds.count }, (_, index) => {
        const sound = sounds.get(index, { level: LEVEL });
        const info = sounds.info(index);
        if (!sound || !info) return `${index} is damaged`;
        const hash = createHash("sha256").update(sound.toWav()).digest("hex").slice(0, 16);
        return `${formatAddress(info.address)} ${info.frameCount} ${hash}`;
      });
      expect(lines).toEqual(readFileSync(file, "utf8").trim().split("\n"));
    });
  }
});
