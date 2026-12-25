import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { expect, test } from "vitest";
import { formatTrackNumber } from "../../src/DCSExplorer.js";
import type { MixedTrack } from "../../src/DCSExplorer.js";
import { gameId, games, loadGame, romDir } from "./roms.js";

const PARTS = 4;

/** The samples up to the end of the loop. What comes after is faded out by the library. */
function playedSamples({ samples, loop: range }: MixedTrack): Int16Array {
  return range ? samples.subarray(0, range.end) : samples;
}

/**
 * Compares every track, sample by sample, with the original DCSExplorer, up to the end of the loop.
 * The files in tests/reference/ have one line per track: its number, how many samples were
 * compared, and their CRC-32. The tracks that play nothing are left out.
 */
/** The games are divided into `PARTS` files, so that they are tested at the same time. */
export function testMixedTracks(part: number): void {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games.filter((_, i) => i % PARTS === part)) {
    const file = join(__dirname, "..", "reference", `${gameId(game)}.tracks.txt`);
    test.skipIf(!existsSync(file))(
      `${game} plays the same as in the original`,
      () => {
        const { tracks } = loadGame(game);
        const lines = tracks.numbers.flatMap((number) => {
          const track = tracks.mix(number);
          if (!track) return [];
          const samples = playedSamples(track);
          const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
          const checksum = crc32(bytes).toString(16).padStart(8, "0");
          return [`${formatTrackNumber(number)} ${samples.length} ${checksum}`];
        });
        expect(lines).toEqual(readFileSync(file, "utf8").trim().split("\n"));
      },
      180_000,
    );
  }
}
