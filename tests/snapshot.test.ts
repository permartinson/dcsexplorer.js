/**
 * Compares what the library finds in every game in the ROM folder with a saved file in
 * tests/snapshots/, so that a change in the output is always noticed. The files have fingerprints,
 * never sounds. To make them again after an intended change: npm run test:update
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { formatAddress, formatTrackNumber } from "../src/DCSExplorer.js";
import type { Rom } from "../src/DCSExplorer.js";
import { gameId, games, loadGame, romDir } from "./helpers/roms.js";

const fingerprint = (data: Uint8Array | string) =>
  createHash("sha1").update(data).digest("hex").slice(0, 12);

function describeSound(rom: Rom, index: number): string {
  const info = rom.sounds.info(index);
  const sound = rom.sounds.get(index);
  if (!info || !sound) return `${index}: damaged`;
  const { address, size, frameCount, level, tracks, isLooped } = info;
  const playedBy = `${tracks.length} tracks from ${formatTrackNumber(tracks[0])}`;
  const wav = fingerprint(sound.toWav());
  return `${index}: ${formatAddress(address)}, ${size} bytes, ${frameCount} frames, level ${level}, ${playedBy}${isLooped ? ", looped" : ""}: ${wav}`;
}

function describeGame(rom: Rom): string {
  const files = rom.files.map(
    ({ chip, size, checksum }) =>
      `U${chip}: ${size} bytes, checksum ${checksum.stored.toString(16)}, valid ${checksum.isValid}`,
  );
  const sounds = Array.from({ length: rom.sounds.count }, (_, i) => describeSound(rom, i));
  const tracks = [...rom.tracks].map(
    (track) =>
      `${formatTrackNumber(track.number)}: ${track.sounds.length} sounds, ${track.frameCount} frames${track.loop ? `, loop from ${track.loop.startFrame}` : ""}: ${fingerprint(track.toText())}`,
  );
  return [rom.game.name, ...files, "", "# Sounds", ...sounds, "", "# Tracks", ...tracks, ""].join(
    "\n",
  );
}

describe("snapshot", () => {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games) {
    test(game, async () => {
      const file = join(__dirname, "snapshots", `${gameId(game)}.txt`);
      await expect(describeGame(loadGame(game))).toMatchFileSnapshot(file);
    });
  }
});
