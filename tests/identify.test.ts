import { describe, expect, test } from "vitest";
import { DCSExplorer } from "../src/DCSExplorer.js";
import { balance, end, LONG_SOUND, makeRom, play, program } from "./helpers/madeUpRom.js";
import { games, loadGame, readFiles, romDir } from "./helpers/roms.js";

const { first, second } = makeRom([program(play(LONG_SOUND), end({ after: 100 }))]);
const somethingElse = new Uint8Array(0x20000).fill(7);

describe("identify", () => {
  test("finds a complete game in any order", () => {
    const { games: found, others } = DCSExplorer.identify([somethingElse, second, first]);
    expect(found).toHaveLength(1);
    const [{ game, files, missingChips }] = found;
    expect(game.name).toBe("Made Up Game");
    expect(files.map(({ chip, inputIndex }) => [chip, inputIndex])).toEqual([
      [2, 2],
      [3, 1],
    ]);
    expect(missingChips).toEqual([]);
    expect(others).toEqual([{ inputIndex: 0, chip: undefined }]);
  });

  test("tells which files are missing", () => {
    expect(DCSExplorer.identify([first]).games[0].missingChips).toEqual([3]);
  });

  test("knows the number of a file without the first one", () => {
    const { games: found, others } = DCSExplorer.identify([second]);
    expect(found).toEqual([]);
    expect(others).toEqual([{ inputIndex: 0, chip: 3 }]);
  });

  test("doesn't use the first file for a missing one with the checksum 0", () => {
    const zero = makeRom([program(play(LONG_SOUND), end({ after: 100 }))], [], "1994", true);
    expect(DCSExplorer.identify([zero.first]).games[0].missingChips).toEqual([3]);
    const { games: found, others } = DCSExplorer.identify([zero.first, zero.second]);
    expect(found[0].files.map(({ inputIndex }) => inputIndex)).toEqual([0, 1]);
    expect(others).toEqual([]);
  });

  test("finds every version, which can share files", () => {
    const otherVersion = first.slice();
    otherVersion[0x7000] = 1;
    const { games: found, others } = DCSExplorer.identify([first, second, balance(otherVersion)]);
    const chosen = found.map(({ files }) => files.map(({ inputIndex }) => inputIndex));
    expect(chosen).toEqual([
      [0, 1],
      [2, 1],
    ]);
    expect(others).toEqual([]);
  });

  test("counts copies of the same file once", () => {
    const { games: found, others } = DCSExplorer.identify([first, second, first, second]);
    expect(found).toHaveLength(1);
    expect(others).toEqual([]);
  });

  test("takes any files", () => {
    expect(DCSExplorer.identify([])).toEqual({ games: [], others: [] });
    expect(DCSExplorer.identify([new Uint8Array(0)]).others).toHaveLength(1);
  });

  if (games.length === 0) test.skip(`no games found in ${romDir}`, () => {});
  test.each(games)(
    "finds every file of %s, also in chip order and with one byte changed",
    (name) => {
      const input = readFiles(name);
      const inOrder = loadGame(name).files.map(({ inputIndex }) => input[inputIndex!]);
      const places = (files: Uint8Array[]) =>
        DCSExplorer.identify(files).games[0].files.map(({ inputIndex }) => inputIndex);
      const expected = [...inOrder.keys()];
      expect(places(inOrder)).toEqual(expected);
      for (const changed of expected.slice(1)) {
        const files = inOrder.map((file, i) => (i === changed ? file.slice() : file));
        files[changed][0x1000] ^= 1;
        expect(places(files)).toEqual(expected);
      }
    },
  );

  test.each(games)("agrees with load() for %s", (name) => {
    const [found] = DCSExplorer.identify(readFiles(name)).games;
    expect(found.files).toEqual(loadGame(name).files);
    expect(found.missingChips).toEqual([]);
    const { chip, inputIndex } = found.files[found.files.length - 1];
    const others = readFiles(name).filter((_, index) => index !== inputIndex);
    expect(DCSExplorer.identify(others).games[0]?.missingChips ?? [2]).toEqual([chip]);
  });
});
