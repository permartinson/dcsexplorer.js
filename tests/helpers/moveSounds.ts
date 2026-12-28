import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { DCSExplorer, EncodedSound } from "../../src/DCSExplorer.js";
import type { Expansion, Rom } from "../../src/DCSExplorer.js";
import { games, readFiles, romDir } from "./roms.js";

const PARTS = 4;
const KB = 1024;
const MOVED_SOUNDS = 100;

/** The bytes of the sound at the index, without decoding it. */
function bytesOf(rom: Rom, files: readonly Uint8Array[], index: number): Uint8Array {
  const { file, offset, size = 0 } = rom.sounds.info(index)!;
  return files[file].subarray(offset, offset + size);
}

/** The files of the game in order, with the changes. */
function savedFiles(rom: Rom, input: readonly Uint8Array[]): Uint8Array[] {
  const changed = new Map(rom.changedFiles.map(({ chip, bytes }) => [chip, bytes]));
  return rom.files.map(({ chip, inputIndex }) => changed.get(chip) ?? input[inputIndex!]);
}

/** What all tracks do. A sound is its bytes, since it can have another address and index. */
function describeTracks(files: readonly Uint8Array[]): string[] {
  const rom = DCSExplorer.load(files);
  const sounds = Array.from({ length: rom.sounds.count }, (_, index) =>
    createHash("sha1")
      .update(bytesOf(rom, files, index))
      .digest("hex"),
  );
  return rom.tracks.numbers.map((number) => {
    const steps = rom.tracks.steps(number) ?? [rom.tracks.get(number)?.deferredTrack];
    const known = steps.map((step) =>
      typeof step === "object" && step.type === "play"
        ? { ...step, sound: sounds[step.sound] }
        : step,
    );
    return `${number}: ${JSON.stringify(known)}`;
  });
}

function moveSounds(
  files: readonly Uint8Array[],
  tracks: readonly string[],
  { chip, sizes }: Expansion,
): void {
  const rom = DCSExplorer.load(files);
  const before = savedFiles(rom, files);
  rom.expand(chip, sizes[sizes.length - 1]);
  const every = Math.ceil(rom.sounds.count / MOVED_SOUNDS);
  let moved = 0;
  for (let index = 0; index < rom.sounds.count; index += every) {
    const { address, level, room = 0, largestRoom = 0 } = rom.sounds.info(index)!;
    // With all its bytes the sound is two bytes too large for its old place
    const bytes = bytesOf(rom, before, index).slice();
    if (bytes.length > largestRoom || bytes.length <= room) continue;
    const samples = new Int16Array();
    rom.sounds.edit(index, new EncodedSound({ bytes, samples, address, level, highCut: 0 }));
    moved++;
  }
  expect(moved).toBeGreaterThan(10);
  const after = savedFiles(rom, files);
  expect(DCSExplorer.load(after).files.every(({ checksum }) => checksum.isValid)).toBe(true);
  expect(describeTracks(after)).toEqual(tracks);
  rom.revert();
  expect(rom.changedFiles).toEqual([]);
}

/**
 * Moves sounds to a new ROM, and to the first and the last one when they are larger. The games are
 * divided into `PARTS` files, so that they are tested at the same time.
 */
export function testMovedSounds(part: number): void {
  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  for (const game of games.filter((_, i) => i % PARTS === part)) {
    const input = readFiles(game);
    const { expansions, files } = DCSExplorer.load(input);
    let tracks: readonly string[] | undefined;
    const chosen = expansions.filter(
      ({ chip }, i) => chip === 2 || i >= expansions.length - 2 || chip === files.length + 1,
    );
    test.each(chosen.map((it) => [it.chip, it.size / KB, it] as const))(
      `${game} plays the same with more space in chip %i, which has %i kB`,
      (_chip, _size, expansion) => {
        tracks ??= describeTracks(savedFiles(DCSExplorer.load(input), input));
        moveSounds(input, tracks, expansion);
      },
      60_000,
    );
  }
}
