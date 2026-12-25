import { expect, test } from "vitest";
import { DCSExplorer } from "../src/DCSExplorer.js";
import { games, readFiles, romDir } from "./helpers/roms.js";

const CHANGED_TRACKS = 40;

if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
for (const game of games) {
  test(`${game} can have its tracks changed, and nothing else changes`, () => {
    const files = readFiles(game);
    const rom = DCSExplorer.load(files);
    const numbers = rom.tracks.numbers.filter((number) => rom.tracks.steps(number));
    const every = Math.ceil(numbers.length / CHANGED_TRACKS);
    const chosen = numbers.filter((_, i) => i % every === 0);
    for (const number of chosen) {
      const steps = rom.tracks.steps(number)!;
      const later = steps.slice(1).map((step) => ({ ...step, frame: step.frame + 7 }));
      rom.tracks.edit(number, [steps[0], ...later]);
    }

    const changed = rom.changedFiles;
    const after = DCSExplorer.load(
      files.map((file, i) => changed.find(({ inputIndex }) => inputIndex === i)?.bytes ?? file),
    );
    expect(after.files.map(({ checksum }) => checksum)).toEqual(
      rom.files.map(({ checksum }) => checksum),
    );
    const before = DCSExplorer.load(files);
    const steps = (from: typeof rom, number: number) => from.tracks.steps(number);
    for (const number of rom.tracks.numbers) {
      const expected = chosen.includes(number) ? rom : before;
      expect(steps(after, number)).toEqual(steps(expected, number));
    }
    rom.tracks.revert();
    expect(rom.changedFiles).toEqual([]);
  });

  test(`${game} has the same tracks when the steps are written back`, () => {
    const rom = DCSExplorer.load(readFiles(game));
    for (const number of rom.tracks.numbers) {
      const steps = rom.tracks.steps(number);
      if (steps) rom.tracks.edit(number, steps);
    }
    expect([...rom.tracks].filter(({ isEdited }) => isEdited)).toEqual([]);
  });
}
