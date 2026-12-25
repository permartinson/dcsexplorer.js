import { expect, test } from "vitest";
import { DCSExplorer } from "../../src/DCSExplorer.js";
import { games, loadGame, readFiles, romDir } from "./roms.js";
import { signalToNoise } from "./quality.js";

const PARTS = 4;
const SOUNDS_PER_GAME = 3;
/** Moves the sound a little, so that it can't be encoded with the same frames as before. */
const MOVE_BY = 100;

/** Replaces some sounds in every game with new encodings of themselves. */
export function testEditedSounds(part: number): void {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  const ownGames = games.filter((_, i) => i % PARTS === part);
  for (const game of ownGames.filter((name) => loadGame(name).sounds.canEncode)) {
    test(`${game} keeps everything but the sounds that are replaced`, () => {
      const files = readFiles(game);
      const rom = DCSExplorer.load(files);
      const before = DCSExplorer.load(files);
      const candidates = [...Array(rom.sounds.count).keys()].filter((index) => {
        const { duration, size } = rom.sounds.info(index)!;
        return size !== undefined && duration > 0.5 && duration < 2;
      });
      const chosen = Array.from(
        { length: SOUNDS_PER_GAME },
        (_, i) => candidates[Math.floor(((i + 0.5) * candidates.length) / SOUNDS_PER_GAME)],
      );
      const encoded = chosen.map((index) => {
        const samples = rom.sounds.get(index)!.samples.slice(MOVE_BY, -240);
        const sound = rom.sounds.encode(index, samples, { highCut: 15625 });
        expect(signalToNoise(samples, sound.samples)).toBeGreaterThan(8);
        rom.sounds.edit(index, sound);
        return sound;
      });

      const changed = rom.changedFiles;
      const saved = files.map(
        (file, i) => changed.find(({ inputIndex }) => inputIndex === i)?.bytes ?? file,
      );
      const after = DCSExplorer.load(saved);
      expect(after.files.map(({ checksum }) => checksum)).toEqual(
        before.files.map(({ checksum }) => checksum),
      );
      expect(after.sounds.count).toBe(before.sounds.count);
      for (let index = 0; index < before.sounds.count; index++) {
        const place = chosen.indexOf(index);
        if (place >= 0) {
          expect(after.sounds.get(index)?.samples).toEqual(encoded[place].samples);
        } else {
          const { file, offset, size = 0 } = before.sounds.info(index)!;
          const { inputIndex } = before.files[file];
          const bytes = (input: Uint8Array[]) =>
            Buffer.from(input[inputIndex].subarray(offset, offset + size));
          expect(bytes(saved).equals(bytes(files))).toBe(true);
        }
      }
      rom.sounds.revert();
      expect(rom.changedFiles).toEqual([]);
    }, 180_000);
  }
}
